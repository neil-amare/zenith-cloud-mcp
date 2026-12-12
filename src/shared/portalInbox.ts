import { monitorAskSql } from "./syncScope.js";
import { classifyAskSeverity } from "./intelligence.js";
import { formatPhDateStamp, formatPhTime } from "./timePh.js";
import { isWithinQuietHoursPh } from "./monitorWorkflows.js";
import { WORKSPACE_USER_ID } from "./users.js";

export interface PortalNotificationView {
  id: string;
  kind: "digest" | "recovery";
  title: string;
  body: string;
  link: string | null;
  read: boolean;
  createdPh: string;
}

export async function recordAdoptionMilestone(
  db: D1Database,
  userId: string,
  milestone: { kind: "connection"; service: string } | { kind: "brief" },
  nowIso = new Date().toISOString(),
): Promise<void> {
  if (!userId || userId === WORKSPACE_USER_ID) return;
  if (milestone.kind === "connection") {
    await db
      .prepare(
        `INSERT INTO user_adoption_milestones (user_id, first_connection_at, first_connection_service, updated_at)
         VALUES (?1, ?2, ?3, ?2)
         ON CONFLICT(user_id) DO UPDATE SET
           first_connection_at = COALESCE(user_adoption_milestones.first_connection_at, excluded.first_connection_at),
           first_connection_service = COALESCE(user_adoption_milestones.first_connection_service, excluded.first_connection_service),
           updated_at = excluded.updated_at`,
      )
      .bind(userId, nowIso, milestone.service)
      .run()
      .catch(() => {});
    return;
  }
  await db
    .prepare(
      `INSERT INTO user_adoption_milestones (user_id, first_brief_at, last_brief_at, updated_at)
       VALUES (?1, ?2, ?2, ?2)
       ON CONFLICT(user_id) DO UPDATE SET
         first_brief_at = COALESCE(user_adoption_milestones.first_brief_at, excluded.first_brief_at),
         last_brief_at = excluded.last_brief_at,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, nowIso)
    .run()
    .catch(() => {});
}

export async function insertPortalNotification(
  db: D1Database,
  args: {
    userId: string;
    scope: "shared" | "personal";
    kind: "digest" | "recovery";
    dedupeKey: string;
    title: string;
    body: string;
    link?: string | null;
    nowIso?: string;
  },
): Promise<boolean> {
  if (!args.userId || args.userId === WORKSPACE_USER_ID) return false;
  const nowIso = args.nowIso || new Date().toISOString();
  const id = `pn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const res = await db
    .prepare(
      `INSERT OR IGNORE INTO portal_notifications (id, user_id, scope, kind, dedupe_key, title, body, link, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    )
    .bind(id, args.userId, args.scope, args.kind, args.dedupeKey, args.title.slice(0, 140), args.body.slice(0, 500), args.link || null, nowIso)
    .run()
    .catch(() => ({ meta: { changes: 0 } }));
  return Number(res.meta?.changes ?? 0) > 0;
}

export async function runInPortalNotificationTick(db: D1Database, nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const phDay = formatPhDateStamp(nowMs);
  const recipients = await db.prepare(`
    SELECT u.id,p.quiet_start_ph,p.quiet_end_ph FROM users u JOIN monitor_user_prefs p ON p.user_id=u.id
    WHERE u.status='active' AND p.digest_opt_in=1
      AND NOT EXISTS (SELECT 1 FROM portal_notifications n WHERE n.user_id=u.id AND n.dedupe_key=?1)
  `).bind(`digest:${phDay}`).all<{ id: string; quiet_start_ph: string; quiet_end_ph: string }>();
  const ready = recipients.results.filter(u =>
    !isWithinQuietHoursPh(nowMs, u.quiet_start_ph || "21:00", u.quiet_end_ph || "08:00"));
  const skippedQuietHours = recipients.results.length - ready.length;
  let digestsCreated = 0;
  if (!ready.length) return { digestsCreated, skippedQuietHours };

  const asks = await db.prepare(`
    SELECT owner_user_id,ask_text,owner,source_ref FROM (${monitorAskSql})
    WHERE (owner_user_id IN (SELECT value FROM json_each(?1))
      OR (owner_user_id=?2 AND source IN ('pumble','monday','wordpress','cms','checkout','klaviyo')))
      AND NOT (status IN ('answered','likely_cleared') AND coalesce(cleared_reason,'') LIKE 'Reply from %')
  `).bind(JSON.stringify(ready.map(u => u.id)), WORKSPACE_USER_ID)
    .all<{ owner_user_id: string; ask_text: string; owner: string | null; source_ref: string | null }>();
  const counts = new Map<string, number>();
  for (const ask of asks.results) {
    if (!classifyAskSeverity(ask.ask_text, ask.owner || "", ask.source_ref || "")) continue;
    counts.set(ask.owner_user_id, (counts.get(ask.owner_user_id) || 0) + 1);
  }
  const sharedOpenCount = counts.get(WORKSPACE_USER_ID) || 0;
  for (const u of ready) {
    const privateOpenCount = counts.get(u.id) || 0;
    const created = await insertPortalNotification(db, {
      userId: u.id,
      scope: "personal",
      kind: "digest",
      dedupeKey: `digest:${phDay}`,
      title: `Daily digest for ${phDay} (PH)`,
      body: `${sharedOpenCount} shared open ask${sharedOpenCount === 1 ? "" : "s"} and ${privateOpenCount} personal open ask${privateOpenCount === 1 ? "" : "s"} waiting. Generated at ${formatPhTime(nowMs) || nowIso}.`,
      link: "/my-work",
      nowIso,
    });
    if (created) digestsCreated++;
  }

  return { digestsCreated, skippedQuietHours };
}
