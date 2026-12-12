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
  updatedLabel: string;
  updatedPh: string;
  isPrivate: boolean;
}

export interface MonitorTaskView {
  id: string;
  boardName: string;
  groupTitle: string;
  name: string;
  status: string;
  owner: string;
  dueDate: string | null;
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
  category: MonitorCategory;
  overdue: boolean;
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
  counts: {
    healthySources: number;
    totalSources: number;
    openAsks: number;
    answeredAsks: number;
    activeTasks: number;
    overdueItems: number;
    unassignedTasks: number;
    eventsInWindow: number;
    eventsShown: number;
    activeCampaigns: number;
    alerts: number;
  };
  categoryCounts: Record<MonitorCategory, number>;
  alerts: MonitorAlertView[];
  sources: MonitorSourceHealth[];
  openAsks: MonitorAskView[];
  answeredAsks: MonitorAskView[];
  tasks: MonitorTaskView[];
  events: MonitorEventView[];
  campaigns: MonitorCampaignView[];
  splits: MonitorSplitView[];
  calendarItems: MonitorCalendarItem[];
  activityByDay: MonitorDayActivity[];
  ownerWorkload: MonitorOwnerLoad[];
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
): { status: string; owner: string; dueDate: string | null } {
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
  return { status: status || "Unspecified", owner, dueDate };
}

export async function buildMonitorSnapshot(
  db: D1Database,
  actorUserId: string,
  opts: { hours?: number; todayPh?: boolean; nowMs?: number; siteHealth?: SiteHealthSummary | null } = {},
): Promise<MonitorSnapshot> {
  const nowMs = opts.nowMs ?? Date.now();
  const windowHours = Math.min(Math.max(opts.hours ?? 24, 1), 168);
  const sinceMs = opts.todayPh ? Date.parse(manilaDayStartIso(nowMs)) : nowMs - windowHours * 3600_000;
  const sinceIso = new Date(sinceMs).toISOString();

  const [
    syncStates,
    openAsksRes,
    openAsksTotalRes,
    answeredAsksRes,
    answeredAsksTotalRes,
    feedRes,
    feedTotalRes,
    boardsRes,
    mondayRes,
    mondayTotalRes,
    cmsSnap,
    klavSnap,
    chkDiff,
    wpDiff,
    dailyFeedRes,
  ] = await Promise.all([
    listAllSyncStates(db).catch(() => []),
    db
      .prepare(
        `SELECT id, owner_user_id, source, source_ref, ask_text, owner, due_date, status, evidence_url, updated_at
         FROM open_asks
         WHERE owner_user_id IN (?1, ?2) AND status = 'open'
         ORDER BY updated_at DESC LIMIT 60`,
      )
      .bind(actorUserId, WORKSPACE_USER_ID)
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
        updated_at: string;
      }>(),
    db
      .prepare("SELECT COUNT(*) as c FROM open_asks WHERE owner_user_id IN (?1, ?2) AND status = 'open'")
      .bind(actorUserId, WORKSPACE_USER_ID)
      .first<{ c: number }>(),
    db
      .prepare(
        `SELECT id, owner_user_id, source, source_ref, ask_text, owner, due_date, status, evidence_url, updated_at
         FROM open_asks
         WHERE owner_user_id IN (?1, ?2) AND status IN ('answered', 'likely_cleared')
         ORDER BY updated_at DESC LIMIT 30`,
      )
      .bind(actorUserId, WORKSPACE_USER_ID)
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
        updated_at: string;
      }>(),
    db
      .prepare("SELECT COUNT(*) as c FROM open_asks WHERE owner_user_id IN (?1, ?2) AND status IN ('answered', 'likely_cleared')")
      .bind(actorUserId, WORKSPACE_USER_ID)
      .first<{ c: number }>(),
    db
      .prepare(
        `SELECT id, owner_user_id, ts, source, kind, ref_id, container, actor, title, summary, link
         FROM change_feed
         WHERE owner_user_id IN (?1, ?2) AND ts >= ?3
         ORDER BY ts DESC LIMIT 80`,
      )
      .bind(actorUserId, WORKSPACE_USER_ID, sinceIso)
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
    db
      .prepare("SELECT COUNT(*) as c FROM change_feed WHERE owner_user_id IN (?1, ?2) AND ts >= ?3")
      .bind(actorUserId, WORKSPACE_USER_ID, sinceIso)
      .first<{ c: number }>(),
    db
      .prepare("SELECT id, name, columns_json FROM monday_boards WHERE LOWER(COALESCE(kind, '')) != 'private'")
      .all<{ id: string; name: string; columns_json: string | null }>(),
    db
      .prepare(
        `SELECT i.id, i.board_id, i.name, i.group_title, i.creator, i.updated_at, i.columns_json, COALESCE(b.name, i.board_id) as board_name
         FROM monday_items i
         LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND LOWER(COALESCE(b.kind, '')) != 'private'
         ORDER BY i.updated_at DESC LIMIT 60`,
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
      }>(),
    db
      .prepare(
        `SELECT COUNT(*) as c FROM monday_items i
         LEFT JOIN monday_boards b ON b.id = i.board_id
         WHERE i.deleted = 0 AND i.archived = 0 AND LOWER(COALESCE(b.kind, '')) != 'private'`,
      )
      .first<{ c: number }>(),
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
      .bind(actorUserId, WORKSPACE_USER_ID, new Date(nowMs - 7 * 86400_000).toISOString())
      .all<{ manila_day: string; c: number }>()
      .catch(() => ({ results: [] as Array<{ manila_day: string; c: number }> })),
  ]);

  const boardSchemas = new Map<string, BoardColumnSchema>();
  for (const b of boardsRes.results || []) {
    boardSchemas.set(b.id, parseBoardColumnSchema(b.columns_json));
  }

  const stateByKey = new Map(syncStates.map((s) => [s.source, s]));
  const sources: MonitorSourceHealth[] = SOURCE_DEFS.map((def) => {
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
    updated_at: string;
  }): MonitorAskView | null => {
    const severity = classifyAskSeverity(r.ask_text, r.owner || "", r.source_ref || "");
    if (!severity) return null;
    const ph = formatPhTime(r.updated_at) || r.updated_at;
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
      evidenceUrl: r.evidence_url || null,
      updatedLabel: formatRelativeAge(r.updated_at, nowMs) || ph,
      updatedPh: ph,
      isPrivate: r.owner_user_id !== WORKSPACE_USER_ID,
    };
  };

  const sevRank: Record<AskSeverity, number> = { critical: 0, high: 1, normal: 2 };
  const openAsks = (openAsksRes.results || [])
    .map(mapAsk)
    .filter((a): a is MonitorAskView => a !== null)
    .sort((a, b) => sevRank[a.severity] - sevRank[b.severity]);
  const answeredAsks = (answeredAsksRes.results || [])
    .map(mapAsk)
    .filter((a): a is MonitorAskView => a !== null);

  const tasks: MonitorTaskView[] = (mondayRes.results || []).map((t) => {
    const { status, owner, dueDate } = extractMondayFields(t.columns_json || "{}", boardSchemas.get(t.board_id));
    const ts = t.updated_at || new Date(nowMs).toISOString();
    const ph = formatPhTime(ts) || ts;
    return {
      id: t.id,
      boardName: t.board_name,
      groupTitle: t.group_title || "Active",
      name: t.name,
      status,
      owner: owner || t.creator || "Unassigned",
      dueDate,
      category: categorizeItem(`${t.name} ${t.group_title || ""}`, "monday", t.board_name),
      updatedLabel: formatRelativeAge(ts, nowMs) || ph,
      updatedPh: ph,
    };
  });

  const events: MonitorEventView[] = (feedRes.results || []).map((e) => {
    const ph = formatPhTime(e.ts) || e.ts;
    return {
      id: String(e.id),
      source: e.source,
      kind: e.kind,
      container: e.container || e.source,
      actor: e.actor || "",
      title: e.title,
      summary: e.summary || e.title,
      link: e.link || null,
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
  for (const t of tasks) categoryCounts[t.category]++;
  for (const e of events) categoryCounts[e.category]++;

  const healthySources = sources.filter((s) => s.status === "complete").length;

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
  for (const t of tasks) {
    const dk = isoToDateKey(t.dueDate);
    if (!dk) continue;
    const isDone = /^\s*(done|published|live|complete|completed|scrapped|archived|cancel|postponed|paused|retired)\b/i.test(t.status);
    calendarItems.push({
      id: `task:${t.id}`,
      dateKey: dk,
      kind: "task",
      title: t.name,
      subtitle: `${t.boardName} · ${t.groupTitle}`,
      status: t.status,
      owner: t.owner,
      category: t.category,
      overdue: dk < todayDateKey && !isDone,
    });
  }
  for (const c of campaigns) {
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

  // Build owner workload breakdown across active Monday tasks
  const ownerMap = new Map<string, MonitorOwnerLoad>();
  let unassignedTasks = 0;
  for (const t of tasks) {
    const key = t.owner || "Unassigned";
    if (key === "Unassigned") unassignedTasks++;
    const cur = ownerMap.get(key) || { owner: key, tasks: 0, ready: 0, inProgress: 0 };
    cur.tasks++;
    const notReady = /\b(not|un|pending|waiting)\s+(ready|published|live|done)\b/i.test(t.status);
    if (!notReady && /\b(ready|published|done|live|complete|completed)\b/i.test(t.status)) cur.ready++;
    else cur.inProgress++;
    ownerMap.set(key, cur);
  }
  const ownerWorkload = [...ownerMap.values()].sort((a, b) => b.tasks - a.tasks).slice(0, 6);
  const overdueItems = calendarItems.filter((c) => c.overdue).length;

  return {
    generatedAt: new Date(nowMs).toISOString(),
    generatedAtPh: formatPhTime(nowMs) || "",
    manilaDate: formatPhDateStamp(nowMs),
    windowHours,
    counts: {
      healthySources,
      totalSources: sources.length,
      openAsks: openAsks.length,
      answeredAsks: answeredAsks.length,
      activeTasks: Number(mondayTotalRes?.c ?? tasks.length),
      overdueItems,
      unassignedTasks,
      eventsInWindow: Number(feedTotalRes?.c ?? events.length),
      eventsShown: events.length,
      activeCampaigns: campaigns.filter((c) => c.kind === "active").length,
      alerts: alerts.filter((a) => a.level !== "info").length,
    },
    categoryCounts,
    alerts,
    sources,
    openAsks,
    answeredAsks,
    tasks,
    events,
    campaigns,
    splits,
    calendarItems,
    activityByDay,
    ownerWorkload,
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
      mondayTotalItems: Number(mondayTotalRes?.c || 0),
    },
  };
}
