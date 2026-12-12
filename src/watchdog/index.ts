import { applyReview, checkoutSource, incidentPage, latestReviews, readPageEvidence, recordReview } from "./evidence.js";
import type { BrowserReport, ReviewDecision } from "./types.js";
import { WorkerEntrypoint } from "cloudflare:workers";
import { formatPhTime, formatRelativeAge } from "../shared/timePh.js";
import { isCampaignActiveAt, safeJsonParse, shortStableHash } from "../shared/intelligence.js";
import { syncFreshnessMinutes, validCampaignRow } from "../shared/syncScope.js";
import { runHttpProbe, type LiveProbeOutput } from "./probe.js";
import type {
  MigrationPairView,
  MigrationStage,
  ParityState,
  ProbeCheckItem,
  ProbeTelemetry,
  ProbeVerdict,
  SiteHealthSummary,
  WatchdogIncidentView,
  WatchdogQueueMsg,
  WatchdogTargetHealthView,
  WatchdogTargetRow,
} from "./types.js";

export interface WatchdogEnv {
  BRAND_NAME?: string;
  CMS_ORIGIN?: string;
  WP_ORIGIN?: string;
  CHECKOUT_HOSTS?: string;
  HEALTH_DB: D1Database;
  SYNC_DB: D1Database;
  WATCH_HTTP: Queue<WatchdogQueueMsg>;
}

const probeTickMs = 120_000;

function probeDeadline(checkedMs: number, intervalS = 1800) {
  return checkedMs + intervalS * 1000 + probeTickMs;
}

function currentInventory(source: string, saved: string | undefined, synced: string | null | undefined, now: number) {
  const captured = Date.parse(saved || "");
  const checked = Date.parse(synced || "");
  return captured <= checked && checked <= now && now - captured <= syncFreshnessMinutes(source, now) * 60_000;
}

function parseCheckoutHosts(raw: string | undefined): Set<string> {
  const out = new Set<string>(["ck.tryzenith.ph", "app.amaregroup.ph", "checkout.tryzenith.ph"]);
  for (const part of String(raw || "").split(",")) {
    const clean = part.trim().toLowerCase();
    if (clean) out.add(clean);
  }
  return out;
}

function median(nums: number[]): number | null {
  if (nums.length === 0) return null;
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

function normalizeSlug(raw: string): string {
  return raw.trim().toLowerCase().replace(/^\/+|\/+$/g, "");
}

interface CheckoutInventoryItem {
  path: string;
  slug: string;
  title: string;
  stage: string;
  orders7d: number;
}

export function parseLiveCheckoutInventory(
  payload: { pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>> } | null | undefined,
): { livePaths: Set<string>; liveItems: CheckoutInventoryItem[] } {
  const livePaths = new Set<string>();
  const byPath = new Map<string, CheckoutInventoryItem>();
  const pageRows = payload?.pages || [];
  const pathRe = /(?:^|\s|·)(\/[a-z0-9][a-z0-9._-]{2,80})/gi;
  for (const row of pageRows) {
    const stageRaw = String(row["Stage↕"] || row.Stage || row.stage || row.Status || row.status || "").trim();
    const isLive = !stageRaw || /^(live|active|in a split test|published)$/i.test(stageRaw);
    if (!isLive) continue;
    const pageCell = String(row["Page↕"] || row.Page || row.page || row.path || row.url || "").trim();
    const ordersRaw = String(row["Orders · 7d↕"] || row["Orders · 7d"] || row.orders || "0").replace(/,/g, "");
    const orders7d = Number.isFinite(Number(ordersRaw)) ? Number(ordersRaw) : 0;
    const title = pageCell.split(/\s+\//)[0]?.trim() || pageCell;
    const extracted: string[] = [];
    const explicitSlug = typeof row?.slug === "string" ? row.slug.trim() : "";
    if (explicitSlug && /^[a-z0-9][a-z0-9._-]{1,80}$/i.test(explicitSlug)) {
      extracted.push(`/${explicitSlug.replace(/^\/+|\/+$/g, "").toLowerCase()}`);
    }
    for (const val of Object.values(row || {})) {
      const s = String(val || "").trim();
      if (!s || s.startsWith("http://app.amaregroup.ph/admin/") || s.startsWith("https://app.amaregroup.ph/admin/")) continue;
      if (/^https?:\/\//i.test(s)) {
        try {
          const u = new URL(s);
          if (u.pathname && u.pathname !== "/" && !u.pathname.startsWith("/admin/")) {
            extracted.push(u.pathname.replace(/\/+$/, "").toLowerCase());
          }
        } catch {}
      } else {
        for (const m of s.matchAll(pathRe)) {
          const p = m[1].replace(/\/+$/, "").toLowerCase();
          if (p && !p.startsWith("/admin/")) extracted.push(p);
        }
      }
    }
    for (const p of extracted) {
      livePaths.add(p);
      const tail = p.split("/").pop() || "";
      if (tail) livePaths.add(tail);
      const prev = byPath.get(p);
      if (!prev || orders7d > prev.orders7d) {
        byPath.set(p, { path: p, slug: p.replace(/^\/+/, ""), title: title || p, stage: stageRaw || "Live", orders7d });
      }
    }
  }
  return { livePaths, liveItems: [...byPath.values()].sort((a, b) => b.orders7d - a.orders7d || a.path.localeCompare(b.path)) };
}

async function loadKnownCheckoutPaths(syncDb: D1Database): Promise<Set<string>> {
  const snap = await syncDb
    .prepare(`SELECT p.payload_json,p.updated_at,s.last_sync_at FROM source_snapshots p
      JOIN sync_state s ON s.source='checkout' AND s.status='complete'
      WHERE p.kind IN ('checkout_state','checkout_overview') ORDER BY p.updated_at DESC LIMIT 1`)
    .first<{ payload_json: string; updated_at: string; last_sync_at: string }>()
    .catch(() => null);
  if (!snap?.payload_json || !currentInventory("checkout", snap.updated_at, snap.last_sync_at, Date.now())) return new Set<string>();
  const parsed = safeJsonParse<{ complete?: boolean; pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>> }>(snap.payload_json, {}).value;
  if (parsed.complete === false || !Array.isArray(parsed.pages)) return new Set<string>();
  return parseLiveCheckoutInventory(parsed).livePaths;
}

export async function syncInventoryFromSyncDb(env: WatchdogEnv): Promise<{ targetsUpserted: number; pairsUpserted: number; retiredTargets: number }> {
  const nowMs = Date.now();
  const cmsOrigin = (env.CMS_ORIGIN || "https://promo.tryzenith.ph").replace(/\/+$/, "");
  const wpOrigin = (env.WP_ORIGIN || "https://lp.tryzenith.ph").replace(/\/+$/, "");
  const checkoutOrigin = "https://ck.tryzenith.ph";

  const [cmsSnapRow, wpSnapRow, ckSnapRow, syncRowsRes] = await Promise.all([
    env.SYNC_DB.prepare("SELECT payload_json,updated_at FROM source_snapshots WHERE kind = 'cms_summary'").first<{ payload_json: string; updated_at: string }>().catch(() => null),
    env.SYNC_DB.prepare("SELECT payload_json,updated_at FROM source_snapshots WHERE kind = 'wordpress_pages'").first<{ payload_json: string; updated_at: string }>().catch(() => null),
    env.SYNC_DB.prepare("SELECT payload_json,updated_at FROM source_snapshots WHERE kind IN ('checkout_state', 'checkout_overview') ORDER BY updated_at DESC LIMIT 1").first<{ payload_json: string; updated_at: string }>().catch(() => null),
    env.SYNC_DB
      .prepare("SELECT source, status, last_sync_at, cursor_meta_json FROM sync_state WHERE source IN ('cms', 'wordpress', 'checkout')")
      .all<{ source: string; status: string; last_sync_at: string | null; cursor_meta_json: string | null }>()
      .catch(() => ({ results: [] as Array<{ source: string; status: string; last_sync_at: string | null; cursor_meta_json: string | null }> })),
  ]);
  const syncBySource = new Map((syncRowsRes.results || []).map((r) => [r.source, r]));
  const cmsSync = syncBySource.get("cms");
  const wpSync = syncBySource.get("wordpress");
  const ckSync = syncBySource.get("checkout");
  const wpSyncMeta = safeJsonParse<{ expectedCount?: number | null; fetchedCount?: number | null }>(wpSync?.cursor_meta_json, {}).value;
  const cmsMeta = safeJsonParse<{ expectedCount?: number | null; fetchedCount?: number | null }>(cmsSync?.cursor_meta_json, {});
  const cmsSyncMeta = cmsMeta.value;

  const cmsPayload = safeJsonParse<{
    complete?: boolean;
    publishedLandingPages?: number;
    activeCampaigns?: Array<{ slug?: string; landingPage?: string | null; status?: string; startAt?: string | null; endAt?: string | null }>;
    draftCampaignsInWindow?: Array<{ slug?: string; landingPage?: string | null }>;
    recentPages?: Array<{ id?: string; slug?: string; status?: string }>;
    publishedPagesList?: Array<{ id?: string; slug?: string; title?: string }>;
  }>(cmsSnapRow?.payload_json, {}).value;

  const wpPages = safeJsonParse<Array<{ id?: number; slug?: string; title?: string; status?: string; modified?: string; link?: string }>>(wpSnapRow?.payload_json, []).value;
  const ckPayload = safeJsonParse<{ pages?: Array<Record<string, string>>; offers?: Array<Record<string, string>> }>(ckSnapRow?.payload_json, {}).value;
  const ckInventory = parseLiveCheckoutInventory(ckPayload);
  const cmsAuthoritativeComplete =
    cmsSync?.status === "complete" &&
    currentInventory("cms", cmsSnapRow?.updated_at, cmsSync.last_sync_at, nowMs) &&
    !cmsMeta.corrupt && cmsPayload.complete === true &&
    Array.isArray(cmsPayload.publishedPagesList) &&
    typeof cmsPayload.publishedLandingPages === "number" &&
    cmsPayload.publishedPagesList.length === cmsPayload.publishedLandingPages &&
    new Set(cmsPayload.publishedPagesList.map(p => p?.slug).filter(Boolean)).size === cmsPayload.publishedLandingPages &&
    (cmsSyncMeta.expectedCount == null || cmsSyncMeta.fetchedCount === cmsSyncMeta.expectedCount);
  const wpAuthoritativeComplete =
    wpSync?.status === "complete" &&
    currentInventory("wordpress", wpSnapRow?.updated_at, wpSync.last_sync_at, nowMs) &&
    typeof wpSyncMeta.expectedCount === "number" &&
    wpSyncMeta.expectedCount >= 0 &&
    typeof wpSyncMeta.fetchedCount === "number" &&
    wpSyncMeta.fetchedCount === wpSyncMeta.expectedCount &&
    Array.isArray(wpPages) &&
    wpPages.length === wpSyncMeta.expectedCount &&
    new Set(wpPages.map(p => p?.id).filter(Boolean)).size === wpSyncMeta.expectedCount;
  const ckAuthoritativeComplete =
    ckSync?.status === "complete" &&
    currentInventory("checkout", ckSnapRow?.updated_at, ckSync.last_sync_at, nowMs) &&
    Array.isArray(ckPayload.pages) &&
    ckPayload.pages.length > 0;

  const activeCampaignByLp = new Map<string, string>();
  for (const c of cmsAuthoritativeComplete && Array.isArray(cmsPayload.activeCampaigns) ? cmsPayload.activeCampaigns : []) {
    if (!validCampaignRow(c, "published") || !isCampaignActiveAt({ ...c, status: "published" }, nowMs)) continue;
    const lp = normalizeSlug(String(c.landingPage || ""));
    if (lp && c.slug) activeCampaignByLp.set(lp, String(c.slug));
  }

  const desired: Array<{
    targetId: string;
    source: string;
    sourceRef: string;
    slug: string;
    title: string;
    url: string;
    kind: string;
    priority: number;
    intervalS: number;
    campaignSlug: string | null;
  }> = [];

  // Core platform health endpoints (priority 1, every 5 min)
  desired.push({
    targetId: "cms:health",
    source: "cms",
    sourceRef: "_zs/health",
    slug: "_zs/health",
    title: "Zenith CMS Edge Health",
    url: `${cmsOrigin}/_zs/health`,
    kind: "health_endpoint",
    priority: 1,
    intervalS: 300,
    campaignSlug: null,
  });

  const cmsBySlug = new Map<string, { targetId: string; url: string; title: string }>();
  const seenCmsSlugs = new Set<string>();
  // Include active campaign landing pages first (priority 5, every 5 min)
  for (const [lpSlug, campSlug] of activeCampaignByLp.entries()) {
    if (!lpSlug || seenCmsSlugs.has(lpSlug)) continue;
    seenCmsSlugs.add(lpSlug);
    const url = `${cmsOrigin}/${lpSlug}/`;
    const targetId = `cms:${lpSlug}`;
    cmsBySlug.set(lpSlug, { targetId, url, title: lpSlug });
    desired.push({
      targetId,
      source: "cms",
      sourceRef: lpSlug,
      slug: lpSlug,
      title: `${lpSlug} (Active campaign)`,
      url,
      kind: "landing_page",
      priority: 5,
      intervalS: 300,
      campaignSlug: campSlug,
    });
  }

  const cmsPublished = [
    ...(Array.isArray(cmsPayload.publishedPagesList) ? cmsPayload.publishedPagesList : []),
    ...(!cmsAuthoritativeComplete && Array.isArray(cmsPayload.recentPages) ? cmsPayload.recentPages : [])
      .filter(p => p && (!p.status || p.status === "published")),
  ];
  for (const p of cmsPublished) {
    const slug = normalizeSlug(String(p?.slug || ""));
    if (!slug || seenCmsSlugs.has(slug)) continue;
    seenCmsSlugs.add(slug);
    const url = `${cmsOrigin}/${slug}/`;
    const targetId = `cms:${slug}`;
    const cleanTitle = String((p as { title?: string }).title || slug).replace(/[\u2014\u2013]/g, "-").trim() || slug;
    cmsBySlug.set(slug, { targetId, url, title: cleanTitle });
    desired.push({
      targetId,
      source: "cms",
      sourceRef: String(p.id || slug),
      slug,
      title: cleanTitle,
      url,
      kind: "landing_page",
      priority: 20,
      intervalS: 1800,
      campaignSlug: activeCampaignByLp.get(slug) || null,
    });
  }

  // Ensure flagship published lp-1 is always tracked on CMS
  for (const flagship of ["lp-1"]) {
    if (!seenCmsSlugs.has(flagship)) {
      seenCmsSlugs.add(flagship);
      const url = `${cmsOrigin}/${flagship}/`;
      const targetId = `cms:${flagship}`;
      cmsBySlug.set(flagship, { targetId, url, title: flagship });
      desired.push({
        targetId,
        source: "cms",
        sourceRef: flagship,
        slug: flagship,
        title: flagship,
        url,
        kind: "landing_page",
        priority: 5,
        intervalS: 300,
        campaignSlug: activeCampaignByLp.get(flagship) || null,
      });
    }
  }

  // Include live and split-test checkout pages (API + shell probed together)
  for (const ck of ckInventory.liveItems) {
    if (!ck.slug) continue;
    const highTraffic = ck.orders7d > 0 || /split/i.test(ck.stage);
    desired.push({
      targetId: `ck:${ck.slug}`,
      source: "checkout",
      sourceRef: ck.slug,
      slug: ck.slug,
      title: ck.title.replace(/[\u2014\u2013]/g, "-").trim() || ck.slug,
      url: `${checkoutOrigin}/${ck.slug}`,
      kind: "checkout_page",
      priority: highTraffic ? 10 : 35,
      intervalS: highTraffic ? 900 : 3600,
      campaignSlug: null,
    });
  }

  // Include published WordPress pages (top priority if paired with CMS or lp-1, others every 2h)
  const wpBySlug = new Map<string, { targetId: string; url: string; title: string }>();
  for (const p of wpPages) {
    if (!p || (p.status && p.status !== "publish")) continue;
    const slug = normalizeSlug(String(p.slug || ""));
    if (!slug) continue;
    const rawLink = typeof p.link === "string" && /^https?:\/\//i.test(p.link) ? p.link : "";
    const url = rawLink || (slug === "home" ? `${wpOrigin}/` : `${wpOrigin}/${slug}/`);
    const targetId = `wp:${slug}`;
    const title =
      String(p.title || slug)
        .replace(/<[^>]+>/g, "")
        .replace(/[\u2014\u2013]/g, "-")
        .replace(/&#8211;|&#8212;|&ndash;|&mdash;/gi, "-")
        .trim() || slug;
    wpBySlug.set(slug, { targetId, url, title });
    const isKey = slug === "lp-1" || cmsBySlug.has(slug) || activeCampaignByLp.has(slug);
    desired.push({
      targetId,
      source: "wordpress",
      sourceRef: String(p.id || slug),
      slug,
      title,
      url,
      kind: "landing_page",
      priority: isKey ? 15 : 50,
      intervalS: slug === "lp-1" || activeCampaignByLp.has(slug) ? 300 : isKey ? 1800 : 7200,
      campaignSlug: activeCampaignByLp.get(slug) || null,
    });
  }

  const stmts: D1PreparedStatement[] = [];
  for (const t of desired) {
    stmts.push(
      env.HEALTH_DB
        .prepare(
          `INSERT INTO targets (target_id, brand_id, source, source_ref, slug, title, url, kind, priority, interval_s, next_due_ms, enabled, campaign_slug, expected_json, updated_ms)
           VALUES (?1, 'zenith', ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 1, ?11, '{}', ?12)
           ON CONFLICT(target_id) DO UPDATE SET
             title = excluded.title,
             url = excluded.url,
             priority = excluded.priority,
             interval_s = excluded.interval_s,
             next_due_ms = CASE WHEN excluded.interval_s < targets.interval_s OR excluded.url <> targets.url
               THEN MIN(targets.next_due_ms, excluded.updated_ms)
               WHEN targets.next_due_ms > excluded.updated_ms + excluded.interval_s * 1000
               THEN excluded.updated_ms
               ELSE targets.next_due_ms END,
             campaign_slug = excluded.campaign_slug,
             enabled = 1,
             updated_ms = excluded.updated_ms`,
        )
        .bind(t.targetId, t.source, t.sourceRef, t.slug, t.title.slice(0, 160), t.url, t.kind, t.priority, t.intervalS, nowMs, t.campaignSlug, nowMs),
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await env.HEALTH_DB.batch(stmts.slice(i, i + 50));
  }

  // Retire targets ONLY when the corresponding source sync & snapshot are independently verified complete
  let retiredTargets = 0;
  const desiredIds = new Set(desired.map((t) => t.targetId));
  const existingTargets = await env.HEALTH_DB
    .prepare("SELECT target_id, source, kind FROM targets WHERE brand_id = 'zenith' AND enabled = 1")
    .all<{ target_id: string; source: string; kind: string }>()
    .catch(() => ({ results: [] as Array<{ target_id: string; source: string; kind: string }> }));
  const retireStmts: D1PreparedStatement[] = [];
  for (const row of existingTargets.results || []) {
    if ((row.kind !== "landing_page" && row.kind !== "checkout_page") || desiredIds.has(row.target_id)) continue;
    if (
      (row.source === "cms" && cmsAuthoritativeComplete) ||
      (row.source === "wordpress" && wpAuthoritativeComplete) ||
      (row.source === "checkout" && ckAuthoritativeComplete)
    ) {
      retireStmts.push(env.HEALTH_DB.prepare("UPDATE targets SET enabled = 0, updated_ms = ?1 WHERE target_id = ?2").bind(nowMs, row.target_id));
      retiredTargets++;
    }
  }
  for (let i = 0; i < retireStmts.length; i += 50) {
    await env.HEALTH_DB.batch(retireStmts.slice(i, i + 50));
  }

  // Upsert WordPress -> CMS migration pairs automatically by matching slug
  const pairStmts: D1PreparedStatement[] = [];
  const pairedSlugs = new Set<string>([...cmsBySlug.keys()]);
  for (const slug of pairedSlugs) {
    const cms = cmsBySlug.get(slug);
    const wp = wpBySlug.get(slug);
    if (!cms) continue;
    const stage: MigrationStage = wp ? "mapped" : "cms_only";
    pairStmts.push(
      env.HEALTH_DB
        .prepare(
          `INSERT INTO migration_pairs (pair_id, brand_id, slug, wp_url, cms_url, wp_target_id, cms_target_id, stage, notes, updated_ms)
           VALUES (?1, 'zenith', ?2, ?3, ?4, ?5, ?6, ?7, '', ?8)
           ON CONFLICT(pair_id) DO UPDATE SET
             wp_url = CASE WHEN ?9 = 1 THEN excluded.wp_url ELSE COALESCE(NULLIF(excluded.wp_url, ''), migration_pairs.wp_url) END,
             cms_url = excluded.cms_url,
             wp_target_id = CASE WHEN ?9 = 1 THEN excluded.wp_target_id ELSE COALESCE(excluded.wp_target_id, migration_pairs.wp_target_id) END,
             cms_target_id = excluded.cms_target_id,
             stage = CASE WHEN ?9 = 1 AND excluded.wp_target_id IS NULL AND migration_pairs.stage NOT IN ('cut_over', 'verified') THEN 'cms_only' ELSE migration_pairs.stage END,
             updated_ms = excluded.updated_ms`,
        )
        .bind(`pair:${slug}`, slug, wp?.url || "", cms.url, wp?.targetId || null, cms.targetId, stage, nowMs, wpAuthoritativeComplete ? 1 : 0),
    );
  }
  for (let i = 0; i < pairStmts.length; i += 50) {
    await env.HEALTH_DB.batch(pairStmts.slice(i, i + 50));
  }
  if (cmsAuthoritativeComplete) {
    const existingPairs = await env.HEALTH_DB
      .prepare("SELECT pair_id, slug FROM migration_pairs WHERE brand_id = 'zenith'")
      .all<{ pair_id: string; slug: string }>()
      .catch(() => ({ results: [] as Array<{ pair_id: string; slug: string }> }));
    const delPairs: D1PreparedStatement[] = [];
    for (const ep of existingPairs.results || []) {
      if (!cmsBySlug.has(ep.slug)) {
        delPairs.push(env.HEALTH_DB.prepare("DELETE FROM migration_pairs WHERE pair_id = ?1").bind(ep.pair_id));
      }
    }
    for (let i = 0; i < delPairs.length; i += 50) {
      await env.HEALTH_DB.batch(delPairs.slice(i, i + 50));
    }
  }

  return { targetsUpserted: desired.length, pairsUpserted: pairStmts.length, retiredTargets };
}

async function recordProbeOutcome(
  env: WatchdogEnv,
  target: WatchdogTargetRow,
  out: LiveProbeOutput,
  queuedMs?: number,
): Promise<void> {
  const nowMs = Date.now();
  const prev = await env.HEALTH_DB
    .prepare("SELECT consecutive_failures, consecutive_passes FROM target_health WHERE target_id = ?1")
    .bind(target.target_id)
    .first<{ consecutive_failures: number; consecutive_passes: number }>()
    .catch(() => null);

  const isFail = out.verdict === "fail";
  const isPass = out.verdict === "pass";
  const consFail = isFail ? (prev?.consecutive_failures || 0) + 1 : 0;
  const consPass = isPass ? (prev?.consecutive_passes || 0) + 1 : 0;
  const brokenCheckoutCount = out.checks.filter((c) => c.code === "checkout_link_mismatch" || c.code === "missing_checkout_cta").length;
  const trackingCheck = out.checks.find((c) => c.code === "tracking_tags");
  const trackingOk = target.kind !== "landing_page" || trackingCheck?.verdict === "pass";
  // Anchor scheduled probes to the tick. Even a short HTTP request would otherwise cost another full tick.
  const anchor = queuedMs && queuedMs <= nowMs && nowMs - queuedMs < probeTickMs ? queuedMs : nowMs;
  const nextDueMs = anchor + target.interval_s * 1000;

  const stmts: D1PreparedStatement[] = [
    env.HEALTH_DB
      .prepare(
        `INSERT INTO probe_results (target_id, checked_ms, verdict, http_status, ttfb_ms, cache_status, final_url, checkout_links_json, tracking_json, checks_json, error_text)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
      )
      .bind(
        target.target_id,
        nowMs,
        out.verdict,
        out.httpStatus,
        out.ttfbMs,
        out.cacheStatus,
        out.finalUrl,
        JSON.stringify(out.checkoutLinks),
        JSON.stringify(out.tracking),
        JSON.stringify(out.checks),
        out.errorText,
      ),
    env.HEALTH_DB
      .prepare(
        `INSERT INTO target_health (target_id, checked_ms, verdict, http_status, ttfb_ms, cache_status, consecutive_failures, consecutive_passes, checkout_links_count, broken_checkout_count, tracking_ok, summary_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
         ON CONFLICT(target_id) DO UPDATE SET
           checked_ms = excluded.checked_ms,
           verdict = excluded.verdict,
           http_status = excluded.http_status,
           ttfb_ms = excluded.ttfb_ms,
           cache_status = excluded.cache_status,
           consecutive_failures = excluded.consecutive_failures,
           consecutive_passes = excluded.consecutive_passes,
           checkout_links_count = excluded.checkout_links_count,
           broken_checkout_count = excluded.broken_checkout_count,
           tracking_ok = excluded.tracking_ok,
           summary_json = excluded.summary_json`,
      )
      .bind(
        target.target_id,
        nowMs,
        out.verdict,
        out.httpStatus,
        out.ttfbMs,
        out.cacheStatus,
        consFail,
        consPass,
        out.checkoutLinks.length,
        brokenCheckoutCount,
        trackingOk ? 1 : 0,
        JSON.stringify({ checks: out.checks, tracking: out.tracking, finalUrl: out.finalUrl, checkoutLinks: out.checkoutLinks, telemetry: out.telemetry }),
      ),
    env.HEALTH_DB
      .prepare("UPDATE targets SET next_due_ms = ?1 WHERE target_id = ?2")
      .bind(nextDueMs, target.target_id),
  ];

  // Incident opening / auto-resolution lifecycle
  const failedChecks = out.checks.filter((c) => c.verdict === "fail" || c.verdict === "warn" || c.verdict === "blocked");
  const activeCodes = new Set(failedChecks.map((c) => c.code));
  for (const fc of failedChecks) {
    // Require 2 consecutive failures for critical HTTP outage unless already failing; open immediately on 2nd failure or soft_404
    if (fc.verdict === "fail" && consFail < 2 && fc.code !== "soft_404" && fc.code !== "health_json") continue;
    const fp = shortStableHash(`zenith|${target.target_id}|${fc.code}`);
    stmts.push(
      env.HEALTH_DB
        .prepare(
          `INSERT INTO incidents (incident_id, brand_id, fingerprint, target_id, url, check_code, severity, status, title, detail, opened_ms, last_seen_ms)
           VALUES (?1, 'zenith', ?2, ?3, ?4, ?5, ?6, 'open', ?7, ?8, ?9, ?9)
           ON CONFLICT(brand_id, fingerprint) WHERE resolved_ms IS NULL DO UPDATE SET
             severity = excluded.severity,
             detail = excluded.detail,
             last_seen_ms = excluded.last_seen_ms`,
        )
        .bind(
          `inc_${fp}_${nowMs}`,
          fp,
          target.target_id,
          target.url,
          fc.code,
          fc.severity,
          `${target.title || target.slug}: ${fc.code.replace(/_/g, " ")}`,
          fc.message,
          nowMs,
        ),
    );
  }

  // Auto-resolve open incidents for this target when passing cleanly (never resolve on blocked)
  if (out.verdict !== "blocked") {
    const openIncs = await env.HEALTH_DB
      .prepare("SELECT incident_id, check_code FROM incidents WHERE target_id = ?1 AND resolved_ms IS NULL")
      .bind(target.target_id)
      .all<{ incident_id: string; check_code: string }>()
      .catch(() => ({ results: [] as Array<{ incident_id: string; check_code: string }> }));
    for (const inc of openIncs.results || []) {
      if (inc.check_code === "checkout_link_mismatch" && !out.checks.some(c => c.code === "checkout_links_ok")) continue;
      if (!activeCodes.has(inc.check_code) && (consPass >= 1 || out.verdict === "pass")) {
        stmts.push(
          env.HEALTH_DB
            .prepare("UPDATE incidents SET status = 'resolved', resolved_ms = ?1, last_seen_ms = ?1 WHERE incident_id = ?2")
            .bind(nowMs, inc.incident_id),
        );
      }
    }
  }

  await env.HEALTH_DB.batch(stmts);
}

export function evaluateMigrationPair(args: {
  wpUrl: string;
  cmsUrl: string;
  currentStage: MigrationStage;
  nowMs?: number;
  wpIntervalS?: number;
  cmsIntervalS?: number;
  wp?: {
    verdict: string;
    ttfb_ms: number;
    checked_ms: number;
    cache_status: string;
    tracking_ok: number;
    broken_checkout_count: number;
    checkout_links_count: number;
    finalUrl?: string;
    checkoutLinks?: string[];
  };
  cms?: {
    verdict: string;
    ttfb_ms: number;
    checked_ms: number;
    cache_status: string;
    tracking_ok: number;
    broken_checkout_count: number;
    checkout_links_count: number;
    finalUrl?: string;
    checkoutLinks?: string[];
  };
}): {
  stage: MigrationStage;
  checkoutState: ParityState;
  trackingState: ParityState;
  speedComparable: boolean;
  speedNote: string;
  speedupPct: number | null;
  cmsRedirected: boolean;
  cmsFinalUrl: string | null;
  observationGapSec: number | null;
  notes: string;
} {
  const nowMs = args.nowMs ?? Date.now();
  const knownCaches = new Set(["HIT", "REVALIDATED", "MISS", "DYNAMIC", "BYPASS", "EXPIRED", "STALE", "UPDATING"]);
  const norm = (u: string) => u.replace(/\/+$/, "").toLowerCase();
  const normCheckoutSet = (links: string[] | undefined): { exact: Set<string>; bases: Set<string> } => {
    const exact = new Set<string>();
    const bases = new Set<string>();
    for (const raw of links || []) {
      try {
        const u = new URL(raw);
        const host = u.hostname.toLowerCase();
        const path = u.pathname.replace(/\/+$/, "").toLowerCase();
        bases.add(`${host}${path}`);
        const entries = [...u.searchParams.entries()].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
        const qs = new URLSearchParams(entries).toString();
        exact.add(`${u.origin}${u.pathname.replace(/\/+$/, "")}?${qs}`);
      } catch {
        const clean = raw.trim().toLowerCase();
        if (clean) {
          exact.add(clean);
          bases.add(clean.split("?")[0]);
        }
      }
    }
    return { exact, bases };
  };
  const setsEqual = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x));
  const wp = args.wp;
  const cms = args.cms;
  const cmsFinalUrl = cms?.finalUrl || null;
  const cmsRedirected = Boolean(cms && cmsFinalUrl && args.cmsUrl && norm(cmsFinalUrl) !== norm(args.cmsUrl));
  const wpRedirected = Boolean(wp && wp.finalUrl && args.wpUrl && norm(wp.finalUrl) !== norm(args.wpUrl));
  const wpTsValid = Boolean(wp && wp.checked_ms > 0 && wp.checked_ms <= nowMs && nowMs <= probeDeadline(wp.checked_ms, args.wpIntervalS));
  const cmsTsValid = Boolean(cms && cms.checked_ms > 0 && cms.checked_ms <= nowMs && nowMs <= probeDeadline(cms.checked_ms, args.cmsIntervalS));
  const observationGapSec = wp && cms && wp.checked_ms > 0 && cms.checked_ms > 0
    ? Math.round(Math.abs(cms.checked_ms - wp.checked_ms) / 1000)
    : null;

  // Checkout parity: require fresh timestamps and compare actual destinations (base paths + offer/tier params), never counts alone
  let checkoutState: ParityState = "unverified";
  let checkoutDetail = "";
  if (cms) {
    if (!cmsTsValid || (args.wpUrl && !wpTsValid)) {
      checkoutState = "unverified";
      checkoutDetail = "Stale or missing check timestamp";
    } else if (cms.broken_checkout_count > 0 || (wp && wp.broken_checkout_count > 0)) {
      checkoutState = "mismatch";
      checkoutDetail = "Broken checkout link detected";
    } else if (!args.wpUrl) {
      checkoutState = "not_applicable";
    } else if (!wp) {
      checkoutState = "unverified";
    } else if (wp.checkout_links_count === 0 && cms.checkout_links_count === 0) {
      checkoutState = "not_applicable";
    } else if (Array.isArray(wp.checkoutLinks) && Array.isArray(cms.checkoutLinks)) {
      const wpS = normCheckoutSet(wp.checkoutLinks);
      const cmsS = normCheckoutSet(cms.checkoutLinks);
      if (setsEqual(wpS.exact, cmsS.exact) && wpS.exact.size > 0) {
        checkoutState = "match";
      } else {
        const sharedBases = [...wpS.bases].filter((b) => cmsS.bases.has(b));
        checkoutState = "mismatch";
        checkoutDetail = sharedBases.length === 0
          ? `No shared checkout destination (WP ${wpS.bases.size} vs CMS ${cmsS.bases.size})`
          : `Checkout offer/tier links differ (WP ${wpS.exact.size} vs CMS ${cmsS.exact.size} on ${sharedBases.length} shared path)`;
      }
    } else {
      checkoutState = wp.checkout_links_count !== cms.checkout_links_count ? "mismatch" : "unverified";
      checkoutDetail = wp.checkout_links_count !== cms.checkout_links_count
        ? `Checkout link count differs (WP ${wp.checkout_links_count} vs CMS ${cms.checkout_links_count})`
        : "Destination URLs not captured yet";
    }
  }

  // Tracking parity: requires both sides checked (markup check only, not browser receipts)
  let trackingState: ParityState = "unverified";
  if (cms && cmsTsValid && (!args.wpUrl || (wp && wpTsValid))) {
    const cmsOk = cms.tracking_ok === 1;
    const wpOk = wp ? wp.tracking_ok === 1 : true;
    trackingState = cmsOk && wpOk ? "match" : "mismatch";
  }

  // Speed comparability: both passed, fresh positive timestamps <= 600s apart, neither redirected, known matching cache class
  let speedComparable = false;
  let speedNote = "Waiting for both sides to be checked";
  let speedupPct: number | null = null;
  if (wp && cms) {
    const wpCache = (wp.cache_status || "").trim().toUpperCase();
    const cmsCache = (cms.cache_status || "").trim().toUpperCase();
    if (!wpTsValid || !cmsTsValid) {
      speedNote = "Excluded: stale or missing check timestamp";
    } else if (wp.verdict !== "pass" || cms.verdict !== "pass") {
      speedNote = "Excluded: one side did not pass";
    } else if (!wp.finalUrl || !cms.finalUrl) {
      speedNote = "Excluded: missing destination";
    } else if (cmsRedirected || wpRedirected) {
      speedNote = cmsRedirected ? `Excluded: CMS redirected to ${cmsFinalUrl}` : `Excluded: WordPress redirected to ${wp.finalUrl}`;
    } else if (!knownCaches.has(wpCache) || !knownCaches.has(cmsCache)) {
      speedNote = `Excluded: unknown cache state (WP ${wpCache || "none"} vs CMS ${cmsCache || "none"})`;
    } else if (wpCache !== cmsCache) {
      speedNote = `Excluded: different cache states (WP ${wpCache} vs CMS ${cmsCache})`;
    } else if (observationGapSec === null || observationGapSec > 600) {
      speedNote = `Excluded: observations ${observationGapSec ?? "?"}s apart (>600s)`;
    } else if (wp.ttfb_ms > 0 && cms.ttfb_ms > 0) {
      speedComparable = true;
      speedupPct = Math.round(((wp.ttfb_ms - cms.ttfb_ms) / wp.ttfb_ms) * 1000) / 10;
      speedNote = `Comparable (${cmsCache}, ${observationGapSec}s apart)`;
    }
  }

  // Stage derivation: never mark ready if redirected, checkout mismatch, tracking mismatch, or missing WP baseline
  const notesParts: string[] = [];
  if (cmsRedirected) notesParts.push(`CMS redirects to ${cmsFinalUrl}`);
  if (wpRedirected) notesParts.push(`WordPress redirects to ${wp?.finalUrl}`);
  if (checkoutDetail) notesParts.push(checkoutDetail);
  if (checkoutState === "not_applicable") notesParts.push("No checkout links on either side");
  if (trackingState === "mismatch") notesParts.push("Tracking markup mismatch");

  let stage: MigrationStage = args.currentStage || "mapped";
  if (!args.wpUrl) {
    stage = cms?.verdict === "fail" ? "parity_failed" : "cms_only";
  } else if (stage !== "cut_over" && stage !== "verified") {
    if (!cms || !wp || !cmsTsValid || !wpTsValid) {
      stage = "mapped";
    } else if (cms.verdict === "fail" || wp.verdict === "fail" || cmsRedirected || wpRedirected || checkoutState === "mismatch" || trackingState === "mismatch") {
      stage = "parity_failed";
    } else if (cms.verdict === "pass" && wp.verdict === "pass" && checkoutState === "match" && trackingState === "match") {
      stage = "mapped";
      notesParts.push("Review candidate: URLs and tracking markup matched, needs human verification before ready");
    } else {
      stage = "mapped";
    }
  }

  return {
    stage,
    checkoutState,
    trackingState,
    speedComparable,
    speedNote,
    speedupPct,
    cmsRedirected,
    cmsFinalUrl,
    observationGapSec,
    notes: notesParts.join("; "),
  };
}

async function refreshMigrationMetrics(env: WatchdogEnv): Promise<void> {
  const nowMs = Date.now();
  const [pairsRes, healthRes, targetIntRes] = await Promise.all([
    env.HEALTH_DB
      .prepare("SELECT pair_id, wp_url, cms_url, wp_target_id, cms_target_id, stage FROM migration_pairs WHERE brand_id = 'zenith'")
      .all<{ pair_id: string; wp_url: string; cms_url: string; wp_target_id: string | null; cms_target_id: string | null; stage: string }>(),
    env.HEALTH_DB
      .prepare("SELECT target_id, checked_ms, verdict, ttfb_ms, cache_status, tracking_ok, broken_checkout_count, checkout_links_count, summary_json FROM target_health")
      .all<{ target_id: string; checked_ms: number; verdict: string; ttfb_ms: number; cache_status: string; tracking_ok: number; broken_checkout_count: number; checkout_links_count: number; summary_json: string }>(),
    env.HEALTH_DB
      .prepare("SELECT target_id, interval_s FROM targets WHERE brand_id = 'zenith'")
      .all<{ target_id: string; interval_s: number }>(),
  ]);
  const byId = new Map((healthRes.results || []).map((h) => [h.target_id, h]));
  const intervalById = new Map((targetIntRes.results || []).map((t) => [t.target_id, t.interval_s]));
  const stmts: D1PreparedStatement[] = [];
  for (const p of pairsRes.results || []) {
    const wp = p.wp_target_id ? byId.get(p.wp_target_id) : undefined;
    const cms = p.cms_target_id ? byId.get(p.cms_target_id) : undefined;
    if (!wp && !cms) continue;
    const wpSum = wp ? safeJsonParse<{ finalUrl?: string; checkoutLinks?: string[] }>(wp.summary_json, {}).value : undefined;
    const cmsSum = cms ? safeJsonParse<{ finalUrl?: string; checkoutLinks?: string[] }>(cms.summary_json, {}).value : undefined;
    const ev = evaluateMigrationPair({
      wpUrl: p.wp_url,
      cmsUrl: p.cms_url,
      currentStage: (p.stage as MigrationStage) || "mapped",
      nowMs,
      wpIntervalS: p.wp_target_id ? intervalById.get(p.wp_target_id) : undefined,
      cmsIntervalS: p.cms_target_id ? intervalById.get(p.cms_target_id) : undefined,
      wp: wp ? { ...wp, finalUrl: wpSum?.finalUrl, checkoutLinks: wpSum?.checkoutLinks } : undefined,
      cms: cms ? { ...cms, finalUrl: cmsSum?.finalUrl, checkoutLinks: cmsSum?.checkoutLinks } : undefined,
    });
    stmts.push(
      env.HEALTH_DB
        .prepare(
          `UPDATE migration_pairs
           SET wp_ttfb_ms = COALESCE(?1, wp_ttfb_ms),
               cms_ttfb_ms = COALESCE(?2, cms_ttfb_ms),
               tracking_parity = ?3,
               checkout_parity = ?4,
               stage = ?5,
               notes = ?6,
               updated_ms = ?7
           WHERE pair_id = ?8`,
        )
        .bind(
          wp?.ttfb_ms ?? null,
          cms?.ttfb_ms ?? null,
          ev.trackingState === "match" ? 1 : 0,
          ev.checkoutState === "match" ? 1 : 0,
          ev.stage,
          ev.notes,
          nowMs,
          p.pair_id,
        ),
    );
  }
  for (let i = 0; i < stmts.length; i += 50) {
    await env.HEALTH_DB.batch(stmts.slice(i, i + 50));
  }
}

export async function buildSiteHealthSummary(env: WatchdogEnv): Promise<SiteHealthSummary> {
  const nowMs = Date.now();
  const [targetsRes, healthRes, incRes, incCountsRes, pairsRes, reviews] = await Promise.all([
    env.HEALTH_DB.prepare("SELECT * FROM targets WHERE brand_id = 'zenith' AND enabled = 1 ORDER BY priority ASC, slug ASC").all<WatchdogTargetRow>(),
    env.HEALTH_DB.prepare("SELECT * FROM target_health").all<{
      target_id: string;
      checked_ms: number;
      verdict: ProbeVerdict;
      http_status: number;
      ttfb_ms: number;
      cache_status: string;
      checkout_links_count: number;
      broken_checkout_count: number;
      tracking_ok: number;
      summary_json: string;
    }>(),
    env.HEALTH_DB.prepare("SELECT * FROM incidents WHERE brand_id = 'zenith' AND resolved_ms IS NULL ORDER BY CASE severity WHEN 'critical' THEN 0 ELSE 1 END, last_seen_ms DESC LIMIT 50").all<{
      incident_id: string;
      target_id: string;
      url: string;
      check_code: string;
      severity: "critical" | "warning";
      title: string;
      detail: string;
      opened_ms: number;
      last_seen_ms: number;
    }>(),
    env.HEALTH_DB
      .prepare("SELECT severity, COUNT(*) as c FROM incidents WHERE brand_id = 'zenith' AND resolved_ms IS NULL GROUP BY severity")
      .all<{ severity: string; c: number }>(),
    env.HEALTH_DB.prepare("SELECT * FROM migration_pairs WHERE brand_id = 'zenith' ORDER BY CASE stage WHEN 'parity_failed' THEN 0 WHEN 'mapped' THEN 1 WHEN 'ready' THEN 2 ELSE 3 END, slug ASC").all<{
      pair_id: string;
      slug: string;
      wp_url: string;
      cms_url: string;
      wp_target_id: string | null;
      cms_target_id: string | null;
      wp_ttfb_ms: number | null;
      cms_ttfb_ms: number | null;
      stage: MigrationStage;
      tracking_parity: number;
      checkout_parity: number;
      notes: string;
    }>(),
    latestReviews(env.HEALTH_DB),
  ]);

  const healthById = new Map((healthRes.results || []).map((h) => [h.target_id, h]));
  const targetById = new Map((targetsRes.results || []).map((t) => [t.target_id, t]));
  const targets: WatchdogTargetHealthView[] = [];
  let passing = 0;
  let warning = 0;
  let failing = 0;
  let blocked = 0;
  let unchecked = 0;
  let staleTargets = 0;
  let newestCheckedMs = 0;
  const cmsTtfbs: number[] = [];
  const wpTtfbs: number[] = [];
  const checkoutShellTtfbs: number[] = [];
  const checkoutApiTtfbs: number[] = [];
  let cacheHits = 0;
  let cacheEligible = 0;
  let cacheStaleCount = 0;
  let cacheExpiredCount = 0;
  let redirectedCount = 0;

  for (const t of targetsRes.results || []) {
    const h = healthById.get(t.target_id);
    const verdict: ProbeVerdict = h?.verdict || "unknown";
    const currentUntilMs = h && h.checked_ms > 0 && h.checked_ms <= nowMs ? probeDeadline(h.checked_ms, t.interval_s) : null;
    const stale = Boolean(h && (currentUntilMs === null || nowMs > currentUntilMs));
    if (!h) unchecked++;
    else if (stale) staleTargets++;
    else if (verdict === "pass") passing++;
    else if (verdict === "warn") warning++;
    else if (verdict === "fail") failing++;
    else if (verdict === "blocked") blocked++;
    else unchecked++;

    const sumParsed = safeJsonParse<{ checks?: ProbeCheckItem[]; finalUrl?: string; telemetry?: ProbeTelemetry }>(h?.summary_json, {}).value;
    const normUrl = (u: string) => u.replace(/\/+$/, "").toLowerCase();
    const finalUrl = sumParsed.finalUrl || t.url;
    const redirected = Boolean(h && finalUrl && normUrl(finalUrl) !== normUrl(t.url));
    if (redirected && !stale) redirectedCount++;
    const telemetry = sumParsed.telemetry;

    if (h && !stale) {
      if (h.checked_ms > newestCheckedMs) newestCheckedMs = h.checked_ms;
      if (h.ttfb_ms > 0 && t.kind === "landing_page" && h.verdict === "pass" && !redirected) {
        if (t.source === "cms") cmsTtfbs.push(h.ttfb_ms);
        else if (t.source === "wordpress") wpTtfbs.push(h.ttfb_ms);
      }
      if (t.kind === "checkout_page" && h.verdict === "pass" && !redirected) {
        if (h.ttfb_ms > 0) checkoutShellTtfbs.push(h.ttfb_ms);
        if (telemetry?.checkoutApiTtfbMs && telemetry.checkoutApiTtfbMs > 0) checkoutApiTtfbs.push(telemetry.checkoutApiTtfbMs);
      }
      if (h.cache_status) {
        cacheEligible++;
        const cs = h.cache_status.toUpperCase();
        if (cs === "HIT" || cs === "REVALIDATED") cacheHits++;
        if (cs === "EXPIRED") cacheExpiredCount++;
        const overMaxAge =
          typeof telemetry?.cacheAgeSec === "number" &&
          typeof telemetry?.cacheMaxAgeSec === "number" &&
          telemetry.cacheMaxAgeSec > 0 &&
          telemetry.cacheAgeSec > telemetry.cacheMaxAgeSec;
        if (cs === "STALE" || cs === "EXPIRED" || overMaxAge) cacheStaleCount++;
      }
    }
    targets.push({
      targetId: t.target_id,
      source: t.source,
      slug: t.slug,
      title: t.title || t.slug,
      url: t.url,
      kind: t.kind,
      campaignSlug: t.campaign_slug || null,
      verdict,
      httpStatus: h?.http_status ?? 0,
      ttfbMs: stale ? 0 : h?.ttfb_ms ?? 0,
      cacheStatus: stale ? "" : h?.cache_status || "",
      finalUrl,
      redirected,
      checkoutLinksCount: h?.checkout_links_count ?? 0,
      brokenCheckoutCount: h?.broken_checkout_count ?? 0,
      stale,
      currentUntilMs,
      duePh: formatPhTime(t.next_due_ms),
      inventoryChecked: !stale && Boolean(sumParsed.checks?.some(c => c.code === "checkout_links_ok")),
      trackingOk: h?.tracking_ok === 1,
      trackingEvidence: t.kind !== "landing_page" ? "not_applicable" : h && h.tracking_ok === 1 ? "markup_tags" : "none",
      checkedPh: h ? formatPhTime(h.checked_ms) : null,
      checkedLabel: h ? formatRelativeAge(h.checked_ms, nowMs) : null,
      telemetry,
      checks: sumParsed.checks || [],
    });
  }

  const rankVerdict = (v: ProbeVerdict) => (v === "fail" ? 0 : v === "blocked" ? 1 : v === "warn" ? 2 : v === "pass" ? 3 : 4);
  targets.sort((a, b) => rankVerdict(a.verdict) - rankVerdict(b.verdict) || a.slug.localeCompare(b.slug));

  const incidents: WatchdogIncidentView[] = (incRes.results || []).map((inc) => ({
    incidentId: inc.incident_id,
    targetId: inc.target_id,
    url: inc.url,
    checkCode: inc.check_code,
    severity: inc.severity,
    status: "open",
    title: inc.title,
    detail: inc.detail,
    openedMs: inc.opened_ms,
    openedPh: formatPhTime(inc.opened_ms) || "",
    lastSeenPh: formatPhTime(inc.last_seen_ms) || "",
    ackBy: null,
  }));

  const currentTargets = new Map(targets.filter(t => !t.stale && t.checkedPh).map(t => [t.targetId, t]));
  const pairs: MigrationPairView[] = (pairsRes.results || []).map((p) => {
    const currentWp = currentTargets.get(p.wp_target_id || "");
    const currentCms = currentTargets.get(p.cms_target_id || "");
    const wpH = p.wp_target_id ? healthById.get(p.wp_target_id) : undefined;
    const cmsH = p.cms_target_id ? healthById.get(p.cms_target_id) : undefined;
    const wpSum = wpH ? safeJsonParse<{ finalUrl?: string; checkoutLinks?: string[]; telemetry?: ProbeTelemetry }>(wpH.summary_json, {}).value : undefined;
    const cmsSum = cmsH ? safeJsonParse<{ finalUrl?: string; checkoutLinks?: string[]; telemetry?: ProbeTelemetry }>(cmsH.summary_json, {}).value : undefined;
    const ev = evaluateMigrationPair({
      wpUrl: p.wp_url,
      cmsUrl: p.cms_url,
      currentStage: p.stage,
      nowMs,
      wpIntervalS: p.wp_target_id ? targetById.get(p.wp_target_id)?.interval_s : undefined,
      cmsIntervalS: p.cms_target_id ? targetById.get(p.cms_target_id)?.interval_s : undefined,
      wp: wpH ? { ...wpH, finalUrl: wpSum?.finalUrl, checkoutLinks: wpSum?.checkoutLinks } : undefined,
      cms: cmsH ? { ...cmsH, finalUrl: cmsSum?.finalUrl, checkoutLinks: cmsSum?.checkoutLinks } : undefined,
    });
    return applyReview({
      pairId: p.pair_id,
      slug: p.slug,
      wpUrl: p.wp_url,
      cmsUrl: p.cms_url,
      wpTtfbMs: currentWp?.ttfbMs ?? null,
      cmsTtfbMs: currentCms?.ttfbMs ?? null,
      speedupPct: ev.speedupPct,
      speedComparable: ev.speedComparable,
      speedNote: ev.speedNote,
      wpCacheStatus: currentWp?.cacheStatus || "",
      cmsCacheStatus: currentCms?.cacheStatus || "",
      cmsRedirected: ev.cmsRedirected,
      cmsFinalUrl: ev.cmsFinalUrl,
      observationGapSec: ev.observationGapSec,
      wpCheckoutLinks: wpH ? wpH.checkout_links_count : null,
      cmsCheckoutLinks: cmsH ? cmsH.checkout_links_count : null,
      checkoutState: ev.checkoutState,
      trackingState: ev.trackingState,
      stage: ev.stage,
      reviewEligible: wpH?.verdict === "pass" && cmsH?.verdict === "pass" &&
        wpH.checkout_links_count > 0 && cmsH.checkout_links_count > 0 &&
        ev.checkoutState === "match" && ev.trackingState === "match" &&
        !ev.cmsRedirected && Boolean(wpSum?.finalUrl && cmsSum?.finalUrl) &&
        wpSum?.finalUrl?.replace(/\/+$/, "") === p.wp_url.replace(/\/+$/, ""),
      trackingParity: ev.trackingState === "match",
      checkoutParity: ev.checkoutState === "match",
      notes: ev.notes,
      cmsVerdict: cmsH?.verdict || "unknown",
      cmsHttpStatus: cmsH?.http_status ?? 0,
      cmsPlacement: cmsSum?.telemetry?.cfPlacement ?? null,
      wpApoVia: wpSum?.telemetry?.cfApoVia ?? null,
    }, reviews.get(p.pair_id), nowMs);
  });

  // Exact unrounded paired comparison using ONLY comparable pairs (zero redirects, same cache class, <= 600s apart)
  const compPairs = pairs.filter((p) => p.speedComparable && p.wpTtfbMs && p.cmsTtfbMs);
  const totalWpMs = compPairs.reduce((s, p) => s + (p.wpTtfbMs || 0), 0);
  const totalCmsMs = compPairs.reduce((s, p) => s + (p.cmsTtfbMs || 0), 0);
  const pairedWpMeanMs = compPairs.length > 0 ? Math.round((totalWpMs / compPairs.length) * 10) / 10 : null;
  const pairedCmsMeanMs = compPairs.length > 0 ? Math.round((totalCmsMs / compPairs.length) * 10) / 10 : null;
  const pairedWpMedianMs = median(compPairs.map((p) => p.wpTtfbMs as number));
  const pairedCmsMedianMs = median(compPairs.map((p) => p.cmsTtfbMs as number));
  const pairedDeltaPct = totalWpMs > 0 ? Math.round(((totalWpMs - totalCmsMs) / totalWpMs) * 1000) / 10 : null;
  const perPairDeltas = compPairs
    .map((p) => ((p.wpTtfbMs! - p.cmsTtfbMs!) / p.wpTtfbMs!) * 100)
    .sort((a, b) => a - b);
  const pairedMedianDeltaPct =
    perPairDeltas.length > 0
      ? Math.round(
          (perPairDeltas.length % 2 === 1
            ? perPairDeltas[Math.floor(perPairDeltas.length / 2)]
            : (perPairDeltas[perPairDeltas.length / 2 - 1] + perPairDeltas[perPairDeltas.length / 2]) / 2) * 10,
        ) / 10
      : null;
  const wpFastClusterCount = compPairs.filter((p) => (p.wpTtfbMs ?? 0) <= 50).length;
  const wpSlowClusterCount = compPairs.length - wpFastClusterCount;

  let openIncidentsTotal = 0;
  let criticalIncidentsTotal = 0;
  for (const row of incCountsRes.results || []) {
    const c = Number(row.c || 0);
    openIncidentsTotal += c;
    if (row.severity === "critical") criticalIncidentsTotal += c;
  }

  const summary: SiteHealthSummary = {
    generatedAt: new Date(nowMs).toISOString(),
    generatedAtPh: formatPhTime(nowMs) || "",
    stale: newestCheckedMs === 0 || staleTargets > 0 || unchecked > 0,
    counts: {
      totalTargets: targets.length,
      checkedTargets: targets.length - unchecked,
      passing,
      warning,
      failing,
      blocked,
      unchecked,
      staleTargets,
      openIncidents: openIncidentsTotal,
      criticalIncidents: criticalIncidentsTotal,
      incidentsShown: incidents.length,
    },
    performance: {
      cmsMedianTtfbMs: median(cmsTtfbs),
      wpMedianTtfbMs: median(wpTtfbs),
      checkoutMedianShellTtfbMs: median(checkoutShellTtfbs),
      checkoutMedianApiTtfbMs: median(checkoutApiTtfbs),
      pairedComparableCount: compPairs.length,
      pairedCmsMeanMs,
      pairedWpMeanMs,
      pairedCmsMedianMs,
      pairedWpMedianMs,
      pairedDeltaPct,
      pairedMedianDeltaPct,
      wpFastClusterCount,
      wpSlowClusterCount,
      cacheHitRatePct: cacheEligible > 0 ? Math.round((cacheHits / cacheEligible) * 100) : null,
      cacheStaleCount,
      cacheExpiredCount,
      redirectedCount,
    },
    incidents,
    targets,
    migrations: {
      totalPairs: pairs.length,
      pairedCount: pairs.filter((p) => Boolean(p.wpUrl)).length,
      cmsOnlyCount: pairs.filter((p) => !p.wpUrl).length,
      readyCount: pairs.filter((p) => p.stage === "ready").length,
      readyOrVerified: pairs.filter((p) => p.stage === "ready" || p.stage === "verified" || p.stage === "cut_over").length,
      cutOver: pairs.filter((p) => p.stage === "cut_over" || p.stage === "verified").length,
      pairs,
    },
  };

  await env.HEALTH_DB
    .prepare(
      `INSERT INTO health_snapshots (brand_id, scope, generated_ms, payload_json) VALUES ('zenith', 'summary', ?1, ?2)
       ON CONFLICT(brand_id, scope) DO UPDATE SET generated_ms = excluded.generated_ms, payload_json = excluded.payload_json
       WHERE excluded.generated_ms >= health_snapshots.generated_ms OR health_snapshots.generated_ms > ?3`,
    )
    .bind(nowMs, JSON.stringify(summary), Date.now())
    .run()
    .catch(() => {});

  return summary;
}

export default class WatchdogWorker extends WorkerEntrypoint<WatchdogEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "zenith-watchdog" });
    }
    return new Response("Not found", { status: 404 });
  }

  // Scheduled every 2 minutes: sync inventory from SYNC_DB, enqueue due targets, and prune old results
  async scheduled(controller: ScheduledController): Promise<void> {
    const nowMs = controller.scheduledTime || Date.now();
    const minute = new Date(nowMs).getUTCMinutes();
    if (minute % 10 === 0) {
      await syncInventoryFromSyncDb(this.env).catch(() => {});
    } else {
      const c = await this.env.HEALTH_DB.prepare("SELECT COUNT(*) as c FROM targets").first<{ c: number }>().catch(() => ({ c: 0 }));
      if (!c || c.c === 0) await syncInventoryFromSyncDb(this.env).catch(() => {});
    }

    const leaseUntil = nowMs + 300_000;
    const due = await this.env.HEALTH_DB
      .prepare(`UPDATE targets SET next_due_ms=?2 WHERE target_id IN (
        SELECT target_id FROM targets WHERE enabled=1 AND next_due_ms<=?1
        ORDER BY next_due_ms,priority,target_id LIMIT 24
      ) RETURNING target_id, source, slug`)
      .bind(nowMs, leaseUntil)
      .all<{ target_id: string; source: string; slug: string }>();
    const picked = new Map<string, { target_id: string }>();
    const partnerIds: string[] = [];
    for (const r of due.results || []) {
      picked.set(r.target_id, { target_id: r.target_id });
      if (r.source === "cms") partnerIds.push(`wp:${r.slug}`);
      else if (r.source === "wordpress") partnerIds.push(`cms:${r.slug}`);
    }
    if (partnerIds.length > 0 && picked.size < 24) {
      const uniquePartners = [...new Set(partnerIds)].filter((id) => !picked.has(id)).slice(0, 24 - picked.size);
      if (uniquePartners.length > 0) {
        const partners = await this.env.HEALTH_DB
          .prepare(`UPDATE targets SET next_due_ms=?2 WHERE enabled=1 AND target_id IN (SELECT value FROM json_each(?1)) RETURNING target_id`)
          .bind(JSON.stringify(uniquePartners), leaseUntil)
          .all<{ target_id: string }>()
          .catch(() => ({ results: [] as Array<{ target_id: string }> }));
        for (const p of partners.results || []) {
          if (picked.size < 24) picked.set(p.target_id, { target_id: p.target_id });
        }
      }
    }
    const rows = [...picked.values()];
    if (rows.length > 1) {
      const shift = minute % rows.length;
      if (shift > 0) rows.push(...rows.splice(0, shift));
    }
    if (rows.length > 0) {
      const msgs = rows.map((r) => ({ body: { targetId: r.target_id, reason: "scheduled" as const, queuedMs: nowMs } }));
      try {
        await this.env.WATCH_HTTP.sendBatch(msgs);
      } catch (error) {
        await this.env.HEALTH_DB.prepare(`UPDATE targets SET next_due_ms=?1 WHERE next_due_ms=?2
          AND target_id IN (SELECT value FROM json_each(?3))`)
          .bind(nowMs, leaseUntil, JSON.stringify(rows.map(row => row.target_id))).run();
        throw error;
      }
    }

    // Prune detailed probe results older than 30 days once per hour
    if (minute === 0) {
      const cutoff = nowMs - 30 * 86400_000;
      await this.env.HEALTH_DB.prepare("DELETE FROM probe_results WHERE checked_ms < ?1").bind(cutoff).run().catch(() => {});
    }
  }

  // Queue consumer: probes up to 5 targets per batch cleanly inside subrequest limits
  async queue(batch: MessageBatch<WatchdogQueueMsg>): Promise<void> {
    const checkoutHosts = parseCheckoutHosts(this.env.CHECKOUT_HOSTS);
    const knownCheckoutPaths = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    for (const msg of batch.messages) {
      try {
        const target = await this.env.HEALTH_DB
          .prepare("SELECT * FROM targets WHERE target_id = ?1 AND enabled=1")
          .bind(msg.body.targetId)
          .first<WatchdogTargetRow>();
        if (!target) {
          msg.ack();
          continue;
        }
        const out = await runHttpProbe({
          url: target.url,
          source: target.source,
          kind: target.kind,
          campaignSlug: target.campaign_slug,
          checkoutHosts,
          knownCheckoutPaths,
        });
        await recordProbeOutcome(this.env, target, out, msg.body.queuedMs);
        msg.ack();
      } catch {
        msg.retry();
      }
    }
    await refreshMigrationMetrics(this.env).catch(() => {});
    await buildSiteHealthSummary(this.env).catch(() => {});
  }

  // RPC called by zenith-mcp and zenith-auth over private Service Binding
  async getSiteHealth(opts: { forceRebuild?: boolean } = {}): Promise<SiteHealthSummary> {
    if (!opts.forceRebuild) {
      const cached = await this.env.HEALTH_DB
        .prepare("SELECT generated_ms, payload_json FROM health_snapshots WHERE brand_id = 'zenith' AND scope = 'summary'")
        .first<{ generated_ms: number; payload_json: string }>()
        .catch(() => null);
      const now = Date.now();
      if (cached && cached.generated_ms <= now && now - cached.generated_ms < 60_000) {
        const parsed = safeJsonParse<SiteHealthSummary | null>(cached.payload_json, null).value;
        if (parsed && Date.parse(parsed.generatedAt) === cached.generated_ms && Array.isArray(parsed.targets) &&
            parsed.targets.every(t => t.stale || (!t.checkedPh && t.verdict === "unknown") ||
              (t.currentUntilMs != null && now <= t.currentUntilMs))) return parsed;
      }
    }
    return buildSiteHealthSummary(this.env);
  }

  // On-demand immediate live probe of a single target or URL (called by Verify Now button or MCP tool)
  async checkTargetNow(targetIdOrUrl: string): Promise<{ ok: boolean; target?: WatchdogTargetRow; result?: LiveProbeOutput; error?: string }> {
    let target = await this.env.HEALTH_DB
      .prepare("SELECT * FROM targets WHERE enabled=1 AND (target_id = ?1 OR url = ?1 OR slug = ?1) LIMIT 1")
      .bind(targetIdOrUrl.trim())
      .first<WatchdogTargetRow>();
    if (!target) {
      await syncInventoryFromSyncDb(this.env).catch(() => {});
      target = await this.env.HEALTH_DB
        .prepare("SELECT * FROM targets WHERE enabled=1 AND (target_id = ?1 OR url = ?1 OR slug = ?1) LIMIT 1")
        .bind(targetIdOrUrl.trim())
        .first<WatchdogTargetRow>();
    }
    if (!target) return { ok: false, error: `Target not found: ${targetIdOrUrl}` };
    const checkoutHosts = parseCheckoutHosts(this.env.CHECKOUT_HOSTS);
    const knownCheckoutPaths = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    const out = await runHttpProbe({
      url: target.url,
      source: target.source,
      kind: target.kind,
      campaignSlug: target.campaign_slug,
      checkoutHosts,
      knownCheckoutPaths,
    });
    await recordProbeOutcome(this.env, target, out);
    await refreshMigrationMetrics(this.env).catch(() => {});
    await buildSiteHealthSummary(this.env).catch(() => {});
    return { ok: true, target, result: out };
  }

  // Run a bounded immediate sweep of top priority targets (used to warm initial inventory & on-demand verify)
  async runPrioritySweep(limit = 16): Promise<{ inventory: { targetsUpserted: number; pairsUpserted: number }; checked: number; summary: SiteHealthSummary }> {
    const inventory = await syncInventoryFromSyncDb(this.env);
    const cap = Math.min(Math.max(limit, 1), 24);
    const targets = await this.env.HEALTH_DB
      .prepare("SELECT * FROM targets WHERE enabled = 1 ORDER BY priority ASC, next_due_ms ASC LIMIT ?1")
      .bind(cap)
      .all<WatchdogTargetRow>();
    const checkoutHosts = parseCheckoutHosts(this.env.CHECKOUT_HOSTS);
    const knownCheckoutPaths = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    const list = targets.results || [];
    // Probe in small batches of 4 to respect Cloudflare simultaneous connection cap
    for (let i = 0; i < list.length; i += 4) {
      const chunk = list.slice(i, i + 4);
      const outs = await Promise.all(
        chunk.map((t) =>
          runHttpProbe({
            url: t.url,
            source: t.source,
            kind: t.kind,
            campaignSlug: t.campaign_slug,
            checkoutHosts,
            knownCheckoutPaths,
          }),
        ),
      );
      for (let j = 0; j < chunk.length; j++) {
        await recordProbeOutcome(this.env, chunk[j], outs[j]);
      }
    }
    await refreshMigrationMetrics(this.env).catch(() => {});
    const summary = await buildSiteHealthSummary(this.env);
    return { inventory, checked: list.length, summary };
  }

  async pageEvidence(target: string) {
    return readPageEvidence(this.env.HEALTH_DB, target);
  }

  async checkoutRoute(target: string, index: number) {
    const source = await checkoutSource(this.env.HEALTH_DB, target);
    if (!source || !Number.isInteger(index) || Date.now() - source.checkedMs > 7200000) return null;
    const link = source.links[index];
    if (!link) return null;
    const known = await loadKnownCheckoutPaths(this.env.SYNC_DB);
    if (!known.has(link.pathname.toLowerCase().replace(/\/+$/, ""))) return null;
    return {url: source.url, checkout: link.href};
  }

  async saveBrowserCheck(target: string, report: BrowserReport) {
    await this.env.HEALTH_DB.prepare("INSERT INTO browser_checks(target_id,checked_ms,device,report_json) VALUES (?1,?2,?3,?4)")
      .bind(target, Date.now(), report.device, JSON.stringify(report)).run();
    return {ok:true};
  }

  async migrationReview(id: string, decision: ReviewDecision, evidence: string, actor: string, previousId: number) {
    const summary = await this.getSiteHealth({ forceRebuild: true });
    const pair = summary.migrations.pairs.find(p => p.pairId === id);
    if (!pair) return {ok:false};
    const ok = await recordReview(this.env.HEALTH_DB, pair, decision, evidence, actor, previousId);
    if (ok) await buildSiteHealthSummary(this.env);
    return {ok};
  }

  async listIncidents(resolved: boolean, offset: number, severity?: "warning" | "critical") {
    return incidentPage(this.env.HEALTH_DB, resolved, offset, severity);
  }
}
