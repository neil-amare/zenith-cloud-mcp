import { formatPhDateStamp, formatPhTime } from "./timePh.js";
import { isWithinQuietHoursPh } from "./monitorWorkflows.js";
import { WORKSPACE_USER_ID } from "./users.js";

export interface PortalNotificationView {
  id: string;
  kind: "digest" | "due_reminder" | "escalation" | "recovery";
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
    kind: "digest" | "due_reminder" | "escalation" | "recovery";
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

/** Generate in-portal scheduled digests and due/escalation reminders respecting opt-in, PH quiet hours, dedupe, and scope. Never sends external messages. */
export async function runInPortalNotificationTick(
  db: D1Database,
  nowMs = Date.now(),
): Promise<{ digestsCreated: number; remindersCreated: number; escalationsCreated: number; skippedQuietHours: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const phDay = formatPhDateStamp(nowMs);
  const [usersRes, prefsRes, openAsksRes, wfRes] = await Promise.all([
    db.prepare("SELECT id, email, role FROM users WHERE status = 'active'").all<{ id: string; email: string; role: string }>().catch(() => ({ results: [] as Array<{ id: string; email: string; role: string }> })),
    db.prepare("SELECT user_id, digest_opt_in, quiet_start_ph, quiet_end_ph FROM monitor_user_prefs").all<{ user_id: string; digest_opt_in: number; quiet_start_ph: string; quiet_end_ph: string }>().catch(() => ({ results: [] as Array<{ user_id: string; digest_opt_in: number; quiet_start_ph: string; quiet_end_ph: string }> })),
    db.prepare("SELECT id, owner_user_id, source_ref, ask_text, status FROM open_asks WHERE status = 'open'").all<{ id: string; owner_user_id: string; source_ref: string | null; ask_text: string; status: string }>().catch(() => ({ results: [] as Array<{ id: string; owner_user_id: string; source_ref: string | null; ask_text: string; status: string }> })),
    db.prepare("SELECT ask_id, assignee_email, backup_email, reminder_at, escalate_at FROM ask_workflow_meta").all<{ ask_id: string; assignee_email: string | null; backup_email: string | null; reminder_at: string | null; escalate_at: string | null }>().catch(() => ({ results: [] as Array<{ ask_id: string; assignee_email: string | null; backup_email: string | null; reminder_at: string | null; escalate_at: string | null }> })),
  ]);

  const userByEmail = new Map<string, { id: string; email: string; role: string }>();
  for (const u of usersRes.results || []) userByEmail.set(u.email.toLowerCase(), u);
  const prefsByUser = new Map((prefsRes.results || []).map((p) => [p.user_id, p]));
  const openAskById = new Map((openAsksRes.results || []).map((a) => [a.id, a]));

  let digestsCreated = 0;
  let remindersCreated = 0;
  let escalationsCreated = 0;
  let skippedQuietHours = 0;

  // 1) Opt-in daily in-portal digest (1 per Manila day, suppressed during quiet hours)
  const sharedOpenCount = (openAsksRes.results || []).filter((a) => a.owner_user_id === WORKSPACE_USER_ID).length;
  for (const u of usersRes.results || []) {
    const p = prefsByUser.get(u.id);
    if (!p || !p.digest_opt_in) continue;
    if (isWithinQuietHoursPh(nowMs, p.quiet_start_ph || "21:00", p.quiet_end_ph || "08:00")) {
      skippedQuietHours++;
      continue;
    }
    const privateOpenCount = (openAsksRes.results || []).filter((a) => a.owner_user_id === u.id).length;
    const created = await insertPortalNotification(db, {
      userId: u.id,
      scope: "personal",
      kind: "digest",
      dedupeKey: `digest:${phDay}`,
      title: `Daily digest for ${phDay} (PH)`,
      body: `${sharedOpenCount} shared open ask${sharedOpenCount === 1 ? "" : "s"} and ${privateOpenCount} personal open ask${privateOpenCount === 1 ? "" : "s"} waiting. Generated at ${formatPhTime(nowMs) || nowIso}.`,
      link: "/monitor?scope=personal",
      nowIso,
    });
    if (created) digestsCreated++;
  }

  // 2) Due reminders & backup escalations on open asks
  for (const wf of wfRes.results || []) {
    const ask = openAskById.get(wf.ask_id);
    if (!ask) continue;
    if (wf.reminder_at && Date.parse(wf.reminder_at) <= nowMs && wf.assignee_email) {
      const assignee = userByEmail.get(wf.assignee_email.toLowerCase());
      if (assignee && (ask.owner_user_id === WORKSPACE_USER_ID || ask.owner_user_id === assignee.id)) {
        const p = prefsByUser.get(assignee.id);
        if (p && isWithinQuietHoursPh(nowMs, p.quiet_start_ph || "21:00", p.quiet_end_ph || "08:00")) {
          skippedQuietHours++;
        } else {
          const created = await insertPortalNotification(db, {
            userId: assignee.id,
            scope: ask.owner_user_id === WORKSPACE_USER_ID ? "shared" : "personal",
            kind: "due_reminder",
            dedupeKey: `remind:${ask.id}:${wf.reminder_at.slice(0, 13)}`,
            title: `Reminder: ${ask.source_ref || "Open ask"}`,
            body: ask.ask_text.slice(0, 220),
            link: "/monitor?scope=personal",
            nowIso,
          });
          if (created) remindersCreated++;
        }
      }
    }
    if (wf.escalate_at && Date.parse(wf.escalate_at) <= nowMs && wf.backup_email) {
      const backup = userByEmail.get(wf.backup_email.toLowerCase());
      // Only escalate shared asks or the backup user's own private asks (never escalate someone else's private ask)
      if (backup && (ask.owner_user_id === WORKSPACE_USER_ID || ask.owner_user_id === backup.id)) {
        const p = prefsByUser.get(backup.id);
        if (p && isWithinQuietHoursPh(nowMs, p.quiet_start_ph || "21:00", p.quiet_end_ph || "08:00")) {
          skippedQuietHours++;
        } else {
          const created = await insertPortalNotification(db, {
            userId: backup.id,
            scope: ask.owner_user_id === WORKSPACE_USER_ID ? "shared" : "personal",
            kind: "escalation",
            dedupeKey: `escalate:${ask.id}:${wf.escalate_at.slice(0, 13)}`,
            title: `Backup escalation: ${ask.source_ref || "Open ask"}`,
            body: `Still open after escalation window: ${ask.ask_text.slice(0, 200)}`,
            link: "/monitor?scope=shared",
            nowIso,
          });
          if (created) escalationsCreated++;
        }
      }
    }
  }

  return { digestsCreated, remindersCreated, escalationsCreated, skippedQuietHours };
}
