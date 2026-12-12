import { WORKSPACE_USER_ID } from "./users.js";

export function scopedSyncStateKey(base: "amare" | "gmail" | "drive", ownerUserId?: string): string {
  const uid = ownerUserId || WORKSPACE_USER_ID;
  return uid === WORKSPACE_USER_ID ? base : `${base}:${uid}`;
}

// Workspace checkpoints cannot stand in for a teammate's personal sync.
export function visibleSyncStates<T extends { source: string }>(states: T[], userId: string | null) {
  const visible: T[] = [];
  for (const row of states) {
    const source = row.source.split(":", 1)[0];
    if (source === "amare" || source === "gmail" || source === "drive") {
      if (userId && row.source === scopedSyncStateKey(source, userId)) visible.push({ ...row, source });
    } else if (row.source === source) {
      visible.push(row);
    }
  }
  return visible;
}

export function isActiveManilaHours(utcDate: Date): boolean {
  const phtHour = (utcDate.getUTCHours() + 8) % 24;
  return phtHour >= 9 || phtHour < 2;
}

export function syncIntervalMinutes(source: string, nowMs: number): number {
  if (source === "checkout") return 240;
  const active = isActiveManilaHours(new Date(nowMs));
  if (source === "amare" || source === "pumble") return active ? 5 : 15;
  return active ? 30 : 60;
}

export function syncFreshnessMinutes(source: string, nowMs: number) {
  return syncIntervalMinutes(source, nowMs) + 2;
}

type PersonalSource = "amare" | "gmail" | "drive";

export async function duePersonalSyncs(db: D1Database, service: "amare" | "google", nowMs: number) {
  const services = service === "amare" ? ["amare_work_web", "amare_work_oauth"] : ["google_workspace"];
  const sources: PersonalSource[] = service === "amare" ? ["amare"] : ["gmail", "drive"];
  const intervalMs = syncIntervalMinutes(sources[0], nowMs) * 60_000;
  const slot = new Date(nowMs - nowMs % intervalMs).toISOString();
  // Every tick drains the oldest outstanding accounts first. A skipped lease leaves the checkpoint due.
  const rows = await db.prepare(`
    WITH connected AS (
      SELECT DISTINCT u.id, u.email FROM users u JOIN user_credentials c ON c.user_id=u.id
      WHERE u.status='active' AND c.service IN (SELECT value FROM json_each(?1))
    ), due AS (
      SELECT u.id, u.email, src.value AS source, s.last_sync_at, h.finished_at AS attempted
      FROM connected u CROSS JOIN json_each(?2) src
      LEFT JOIN sync_state s ON s.source=src.value || ':' || u.id
      LEFT JOIN sync_run_history h ON h.id=(
        SELECT id FROM sync_run_history WHERE scope_owner_id=u.id AND source=src.value AND trigger_kind='scheduled'
        ORDER BY finished_at DESC,id DESC LIMIT 1
      )
      WHERE s.last_sync_at IS NULL OR s.last_sync_at<?3 OR s.last_sync_at>?4
        OR (h.status='skipped' AND h.finished_at>s.last_sync_at)
        OR (s.status IN ('partial','error') AND s.last_sync_at<?4 AND
          CASE WHEN json_valid(s.cursor_meta_json) THEN
            coalesce(json_extract(s.cursor_meta_json,'$.consecutiveFailures'),0)<3 OR
            EXISTS (SELECT 1 FROM json_each(s.cursor_meta_json,'$.pendingPageTokens')) OR
            EXISTS (SELECT 1 FROM json_each(s.cursor_meta_json,'$.seedTokens'))
          ELSE 1 END)
    )
    SELECT id,email,json_group_array(source) AS sources FROM due GROUP BY id,email
    ORDER BY min(coalesce(attempted,last_sync_at,'')),id LIMIT 15
  `).bind(JSON.stringify(services), JSON.stringify(sources), slot, new Date(nowMs).toISOString())
    .all<{ id: string; email: string; sources: string }>();
  return rows.results.map(row => ({ ...row, sources: JSON.parse(row.sources) as PersonalSource[] }));
}

export function syncIsCurrent(state: {
  nowMs?: number;
  lastSyncAt?: string | null;
  summary?: Record<string, unknown>;
  source: string;
  status: string;
  ageMinutes: number | null;
  expectedCount?: number | null;
  fetchedCount?: number | null;
  corruptMeta?: boolean;
}) {
  const now = state.nowMs ?? Date.now();
  const limit = syncFreshnessMinutes(state.source, now);
  if (Number(state.summary?.olderPending) > 0) return false;
  if (state.corruptMeta || (state.expectedCount != null && state.fetchedCount !== state.expectedCount)) return false;
  const age = state.lastSyncAt === undefined ? state.ageMinutes : (now - Date.parse(state.lastSyncAt || "")) / 60_000;
  return state.status === "complete" && age !== null && age >= 0 && age <= limit;
}

const sharedSources = ["pumble", "monday", "wordpress", "cms", "checkout", "klaviyo"] as const;

const snapshotKinds = {
  cms: "cms_summary", wordpress: "wordpress_diff", checkout: "checkout_diff", klaviyo: "klaviyo_summary",
};

export function validCampaignRow(row: unknown, status: "draft" | "published") {
  if (!row || typeof row !== "object") return false;
  const c = row as Record<string, unknown>;
  if (typeof c.slug !== "string" || !c.slug.trim()) return false;
  if ([c.status, c.publishStatus].some(value => value != null && String(value).toLowerCase() !== status)) return false;
  if (c.timing != null && String(c.timing).toLowerCase() !== "running") return false;
  if ([c.landingPage, c.endsAtLabel, c.startAt, c.endAt].some(value => value != null && typeof value !== "string")) return false;
  const start = c.startAt == null ? -Infinity : Date.parse(String(c.startAt));
  const end = c.endAt == null ? Infinity : Date.parse(String(c.endAt));
  return start < end;
}

export function validSnapshot(source: string, payload: Record<string, unknown> | null | undefined) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.complete === false) return false;
  switch (source) {
    case "cms":
      return Array.isArray(payload.activeCampaigns) && payload.activeCampaigns.every(c => validCampaignRow(c, "published")) &&
        (payload.draftCampaignsInWindow == null || (Array.isArray(payload.draftCampaignsInWindow) &&
          payload.draftCampaignsInWindow.every(c => validCampaignRow(c, "draft"))));
    case "checkout": return Array.isArray(payload.splitDeltas) && payload.splitDeltas.every(s => typeof s?.name === "string");
    case "wordpress": return Number.isFinite(payload.addedTotal);
    case "klaviyo": return Number.isFinite(payload.emailCampaignsCount);
    default: return false;
  }
}

export async function sharedSyncRetries(db: D1Database, nowMs: number) {
  const [retry, states] = await Promise.all([
    skippedSharedSyncs(db),
    db.prepare(`SELECT src.value AS source,s.status,s.last_sync_at,
      CASE WHEN json_valid(s.cursor_meta_json) THEN json_extract(s.cursor_meta_json,'$.consecutiveFailures') END AS failures,
      CASE WHEN json_valid(s.cursor_meta_json) THEN json_type(s.cursor_meta_json)='object' AND
        (json_extract(s.cursor_meta_json,'$.expectedCount') IS NULL OR
         json_extract(s.cursor_meta_json,'$.expectedCount') IS json_extract(s.cursor_meta_json,'$.fetchedCount'))
        ELSE s.cursor_meta_json IS NULL END AS counts_ok,
      CASE WHEN json_valid(s.summary_json) THEN json_type(s.summary_json)='object' ELSE s.summary_json IS NULL END AS summary_ok,
      p.updated_at, CASE WHEN json_valid(p.payload_json) THEN
        json_remove(p.payload_json,'$.allCampaigns','$.flows','$.pageVersions','$.publishedPagesList',
          '$.recentPages','$.campaignProblems') END AS payload
      FROM json_each(?1) src LEFT JOIN sync_state s ON s.source=src.value
      LEFT JOIN source_snapshots p ON p.kind=json_extract(?2,'$.' || src.value)`)
      .bind(JSON.stringify(sharedSources), JSON.stringify(snapshotKinds))
      .all<{ source: typeof sharedSources[number]; status: string | null; last_sync_at: string | null;
        failures: number | null; counts_ok: number; summary_ok: number; updated_at: string | null; payload: string | null }>(),
  ]);
  for (const state of states.results) {
    const { source, status } = state;
    if (!status || ((status === "error" || status === "partial") && (state.failures ?? 0) < 3)) retry.add(source);
    if (status !== "complete") continue;
    const checked = Date.parse(state.last_sync_at || "");
    const oldest = nowMs - syncFreshnessMinutes(source, nowMs) * 60_000;
    if (!state.counts_ok || !state.summary_ok || !(oldest <= checked && checked <= nowMs)) retry.add(source);
    if (!(source in snapshotKinds)) continue;
    const saved = Date.parse(state.updated_at || "");
    if (!(oldest <= saved && saved <= checked) || !validSnapshot(source, JSON.parse(state.payload || "null"))) {
      retry.add(source);
    }
  }
  return retry;
}

export function skippedSharedSyncs(db: D1Database) {
  return skippedSyncs(db, WORKSPACE_USER_ID, sharedSources);
}

export async function skippedSyncs<T extends string>(db: D1Database, owner: string, sources: readonly T[]) {
  const { results } = await db.prepare(`
    SELECT h.source FROM json_each(?2) src
    JOIN sync_run_history h ON h.id=(
      SELECT id FROM sync_run_history
      WHERE source=src.value AND scope_owner_id=?1 AND trigger_kind='scheduled'
      ORDER BY finished_at DESC,id DESC LIMIT 1
    )
    WHERE h.status='skipped'
      AND NOT EXISTS (SELECT 1 FROM sync_state s WHERE s.source=CASE WHEN ?1=?3 THEN h.source ELSE h.source || ':' || ?1 END
        AND s.last_sync_at>=h.finished_at)
  `).bind(owner, JSON.stringify(sources), WORKSPACE_USER_ID).all<{ source: T }>();
  return new Set(results.map(row => row.source));
}

export const sharedPumbleChannelSql = `c.kind IN ('channel','public','private')
  AND COALESCE((SELECT p.allowed FROM shared_channel_policies p WHERE p.source='pumble' AND p.channel_id=c.id),
               c.is_private=0 AND c.kind<>'private')=1`;

export const sharedMessages = `SELECT m.id, m.text FROM pumble_messages m
  JOIN pumble_channels c ON c.id=m.channel_id WHERE m.deleted=0 AND ${sharedPumbleChannelSql}`;

export const visibleMondayItems = `SELECT i.id FROM monday_items i JOIN monday_boards b ON b.id=i.board_id
  WHERE b.kind IN ('public','share') AND b.state='active' AND i.deleted=0 AND i.archived=0`;

export const monitorAskSql = `
  SELECT a.id, a.owner_user_id, a.source, a.source_ref, COALESCE(msg.text, comment.body, post.body, a.ask_text) AS ask_text,
         a.owner, a.due_date, a.status, a.evidence_url, a.cleared_reason, a.updated_at, a.created_at
  FROM open_asks a
  LEFT JOIN (${sharedMessages}) msg ON a.source='pumble' AND msg.id=substr(a.id,8)
  LEFT JOIN monday_updates comment ON a.source='monday' AND comment.id=substr(a.id,8)
  LEFT JOIN amare_posts post ON a.source='amare' AND post.owner_user_id=a.owner_user_id
    AND post.id=substr(a.id,length('amare:' || a.owner_user_id || ':')+1)
    AND a.id='amare:' || a.owner_user_id || ':' || post.id
  WHERE a.source <> 'manual' AND COALESCE(post.deleted,0)=0
    AND (a.source<>'monday' OR EXISTS (${visibleMondayItems} AND i.id=comment.item_id))
    AND a.status IN ('open','answered','likely_cleared','cleared')
    AND (a.source<>'pumble' OR a.owner_user_id<>?2 OR msg.id IS NOT NULL)`;

export const visibleOwnerSql = "(owner_user_id = ?1 OR (owner_user_id = ?2 AND source NOT IN ('amare', 'gmail', 'drive')))";
