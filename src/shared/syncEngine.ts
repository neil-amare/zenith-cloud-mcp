import { scopedSyncStateKey } from "./syncScope.js";
import { insertPortalNotification } from "./portalInbox.js";
import type { AmareWorkConnector } from "../connectors/amareWork.js";
import type { CheckoutConnector } from "../connectors/checkout.js";
import type { ComposioConnector } from "../connectors/composio.js";
import type { GoogleDirectConnector } from "../connectors/googleDirect.js";
import type { KlaviyoConnector } from "../connectors/klaviyo.js";
import type { MondayConnector } from "../connectors/monday.js";
import type { PumbleConnector } from "../connectors/pumble.js";
import type { WordPressConnector } from "../connectors/wordpress.js";
import type { ZenithCmsConnector } from "../connectors/zenithCms.js";
import {
  autoDetectClearedAsks,
  clampWatermarkIso,
  deleteFtsDocKeys,
  diffCheckoutState,
  diffWordPressPages,
  extractAskCandidates,
  getSourceSnapshot,
  isActiveManilaHours,
  listAllSyncStates,
  maxIsoTimestamp,
  normalizeIsoUtc,
  putSourceSnapshot,
  reconcileMondayAsks,
  reconcilePumbleAsks,
  recordChangeFeed,
  recordTombstones,
  safeJsonParse,
  shortStableHash,
  updateSyncState,
  upsertFtsDocs,
  upsertOpenAsks,
  type ChangeFeedEvent,
  type FtsDoc,
} from "./intelligence.js";
import { acquireD1Lock, releaseD1Lock } from "./locks.js";
import { attachPhTimestamps, formatPhDateStamp, formatPhTime, formatRelativeAge } from "./timePh.js";
import { WORKSPACE_USER_ID } from "./users.js";

export type SyncSourceName =
  | "pumble"
  | "monday"
  | "wordpress"
  | "checkout"
  | "amare"
  | "cms"
  | "gmail"
  | "drive"
  | "klaviyo";

export const ALL_SYNC_SOURCES: SyncSourceName[] = [
  "pumble",
  "monday",
  "wordpress",
  "checkout",
  "amare",
  "cms",
  "gmail",
  "drive",
  "klaviyo",
];

export interface SyncEngineDeps {
  db: D1Database;
  artifacts: R2Bucket;
  kv?: KVNamespace;
  ownerUserId?: string;
  pumble: PumbleConnector;
  monday: MondayConnector;
  amare: AmareWorkConnector;
  wp: WordPressConnector;
  checkout: CheckoutConnector;
  cms: ZenithCmsConnector;
  klaviyo: KlaviyoConnector;
  composio: ComposioConnector;
  googleDirect?: GoogleDirectConnector;
}

const OVERLAP_MS = 15 * 60_000;

function formatManila(ts: number | string | null | undefined): string {
  return formatPhTime(ts) || "-";
}

export async function withSourceLease<T>(
  kv: KVNamespace | undefined,
  source: string,
  ttlSeconds: number,
  fn: () => Promise<T>,
  db?: D1Database,
): Promise<{ skipped: true; reason: string } | { skipped: false; value: T }> {
  const key = `sync:lease:${source}`;
  // Prefer atomic D1 lock when db is available so cron, manual sync, and fresh briefs never race (SE-03)
  if (db) {
    const holder = await acquireD1Lock(db, key, ttlSeconds * 1000);
    if (holder) {
      try {
        const value = await fn();
        return { skipped: false, value };
      } finally {
        await releaseD1Lock(db, key, holder);
      }
    }
    // Check if the lock row is actually held (vs table missing in a minimal test fake)
    const row = await db
      .prepare("SELECT holder, expires_at_ms FROM distributed_locks WHERE lock_key = ?1")
      .bind(key)
      .first<{ holder: string; expires_at_ms: number }>()
      .catch(() => null);
    if (row && row.expires_at_ms > Date.now()) {
      return { skipped: true, reason: `active D1 lease held (${row.holder})` };
    }
  }
  if (!kv) return { skipped: false, value: await fn() };
  const existing = await kv.get(key).catch(() => null);
  if (existing) {
    return { skipped: true, reason: `active lease held (${existing})` };
  }
  const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  await kv.put(key, token, { expirationTtl: Math.max(ttlSeconds, 60) }).catch(() => {});
  try {
    const value = await fn();
    return { skipped: false, value };
  } finally {
    await kv.delete(key).catch(() => {});
  }
}

export function selectScheduledTiers(utcDate: Date): {
  activeWindow: boolean;
  runChat: boolean;
  runHourly: boolean;
  runCheckout: boolean;
  runDaily: boolean;
  toRun: SyncSourceName[];
} {
  const min = utcDate.getUTCMinutes();
  const hour = utcDate.getUTCHours();
  const activeWindow = isActiveManilaHours(utcDate);
  // Tier 1 (Shared Chat): every 5 min during Manila work hours (09:00-02:00 PHT), every 15 min overnight
  const runChat = activeWindow || min % 15 === 0;
  // Tier 2 (Shared Workspace: Monday, WP, CMS, Klaviyo): every 30 min during active hours, every 60 min overnight
  // Private per-user sources (amare, gmail, drive) are never synced under __workspace__ on the shared cron.
  const runHourly = activeWindow ? min % 30 === 0 : min === 0;
  // Tier 3 (Checkout Browser Run): every 4 hours on minute 10 so it never piles onto 00:00 UTC (SE-27)
  const runCheckout = min === 10 && hour % 4 === 0;
  // Tier 4 (Daily retention, reconcile & health alerts): 00:15 UTC (off the busy 00:00 tick, SE-27)
  const runDaily = min === 15 && hour === 0;
  const toRun: SyncSourceName[] = [];
  if (runChat) toRun.push("pumble");
  if (runHourly) toRun.push("monday", "wordpress", "cms", "klaviyo");
  if (runCheckout) toRun.push("checkout");
  return { activeWindow, runChat, runHourly, runCheckout, runDaily, toRun };
}

export async function runSyncSources(
  deps: SyncEngineDeps,
  sources: SyncSourceName[],
  opts: { keyword?: string; refreshLive?: boolean; maxGmailPages?: number; useLease?: boolean; triggerKind?: "scheduled" | "admin_retry" | "manual"; actor?: string } = {},
): Promise<Record<string, Record<string, unknown>>> {
  const kw = opts.keyword || "zenith";
  const refreshLive = opts.refreshLive !== false;
  const triggerKind = opts.triggerKind || "scheduled";
  const actor = opts.actor || "scheduler";
  const results: Record<string, Record<string, unknown>> = {};

  const runOne = async (s: SyncSourceName): Promise<Record<string, unknown>> => {
    if (s === "pumble") return syncPumbleSource(deps, refreshLive);
    if (s === "amare") return syncAmareSource(deps, refreshLive);
    if (s === "monday") return syncMondaySource(deps, refreshLive);
    if (s === "gmail") return syncGmailSource(deps, kw, opts.maxGmailPages ?? 4, refreshLive);
    if (s === "drive") return syncDriveSource(deps, kw, refreshLive);
    if (s === "wordpress") return syncWordPressSource(deps);
    if (s === "checkout") return syncCheckoutSource(deps, refreshLive);
    if (s === "cms") return syncCmsSource(deps);
    return syncKlaviyoSource(deps);
  };

  await Promise.all(
    sources.map(async (s) => {
      const ownerUid = deps.ownerUserId || WORKSPACE_USER_ID;
      const stateKey = s === "amare" || s === "gmail" || s === "drive" ? scopedSyncStateKey(s, ownerUid) : s;
      const cacheOnly = !refreshLive && !["wordpress", "cms", "klaviyo"].includes(s);
      const startedAt = new Date().toISOString();
      const startedMs = Date.now();
      const prevState = await deps.db
        .prepare("SELECT status FROM sync_state WHERE source = ?1")
        .bind(stateKey)
        .first<{ status: string }>()
        .catch(() => null);
      const recordHistory = async (status: string, out: Record<string, unknown>, errText: string | null) => {
        if (cacheOnly) return;
        const finishedAt = new Date().toISOString();
        const durMs = Math.max(0, Date.now() - startedMs);
        const fetched = typeof out.fetchedCount === "number" ? out.fetchedCount : null;
        const expected = typeof out.expectedCount === "number" ? out.expectedCount : null;
        const feedIns = typeof out.feedInserted === "number" ? out.feedInserted : 0;
        await deps.db
          .prepare(
            `INSERT INTO sync_run_history (source, scope_owner_id, trigger_kind, actor, status, fetched_count, expected_count, feed_inserted, duration_ms, error_text, started_at, finished_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
          )
          .bind(s, ownerUid, triggerKind, actor, status, fetched, expected, feedIns, durMs, errText ? errText.slice(0, 300) : null, startedAt, finishedAt)
          .run()
          .catch(() => {});
        // Emit in-portal recovery notice when a previously failing/blocked source recovers to complete
        if (status === "complete" && prevState && (prevState.status === "error" || prevState.status === "blocked")) {
          const recipients = ownerUid !== WORKSPACE_USER_ID
            ? [{ id: ownerUid }]
            : ((await deps.db.prepare("SELECT id FROM users WHERE role = 'admin' AND status = 'active'").all<{ id: string }>().catch(() => ({ results: [] }))).results || []);
          for (const rec of recipients) {
            await insertPortalNotification(deps.db, {
              userId: rec.id,
              scope: ownerUid === WORKSPACE_USER_ID ? "shared" : "personal",
              kind: "recovery",
              dedupeKey: `recover:${stateKey}:${finishedAt.slice(0, 13)}`,
              title: `${s} sync recovered`,
              body: `${s} returned to complete status after previous ${prevState.status} state.`,
              link: "/connections",
              nowIso: finishedAt,
            });
          }
        }
      };
      try {
        if (opts.useLease) {
          const leaseTtl = s === "checkout" ? 420 : 240;
          const leased = await withSourceLease(deps.kv, stateKey, leaseTtl, () => runOne(s), deps.db);
          if (leased.skipped) {
            results[s] = { status: "skipped", reason: leased.reason };
            await recordHistory("skipped", results[s], leased.reason || "lease busy");
            return;
          }
          results[s] = leased.value;
          await recordHistory(String(leased.value.status || "complete"), leased.value, typeof leased.value.error === "string" ? leased.value.error : null);
          return;
        }
        results[s] = await runOne(s);
        await recordHistory(String(results[s].status || "complete"), results[s], typeof results[s].error === "string" ? results[s].error : null);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (cacheOnly) {
          results[s] = { status: "error", error: msg };
          return;
        }
        const failInfo = await updateSyncState(deps.db, stateKey, {
          status: "error",
          lastError: msg,
          preserveCursorOnError: true,
          summary: { error: msg },
        }).catch(() => ({ consecutiveFailures: 1 }));
        results[s] = { status: "error", error: msg, consecutiveFailures: failInfo.consecutiveFailures };
        await recordHistory("error", results[s], msg);
      }
    }),
  );
  return results;
}

export async function syncPumbleSource(deps: SyncEngineDeps, refreshLive = true) {
  const prevRow = await deps.db
    .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = 'pumble'")
    .first<{ cursor_meta_json: string | null }>();
  const prevMeta = safeJsonParse<{ newestTs?: number; remoteNewestTs?: number }>(prevRow?.cursor_meta_json, {}).value;
  const rawPrevTs = Number(prevMeta.newestTs || 0);
  const querySinceTs = rawPrevTs > OVERLAP_MS ? rawPrevTs - OVERLAP_MS : rawPrevTs || Date.now() - 48 * 3600_000;

  const live = refreshLive ? await deps.pumble.syncLive({ maxMessagesPerChannel: 50 }).catch((e) => ({ liveError: String(e) })) : null;
  const [st, newRows] = await Promise.all([
    deps.pumble.status(),
    deps.pumble.messagesSince(querySinceTs, null, Date.now() - 7 * 86400_000),
  ]);
  const liveObj = live as {
    complete?: boolean;
    mode?: string;
    message?: string;
    newestTs?: number;
    remoteNewestTs?: number;
    pagesFetched?: number;
    channelCompleteWatermarks?: Record<string, number>;
    channelWatermarks?: Record<string, unknown>;
    channelErrors?: Array<{ channelId: string; name: string; error: string }>;
    liveError?: string;
  } | null;
  const storeNewestTs = Number(st.store.newestTs || 0);
  const prevRemoteNewestTs = Number((prevMeta as { remoteNewestTs?: number }).remoteNewestTs || (st.summary as { remoteNewestTs?: number })?.remoteNewestTs || 0);
  const remoteNewestTs = Number(liveObj?.remoteNewestTs || prevRemoteNewestTs || 0);
  const behindRemote = remoteNewestTs > 0 && storeNewestTs < remoteNewestTs;
  const snapshotOnly = liveObj?.mode === "snapshot_only";
  const liveIncomplete = liveObj ? Boolean(liveObj.liveError) || liveObj.complete === false : false;
  const authBlocked = Boolean(liveObj?.liveError && /auth rejected \(401|403\)/i.test(liveObj.liveError));
  const status = snapshotOnly || authBlocked
    ? "blocked"
    : st.store.messages === 0
      ? "partial"
      : liveIncomplete || behindRemote
        ? "partial"
        : "complete";
  const newestAt = normalizeIsoUtc(storeNewestTs);

  // Process every new message without slicing at 50 so bursts never drop feed events or asks
  const events: ChangeFeedEvent[] = newRows.map((m) => ({
    ts: normalizeIsoUtc(m.ts) || new Date().toISOString(),
    source: "pumble",
    kind: m.thread_root_id ? "thread_reply" : "message",
    refId: m.id,
    container: m.channel_name || m.channel_id,
    actor: m.author_name || "user",
    title: m.channel_name || m.channel_id,
    summary: m.text.replace(/\s+/g, " ").slice(0, 280),
    dedupeKey: `pumble:${m.id}`,
  }));
  const inserted = await recordChangeFeed(deps.db, events);

  const askInputs = newRows.map((m) => ({
    id: m.id,
    source: "pumble",
    ref: m.channel_name || m.channel_id,
    author: m.author_name || "user",
    text: m.text,
    ts: normalizeIsoUtc(m.ts) || new Date().toISOString(),
    threadRootId: m.thread_root_id || null,
  }));
  const asks = extractAskCandidates(askInputs);
  if (asks.length > 0) await upsertOpenAsks(deps.db, asks);
  const autoCleared = await reconcilePumbleAsks(deps.db);

  const errDetail =
    liveObj?.liveError ||
    (snapshotOnly ? liveObj?.message || "No live Pumble token in vault" : null) ||
    (liveObj?.channelErrors?.length ? `${liveObj.channelErrors.length} channel(s): ${liveObj.channelErrors[0].name} (${liveObj.channelErrors[0].error})` : null) ||
    (behindRemote ? `behind remote (${storeNewestTs} < ${remoteNewestTs})` : null);

  if (refreshLive) {
    await updateSyncState(deps.db, "pumble", {
      status,
      newestAt,
      cursorMeta: {
        ...(status === "complete" && storeNewestTs > 0 ? { newestTs: storeNewestTs, remoteNewestTs } : {}),
        ...(remoteNewestTs > 0 ? { remoteNewestTs } : {}),
        ...(liveObj?.channelCompleteWatermarks ? { channelCompleteWatermarks: liveObj.channelCompleteWatermarks } : {}),
      },
      expectedCount: st.store.messages,
      fetchedCount: st.store.messages,
      pagesFetched: liveObj?.pagesFetched ?? 0,
      summary: {
        channels: st.store.channels,
        messages: st.store.messages,
        remoteNewestTs,
        newCount: newRows.length,
        feedInserted: inserted,
        autoClearedAsks: autoCleared,
        channelErrors: liveObj?.channelErrors?.length ?? 0,
        ...(liveObj?.channelWatermarks ? { channelWatermarks: liveObj.channelWatermarks } : {}),
      },
      lastError: errDetail,
      // Persist per-channel completed watermarks even when a partial backfill hits the Worker subrequest cap so the next run drains remaining channels cleanly
      preserveCursorOnError: false,
    });
  }
  return {
    status,
    newestAt,
    newestTs: storeNewestTs,
    newCount: newRows.length,
    feedInserted: inserted,
    autoClearedAsks: autoCleared,
    pagesFetched: liveObj?.pagesFetched ?? 0,
    store: st.store,
    newMessages: newRows.slice(0, 25),
  };
}

export async function syncAmareSource(deps: SyncEngineDeps, refreshLive = true) {
  const amareStateKey = scopedSyncStateKey("amare", deps.ownerUserId);
  const prevRow = await deps.db
    .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = ?1")
    .bind(amareStateKey)
    .first<{ cursor_meta_json: string | null }>();
  const prevMeta = safeJsonParse<{ newestAt?: string }>(prevRow?.cursor_meta_json, {}).value;
  const rawPrevMs = prevMeta.newestAt ? Date.parse(prevMeta.newestAt) : 0;
  const overlapIso = rawPrevMs > OVERLAP_MS ? new Date(rawPrevMs - OVERLAP_MS).toISOString() : new Date(Date.now() - 48 * 3600_000).toISOString();

  const ka = refreshLive ? await deps.amare.keepalive().catch((e) => ({ webAlive: false, oauthAlive: false, fullSignInBy: null, daysUntilFullSignIn: null, error: String(e) })) : null;
  let syncError: string | null = null;
  const synced = refreshLive
    ? await deps.amare.syncRecentMessages(overlapIso, 24).catch((e) => {
        syncError = e instanceof Error ? e.message : String(e);
        return null;
      })
    : null;
  const posts = synced ? synced.newPosts : await deps.amare.postsSince(overlapIso, 50);
  const webAlive = ka ? Boolean(ka.webAlive) : Boolean(synced);
  const oauthAlive = Boolean(ka?.oauthAlive);
  const convErrs = synced?.convErrors?.length ?? 0;

  let status: "complete" | "partial" | "blocked" = "complete";
  let lastError: string | null = null;
  if (!refreshLive) {
    // Local-only read must never flip status to blocked or wipe keepalive deadline (AW-29, AW-53)
    status = "complete";
  } else if (!webAlive && !oauthAlive) {
    status = "blocked";
    lastError = "Amare Work session unavailable";
  } else if (refreshLive && (syncError || !synced || !synced.complete || convErrs > 0)) {
    status = "partial";
    lastError =
      syncError ||
      (convErrs > 0 ? `${convErrs} conversation fetch error(s): ${synced?.convErrors?.[0]?.name || ""}` : null) ||
      (synced?.mentionsFailed ? "Amare Work mentions fetch failed" : null) ||
      (synced?.ftsFailed ? "Amare Work FTS index write failed" : null) ||
      "Amare Work conversation list truncated";
  }

  const normalized = posts.map((p) => {
    const r = p as Record<string, unknown>;
    return {
      id: String(r.id || ""),
      convName: String(r.convName || r.conv_name || r.convId || "conv"),
      authorName: String(r.authorName || r.author_name || "user"),
      body: String(r.body || ""),
      createdAt: normalizeIsoUtc(String(r.createdAt || r.created_at || "")) || new Date().toISOString(),
    };
  });
  const newestAt = normalizeIsoUtc(synced?.newestAt || normalized[0]?.createdAt || prevMeta.newestAt || null);

  const inserted = await recordChangeFeed(
    deps.db,
    normalized.map((p) => ({
      ts: p.createdAt,
      ownerUserId: deps.ownerUserId || WORKSPACE_USER_ID,
      source: "amare",
      kind: "post",
      refId: p.id,
      container: p.convName,
      actor: p.authorName,
      title: p.convName,
      summary: p.body.replace(/\s+/g, " ").slice(0, 280),
      dedupeKey: `amare:${deps.ownerUserId || WORKSPACE_USER_ID}:${p.id}`,
    })),
  );
  const askInputs = normalized.map((p) => ({ id: p.id, source: "amare", ref: p.convName, author: p.authorName, text: p.body, ts: p.createdAt }));
  const asks = extractAskCandidates(askInputs);
  if (asks.length > 0) {
    const amareAskUid = deps.ownerUserId || WORKSPACE_USER_ID;
    await upsertOpenAsks(
      deps.db,
      asks.map((a) => ({
        ...a,
        id: amareAskUid === WORKSPACE_USER_ID ? a.id : `amare:${amareAskUid}:${a.id.replace(/^amare:/, "")}`,
        ownerUserId: amareAskUid,
      })),
    );
  }
  const amareOwnerUid = deps.ownerUserId || WORKSPACE_USER_ID;
  const autoCleared = await autoDetectClearedAsks(deps.db, askInputs, amareOwnerUid);

  if (refreshLive) {
    await updateSyncState(deps.db, scopedSyncStateKey("amare", amareOwnerUid), {
      status,
      newestAt,
      cursorMeta: {
        ...(ka?.fullSignInBy ? { fullSignInBy: ka.fullSignInBy } : {}),
        ...(ka?.daysUntilFullSignIn !== null && ka?.daysUntilFullSignIn !== undefined ? { daysUntilFullSignIn: ka.daysUntilFullSignIn } : {}),
      },
      expectedCount: synced?.conversations ?? null,
      fetchedCount: synced ? synced.conversations - convErrs : null,
      pagesFetched: synced?.conversationsChecked ?? 0,
      summary: {
        webAlive,
        oauthAlive,
        conversations: synced?.conversations ?? 0,
        conversationsChecked: synced?.conversationsChecked ?? 0,
        postsSaved: synced?.postsSaved ?? 0,
        unreadConversations: synced?.unreadConversations ?? 0,
        convErrors: convErrs,
        newPosts: normalized.length,
        feedInserted: inserted,
        autoClearedAsks: autoCleared,
      },
      lastError,
      preserveCursorOnError: true,
    });
  }
  return {
    status,
    webAlive,
    oauthAlive,
    fullSignInBy: ka?.fullSignInBy ?? null,
    daysUntilFullSignIn: ka?.daysUntilFullSignIn ?? null,
    newestAt,
    newCount: normalized.length,
    feedInserted: inserted,
    autoClearedAsks: autoCleared,
    convErrors: synced?.convErrors ?? [],
    newPosts: normalized.slice(0, 20),
  };
}

export async function syncMondaySource(deps: SyncEngineDeps, refreshLive = true) {
  const prevRow = await deps.db
    .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = 'monday'")
    .first<{ cursor_meta_json: string | null }>();
  const prevMeta = safeJsonParse<{ newestAt?: string }>(prevRow?.cursor_meta_json, {}).value;
  const rawPrevMs = prevMeta.newestAt ? Date.parse(prevMeta.newestAt) : 0;
  const weekAgo = Date.now() - 168 * 3600_000;
  const overlapIso = new Date(rawPrevMs > OVERLAP_MS ? rawPrevMs - OVERLAP_MS : weekAgo).toISOString();
  const sinceIso = new Date(Math.min(Date.parse(overlapIso), weekAgo)).toISOString();

  const live = refreshLive ? await deps.monday.syncLive().catch((e) => ({ liveError: String(e), complete: false })) : null;
  const updSync = refreshLive ? await deps.monday.syncRecentUpdates(168).catch((e) => ({ error: String(e), errors: [String(e)] })) : null;
  const [st, boards, items, updates, recorded, schemas] = await Promise.all([
    deps.monday.status(),
    deps.monday.listBoards(),
    deps.monday.itemsSince(sinceIso, null),
    deps.monday.updatesSince(sinceIso, null),
    deps.db.prepare("SELECT dedupe_key, summary FROM change_feed WHERE source = 'monday' AND ts >= ?1")
      .bind(sinceIso).all<{ dedupe_key: string; summary: string }>(),
    deps.db.prepare("SELECT id, columns_json FROM monday_boards").all<{ id: string; columns_json: string }>(),
  ]);
  const existing = new Map(recorded.results.map(row => [row.dedupe_key, row.summary]));
  const boardColumns = new Map(schemas.results.map(board => {
    const columns = safeJsonParse<Array<{ id: string; title: string; type: string }>>(board.columns_json, []).value;
    return [board.id, columns.filter(column => /^(status|color|people|multiple_person|date)$/.test(column.type))];
  }));
  const itemSummary = (it: (typeof items)[number]) => {
    const details = (boardColumns.get(it.boardId) ?? []).flatMap(column => {
      const value = it.cols[column.id];
      if (!value || /^[{\[]/.test(value)) return [];
      return [`${column.title}: ${value}`];
    });
    return details.join(" · ").slice(0, 320) || "Task updated";
  };
  const itemKey = (it: (typeof items)[number]) =>
    `monday:${it.id}:${it.group || "-"}:${normalizeIsoUtc(it.updatedAt) || it.updatedAt}`;
  const newItems = items.filter(it => it.updatedAt >= overlapIso || existing.get(itemKey(it)) !== itemSummary(it));
  const newUpdates = updates.filter(u => u.created_at >= overlapIso || existing.get(`monday_update:${u.id}`) !== u.body.slice(0, 280));

  if (newItems.length > 0) {
    const monOwnerUid = deps.ownerUserId || WORKSPACE_USER_ID;
    await upsertFtsDocs(
      deps.db,
      newItems.map((it) => ({
        docKey: monOwnerUid === WORKSPACE_USER_ID ? `monday:${it.id}` : `monday:${monOwnerUid}:${it.id}`,
        ownerUserId: monOwnerUid,
        source: "monday",
        refId: it.id,
        container: it.board || it.boardId,
        author: "",
        ts: normalizeIsoUtc(it.updatedAt) || new Date().toISOString(),
        title: it.name,
        body: `${it.name} ${it.group || ""} ${JSON.stringify(it.cols || {})}`,
      })),
    ).catch(() => {});
  }

  const events: ChangeFeedEvent[] = [
    ...newItems.map((it) => ({
      ts: normalizeIsoUtc(it.updatedAt) || new Date().toISOString(),
      source: "monday",
      kind: "card_updated",
      refId: it.id,
      container: `${it.board || "board"} / ${it.group || "-"}`,
      actor: "",
      title: it.name,
      summary: itemSummary(it),
      link: `https://tryzenith.monday.com/boards/${encodeURIComponent(it.boardId)}/pulses/${encodeURIComponent(it.id)}`,
      // Include group in dedupeKey so moving a card between groups emits a feed event even if updated_at didn't change (M21)
      dedupeKey: itemKey(it),
    })),
    ...newUpdates.map((u) => ({
      ts: normalizeIsoUtc(u.created_at) || u.created_at,
      source: "monday",
      kind: "comment",
      refId: u.item_id,
      container: u.item_name,
      actor: u.author_name,
      title: u.item_name,
      summary: u.body.slice(0, 280),
      dedupeKey: `monday_update:${u.id}`,
    })),
  ];
  const inserted = await recordChangeFeed(deps.db, events);

  const threadRoots = updSync && "threadRoots" in updSync ? updSync.threadRoots : null;
  const askInputs = newUpdates.map((u) => ({
    id: u.id,
    source: "monday",
    ref: u.item_name,
    author: u.author_name,
    text: u.body,
    ts: normalizeIsoUtc(u.created_at) || u.created_at,
  }));
  const asks = extractAskCandidates(askInputs);
  if (asks.length > 0) await upsertOpenAsks(deps.db, asks);
  const autoCleared = threadRoots ? await reconcileMondayAsks(deps.db, threadRoots) : 0;

  const liveObj = live as {
    liveError?: string;
    complete?: boolean;
    expectedCount?: number;
    reportedItemsCount?: number;
    fetchedCount?: number;
    activeCount?: number;
    archivedCount?: number;
    pagesFetched?: number;
    boardsPolled?: number;
    boardCoverage?: Array<{ boardId: string; name: string; expected: number | null; visible: number; active: number; archived: number; unlinkedRows: number; fetched: number; pages: number; complete: boolean }>;
    countDiscrepancies?: Array<{ boardId: string; name: string; reportedItemsCount: number; fetchedItems: number; subitemFetched: number; gap: number; kind: "missing_items" | "extra_rows" }>;
    discoveryCapped?: boolean;
    boardErrors?: Array<{ boardId: string; error: string }>;
  } | null;
  const updObj = updSync as { error?: string; errors?: string[] } | null;
  const updFailed = Boolean(updObj?.error) || Boolean(updObj?.errors?.length);
  const newestAt = [items[0]?.updatedAt, updates[0]?.created_at, prevMeta.newestAt]
    .map(value => normalizeIsoUtc(value)).filter((value): value is string => Boolean(value)).sort().at(-1) ?? null;
  const zeroBoard = boards.boards.some((b) => {
    const stStr = String((b as { state?: string }).state || "active").toLowerCase();
    if (stStr !== "active") return false;
    const exp = Number((b as { items_count?: number }).items_count || 0);
    const got = Number((b as { items_stored?: number }).items_stored || 0);
    return exp > 0 && got === 0;
  });
  const discrepancies = liveObj?.countDiscrepancies || [];
  const discrepancySummary = discrepancies.length > 0
    ? discrepancies
        .slice(0, 3)
        .map((d) =>
          d.kind === "missing_items"
            ? `board ${d.name} (${d.boardId}) returned ${d.fetchedItems} of ${d.reportedItemsCount} reported items`
            : `board ${d.name} (${d.boardId}) returned ${d.fetchedItems} rows vs ${d.reportedItemsCount} reported items`,
        )
        .join("; ")
    : null;
  const liveFailed = Boolean(liveObj?.liveError) || (liveObj && liveObj.complete === false) || updFailed;
  const status = !refreshLive
    ? ((st.status === "complete" || st.status === "partial" || st.status === "blocked" || st.status === "error" ? st.status : "partial") as "complete" | "partial" | "blocked" | "error")
    : st.store.items === 0 || liveFailed || zeroBoard
      ? "partial"
      : "complete";
  const expectedCount = liveObj?.expectedCount ?? boards.boards.reduce((acc, b) => acc + Number((b as { items_count?: number }).items_count || 0), 0);
  const fetchedCount = liveObj?.fetchedCount ?? st.store.items;

  if (refreshLive) {
    await updateSyncState(deps.db, "monday", {
      status,
      newestAt,
      expectedCount,
      fetchedCount,
      pagesFetched: liveObj?.pagesFetched ?? 0,
      summary: {
        boards: boards.boards.length,
        boardsPolled: liveObj?.boardsPolled ?? boards.boards.length,
        items: st.store.items,
        expectedItems: expectedCount,
        reportedItemsCount: liveObj?.reportedItemsCount ?? null,
        fetchedItems: fetchedCount,
        activeItems: liveObj?.activeCount ?? st.store.items,
        archivedItems: liveObj?.archivedCount ?? 0,
        boardCoverage: (liveObj?.boardCoverage || []).map((b) => ({
          boardId: b.boardId,
          name: b.name,
          expected: b.expected,
          fetched: b.fetched,
          active: b.active,
          archived: b.archived,
          unlinkedRows: b.unlinkedRows,
          complete: b.complete,
        })),
        countDiscrepancies: liveObj?.countDiscrepancies || [],
        newItems: newItems.length,
        newUpdates: newUpdates.length,
        feedInserted: inserted,
        autoClearedAsks: autoCleared,
      },
      lastError:
        liveObj?.liveError ||
        (liveObj?.boardErrors?.length ? `board error: ${liveObj.boardErrors[0].boardId} (${liveObj.boardErrors[0].error})` : null) ||
        discrepancySummary ||
        (liveObj?.discoveryCapped ? "board discovery reached page cap before completing" : null) ||
        (updObj?.error || updObj?.errors?.[0] ? `updates sync failed: ${updObj.error || updObj.errors?.[0]}` : null) ||
        (zeroBoard ? "one or more Monday boards have 0 stored items" : null),
      preserveCursorOnError: true,
    });
  }
  return {
    status,
    newestAt,
    expectedCount,
    fetchedCount,
    pagesFetched: liveObj?.pagesFetched ?? 0,
    store: st.store,
    boardCount: boards.boards.length,
    newCount: newItems.length,
    newUpdatesCount: newUpdates.length,
    updatesSync: updSync,
    feedInserted: inserted,
    newItems: newItems.slice(0, 20),
    newUpdates: newUpdates.slice(0, 15),
  };
}

export async function syncGmailSource(deps: SyncEngineDeps, _keyword = "zenith", maxPages = 4, refreshLive = true) {
  const ownerUid = deps.ownerUserId || WORKSPACE_USER_ID;
  const stateKey = scopedSyncStateKey("gmail", ownerUid);
  const prevRow = await deps.db
    .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = ?1")
    .bind(stateKey)
    .first<{ cursor_meta_json: string | null }>();
  const prevMeta = safeJsonParse<{ newestAt?: string; historyIds?: Record<string, string>; perAccountNewest?: Record<string, string>; pendingPageTokens?: Record<string, { token: string; query: string }> }>(prevRow?.cursor_meta_json, {}).value;
  const historyIds: Record<string, string> = { ...(prevMeta.historyIds || {}) };
  const perAccountNewest: Record<string, string> = { ...(prevMeta.perAccountNewest || {}) };
  const pendingPageTokens: Record<string, { token: string; query: string }> = { ...(prevMeta.pendingPageTokens || {}) };

  if (!refreshLive) {
    const row = await deps.db
      .prepare("SELECT COUNT(*) as c, MAX(ts) as max_ts FROM gmail_messages WHERE owner_user_id = ?1")
      .bind(deps.ownerUserId || WORKSPACE_USER_ID)
      .first<{ c: number; max_ts: string | null }>();
    return { status: "complete" as const, mode: "cache_only", messagesMatched: row?.c ?? 0, newestAt: clampWatermarkIso(row?.max_ts || prevMeta.newestAt || null), newCount: 0 };
  }

  // Prefer direct official Google OAuth when connected for this user (zero Composio dependency)
  if (deps.googleDirect && (await deps.googleDirect.isConnected().catch(() => false))) {
    const now = new Date().toISOString();
    const safePrevIso = clampWatermarkIso(prevMeta.newestAt || null);
    const rawPrevMs = safePrevIso ? Date.parse(safePrevIso) : 0;
    const anchorMs = Number.isFinite(rawPrevMs) && rawPrevMs > 0 ? rawPrevMs - 6 * 3600_000 : Date.now() - 7 * 86400_000;
    const directPending = pendingPageTokens[`direct:${ownerUid}`];
    const queryStr = directPending?.query || `after:${Math.floor(anchorMs / 1000)} -category:promotions -category:social`;
    const prof = await deps.googleDirect.getProfile();
    const acctEmail = prof.emailAddress || ownerUid;
    const allMsgs: Array<{ id: string; threadId: string; sender: string; subject: string; snippet: string; ts: string; labels: string[]; isUnread: boolean }> = [];
    let pageToken: string | undefined = directPending?.token;
    let pagesFetched = 0;
    let hitPageCap = false;
    const pageCap = Math.min(Math.max(maxPages, 1), 6);
    while (pagesFetched < pageCap) {
      const page = await deps.googleDirect.fetchGmailMessages(queryStr, 50, pageToken);
      pagesFetched++;
      allMsgs.push(...page.messages);
      if (!page.nextPageToken) {
        delete pendingPageTokens[`direct:${ownerUid}`];
        break;
      }
      pageToken = page.nextPageToken;
      if (pagesFetched >= pageCap) {
        hitPageCap = true;
        pendingPageTokens[`direct:${ownerUid}`] = { token: pageToken, query: queryStr };
      }
    }
    const stmts: D1PreparedStatement[] = [];
    let newestAt = safePrevIso || "";
    for (const m of allMsgs) {
      const next = maxIsoTimestamp(newestAt, m.ts);
      if (next) newestAt = next;
      stmts.push(
        deps.db
          .prepare(
            `INSERT INTO gmail_messages (id, owner_user_id, thread_id, account_email, sender, subject, snippet, ts, labels_json, is_unread, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
             ON CONFLICT(owner_user_id, id) DO UPDATE SET account_email = excluded.account_email, labels_json = excluded.labels_json, is_unread = excluded.is_unread, captured_at = excluded.captured_at`,
          )
          .bind(m.id, ownerUid, m.threadId, acctEmail, m.sender, m.subject, m.snippet, m.ts, JSON.stringify(m.labels), m.isUnread ? 1 : 0, now),
      );
    }
    for (let i = 0; i < stmts.length; i += 60) {
      await deps.db.batch(stmts.slice(i, i + 60));
    }
    if (allMsgs.length > 0) {
      await upsertFtsDocs(
        deps.db,
        allMsgs.map((m) => ({
          docKey: `gmail:${ownerUid}:${m.id}`,
          ownerUserId: ownerUid,
          source: "gmail",
          refId: m.id,
          container: acctEmail,
          author: m.sender,
          ts: m.ts,
          title: m.subject,
          body: `${m.subject} ${m.snippet}`,
        })),
      ).catch(() => {});
    }
    const inserted = await recordChangeFeed(
      deps.db,
      allMsgs.map((m) => ({
        ts: m.ts,
        ownerUserId: ownerUid,
        source: "gmail",
        kind: "email",
        refId: m.id,
        container: acctEmail,
        actor: m.sender,
        title: m.subject,
        summary: m.snippet || m.subject,
        dedupeKey: `gmail:${ownerUid}:${m.id}`,
      })),
    );
    if (prof.historyId) historyIds[acctEmail.toLowerCase()] = prof.historyId;
    const directStatus = hitPageCap ? ("partial" as const) : ("complete" as const);
    await updateSyncState(deps.db, stateKey, {
      status: directStatus,
      newestAt: hitPageCap ? (safePrevIso || null) : (newestAt || null),
      cursorMeta: { historyIds, pendingPageTokens },
      fetchedCount: allMsgs.length,
      pagesFetched,
      summary: { mode: "google_direct_oauth", query: queryStr, accountsChecked: 1, messagesMatched: allMsgs.length, feedInserted: inserted, hitPageCap },
      lastError: hitPageCap ? "Gmail direct sync hit page cap" : null,
    });
    return {
      status: directStatus,
      mode: "google_direct_oauth",
      query: queryStr,
      accountsChecked: 1,
      messagesMatched: allMsgs.length,
      pagesFetched,
      newestAt: newestAt || null,
      newCount: inserted,
      newMessages: allMsgs.slice(0, 20),
    };
  }

  const accts = await deps.composio.listConnectedAccounts("gmail");
  if (ownerUid !== WORKSPACE_USER_ID) {
    await updateSyncState(deps.db, stateKey, {
      status: "blocked",
      lastError: "Connect your own Google account on /connections to sync your private Gmail.",
      preserveCursorOnError: true,
    });
    return { status: "blocked" as const, reason: "Connect Google Workspace on /connections" };
  }
  const activeRaw = accts.accounts.filter((a) => a.status === "ACTIVE" && a.toolkit === "gmail");
  if (activeRaw.length === 0) {
    await updateSyncState(deps.db, "gmail", { status: "blocked", lastError: "No active Composio Gmail account", preserveCursorOnError: true });
    return { status: "blocked" as const, reason: "No active Composio Gmail account" };
  }

  const profileEntries = await Promise.all(
    activeRaw.map(async (acct) => {
      try {
        const prof = (await deps.composio.executeTool({
          toolSlug: "GMAIL_GET_PROFILE",
          connectedAccountId: String(acct.id),
          userId: String(acct.userId),
          arguments: { user_id: "me" },
        })) as { data?: { response_data?: { emailAddress?: string; historyId?: string } } };
        const rd = prof?.data?.response_data;
        return { acct, email: rd?.emailAddress || null, historyId: rd?.historyId ? String(rd.historyId) : null, profileOk: Boolean(rd?.emailAddress) };
      } catch {
        return { acct, email: null, historyId: null, profileOk: false };
      }
    }),
  );
  const dedupedByEmail = new Map<string, { id: string; userId: string; email: string; historyId: string | null }>();
  let profileFailure = false;
  for (const entry of profileEntries) {
    if (!entry.profileOk || !entry.email) {
      profileFailure = true;
      // Skip unverified fallback duplicates when another verified entry exists for the same userId
      const fallbackKey = `acct:${String(entry.acct.id)}`;
      if (!dedupedByEmail.has(fallbackKey)) {
        dedupedByEmail.set(fallbackKey, { id: String(entry.acct.id), userId: String(entry.acct.userId), email: String(entry.acct.userId), historyId: null });
      }
      continue;
    }
    const key = entry.email.toLowerCase();
    if (!dedupedByEmail.has(key)) {
      dedupedByEmail.set(key, { id: String(entry.acct.id), userId: String(entry.acct.userId), email: entry.email, historyId: entry.historyId });
    }
  }
  const uniqueAccounts = [...dedupedByEmail.values()];

  // Safe epoch-second overlap window validated via clampWatermarkIso (prevents RangeError and future-clock freeze, SE-02, SE-13)
  const safePrevIso = clampWatermarkIso(prevMeta.newestAt || null);
  const rawPrevMs = safePrevIso ? Date.parse(safePrevIso) : 0;
  const defaultAnchorMs = Number.isFinite(rawPrevMs) && rawPrevMs > 0 ? rawPrevMs - 6 * 3600_000 : Date.now() - 7 * 86400_000;
  const queryStr = `after:${Math.floor(defaultAnchorMs / 1000)} -category:promotions -category:social`;

  const now = new Date().toISOString();
  const seen = new Set<string>();
  const collected: Array<{ id: string; threadId: string; accountEmail: string; sender: string; subject: string; snippet: string; ts: string; labels: string[]; isUnread: boolean }> = [];
  const perAccount: Array<Record<string, unknown>> = [];
  let anyPartial = profileFailure;
  let totalPages = 0;
  let newestAt = safePrevIso || "";

  await Promise.all(
    uniqueAccounts.map(async (acct) => {
      const acctKey = acct.email.toLowerCase();
      // Resume an unfinished backlog query if the previous run hit maxPages (SE-01)
      const pending = pendingPageTokens[acctKey];
      const acctPrevIso = clampWatermarkIso(perAccountNewest[acctKey] || safePrevIso || null);
      const acctAnchorMs = acctPrevIso ? Date.parse(acctPrevIso) - 6 * 3600_000 : defaultAnchorMs;
      const acctQuery = pending?.query || `after:${Math.floor(acctAnchorMs / 1000)} -category:promotions -category:social`;
      let pageToken: string | undefined = pending?.token;
      let pages = 0;
      let count = 0;
      let acctNewest = acctPrevIso || "";
      if (acct.historyId) historyIds[acctKey] = acct.historyId;
      try {
        for (let p = 0; p < maxPages; p++) {
          const resp = (await deps.composio.executeTool({
            toolSlug: "GMAIL_FETCH_EMAILS",
            connectedAccountId: acct.id,
            userId: acct.userId,
            arguments: { query: acctQuery, max_results: 100, verbose: false, ...(pageToken ? { page_token: pageToken } : {}) },
          })) as { data?: { messages?: Array<Record<string, unknown>>; nextPageToken?: string } };
          pages++;
          totalPages++;
          for (const m of resp?.data?.messages || []) {
            const id = String(m.messageId || m.id || "");
            if (!id || seen.has(id)) continue;
            const previewBody = String((m.preview as { body?: string } | undefined)?.body || "");
            if (previewBody.includes("reacted via Gmail")) continue;
            seen.add(id);
            count++;
            const ts = clampWatermarkIso(m.messageTimestamp as string | number | null | undefined) || now;
            const nextAcct = maxIsoTimestamp(acctNewest, ts);
            if (nextAcct) acctNewest = nextAcct;
            const labels = Array.isArray(m.labelIds) ? (m.labelIds as string[]) : [];
            collected.push({
              id,
              threadId: String(m.threadId || ""),
              accountEmail: acct.email,
              sender: String(m.sender || ""),
              subject: String(m.subject || "(no subject)"),
              snippet: previewBody.replace(/\s+/g, " ").slice(0, 320),
              ts,
              labels,
              isUnread: labels.includes("UNREAD"),
            });
          }
          pageToken = resp?.data?.nextPageToken;
          if (!pageToken) break;
        }
        if (pageToken) {
          // Save resume token and do NOT advance this account's watermark until backlog drains (SE-01)
          pendingPageTokens[acctKey] = { token: pageToken, query: acctQuery };
          anyPartial = true;
        } else {
          delete pendingPageTokens[acctKey];
          if (acctNewest) {
            perAccountNewest[acctKey] = acctNewest;
            const nextGlobal = maxIsoTimestamp(newestAt, acctNewest);
            if (nextGlobal) newestAt = nextGlobal;
          }
        }
        perAccount.push({ accountId: acct.id, email: acct.email, pages, matched: count, hasMore: Boolean(pageToken), resumedBacklog: Boolean(pending), historyId: acct.historyId });
      } catch (e) {
        anyPartial = true;
        perAccount.push({ accountId: acct.id, email: acct.email, error: String(e) });
      }
    }),
  );

  const stmts: D1PreparedStatement[] = [];
  for (const m of collected) {
    stmts.push(
      deps.db
        .prepare(
          `INSERT INTO gmail_messages (id, owner_user_id, thread_id, account_email, sender, subject, snippet, ts, labels_json, is_unread, captured_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
           ON CONFLICT(owner_user_id, id) DO UPDATE SET account_email = excluded.account_email, labels_json = excluded.labels_json, is_unread = excluded.is_unread, captured_at = excluded.captured_at`,
        )
        .bind(m.id, ownerUid, m.threadId, m.accountEmail, m.sender, m.subject, m.snippet, m.ts, JSON.stringify(m.labels), m.isUnread ? 1 : 0, now),
    );
  }
  for (let i = 0; i < stmts.length; i += 60) {
    await deps.db.batch(stmts.slice(i, i + 60));
  }
  if (collected.length > 0) {
    await upsertFtsDocs(
      deps.db,
      collected.map((m) => ({
        docKey: `gmail:${ownerUid}:${m.id}`,
        ownerUserId: ownerUid,
        source: "gmail",
        refId: m.id,
        container: m.accountEmail,
        author: m.sender,
        ts: m.ts,
        title: m.subject,
        body: `${m.subject} ${m.snippet}`,
      })),
    ).catch(() => {});
  }
  const inserted = await recordChangeFeed(
    deps.db,
    collected.map((m) => ({
      ts: m.ts,
      ownerUserId: ownerUid,
      source: "gmail",
      kind: "email",
      refId: m.id,
      container: m.accountEmail,
      actor: m.sender,
      title: m.subject,
      summary: m.snippet || m.subject,
      dedupeKey: `gmail:${ownerUid}:${m.id}`,
    })),
  );

  const status = anyPartial ? "partial" : "complete";
  await updateSyncState(deps.db, stateKey, {
    status,
    newestAt: newestAt || null,
    cursorMeta: { historyIds, perAccountNewest, pendingPageTokens },
    fetchedCount: collected.length,
    pagesFetched: totalPages,
    summary: { query: queryStr, accountsChecked: uniqueAccounts.length, messagesMatched: collected.length, feedInserted: inserted, perAccount },
    lastError: anyPartial ? "one or more Gmail mailboxes truncated or errored" : null,
    preserveCursorOnError: false,
  });
  return {
    status,
    query: queryStr,
    accountsChecked: uniqueAccounts.length,
    perAccount,
    messagesMatched: collected.length,
    pagesFetched: totalPages,
    messageIds: collected.map((m) => m.id),
    newestAt: newestAt || null,
    newCount: inserted,
    newMessages: collected.slice(0, 20),
  };
}

export async function syncDriveSource(deps: SyncEngineDeps, keyword = "zenith", refreshLive = true) {
  const driveOwner = deps.ownerUserId || WORKSPACE_USER_ID;
  const driveState = scopedSyncStateKey("drive", driveOwner);
  const prevRow = await deps.db
    .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = ?1")
    .bind(driveState)
    .first<{ cursor_meta_json: string | null }>();
  const prevMeta = safeJsonParse<{ changeTokens?: Record<string, string>; seedTokens?: Record<string, string>; newestAt?: string }>(prevRow?.cursor_meta_json, {}).value;
  const changeTokens: Record<string, string> = { ...(prevMeta.changeTokens || {}) };
  const seedTokens: Record<string, string> = { ...(prevMeta.seedTokens || {}) };

  if (!refreshLive) {
    const row = await deps.db
      .prepare("SELECT COUNT(*) as c, MAX(modified_at) as max_ts FROM drive_files WHERE owner_user_id = ?1 AND trashed = 0")
      .bind(deps.ownerUserId || WORKSPACE_USER_ID)
      .first<{ c: number; max_ts: string | null }>();
    return { status: "complete" as const, mode: "cache_only", totalFiles: row?.c ?? 0, removedCount: 0, newestAt: clampWatermarkIso(row?.max_ts || prevMeta.newestAt || null), newCount: 0 };
  }

  // Prefer direct official Google OAuth for Drive when connected for this user
  if (deps.googleDirect && (await deps.googleDirect.hasDriveAccess().catch(() => false))) {
    const driveOwnerUid = deps.ownerUserId || WORKSPACE_USER_ID;
    const driveStateKey = scopedSyncStateKey("drive", driveOwnerUid);
    const now = new Date().toISOString();
    const tokKey = `direct:${driveOwnerUid}`;
    const existingTok = changeTokens[tokKey];
    const existingSeedTok = seedTokens[tokKey];
    const upserts: Array<{ id: string; accountEmail: string; name: string; mimeType: string; driveId: string | null; modifiedAt: string; webViewLink: string | null; trashed: boolean }> = [];
    const removedIds: Array<{ id: string; accountEmail: string; name: string; modifiedAt: string }> = [];
    let newestAt = normalizeIsoUtc(prevMeta.newestAt || null) || "";
    let pagesFetched = 0;
    let hitPageCap = false;
    const email = (await deps.googleDirect.getProfile().catch(() => ({ emailAddress: driveOwnerUid }))).emailAddress || driveOwnerUid;
    if (existingTok && !existingSeedTok) {
      let curTok: string | undefined = existingTok;
      for (let p = 0; p < 5 && curTok; p++) {
        const qs = new URLSearchParams({
          pageToken: curTok,
          includeItemsFromAllDrives: "true",
          supportsAllDrives: "true",
          includeRemoved: "true",
          pageSize: "500",
          fields: "newStartPageToken,nextPageToken,changes(fileId,removed,file(id,name,mimeType,modifiedTime,driveId,webViewLink,trashed))",
        });
        const resp = (await deps.googleDirect.api(`https://www.googleapis.com/drive/v3/changes?${qs}`)) as {
          newStartPageToken?: string;
          nextPageToken?: string;
          changes?: Array<{ fileId?: string; removed?: boolean; file?: { id?: string; name?: string; mimeType?: string; modifiedTime?: string; driveId?: string; webViewLink?: string; trashed?: boolean } }>;
        };
        pagesFetched++;
        for (const ch of resp.changes || []) {
          const f = ch.file;
          const fileId = String(f?.id || ch.fileId || "");
          if (!fileId) continue;
          const mod = normalizeIsoUtc(f?.modifiedTime || null) || now;
          if (mod > newestAt) newestAt = mod;
          if (ch.removed || f?.trashed) {
            removedIds.push({ id: fileId, accountEmail: email, name: String(f?.name || fileId), modifiedAt: mod });
          } else if (f) {
            upserts.push({ id: fileId, accountEmail: email, name: String(f.name || fileId), mimeType: String(f.mimeType || ""), driveId: f.driveId || null, modifiedAt: mod, webViewLink: f.webViewLink || null, trashed: false });
          }
        }
        if (resp.newStartPageToken) {
          changeTokens[tokKey] = resp.newStartPageToken;
          curTok = undefined;
          break;
        }
        if (resp.nextPageToken) {
          changeTokens[tokKey] = resp.nextPageToken;
          curTok = resp.nextPageToken;
          if (p === 4) hitPageCap = true;
        } else {
          curTok = undefined;
        }
      }
    } else {
      if (!existingTok) {
        const tokResp = (await deps.googleDirect.api("https://www.googleapis.com/drive/v3/changes/startPageToken?supportsAllDrives=true")) as { startPageToken?: string };
        if (tokResp.startPageToken) changeTokens[tokKey] = tokResp.startPageToken;
      }
      let seedTok: string | undefined = existingSeedTok;
      for (let p = 0; p < 5; p++) {
        const listResp = (await deps.googleDirect.api(`https://www.googleapis.com/drive/v3/files?${new URLSearchParams({
          q: `modifiedTime > '${new Date(Date.now() - 14 * 86400_000).toISOString()}' and trashed = false`,
          pageSize: "500",
          includeItemsFromAllDrives: "true",
          supportsAllDrives: "true",
          corpora: "allDrives",
          fields: "nextPageToken,files(id,name,mimeType,modifiedTime,driveId,webViewLink)",
          ...(seedTok ? { pageToken: seedTok } : {}),
        })}`)) as { files?: Array<Record<string, unknown>>; nextPageToken?: string };
        pagesFetched++;
        for (const f of listResp.files || []) {
          const mod = normalizeIsoUtc(String(f.modifiedTime || "")) || now;
          if (mod > newestAt) newestAt = mod;
          upserts.push({ id: String(f.id || ""), accountEmail: email, name: String(f.name || ""), mimeType: String(f.mimeType || ""), driveId: f.driveId ? String(f.driveId) : null, modifiedAt: mod, webViewLink: f.webViewLink ? String(f.webViewLink) : null, trashed: false });
        }
        if (!listResp.nextPageToken) {
          delete seedTokens[tokKey];
          break;
        }
        seedTok = listResp.nextPageToken;
        if (p === 4) {
          hitPageCap = true;
          seedTokens[tokKey] = seedTok;
        }
      }
    }
    const stmts: D1PreparedStatement[] = [];
    for (const f of upserts) {
      if (!f.id) continue;
      stmts.push(
        deps.db
          .prepare(
            `INSERT INTO drive_files (id, owner_user_id, account_email, name, mime_type, drive_id, modified_at, web_view_link, trashed, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(owner_user_id, id) DO UPDATE SET account_email = excluded.account_email, name = excluded.name, modified_at = excluded.modified_at, web_view_link = excluded.web_view_link, trashed = 0, captured_at = excluded.captured_at`,
          )
          .bind(f.id, driveOwnerUid, f.accountEmail, f.name, f.mimeType, f.driveId, f.modifiedAt, f.webViewLink, 0, now),
      );
    }
    for (const r of removedIds) {
      stmts.push(
        deps.db
          .prepare(
            `INSERT INTO drive_files (id, owner_user_id, account_email, name, mime_type, drive_id, modified_at, web_view_link, trashed, captured_at)
             VALUES (?1, ?2, ?3, ?4, '', NULL, ?5, NULL, 1, ?6)
             ON CONFLICT(owner_user_id, id) DO UPDATE SET trashed = 1, modified_at = excluded.modified_at, captured_at = excluded.captured_at`,
          )
          .bind(r.id, driveOwnerUid, r.accountEmail, r.name, r.modifiedAt, now),
      );
    }
    for (let i = 0; i < stmts.length; i += 60) {
      await deps.db.batch(stmts.slice(i, i + 60));
    }
    if (removedIds.length > 0) {
      await Promise.all([
        deleteFtsDocKeys(deps.db, removedIds.flatMap((r) => [`drive:${driveOwnerUid}:${r.id}`, `drive:${r.id}`])).catch(() => {}),
        recordTombstones(
          deps.db,
          removedIds.map((r) => ({ source: "drive", entityType: "file", entityId: `${driveOwnerUid}:${r.id}`, reason: "trashed_or_removed" })),
        ).catch(() => {}),
      ]);
    }
    if (upserts.length > 0) {
      await upsertFtsDocs(
        deps.db,
        upserts.map((f) => ({ docKey: `drive:${driveOwnerUid}:${f.id}`, ownerUserId: driveOwnerUid, source: "drive", refId: f.id, container: f.accountEmail, author: "", ts: f.modifiedAt, title: f.name, body: `${f.name} ${f.mimeType} ${f.webViewLink || ""}`, link: f.webViewLink })),
      ).catch(() => {});
    }
    const inserted = await recordChangeFeed(
      deps.db,
      upserts.slice(0, 100).map((f) => ({ ts: f.modifiedAt, ownerUserId: driveOwnerUid, source: "drive", kind: "file_modified", refId: f.id, container: f.accountEmail, actor: "", title: f.name, summary: f.mimeType, link: f.webViewLink, dedupeKey: `drive:${driveOwnerUid}:${f.id}:${f.modifiedAt}` })),
    );
    const directStatus = hitPageCap ? ("partial" as const) : ("complete" as const);
    await updateSyncState(deps.db, driveStateKey, {
      status: directStatus,
      newestAt: newestAt || null,
      cursorMeta: { changeTokens, seedTokens },
      fetchedCount: upserts.length,
      pagesFetched,
      summary: { mode: "google_direct_oauth", accountsChecked: 1, filesUpdated: upserts.length, filesRemoved: removedIds.length, feedInserted: inserted, hitPageCap },
      lastError: hitPageCap ? "Drive direct sync hit page cap" : null,
    });
    return { status: directStatus, mode: "google_direct_oauth", accountsChecked: 1, totalFiles: upserts.length, removedCount: removedIds.length, newestAt: newestAt || null, newCount: inserted };
  }

  const accts = await deps.composio.listConnectedAccounts("googledrive");
  const driveOwnerUidFallback = deps.ownerUserId || WORKSPACE_USER_ID;
  if (driveOwnerUidFallback !== WORKSPACE_USER_ID) {
    await updateSyncState(deps.db, scopedSyncStateKey("drive", driveOwnerUidFallback), {
      status: "blocked",
      lastError: "Connect your own Google account on /connections to sync your private Drive.",
      preserveCursorOnError: true,
    });
    return { status: "blocked" as const, reason: "Connect Google Workspace on /connections" };
  }
  const active = accts.accounts.filter((a) => a.status === "ACTIVE" && a.toolkit === "googledrive");
  if (active.length === 0) {
    await updateSyncState(deps.db, "drive", { status: "blocked", lastError: "No active Composio Google Drive account", preserveCursorOnError: true });
    return { status: "blocked" as const, reason: "No active Composio Google Drive account" };
  }

  const now = new Date().toISOString();
  const upserts: Array<{ id: string; accountEmail: string; name: string; mimeType: string; driveId: string | null; modifiedAt: string; webViewLink: string | null; trashed: boolean }> = [];
  const removedIds: Array<{ id: string; accountEmail: string; name: string; modifiedAt: string }> = [];
  const perAccount: Array<Record<string, unknown>> = [];
  let anyPartial = false;
  let totalPages = 0;
  let newestAt = normalizeIsoUtc(prevMeta.newestAt || null) || "";
  const safeKw = keyword.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

  await Promise.all(
    active.map(async (acct) => {
      const acctId = String(acct.id);
      const email = String(acct.userId);
      const token = changeTokens[acctId];
      try {
        if (token) {
          let curTok: string | undefined = token;
          let pages = 0;
          let matched = 0;
          let removed = 0;
          let hitPageCap = false;
          const maxChangePages = 8;
          while (curTok && pages < maxChangePages) {
            const qs = new URLSearchParams({
              pageToken: curTok,
              includeItemsFromAllDrives: "true",
              supportsAllDrives: "true",
              includeRemoved: "true",
              pageSize: "200",
              fields: "newStartPageToken,nextPageToken,changes(fileId,removed,file(id,name,mimeType,modifiedTime,driveId,webViewLink,trashed))",
            });
            const resp = (await deps.composio.proxyExecute({
              connectedAccountId: acctId,
              endpoint: `https://www.googleapis.com/drive/v3/changes?${qs.toString()}`,
              method: "GET",
            })) as {
              data?: {
                newStartPageToken?: string;
                nextPageToken?: string;
                changes?: Array<{
                  fileId?: string;
                  removed?: boolean;
                  file?: { id?: string; name?: string; mimeType?: string; modifiedTime?: string; driveId?: string; webViewLink?: string; trashed?: boolean };
                }>;
              };
            };
            pages++;
            totalPages++;
            for (const ch of resp?.data?.changes || []) {
              const f = ch.file;
              const fileId = String(f?.id || ch.fileId || "");
              if (!fileId) continue;
              const isDeleted = Boolean(ch.removed || f?.trashed);
              const mod = normalizeIsoUtc(f?.modifiedTime || null) || now;
              if (mod > newestAt) newestAt = mod;
              if (isDeleted) {
                removed++;
                removedIds.push({ id: fileId, accountEmail: email, name: String(f?.name || fileId), modifiedAt: mod });
                continue;
              }
              if (!f) continue;
              matched++;
              upserts.push({
                id: fileId,
                accountEmail: email,
                name: String(f.name || fileId),
                mimeType: String(f.mimeType || ""),
                driveId: f.driveId || null,
                modifiedAt: mod,
                webViewLink: f.webViewLink || null,
                trashed: false,
              });
            }
            if (resp?.data?.newStartPageToken) {
              changeTokens[acctId] = resp.data.newStartPageToken;
              curTok = undefined;
              break;
            }
            if (resp?.data?.nextPageToken) {
              // Persist progress even if we hit maxChangePages so the next run continues forward
              changeTokens[acctId] = resp.data.nextPageToken;
              curTok = resp.data.nextPageToken;
              if (pages >= maxChangePages) {
                hitPageCap = true;
                anyPartial = true;
              }
            } else {
              break;
            }
          }
          perAccount.push({ accountId: acctId, email, mode: "changes_api", pages, matched, removed, hitPageCap });
        } else {
          const tokResp = (await deps.composio.proxyExecute({
            connectedAccountId: acctId,
            endpoint: "https://www.googleapis.com/drive/v3/changes/startPageToken?supportsAllDrives=true",
            method: "GET",
          })) as { data?: { startPageToken?: string } };
          if (tokResp?.data?.startPageToken) changeTokens[acctId] = tokResp.data.startPageToken;
          let seedPageTok: string | undefined;
          let seeded = 0;
          let seedPages = 0;
          const maxSeedPages = 5;
          while (seedPages < maxSeedPages) {
            const listResp = (await deps.composio.proxyExecute({
              connectedAccountId: acctId,
              endpoint: `https://www.googleapis.com/drive/v3/files?${new URLSearchParams({
                q: `(name contains '${safeKw}' or fullText contains '${safeKw}' or modifiedTime > '${new Date(Date.now() - 14 * 86400_000).toISOString()}') and trashed = false`,
                pageSize: "200",
                includeItemsFromAllDrives: "true",
                supportsAllDrives: "true",
                corpora: "allDrives",
                fields: "nextPageToken,files(id,name,mimeType,modifiedTime,driveId,webViewLink)",
                ...(seedPageTok ? { pageToken: seedPageTok } : {}),
              }).toString()}`,
              method: "GET",
            })) as { data?: { files?: Array<Record<string, unknown>>; nextPageToken?: string } };
            seedPages++;
            totalPages++;
            const files = listResp?.data?.files || [];
            seeded += files.length;
            for (const f of files) {
              const mod = normalizeIsoUtc(String(f.modifiedTime || "")) || now;
              if (mod > newestAt) newestAt = mod;
              upserts.push({
                id: String(f.id || ""),
                accountEmail: email,
                name: String(f.name || ""),
                mimeType: String(f.mimeType || ""),
                driveId: f.driveId ? String(f.driveId) : null,
                modifiedAt: mod,
                webViewLink: f.webViewLink ? String(f.webViewLink) : null,
                trashed: false,
              });
            }
            seedPageTok = listResp?.data?.nextPageToken;
            if (!seedPageTok) break;
          }
          if (seedPageTok) anyPartial = true;
          perAccount.push({ accountId: acctId, email, mode: "initial_seed_14d", pages: seedPages, filesSeeded: seeded, hasMore: Boolean(seedPageTok), tokenSaved: Boolean(changeTokens[acctId]) });
        }
      } catch (e) {
        anyPartial = true;
        perAccount.push({ accountId: acctId, email, error: String(e) });
      }
    }),
  );

  const driveOwnerUid = deps.ownerUserId || WORKSPACE_USER_ID;
  const stmts: D1PreparedStatement[] = [];
  for (const f of upserts) {
    if (!f.id) continue;
    stmts.push(
      deps.db
        .prepare(
          `INSERT INTO drive_files (id, owner_user_id, account_email, name, mime_type, drive_id, modified_at, web_view_link, trashed, captured_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
           ON CONFLICT(owner_user_id, id) DO UPDATE SET account_email = excluded.account_email, name = excluded.name, modified_at = excluded.modified_at, web_view_link = excluded.web_view_link, trashed = excluded.trashed, captured_at = excluded.captured_at`,
        )
        .bind(f.id, driveOwnerUid, f.accountEmail, f.name, f.mimeType, f.driveId, f.modifiedAt, f.webViewLink, 0, now),
    );
  }
  for (const r of removedIds) {
    stmts.push(
      deps.db
        .prepare(
          `INSERT INTO drive_files (id, owner_user_id, account_email, name, mime_type, drive_id, modified_at, web_view_link, trashed, captured_at)
           VALUES (?1, ?2, ?3, ?4, '', NULL, ?5, NULL, 1, ?6)
           ON CONFLICT(owner_user_id, id) DO UPDATE SET trashed = 1, modified_at = excluded.modified_at, captured_at = excluded.captured_at`,
        )
        .bind(r.id, driveOwnerUid, r.accountEmail, r.name, r.modifiedAt, now),
    );
  }
  for (let i = 0; i < stmts.length; i += 60) {
    await deps.db.batch(stmts.slice(i, i + 60));
  }
  if (removedIds.length > 0) {
    await Promise.all([
      deleteFtsDocKeys(deps.db, removedIds.flatMap((r) => [`drive:${driveOwnerUid}:${r.id}`, `drive:${r.id}`])).catch(() => {}),
      recordTombstones(
        deps.db,
        removedIds.map((r) => ({ source: "drive", entityType: "file", entityId: `${driveOwnerUid}:${r.id}`, reason: "trashed_or_removed" })),
      ).catch(() => {}),
    ]);
  }
  if (upserts.length > 0) {
    await upsertFtsDocs(
      deps.db,
      upserts
        .filter((f) => f.id && !f.trashed)
        .map((f) => ({
          docKey: `drive:${driveOwnerUid}:${f.id}`,
          ownerUserId: driveOwnerUid,
          source: "drive",
          refId: f.id,
          container: f.accountEmail,
          author: "",
          ts: f.modifiedAt,
          title: f.name,
          body: `${f.name} ${f.mimeType} ${f.webViewLink || ""}`,
          link: f.webViewLink,
        })),
    ).catch(() => {});
  }
  const feedEvents: ChangeFeedEvent[] = [
    ...upserts.slice(0, 120).map((f) => ({
      ts: f.modifiedAt,
      ownerUserId: driveOwnerUid,
      source: "drive",
      kind: "file_modified",
      refId: f.id,
      container: f.accountEmail,
      actor: "",
      title: f.name,
      summary: f.mimeType,
      link: f.webViewLink,
      dedupeKey: `drive:${driveOwnerUid}:${f.id}:${f.modifiedAt}`,
    })),
    ...removedIds.slice(0, 80).map((r) => ({
      ts: r.modifiedAt,
      ownerUserId: driveOwnerUid,
      source: "drive",
      kind: "file_removed",
      refId: r.id,
      container: r.accountEmail,
      actor: "",
      title: r.name,
      summary: "File trashed or removed",
      dedupeKey: `drive:removed:${driveOwnerUid}:${r.id}:${r.modifiedAt}`,
    })),
  ];
  const inserted = await recordChangeFeed(deps.db, feedEvents);

  const status = anyPartial ? "partial" : "complete";
  await updateSyncState(deps.db, driveState, {
    status,
    newestAt: newestAt || null,
    cursorMeta: { changeTokens },
    fetchedCount: upserts.length,
    pagesFetched: totalPages,
    summary: { accountsChecked: active.length, filesUpdated: upserts.length, filesRemoved: removedIds.length, feedInserted: inserted, perAccount },
    lastError: anyPartial ? "one or more Drive accounts hit page cap or errored" : null,
    preserveCursorOnError: false,
  });
  return {
    status,
    accountsChecked: active.length,
    totalFiles: upserts.length,
    removedCount: removedIds.length,
    pagesFetched: totalPages,
    perAccount,
    newestAt: newestAt || null,
    newCount: inserted,
    newFiles: upserts.slice(0, 20),
  };
}

async function replacePublishedIndex(db: D1Database, source: "wordpress" | "cms", docs: FtsDoc[]) {
  await upsertFtsDocs(db, docs);
  const keys = [...new Set(docs.map(doc => doc.docKey))];
  const row = await db.prepare(
    "SELECT COUNT(*) AS n FROM search_docs WHERE source=?1 AND deleted=0 AND doc_key IN (SELECT value FROM json_each(?2))",
  ).bind(source, JSON.stringify(keys)).first<{ n: number }>();
  if (row?.n !== keys.length) throw new Error(source + " search index is incomplete");
  await db.prepare(
    "UPDATE search_docs SET deleted=1, updated_at=?3 WHERE source=?1 AND deleted=0 AND doc_key NOT IN (SELECT value FROM json_each(?2))",
  ).bind(source, JSON.stringify(keys), new Date().toISOString()).run();
}

export async function syncWordPressSource(deps: SyncEngineDeps) {
  const [st, first, prevWpSnap] = await Promise.all([
    deps.wp.status(),
    deps.wp.listContent({ type: "pages", page: 1, perPage: 100 }),
    getSourceSnapshot<Array<{ id?: number; slug?: string; title?: string; modified?: string; status?: string }>>(deps.db, "wordpress_pages"),
  ]);
  const allPages = [...first.items];
  const maxExtra = Math.max(0, Math.min(first.totalPages, 25) - 1);
  let pagesFetched = 1;
  if (maxExtra > 0) {
    const extra = await Promise.all(
      Array.from({ length: maxExtra }, (_, idx) => deps.wp.listContent({ type: "pages", page: idx + 2, perPage: 100 })),
    );
    pagesFetched += extra.length;
    for (const next of extra) allPages.push(...next.items);
  }
  const compactPages = allPages.map((p) => {
    const r = p as { id?: number; slug?: string; title?: string; modified?: string; status?: string; link?: string };
    const normMod = normalizeIsoUtc(r.modified || null, 8) || r.modified;
    return { id: r.id, slug: r.slug, title: r.title, modified: normMod, status: r.status, link: r.link };
  });
  const newestMod = compactPages.reduce((acc, p) => {
    return maxIsoTimestamp(acc, p.modified || null) || acc;
  }, "");
  const prevCorrupt = Boolean(prevWpSnap?.corrupt);
  const uniqueIds = new Set(compactPages.map(page => String(page.id ?? page.slug ?? "")).filter(Boolean));
  if (allPages.length !== first.total || uniqueIds.size !== first.total || pagesFetched < first.totalPages) {
    const lastError = "Received " + uniqueIds.size + " distinct WordPress pages of " + first.total;
    await updateSyncState(deps.db, "wordpress", {
      status: "partial", expectedCount: first.total, fetchedCount: uniqueIds.size, pagesFetched,
      lastError, preserveCursorOnError: true, summary: { totalPages: first.total, feedInserted: 0 },
    });
    return { status: "partial", totalPages: first.total, pagesFetched, expectedCount: first.total, fetchedCount: uniqueIds.size, feedInserted: 0, lastError };
  }
  const wpDiff = diffWordPressPages(prevCorrupt ? null : (prevWpSnap?.payload ?? null), compactPages);
  const nowIso = new Date().toISOString();
  const events: ChangeFeedEvent[] = [...wpDiff.added, ...wpDiff.modified].map((p) => ({
    ts: p.modified || nowIso,
    source: "wordpress",
    kind: wpDiff.added.includes(p) ? "page_added" : "page_modified",
    refId: String(p.id ?? p.slug ?? ""),
    container: "lp.tryzenith.ph",
    actor: "",
    title: p.slug || p.title || "page",
    summary: `WordPress page ${p.slug || p.id} (${p.status || "publish"})`,
    dedupeKey: `wp:${p.id ?? p.slug}:${p.modified}`,
  }));
  if (wpDiff.removedCount > 0) {
    events.push({
      ts: nowIso,
      source: "wordpress",
      kind: "pages_removed",
      refId: "wordpress_removed",
      container: "lp.tryzenith.ph",
      actor: "",
      title: `${wpDiff.removedCount} page(s) removed`,
      summary: `${wpDiff.removedCount} WordPress page(s) no longer published (total now ${first.total})`,
      dedupeKey: `wp:removed:${first.total}:${nowIso.slice(0, 13)}`,
    });
  }
  // Write change_feed BEFORE advancing baseline snapshot so a feed failure never drops the diff (SE-05)
  const inserted = await recordChangeFeed(deps.db, events);
  const removedIds = wpDiff.removedIds || [];
  if (removedIds.length > 0) {
    await recordTombstones(deps.db, removedIds.map((id) => ({ source: "wordpress", entityType: "page", entityId: id, reason: "removed_or_unpublished" })));
  }
  await replacePublishedIndex(deps.db, "wordpress",
    compactPages.map((p) => ({
      docKey: `wordpress:${p.id ?? p.slug}`,
      ownerUserId: WORKSPACE_USER_ID,
      source: "wordpress",
      refId: String(p.id ?? p.slug ?? ""),
      container: "lp.tryzenith.ph",
      author: "",
      ts: p.modified || nowIso,
      title: String(p.title || p.slug || ""),
      body: `${p.slug || ""} ${p.title || ""} ${p.status || ""}`,
      link: p.slug ? `https://lp.tryzenith.ph/${p.slug}/` : null,
    })),
  );
  await putSourceSnapshot(deps.db, "wordpress_diff", {
    added: wpDiff.added.slice(0, 20),
    modified: wpDiff.modified.slice(0, 20),
    addedTotal: wpDiff.addedTotal,
    modifiedTotal: wpDiff.modifiedTotal,
    removedCount: wpDiff.removedCount,
    totalPages: first.total,
    newestAt: newestMod || null,
  });
  await putSourceSnapshot(deps.db, "wordpress_pages", compactPages);

  const status = prevCorrupt || allPages.length < first.total ? "partial" : "complete";
  await updateSyncState(deps.db, "wordpress", {
    status,
    newestAt: newestMod || null,
    expectedCount: first.total,
    fetchedCount: allPages.length,
    pagesFetched,
    summary: {
      totalPages: first.total,
      pagesFetched: allPages.length,
      added: wpDiff.added.length,
      modified: wpDiff.modified.length,
      removed: wpDiff.removedCount,
      feedInserted: inserted,
    },
    lastError: prevCorrupt
      ? "recovered from corrupt wordpress_pages snapshot baseline"
      : status === "partial"
        ? `fetched ${allPages.length} of ${first.total} pages`
        : null,
  });
  return {
    status,
    baseUrl: st.baseUrl,
    authVerified: st.authVerified,
    totalPages: first.total,
    pagesFetched: allPages.length,
    expectedCount: first.total,
    fetchedCount: allPages.length,
    newestAt: newestMod || null,
    diff: wpDiff,
    feedInserted: inserted,
  };
}

export async function syncCheckoutSource(deps: SyncEngineDeps, refreshLive = true) {
  // Read previous baseline BEFORE running live scrape so diffs never lag by one run or open parallel browsers
  const prevChkSnap = await getSourceSnapshot<{
    pages?: Array<Record<string, string>>;
    offers?: Array<Record<string, string>>;
    splitTests?: Array<Record<string, string>>;
  }>(deps.db, "checkout_state");

  const ov = await deps.checkout.overview(refreshLive);
  if (!refreshLive) {
    return { ...ov, status: ov.complete ? "complete" : "partial", mode: "cache_only", feedInserted: 0 };
  }
  const curState = {
    pages: ov.pagesRows || [],
    offers: ov.offersRows || [],
    splitTests: ov.splitTests || [],
  };
  const prevCorrupt = Boolean(prevChkSnap?.corrupt);
  const chkDiff = diffCheckoutState(prevCorrupt ? null : (prevChkSnap?.payload ?? null), curState);

  const capturedAt = new Date().toISOString();
  const events: ChangeFeedEvent[] = [];
  for (const d of chkDiff.splitDeltas) {
    if (d.leaderChanged || d.ordersDelta >= 5) {
      // Hash full test name + day + orders + leader so truncated names or repeated counts never collide (SE-26)
      const splitHash = shortStableHash(`${d.name}|${d.day}|${d.orders}|${d.leader}`);
      events.push({
        ts: capturedAt,
        source: "checkout",
        kind: d.leaderChanged ? "split_leader_changed" : "split_progress",
        refId: d.name.slice(0, 60),
        container: "split_tests",
        actor: "",
        title: d.name,
        summary: `${d.status} | leader=${d.leader} | visitors=${d.visitors} (+${d.visitorsDelta}) | orders=${d.orders} (+${d.ordersDelta})`,
        dedupeKey: `chk:split:${splitHash}`,
      });
    }
  }
  const expectedCount =
    (typeof ov.pagesExpected === "number" ? ov.pagesExpected : ov.pagesCount) +
    (typeof ov.offersExpected === "number" ? ov.offersExpected : ov.offersCount);
  const fetchedCount = ov.pagesCount + ov.offersCount;
  const isCompleteCheckout = expectedCount > 0 && fetchedCount >= expectedCount;
  // Write change_feed BEFORE advancing baseline snapshot; preserve last complete baseline if scrape was partial
  const inserted = await recordChangeFeed(deps.db, events);
  await Promise.all([
    ...((isCompleteCheckout && ov.complete) || !prevChkSnap?.payload
      ? [putSourceSnapshot(deps.db, "checkout_state", { ...curState, complete: isCompleteCheckout && ov.complete })]
      : []),
    putSourceSnapshot(deps.db, "checkout_diff", chkDiff),
  ]);
  const status = isCompleteCheckout && ov.complete ? "complete" : "partial";

  await updateSyncState(deps.db, "checkout", {
    status,
    newestAt: capturedAt,
    expectedCount,
    fetchedCount,
    pagesFetched: ov.pagesFetched ?? 0,
    summary: {
      pagesCount: ov.pagesCount,
      pagesExpected: ov.pagesExpected ?? null,
      offersCount: ov.offersCount,
      offersExpected: ov.offersExpected ?? null,
      splitTestsCount: ov.splitTestsCount,
      feedInserted: inserted,
    },
    lastError: status === "partial" ? `checkout incomplete (pages ${ov.pagesCount}/${ov.pagesExpected ?? "?"}, offers ${ov.offersCount}/${ov.offersExpected ?? "?"})` : null,
  });
  return {
    status,
    newestAt: capturedAt,
    expectedCount,
    fetchedCount,
    diff: chkDiff,
    feedInserted: inserted,
    ...ov,
  };
}

export async function syncCmsSource(deps: SyncEngineDeps) {
  const prevSnap = await getSourceSnapshot<{
    activeCampaigns?: Array<{ slug?: string }>;
    recentPages?: Array<{ slug?: string; id?: string; updatedAt?: string }>;
    pageVersions?: Array<{ slug?: string; id?: string; updatedAt?: string }>;
  }>(deps.db, "cms_summary").catch(() => null);
  const sum = await deps.cms.syncSummary();
  let feedInserted = 0;
  const complete = sum.connected && sum.complete &&
    new Set(sum.publishedPagesList?.map(page => page.slug).filter(Boolean)).size === sum.publishedLandingPages;
  if (complete) {
    const prevSlugs = new Set((prevSnap?.payload?.activeCampaigns || []).map((c) => String(c.slug || "")));
    const prevPages = new Map(
      (prevSnap?.payload?.pageVersions ?? prevSnap?.payload?.recentPages ?? []).map((p) => [String(p.slug || p.id || ""), String(p.updatedAt || "")]),
    );
    const cmsEvents: ChangeFeedEvent[] = [];
    const nowIso = new Date().toISOString();
    for (const c of sum.activeCampaigns) {
      const slug = String(c.slug || "");
      if (!slug || prevSlugs.has(slug)) continue;
      cmsEvents.push({
        ts: sum.newestAt || nowIso,
        source: "cms",
        kind: "campaign_active",
        refId: slug,
        container: "zenith_cms",
        title: `Campaign live: ${slug}`,
        summary: c.landingPage ? `Live on ${String(c.landingPage)}` : `Campaign ${slug} is active`,
        dedupeKey: `cms:campaign_active:${slug}:${(sum.newestAt || nowIso).slice(0, 10)}`,
      });
    }
    for (const p of sum.pageVersions ?? sum.recentPages) {
      const key = String(p.slug || p.id || "");
      const upd = String(p.updatedAt || "");
      if (!key || !upd || prevPages.get(key) === upd) continue;
      if (!prevSnap?.payload?.pageVersions && prevSnap && !prevPages.has(key) && upd <= prevSnap.updatedAt) continue;
      cmsEvents.push({
        ts: upd,
        source: "cms",
        kind: "page_updated",
        refId: key,
        container: "zenith_cms",
        title: `CMS page updated: ${key}`,
        summary: `Status: ${String(p.status || "published")}`,
        link: p.slug ? `https://promo.tryzenith.ph/${String(p.slug)}/` : null,
        dedupeKey: `cms:page:${key}:${upd}`,
      });
    }
    if (cmsEvents.length > 0) {
      feedInserted = await recordChangeFeed(deps.db, cmsEvents);
    }
    const cmsDocs = [
      ...sum.activeCampaigns.map((c) => ({
        docKey: `cms:campaign:${c.slug}`,
        ownerUserId: WORKSPACE_USER_ID,
        source: "cms",
        refId: String(c.slug || ""),
        container: "cms_campaigns",
        author: "",
        ts: String(c.endAt || sum.newestAt || new Date().toISOString()),
        title: String(c.slug || ""),
        body: `campaign ${c.slug} ${c.status || ""}`,
      })),
      ...sum.publishedPagesList.map((p) => ({
        docKey: `cms:page:${p.slug || p.id}`,
        ownerUserId: WORKSPACE_USER_ID,
        source: "cms",
        refId: String(p.slug || p.id || ""),
        container: "cms_landing_pages",
        author: "",
        ts: String((p as { updatedAt?: string }).updatedAt || sum.newestAt || new Date().toISOString()),
        title: String((p as { title?: string }).title || p.slug || p.id || ""),
        body: `landing_page ${p.slug || ""} ${(p as { title?: string }).title || ""} ${(p as { status?: string }).status || "published"}`,
        link: p.slug ? `https://promo.tryzenith.ph/${p.slug}/` : null,
      })),
    ].filter((d) => Boolean(d.refId));
    await replacePublishedIndex(deps.db, "cms", cmsDocs);
    await putSourceSnapshot(deps.db, "cms_summary", sum);
  }
  const status = !sum.connected ? "blocked" : complete ? "complete" : "partial";
  const errMsg = !sum.connected
    ? sum.errors?.[0] || "Zenith CMS disconnected"
    : sum.errors?.length
      ? sum.errors.slice(0, 3).join("; ")
      : null;

  await updateSyncState(deps.db, "cms", {
    status,
    newestAt: sum.newestAt,
    expectedCount: sum.expectedCount ?? null,
    fetchedCount: sum.fetchedCount ?? null,
    pagesFetched: sum.pagesFetched ?? 0,
    summary: {
      campaignsCount: sum.campaignsCount,
      activeCampaigns: sum.activeCampaigns.length,
      draftCampaignsInWindow: sum.draftCampaignsInWindow?.length ?? 0,
      landingPagesCount: sum.landingPagesCount,
      publishedLandingPages: sum.publishedLandingPages,
      draftLandingPages: sum.draftLandingPages,
      pendingDraftsCount: sum.pendingDraftsCount ?? 0,
    },
    lastError: errMsg,
    preserveCursorOnError: true,
  });
  return { status, ...sum, complete, feedInserted };
}

export async function syncKlaviyoSource(deps: SyncEngineDeps) {
  const prevRow = await deps.db
    .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = 'klaviyo'")
    .first<{ cursor_meta_json: string | null }>();
  const prevMeta = safeJsonParse<{ newestAt?: string }>(prevRow?.cursor_meta_json, {}).value;
  const prevAt = clampWatermarkIso(prevMeta.newestAt || null) || new Date(Date.now() - 48 * 3600_000).toISOString();
  const prevAtMs = Date.parse(prevAt);

  const sum = await deps.klaviyo.syncSummary();
  const allKlavCampaigns = sum.allCampaigns || sum.recentCampaigns;
  const newCampaigns = allKlavCampaigns.filter((c) => {
    const iso = normalizeIsoUtc(c.updated || c.sendTime || null);
    return iso ? Date.parse(iso) > prevAtMs : false;
  });
  const inserted = await recordChangeFeed(
    deps.db,
    newCampaigns.map((c) => ({
      ts: normalizeIsoUtc(c.updated || c.sendTime || null) || new Date().toISOString(),
      source: "klaviyo",
      kind: "campaign_updated",
      refId: c.id,
      container: c.status || "campaign",
      actor: "",
      title: c.name || c.id,
      summary: `Status: ${c.status || "-"} | Send: ${c.sendTime || "-"}`,
      dedupeKey: `klaviyo:${c.id}:${c.updated || c.sendTime}`,
    })),
  );
  await putSourceSnapshot(deps.db, "klaviyo_summary", sum);
  const klavDocs = [
    ...(sum.allCampaigns && sum.allCampaigns.length > 0 ? sum.allCampaigns : sum.recentCampaigns).filter((c) => c.id).map((c) => ({
      docKey: `klaviyo:campaign:${c.id}`,
      ownerUserId: WORKSPACE_USER_ID,
      source: "klaviyo",
      refId: c.id,
      container: "klaviyo_campaigns",
      author: "",
      ts: String(c.updated || c.sendTime || sum.newestAt || new Date().toISOString()),
      title: String(c.name || c.id),
      body: `${c.name || ""} ${c.status || ""}`,
    })),
    ...sum.flows.filter((f) => f.id).map((f) => ({
      docKey: `klaviyo:flow:${f.id}`,
      ownerUserId: WORKSPACE_USER_ID,
      source: "klaviyo",
      refId: f.id,
      container: "klaviyo_flows",
      author: "",
      ts: String(f.updated || sum.newestAt || new Date().toISOString()),
      title: String(f.name || f.id),
      body: `${f.name || ""} ${f.status || ""}`,
    })),
  ];
  if (klavDocs.length > 0) await upsertFtsDocs(deps.db, klavDocs).catch(() => {});
  const status = sum.complete ? "complete" : "partial";
  await updateSyncState(deps.db, "klaviyo", {
    status,
    newestAt: sum.newestAt,
    expectedCount: sum.emailCampaignsCount,
    fetchedCount: sum.emailCampaignsCount,
    pagesFetched: sum.pagesFetched,
    summary: {
      emailCampaigns: sum.emailCampaignsCount,
      smsCampaigns: sum.smsCampaignsCount,
      liveFlows: sum.liveFlowsCount,
      flows: sum.flowsCount,
      lists: sum.listsCount,
      segments: sum.segmentsCount,
      feedInserted: inserted,
    },
    lastError: status === "partial" ? "Klaviyo pagination reached page cap" : null,
  });
  return { status, ...sum, newCount: newCampaigns.length, newCampaigns, feedInserted: inserted };
}

export async function rebuildCloudDigest(deps: SyncEngineDeps, hours = 24) {
  const now = new Date().toISOString();
  const sinceIso = new Date(Date.now() - hours * 3600_000).toISOString();
  const [states, feedRows, feedTotalRow, openAsks, openAsksTotalRow, chkDiff, cmsSnap, klavSnap, wpDiff] = await Promise.all([
    listAllSyncStates(deps.db),
    deps.db
      .prepare("SELECT ts, source, kind, ref_id, container, actor, title, summary, link FROM change_feed WHERE owner_user_id = ?1 AND ts >= ?2 ORDER BY ts DESC LIMIT 80")
      .bind(WORKSPACE_USER_ID, sinceIso)
      .all<{ ts: string; source: string; kind: string; ref_id: string; container: string; actor: string; title: string; summary: string; link: string | null }>(),
    deps.db
      .prepare("SELECT COUNT(*) as c FROM change_feed WHERE owner_user_id = ?1 AND ts >= ?2")
      .bind(WORKSPACE_USER_ID, sinceIso)
      .first<{ c: number }>(),
    deps.db
      .prepare("SELECT id, source, source_ref, ask_text, owner, due_date, status, evidence_url, updated_at FROM open_asks WHERE owner_user_id = ?1 AND status = 'open' ORDER BY COALESCE(due_date, '9999-12-31') ASC, created_at DESC LIMIT 30")
      .bind(WORKSPACE_USER_ID)
      .all<{ id: string; source: string; source_ref: string | null; ask_text: string; owner: string | null; due_date: string | null; status: string; evidence_url: string | null; updated_at: string }>(),
    deps.db
      .prepare("SELECT COUNT(*) as c FROM open_asks WHERE owner_user_id = ?1 AND status = 'open'")
      .bind(WORKSPACE_USER_ID)
      .first<{ c: number }>(),
    getSourceSnapshot<{ splitDeltas?: Array<{ name: string; status: string; leader: string; day: string; visitors: number; orders: number; visitorsDelta: number; ordersDelta: number; leaderChanged: boolean }> }>(deps.db, "checkout_diff"),
    getSourceSnapshot<{ campaignsCount?: number; landingPagesCount?: number; publishedLandingPages?: number; draftLandingPages?: number; activeCampaigns?: Array<{ slug?: string; status?: string; startAt?: string; endAt?: string }>; draftCampaignsInWindow?: Array<{ slug?: string }> }>(deps.db, "cms_summary"),
    getSourceSnapshot<{ emailCampaignsCount?: number; smsCampaignsCount?: number; liveFlowsCount?: number; flowsCount?: number; listsCount?: number; segmentsCount?: number }>(deps.db, "klaviyo_summary"),
    getSourceSnapshot<{ totalPages?: number; added?: unknown[]; modified?: unknown[]; removedCount?: number }>(deps.db, "wordpress_diff"),
  ]);

  const lines: string[] = [
    `# Zenith Always-On Digest (${formatPhDateStamp(now)} PHT)`,
    "",
    `Generated: ${formatManila(now)} | Window: last ${hours}h | Timezone: Asia/Manila (GMT+8) | Engine: Zenith Cloud MCP`,
    "",
    "## 1. What is live",
    "",
  ];
  if (wpDiff?.payload) {
    const rem = wpDiff.payload.removedCount ? `, ${wpDiff.payload.removedCount} removed` : "";
    lines.push(`- WordPress (lp.tryzenith.ph): ${wpDiff.payload.totalPages ?? "?"} published pages (${wpDiff.payload.added?.length ?? 0} added, ${wpDiff.payload.modified?.length ?? 0} modified${rem}).`);
  }
  if (cmsSnap?.payload) {
    const draftWin = cmsSnap.payload.draftCampaignsInWindow?.length ? `, ${cmsSnap.payload.draftCampaignsInWindow.length} draft in window` : "";
    lines.push(`- Zenith CMS (promo.tryzenith.ph): ${cmsSnap.payload.campaignsCount ?? 0} campaigns (${cmsSnap.payload.activeCampaigns?.length ?? 0} live now${draftWin}), ${cmsSnap.payload.landingPagesCount ?? 0} landing pages (${cmsSnap.payload.publishedLandingPages ?? "?"} published, ${cmsSnap.payload.draftLandingPages ?? "?"} draft).`);
  }
  if (klavSnap?.payload) {
    lines.push(`- Klaviyo (Amare): ${klavSnap.payload.emailCampaignsCount ?? 0} email campaigns, ${klavSnap.payload.liveFlowsCount ?? 0}/${klavSnap.payload.flowsCount ?? 0} live flows, ${klavSnap.payload.listsCount ?? 0} lists, ${klavSnap.payload.segmentsCount ?? 0} segments.`);
  }

  if (chkDiff?.payload?.splitDeltas?.length) {
    lines.push("", "### Active checkout split tests", "", "| Test | Status | Leader | Day | Visitors | Orders |", "| --- | --- | --- | --- | --- | --- |");
    for (const d of chkDiff.payload.splitDeltas) {
      const vStr = d.visitorsDelta ? `${d.visitors.toLocaleString()} (+${d.visitorsDelta})` : d.visitors.toLocaleString();
      const oStr = d.ordersDelta ? `${d.orders.toLocaleString()} (+${d.ordersDelta})` : d.orders.toLocaleString();
      lines.push(`| ${d.name.replace(/\|/g, "/")} | ${d.status} | ${d.leader} | ${d.day} | ${vStr} | ${oStr} |`);
    }
  }

  const totalFeed = feedTotalRow?.c ?? feedRows.results.length;
  const shownFeed = Math.min(feedRows.results.length, 40);
  lines.push("", `## 2. Change feed (last ${hours}h: showing ${shownFeed} of ${totalFeed} events)`, "");
  if (feedRows.results.length === 0) {
    lines.push("- No new events recorded in this window.");
  } else {
    for (const e of feedRows.results.slice(0, 40)) {
      const actor = e.actor ? ` ${e.actor}:` : "";
      const link = e.link ? ` ${e.link}` : "";
      lines.push(`- [${formatManila(e.ts)}] [${e.source}] (${e.container})${actor} ${e.summary}${link}`);
    }
  }

  const totalOpenAsks = openAsksTotalRow?.c ?? openAsks.results.length;
  lines.push("", `## 3. Open asks (${totalOpenAsks} open, showing ${Math.min(openAsks.results.length, 20)})`, "");
  if (openAsks.results.length === 0) {
    lines.push("- None open.");
  } else {
    for (const a of openAsks.results.slice(0, 20)) {
      lines.push(`- [${a.source}/${a.source_ref || "-"}] ${a.owner || "?"}: ${a.ask_text}`);
    }
  }

  lines.push("", "## 4. Source health (D1 sync_state)", "", "| Source | Status | Fetched/Expected | Pages | Age | Newest item |", "| --- | --- | --- | --- | --- | --- |");
  // Always iterate all 9 fixed sources so missing sync_state rows are surfaced explicitly (SE-33)
  const stateBySrc = new Map(states.map((s) => [s.source, s]));
  for (const srcName of ALL_SYNC_SOURCES) {
    const s = stateBySrc.get(srcName);
    if (!s) {
      lines.push(`| ${srcName} | missing | - | - | - | - |`);
      continue;
    }
    const fe =
      s.fetchedCount !== null || s.expectedCount !== null
        ? `${s.fetchedCount ?? "-"}/${s.expectedCount ?? "-"}${s.suspectRoundCount ? " (suspect)" : ""}`
        : "-";
    const ageLabel = s.lastSyncAt ? formatRelativeAge(s.lastSyncAt) || (s.ageMinutes !== null ? `${s.ageMinutes} min ago` : "-") : "-";
    lines.push(`| ${s.source} | ${s.status} | ${fe} | ${s.pagesFetched ?? "-"} | ${ageLabel} | ${formatManila(s.newestAt)} |`);
  }
  lines.push("");

  const markdown = lines.join("\n");
  const dateStamp = formatPhDateStamp(now);
  const compactState = attachPhTimestamps({
    updatedAt: now,
    latestDigest: "digests/latest.md",
    dailyDigest: `digests/${dateStamp}-digest.md`,
    sources: Object.fromEntries(
      ALL_SYNC_SOURCES.map((srcName) => {
        const s = stateBySrc.get(srcName);
        return [
          srcName,
          s
            ? {
                status: s.status,
                partial: s.partial,
                lastSyncAt: s.lastSyncAt,
                newestAt: s.newestAt,
                ageMinutes: s.ageMinutes,
                fetchedCount: s.fetchedCount,
                expectedCount: s.expectedCount,
                pagesFetched: s.pagesFetched,
                suspectRoundCount: s.suspectRoundCount,
                lastError: s.lastError,
              }
            : { status: "missing", partial: true, lastSyncAt: null, newestAt: null, ageMinutes: null, lastError: "no sync_state row" },
        ];
      }),
    ),
  });
  // Write markdown artifacts first, then state.json last so state never points ahead of unwritten markdown (SE-22)
  const mdWrites = await Promise.allSettled([
    deps.artifacts.put("digests/latest.md", markdown),
    deps.artifacts.put(`digests/${dateStamp}-digest.md`, markdown),
  ]);
  const stateWrite = await deps.artifacts.put("digests/state.json", JSON.stringify(compactState, null, 2)).then(() => true).catch(() => false);
  const artifactsWritten = {
    latest: mdWrites[0].status === "fulfilled",
    daily: mdWrites[1].status === "fulfilled",
    state: stateWrite,
  };
  return { markdownKey: "digests/latest.md", dailyKey: `digests/${dateStamp}-digest.md`, eventsCount: totalFeed, openAsksCount: totalOpenAsks, artifactsWritten, markdown };
}
