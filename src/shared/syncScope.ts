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

export function syncIsCurrent(state: {
  source: string;
  status: string;
  ageMinutes: number | null;
  expectedCount?: number | null;
  fetchedCount?: number | null;
  corruptMeta?: boolean;
}) {
  const limit = state.source === "checkout" ? 360 : ["pumble", "amare"].includes(state.source) ? 20 : 90;
  if (state.corruptMeta || (state.expectedCount != null && state.fetchedCount !== state.expectedCount)) return false;
  return state.status === "complete" && state.ageMinutes !== null && state.ageMinutes >= 0 && state.ageMinutes <= limit;
}

const sharedSources = ["pumble", "monday", "wordpress", "cms", "checkout", "klaviyo"] as const;

export async function skippedSharedSyncs(db: D1Database) {
  const { results } = await db.prepare(`
    SELECT h.source FROM json_each(?2) src
    JOIN sync_run_history h ON h.id=(
      SELECT id FROM sync_run_history
      WHERE source=src.value AND scope_owner_id=?1 AND trigger_kind='scheduled'
      ORDER BY finished_at DESC,id DESC LIMIT 1
    )
    WHERE h.status='skipped'
      AND NOT EXISTS (SELECT 1 FROM sync_state s WHERE s.source=h.source AND s.last_sync_at>=h.finished_at)
  `).bind(WORKSPACE_USER_ID, JSON.stringify(sharedSources)).all<{ source: typeof sharedSources[number] }>();
  return new Set(results.map(row => row.source));
}

export const sharedPumbleChannelSql = `c.kind IN ('channel','public','private')
  AND COALESCE((SELECT p.allowed FROM shared_channel_policies p WHERE p.source='pumble' AND p.channel_id=c.id),
               c.is_private=0 AND c.kind<>'private')=1`;

export const visibleOwnerSql = "(owner_user_id = ?1 OR (owner_user_id = ?2 AND source NOT IN ('amare', 'gmail', 'drive')))";
