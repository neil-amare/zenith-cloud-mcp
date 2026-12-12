import {
  classifyAskSeverity,
  getSourceSnapshot,
  isActiveManilaHours,
  listAllSyncStates,
  safeJsonParse,
  type AskSeverity,
} from "../shared/intelligence.js";
import { formatPhDateStamp, formatPhTime, formatRelativeAge, manilaDayStartIso } from "../shared/timePh.js";
import { sharedPumbleChannelSql, skippedSharedSyncs } from "../shared/syncScope.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import type { PortalNotificationView } from "../shared/portalInbox.js";
import {
  buildSafeSharedRecap,
  buildTopicGroups,
  DEFAULT_MONITOR_PREFS,
  formatTodaySummary,
  isWithinQuietHoursPh,
  parseNaturalMonitorQuery,
  type MonitorTopicGroup,
  type MonitorUserPrefs,
} from "../shared/monitorWorkflows.js";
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
  status: "open" | "answered" | "likely_cleared";
  severity: AskSeverity;
  category: MonitorCategory;
  dueDate: string | null;
  evidenceUrl: string | null;
  clearedReason: string | null;
  updatedLabel: string;
  updatedPh: string;
  isPrivate: boolean;
  relation?: "private" | "requested_by_me" | "mentioned" | "team";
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
  status: "complete" | "partial" | "blocked" | "error" | "missing" | "stale";
  perTeammate: boolean;
  lastSyncLabel: string | null;
  lastSyncMs?: number | null;
  currentUntilMs?: number | null;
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
  unknown: number;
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
  parsedQueryTokens: string[];
  category: MonitorCategory | "all";
  taskFilter: string;
  tasksLimit: number;
  eventsLimit: number;
  tasksOffset: number;
  eventsOffset: number;
  todaySummary: string;
  counts: {
    healthySources: number;
    totalSources: number;
    openAsks: number;
    answeredAsks: number;
    activeTasks: number;
    completedTasks: number;
    referenceItems: number;
    overdueTasks: number;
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
  topicGroups: MonitorTopicGroup[];
  prefs: MonitorUserPrefs;
  identityStatus: {
    mondayLinked: boolean;
    pumbleLinked: boolean;
    googleLinked: boolean;
    unconfirmedTasksCount: number;
    note: string | null;
  };
  quietHoursActive: boolean;
  notifications: PortalNotificationView[];
  safeRecap: { audience: string; includedPrivateCount: number; text: string };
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

const SOURCE_DEFS: ReadonlyArray<{ source: string; name: string; perTeammate?: boolean }> = [
  { source: "pumble", name: "Pumble" },
  { source: "amare", name: "Amare Work", perTeammate: true },
  { source: "monday", name: "Monday.com" },
  { source: "cms", name: "Zenith CMS" },
  { source: "wordpress", name: "WordPress" },
  { source: "checkout", name: "Amare Checkout" },
  { source: "klaviyo", name: "Klaviyo" },
  { source: "gmail", name: "Gmail", perTeammate: true },
  { source: "drive", name: "Google Drive", perTeammate: true },
];

function validSnapshot(source: string, payload: Record<string, unknown> | null | undefined) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || payload.complete === false) return false;
  switch (source) {
    case "cms":
      return Array.isArray(payload.activeCampaigns) &&
        (payload.draftCampaignsInWindow == null || Array.isArray(payload.draftCampaignsInWindow));
    case "checkout": return Array.isArray(payload.splitDeltas);
    case "wordpress": return Number.isFinite(payload.addedTotal);
    case "klaviyo": return Number.isFinite(payload.emailCampaignsCount);
    default: return false;
  }
}

interface BoardColumnSchema {
  referenceOnly: boolean;
  doneLabels: Set<string>;
  statusIds: string[];
  peopleIds: string[];
  dateIds: string[];
}

function parseBoardColumnSchema(columnsJson: string | null | undefined): BoardColumnSchema {
  const cols = safeJsonParse<Array<{ id?: string; title?: string; type?: string; doneLabels?: string[] }>>(columnsJson, []).value;
  const doneLabels = new Set<string>();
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
      for (const label of c.doneLabels ?? []) doneLabels.add(label.trim().toLowerCase());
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
  const peopleIds = [...primaryPeopleIds, ...secondaryPeopleIds];
  const referenceOnly = !statusIds.length && !peopleIds.length && !dateIds.length && cols.some(c => c.type === "link");
  return { statusIds, doneLabels, peopleIds, dateIds, referenceOnly };
}

function extractMondayFields(
  columnsJson: string,
  schema: BoardColumnSchema | undefined,
): { status: string; owner: string; dueDate: string | null; assigneeIds: string[]; teamIds: string[] } {
  const parsed = safeJsonParse<Record<string, unknown>>(columnsJson, {}).value;
  const readStr = (id: string) => {
    const v = parsed[id];
    return typeof v === "string" && !/^\s*[{\[]/.test(v) ? v.trim() : "";
  };
  let status = "";
  let owner = "";
  let dueDate: string | null = null;
  if (schema) {
    for (const id of schema.statusIds) {
      const v = readStr(id);
      if (v) { status = v; break; }
    }
    owner = [...new Set(schema.peopleIds.flatMap(id => splitOwners(readStr(id))))].join(", ");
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

const EXCLUDED_STATUS_RE = /^\s*(scrap|scrapped|excluded|parked|archived|cancel|canceled|cancelled|postponed|paused|superseded|retired|n\/a|duplicate|deleted|not needed|on hold)\b/i;
const NOT_DONE_RE = /\b(not|un|pending|waiting)\s+(?:yet\s+)?(approved|ready|published|live|done|complete|completed)\b/i;
const COMPLETED_STATUS_RE = /^\s*(done|published|published website|live|complete|completed|closed|shipped|resolved)\b/i;
const READY_STATUS_RE = /\b(ready|approved|for review|for approval|qa ready|ready to publish|ready for launch)\b/i;
const ACTIVE_STATUS_RE = /\b(to-?do|in progress|working|stuck|blocked|review|pending|waiting|draft|open|assigned|editing|design|revision|backlog|doing|started|scheduled|testing|ideation|copy writing|docs|page build|final checking|qa|wip|follow.?up)\b/i;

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
    if (full && !identity.ambiguousFullNames.has(full) && lower.includes(`@${full}`)) return true;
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
    category?: string;
    taskFilter?: string;
    query?: string;
    tasksLimit?: number;
    tasksOffset?: number;
    eventsLimit?: number;
    eventsOffset?: number;
    nowMs?: number;
    siteHealth?: SiteHealthSummary | null;
  } = {},
): Promise<MonitorSnapshot> {
  const nowMs = opts.nowMs ?? Date.now();
  const scope: "shared" | "personal" = opts.scope === "personal" ? "personal" : "shared";
  const todayPh = Boolean(opts.todayPh);
  const windowHours = Math.min(Math.max(opts.hours ?? 24, 1), 168);
  const todayDateKey = formatPhDateStamp(nowMs);
  const isoToDateKey = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const trimmed = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const parsed = Date.parse(trimmed);
    if (!Number.isFinite(parsed)) return null;
    return formatPhDateStamp(parsed);
  };
  const sinceMs = todayPh ? Date.parse(manilaDayStartIso(nowMs)) : nowMs - windowHours * 3600_000;
  const sinceIso = new Date(nowMs - 7 * 86400_000).toISOString();
  const category = MONITOR_CATEGORIES.find(c => c.id === opts.category)?.id;
  const inCategory = (id: MonitorCategory) => !category || category === id;
  const parsedQ = parseNaturalMonitorQuery(opts.query || "");
  const q = parsedQ.text;
  const tasksLimit = Math.min(Math.max(opts.tasksLimit ?? 60, 1), 500);
  const tasksOffset = Math.max(0, Math.floor(opts.tasksOffset ?? 0));
  const eventsLimit = Math.min(Math.max(opts.eventsLimit ?? 80, 1), 500);
  const eventsOffset = Math.max(0, Math.floor(opts.eventsOffset ?? 0));
  const scopeOwnerA = scope === "shared" ? WORKSPACE_USER_ID : actorUserId;
  const scopeOwnerB = WORKSPACE_USER_ID;
  const ownerWhere = `((owner_user_id=?1 AND ?1<>?2) OR
    (owner_user_id=?2 AND source IN ('pumble','monday','wordpress','cms','checkout','klaviyo')))`;
  const sharedMessages = `SELECT m.id, m.text FROM pumble_messages m
    JOIN pumble_channels c ON c.id=m.channel_id WHERE m.deleted=0 AND ${sharedPumbleChannelSql}`;
  const visibleMondayItems = `SELECT i.id FROM monday_items i JOIN monday_boards b ON b.id=i.board_id
    WHERE b.kind IN ('public','share') AND b.state='active' AND i.deleted=0 AND i.archived=0`;
  const requiresTaskFields = parsedQ.onlyNoDate || parsedQ.onlyOverdue || parsedQ.onlyUnassigned || Boolean(parsedQ.status);
  const feedWhere = `${ownerWhere} AND ts >= ?3
    AND (source<>'pumble' OR owner_user_id<>?2 OR EXISTS (${sharedMessages} AND m.id=change_feed.ref_id))
    AND (source<>'monday' OR kind NOT IN ('card_updated','comment') OR EXISTS (
      ${visibleMondayItems} AND i.id=change_feed.ref_id
        AND (change_feed.kind<>'comment' OR EXISTS (
          SELECT 1 FROM monday_updates u WHERE u.id=substr(change_feed.dedupe_key,15) AND u.item_id=i.id
        ))
    ))
    AND (?4='' OR source=?4)
    AND (?5='' OR instr(lower(actor),?5)>0)
    AND (?6='' OR instr(lower(title),?6)>0 OR instr(lower(summary),?6)>0 OR instr(lower(container),?6)>0
      OR instr(lower(actor),?6)>0 OR instr(lower(source),?6)>0)
    AND ?7=0`;
  const feedArgs = (since: string) => [
    scopeOwnerA, scopeOwnerB, since, parsedQ.source ?? "", parsedQ.owner ?? "", q, Number(requiresTaskFields),
  ];
  type FeedRow = {
    id: number; owner_user_id: string; ts: string; source: string; kind: string;
    container: string; actor: string; title: string; summary: string; link: string | null;
  };
  type DailyCount = { day: string; total: number };
  const loadFeed = async () => {
    const details = `SELECT id, owner_user_id, ts, source, kind, container, actor, title, summary, link
      FROM change_feed WHERE ${feedWhere}`;
    const order = "ORDER BY ts DESC, id DESC";
    if (category || (windowHours === 168 && !todayPh)) {
      const rows = await db.prepare(`${details} ${order}`).bind(...feedArgs(sinceIso)).all<FeedRow>();
      return { rows: rows.results, earlier: [] };
    }
    // Keep noncanonical timestamps on the JS path so older offset formats use Date.parse.
    const older = "ts < ?8 AND ts LIKE '____-__-__T__:__:__.___Z'";
    const args = [...feedArgs(sinceIso), new Date(sinceMs).toISOString()];
    const [rows, earlier] = await db.batch<FeedRow | DailyCount>([
      db.prepare(`${details} AND NOT (${older}) ${order}`).bind(...args),
      db.prepare(`SELECT date(ts, '+8 hours') AS day, count(*) AS total
        FROM change_feed WHERE ${feedWhere} AND ${older} GROUP BY day`).bind(...args),
    ]);
    return { rows: rows.results as FeedRow[], earlier: earlier.results as DailyCount[] };
  };

  const [
    syncStates,
    missed,
    askRows,
    boardsRes,
    mondayRes,
    cmsSnap,
    klavSnap,
    chkDiff,
    wpDiff,
    savedViewsRes,
    matchingFeed,
    actorUserRow,
    allUsersNameRes,
    identityLinksRes,
    pumblePersonRes,
    prefsRow,
    notificationsRes,
  ] = await Promise.all([
    listAllSyncStates(db),
    skippedSharedSyncs(db),
    db
      .prepare(
        `SELECT a.id, owner_user_id, source, source_ref, COALESCE(msg.text, comment.body, ask_text) AS ask_text,
                owner, due_date, status, evidence_url, cleared_reason, a.updated_at, a.created_at
         FROM open_asks a
         LEFT JOIN (${sharedMessages}) msg ON source='pumble' AND msg.id=substr(a.id,8)
         LEFT JOIN monday_updates comment ON a.source='monday' AND comment.id=substr(a.id,8)
         WHERE ${ownerWhere} AND source <> 'manual'
           AND (a.source<>'monday' OR EXISTS (${visibleMondayItems} AND i.id=comment.item_id))
           AND status IN ('open','answered','likely_cleared','cleared')
           AND (source<>'pumble' OR owner_user_id<>?2 OR msg.id IS NOT NULL)
         ORDER BY updated_at DESC, a.id DESC`,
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
        created_at: string;
        updated_at: string;
      }>(),
    db
      .prepare("SELECT id, name, workspace_id, columns_json FROM monday_boards WHERE kind IN ('public','share') AND state = 'active'")
      .all<{ id: string; name: string; workspace_id: string | null; columns_json: string | null }>(),
    db
      .prepare(
        `SELECT i.id, i.board_id, i.parent_id, i.name, i.group_title, i.creator, i.updated_at, i.columns_json, COALESCE(b.name, i.board_id) as board_name, COALESCE(b.workspace_id, '') as workspace_id
         FROM monday_items i
         JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND b.kind IN ('public','share') AND b.state = 'active'
         ORDER BY i.updated_at DESC, i.id DESC`,
      )
      .all<{
        id: string;
        board_id: string;
        parent_id: string | null;
        name: string;
        group_title: string | null;
        creator: string | null;
        updated_at: string | null;
        columns_json: string;
        board_name: string;
        workspace_id: string;
      }>(),
    getSourceSnapshot<Record<string, unknown>>(db, "cms_summary"),
    getSourceSnapshot<Record<string, unknown>>(db, "klaviyo_summary"),
    getSourceSnapshot<Record<string, unknown>>(db, "checkout_diff"),
    getSourceSnapshot<Record<string, unknown>>(db, "wordpress_diff"),
    scope === "personal"
      ? db
          .prepare("SELECT id, label, query_json, created_at FROM monitor_saved_views WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 12")
          .bind(actorUserId)
          .all<{ id: string; label: string; query_json: string; created_at: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; label: string; query_json: string; created_at: string }> }))
      : Promise.resolve({ results: [] as Array<{ id: string; label: string; query_json: string; created_at: string }> }),
    loadFeed(),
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
    scope === "personal" && actorUserId !== WORKSPACE_USER_ID
      ? db
          .prepare("SELECT role_view, lang, digest_opt_in, digest_channel, quiet_start_ph, quiet_end_ph FROM monitor_user_prefs WHERE user_id = ?1")
          .bind(actorUserId)
          .first<{ role_view: string; lang: string; digest_opt_in: number; digest_channel: string; quiet_start_ph: string; quiet_end_ph: string }>()
          .catch(() => null)
      : Promise.resolve(null),
    scope === "personal" && actorUserId !== WORKSPACE_USER_ID
      ? db
          .prepare("SELECT id, kind, title, body, link, read_at, created_at FROM portal_notifications WHERE user_id = ?1 ORDER BY created_at DESC LIMIT 20")
          .bind(actorUserId)
          .all<{ id: string; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string }>()
          .catch(() => ({ results: [] as Array<{ id: string; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string }> }))
      : Promise.resolve({ results: [] as Array<{ id: string; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string }> }),
  ]);

  const prefs: MonitorUserPrefs = scope === "personal" && prefsRow
    ? {
        roleView: (["all", "marketing", "design", "engineering", "leadership"].includes(prefsRow.role_view) ? prefsRow.role_view : "all") as MonitorUserPrefs["roleView"],
        lang: prefsRow.lang === "tl" ? "tl" : "en",
        digestOptIn: Boolean(prefsRow.digest_opt_in),
        digestChannel: (["none", "portal_preview", "email"].includes(prefsRow.digest_channel) ? prefsRow.digest_channel : "none") as MonitorUserPrefs["digestChannel"],
        quietStartPh: prefsRow.quiet_start_ph || "21:00",
        quietEndPh: prefsRow.quiet_end_ph || "08:00",
      }
    : { ...DEFAULT_MONITOR_PREFS };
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
  const skipped: ReadonlySet<string> = missed;
  const snapshots = new Map([
    ["checkout", chkDiff], ["wordpress", wpDiff], ["cms", cmsSnap], ["klaviyo", klavSnap],
  ]);
  const activeHours = isActiveManilaHours(new Date(nowMs));
  const intervals = new Map([
    ["checkout", 240], ["pumble", activeHours ? 5 : 15], ["amare", activeHours ? 5 : 15],
  ]);
  const visibleSources = SOURCE_DEFS.filter(def => scope === "personal" || !def.perTeammate);
  const sources = visibleSources.map<MonitorSourceHealth>((def) => {
    const row = def.perTeammate
      ? (actorUserId === WORKSPACE_USER_ID ? stateByKey.get(def.source) : stateByKey.get(`${def.source}:${actorUserId}`))
      : stateByKey.get(def.source);
    const snapshot = snapshots.get(def.source);
    const lastRun = Date.parse(row?.lastSyncAt ?? "");
    const captured = snapshot ? Date.parse(snapshot.updatedAt) : lastRun;
    const syncTime = Math.min(lastRun, captured);
    const validTime = Number.isFinite(syncTime) && Math.max(lastRun, captured) <= nowMs + 60_000;
    const ageMinutes = validTime ? Math.max(0, Math.floor((nowMs - syncTime) / 60_000)) : null;
    const lastSyncPh = validTime ? formatPhTime(syncTime) : null;
    const newestPh = row?.newestAt ? formatPhTime(row.newestAt) : null;
    let status: MonitorSourceHealth["status"] = "missing";
    let lastError = row?.lastError || null;
    const interval = intervals.get(def.source) ?? (activeHours ? 30 : 60);
    const currentUntilMs = validTime ? syncTime + (interval + 2) * 60_000 : null;
    const overdue = currentUntilMs === null || nowMs > currentUntilMs;
    if (row) {
      if (row.status === "blocked" || row.status === "error") status = row.status;
      else if (row.status !== "complete" || row.corruptMeta ||
        (row.expectedCount !== null && row.fetchedCount !== row.expectedCount)) status = "partial";
      else if (skipped.has(def.source)) {
        status = "stale";
        lastError = "The scheduled sync was skipped. Automatic retry is pending.";
      } else if (snapshots.has(def.source) && !validSnapshot(def.source, snapshot?.payload)) {
        status = "partial";
        lastError = "The saved data is missing or incomplete.";
      } else if (overdue) status = "stale";
      else status = "complete";
    }
    return {
      source: def.source,
      name: def.name,
      status,
      perTeammate: Boolean(def.perTeammate),
      lastSyncLabel: lastSyncPh ? formatRelativeAge(syncTime, nowMs) || lastSyncPh : null,
      lastSyncMs: validTime ? syncTime : null,
      currentUntilMs,
      lastSyncPh,
      newestLabel: row?.newestAt ? formatRelativeAge(row.newestAt, nowMs) || newestPh : null,
      newestPh,
      fetched: row?.fetchedCount ?? null,
      expected: row?.expectedCount ?? null,
      ageMinutes,
      lastError,
    };
  });

  const mapAsk = (r: (typeof askRows.results)[number]): MonitorAskView | null => {
    const severity = classifyAskSeverity(r.ask_text, r.owner || "", r.source_ref || "");
    if (!severity) return null;
    const answered = (r.status === "answered" || r.status === "likely_cleared") && r.cleared_reason?.startsWith("Reply from ");
    const updated = answered ? r.updated_at : r.created_at;
    const ph = formatPhTime(updated) || updated;
    const rawUrl = r.evidence_url || "";
    const safeUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : null;
    const isPrivate = r.owner_user_id !== WORKSPACE_USER_ID;
    let relation: MonitorAskView["relation"] = "team";
    if (isPrivate) relation = "private";
    else if (scope === "personal" && matchesVerifiedMention(identity, r.ask_text)) relation = "mentioned";
    else if (scope === "personal" && matchesVerifiedNameOrEmail(identity, r.owner)) relation = "requested_by_me";
    return {
      id: r.id,
      source: r.source,
      container: r.source_ref || r.source,
      owner: r.owner || "Team",
      text: r.ask_text,
      status: answered ? (r.status === "likely_cleared" ? "likely_cleared" : "answered") : "open",
      severity,
      category: categorizeItem(r.ask_text, r.source, r.source_ref || ""),
      dueDate: r.due_date || null,
      evidenceUrl: safeUrl,
      clearedReason: answered ? r.cleared_reason : null,
      updatedLabel: formatRelativeAge(updated, nowMs) || ph,
      updatedPh: ph,
      isPrivate,
      relation,
    };
  };

  const sevRank: Record<AskSeverity, number> = { critical: 0, high: 1, normal: 2 };
  const askMatchesScopeAndQuery = (a: MonitorAskView): boolean => {
    if (scope === "personal" && a.relation === "team") return false;
    if (parsedQ.source && !a.source.toLowerCase().includes(parsedQ.source)) return false;
    if (parsedQ.owner && !a.owner.toLowerCase().includes(parsedQ.owner)) return false;
    if (parsedQ.status && !a.status.toLowerCase().includes(parsedQ.status)) return false;
    if (parsedQ.onlyUnassigned) return false;
    const due = isoToDateKey(a.dueDate);
    if (parsedQ.onlyNoDate && due) return false;
    if (parsedQ.onlyOverdue && (!due || due >= todayDateKey)) return false;
    if (q) {
      const hay = `${a.text} ${a.owner} ${a.container} ${a.source}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };
  const asks = askRows.results.map(mapAsk)
    .filter((a): a is MonitorAskView => a !== null && askMatchesScopeAndQuery(a));
  const matchingAsks = asks.filter(a => a.status === "open")
    .sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  const openAsks = matchingAsks.filter(a => inCategory(a.category));
  const answeredAsks = asks.filter(a => a.status !== "open" && inCategory(a.category));

  const itemsById = new Map(mondayRes.results.map(item => [item.id, item]));
  const inactiveIds = new Set<string>();
  const workRows = mondayRes.results.filter(item => {
    const visited = new Set<string>();
    let row: typeof item | undefined = item;
    while (row && !visited.has(row.id)) {
      visited.add(row.id);
      const group = row.group_title?.trim() || "";
      if (boardSchemas.get(row.board_id)?.referenceOnly || /^(Reference Library|Trackers and Sheets)$/i.test(group)) return false;
      if (/^(Archived|Parked|On Hold|Parked\s*\/\s*On Hold)$/i.test(group)) inactiveIds.add(item.id);
      if (!row.parent_id) {
        if (/^Subitems of /i.test(row.board_name) && /^Subitems$/i.test(group)) inactiveIds.add(item.id);
        break;
      }
      row = itemsById.get(row.parent_id);
    }
    return true;
  });
  const referenceItems = scope === "shared" ? mondayRes.results.length - workRows.length : 0;
  const rawParsedTasks = workRows.map((t) => {
    const schema = boardSchemas.get(t.board_id);
    const { status, owner, dueDate, assigneeIds } = extractMondayFields(t.columns_json || "{}", schema);
    const ts = t.updated_at;
    const ph = formatPhTime(ts) || "Unknown";
    let statusBucket = schema?.doneLabels.has(status.toLowerCase()) && !EXCLUDED_STATUS_RE.test(status)
      ? "completed"
      : classifyMondayStatus(status);
    if (statusBucket !== "completed" && inactiveIds.has(t.id)) statusBucket = "excluded";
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
        dueDate: isoToDateKey(dueDate),
        url: `https://tryzenith.monday.com/boards/${encodeURIComponent(t.board_id)}/pulses/${encodeURIComponent(t.id)}`,
        category: categorizeItem(`${t.name} ${t.group_title || ""}`, "monday", t.board_name),
        updatedLabel: ts ? formatRelativeAge(ts, nowMs) || ph : "Unknown",
        updatedPh: ph,
      } as MonitorTaskView,
    };
  });
  let unconfirmedTasksCount = 0;
  const scopedParsedTasks = scope === "personal"
    ? rawParsedTasks.filter(({ assigneeIds, workspaceId, view }) => {
        const wsIds = workspaceId ? identity.mondayByWorkspace.get(workspaceId) : undefined;
        const defaultIds = identity.mondayByWorkspace.get("");
        // When board workspace is known, never match a link scoped to a different workspace
        const actorMonIds = workspaceId
          ? new Set<string>([...(wsIds || []), ...(defaultIds || [])])
          : identity.mondayExternalIds;
        if (assigneeIds.length > 0) {
          // When stable Monday assignee IDs exist, NEVER fall back to display name
          if (actorMonIds.size > 0) {
            return assigneeIds.some((id) => actorMonIds.has(id));
          }
          // Source has a stable ID but this user has no confirmed Monday ID in this workspace
          if (matchesVerifiedNameOrEmail(identity, view.owner) && !assigneeIds.every((id) => identity.otherConfirmedMondayIds.has(id))) {
            unconfirmedTasksCount++;
          }
          return false;
        }
        // Legacy rows without stable IDs: allow exact email always, or unique unambiguous full name
        return matchesVerifiedNameOrEmail(identity, view.owner);
      })
    : rawParsedTasks;
  const allTasks: MonitorTaskView[] = scopedParsedTasks.map((x) => x.view);
  const isOverdue = (t: MonitorTaskView) => Boolean(t.dueDate && t.dueDate < todayDateKey);
  const hasTaskFilter = Boolean(q || parsedQ.source || parsedQ.owner || parsedQ.status || parsedQ.onlyOverdue || parsedQ.onlyUnassigned || parsedQ.onlyNoDate);
  const queryFilteredAllTasks = hasTaskFilter
    ? allTasks.filter((t) => {
        if (parsedQ.source && parsedQ.source !== "monday") return false;
        if (parsedQ.owner && !t.owner.toLowerCase().includes(parsedQ.owner)) return false;
        if (parsedQ.status && !t.status.toLowerCase().includes(parsedQ.status)) return false;
        if (parsedQ.onlyUnassigned && t.owner && !/^unassigned$/i.test(t.owner)) return false;
        if (parsedQ.onlyNoDate && t.dueDate) return false;
        if (parsedQ.onlyOverdue && !isOverdue(t)) return false;
        if (q) {
          return (
            t.name.toLowerCase().includes(q) ||
            t.boardName.toLowerCase().includes(q) ||
            t.groupTitle.toLowerCase().includes(q) ||
            t.owner.toLowerCase().includes(q) ||
            t.status.toLowerCase().includes(q)
          );
        }
        return true;
      })
    : allTasks;
  const completedTasksCount = queryFilteredAllTasks.filter((t) => inCategory(t.category) && t.statusBucket === "completed").length;
  const excludedTasksCount = queryFilteredAllTasks.filter((t) => inCategory(t.category) && t.statusBucket === "excluded").length;
  const matchingTasks = queryFilteredAllTasks.filter(t => t.statusBucket !== "completed" && t.statusBucket !== "excluded");
  const actionableTasks = matchingTasks.filter(t => inCategory(t.category));
  const selectedTasks = actionableTasks.filter(t => {
    switch (opts.taskFilter) {
      case "overdue": return isOverdue(t);
      case "no_date": return !t.dueDate;
      case "unassigned": return t.owner === "Unassigned";
      case "ready": return t.statusBucket === "ready";
      case "progress": return t.statusBucket === "in_progress";
      case "unknown": return t.statusBucket === "unknown";
      default: return true;
    }
  });
  const tasksHasMore = tasksOffset + tasksLimit < selectedTasks.length;
  const tasks = selectedTasks.slice(tasksOffset, tasksOffset + tasksLimit);

  const week = matchingFeed.rows.map(e => ({
    ...e,
    category: categorizeItem(`${e.title} ${e.summary}`, e.source, e.container),
  }));
  const updates = week.filter(e => Date.parse(e.ts) >= sinceMs && Date.parse(e.ts) <= nowMs);
  const selectedEvents = updates.filter(e => inCategory(e.category));
  const rawFeedRows = selectedEvents.slice(eventsOffset, eventsOffset + eventsLimit + 1);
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
      summary: e.source === "monday" && e.kind === "card_updated" && /^[\w-]+=/.test(e.summary)
        ? "Task updated"
        : e.summary || e.title,
      link: e.link && /^https?:\/\//i.test(e.link) ? e.link : null,
      category: e.category,
      atLabel: formatRelativeAge(e.ts, nowMs) || ph,
      atPh: ph,
      isPrivate: e.owner_user_id !== WORKSPACE_USER_ID,
    };
  });

  const cmsCurrent = sources.some(s => s.source === "cms" && s.status === "complete");
  const campaignStatus = (c: MonitorCampaignView) => {
    if (!cmsCurrent) return "Last known status";
    return c.kind === "active" ? "Running" : "Draft";
  };
  const inWindow = (c: { startAt?: string | null; endAt?: string | null }) =>
    (!c.startAt || Date.parse(c.startAt) <= nowMs) && (!c.endAt || nowMs < Date.parse(c.endAt));
  const cmsPayload = (cmsSnap?.payload || {}) as {
    activeCampaigns?: Array<{ slug?: string; status?: string; landingPage?: string | null; startAt?: string | null; endAt?: string | null; endsAtLabel?: string | null }>;
    draftCampaignsInWindow?: Array<{ slug?: string; status?: string; landingPage?: string | null; startAt?: string | null; endAt?: string | null }>;
    landingPagesCount?: number;
    publishedLandingPages?: number;
    draftLandingPages?: number;
  };
  const matchingCampaigns: MonitorCampaignView[] = [
    ...(Array.isArray(cmsPayload.activeCampaigns) ? cmsPayload.activeCampaigns : []).filter(c => c?.slug && inWindow(c)).map((c) => ({
      slug: String(c.slug || ""),
      status: String(c.status || "published"),
      landingPage: c.landingPage || null,
      startAtIso: c.startAt || null,
      endAtIso: c.endAt || null,
      endsAt: c.endsAtLabel || (c.endAt ? formatPhTime(c.endAt) : null),
      kind: "active" as const,
    })),
    ...(Array.isArray(cmsPayload.draftCampaignsInWindow) ? cmsPayload.draftCampaignsInWindow : []).filter(c => c?.slug && inWindow(c)).map((c) => ({
      slug: String(c.slug || ""),
      status: String(c.status || "draft"),
      landingPage: c.landingPage || null,
      startAtIso: c.startAt || null,
      endAtIso: c.endAt || null,
      endsAt: c.endAt ? formatPhTime(c.endAt) : null,
      kind: "draft_in_window" as const,
    })),
  ].filter((c) => Boolean(c.slug) && (!parsedQ.source || parsedQ.source === "cms") &&
    !requiresTaskFields && !parsedQ.owner && (!q || [c.slug,c.landingPage,c.status].join(" ").toLowerCase().includes(q)));
  const campaigns = inCategory("campaigns") ? matchingCampaigns : [];

  const chkPayload = (chkDiff?.payload || {}) as {
    splitDeltas?: Array<{ name: string; status: string; leader: string; leaderChanged?: boolean; day: string; visitors: number; orders: number; ordersDelta?: number }>;
    changedPagesCount?: number;
    changedOffersCount?: number;
  };
  const matchingSplits: MonitorSplitView[] = (Array.isArray(chkPayload.splitDeltas) ? chkPayload.splitDeltas : []).filter(s => typeof s?.name === "string" && (!parsedQ.source || parsedQ.source === "checkout") &&
    !requiresTaskFields && !parsedQ.owner && (!q || s.name.toLowerCase().includes(q))).map((s) => ({
    name: s.name,
    status: s.status,
    leader: s.leader,
    leaderChanged: Boolean(s.leaderChanged),
    day: s.day,
    visitors: Number(s.visitors || 0),
    orders: Number(s.orders || 0),
    ordersDelta: Number(s.ordersDelta || 0),
  }));

  const splits = inCategory("checkout") ? matchingSplits : [];
  const klavPayload = (klavSnap?.payload || {}) as { emailCampaignsCount?: number; liveFlowsCount?: number };
  const wpPayload = (wpDiff?.payload || {}) as { addedTotal?: number; modifiedTotal?: number };

  const alerts: MonitorAlertView[] = [];
  for (const s of sources) {
    if (s.status === "missing" && s.perTeammate) {
      alerts.push({
        level: "info",
        source: s.name,
        title: `${s.name} personal sync not connected`,
        detail: "Optional. Connect on /connections if you want your own inbox or DMs included here.",
      });
    } else if (s.status === "missing") {
      alerts.push({ level: "warning", source: s.name, title: `${s.name} has no sync record`, detail: "Waiting for a successful sync." });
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
    } else if (s.status === "stale") {
      alerts.push({
        level: "warning",
        source: s.name,
        title: `${s.name} has not synced recently`,
        detail: s.lastError || (s.lastSyncLabel ? `Last sync was ${s.lastSyncLabel}.` : "The last sync time is unavailable."),
      });
    }
  }
  for (const c of campaigns) {
    if (cmsCurrent && c.kind === "draft_in_window") {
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
  for (const a of matchingAsks) categoryCounts[a.category]++;
  for (const t of matchingTasks) categoryCounts[t.category]++;
  for (const e of updates) categoryCounts[e.category]++;
  categoryCounts.campaigns += matchingCampaigns.length;
  categoryCounts.checkout += matchingSplits.length;

  const healthySources = sources.filter(s => s.status === "complete").length;
  const totalSourcesCount = sources.length;

  // Build unified calendar items (Monday due dates, campaign windows, ask due dates)
  const calendarItems: MonitorCalendarItem[] = [];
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
        status: campaignStatus(c),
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
        status: campaignStatus(c),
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
  for (const { day, total } of matchingFeed.earlier) {
    if (dayCounts.has(day)) dayCounts.set(day, total);
  }
  for (const row of week) {
    if (!inCategory(row.category) || Date.parse(row.ts) > nowMs) continue;
    const day = formatPhDateStamp(Date.parse(row.ts));
    if (dayCounts.has(day)) dayCounts.set(day, (dayCounts.get(day) || 0) + 1);
  }
  const activityByDay = dayOrder.map((d) => ({ ...d, count: dayCounts.get(d.dateKey) || 0 }));

  // Build exact owner workload & ready/in-progress totals across ALL active Monday tasks
  const ownerMap = new Map<string, MonitorOwnerLoad>();
  let unassignedTasks = 0;
  let readyTasks = 0;
  let inProgressTasks = 0;
  let unknownOpenTasks = 0;
  let openActiveTasks = 0;
  for (const t of actionableTasks) {
    const isReady = t.statusBucket === "ready";
    const isInProgress = t.statusBucket === "in_progress";
    if (isReady) readyTasks++;
    else if (isInProgress) inProgressTasks++;
    else unknownOpenTasks++;
    openActiveTasks++;
    const owners = splitOwners(t.owner);
    if (owners.length === 0) {
      unassignedTasks++;
      const cur = ownerMap.get("Unassigned") || { owner: "Unassigned", tasks: 0, ready: 0, inProgress: 0, unknown: 0 };
      cur.tasks++;
      if (isReady) cur.ready++;
      else if (isInProgress) cur.inProgress++;
      else cur.unknown++;
      ownerMap.set("Unassigned", cur);
    } else {
      for (const person of owners) {
        const cur = ownerMap.get(person) || { owner: person, tasks: 0, ready: 0, inProgress: 0, unknown: 0 };
        cur.tasks++;
        if (isReady) cur.ready++;
        else if (isInProgress) cur.inProgress++;
        else cur.unknown++;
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
      unknown: restOwners.reduce((s, o) => s + o.unknown, 0),
    });
  }
  const ownerWorkload = topSix;
  const overdueItems = calendarItems.filter((c) => c.overdue).length;
  const overdueTasks = actionableTasks.filter(isOverdue);
  const needsSync = sources.filter(s => s.status !== "complete" && !(s.perTeammate && s.status === "missing"));
  const activeCampCount = campaigns.filter((c) => c.kind === "active").length;
  const draftInWindow = campaigns.filter((c) => c.kind === "draft_in_window");
  const todaySummary = formatTodaySummary({
    lang: prefs.lang,
    activeCampaigns: activeCampCount,
    draftInWindowSlugs: draftInWindow.map((c) => c.slug),
    overdueItems: overdueTasks.length,
    incomplete: needsSync.length > 0,
    cmsCurrent,
    openAsks: openAsks.length,
  });
  const askTimes = new Map(askRows.results.map(a => [a.id, Date.parse(a.created_at)]));
  const topicGroups = buildTopicGroups([
    ...openAsks.map((a) => ({
      itemKey: `ask:${a.id}`, kind: "ask" as const, source: a.source, title: a.text.slice(0, 120),
      container: a.container, owner: a.owner, status: a.status, atPh: a.updatedPh, atMs: askTimes.get(a.id),
      link: a.evidenceUrl, isPrivate: a.isPrivate,
    })),
    ...actionableTasks.map((t) => ({
      itemKey: `task:${t.id}`, kind: "task" as const, source: "monday", title: t.name, container: t.boardName,
      owner: t.owner, status: t.status, atPh: t.updatedPh, atMs: Date.parse(itemsById.get(t.id)?.updated_at || ""),
      link: t.url, isPrivate: false,
    })),
    ...campaigns.map((c) => ({
      itemKey: `camp:${c.slug}`, kind: "campaign" as const, source: "cms", title: `Campaign ${c.slug}`,
      explicitSlug: c.landingPage || c.slug, owner: "Zenith CMS", status: campaignStatus(c),
      atPh: formatPhTime(cmsSnap?.updatedAt) || "", atMs: Date.parse(cmsSnap?.updatedAt || ""),
      link: c.landingPage ? `https://promo.tryzenith.ph/${c.landingPage}/` : null, isPrivate: false,
    })),
    ...selectedEvents.map((e) => ({
      itemKey: `ev:${e.id}`, kind: "event" as const, source: e.source, title: (e.summary || e.title || "").slice(0, 120),
      container: e.container, owner: e.actor || e.source, status: e.kind, atPh: formatPhTime(e.ts) || "", atMs: Date.parse(e.ts),
      link: e.link && /^https?:\/\//i.test(e.link) ? e.link : null, isPrivate: e.owner_user_id !== WORKSPACE_USER_ID,
    })),
  ]);
  const safeRecap = buildSafeSharedRecap({
    generatedAtPh: formatPhTime(nowMs) || "",
    todaySummary: formatTodaySummary({
      lang: "en", activeCampaigns: activeCampCount, draftInWindowSlugs: draftInWindow.map(c => c.slug),
      overdueItems: overdueTasks.length, openAsks: openAsks.filter(a => !a.isPrivate).length,
      incomplete: needsSync.some(s => !s.perTeammate), cmsCurrent,
    }),
    openAsks,
    overdueTasks,
    activeCampaigns: cmsCurrent ? campaigns : [],
  });
  const quietHoursActive = isWithinQuietHoursPh(nowMs, prefs.quietStartPh, prefs.quietEndPh);
  const hasGoogleLink = (identityLinksRes.results || []).some((l) => l.user_id === actorUserId && l.service === "google");
  const identityStatus = scope === "personal"
    ? {
        mondayLinked: identity.mondayExternalIds.size > 0,
        pumbleLinked: identity.pumbleExternalIds.size > 0,
        googleLinked: hasGoogleLink,
        unconfirmedTasksCount,
        note:
          identity.mondayExternalIds.size === 0
            ? (unconfirmedTasksCount > 0
                ? `${unconfirmedTasksCount} Monday task${unconfirmedTasksCount === 1 ? "" : "s"} match your name but carry an unconfirmed Monday ID. Connect Monday on /connections to confirm your ID.`
                : "Your Monday account ID is not confirmed yet. Connect Monday on /connections so assigned tasks match by verified ID.")
            : null,
      }
    : { mondayLinked: false, pumbleLinked: false, googleLinked: false, unconfirmedTasksCount: 0, note: null };

  const notifications: PortalNotificationView[] = (notificationsRes.results || []).map((n) => ({
    id: n.id,
    kind: (["digest", "due_reminder", "escalation", "recovery"].includes(n.kind) ? n.kind : "digest") as PortalNotificationView["kind"],
    title: n.title,
    body: n.body,
    link: n.link,
    read: Boolean(n.read_at),
    createdPh: formatPhTime(n.created_at) || n.created_at,
  }));
  return {
    generatedAt: new Date(nowMs).toISOString(),
    generatedAtPh: formatPhTime(nowMs) || "",
    manilaDate: formatPhDateStamp(nowMs),
    windowHours,
    todayPh,
    scope,
    query: parsedQ.raw,
    parsedQueryTokens: parsedQ.tokensApplied,
    category: category ?? "all",
    taskFilter: opts.taskFilter || "all",
    tasksLimit,
    eventsLimit,
    tasksOffset,
    eventsOffset,
    todaySummary,
    counts: {
      healthySources,
      totalSources: totalSourcesCount,
      openAsks: openAsks.length,
      answeredAsks: answeredAsks.length,
      activeTasks: openActiveTasks,
      completedTasks: completedTasksCount,
      excludedTasks: excludedTasksCount,
      unknownStatusTasks: unknownOpenTasks,
      readyTasks,
      inProgressTasks,
      tasksMatched: selectedTasks.length,
      overdueItems,
      referenceItems,
      overdueTasks: overdueTasks.length,
      missingDueDateTasks,
      unassignedTasks,
      eventsInWindow: selectedEvents.length,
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
    topicGroups,
    prefs,
    identityStatus,
    quietHoursActive,
    notifications,
    safeRecap,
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
      mondayTotalItems: allTasks.length + referenceItems,
    },
  };
}
