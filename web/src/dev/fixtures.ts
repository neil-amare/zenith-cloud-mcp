// Dev-only sample bootstraps for `npm run dev:web` (?page=setup|benchmarks|benchmarks-guest|connections|team|login|signup|reset|expired|consent|monitor|monitor-empty).
// Loaded behind import.meta.env.DEV, so production builds drop this module.

import type {
  MonitorAskView,
  MonitorCalendarItem,
  MonitorCampaignView,
  MonitorCategory,
  MonitorDayActivity,
  MonitorEventView,
  MonitorSnapshot,
  MonitorSourceHealth,
  MonitorTaskView,
} from "../../../src/auth/monitorData";
import { SERVICE_CATALOG, type ConnectionsData, type LiveSourceView, type PortalData, type ServiceView } from "../../../src/auth/portalData";

const brand = "Zenith";
const issuer = "https://zenith-auth.zeian.cc";
const mcpUrl = "https://zenith-mcp.zeian.cc/mcp";
const admin = { id: "usr_sam", name: "Sam Rivera", email: "sam.r@amaregroup.ph", initials: "SR", role: "admin" as const };

function service(id: ServiceView["id"], over: Partial<ServiceView> = {}): ServiceView {
  const c = SERVICE_CATALOG.find((s) => s.id === id)!;
  return {
    id,
    name: c.name,
    blurb: c.blurb,
    state: "missing",
    identity: "",
    expiry: null,
    sync: null,
    ownScope: false,
    canDisconnect: false,
    prefill: {},
    ...over,
  };
}

function connections(tab: ConnectionsData["activeTab"]): ConnectionsData {
  const sync = (label: string) => ({ prefix: "Workspace sync", label, ph: "Dec 12, 2026 9:41 AM PHT (GMT+8)", failedStatus: null });
  return {
    page: "connections",
    brand,
    issuer,
    mcpUrl,
    wpUrl: "https://lp.tryzenith.ph",
    awUrl: "https://work.amaregroup.ph",
    pumbleWorkspaceId: "6512ab90cc",
    user: admin,
    activeTab: tab,
    editingScope: tab === "workspace" ? "workspace" : "personal",
    googleOAuthReady: true,
    smsPending: false,
    bookmarklets: { pumble: "javascript:void(0)", monday: "javascript:void(0)" },
    connectedApps: [
      { grantId: "g_1", clientId: "chatgpt.com", name: "ChatGPT", icon: "chatgpt", accessMode: "full", createdDate: "2026-12-10" },
      { grantId: "g_2", clientId: "claude.ai", name: "Claude", icon: "claude", accessMode: "readonly", createdDate: "2026-12-11" },
    ],
    teamAdoption: { activeThisWeek: 11, totalActiveMembers: 15, weeklyToolCalls: 428, connectedMembers: 9, firstBriefMembers: 8 },
    services: [
      service("zenith_cms", { state: "connected", identity: "sam.r@amaregroup.ph via OAuth", ownScope: true, canDisconnect: true, sync: sync("4 min ago"), expiry: { label: "Session valid ~27d", ph: "Jan 8, 2027 9:41 AM PHT (GMT+8)", warn: false } }),
      service("amare_work_web"),
      service("monday", { state: "shared", sync: sync("12 min ago") }),
      service("pumble", { state: "shared", sync: { ...sync("3 min ago"), failedStatus: "partial" } }),
      service("google_workspace", { state: "connected", identity: "sam.r@amaregroup.ph via OAuth", ownScope: true, canDisconnect: true, sync: sync("21 min ago") }),
      service("wordpress", { state: "shared", sync: sync("18 min ago") }),
      service("checkout", { state: "shared", sync: sync("2 hr ago") }),
      service("klaviyo_amare", { state: "connected", identity: "via API key", ownScope: true, canDisconnect: true, expiry: { label: "Renews in 2d", ph: "Dec 14, 2026 9:41 AM PHT (GMT+8)", warn: true } }),
      service("github_amare"),
    ],
    tokens: [
      { id: "tok_1", label: "macbook-codex", prefix: "zmcp_7fk2", createdDate: "2026-12-02", lastUsed: { label: "6 min ago", ph: "Dec 12, 2026 9:35 AM PHT (GMT+8)" } },
      { id: "tok_2", label: "desktop-claude-code", prefix: "zmcp_q91a", createdDate: "2026-11-21", lastUsed: null },
    ],
    team: [
      { ...admin, status: "active", isSelf: true },
      { id: "usr_ana", name: "Ana Cruz", email: "ana.c@amaregroup.ph", initials: "AC", role: "admin", status: "active", isSelf: false },
      { id: "usr_mika", name: "Mika Santos", email: "mika.s@amaregroup.ph", initials: "MS", role: "member", status: "active", isSelf: false },
      { id: "usr_jo", name: "Jo Reyes", email: "jo.reyes@amaregroup.ph", initials: "JR", role: "member", status: "disabled", isSelf: false },
    ],
    reveal: tab === "personal" ? { kind: "token", label: "New token for macbook-codex", value: "zmcp_7fk2Hq0aZ1nB8cX3vR6tY9uL2wE5pS4d" } : null,
    flash: tab === "personal" ? "Token created" : null,
    error: null,
  };
}

function benchmarks(guest: boolean): PortalData {
  const at = (label: string, time: string) => ({ label, ph: `Dec 12, 2026 ${time} PHT (GMT+8)` });
  const row = (source: string, name: string, icon: LiveSourceView["icon"], fetched: number | null, lastSync: LiveSourceView["lastSync"], perTeammate = false): LiveSourceView => ({
    source,
    name,
    icon,
    status: "complete",
    fetched,
    expected: fetched,
    perTeammate,
    lastSync,
  });
  return {
    page: "benchmarks",
    brand,
    issuer,
    mcpUrl,
    user: guest ? null : admin,
    renderedPh: "Dec 12, 2026 5:19 PM PHT (GMT+8)",
    sources: [
      row("pumble", "Pumble", "pumble", 1280, at("4 min ago", "5:15 PM")),
      row("monday", "Monday.com", "monday", 729, at("19 min ago", "5:01 PM")),
      row("cms", "Zenith CMS", "zenith_cms", 96, at("19 min ago", "5:00 PM")),
      row("wordpress", "WordPress", "wordpress", 100, at("19 min ago", "5:00 PM")),
      row("checkout", "Amare Checkout", "checkout", 426, at("1 hr ago", "4:10 PM")),
      row("klaviyo", "Klaviyo", "klaviyo_amare", 226, at("19 min ago", "5:00 PM")),
      row("amare", "Amare Work", "amare_work_web", null, at("4 min ago", "5:15 PM"), true),
      row("gmail", "Gmail", "google_workspace", null, at("12 hr ago", "5:49 AM"), true),
      row("drive", "Google Drive", "google_workspace", null, at("12 hr ago", "5:49 AM"), true),
    ],
  };
}

function monitor(empty: boolean): PortalData {
  const ph = (day: number, time: string) => `Dec ${day}, 2026 ${time} PHT (GMT+8)`;
  const ask = (id: string, source: string, container: string, owner: string, text: string, category: MonitorCategory, updatedLabel: string, updatedPh: string, over: Partial<MonitorAskView> = {}): MonitorAskView => ({
    ...{ severity: "normal" as const },
    id,
    source,
    container,
    owner,
    text,
    status: "open",
    category,
    dueDate: null,
    evidenceUrl: null,
    clearedReason: null,
    updatedLabel,
    updatedPh,
    isPrivate: false,
    ...over,
  });
  const task = (id: string, name: string, status: string, owner: string, dueDate: string | null, category: MonitorCategory, boardName = "Zenith LP Pipeline", groupTitle = "This week"): MonitorTaskView => ({
    id,
    boardId: "5030460806",
    boardName,
    groupTitle,
    name,
    status,
    statusBucket: /done|published/i.test(status) ? "completed" : /ready/i.test(status) ? "ready" : "in_progress",
    owner,
    dueDate,
    url: `https://tryzenith.monday.com/boards/5030460806/pulses/${id}`,
    category,
    updatedLabel: "2 hr ago",
    updatedPh: ph(12, "3:10 PM"),
  });
  const event = (id: string, source: string, actor: string, container: string, summary: string, category: MonitorCategory, atLabel: string, atPh: string, link: string | null = null): MonitorEventView => ({
    id,
    source,
    kind: "message",
    container,
    actor,
    title: summary.slice(0, 60),
    summary,
    link,
    category,
    atLabel,
    atPh,
    isPrivate: false,
  });
  const src = (source: string, name: string, status: MonitorSourceHealth["status"], perTeammate: boolean, lastSyncLabel: string | null, fetched: number | null, lastError: string | null = null): MonitorSourceHealth => ({
    source,
    name,
    status,
    perTeammate,
    lastSyncLabel,
    lastSyncPh: lastSyncLabel ? ph(12, "5:15 PM") : null,
    newestLabel: lastSyncLabel ? "6 min ago" : null,
    newestPh: lastSyncLabel ? ph(12, "5:13 PM") : null,
    fetched,
    expected: fetched,
    ageMinutes: lastSyncLabel ? 4 : null,
    lastError,
  });

  const openAsks: MonitorAskView[] = empty
    ? []
    : [
        ask("a1", "pumble", "#zenith-campaigns", "Reinart Dela Cruz", "Can we push the 12.12 banner swap live before 6 PM? The countdown on lp-3 still shows the payday copy.", "campaigns", "8 min ago", ph(12, "5:11 PM"), { dueDate: "2026-12-12", evidenceUrl: "https://pumble.example/c/zenith-campaigns/p/1", ...{ severity: "critical" as const } }),
        ask("a2", "monday", "Zenith LP Pipeline", "Mika Santos", "Need final hero copy for the Big Pack landing page so I can send it for review.", "landing_pages", "41 min ago", ph(12, "4:38 PM"), { dueDate: "2026-12-10", ...{ severity: "high" as const } }),
        ask("a3", "amare", "DM with Ana", "Ana Cruz", "Checkout split test B is winning on mobile, should we promote it now or wait for the weekend traffic?", "checkout", "1 hr ago", ph(12, "4:02 PM"), { isPrivate: true }),
        ask("a4", "gmail", "Inbox", "Klaviyo Support", "Your sending domain verification for mail.amaregroup.ph is pending. Please confirm the DKIM record https://www.klaviyo.com/settings/account/domains-and-hosting/verify-dkim-record-for-a-very-long-domain-name-example", "email_klaviyo", "3 hr ago", ph(12, "2:20 PM")),
        ask("a5", "pumble", "#engineering", "Jo Reyes", "Is the Cloudflare cutover for the auth worker still scheduled for Monday?", "engineering", "5 hr ago", ph(12, "12:05 PM"), { dueDate: "2026-12-15" }),
        ask("a6", "pumble", "#general", "Maximiliano Bartholomew Villanueva-Santiago", "Who is covering the Sunday sale switch shift?", "team_ops", "yesterday", ph(11, "6:40 PM")),
      ];
  const answeredAsks: MonitorAskView[] = empty
    ? []
    : [
        ask("b1", "pumble", "#zenith-campaigns", "Sam Rivera", "Did the payday banner go out on all three pages?", "campaigns", "2 hr ago", ph(12, "3:01 PM"), { status: "answered" }),
        ask("b2", "monday", "Zenith LP Pipeline", "Mika Santos", "Please confirm the lp-7 review is done.", "landing_pages", "6 hr ago", ph(12, "11:10 AM"), { status: "likely_cleared" }),
        ask("b3", "pumble", "#engineering", "Jo Reyes", "Is staging back after the data copy?", "engineering", "yesterday", ph(11, "4:20 PM"), { status: "answered" }),
      ];
  const tasks: MonitorTaskView[] = empty
    ? []
    : [
        task("t1", "12.12 sale flip on lp-1, lp-3 and lp-9", "Working on it", "Reinart Dela Cruz", "2026-12-12", "campaigns"),
        task("t2", "Big Pack hero copy review", "Ready for review", "Mika Santos", "2026-12-10", "landing_pages"),
        task("t3", "Checkout bump offer for Hydra", "Stuck", "Ana Cruz", "2026-12-09", "checkout", "Checkout Board", "Blocked"),
        task("t4", "Christmas email flow QA", "Done", "Sam Rivera", "2026-12-08", "email_klaviyo", "Email Board", "Shipped"),
        task("t5", "Migrate auth worker to new zone", "Working on it", "Jo Reyes", "2026-12-15", "engineering", "Engineering", "Next week"),
        task("t6", "Write the payday recap for the team channel with every number from the dashboard pasted inline", "Not started", "Maximiliano Bartholomew Villanueva-Santiago", "2026-12-18", "team_ops", "Team Ops", "Backlog"),
        task("t7", "Refresh product images on lp-5", "Published", "Mika Santos", "2026-12-11", "landing_pages"),
        task("t8", "Split test readout for Zenith Gold", "Waiting for approval from marketing leadership", "Ana Cruz", "2026-12-20", "checkout", "Checkout Board", "This week"),
        task("t9", "New Year teaser page", "Working on it", "Reinart Dela Cruz", "2026-12-28", "campaigns"),
        task("t10", "Unassigned QA sweep", "Not started", "", null, "team_ops", "Team Ops", "Backlog"),
      ];
  const events: MonitorEventView[] = empty
    ? []
    : [
        event("e1", "pumble", "Reinart Dela Cruz", "#zenith-campaigns", "Banner swap ready on staging, need a final look before we flip prod.", "campaigns", "8 min ago", ph(12, "5:11 PM"), "https://pumble.example/c/1"),
        event("e2", "cms", "Zenith CMS", "lp-3", "Page lp-3 published with 12.12 countdown block.", "campaigns", "22 min ago", ph(12, "4:57 PM")),
        event("e3", "checkout", "Amare Checkout", "Hydra split", "Leader changed from A to B after 412 new visitors.", "checkout", "1 hr ago", ph(12, "4:10 PM")),
        event("e4", "monday", "Mika Santos", "Zenith LP Pipeline", "Moved Big Pack hero copy review to Ready for review.", "landing_pages", "2 hr ago", ph(12, "3:10 PM")),
        event("e5", "klaviyo", "Klaviyo", "Christmas flow", "Flow Christmas Countdown switched to live.", "email_klaviyo", "5 hr ago", ph(12, "12:20 PM")),
        event("e6", "wordpress", "WordPress", "lp.tryzenith.ph", "Updated https://lp.tryzenith.ph/products/zenith-gold-ultra-premium-bundle-with-extra-long-slug-for-testing-overflow", "landing_pages", "yesterday", ph(11, "8:12 PM")),
        event("e7", "pumble", "Jo Reyes", "#engineering", "Auth worker deploy finished, smoke test is green.", "engineering", "yesterday", ph(11, "2:45 PM")),
        event("e8", "drive", "Sam Rivera", "Campaign plans", "Edited 12.12 Master Plan sheet.", "campaigns", "2 days ago", ph(10, "10:05 AM")),
      ];
  const campaigns: MonitorCampaignView[] = empty
    ? []
    : [
        { slug: "twelve-twelve-2026", status: "published", landingPage: "lp-3", startAtIso: "2026-12-10T16:00:00.000Z", endAtIso: "2026-12-13T15:59:00.000Z", endsAt: "Dec 13, 11:59 PM", kind: "active" },
        { slug: "christmas-countdown-gold-bundle-extended-window", status: "published", landingPage: "lp-9", startAtIso: "2026-12-01T16:00:00.000Z", endAtIso: "2026-12-25T15:59:00.000Z", endsAt: "Dec 25, 11:59 PM", kind: "active" },
        { slug: "new-year-teaser", status: "draft", landingPage: null, startAtIso: "2026-12-11T16:00:00.000Z", endAtIso: "2027-01-01T15:59:00.000Z", endsAt: "Jan 1, 11:59 PM", kind: "draft_in_window" },
      ];
  const calendarItems: MonitorCalendarItem[] = [];
  const doneRe = /^\s*(done|published|live|complete|completed)\b/i;
  for (const t of tasks) {
    if (!t.dueDate) continue;
    calendarItems.push({ id: `task:${t.id}`, dateKey: t.dueDate, kind: "task", title: t.name, subtitle: `${t.boardName} · ${t.groupTitle}`, status: t.status, owner: t.owner, category: t.category, overdue: t.dueDate < "2026-12-12" && !doneRe.test(t.status) });
  }
  for (const c of campaigns) {
    calendarItems.push({ id: `camp-end:${c.slug}`, dateKey: (c.endAtIso || "").slice(0, 10), kind: "campaign_end", title: `Campaign ends: ${c.slug}`, subtitle: c.landingPage ? `Landing page: ${c.landingPage}` : "Zenith CMS", status: c.kind === "active" ? "Running" : "Draft", owner: "Zenith CMS", category: "campaigns", overdue: false });
    calendarItems.push({ id: `camp-start:${c.slug}`, dateKey: (c.startAtIso || "").slice(0, 10), kind: "campaign_start", title: `Campaign starts: ${c.slug}`, subtitle: c.landingPage ? `Landing page: ${c.landingPage}` : "Zenith CMS", status: c.kind === "active" ? "Running" : "Draft", owner: "Zenith CMS", category: "campaigns", overdue: false });
  }
  for (const a of openAsks) {
    if (!a.dueDate) continue;
    calendarItems.push({ id: `ask:${a.id}`, dateKey: a.dueDate, kind: "ask", title: a.text.slice(0, 100), subtitle: `${a.source} · ${a.container}`, status: "Open ask", owner: a.owner, category: a.category, overdue: a.dueDate < "2026-12-12" });
  }
  calendarItems.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.title.localeCompare(b.title));

  const counts = [182, 240, 96, 311, 274, 158, 203];
  const activityByDay: MonitorDayActivity[] = counts.map((count, i) => ({ dateKey: `2026-12-${String(6 + i).padStart(2, "0")}`, label: `Dec ${6 + i}`, count: empty ? 0 : count }));

  const snapshot: MonitorSnapshot = {
    generatedAt: "2026-12-12T09:19:00.000Z",
    generatedAtPh: ph(12, "5:19 PM"),
    manilaDate: "2026-12-12",
    windowHours: 24,
    todayPh: false,
    scope: "shared",
    query: "",
    parsedQueryTokens: [],
    category: "all",
    taskFilter: "all",
    tasksLimit: 60,
    eventsLimit: 80,
    tasksOffset: 0,
    eventsOffset: 0,
    todaySummary: empty ? "All monitored team work looks clear right now." : "2 campaigns are live. 1 campaign is still a draft inside its scheduled window.",
    counts: {
      healthySources: empty ? 2 : 6,
      totalSources: 9,
      openAsks: openAsks.length,
      answeredAsks: answeredAsks.length,
      activeTasks: empty ? 0 : 214,
      completedTasks: empty ? 0 : 12,
      referenceItems: 0,
      overdueTasks: calendarItems.filter(c => c.kind === "task" && c.overdue).length,
      excludedTasks: 0,
      unknownStatusTasks: 0,
      readyTasks: empty ? 0 : 88,
      inProgressTasks: empty ? 0 : 126,
      tasksMatched: tasks.length,
      overdueItems: calendarItems.filter((c) => c.overdue).length,
      missingDueDateTasks: 12,
      unassignedTasks: 1,
      eventsInWindow: empty ? 0 : 203,
      eventsShown: events.length,
      activeCampaigns: campaigns.filter((c) => c.kind === "active").length,
      alerts: 2,
      privateHiddenCount: 1,
    },
    categoryCounts: empty
      ? { campaigns: 0, landing_pages: 0, checkout: 0, email_klaviyo: 0, team_ops: 0, engineering: 0 }
      : { campaigns: 9, landing_pages: 6, checkout: 4, email_klaviyo: 3, team_ops: 3, engineering: 3 },
    alerts: empty
      ? []
      : [
          { level: "warning", title: "1 draft campaign in window", detail: "new-year-teaser is inside its schedule window but still a draft.", source: "Zenith CMS" },
          { level: "error", title: "Checkout sync is stale", detail: "Last successful sync was 7 hours ago. Re-check the session cookie.", source: "Amare Checkout" },
        ],
    sources: [
      src("pumble", "Pumble", "complete", false, "4 min ago", 1280),
      src("amare", "Amare Work", empty ? "missing" : "complete", true, empty ? null : "4 min ago", null),
      src("monday", "Monday.com", "complete", false, "19 min ago", 729),
      src("cms", "Zenith CMS", empty ? "error" : "complete", false, "19 min ago", 96, empty ? "HTTP 401 from /_emdash/api/content" : null),
      src("wordpress", "WordPress", empty ? "partial" : "complete", false, "19 min ago", 100),
      src("checkout", "Amare Checkout", "blocked", false, "7 hr ago", 426, "Session cookie expired. Sign in again on the Connections page to resume the always-on checkout sync."),
      src("klaviyo", "Klaviyo", "partial", false, "19 min ago", 226),
      src("gmail", "Gmail", empty ? "missing" : "complete", true, empty ? null : "12 hr ago", null),
      src("drive", "Google Drive", "missing", true, null, null),
    ],
    openAsks,
    answeredAsks,
    tasks,
    tasksHasMore: false,
    events,
    eventsHasMore: false,
    campaigns,
    splits: empty
      ? []
      : [
          { name: "Hydra checkout A vs B", status: "active", leader: "Variant B", leaderChanged: true, day: "2026-12-12", visitors: 4120, orders: 187, ordersDelta: 23 },
          { name: "Zenith Gold upsell placement test with a deliberately long name", status: "active", leader: "Control", leaderChanged: false, day: "2026-12-12", visitors: 2210, orders: 61, ordersDelta: 4 },
          { name: "Big Pack price anchor", status: "paused", leader: "", leaderChanged: false, day: "2026-12-11", visitors: 0, orders: 0, ordersDelta: 0 },
        ],
    calendarItems,
    activityByDay,
    ownerWorkload: empty
      ? []
      : [
          { owner: "Reinart Dela Cruz", tasks: 14, ready: 5, inProgress: 7, unknown: 2 },
          { owner: "Mika Santos", tasks: 11, ready: 7, inProgress: 3, unknown: 1 },
          { owner: "Maximiliano Bartholomew Villanueva-Santiago", tasks: 9, ready: 2, inProgress: 6, unknown: 1 },
          { owner: "Ana Cruz", tasks: 7, ready: 3, inProgress: 4, unknown: 0 },
          { owner: "Jo Reyes", tasks: 5, ready: 1, inProgress: 3, unknown: 1 },
          { owner: "Unassigned", tasks: 3, ready: 0, inProgress: 2, unknown: 1 },
        ],
    topicGroups: [],
    prefs: { roleView: "all", lang: "en", digestOptIn: false, digestChannel: "none", quietStartPh: "21:00", quietEndPh: "08:00" },
    identityStatus: { mondayLinked: true, pumbleLinked: true, googleLinked: false, unconfirmedTasksCount: 0, note: null },
    quietHoursActive: false,
    notifications: [],
    safeRecap: { audience: "Shared team (meeting-safe)", includedPrivateCount: 0, text: "Zenith Team Shift Recap" },
    savedViews: [],
    stats: {
      cmsPages: 96,
      cmsPublished: 71,
      cmsDrafts: 25,
      klaviyoCampaigns: 42,
      klaviyoLiveFlows: 9,
      wpChanged: 4,
      checkoutChangedPages: 2,
      checkoutChangedOffers: 1,
      mondayTotalItems: 729,
    },
    siteHealth: empty
      ? null
      : {
          generatedAt: "2026-12-12T09:19:00.000Z",
          generatedAtPh: ph(12, "5:19 PM"),
          stale: false,
          counts: { totalTargets: 18, checkedTargets: 18, passing: 16, warning: 1, failing: 1, blocked: 0, unchecked: 0, staleTargets: 0, openIncidents: 2, criticalIncidents: 1, incidentsShown: 1 },
          performance: { cmsMedianTtfbMs: 74, wpMedianTtfbMs: 412, pairedComparableCount: 2, pairedCmsMeanMs: 73.5, pairedWpMeanMs: 419, pairedDeltaPct: 82.5, cacheHitRatePct: 91, cacheStaleCount: 0, redirectedCount: 1 },
          incidents: [
            { incidentId: "inc_1", targetId: "cms:lp-1-scratch", url: "https://promo.tryzenith.ph/lp-1-scratch/", checkCode: "missing_checkout_cta", severity: "warning", status: "open", title: "lp-1-scratch: missing checkout cta", detail: "Active campaign page had no checkout links in initial HTML.", openedMs: Date.now() - 1200_000, openedPh: ph(12, "4:59 PM"), lastSeenPh: ph(12, "5:18 PM"), ackBy: null },
          ],
          targets: [
            { targetId: "cms:lp-1", source: "cms", slug: "lp-1", title: "lp-1 (Active campaign)", url: "https://promo.tryzenith.ph/lp-1/", kind: "landing_page", campaignSlug: "lp-1-1212-2026", verdict: "pass", httpStatus: 200, ttfbMs: 68, cacheStatus: "HIT", checkoutLinksCount: 3, brokenCheckoutCount: 0, trackingOk: true, checkedPh: ph(12, "5:18 PM"), checkedLabel: "1 min ago", checks: [] },
            { targetId: "wp:lp-1", source: "wordpress", slug: "lp-1", title: "Night Cream LP-1 (WordPress)", url: "https://lp.tryzenith.ph/lp-1/", kind: "landing_page", campaignSlug: "lp-1-1212-2026", verdict: "pass", httpStatus: 200, ttfbMs: 398, cacheStatus: "HIT", checkoutLinksCount: 3, brokenCheckoutCount: 0, trackingOk: true, checkedPh: ph(12, "5:15 PM"), checkedLabel: "4 min ago", checks: [] },
          ],
          migrations: {
            totalPairs: 5,
            pairedCount: 3,
            cmsOnlyCount: 2,
            readyCount: 0,
            readyOrVerified: 1,
            cutOver: 1,
            pairs: [
              { pairId: "pair:lp-1", slug: "lp-1", wpUrl: "https://lp.tryzenith.ph/lp-1/", cmsUrl: "https://promo.tryzenith.ph/lp-1/", wpTtfbMs: 398, cmsTtfbMs: 68, speedupPct: 82.9, speedComparable: true, speedNote: "Comparable (HIT, 20s apart)", wpCacheStatus: "HIT", cmsCacheStatus: "HIT", cmsRedirected: false, cmsFinalUrl: "https://promo.tryzenith.ph/lp-1/", observationGapSec: 20, wpCheckoutLinks: 3, cmsCheckoutLinks: 3, checkoutState: "match", trackingState: "match", stage: "mapped", trackingParity: true, checkoutParity: true, notes: "Review candidate" },
              { pairId: "pair:lp-1-8", slug: "lp-1-8", wpUrl: "https://lp.tryzenith.ph/lp-1-8/", cmsUrl: "https://promo.tryzenith.ph/lp-1-8/", wpTtfbMs: 440, cmsTtfbMs: 79, speedupPct: 82, speedComparable: true, speedNote: "Comparable (HIT, 15s apart)", wpCacheStatus: "HIT", cmsCacheStatus: "HIT", cmsRedirected: false, cmsFinalUrl: "https://promo.tryzenith.ph/lp-1-8/", observationGapSec: 15, wpCheckoutLinks: 2, cmsCheckoutLinks: 2, checkoutState: "match", trackingState: "match", stage: "verified", trackingParity: true, checkoutParity: true, notes: "" },
            ],
          },
        },
  };

  return { page: "monitor", brand, issuer, mcpUrl, user: admin, snapshot, flash: null, error: null };
}

export function devFixture(page: string | null): PortalData {
  switch (page) {
    case "monitor":
      return monitor(false);
    case "monitor-empty":
      return monitor(true);
    case "connections":
      return connections("personal");
    case "workspace":
      return connections("workspace");
    case "team":
      return connections("team");
    case "sms":
      return { ...connections("personal"), smsPending: true, reveal: null, flash: null };
    case "login":
      return { page: "login", brand, next: "/connections", firstDomain: "amaregroup.ph", email: "", error: null, info: null };
    case "login-error":
      return { page: "login", brand, next: "/connections", firstDomain: "amaregroup.ph", email: "sam.r@amaregroup.ph", error: "Invalid email or password.", info: null };
    case "signup":
      return { page: "signup", brand, next: "/connections", firstDomain: "amaregroup.ph", requireInvite: true, invitedMode: true, inviteToken: "inv_x", email: "mika.s@amaregroup.ph", name: "", error: null };
    case "reset":
      return { page: "reset", brand, token: "tok", email: "mika.s@amaregroup.ph", expiresPh: "Dec 12, 2026 10:11 AM PHT (GMT+8)", error: null };
    case "expired":
      return { page: "reset-expired", brand, adminContact: "sam.r@amaregroup.ph" };
    case "consent":
      return {
        page: "consent",
        brand,
        user: admin,
        handle: "h",
        clientName: "Claude",
        clientIcon: "claude",
        redirectHost: "claude.ai",
        allScopes: ["mcp:read", "mcp:write", "pumble:read", "pumble:write", "monday:read", "monday:write", "cms:write", "wordpress:write"],
        chosenScopes: ["mcp:read", "pumble:read", "monday:read"],
      };
    case "benchmarks":
      return benchmarks(false);
    case "benchmarks-guest":
      return benchmarks(true);
    default:
      return {
        page: "setup",
        brand,
        issuer,
        mcpUrl,
        user: admin,
        googleOAuthReady: true,
        liveCounts: { healthySources: 9, totalSources: 9, checkoutPages: 282, checkoutOffers: 144, cmsPages: 96, cmsActive: 4, klaviyoCampaigns: 226, mondayItems: 729, wpPages: 100 },
      };
  }
}
