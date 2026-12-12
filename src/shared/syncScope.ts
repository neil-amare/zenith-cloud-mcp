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

export function syncIsCurrent(state: { source: string; status: string; ageMinutes: number | null }) {
  const limit = state.source === "checkout" ? 360 : ["pumble", "amare"].includes(state.source) ? 20 : 90;
  return state.status === "complete" && state.ageMinutes !== null && state.ageMinutes >= 0 && state.ageMinutes <= limit;
}

export const visibleOwnerSql = "(owner_user_id = ?1 OR (owner_user_id = ?2 AND source NOT IN ('amare', 'gmail', 'drive')))";
