import {
  getSourceSnapshot,
  listAllSyncStates,
  safeJsonParse,
} from "../shared/intelligence.js";
import { formatPhDateStamp, formatPhTime, formatRelativeAge, manilaDayStartIso } from "../shared/timePh.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";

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
  if (source === "checkout" || /\b(checkout|split test|offer|upsell|bump|price|pricing|cart|order|cod)\b/.test(hay)) {
    return "checkout";
  }
  if (source === "klaviyo" || /\b(klaviyo|email flow|newsletter|campaign email|sms flow|segment|deliverability)\b/.test(hay)) {
    return "email_klaviyo";
  }
  if (/\b(12\.12|1212|payday|christmas|sale|promo|campaign|launch|countdown|flip|switch|black friday|bundle)\b/.test(hay)) {
    return "campaigns";
  }
  if (source === "cms" || source === "wordpress" || /\b(lp-|landing page|wordpress|wp-admin|emdash|cms|funnel|blog|hero|copy|creative|page)\b/.test(hay)) {
    return "landing_pages";
  }
  if (/\b(refactor|pr #|pull request|deploy|worker|staging|ci|github|bug|fix|mcp|cloudflare|d1|oauth|token|migration|cutover|engr-)\b/.test(hay)) {
    return "engineering";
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
  endsAt: string | null;
  kind: "active" | "draft_in_window";
}

export interface MonitorSplitView {
  name: string;
  status: string;
  leader: string;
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
  const peopleIds: string[] = [];
  const dateIds: string[] = [];
  for (const c of cols) {
    const id = String(c?.id || "");
    const type = String(c?.type || "").toLowerCase();
    const title = String(c?.title || "").toLowerCase();
    if (!id) continue;
    if (type === "status" || title === "status" || title.includes("stage")) {
      statusIds.push(id);
    } else if (type === "people" || type === "multiple_person" || title.includes("owner") || title.includes("assign") || title.includes("person")) {
      peopleIds.push(id);
    } else if (type === "date" || title.includes("due") || title.includes("date")) {
      dateIds.push(id);
    }
  }
  return { statusIds, peopleIds, dateIds };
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
  for (const [k, v] of Object.entries(parsed)) {
    const key = k.toLowerCase();
    const val = typeof v === "string" ? v.trim() : "";
    if (!val) continue;
    if (!status && (key.includes("status") || key.startsWith("color_"))) status = val;
    else if (!owner && (key.includes("person") || key.includes("owner") || key.includes("people"))) owner = val;
    else if (!dueDate && key.startsWith("date_")) dueDate = val;
  }
  return { status: status || "Unspecified", owner, dueDate };
}

export async function buildMonitorSnapshot(
  db: D1Database,
  actorUserId: string,
  opts: { hours?: number; todayPh?: boolean; nowMs?: number } = {},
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
  }): MonitorAskView => {
    const ph = formatPhTime(r.updated_at) || r.updated_at;
    return {
      id: r.id,
      source: r.source,
      container: r.source_ref || r.source,
      owner: r.owner || "Team",
      text: r.ask_text,
      status: (r.status as MonitorAskView["status"]) || "open",
      category: categorizeItem(r.ask_text, r.source, r.source_ref || ""),
      dueDate: r.due_date || null,
      evidenceUrl: r.evidence_url || null,
      updatedLabel: formatRelativeAge(r.updated_at, nowMs) || ph,
      updatedPh: ph,
      isPrivate: r.owner_user_id !== WORKSPACE_USER_ID,
    };
  };

  const openAsks = (openAsksRes.results || []).map(mapAsk);
  const answeredAsks = (answeredAsksRes.results || []).map(mapAsk);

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
    activeCampaigns?: Array<{ slug?: string; status?: string; landingPage?: string | null; endAt?: string | null; endsAtLabel?: string | null }>;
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
      endsAt: c.endsAtLabel || (c.endAt ? formatPhTime(c.endAt) : null),
      kind: "active" as const,
    })),
    ...(cmsPayload.draftCampaignsInWindow || []).map((c) => ({
      slug: String(c.slug || ""),
      status: String(c.status || "draft"),
      landingPage: c.landingPage || null,
      endsAt: null,
      kind: "draft_in_window" as const,
    })),
  ].filter((c) => Boolean(c.slug));

  const chkPayload = (chkDiff?.payload || {}) as {
    splitDeltas?: Array<{ name: string; status: string; leader: string; day: string; visitors: number; orders: number; ordersDelta?: number }>;
    changedPagesCount?: number;
    changedOffersCount?: number;
  };
  const splits: MonitorSplitView[] = (chkPayload.splitDeltas || []).map((s) => ({
    name: s.name,
    status: s.status,
    leader: s.leader,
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

  return {
    generatedAt: new Date(nowMs).toISOString(),
    generatedAtPh: formatPhTime(nowMs) || "",
    manilaDate: formatPhDateStamp(nowMs),
    windowHours,
    counts: {
      healthySources,
      totalSources: sources.length,
      openAsks: Number(openAsksTotalRes?.c ?? openAsks.length),
      answeredAsks: Number(answeredAsksTotalRes?.c ?? answeredAsks.length),
      activeTasks: Number(mondayTotalRes?.c ?? tasks.length),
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
