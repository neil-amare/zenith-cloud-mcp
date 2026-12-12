import { z } from "zod";
import type { AmareWorkConnector } from "../../connectors/amareWork.js";
import type { CheckoutConnector } from "../../connectors/checkout.js";
import type { ComposioConnector } from "../../connectors/composio.js";
import type { KlaviyoConnector } from "../../connectors/klaviyo.js";
import type { MondayConnector } from "../../connectors/monday.js";
import type { PumbleConnector } from "../../connectors/pumble.js";
import type { WordPressConnector } from "../../connectors/wordpress.js";
import type { ZenithCmsConnector } from "../../connectors/zenithCms.js";
import {
  getSourceSnapshot,
  isSuspectRoundCount,
  listAllSyncStates,
  normalizeIsoUtc,
  parseGoogleDocOrSheetUrl,
  queryFts,
  rebuildFtsFromStore,
  upsertOpenAsks,
} from "../../shared/intelligence.js";
import { syncAmareSource, syncPumbleSource, withSourceLease, type SyncEngineDeps } from "../../shared/syncEngine.js";
import { formatPhDateStamp, formatPhTime, formatRelativeAge, manilaDayStartIso } from "../../shared/timePh.js";
import { WORKSPACE_USER_ID } from "../../shared/users.js";
import type { ToolRegistrar } from "./registrar.js";
import type { WatchdogRpc } from "./siteHealth.js";

export function registerIntelligenceTools(
  reg: ToolRegistrar,
  deps: SyncEngineDeps,
  actorUserId: string = WORKSPACE_USER_ID,
  watchdog?: WatchdogRpc,
) {
  reg(
    "zenith_search_all",
    "intelligence",
    "Instant cross-source FTS5 search across Pumble, Monday (cards + comments), Amare Work, Gmail, Google Drive, WordPress, Checkout, CMS, and Klaviyo. Defaults to fast D1 cache (<300ms); pass includeLiveRemote:true to also query live Gmail/Drive.",
    {
      query: z.string().min(2),
      sources: z
        .array(z.enum(["pumble", "monday", "amare", "gmail", "drive", "wordpress", "checkout", "cms", "klaviyo"]))
        .optional(),
      limitPerSource: z.number().int().min(1).max(25).optional(),
      includeLiveRemote: z.boolean().optional(),
    },
    async ({ query, sources, limitPerSource, includeLiveRemote }) => {
      const wanted = new Set(sources?.length ? sources : ["pumble", "monday", "amare", "gmail", "drive", "wordpress", "checkout", "cms", "klaviyo"]);
      const cap = limitPerSource ?? 8;
      const hits: Array<{ source: string; id: string; container: string; author?: string; ts: string; title: string; snippet: string; link?: string }> = [];
      const errors: Record<string, string> = {};

      // 1. Instant D1 FTS5 pass across all indexed sources in search_docs/search_fts_v2
      const localSources: string[] = [];
      if (wanted.has("pumble")) localSources.push("pumble");
      if (wanted.has("monday")) localSources.push("monday", "monday_update");
      if (wanted.has("amare")) localSources.push("amare");
      if (wanted.has("gmail")) localSources.push("gmail");
      if (wanted.has("drive")) localSources.push("drive");
      if (wanted.has("wordpress") && includeLiveRemote !== true) localSources.push("wordpress");
      if (wanted.has("checkout") && includeLiveRemote !== true) localSources.push("checkout");
      if (wanted.has("cms")) localSources.push("cms");
      if (wanted.has("klaviyo") && includeLiveRemote !== true) localSources.push("klaviyo");

      const tasks: Array<Promise<void>> = [];

      if (localSources.length > 0) {
        tasks.push(
          (async () => {
            try {
              let ftsRows = await queryFts(deps.db, query, localSources, cap * localSources.length, actorUserId);
              if (ftsRows.length === 0) {
                // Self-heal if FTS table is empty OR an earlier rebuild crashed mid-flight (SE-11, SE-31)
                const [ftsCount, rebuildState] = await Promise.all([
                  deps.db.prepare("SELECT COUNT(*) as c FROM search_docs WHERE deleted = 0").first<{ c: number }>().catch(() =>
                    deps.db.prepare("SELECT COUNT(*) as c FROM search_fts").first<{ c: number }>(),
                  ),
                  getSourceSnapshot<{ status?: string }>(deps.db, "fts_rebuild_state"),
                ]);
                if (!ftsCount?.c || rebuildState?.payload?.status === "in_progress") {
                  await rebuildFtsFromStore(deps.db);
                  ftsRows = await queryFts(deps.db, query, localSources, cap * localSources.length, actorUserId);
                }
              }
              const seenPerSrc = new Map<string, number>();
              for (const r of ftsRows) {
                const n = seenPerSrc.get(r.source) || 0;
                if (n >= cap) continue;
                seenPerSrc.set(r.source, n + 1);
                hits.push({
                  source: r.source,
                  id: r.ref_id,
                  container: r.container,
                  author: r.author || undefined,
                  ts: r.ts || "",
                  title: r.title,
                  snippet: r.snippet,
                  ...((r as { link?: string | null }).link ? { link: String((r as { link?: string | null }).link) } : {}),
                });
              }
            } catch (e) {
              errors.fts = e instanceof Error ? e.message : String(e);
            }
          })(),
        );
      }

      if (wanted.has("wordpress") && includeLiveRemote === true) {
        tasks.push(
          (async () => {
            try {
              if (includeLiveRemote !== true) {
                const wpSnap = await getSourceSnapshot<Array<{ id?: number; slug?: string; title?: string; modified?: string }>>(deps.db, "wordpress_pages");
                if (wpSnap?.payload?.length) {
                  const needle = query.toLowerCase();
                  for (const it of wpSnap.payload
                    .filter((p) => (p.slug || "").toLowerCase().includes(needle) || (p.title || "").toLowerCase().includes(needle))
                    .slice(0, cap)) {
                    hits.push({
                      source: "wordpress",
                      id: String(it.id ?? it.slug ?? ""),
                      container: "page",
                      ts: String(it.modified || ""),
                      title: String(it.title || it.slug || ""),
                      snippet: `https://lp.tryzenith.ph/${it.slug || ""}/`,
                      link: `https://lp.tryzenith.ph/${it.slug || ""}/`,
                    });
                  }
                  return;
                }
              }
              const wpRes = (await deps.wp.search({ query, perPage: cap })) as {
                items?: Array<{ id?: number | string; subtype?: string; title?: string; url?: string }>;
              };
              const wpItems = Array.isArray(wpRes.items) ? wpRes.items : [];
              for (const it of wpItems.slice(0, cap)) {
                hits.push({
                  source: "wordpress",
                  id: String(it.id ?? ""),
                  container: String(it.subtype || "page"),
                  ts: "",
                  title: String(it.title || ""),
                  snippet: String(it.url || ""),
                  link: String(it.url || ""),
                });
              }
            } catch (e) {
              errors.wordpress = e instanceof Error ? e.message : String(e);
            }
          })(),
        );
      }

      if (wanted.has("checkout")) {
        tasks.push(
          (async () => {
            try {
              if (includeLiveRemote !== true) {
                const cSnap = await getSourceSnapshot<{ pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>> }>(deps.db, "checkout_state");
                if (cSnap?.payload) {
                  const needle = query.toLowerCase();
                  for (const p of (cSnap.payload.pages || []).filter((r) => JSON.stringify(r).toLowerCase().includes(needle)).slice(0, cap)) {
                    hits.push({
                      source: "checkout",
                      id: p._href || JSON.stringify(p).slice(0, 40),
                      container: "checkout_page",
                      ts: cSnap.updatedAt || "",
                      title: Object.values(p)[0] || "Checkout page",
                      snippet: JSON.stringify(p).slice(0, 220),
                      link: p._href,
                    });
                  }
                  for (const o of (cSnap.payload.offers || []).filter((r) => JSON.stringify(r).toLowerCase().includes(needle)).slice(0, cap)) {
                    hits.push({
                      source: "checkout",
                      id: o._href || JSON.stringify(o).slice(0, 40),
                      container: "checkout_offer",
                      ts: cSnap.updatedAt || "",
                      title: Object.values(o)[0] || "Checkout offer",
                      snippet: JSON.stringify(o).slice(0, 220),
                      link: o._href,
                    });
                  }
                  return;
                }
              }
              const [pages, offers] = await Promise.all([
                deps.checkout.listPages(false, query),
                deps.checkout.listOffers(false, query),
              ]);
              for (const p of pages.rows.slice(0, cap)) {
                hits.push({
                  source: "checkout",
                  id: p._href || JSON.stringify(p).slice(0, 40),
                  container: "checkout_page",
                  ts: pages.updatedAt || "",
                  title: Object.values(p)[0] || "Checkout page",
                  snippet: JSON.stringify(p).slice(0, 220),
                  link: p._href,
                });
              }
              for (const o of offers.rows.slice(0, cap)) {
                hits.push({
                  source: "checkout",
                  id: o._href || JSON.stringify(o).slice(0, 40),
                  container: "checkout_offer",
                  ts: offers.updatedAt || "",
                  title: Object.values(o)[0] || "Checkout offer",
                  snippet: JSON.stringify(o).slice(0, 220),
                  link: o._href,
                });
              }
            } catch (e) {
              errors.checkout = e instanceof Error ? e.message : String(e);
            }
          })(),
        );
      }

      if (wanted.has("klaviyo")) {
        tasks.push(
          (async () => {
            try {
              if (includeLiveRemote !== true) {
                const kSnap = await getSourceSnapshot<{
                  recentCampaigns?: Array<{ id: string; name?: string; status?: string; sendTime?: string; updated?: string }>;
                  flows?: Array<{ id: string; name?: string; status?: string; trigger?: string; updated?: string }>;
                }>(deps.db, "klaviyo_summary");
                if (kSnap?.payload) {
                  const needle = query.toLowerCase();
                  for (const c of (kSnap.payload.recentCampaigns || []).filter((x) => (x.name || "").toLowerCase().includes(needle)).slice(0, cap)) {
                    hits.push({
                      source: "klaviyo",
                      id: c.id,
                      container: `campaign (${c.status || "-"})`,
                      ts: String(c.updated || c.sendTime || ""),
                      title: String(c.name || c.id),
                      snippet: `Status: ${c.status || "-"} | Send: ${c.sendTime || "-"}`,
                    });
                  }
                  for (const f of (kSnap.payload.flows || []).filter((x) => (x.name || "").toLowerCase().includes(needle)).slice(0, cap)) {
                    hits.push({
                      source: "klaviyo",
                      id: f.id,
                      container: `flow (${f.status || "-"})`,
                      ts: String(f.updated || ""),
                      title: String(f.name || f.id),
                      snippet: `Status: ${f.status || "-"} | Trigger: ${f.trigger || "-"}`,
                    });
                  }
                  return;
                }
              }
              const [camps, flows] = await Promise.all([deps.klaviyo.listCampaigns("email"), deps.klaviyo.listFlows()]);
              const needle = query.toLowerCase();
              for (const c of camps.campaigns.filter((x) => (x.name || "").toLowerCase().includes(needle)).slice(0, cap)) {
                hits.push({
                  source: "klaviyo",
                  id: c.id,
                  container: `campaign (${c.status || "-"})`,
                  ts: String(c.updated || c.sendTime || ""),
                  title: String(c.name || c.id),
                  snippet: `Status: ${c.status || "-"} | Send: ${c.sendTime || "-"}`,
                });
              }
              for (const f of flows.flows.filter((x) => (x.name || "").toLowerCase().includes(needle)).slice(0, cap)) {
                hits.push({
                  source: "klaviyo",
                  id: f.id,
                  container: `flow (${f.status || "-"})`,
                  ts: String(f.updated || ""),
                  title: String(f.name || f.id),
                  snippet: `Status: ${f.status || "-"} | Trigger: ${f.trigger || "-"}`,
                });
              }
            } catch (e) {
              errors.klaviyo = e instanceof Error ? e.message : String(e);
            }
          })(),
        );
      }

      if (includeLiveRemote === true && wanted.has("gmail")) {
        tasks.push(
          (async () => {
            try {
              if (deps.googleDirect && (await deps.googleDirect.isConnected().catch(() => false))) {
                const page = await deps.googleDirect.fetchGmailMessages(query, cap);
                const prof = await deps.googleDirect.getProfile().catch(() => ({ emailAddress: "gmail" }));
                for (const m of page.messages) {
                  hits.push({
                    source: "gmail",
                    id: m.id,
                    container: prof.emailAddress || "gmail",
                    author: m.sender,
                    ts: m.ts,
                    title: m.subject,
                    snippet: m.snippet.slice(0, 220),
                  });
                }
                return;
              }
              if (actorUserId !== WORKSPACE_USER_ID) return;
              const accts = await deps.composio.listConnectedAccounts("gmail");
              const active = accts.accounts.filter((a) => a.status === "ACTIVE" && a.toolkit === "gmail");
              const seen = new Set<string>();
              await Promise.all(
                active.slice(0, 3).map(async (acct) => {
                  const resp = (await deps.composio.executeTool({
                    toolSlug: "GMAIL_FETCH_EMAILS",
                    connectedAccountId: String(acct.id),
                    userId: String(acct.userId),
                    arguments: { query, max_results: cap, verbose: false },
                  })) as { data?: { messages?: Array<Record<string, unknown>> } };
                  for (const m of resp?.data?.messages || []) {
                    const mid = String(m.messageId || m.id || "");
                    if (!mid || seen.has(mid)) continue;
                    seen.add(mid);
                    hits.push({
                      source: "gmail",
                      id: mid,
                      container: String(acct.userId || "gmail"),
                      author: String(m.sender || ""),
                      ts: String(m.messageTimestamp || ""),
                      title: String(m.subject || "(no subject)"),
                      snippet: String((m.preview as { body?: string } | undefined)?.body || "").slice(0, 220),
                    });
                  }
                }),
              );
            } catch (e) {
              errors.gmail = e instanceof Error ? e.message : String(e);
            }
          })(),
        );
      }

      if (includeLiveRemote === true && wanted.has("drive")) {
        tasks.push(
          (async () => {
            try {
              if (deps.googleDirect && (await deps.googleDirect.hasDriveAccess().catch(() => false))) {
                const safeQ = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
                const qs = new URLSearchParams({
                  q: `(name contains '${safeQ}' or fullText contains '${safeQ}') and trashed = false`,
                  pageSize: String(cap),
                  includeItemsFromAllDrives: "true",
                  supportsAllDrives: "true",
                  corpora: "allDrives",
                  fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
                });
                const resp = (await deps.googleDirect.api(`https://www.googleapis.com/drive/v3/files?${qs.toString()}`)) as {
                  files?: Array<Record<string, unknown>>;
                };
                for (const f of resp?.files || []) {
                  const fid = String(f.id || "");
                  if (!fid) continue;
                  hits.push({
                    source: "drive",
                    id: fid,
                    container: String(f.mimeType || "file"),
                    ts: String(f.modifiedTime || ""),
                    title: String(f.name || fid),
                    snippet: String(f.webViewLink || ""),
                    link: String(f.webViewLink || ""),
                  });
                }
                return;
              }
              if (actorUserId !== WORKSPACE_USER_ID) return;
              const accts = await deps.composio.listConnectedAccounts("googledrive");
              const active = accts.accounts.filter((a) => a.status === "ACTIVE" && a.toolkit === "googledrive");
              const safeQ = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
              const qs = new URLSearchParams({
                q: `(name contains '${safeQ}' or fullText contains '${safeQ}') and trashed = false`,
                pageSize: String(cap),
                includeItemsFromAllDrives: "true",
                supportsAllDrives: "true",
                corpora: "allDrives",
                fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
              });
              const seen = new Set<string>();
              await Promise.all(
                active.map(async (acct) => {
                  const resp = (await deps.composio.proxyExecute({
                    connectedAccountId: String(acct.id),
                    endpoint: `https://www.googleapis.com/drive/v3/files?${qs.toString()}`,
                    method: "GET",
                  })) as { data?: { files?: Array<Record<string, unknown>> } };
                  for (const f of resp?.data?.files || []) {
                    const fid = String(f.id || "");
                    if (!fid || seen.has(fid)) continue;
                    seen.add(fid);
                    hits.push({
                      source: "drive",
                      id: fid,
                      container: String(f.mimeType || "file"),
                      ts: String(f.modifiedTime || ""),
                      title: String(f.name || fid),
                      snippet: String(f.webViewLink || ""),
                      link: String(f.webViewLink || ""),
                    });
                  }
                }),
              );
            } catch (e) {
              errors.drive = e instanceof Error ? e.message : String(e);
            }
          })(),
        );
      }

      await Promise.all(tasks);
      hits.sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));
      return { query, totalHits: hits.length, errors, hits: hits.slice(0, 60) };
    },
    true,
  );

  reg(
    "zenith_latest_brief",
    "intelligence",
    "Primary catch-up tool replacing manual zenith-sync. Returns a compact token-efficient brief (~2k tokens) over the last N hours (or today in Asia/Manila) across all 9 always-on sources, open asks, and source freshness in ~200ms. Always present times to the user in Philippine time (Asia/Manila, GMT+8) using *PH fields. Pass fresh:true for an immediate Pumble+Amare delta check, or full:true for verbose per-source arrays.",
    {
      hours: z.number().min(1).max(168).optional(),
      todayPh: z.boolean().optional(),
      sources: z
        .array(z.enum(["pumble", "monday", "wordpress", "checkout", "amare", "cms", "gmail", "drive", "klaviyo"]))
        .optional(),
      fresh: z.boolean().optional(),
      full: z.boolean().optional(),
      limit: z.number().int().min(5).max(60).optional(),
    },
    async ({ hours, todayPh, sources, fresh, full, limit }) => {
      const nowMs = Date.now();
      const hrs = hours ?? 24;
      const sinceMs = todayPh ? Date.parse(manilaDayStartIso(nowMs)) : nowMs - hrs * 3600_000;
      const sinceIso = new Date(sinceMs).toISOString();
      const sourceFilter = sources?.length ? new Set(sources) : null;
      const cap = limit ?? 20;

      const freshResults: Record<string, { status: string; skipped?: boolean; error?: string }> = {};
      if (fresh) {
        const runFresh = async (name: "pumble" | "amare", fn: () => Promise<{ status: string }>) => {
          try {
          const leased = await withSourceLease(deps.kv, name, 120, fn, deps.db);
            if (leased.skipped) {
              freshResults[name] = { status: "skipped", skipped: true, error: leased.reason };
            } else {
              freshResults[name] = { status: leased.value.status };
            }
          } catch (e) {
            freshResults[name] = { status: "error", error: e instanceof Error ? e.message : String(e) };
          }
        };
        await Promise.all([
          !sourceFilter || sourceFilter.has("pumble") ? runFresh("pumble", () => syncPumbleSource(deps, true)) : Promise.resolve(),
          !sourceFilter || sourceFilter.has("amare") ? runFresh("amare", () => syncAmareSource(deps, true)) : Promise.resolve(),
        ]);
      }

      const [syncStates, feedRows, feedTotalRow, pumMsgs, monItems, monUpdates, awPosts, gmailRows, driveRows, openAsksRows, answeredAsksRows, chkDiff, wpDiff, cmsSnap, klavSnap] = await Promise.all([
        listAllSyncStates(deps.db),
        deps.db
          .prepare("SELECT ts, source, kind, ref_id, container, actor, title, summary, link FROM change_feed WHERE owner_user_id IN (?1, ?2) AND ts >= ?3 ORDER BY ts DESC LIMIT 60")
          .bind(actorUserId, WORKSPACE_USER_ID, sinceIso)
          .all<{ ts: string; source: string; kind: string; ref_id: string; container: string; actor: string; title: string; summary: string; link: string | null }>(),
        deps.db
          .prepare("SELECT COUNT(*) as c FROM change_feed WHERE owner_user_id IN (?1, ?2) AND ts >= ?3")
          .bind(actorUserId, WORKSPACE_USER_ID, sinceIso)
          .first<{ c: number }>(),
        deps.pumble.messagesSince(sinceMs, 40),
        deps.monday.itemsSince(sinceIso, 30),
        deps.monday.updatesSince(sinceIso, 25),
        deps.amare.postsSince(sinceIso, 25),
        deps.db
          .prepare("SELECT id, thread_id, account_email, sender, subject, snippet, ts, is_unread FROM gmail_messages WHERE owner_user_id = ?1 AND ts >= ?2 ORDER BY ts DESC LIMIT 25")
          .bind(actorUserId, sinceIso)
          .all<{ id: string; thread_id: string | null; account_email: string; sender: string; subject: string; snippet: string; ts: string; is_unread: number }>(),
        deps.db
          .prepare("SELECT id, account_email, name, mime_type, drive_id, modified_at, web_view_link FROM drive_files WHERE owner_user_id = ?1 AND trashed = 0 AND modified_at >= ?2 ORDER BY modified_at DESC LIMIT 25")
          .bind(actorUserId, sinceIso)
          .all<{ id: string; account_email: string; name: string; mime_type: string; drive_id: string | null; modified_at: string; web_view_link: string | null }>(),
        deps.db
          .prepare("SELECT id, source, source_ref, ask_text, owner, due_date, status, evidence_url, updated_at FROM open_asks WHERE owner_user_id IN (?1, ?2) AND status = 'open' ORDER BY updated_at DESC LIMIT 30")
          .bind(actorUserId, WORKSPACE_USER_ID)
          .all(),
        deps.db
          .prepare("SELECT id, source, source_ref, ask_text, owner, status, evidence_url, updated_at FROM open_asks WHERE owner_user_id IN (?1, ?2) AND status IN ('answered', 'likely_cleared') ORDER BY updated_at DESC LIMIT 15")
          .bind(actorUserId, WORKSPACE_USER_ID)
          .all(),
        getSourceSnapshot<Record<string, unknown>>(deps.db, "checkout_diff"),
        getSourceSnapshot<Record<string, unknown>>(deps.db, "wordpress_diff"),
        getSourceSnapshot<Record<string, unknown>>(deps.db, "cms_summary"),
        getSourceSnapshot<Record<string, unknown>>(deps.db, "klaviyo_summary"),
      ]);
      const siteHealth = watchdog ? await watchdog.getSiteHealth().catch(() => null) : null;

      const filteredFeed = sourceFilter ? feedRows.results.filter((r) => sourceFilter.has(r.source as never)) : feedRows.results;
      const totalFeedInWindow = sourceFilter ? filteredFeed.length : (feedTotalRow?.c ?? filteredFeed.length);
      const truncated = {
        changes: filteredFeed.length > cap || totalFeedInWindow > filteredFeed.length,
        pumble: pumMsgs.length >= 40,
        monday: monItems.length >= 30,
        monComments: monUpdates.length >= 25,
        amare: awPosts.length >= 25,
        gmail: gmailRows.results.length >= 25,
        drive: driveRows.results.length >= 25,
        openAsks: openAsksRows.results.length >= 30,
      };
      const anyTruncated = Object.values(truncated).some(Boolean);
      const filteredStates = sourceFilter ? syncStates.filter((s) => sourceFilter.has(s.source as never)) : syncStates;

      const compactCms = cmsSnap?.payload
        ? {
            campaigns: (cmsSnap.payload as { campaignsCount?: number }).campaignsCount ?? 0,
            active: ((cmsSnap.payload as { activeCampaigns?: Array<{ slug?: string; status?: string; endAt?: string }> }).activeCampaigns || []).map((c) => ({
              slug: c.slug,
              status: c.status,
              endAt: c.endAt,
            })),
            draftInWindow: ((cmsSnap.payload as { draftCampaignsInWindow?: Array<{ slug?: string }> }).draftCampaignsInWindow || []).map((c) => c.slug),
            landingPages: (cmsSnap.payload as { landingPagesCount?: number }).landingPagesCount ?? 0,
            publishedPages: (cmsSnap.payload as { publishedLandingPages?: number }).publishedLandingPages ?? null,
            draftPages: (cmsSnap.payload as { draftLandingPages?: number }).draftLandingPages ?? null,
          }
        : null;
      const compactKlaviyo = klavSnap?.payload
        ? {
            emailCampaigns: (klavSnap.payload as { emailCampaignsCount?: number }).emailCampaignsCount ?? 0,
            liveFlows: (klavSnap.payload as { liveFlowsCount?: number }).liveFlowsCount ?? 0,
            flows: (klavSnap.payload as { flowsCount?: number }).flowsCount ?? 0,
            lists: (klavSnap.payload as { listsCount?: number }).listsCount ?? 0,
            segments: (klavSnap.payload as { segmentsCount?: number }).segmentsCount ?? 0,
            newestAt: (klavSnap.payload as { newestAt?: string | null }).newestAt ?? null,
          }
        : null;
      const compactCheckout = chkDiff?.payload
        ? {
            splits: ((chkDiff.payload as { splitDeltas?: Array<{ name: string; status: string; leader: string; day: string; visitors: number; orders: number; ordersDelta: number }> }).splitDeltas || []).map((d) => ({
              name: d.name.slice(0, 70),
              status: d.status,
              leader: d.leader,
              day: d.day,
              visitors: d.visitors,
              orders: d.orders,
              ...(d.ordersDelta ? { ordersDelta: d.ordersDelta } : {}),
            })),
            changedOffers: (chkDiff.payload as { changedOffersCount?: number }).changedOffersCount ?? 0,
            changedPages: (chkDiff.payload as { changedPagesCount?: number }).changedPagesCount ?? 0,
          }
        : null;

      if (!full) {
        return {
          windowHours: hrs,
          manilaDate: formatPhDateStamp(nowMs),
          generatedAt: new Date(nowMs).toISOString(),
          generatedAtPH: formatPhTime(nowMs),
          freshChecked: Boolean(fresh),
          ...(fresh ? { freshResults } : {}),
          truncated: anyTruncated,
          sourceHealth: filteredStates.map((s) => ({
            src: s.source,
            st: s.status,
            ...(s.partial ? { partial: true } : {}),
            ageMin: s.ageMinutes,
            ...(s.lastSyncAt ? { age: formatRelativeAge(s.lastSyncAt, nowMs), lastSyncAtPH: formatPhTime(s.lastSyncAt) } : {}),
            ...(s.newestAt ? { newestAtPH: formatPhTime(s.newestAt) } : {}),
            ...(s.fetchedCount !== null ? { got: s.fetchedCount } : {}),
            ...(s.expectedCount !== null ? { exp: s.expectedCount } : {}),
            ...(s.pagesFetched ? { pages: s.pagesFetched } : {}),
            ...(s.suspectRoundCount ? { suspect: true } : {}),
            ...(s.consecutiveFailures ? { fails: s.consecutiveFailures } : {}),
            ...(s.lastError ? { err: s.lastError.slice(0, 80) } : {}),
          })),
          counts: {
            feed: filteredFeed.length,
            feedTotal: totalFeedInWindow,
            pumble: pumMsgs.length,
            monday: monItems.length,
            monComments: monUpdates.length,
            amare: awPosts.length,
            gmail: gmailRows.results.length,
            drive: driveRows.results.length,
            openAsks: openAsksRows.results.length,
            suggestedClearedAsks: answeredAsksRows.results.length,
          },
          changes: filteredFeed.slice(0, cap).map((e) => ({
            at: e.ts.slice(0, 16),
            atPH: formatPhTime(e.ts),
            src: e.source,
            in: e.container.slice(0, 48),
            ...(e.actor ? { by: e.actor.slice(0, 40) } : {}),
            text: (e.summary || e.title).slice(0, 140),
            ...(e.link ? { link: e.link } : {}),
          })),
          openAsks: (openAsksRows.results as Array<{ id: string; source: string; source_ref?: string; owner?: string; status: string; ask_text: string }>).slice(0, 10).map((a) => ({
            id: a.id,
            src: a.source,
            by: a.owner,
            st: a.status,
            ask: a.ask_text.slice(0, 130),
          })),
          answeredOrSuggestedAsks: (answeredAsksRows.results as Array<{ id: string; source: string; owner?: string; status: string; evidence_url?: string; ask_text: string }>).slice(0, 8).map((a) => ({
            id: a.id,
            src: a.source,
            by: a.owner,
            st: a.status,
            ...(a.evidence_url ? { evidence: a.evidence_url } : {}),
            ask: a.ask_text.slice(0, 100),
          })),
          live: {
            checkout: compactCheckout,
            cms: compactCms,
            klaviyo: compactKlaviyo,
            wordpress: wpDiff?.payload ?? null,
            ...(siteHealth
              ? {
                  siteHealth: {
                    checkedAtPH: siteHealth.generatedAtPh,
                    stale: siteHealth.stale,
                    passing: siteHealth.counts.passing,
                    failing: siteHealth.counts.failing,
                    warning: siteHealth.counts.warning,
                    totalTargets: siteHealth.counts.totalTargets,
                    openIncidents: siteHealth.counts.openIncidents,
                    criticalIncidents: siteHealth.counts.criticalIncidents,
                    cmsMedianTtfbMs: siteHealth.performance.cmsMedianTtfbMs,
                    wpMedianTtfbMs: siteHealth.performance.wpMedianTtfbMs,
                    migrationReady: siteHealth.migrations.readyOrVerified,
                    migrationTotal: siteHealth.migrations.totalPairs,
                    incidents: siteHealth.incidents.slice(0, 5).map((i) => ({
                      sev: i.severity,
                      title: i.title,
                      detail: i.detail.slice(0, 120),
                      url: i.url,
                    })),
                  },
                }
              : {}),
          },
        };
      }

      return {
        windowHours: hrs,
        manilaDate: formatPhDateStamp(nowMs),
        since: sinceIso,
        freshChecked: Boolean(fresh),
        ...(fresh ? { freshResults } : {}),
        truncated,
        generatedAt: new Date().toISOString(),
        sourceHealth: filteredStates.map((s) => ({
          source: s.source,
          status: s.status,
          partial: s.partial,
          ageMinutes: s.ageMinutes,
          newestAt: s.newestAt,
          expectedCount: s.expectedCount,
          fetchedCount: s.fetchedCount,
          pagesFetched: s.pagesFetched,
          suspectRoundCount: s.suspectRoundCount,
          lastFullReconcileAt: s.lastFullReconcileAt,
          reconcileDrift: s.reconcileDrift,
          consecutiveFailures: s.consecutiveFailures,
          ...(s.lastError ? { lastError: s.lastError } : {}),
        })),
        counts: {
          changeFeedEvents: filteredFeed.length,
          changeFeedTotal: totalFeedInWindow,
          pumbleMessages: pumMsgs.length,
          mondayItems: monItems.length,
          mondayComments: monUpdates.length,
          amarePosts: awPosts.length,
          gmailMessages: gmailRows.results.length,
          driveFiles: driveRows.results.length,
          openAsks: openAsksRows.results.length,
          answeredOrSuggestedAsks: answeredAsksRows.results.length,
        },
        changeFeed: filteredFeed.slice(0, 30),
        pumble: !sourceFilter || sourceFilter.has("pumble") ? pumMsgs.slice(0, 20).map((m) => ({
          id: m.id,
          ch: m.channel_name || m.channel_id,
          by: m.author_name,
          at: new Date(m.ts).toISOString(),
          threadRootId: m.thread_root_id,
          text: m.text.slice(0, 280),
        })) : undefined,
        mondayCards: !sourceFilter || sourceFilter.has("monday") ? monItems.slice(0, 15) : undefined,
        mondayComments: !sourceFilter || sourceFilter.has("monday") ? monUpdates.slice(0, 15).map((u) => ({
          itemId: u.item_id,
          item: u.item_name,
          by: u.author_name,
          at: u.created_at,
          body: u.body.slice(0, 260),
        })) : undefined,
        amareWorkPosts: !sourceFilter || sourceFilter.has("amare") ? awPosts.slice(0, 15).map((p) => ({
          id: p.id,
          conv: p.conv_name,
          by: p.author_name,
          at: p.created_at,
          body: p.body.slice(0, 260),
        })) : undefined,
        gmail: !sourceFilter || sourceFilter.has("gmail") ? gmailRows.results.slice(0, 20).map((g) => ({
          id: g.id,
          acct: g.account_email,
          from: g.sender,
          subject: g.subject,
          at: g.ts,
          unread: Boolean(g.is_unread),
          snippet: g.snippet.slice(0, 220),
        })) : undefined,
        drive: !sourceFilter || sourceFilter.has("drive") ? driveRows.results.slice(0, 20).map((d) => ({
          id: d.id,
          acct: d.account_email,
          name: d.name,
          mime: d.mime_type,
          modified: d.modified_at,
          link: d.web_view_link,
        })) : undefined,
        checkoutDiff: !sourceFilter || sourceFilter.has("checkout") ? (chkDiff?.payload ?? null) : undefined,
        wordpressDiff: !sourceFilter || sourceFilter.has("wordpress") ? (wpDiff?.payload ?? null) : undefined,
        cms: !sourceFilter || sourceFilter.has("cms") ? (cmsSnap?.payload ?? null) : undefined,
        klaviyo: !sourceFilter || sourceFilter.has("klaviyo") ? (klavSnap?.payload ?? null) : undefined,
        openAsks: openAsksRows.results,
        answeredOrSuggestedAsks: answeredAsksRows.results,
      };
    },
    true,
  );

  reg(
    "zenith_open_asks",
    "intelligence",
    "Read, add, or clear items in the persistent cross-run open asks ledger stored in D1.",
    {
      action: z.enum(["list", "add", "clear"]).optional(),
      status: z.enum(["open", "answered", "likely_cleared", "cleared", "all"]).optional(),
      id: z.string().optional(),
      source: z.string().optional(),
      sourceRef: z.string().optional(),
      askText: z.string().optional(),
      owner: z.string().optional(),
      dueDate: z.string().optional(),
      evidenceUrl: z.string().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    async (a) => {
      const mode = a.action || "list";
      if (mode === "add") {
        if (!a.askText) throw new Error("askText is required to add an open ask");
        const id = a.id || `manual:${crypto.randomUUID().slice(0, 12)}`;
        await upsertOpenAsks(deps.db, [
          {
            id,
            ownerUserId: actorUserId,
            source: a.source || "manual",
            sourceRef: a.sourceRef,
            askText: a.askText,
            owner: a.owner,
            dueDate: a.dueDate,
            status: "open",
            evidenceUrl: a.evidenceUrl,
          },
        ]);
        return { ok: true, id, status: "open" };
      }
      if (mode === "clear") {
        if (!a.id) throw new Error("id is required to clear an open ask");
        const now = new Date().toISOString();
        await deps.db
          .prepare("UPDATE open_asks SET status = 'cleared', cleared_at = ?1, updated_at = ?1 WHERE id = ?2 AND owner_user_id IN (?3, ?4)")
          .bind(now, a.id, actorUserId, WORKSPACE_USER_ID)
          .run();
        return { ok: true, id: a.id, status: "cleared", clearedAt: now };
      }
      const st = a.status || "open";
      const lim = a.limit ?? 40;
      const rows =
        st === "all"
          ? await deps.db.prepare("SELECT * FROM open_asks WHERE owner_user_id IN (?1, ?2) ORDER BY updated_at DESC LIMIT ?3").bind(actorUserId, WORKSPACE_USER_ID, lim).all()
          : await deps.db.prepare("SELECT * FROM open_asks WHERE owner_user_id IN (?1, ?2) AND status = ?3 ORDER BY updated_at DESC LIMIT ?4").bind(actorUserId, WORKSPACE_USER_ID, st, lim).all();
      return { count: rows.results.length, asks: rows.results };
    },
  );

  reg(
    "zenith_read_linked_doc",
    "intelligence",
    "Resolve and read any Google Doc, Google Sheet, or Drive file URL mentioned in Pumble, Monday, or Gmail across all connected Google accounts.",
    {
      url: z.string().url(),
      sheetRange: z.string().optional(),
      maxChars: z.number().int().min(500).max(50_000).optional(),
    },
    async ({ url, sheetRange, maxChars }) => {
      const parsed = parseGoogleDocOrSheetUrl(url);
      if (!parsed) throw new Error("URL is not a recognized Google Docs, Sheets, or Drive file link");
      const cap = maxChars ?? 12_000;

      // Prefer the user's direct official Google OAuth connection before falling back to Composio
      if (deps.googleDirect && (await deps.googleDirect.isConnected().catch(() => false))) {
        try {
          const meta = (await deps.googleDirect.api(
            `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parsed.id)}?supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,webViewLink`,
          )) as Record<string, unknown>;
          const mime = String(meta?.mimeType || "");
          if (parsed.kind === "sheet" || mime === "application/vnd.google-apps.spreadsheet") {
            const sheet = await deps.googleDirect.readGoogleSheetSummary(parsed.id);
            return { found: true, mode: "google_direct_oauth", kind: "sheet", metadata: meta, tabs: sheet.sheets, rows: sheet.preview };
          }
          if (parsed.kind === "doc" || mime === "application/vnd.google-apps.document") {
            const doc = await deps.googleDirect.readGoogleDocText(parsed.id);
            return { found: true, mode: "google_direct_oauth", kind: "doc", metadata: meta, title: doc.title, truncated: doc.text.length > cap, text: doc.text.slice(0, cap) };
          }
          return { found: true, mode: "google_direct_oauth", kind: "drive_file", metadata: meta };
        } catch {
          // Fall through to Composio fallback if direct access cannot read this file
        }
      }

      if (actorUserId !== WORKSPACE_USER_ID) {
        return { found: false, url, parsed, error: "Connect your Google account on /connections to read Drive documents." };
      }
      const driveAccts = await deps.composio.listConnectedAccounts("googledrive");
      const activeDrive = driveAccts.accounts.filter((a) => a.status === "ACTIVE" && a.toolkit === "googledrive");
      if (activeDrive.length === 0) throw new Error("No active Google Drive account in Composio");

      let matchedAccount: { id: string; userId: string } | null = null;
      let metadata: Record<string, unknown> | null = null;
      for (const acct of activeDrive) {
        try {
          const metaRes = (await deps.composio.proxyExecute({
            connectedAccountId: String(acct.id),
            endpoint: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parsed.id)}?supportsAllDrives=true&fields=id,name,mimeType,modifiedTime,webViewLink,owners`,
            method: "GET",
          })) as { data?: Record<string, unknown> };
          if (metaRes?.data?.id) {
            matchedAccount = { id: String(acct.id), userId: String(acct.userId) };
            metadata = metaRes.data;
            break;
          }
        } catch {
          // Try next account
        }
      }
      if (!matchedAccount || !metadata) {
        return { found: false, url, parsed, error: "File not accessible from any connected Google Drive account" };
      }

      const mime = String(metadata.mimeType || "");
      if (parsed.kind === "sheet" || mime === "application/vnd.google-apps.spreadsheet") {
        const sheetAccts = await deps.composio.listConnectedAccounts("googlesheets");
        const activeSheet =
          sheetAccts.accounts.find((a) => a.status === "ACTIVE" && a.toolkit === "googlesheets" && a.userId === matchedAccount!.userId) ||
          sheetAccts.accounts.find((a) => a.status === "ACTIVE" && a.toolkit === "googlesheets");
        if (activeSheet) {
          // Read spreadsheet tabs + first sheet values cleanly via Sheets v4 proxy
          const ssMeta = (await deps.composio.proxyExecute({
            connectedAccountId: String(activeSheet.id),
            endpoint: `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(parsed.id)}?fields=properties.title,sheets.properties.title`,
            method: "GET",
          })) as { data?: { properties?: { title?: string }; sheets?: Array<{ properties?: { title?: string } }> } };
          const tabNames = (ssMeta?.data?.sheets || []).map((s) => s.properties?.title).filter(Boolean) as string[];
          const targetRange = sheetRange || (tabNames[0] ? `'${tabNames[0]}'!A1:Z80` : "A1:Z80");
          const vals = (await deps.composio.proxyExecute({
            connectedAccountId: String(activeSheet.id),
            endpoint: `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(parsed.id)}/values/${encodeURIComponent(targetRange)}`,
            method: "GET",
          })) as { data?: { range?: string; values?: unknown[][] } };
          return {
            found: true,
            kind: "sheet",
            accountUserId: matchedAccount.userId,
            metadata,
            tabs: tabNames,
            range: vals?.data?.range || targetRange,
            rows: (vals?.data?.values || []).slice(0, 80),
          };
        }
      }

      if (parsed.kind === "doc" || mime === "application/vnd.google-apps.document") {
        const exp = (await deps.composio.proxyExecute({
          connectedAccountId: matchedAccount.id,
          endpoint: `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parsed.id)}/export?mimeType=text/plain`,
          method: "GET",
        })) as { data?: unknown };
        const rawText = typeof exp?.data === "string" ? exp.data : JSON.stringify(exp?.data ?? "");
        return {
          found: true,
          kind: "doc",
          accountUserId: matchedAccount.userId,
          metadata,
          truncated: rawText.length > cap,
          content: rawText.slice(0, cap),
        };
      }

      return { found: true, kind: "drive_file", accountUserId: matchedAccount.userId, metadata };
    },
    true,
  );

  reg(
    "zenith_rebuild_search_index",
    "intelligence",
    "Rebuild the D1 FTS5 full-text search index across all stored Pumble messages, Monday cards, Monday comments, and Amare Work posts.",
    {},
    async () => {
      const counts = await rebuildFtsFromStore(deps.db);
      return { ok: true, indexed: counts };
    },
  );

  reg(
    "zenith_sync_verify",
    "intelligence",
    "Verify always-on sync accuracy by comparing live API counts and newest timestamps against D1 store and sync_state across all 9 sources. Returns per-source pass/fail with Philippine time (*PH) timestamps.",
    {
      sources: z
        .array(z.enum(["pumble", "monday", "wordpress", "checkout", "amare", "cms", "gmail", "drive", "klaviyo"]))
        .optional(),
      liveCheckout: z.boolean().optional(),
    },
    async ({ sources, liveCheckout }) => {
      const picked = new Set(sources?.length ? sources : ["pumble", "monday", "wordpress", "checkout", "amare", "cms", "gmail", "drive", "klaviyo"]);
      const [states, cmsSnap, klavSnap, wpSnap, chkSnap] = await Promise.all([
        listAllSyncStates(deps.db),
        getSourceSnapshot<Record<string, unknown>>(deps.db, "cms_summary"),
        getSourceSnapshot<Record<string, unknown>>(deps.db, "klaviyo_summary"),
        getSourceSnapshot<Array<Record<string, unknown>>>(deps.db, "wordpress_pages"),
        getSourceSnapshot<{ pages?: unknown[]; offers?: unknown[]; splitTests?: unknown[] }>(deps.db, "checkout_state"),
      ]);
      const stateBySource = new Map(states.map((s) => [s.source, s]));
      const checks: Record<string, Record<string, unknown>> = {};
      const tasks: Promise<void>[] = [];

      if (picked.has("cms")) {
        tasks.push(
          (async () => {
            try {
              const live = await deps.cms.syncSummary();
              const stored = cmsSnap?.payload || {};
              const st = stateBySource.get("cms");
              const storedPages = Number((stored as { landingPagesCount?: number }).landingPagesCount ?? 0);
              const storedActive = Array.isArray((stored as { activeCampaigns?: unknown[] }).activeCampaigns)
                ? (stored as { activeCampaigns: unknown[] }).activeCampaigns.length
                : 0;
              const pass =
                live.connected &&
                live.complete &&
                storedPages === live.landingPagesCount &&
                storedActive === live.activeCampaigns.length &&
                st?.status === "complete";
              checks.cms = {
                pass,
                status: st?.status ?? "missing",
                live: { landingPages: live.landingPagesCount, activeCampaigns: live.activeCampaigns.length, campaigns: live.campaignsCount, newestAt: live.newestAt },
                stored: { landingPages: storedPages, activeCampaigns: storedActive, newestAt: st?.newestAt ?? null },
                errors: live.errors,
              };
            } catch (e) {
              checks.cms = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("wordpress")) {
        tasks.push(
          (async () => {
            try {
              const first = await deps.wp.listContent({ type: "pages", page: 1, perPage: 5 });
              const storedCount = wpSnap?.payload?.length ?? 0;
              const st = stateBySource.get("wordpress");
              const liveNewest = first.items.reduce((acc, p) => {
                const m = normalizeIsoUtc(String((p as { modified?: string }).modified || ""), 8) || "";
                return m > acc ? m : acc;
              }, "");
              const pass = storedCount === first.total && st?.status === "complete" && Boolean(st?.newestAt?.endsWith("Z"));
              checks.wordpress = {
                pass,
                status: st?.status ?? "missing",
                live: { totalPages: first.total, sampleNewestAt: liveNewest || null },
                stored: { pages: storedCount, newestAt: st?.newestAt ?? null },
              };
            } catch (e) {
              checks.wordpress = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("klaviyo")) {
        tasks.push(
          (async () => {
            try {
              const live = await deps.klaviyo.syncSummary();
              const stored = klavSnap?.payload || {};
              const st = stateBySource.get("klaviyo");
              const storedEmail = Number((stored as { emailCampaignsCount?: number }).emailCampaignsCount ?? 0);
              const storedFlows = Number((stored as { flowsCount?: number }).flowsCount ?? 0);
              const storedLists = Number((stored as { listsCount?: number }).listsCount ?? 0);
              const pass =
                live.complete &&
                storedEmail === live.emailCampaignsCount &&
                storedFlows === live.flowsCount &&
                storedLists === live.listsCount &&
                st?.status === "complete" &&
                Boolean(st?.newestAt?.endsWith("Z"));
              checks.klaviyo = {
                pass,
                status: st?.status ?? "missing",
                live: { emailCampaigns: live.emailCampaignsCount, flows: live.flowsCount, lists: live.listsCount, segments: live.segmentsCount, newestAt: live.newestAt },
                stored: { emailCampaigns: storedEmail, flows: storedFlows, lists: storedLists, newestAt: st?.newestAt ?? null },
              };
            } catch (e) {
              checks.klaviyo = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("monday")) {
        tasks.push(
          (async () => {
            try {
              const [stInfo, boards, badUpdates] = await Promise.all([
                deps.monday.status(),
                deps.monday.listBoards(),
                deps.db.prepare("SELECT COUNT(*) as c FROM monday_updates WHERE body LIKE '%proce %'").first<{ c: number }>(),
              ]);
              const st = stateBySource.get("monday");
              const expected = st?.expectedCount ?? boards.boards.reduce((acc, b) => acc + Number((b as { items_count?: number }).items_count || 0), 0);
              const stored = stInfo.store.items;
              const zeroBoards = boards.boards
                .filter((b) => {
                  const exp = Number((b as { items_count?: number }).items_count || 0);
                  const got = Number((b as { items_stored?: number }).items_stored || 0);
                  return exp > 0 && got === 0;
                })
                .map((b) => ({ name: b.name, expected: (b as { items_count?: number }).items_count, stored: (b as { items_stored?: number }).items_stored }));
              const pass = st?.status === "complete" && zeroBoards.length === 0 && stored >= expected && (badUpdates?.c ?? 0) === 0;
              checks.monday = {
                pass,
                status: st?.status ?? "missing",
                expectedItems: expected,
                storedItems: stored,
                zeroBoards,
                corruptedUpdatesRemaining: badUpdates?.c ?? 0,
                newestAt: st?.newestAt ?? null,
              };
            } catch (e) {
              checks.monday = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("checkout")) {
        tasks.push(
          (async () => {
            try {
              const ov = await deps.checkout.overview(Boolean(liveCheckout));
              const st = stateBySource.get("checkout");
              const storedPages = chkSnap?.payload?.pages?.length ?? ov.pagesCount;
              const storedOffers = chkSnap?.payload?.offers?.length ?? ov.offersCount;
              const pagesExp = ov.pagesExpected ?? null;
              const offersExp = ov.offersExpected ?? null;
              const pagesOk = pagesExp !== null ? storedPages >= pagesExp : !isSuspectRoundCount(storedPages, null);
              const offersOk = offersExp !== null ? storedOffers >= offersExp : !isSuspectRoundCount(storedOffers, null);
              const pass = st?.status === "complete" && pagesOk && offersOk && storedPages > 0 && storedOffers > 0;
              checks.checkout = {
                pass,
                status: st?.status ?? "missing",
                pages: { stored: storedPages, expected: pagesExp },
                offers: { stored: storedOffers, expected: offersExp },
                splitTests: ov.splitTestsCount,
                newestAt: st?.newestAt ?? null,
              };
            } catch (e) {
              checks.checkout = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("pumble")) {
        tasks.push(
          (async () => {
            try {
              const pSt = await deps.pumble.status();
              const st = stateBySource.get("pumble");
              const formatsAligned = Boolean(pSt.store.newestAt && st?.newestAt && pSt.store.newestAt === st.newestAt);
              const pass = st?.status === "complete" && pSt.store.messages > 0 && formatsAligned;
              checks.pumble = {
                pass,
                status: st?.status ?? "missing",
                store: pSt.store,
                syncStateNewestAt: st?.newestAt ?? null,
                formatsAligned,
              };
            } catch (e) {
              checks.pumble = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("amare")) {
        tasks.push(
          (async () => {
            try {
              const aSt = await deps.amare.status();
              const st = stateBySource.get("amare");
              const pass = st?.status === "complete" && (aSt.webAlive || aSt.oauthConnected);
              checks.amare = {
                pass,
                status: st?.status ?? "missing",
                webAlive: aSt.webAlive,
                oauthConnected: aSt.oauthConnected,
                oauthExpiresAt: aSt.oauthExpiresAt,
                newestAt: st?.newestAt ?? null,
              };
            } catch (e) {
              checks.amare = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("gmail")) {
        tasks.push(
          (async () => {
            try {
              const row = await deps.db
                .prepare("SELECT COUNT(*) as c, MAX(ts) as max_ts FROM gmail_messages WHERE owner_user_id = ?1")
                .bind(actorUserId)
                .first<{ c: number; max_ts: string | null }>();
              const st = stateBySource.get("gmail");
              const pass = st?.status === "complete" && (row?.c ?? 0) > 0 && Boolean(st?.newestAt?.endsWith("Z"));
              checks.gmail = {
                pass,
                status: st?.status ?? "missing",
                storedMessages: row?.c ?? 0,
                storeNewestAt: row?.max_ts ?? null,
                syncStateNewestAt: st?.newestAt ?? null,
              };
            } catch (e) {
              checks.gmail = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      if (picked.has("drive")) {
        tasks.push(
          (async () => {
            try {
              const [activeRow, trashedRow] = await Promise.all([
                deps.db
                  .prepare("SELECT COUNT(*) as c, MAX(modified_at) as max_ts FROM drive_files WHERE owner_user_id = ?1 AND trashed = 0")
                  .bind(actorUserId)
                  .first<{ c: number; max_ts: string | null }>(),
                deps.db
                  .prepare("SELECT COUNT(*) as c FROM drive_files WHERE owner_user_id = ?1 AND trashed = 1")
                  .bind(actorUserId)
                  .first<{ c: number }>(),
              ]);
              const st = stateBySource.get("drive");
              const pass = st?.status === "complete" && !st?.lastError;
              checks.drive = {
                pass,
                status: st?.status ?? "missing",
                activeFiles: activeRow?.c ?? 0,
                trashedFiles: trashedRow?.c ?? 0,
                newestAt: st?.newestAt ?? activeRow?.max_ts ?? null,
              };
            } catch (e) {
              checks.drive = { pass: false, error: e instanceof Error ? e.message : String(e) };
            }
          })(),
        );
      }

      await Promise.all(tasks);
      const entries = Object.entries(checks);
      const passed = entries.filter(([, v]) => v.pass === true).length;
      const failedSources = entries.filter(([, v]) => v.pass !== true).map(([k]) => k);
      return {
        ok: failedSources.length === 0,
        checkedAt: new Date().toISOString(),
        passed,
        total: entries.length,
        failedSources,
        checks,
      };
    },
    true,
  );
}
