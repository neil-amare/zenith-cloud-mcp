import {
  classifyAskSeverity,
  getSourceSnapshot,
  listAllSyncStates,
  safeJsonParse,
  type AskSeverity,
} from "../shared/intelligence.js";
import { formatPhDateStamp, formatPhTime, formatRelativeAge, manilaDayStartIso } from "../shared/timePh.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import type { SiteHealthSummary } from "../watchdog/types.js";

export type MonitorCategory =
  | "campaigns"
  | "landing_pages"
  | "checkout"
  | "email_klaviyo"
  | "team_ops"
  | "engineering";

export interface MonitorCategoryMeta {
  id: MonitorCategory;
  label: string;
}

export const MONITOR_CATEGORIES: readonly MonitorCategoryMeta[] = [
  { id: "campaigns", label: "Campaigns & Sales" },
  { id: "landing_pages", label: "Landing Pages & CMS" },
  { id: "checkout", label: "Checkout & Offers" },
  { id: "email_klaviyo", label: "Email & Klaviyo" },
  { id: "team_ops", label: "Team & Comms" },
  { id: "engineering", label: "Engineering & Infra" },
];

export function categorizeItem(text: string, source: string, container = ""): MonitorCategory {
  const hay = `${source} ${container} ${text}`.toLowerCase();
  if (source === "checkout") return "checkout";
  if (source === "klaviyo") return "email_klaviyo";
  if (source === "cms" || source === "wordpress") {
    if (/\b(12\.12|1212|payday|christmas|sale|campaign|promo|black friday)\b/.test(hay)) return "campaigns";
    return "landing_pages";
  }
  if (/\b(refactor|pr #|pull request|deploy|worker|staging|ci\b|github|mcp|cloudflare|d1|oauth|migration|cutover|engr-)\b/.test(hay)) {
    return "engineering";
  }
  if (/\b(checkout|split test|upsell|order bump|pricing test|cart|cod order)\b/.test(hay)) {
    return "checkout";
  }
  if (/\b(klaviyo|email flow|newsletter|campaign email|sms flow|deliverability)\b/.test(hay)) {
    return "email_klaviyo";
  }
  if (/\b(12\.12|1212|payday|christmas|sale switch|sale flip|campaign|launch|countdown|black friday|big pack)\b/.test(hay)) {
    return "campaigns";
  }
  if (/\b(lp-|landing page|wordpress|wp-admin|emdash|cms|funnel|blog|hero section)\b/.test(hay)) {
    return "landing_pages";
  }
  return "team_ops";
}

export interface MonitorAskView {
  id: string;
  source: string;
  container: string;
  owner: string;
  text: string;
  status: "open" | "answered" | "likely_cleared" | "cleared";
  severity: AskSeverity;
  category: MonitorCategory;
  dueDate: string | null;
  evidenceUrl: string | null;
  clearedReason: string | null;
  updatedLabel: string;
  updatedPh: string;
  isPrivate: boolean;
  relation?: "private" | "requested_by_me" | "mentioned" | "following" | "team";
  reviewed?: boolean;
  followed?: boolean;
  readLater?: boolean;
  snoozedUntil?: string | null;
}

export interface MonitorTaskView {
  id: string;
  boardId: string;
  boardName: string;
  groupTitle: string;
  name: string;
  status: string;
  statusBucket: "ready" | "in_progress" | "completed" | "excluded" | "unknown";
  owner: string;
  dueDate: string | null;
  url: string;
  category: MonitorCategory;
  updatedLabel: string;
  updatedPh: string;
}

export interface MonitorEventView {
  id: string;
  source: string;
  kind: string;
  container: string;
  actor: string;
  title: string;
  summary: string;
  link: string | null;
  category: MonitorCategory;
  atLabel: string;
  atPh: string;
  isPrivate: boolean;
}

export interface MonitorSourceHealth {
  source: string;
  name: string;
  status: "complete" | "partial" | "blocked" | "error" | "missing";
  perTeammate: boolean;
  lastSyncLabel: string | null;
  lastSyncPh: string | null;
  newestLabel: string | null;
  newestPh: string | null;
  fetched: number | null;
  expected: number | null;
  ageMinutes: number | null;
  lastError: string | null;
}

export interface MonitorAlertView {
  level: "error" | "warning" | "info";
  title: string;
  detail: string;
  source: string;
}

export interface MonitorCampaignView {
  slug: string;
  status: string;
  landingPage: string | null;
  startAtIso: string | null;
  endAtIso: string | null;
  endsAt: string | null;
  kind: "active" | "draft_in_window";
}

export interface MonitorCalendarItem {
  id: string;
  dateKey: string;
  kind: "task" | "campaign_end" | "campaign_start" | "ask";
  title: string;
  subtitle: string;
  status: string;
  owner: string;
  url?: string | null;
  category: MonitorCategory;
  overdue: boolean;
}

export interface MonitorSavedView {
  id: string;
  label: string;
  queryJson: string;
  createdAt: string;
}

export interface MonitorDayActivity {
  dateKey: string;
  label: string;
  count: number;
}

export interface MonitorOwnerLoad {
  owner: string;
  tasks: number;
  ready: number;
  inProgress: number;
}

export interface MonitorSplitView {
  name: string;
  status: string;
  leader: string;
  leaderChanged: boolean;
  day: string;
  visitors: number;
  orders: number;
  ordersDelta: number;
}

export interface MonitorSnapshot {
  generatedAt: string;
  generatedAtPh: string;
  manilaDate: string;
  windowHours: number;
  todayPh: boolean;
  scope: "shared" | "personal";
  query: string;
  todaySummary: string;
  counts: {
    healthySources: number;
    totalSources: number;
    openAsks: number;
    answeredAsks: number;
    activeTasks: number;
    completedTasks: number;
    excludedTasks: number;
    unknownStatusTasks: number;
    readyTasks: number;
    inProgressTasks: number;
    tasksMatched: number;
    overdueItems: number;
    missingDueDateTasks: number;
    unassignedTasks: number;
    eventsInWindow: number;
    eventsShown: number;
    activeCampaigns: number;
    alerts: number;
    privateHiddenCount: number;
  };
  categoryCounts: Record<MonitorCategory, number>;
  alerts: MonitorAlertView[];
  sources: MonitorSourceHealth[];
  openAsks: MonitorAskView[];
  answeredAsks: MonitorAskView[];
  tasks: MonitorTaskView[];
  tasksHasMore: boolean;
  events: MonitorEventView[];
  eventsHasMore: boolean;
  campaigns: MonitorCampaignView[];
  splits: MonitorSplitView[];
  calendarItems: MonitorCalendarItem[];
  activityByDay: MonitorDayActivity[];
  ownerWorkload: MonitorOwnerLoad[];
  savedViews: MonitorSavedView[];
  siteHealth: SiteHealthSummary | null;
  stats: {
    cmsPages: number;
    cmsPublished: number;
    cmsDrafts: number;
    klaviyoCampaigns: number;
    klaviyoLiveFlows: number;
    wpChanged: number;
    checkoutChangedPages: number;
    checkoutChangedOffers: number;
    mondayTotalItems: number;
  };
}

const SOURCE_DEFS: ReadonlyArray<{ source: string; name: string; perTeammate?: boolean; staleWarnMin: number }> = [
  { source: "pumble", name: "Pumble", staleWarnMin: 20 },
  { source: "amare", name: "Amare Work", perTeammate: true, staleWarnMin: 20 },
  { source: "monday", name: "Monday.com", staleWarnMin: 90 },
  { source: "cms", name: "Zenith CMS", staleWarnMin: 90 },
  { source: "wordpress", name: "WordPress", staleWarnMin: 90 },
  { source: "checkout", name: "Amare Checkout", staleWarnMin: 360 },
  { source: "klaviyo", name: "Klaviyo", staleWarnMin: 90 },
  { source: "gmail", name: "Gmail", perTeammate: true, staleWarnMin: 90 },
  { source: "drive", name: "Google Drive", perTeammate: true, staleWarnMin: 90 },
];

interface BoardColumnSchema {
  statusIds: string[];
  peopleIds: string[];
  dateIds: string[];
}

function parseBoardColumnSchema(columnsJson: string | null | undefined): BoardColumnSchema {
  const cols = safeJsonParse<Array<{ id?: string; title?: string; type?: string }>>(columnsJson, []).value;
  const statusIds: string[] = [];
  const primaryPeopleIds: string[] = [];
  const secondaryPeopleIds: string[] = [];
  const dateIds: string[] = [];
  for (const c of cols) {
    const id = String(c?.id || "");
    const type = String(c?.type || "").toLowerCase();
    const title = String(c?.title || "").trim().toLowerCase();
    if (!id) continue;
    if (title === "status" || title === "stage" || title === "task status") {
      statusIds.push(id);
    } else if (title === "owner" || title === "task owner" || title === "people" || title === "assignee") {
      primaryPeopleIds.push(id);
    } else if ((type === "people" || type === "multiple_person") && !title.includes("requested by") && !title.includes("reviewer")) {
      secondaryPeopleIds.push(id);
    } else if (
      (title.includes("due") || title.includes("deadline") || title === "date") &&
      !title.includes("added") &&
      !title.includes("created") &&
      !title.includes("updated")
    ) {
      dateIds.push(id);
    }
  }
  return { statusIds, peopleIds: [...primaryPeopleIds, ...secondaryPeopleIds], dateIds };
}

function extractMondayFields(
  columnsJson: string,
  schema: BoardColumnSchema | undefined,
): { status: string; owner: string; dueDate: string | null; assigneeIds: string[]; teamIds: string[] } {
  const parsed = safeJsonParse<Record<string, unknown>>(columnsJson, {}).value;
  const readStr = (id: string) => {
    const v = parsed[id];
    return typeof v === "string" ? v.trim() : "";
  };
  let status = "";
  let owner = "";
  let dueDate: string | null = null;
  if (schema) {
    for (const id of schema.statusIds) {
      const v = readStr(id);
      if (v) { status = v; break; }
    }
    for (const id of schema.peopleIds) {
      const v = readStr(id);
      if (v) { owner = v; break; }
    }
    for (const id of schema.dateIds) {
      const v = readStr(id);
      if (v) { dueDate = v; break; }
    }
  }
  if (!schema) {
    if (!status && typeof parsed.status === "string" && parsed.status.trim()) status = parsed.status.trim();
    if (!owner && typeof parsed.person === "string" && parsed.person.trim()) owner = parsed.person.trim();
  }
  const peopleByCol = parsed.__peopleByCol && typeof parsed.__peopleByCol === "object" ? (parsed.__peopleByCol as Record<string, unknown>) : null;
  let assigneeIds: string[] = [];
  if (schema && peopleByCol) {
    const ownerIdSet = new Set<string>();
    for (const colId of schema.peopleIds) {
      const vals = peopleByCol[colId];
      if (Array.isArray(vals)) {
        for (const v of vals) if (v !== null && v !== undefined && String(v).trim()) ownerIdSet.add(String(v).trim());
      }
    }
    assigneeIds = [...ownerIdSet];
  } else if (Array.isArray(parsed.__assigneeIds)) {
    assigneeIds = parsed.__assigneeIds.map((x) => String(x).trim()).filter(Boolean);
  }
  const teamIds = Array.isArray(parsed.__teamIds) ? parsed.__teamIds.map((x) => String(x)).filter(Boolean) : [];
  return { status: status || "Unspecified", owner, dueDate, assigneeIds, teamIds };
}

const EXCLUDED_STATUS_RE = /^\s*(scrap|scrapped|excluded|parked|archived|cancel|canceled|cancelled|postponed|paused|retired|n\/a|duplicate|deleted|not needed|on hold)\b/i;
const NOT_DONE_RE = /\b(not|un|pending|waiting)\s+(ready|published|live|done|complete|completed)\b/i;
const COMPLETED_STATUS_RE = /^\s*(done|published|published website|live|complete|completed|closed|shipped|resolved)\b/i;
const READY_STATUS_RE = /\b(ready|approved|for review|for approval|qa ready|ready to publish|ready for launch)\b/i;
const ACTIVE_STATUS_RE = /\b(to-?do|in progress|working|stuck|blocked|review|pending|waiting|draft|open|assigned|editing|design|revision|backlog|doing|started|scheduled|testing|qa|wip|follow.?up)\b/i;

export function classifyMondayStatus(status: string): MonitorTaskView["statusBucket"] {
  const clean = (status || "").trim();
  if (!clean || /^unspecified$/i.test(clean)) return "unknown";
  if (EXCLUDED_STATUS_RE.test(clean)) return "excluded";
  if (!NOT_DONE_RE.test(clean) && COMPLETED_STATUS_RE.test(clean)) return "completed";
  if (!NOT_DONE_RE.test(clean) && READY_STATUS_RE.test(clean)) return "ready";
  if (ACTIVE_STATUS_RE.test(clean) || NOT_DONE_RE.test(clean)) return "in_progress";
  return "unknown";
}

function splitOwners(raw: string): string[] {
  const clean = (raw || "").trim();
  if (!clean || /^unassigned$/i.test(clean)) return [];
  return clean
    .split(/[,;&]+/)
    .map((part) => part.trim())
    .filter((part) => Boolean(part) && !/^unassigned$/i.test(part));
}

interface VerifiedActorIdentity {
  exactEmails: Set<string>;
  exactFullNames: Set<string>;
  ambiguousFullNames: Set<string>;
  mondayExternalIds: Set<string>;
  mondayByWorkspace: Map<string, Set<string>>;
  otherConfirmedMondayIds: Set<string>;
  pumbleExternalIds: Set<string>;
}

function normIdentityToken(raw: string | null | undefined): string {
  return String(raw || "").trim().toLowerCase().replace(/\s+/g, " ");
}

function matchesVerifiedNameOrEmail(identity: VerifiedActorIdentity, raw: string | null | undefined): boolean {
  const clean = normIdentityToken(raw);
  if (!clean) return false;
  if (identity.exactEmails.has(clean)) return true;
  if (!identity.ambiguousFullNames.has(clean) && identity.exactFullNames.has(clean)) return true;
  for (const part of splitOwners(raw || "")) {
    const p = normIdentityToken(part);
    if (identity.exactEmails.has(p)) return true;
    if (!identity.ambiguousFullNames.has(p) && identity.exactFullNames.has(p)) return true;
  }
  return false;
}

function matchesVerifiedMention(identity: VerifiedActorIdentity, text: string | null | undefined): boolean {
  if (!text) return false;
  const lower = text.toLowerCase();
  for (const extId of identity.pumbleExternalIds) {
    if (extId && (text.includes(`<@${extId}>`) || lower.includes(`@${extId.toLowerCase()}`))) return true;
  }
  for (const email of identity.exactEmails) {
    if (email && lower.includes(email)) return true;
  }
  for (const full of identity.exactFullNames) {
    if (full && lower.includes(`@${full}`)) return true;
  }
  return false;
}

export async function buildMonitorSnapshot(
  db: D1Database,
  actorUserId: string,
  opts: {
    hours?: number;
    todayPh?: boolean;
    scope?: "shared" | "personal";
    query?: string;
    tasksLimit?: number;
    eventsLimit?: number;
    nowMs?: number;
    siteHealth?: SiteHealthSummary | null;
  } = {},
): Promise<MonitorSnapshot> {
  const nowMs = opts.nowMs ?? Date.now();
  const scope: "shared" | "personal" = opts.scope === "personal" ? "personal" : "shared";
  const todayPh = Boolean(opts.todayPh);
  const windowHours = Math.min(Math.max(opts.hours ?? 24, 1), 168);
  const sinceMs = todayPh ? Date.parse(manilaDayStartIso(nowMs)) : nowMs - windowHours * 3600_000;
  const sinceIso = new Date(sinceMs).toISOString();
  const q = String(opts.query || "").trim().toLowerCase();
  const tasksLimit = Math.min(Math.max(opts.tasksLimit ?? 60, 20), 2000);
  const eventsLimit = Math.min(Math.max(opts.eventsLimit ?? 80, 20), 2000);
  const scopeOwnerA = scope === "shared" ? WORKSPACE_USER_ID : actorUserId;
  const scopeOwnerB = WORKSPACE_USER_ID;
  const likeQ = q ? `%${q}%` : "";

  const [
    syncStates,
    openAsksRes,
    answeredAsksRes,
    feedRes,
    feedTotalRes,
    boardsRes,
    mondayRes,
    cmsSnap,
    klavSnap,
    chkDiff,
    wpDiff,
    dailyFeedRes,
    itemStateRes,
    savedViewsRes,
    feedCatRes,
    actorUserRow,
    allUsersNameRes,
    identityLinksRes,
    pumblePersonRes,
  ] = await Promise.all([
    listAllSyncStates(db).catch(() => []),
    db
      .prepare(
        `SELECT id, owner_user_id, source, source_ref, ask_text, owner, due_date, status, evidence_url, cleared_reason, updated_at
         FROM open_asks
         WHERE owner_user_id IN (?1, ?2) AND status = 'open'
         ORDER BY updated_at DESC`,
      )
      .bind(scopeOwnerA, scopeOwnerB)
      .all<{
        id: string;
        owner_user_id: string;
        source: string;
        source_ref: string | null;
        ask_text: string;
        owner: string | null;
        due_date: string | null;
        status: string;
        evidence_url: string | null;
        cleared_reason: string | null;
        updated_at: string;
      }>(),
    db
      .prepare(
        `SELECT id, owner_user_id, source, source_ref, ask_text, owner, due_date, status, evidence_url, cleared_reason, updated_at
         FROM open_asks
         WHERE owner_user_id IN (?1, ?2) AND status IN ('answered', 'likely_cleared')
         ORDER BY updated_at DESC`,
      )
      .bind(scopeOwnerA, scopeOwnerB)
      .all<{
        id: string;
        owner_user_id: string;
        source: string;
        source_ref: string | null;
        ask_text: string;
        owner: string | null;
        due_date: string | null;
        status: string;
        evidence_url: string | null;
        cleared_reason: string | null;
        updated_at: string;
      }>(),
    (q
      ? db
          .prepare(
            `SELECT id, owner_user_id, ts, source, kind, ref_id, container, actor, title, summary, link
             FROM change_feed
             WHERE owner_user_id IN (?1, ?2) AND ts >= ?3
               AND (LOWER(title) LIKE ?4 OR LOWER(summary) LIKE ?4 OR LOWER(container) LIKE ?4 OR LOWER(actor) LIKE ?4 OR LOWER(source) LIKE ?4)
             ORDER BY ts DESC LIMIT ?5`,
          )
          .bind(scopeOwnerA, scopeOwnerB, sinceIso, likeQ, eventsLimit + 1)
      : db
          .prepare(
            `SELECT id, owner_user_id, ts, source, kind, ref_id, container, actor, title, summary, link
             FROM change_feed
             WHERE owner_user_id IN (?1, ?2) AND ts >= ?3
             ORDER BY ts DESC LIMIT ?4`,
          )
          .bind(scopeOwnerA, scopeOwnerB, sinceIso, eventsLimit + 1)
    )
      .all<{
        id: number;
        owner_user_id: string;
        ts: string;
        source: string;
        kind: string;
        ref_id: string;
        container: string;
        actor: string;
        title: string;
        summary: string;
        link: string | null;
      }>(),
    (q
      ? db
          .prepare(
            `SELECT COUNT(*) as c FROM change_feed
             WHERE owner_user_id IN (?1, ?2) AND ts >= ?3
               AND (LOWER(title) LIKE ?4 OR LOWER(summary) LIKE ?4 OR LOWER(container) LIKE ?4 OR LOWER(actor) LIKE ?4 OR LOWER(source) LIKE ?4)`,
          )
          .bind(scopeOwnerA, scopeOwnerB, sinceIso, likeQ)
      : db
          .prepare("SELECT COUNT(*) as c FROM change_feed WHERE owner_user_id IN (?1, ?2) AND ts >= ?3")
          .bind(scopeOwnerA, scopeOwnerB, sinceIso)
    )
      .first<{ c: number }>(),
    db
      .prepare("SELECT id, name, workspace_id, columns_json FROM monday_boards WHERE LOWER(COALESCE(kind, '')) != 'private'")
      .all<{ id: string; name: string; workspace_id: string | null; columns_json: string | null }>(),
    db
      .prepare(
        `SELECT i.id, i.board_id, i.name, i.group_title, i.creator, i.updated_at, i.columns_json, COALESCE(b.name, i.board_id) as board_name, COALESCE(b.workspace_id, '') as workspace_id
         FROM monday_items i
         LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND LOWER(COALESCE(b.kind, '')) != 'private'
         ORDER BY i.updated_at DESC`,
      )
      .all<{
        id: string;
        board_id: string;
        name: string;
        group_title: string | null;
        creator: string | null;
        updated_at: string | null;
        columns_json: string;
        board_name: string;
        workspace_id: string;
      }>(),
    getSourceSnapshot<Record<string, unknown>>(db, "cms_summary").catch(() => null),
    getSourceSnapshot<Record<string, unknown>>(db, "klaviyo_summary").catch(() => null),
    getSourceSnapshot<Record<string, unknown>>(db, "checkout_diff").catch(() => null),
    getSourceSnapshot<Record<string, unknown>>(db, "wordpress_diff").catch(() => null),
    db
      .prepare(
        `SELECT date(datetime(substr(ts, 1, 19), '+8 hours')) as manila_day, COUNT(*) as c
         FROM change_feed
         WHERE owner_user_id IN (?1, ?2) AND ts >= ?3
         GROUP BY manila_day`,
      )
      .bind(scopeOwnerA, scopeOwnerB, new Date(nowMs - 7 * 86400_000).toISOString())
      .all<{ manila_day: string; c: number }>()
      .catch(() => ({ results: [] as Array<{ manila_day: string; c: number }> })),
    scope === "personal"
      ? db
          .prepare("SELECT item_key, reviewed_at, snoozed_until, followed, read_later FROM monitor_user_item_state WHERE user_id = ?1")
          .bind(actorUserId)
          .all<{ item_key: string; reviewed_at: string | null; snoozed_until: string | null; followed: number; read_later: number }>()
          .catch(() => ({ results: [] as Array<{ item_key: string; reviewed_at: string | null; snoozed_until: string | null; followed: number; read_later: number }> }))
      : Promise.resolve({ results: [] as Array<{ item_key: string; reviewed_at: string | null; snoozed_until: string | null; followed: number; read_later: number }> }),
    scope === "personal"
      ? db
          .prepare("SELECT id, label, query_json, created_at FROM monitor_saved_views WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 12")
          .bind(actorUserId)
          .all<{ id: string; label: string; query_json: string; created_at: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; label: string; query_json: string; created_at: string }> }))
      : Promise.resolve({ results: [] as Array<{ id: string; label: string; query_json: string; created_at: string }> }),
    (q
      ? db
          .prepare(
            `SELECT owner_user_id, source, container, actor, title, summary
             FROM change_feed
             WHERE owner_user_id IN (?1, ?2) AND ts >= ?3
               AND (LOWER(title) LIKE ?4 OR LOWER(summary) LIKE ?4 OR LOWER(container) LIKE ?4 OR LOWER(actor) LIKE ?4 OR LOWER(source) LIKE ?4)`,
          )
          .bind(scopeOwnerA, scopeOwnerB, sinceIso, likeQ)
      : db
          .prepare(
            `SELECT owner_user_id, source, container, actor, title, summary
             FROM change_feed
             WHERE owner_user_id IN (?1, ?2) AND ts >= ?3`,
          )
          .bind(scopeOwnerA, scopeOwnerB, sinceIso)
    )
      .all<{ owner_user_id: string; source: string; container: string; actor: string; title: string; summary: string }>()
      .catch(() => ({ results: [] as Array<{ owner_user_id: string; source: string; container: string; actor: string; title: string; summary: string }> })),
    scope === "personal" && actorUserId !== WORKSPACE_USER_ID
      ? db.prepare("SELECT id, email, name FROM users WHERE id = ?1").bind(actorUserId).first<{ id: string; email: string; name: string | null }>().catch(() => null)
      : Promise.resolve(null),
    scope === "personal" && actorUserId !== WORKSPACE_USER_ID
      ? db.prepare("SELECT id, name FROM users").all<{ id: string; name: string | null }>().catch(() => ({ results: [] as Array<{ id: string; name: string | null }> }))
      : Promise.resolve({ results: [] as Array<{ id: string; name: string | null }> }),
    scope === "personal" && actorUserId !== WORKSPACE_USER_ID
      ? db
          .prepare("SELECT user_id, service, workspace_ref, external_id, external_email, display_name FROM user_identity_links WHERE status = 'confirmed'")
          .all<{ user_id: string; service: string; workspace_ref: string; external_id: string; external_email: string; display_name: string }>()
          .catch(() => ({ results: [] as Array<{ user_id: string; service: string; workspace_ref: string; external_id: string; external_email: string; display_name: string }> }))
      : Promise.resolve({ results: [] as Array<{ user_id: string; service: string; workspace_ref: string; external_id: string; external_email: string; display_name: string }> }),
    scope === "personal" && actorUserId !== WORKSPACE_USER_ID
      ? db
          .prepare("SELECT id, email, name FROM pumble_people WHERE LOWER(email) = LOWER((SELECT email FROM users WHERE id = ?1))")
          .bind(actorUserId)
          .all<{ id: string; email: string | null; name: string | null }>()
          .catch(() => ({ results: [] as Array<{ id: string; email: string | null; name: string | null }> }))
      : Promise.resolve({ results: [] as Array<{ id: string; email: string | null; name: string | null }> }),
  ]);

  const identity: VerifiedActorIdentity = {
    exactEmails: new Set<string>(),
    exactFullNames: new Set<string>(),
    ambiguousFullNames: new Set<string>(),
    mondayExternalIds: new Set<string>(),
    mondayByWorkspace: new Map<string, Set<string>>(),
    otherConfirmedMondayIds: new Set<string>(),
    pumbleExternalIds: new Set<string>(),
  };
  const fullNameOwners = new Map<string, Set<string>>();
  const recordNameOwner = (uid: string, rawName: string | null | undefined) => {
    const n = normIdentityToken(rawName);
    if (!n || !n.includes(" ")) return;
    const owners = fullNameOwners.get(n) || new Set<string>();
    owners.add(uid);
    fullNameOwners.set(n, owners);
  };
  for (const u of allUsersNameRes.results || []) {
    recordNameOwner(u.id, u.name);
  }
  if (actorUserRow?.email) identity.exactEmails.add(normIdentityToken(actorUserRow.email));
  if (actorUserRow?.name) {
    const full = normIdentityToken(actorUserRow.name);
    if (full.includes(" ")) identity.exactFullNames.add(full);
  }
  for (const link of identityLinksRes.results || []) {
    recordNameOwner(link.user_id, link.display_name);
    if (link.user_id !== actorUserId) {
      if (link.service === "monday" && link.external_id) identity.otherConfirmedMondayIds.add(String(link.external_id).trim());
      continue;
    }
    if (link.external_email) identity.exactEmails.add(normIdentityToken(link.external_email));
    if (link.display_name) {
      const dn = normIdentityToken(link.display_name);
      if (dn.includes(" ")) identity.exactFullNames.add(dn);
    }
    if (link.service === "monday" && link.external_id) {
      const eid = String(link.external_id).trim();
      identity.mondayExternalIds.add(eid);
      const ws = String(link.workspace_ref || "").trim();
      const set = identity.mondayByWorkspace.get(ws) || new Set<string>();
      set.add(eid);
      identity.mondayByWorkspace.set(ws, set);
    }
    if (link.service === "pumble" && link.external_id) identity.pumbleExternalIds.add(String(link.external_id).trim());
  }
  for (const pp of pumblePersonRes.results || []) {
    if (pp.id) identity.pumbleExternalIds.add(String(pp.id).trim());
    if (pp.email) identity.exactEmails.add(normIdentityToken(pp.email));
    if (pp.name) {
      const pn = normIdentityToken(pp.name);
      if (pn.includes(" ")) identity.exactFullNames.add(pn);
    }
  }
  for (const [nameKey, owners] of fullNameOwners.entries()) {
    if (owners.size > 1) identity.ambiguousFullNames.add(nameKey);
  }

  const itemStateByKey = new Map((itemStateRes.results || []).map((s) => [s.item_key, s]));
  const savedViews: MonitorSavedView[] = (savedViewsRes.results || []).map((v) => ({
    id: v.id,
    label: v.label,
    queryJson: v.query_json,
    createdAt: v.created_at,
  }));

  const boardSchemas = new Map<string, BoardColumnSchema>();
  for (const b of boardsRes.results || []) {
    boardSchemas.set(b.id, parseBoardColumnSchema(b.columns_json));
  }

  const stateByKey = new Map(syncStates.map((s) => [s.source, s]));
  const sources: MonitorSourceHealth[] = SOURCE_DEFS.map((def) => {
    // In shared/meeting scope, never read or expose the signed-in user's personal sync state or error text
    if (def.perTeammate && scope === "shared") {
      return {
        source: def.source,
        name: def.name,
        status: "missing",
        perTeammate: true,
        lastSyncLabel: null,
        lastSyncPh: null,
        newestLabel: null,
        newestPh: null,
        fetched: null,
        expected: null,
        ageMinutes: null,
        lastError: null,
      };
    }
    const row = def.perTeammate
      ? (actorUserId === WORKSPACE_USER_ID ? stateByKey.get(def.source) : stateByKey.get(`${def.source}:${actorUserId}`))
      : stateByKey.get(def.source);
    const lastSyncPh = row?.lastSyncAt ? formatPhTime(row.lastSyncAt) : null;
    const newestPh = row?.newestAt ? formatPhTime(row.newestAt) : null;
    const status = !row
      ? "missing"
      : row.status === "complete"
        ? "complete"
        : row.status === "partial"
          ? "partial"
          : row.status === "blocked"
            ? "blocked"
            : "error";
    return {
      source: def.source,
      name: def.name,
      status,
      perTeammate: Boolean(def.perTeammate),
      lastSyncLabel: row?.lastSyncAt ? formatRelativeAge(row.lastSyncAt, nowMs) || lastSyncPh : null,
      lastSyncPh,
      newestLabel: row?.newestAt ? formatRelativeAge(row.newestAt, nowMs) || newestPh : null,
      newestPh,
      fetched: row?.fetchedCount ?? null,
      expected: row?.expectedCount ?? null,
      ageMinutes: row?.ageMinutes ?? null,
      lastError: row?.lastError || null,
    };
  });

  const mapAsk = (r: {
    id: string;
    owner_user_id: string;
    source: string;
    source_ref: string | null;
    ask_text: string;
    owner: string | null;
    due_date: string | null;
    status: string;
    evidence_url: string | null;
    cleared_reason: string | null;
    updated_at: string;
  }): MonitorAskView | null => {
    const severity = classifyAskSeverity(r.ask_text, r.owner || "", r.source_ref || "");
    if (!severity) return null;
    const ph = formatPhTime(r.updated_at) || r.updated_at;
    const rawUrl = r.evidence_url || "";
    const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : null;
    const reason = r.cleared_reason || (rawUrl.startsWith("reply:") ? rawUrl.replace(/^reply:[a-z]+:[^\s]+\s*/i, "Replied ") : null);
    const st = itemStateByKey.get(`ask:${r.id}`);
    const isPrivate = r.owner_user_id !== WORKSPACE_USER_ID;
    let relation: MonitorAskView["relation"] = "team";
    if (isPrivate) relation = "private";
    else if (st?.followed) relation = "following";
    else if (scope === "personal" && matchesVerifiedMention(identity, r.ask_text)) relation = "mentioned";
    else if (scope === "personal" && matchesVerifiedNameOrEmail(identity, r.owner)) relation = "requested_by_me";
    return {
      id: r.id,
      source: r.source,
      container: r.source_ref || r.source,
      owner: r.owner || "Team",
      text: r.ask_text,
      status: (r.status as MonitorAskView["status"]) || "open",
      severity,
      category: categorizeItem(r.ask_text, r.source, r.source_ref || ""),
      dueDate: r.due_date || null,
      evidenceUrl: safeUrl,
      clearedReason: reason,
      updatedLabel: formatRelativeAge(r.updated_at, nowMs) || ph,
      updatedPh: ph,
      isPrivate,
      relation,
      reviewed: Boolean(st?.reviewed_at),
      followed: Boolean(st?.followed),
      readLater: Boolean(st?.read_later),
      snoozedUntil: st?.snoozed_until || null,
    };
  };

  const sevRank: Record<AskSeverity, number> = { critical: 0, high: 1, normal: 2 };
  const askMatchesScopeAndQuery = (a: MonitorAskView): boolean => {
    if (scope === "personal" && a.relation === "team") return false;
    if (q) {
      const hay = `${a.text} ${a.owner} ${a.container} ${a.source}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };
  const openAsks = (openAsksRes.results || [])
    .map(mapAsk)
    .filter((a): a is MonitorAskView => a !== null && askMatchesScopeAndQuery(a))
    .sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  const answeredAsks = (answeredAsksRes.results || [])
    .map(mapAsk)
    .filter((a): a is MonitorAskView => a !== null && askMatchesScopeAndQuery(a));

  const rawParsedTasks = (mondayRes.results || []).map((t) => {
    const { status, owner, dueDate, assigneeIds } = extractMondayFields(t.columns_json || "{}", boardSchemas.get(t.board_id));
    const ts = t.updated_at || new Date(nowMs).toISOString();
    const ph = formatPhTime(ts) || ts;
    const statusBucket = classifyMondayStatus(status);
    return {
      assigneeIds,
      workspaceId: String(t.workspace_id || "").trim(),
      view: {
        id: t.id,
        boardId: t.board_id,
        boardName: String(t.board_name || "").replace(/[\u2014\u2013]/g, "-"),
        groupTitle: t.group_title || "Active",
        name: String(t.name || "").replace(/[\u2014\u2013]/g, "-"),
        status,
        statusBucket,
        owner: owner || "Unassigned",
        dueDate,
        url: `https://tryzenith.monday.com/boards/${encodeURIComponent(t.board_id)}/pulses/${encodeURIComponent(t.id)}`,
        category: categorizeItem(`${t.name} ${t.group_title || ""}`, "monday", t.board_name),
        updatedLabel: formatRelativeAge(ts, nowMs) || ph,
        updatedPh: ph,
      } as MonitorTaskView,
    };
  });
  const scopedParsedTasks = scope === "personal"
    ? rawParsedTasks.filter(({ assigneeIds, workspaceId, view }) => {
        const wsIds = workspaceId ? identity.mondayByWorkspace.get(workspaceId) : undefined;
        const defaultIds = identity.mondayByWorkspace.get("");
        // When board workspace is known, never match a link scoped to a different workspace
        const actorMonIds = workspaceId
          ? new Set<string>([...(wsIds || []), ...(defaultIds || [])])
          : identity.mondayExternalIds;
        if (assigneeIds.length > 0) {
          // When stable Monday assignee IDs exist, never let display-name matching override a conflicting ID
          if (actorMonIds.size > 0) {
            return assigneeIds.some((id) => actorMonIds.has(id));
          }
          // If board workspace is known and actor only has links in OTHER workspaces, do not fall through to name match
          if (workspaceId && identity.mondayExternalIds.size > 0) return false;
          // Actor has no confirmed Monday ID yet: reject if all assignee IDs belong to other confirmed accounts
          if (assigneeIds.every((id) => identity.otherConfirmedMondayIds.has(id))) return false;
        }
        return matchesVerifiedNameOrEmail(identity, view.owner);
      })
    : rawParsedTasks;
  const allTasks: MonitorTaskView[] = scopedParsedTasks.map((x) => x.view);
  const queryFilteredAllTasks = q
    ? allTasks.filter((t) =>
        t.name.toLowerCase().includes(q) ||
        t.boardName.toLowerCase().includes(q) ||
        t.groupTitle.toLowerCase().includes(q) ||
        t.owner.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q),
      )
    : allTasks;
  const completedTasksCount = queryFilteredAllTasks.filter((t) => t.statusBucket === "completed").length;
  const excludedTasksCount = queryFilteredAllTasks.filter((t) => t.statusBucket === "excluded").length;
  const unknownStatusTasksCount = queryFilteredAllTasks.filter((t) => t.statusBucket === "unknown").length;
  const actionableTasks = queryFilteredAllTasks.filter((t) => t.statusBucket !== "completed" && t.statusBucket !== "excluded");
  const tasksHasMore = actionableTasks.length > tasksLimit;
  const tasks = actionableTasks.slice(0, tasksLimit);

  const rawFeedRows = feedRes.results || [];
  const eventsHasMore = rawFeedRows.length > eventsLimit;
  const events: MonitorEventView[] = rawFeedRows.slice(0, eventsLimit).map((e) => {
    const ph = formatPhTime(e.ts) || e.ts;
    return {
      id: String(e.id),
      source: e.source,
      kind: e.kind,
      container: e.container || e.source,
      actor: e.actor || "",
      title: e.title,
      summary: e.summary || e.title,
      link: e.link && /^https?:\/\//i.test(e.link) ? e.link : null,
      category: categorizeItem(`${e.title} ${e.summary}`, e.source, e.container),
      atLabel: formatRelativeAge(e.ts, nowMs) || ph,
      atPh: ph,
      isPrivate: e.owner_user_id !== WORKSPACE_USER_ID,
    };
  });

  const cmsPayload = (cmsSnap?.payload || {}) as {
    activeCampaigns?: Array<{ slug?: string; status?: string; landingPage?: string | null; startAt?: string | null; endAt?: string | null; endsAtLabel?: string | null }>;
    draftCampaignsInWindow?: Array<{ slug?: string; status?: string; landingPage?: string | null }>;
    landingPagesCount?: number;
    publishedLandingPages?: number;
    draftLandingPages?: number;
  };
  const campaigns: MonitorCampaignView[] = [
    ...(cmsPayload.activeCampaigns || []).map((c) => ({
      slug: String(c.slug || ""),
      status: String(c.status || "published"),
      landingPage: c.landingPage || null,
      startAtIso: c.startAt || null,
      endAtIso: c.endAt || null,
      endsAt: c.endsAtLabel || (c.endAt ? formatPhTime(c.endAt) : null),
      kind: "active" as const,
    })),
    ...(cmsPayload.draftCampaignsInWindow || []).map((c) => ({
      slug: String(c.slug || ""),
      status: String(c.status || "draft"),
      landingPage: c.landingPage || null,
      startAtIso: null,
      endAtIso: null,
      endsAt: null,
      kind: "draft_in_window" as const,
    })),
  ].filter((c) => Boolean(c.slug));

  const chkPayload = (chkDiff?.payload || {}) as {
    splitDeltas?: Array<{ name: string; status: string; leader: string; leaderChanged?: boolean; day: string; visitors: number; orders: number; ordersDelta?: number }>;
    changedPagesCount?: number;
    changedOffersCount?: number;
  };
  const splits: MonitorSplitView[] = (chkPayload.splitDeltas || []).map((s) => ({
    name: s.name,
    status: s.status,
    leader: s.leader,
    leaderChanged: Boolean(s.leaderChanged),
    day: s.day,
    visitors: Number(s.visitors || 0),
    orders: Number(s.orders || 0),
    ordersDelta: Number(s.ordersDelta || 0),
  }));

  const klavPayload = (klavSnap?.payload || {}) as { emailCampaignsCount?: number; liveFlowsCount?: number };
  const wpPayload = (wpDiff?.payload || {}) as { addedTotal?: number; modifiedTotal?: number };

  const alerts: MonitorAlertView[] = [];
  for (const s of sources) {
    const def = SOURCE_DEFS.find((d) => d.source === s.source);
    if (s.perTeammate && scope === "shared") continue;
    if (s.status === "missing" && s.perTeammate) {
      alerts.push({
        level: "info",
        source: s.name,
        title: `${s.name} personal sync not connected`,
        detail: "Optional. Connect on /connections if you want your own inbox or DMs included here.",
      });
    } else if (s.status === "error" || s.status === "blocked") {
      alerts.push({
        level: "error",
        source: s.name,
        title: `${s.name} sync needs attention`,
        detail: s.lastError || `Status is ${s.status}. Check Connections to reconnect.`,
      });
    } else if (s.status === "partial") {
      alerts.push({
        level: "warning",
        source: s.name,
        title: `${s.name} sync was partial`,
        detail: s.lastError || "Some items did not finish syncing on the last pass.",
      });
    } else if (def && s.ageMinutes !== null && s.ageMinutes > def.staleWarnMin) {
      alerts.push({
        level: "warning",
        source: s.name,
        title: `${s.name} has not synced recently`,
        detail: `Last sync was ${s.lastSyncLabel || `${s.ageMinutes} min ago`}.`,
      });
    }
  }
  for (const c of campaigns) {
    if (c.kind === "draft_in_window") {
      alerts.push({
        level: "warning",
        source: "Zenith CMS",
        title: `Draft campaign in active window: ${c.slug}`,
        detail: "This campaign start time has passed but it is still in draft status.",
      });
    }
  }

  const categoryCounts: Record<MonitorCategory, number> = {
    campaigns: 0,
    landing_pages: 0,
    checkout: 0,
    email_klaviyo: 0,
    team_ops: 0,
    engineering: 0,
  };
  for (const a of openAsks) categoryCounts[a.category]++;
  for (const t of actionableTasks) categoryCounts[t.category]++;
  for (const e of feedCatRes.results || []) {
    categoryCounts[categorizeItem(`${e.title} ${e.summary}`, e.source, e.container)]++;
  }

  const healthySources = sources.filter((s) => !(s.perTeammate && scope === "shared") && s.status === "complete").length;
  const totalSourcesCount = scope === "shared" ? sources.filter((s) => !s.perTeammate).length : sources.length;

  // Build unified calendar items (Monday due dates, campaign windows, ask due dates)
  const calendarItems: MonitorCalendarItem[] = [];
  const todayDateKey = formatPhDateStamp(nowMs);
  const isoToDateKey = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const trimmed = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) return null;
    return formatPhDateStamp(parsed);
  };
  let missingDueDateTasks = 0;
  for (const t of actionableTasks) {
    const dk = isoToDateKey(t.dueDate);
    if (!dk) {
      missingDueDateTasks++;
      continue;
    }
    calendarItems.push({
      id: `task:${t.id}`,
      dateKey: dk,
      kind: "task",
      title: t.name,
      subtitle: `${t.boardName} · ${t.groupTitle}`,
      status: t.status,
      owner: t.owner,
      url: t.url,
      category: t.category,
      overdue: dk < todayDateKey,
    });
  }
  const matchedCampaigns = q
    ? campaigns.filter((c) => `${c.slug} ${c.landingPage || ""} ${c.status}`.toLowerCase().includes(q))
    : campaigns;
  for (const c of matchedCampaigns) {
    const endDk = isoToDateKey(c.endAtIso);
    if (endDk) {
      calendarItems.push({
        id: `camp-end:${c.slug}`,
        dateKey: endDk,
        kind: "campaign_end",
        title: `Campaign ends: ${c.slug}`,
        subtitle: c.landingPage ? `Landing page: ${c.landingPage}` : "Zenith CMS",
        status: c.kind === "active" ? "Running" : "Draft",
        owner: "Zenith CMS",
        category: "campaigns",
        overdue: false,
      });
    }
    const startDk = isoToDateKey(c.startAtIso);
    if (startDk && startDk !== endDk) {
      calendarItems.push({
        id: `camp-start:${c.slug}`,
        dateKey: startDk,
        kind: "campaign_start",
        title: `Campaign starts: ${c.slug}`,
        subtitle: c.landingPage ? `Landing page: ${c.landingPage}` : "Zenith CMS",
        status: c.kind === "active" ? "Running" : "Draft",
        owner: "Zenith CMS",
        category: "campaigns",
        overdue: false,
      });
    }
  }
  for (const a of openAsks) {
    const dk = isoToDateKey(a.dueDate);
    if (!dk) continue;
    calendarItems.push({
      id: `ask:${a.id}`,
      dateKey: dk,
      kind: "ask",
      title: a.text.slice(0, 100),
      subtitle: `${a.source} · ${a.container}`,
      status: "Open ask",
      owner: a.owner,
      category: a.category,
      overdue: dk < todayDateKey,
    });
  }
  calendarItems.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.title.localeCompare(b.title));

  // Build 7-day activity histogram (Manila dates)
  const dayCounts = new Map<string, number>();
  const dayOrder: MonitorDayActivity[] = [];
  for (let offset = 6; offset >= 0; offset--) {
    const dMs = nowMs - offset * 86400_000;
    const dk = formatPhDateStamp(dMs);
    const label = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" }).format(new Date(dMs));
    dayCounts.set(dk, 0);
    dayOrder.push({ dateKey: dk, label, count: 0 });
  }
  for (const row of dailyFeedRes.results || []) {
    if (row.manila_day && dayCounts.has(row.manila_day)) {
      dayCounts.set(row.manila_day, Number(row.c || 0));
    }
  }
  const activityByDay = dayOrder.map((d) => ({ ...d, count: dayCounts.get(d.dateKey) || 0 }));

  // Build exact owner workload & ready/in-progress totals across ALL active Monday tasks
  const ownerMap = new Map<string, MonitorOwnerLoad>();
  let unassignedTasks = 0;
  let readyTasks = 0;
  let inProgressTasks = 0;
  let openActiveTasks = 0;
  for (const t of actionableTasks) {
    const isReady = t.statusBucket === "ready";
    if (isReady) readyTasks++;
    else inProgressTasks++;
    openActiveTasks++;
    const owners = splitOwners(t.owner);
    if (owners.length === 0) {
      unassignedTasks++;
      const cur = ownerMap.get("Unassigned") || { owner: "Unassigned", tasks: 0, ready: 0, inProgress: 0 };
      cur.tasks++;
      if (isReady) cur.ready++;
      else cur.inProgress++;
      ownerMap.set("Unassigned", cur);
    } else {
      for (const person of owners) {
        const cur = ownerMap.get(person) || { owner: person, tasks: 0, ready: 0, inProgress: 0 };
        cur.tasks++;
        if (isReady) cur.ready++;
        else cur.inProgress++;
        ownerMap.set(person, cur);
      }
    }
  }
  const sortedOwners = [...ownerMap.values()].sort((a, b) => b.tasks - a.tasks);
  const topSix = sortedOwners.slice(0, 6);
  const restOwners = sortedOwners.slice(6);
  if (restOwners.length > 0) {
    topSix.push({
      owner: `Other teammates (${restOwners.length})`,
      tasks: restOwners.reduce((s, o) => s + o.tasks, 0),
      ready: restOwners.reduce((s, o) => s + o.ready, 0),
      inProgress: restOwners.reduce((s, o) => s + o.inProgress, 0),
    });
  }
  const ownerWorkload = topSix;
  const overdueItems = calendarItems.filter((c) => c.overdue).length;
  const activeCampCount = campaigns.filter((c) => c.kind === "active").length;
  const draftInWindow = campaigns.filter((c) => c.kind === "draft_in_window");
  const summaryParts: string[] = [];
  if (activeCampCount > 0) summaryParts.push(`${activeCampCount} campaign${activeCampCount === 1 ? " is" : "s are"} live`);
  if (draftInWindow.length > 0) summaryParts.push(`${draftInWindow.map((c) => c.slug).join(", ")} is still a draft inside its scheduled window`);
  if (overdueItems > 0) summaryParts.push(`${overdueItems} Monday task${overdueItems === 1 ? " is" : "s are"} past Due Date across all boards`);
  if (openAsks.length > 0) summaryParts.push(`${openAsks.length} high-priority ask${openAsks.length === 1 ? " needs" : "s need"} a reply`);
  const todaySummary = summaryParts.length > 0 ? `${summaryParts.join(". ")}.` : "All monitored team work looks clear right now.";

  return {
    generatedAt: new Date(nowMs).toISOString(),
    generatedAtPh: formatPhTime(nowMs) || "",
    manilaDate: formatPhDateStamp(nowMs),
    windowHours,
    todayPh,
    scope,
    query: q,
    todaySummary,
    counts: {
      healthySources,
      totalSources: totalSourcesCount,
      openAsks: openAsks.length,
      answeredAsks: answeredAsks.length,
      activeTasks: openActiveTasks,
      completedTasks: completedTasksCount,
      excludedTasks: excludedTasksCount,
      unknownStatusTasks: unknownStatusTasksCount,
      readyTasks,
      inProgressTasks,
      tasksMatched: actionableTasks.length,
      overdueItems,
      missingDueDateTasks,
      unassignedTasks,
      eventsInWindow: Number(feedTotalRes?.c ?? events.length),
      eventsShown: events.length,
      activeCampaigns: activeCampCount,
      alerts: alerts.filter((a) => a.level !== "info").length,
      privateHiddenCount: 0,
    },
    categoryCounts,
    alerts,
    sources,
    openAsks,
    answeredAsks,
    tasks,
    tasksHasMore,
    events,
    eventsHasMore,
    campaigns,
    splits,
    calendarItems,
    activityByDay,
    ownerWorkload,
    savedViews,
    siteHealth: opts.siteHealth ?? null,
    stats: {
      cmsPages: Number(cmsPayload.landingPagesCount || 0),
      cmsPublished: Number(cmsPayload.publishedLandingPages || 0),
      cmsDrafts: Number(cmsPayload.draftLandingPages || 0),
      klaviyoCampaigns: Number(klavPayload.emailCampaignsCount || 0),
      klaviyoLiveFlows: Number(klavPayload.liveFlowsCount || 0),
      wpChanged: Number(wpPayload.addedTotal || 0) + Number(wpPayload.modifiedTotal || 0),
      checkoutChangedPages: Number(chkPayload.changedPagesCount || 0),
      checkoutChangedOffers: Number(chkPayload.changedOffersCount || 0),
      mondayTotalItems: allTasks.length,
    },
  };
}
