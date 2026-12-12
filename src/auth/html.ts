import type { VaultSummary } from "../shared/vault.js";
import type { UserRecord } from "../shared/users.js";
import { formatPhTime, formatRelativeAge } from "../shared/timePh.js";
import { syncIsCurrent } from "../shared/syncScope.js";
import {
  PORTAL_DATA_ELEMENT_ID,
  SERVICE_CATALOG,
  type BenchmarksData,
  type ConnectedAppView,
  type ConnectionsData,
  type ConsentData,
  type GoogleAvailabilityView,
  type IconId,
  type LiveCountsView,
  type LiveSourceView,
  type LoginData,
  type MonitorData,
  type PageSpeedPageData,
  type PortalData,
  type PortalUser,
  type ResetData,
  type ResetExpiredData,
  type ServiceView,
  type SetupData,
  type SignupData,
  type SiteHealthPageData,
  type SyncRunHistoryView,
  type TeamAdoptionView,
} from "./portalData.js";
import type { MonitorSnapshot } from "./monitorData.js";
import type { SiteHealthSummary } from "../watchdog/types.js";

// Every page is the same document: fonts, /assets/portal.css, /assets/portal.js (served by
// Workers Static Assets from dist/web), and a JSON bootstrap the React portal renders from.
// Forms in the portal post natively to the same Worker routes as before.

export { ZENITH_ICON_SVG, ZENITH_WORDMARK_SVG } from "./brandMarks.js";

function esc(v: unknown): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);
const ESCAPED_LINE_SEPARATOR = String.fromCharCode(0x5c) + "u2028";
const ESCAPED_PARAGRAPH_SEPARATOR = String.fromCharCode(0x5c) + "u2029";

/** JSON that is safe inside a <script> element: no tag, entity, or line-separator breakouts. */
function safeJson(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .split(LINE_SEPARATOR).join(ESCAPED_LINE_SEPARATOR)
    .split(PARAGRAPH_SEPARATOR).join(ESCAPED_PARAGRAPH_SEPARATOR);
}

function initials(nameOrEmail: string): string {
  const base = String(nameOrEmail || "").split("@")[0].replace(/[._-]+/g, " ").trim();
  const parts = base.split(/\s+/).filter(Boolean);
  const out = parts.length >= 2 ? parts[0][0] + parts[1][0] : base.slice(0, 2);
  return (out || "?").toUpperCase();
}

function portalUser(u: UserRecord): PortalUser {
  return { name: u.name, email: u.email, initials: initials(u.name || u.email), role: u.role };
}

function firstDomainOf(allowedDomains: string): string {
  return allowedDomains.split(",")[0].trim();
}

/** Shown only when JavaScript is off. React replaces #root on mount. */
function noscriptFallback(title: string, extra = ""): string {
  return `<noscript><div style="max-width:420px;margin:12vh auto;padding:0 20px;font:14px/1.6 system-ui,sans-serif;color:#18181B">
    <p style="font-size:18px;font-weight:600;margin:0 0 8px">${esc(title)}</p>
    <p style="color:#71717A;margin:0 0 16px">This portal needs JavaScript. Turn it on and reload the page.</p>${extra}
  </div></noscript>`;
}

function pageShell(title: string, data: PortalData, fallback = ""): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="color-scheme" content="light">
  <title>${esc(title)}</title>
  <link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png?v=2">
  <link rel="icon" href="/favicon.ico?v=2" sizes="32x32">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png?v=2">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Geist:wght@400..700&family=Geist+Mono:wght@400..600&display=swap" rel="stylesheet" referrerpolicy="no-referrer">
  <link rel="stylesheet" href="/assets/portal.css">
  <script type="module" src="/assets/portal.js"></script>
</head>
<body>
  <div id="root">${fallback || noscriptFallback(title)}</div>
  <script id="${PORTAL_DATA_ELEMENT_ID}" type="application/json">${safeJson(data)}</script>
</body>
</html>`;
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Frame-Options": "DENY",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
    },
  });
}

export function renderLoginPage(opts: { brand: string; next: string; allowedDomains: string; email?: string; error?: string; info?: string }): Response {
  const data: LoginData = {
    page: "login",
    brand: opts.brand,
    next: opts.next,
    firstDomain: firstDomainOf(opts.allowedDomains),
    email: opts.email || "",
    error: opts.error || null,
    info: opts.info || null,
  };
  return pageShell(`Sign in | ${opts.brand} Cloud MCP`, data);
}

export function renderSignupPage(opts: {
  brand: string;
  next: string;
  allowedDomains: string;
  requireInvite: boolean;
  inviteToken?: string;
  email?: string;
  name?: string;
  error?: string;
}): Response {
  const data: SignupData = {
    page: "signup",
    brand: opts.brand,
    next: opts.next,
    firstDomain: firstDomainOf(opts.allowedDomains),
    requireInvite: opts.requireInvite,
    invitedMode: Boolean(opts.inviteToken && opts.email),
    inviteToken: opts.inviteToken || null,
    email: opts.email || "",
    name: opts.name || "",
    error: opts.error || null,
  };
  return pageShell(`Create account | ${opts.brand} Cloud MCP`, data);
}

export function renderResetPasswordPage(opts: {
  brand: string;
  token?: string;
  email?: string;
  expiresAt?: string;
  expired?: boolean;
  adminContact?: string;
  error?: string;
}): Response {
  if (opts.expired || !opts.token || !opts.email) {
    const data: ResetExpiredData = {
      page: "reset-expired",
      brand: opts.brand,
      adminContact: opts.adminContact || "a Zenith admin",
    };
    return pageShell(`Reset link expired | ${opts.brand} Cloud MCP`, data);
  }
  const data: ResetData = {
    page: "reset",
    brand: opts.brand,
    token: opts.token,
    email: opts.email,
    expiresPh: opts.expiresAt ? formatPhTime(opts.expiresAt) : null,
    error: opts.error || null,
  };
  return pageShell(`Reset password | ${opts.brand} Cloud MCP`, data);
}

function clientIconId(clientName: string): IconId | null {
  const n = clientName.toLowerCase();
  if (/chatgpt|openai/.test(n)) return "chatgpt";
  if (/claude|anthropic/.test(n)) return "claude";
  if (/codex|cursor|code|devin|opencode|t3/.test(n)) return "terminal";
  return null;
}

export function renderConsentPage(opts: {
  brand: string;
  mcpUrl: string;
  user: UserRecord;
  handle: string;
  clientName: string;
  redirectHost: string;
  requestedScopes: string[];
  allScopes: readonly string[];
  headers: Headers;
}): Response {
  const data: ConsentData = {
    page: "consent",
    brand: opts.brand,
    user: portalUser(opts.user),
    handle: opts.handle,
    clientName: opts.clientName,
    clientIcon: clientIconId(opts.clientName),
    redirectHost: opts.redirectHost,
    allScopes: [...opts.allScopes],
    chosenScopes: opts.requestedScopes.length ? [...opts.requestedScopes] : [...opts.allScopes],
  };
  const resp = pageShell(`Authorize ${opts.clientName} | ${opts.brand} Cloud MCP`, data);
  opts.headers.forEach((v, k) => resp.headers.append(k, v));
  return resp;
}

export function renderSetupWizardPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord | null;
  googleOAuthReady: boolean;
  liveCounts: LiveCountsView;
}): Response {
  const data: SetupData = {
    page: "setup",
    brand: opts.brand,
    issuer: opts.issuer,
    mcpUrl: opts.mcpUrl,
    user: opts.user ? portalUser(opts.user) : null,
    googleOAuthReady: opts.googleOAuthReady,
    liveCounts: opts.liveCounts,
  };
  return pageShell(`${opts.brand} Cloud MCP`, data);
}

type SyncStateLite = {
  source: string;
  status: string;
  lastSyncAt: string | null;
  newestAt: string | null;
  fetchedCount?: number | null;
  expectedCount?: number | null;
};

const LIVE_SOURCES: ReadonlyArray<{ source: string; name: string; icon: IconId; perTeammate?: boolean }> = [
  { source: "pumble", name: "Pumble", icon: "pumble" },
  { source: "monday", name: "Monday.com", icon: "monday" },
  { source: "cms", name: "Zenith CMS", icon: "zenith_cms" },
  { source: "wordpress", name: "WordPress", icon: "wordpress" },
  { source: "checkout", name: "Amare Checkout", icon: "checkout" },
  { source: "klaviyo", name: "Klaviyo", icon: "klaviyo_amare" },
  { source: "amare", name: "Amare Work", icon: "amare_work_web", perTeammate: true },
  { source: "gmail", name: "Gmail", icon: "google_workspace", perTeammate: true },
  { source: "drive", name: "Google Drive", icon: "google_workspace", perTeammate: true },
];

/** Public freshness rows. Per-teammate sources collapse their per-user rows (`gmail:<uid>`) into the freshest one. */
export function liveSources(states: SyncStateLite[], nowMs: number): LiveSourceView[] {
  return LIVE_SOURCES.map((def) => {
    const rows = states.filter((s) => s.source === def.source || (def.perTeammate && s.source.startsWith(`${def.source}:`)));
    const freshest = rows.reduce<SyncStateLite | undefined>(
      (best, s) => (!best || Date.parse(s.lastSyncAt || "") > Date.parse(best.lastSyncAt || "") ? s : best),
      undefined,
    );
    const ph = freshest?.lastSyncAt ? formatPhTime(freshest.lastSyncAt) : null;
    const ageMin = freshest?.lastSyncAt && Number.isFinite(Date.parse(freshest.lastSyncAt))
      ? Math.max(0, Math.round((nowMs - Date.parse(freshest.lastSyncAt)) / 60_000))
      : null;
    const isLive = Boolean(freshest && syncIsCurrent({ source: def.source, status: freshest.status, ageMinutes: ageMin }));
    return {
      source: def.source,
      name: def.name,
      icon: def.icon,
      status: !freshest ? "missing" : isLive ? "complete" : "partial",
      fetched: def.perTeammate ? null : freshest?.fetchedCount ?? null,
      expected: def.perTeammate ? null : freshest?.expectedCount ?? null,
      perTeammate: Boolean(def.perTeammate),
      lastSync: freshest?.lastSyncAt && ph ? { label: formatRelativeAge(freshest.lastSyncAt, nowMs) || ph, ph } : null,
    };
  });
}

export function renderBenchmarksPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord | null;
  syncStates: SyncStateLite[];
  nowMs?: number;
}): Response {
  const nowMs = opts.nowMs ?? Date.now();
  const data: BenchmarksData = {
    page: "benchmarks",
    brand: opts.brand,
    issuer: opts.issuer,
    mcpUrl: opts.mcpUrl,
    user: opts.user ? portalUser(opts.user) : null,
    sources: liveSources(opts.syncStates, nowMs),
    renderedPh: formatPhTime(nowMs) || "",
  };
  return pageShell(`Benchmarks | ${opts.brand} Cloud MCP`, data);
}

export function renderMonitorPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord;
  snapshot: MonitorSnapshot;
  flash?: string;
  error?: string;
}): Response {
  const data: MonitorData = {
    page: "monitor",
    brand: opts.brand,
    issuer: opts.issuer,
    mcpUrl: opts.mcpUrl,
    user: { ...portalUser(opts.user), id: opts.user.id },
    snapshot: opts.snapshot,
    flash: opts.flash || null,
    error: opts.error || null,
  };
  const title = opts.snapshot.scope === "personal" ? "My work" : "Live Monitor";
  return pageShell(`${title} | ${opts.brand} Cloud MCP`, data);
}

export function renderSiteHealthPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord;
  siteHealth: SiteHealthSummary | null;
  flash?: string;
  error?: string;
}): Response {
  const data: SiteHealthPageData = {
    page: "site-health",
    brand: opts.brand,
    issuer: opts.issuer,
    mcpUrl: opts.mcpUrl,
    user: { ...portalUser(opts.user), id: opts.user.id },
    siteHealth: opts.siteHealth,
    flash: opts.flash || null,
    error: opts.error || null,
  };
  return pageShell(`Website Health | ${opts.brand} Cloud MCP`, data);
}

export function renderPageSpeedPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  user: UserRecord;
  siteHealth: SiteHealthSummary | null;
  flash?: string;
  error?: string;
}): Response {
  const data: PageSpeedPageData = {
    page: "page-speed",
    brand: opts.brand,
    issuer: opts.issuer,
    mcpUrl: opts.mcpUrl,
    user: { ...portalUser(opts.user), id: opts.user.id },
    siteHealth: opts.siteHealth,
    flash: opts.flash || null,
    error: opts.error || null,
  };
  return pageShell(`Page Speed & Migration | ${opts.brand} Cloud MCP`, data);
}

type RevealItem = {
  kind: "token" | "reset_link" | "invite_link";
  label: string;
  value: string;
};

const KIND_LABELS: Record<string, string> = {
  oauth: "via OAuth",
  oauth2: "via OAuth",
  session_cookie: "via browser session",
  session_vault: "via browser sync",
  basic_auth: "via application password",
  api_token: "via API token",
  api_key: "via API key",
  pat: "via personal token",
  password: "via saved login",
  password_and_cookies: "via saved login",
  direct_token: "via session token",
};

function metaString(v: VaultSummary | undefined, key: string): string | undefined {
  const raw = v?.meta?.[key];
  return raw === undefined || raw === null || raw === "" ? undefined : String(raw);
}

export function renderConnectionsPage(opts: {
  brand: string;
  issuer: string;
  mcpUrl: string;
  wpUrl: string;
  cmsUrl: string;
  awUrl: string;
  checkoutUrl: string;
  pumbleWorkspaceId?: string;
  user: UserRecord;
  activeTab: "personal" | "workspace" | "team";
  editingScope: "personal" | "workspace";
  vault: VaultSummary[];
  tokens: Array<{ id: string; label: string; token_prefix: string; created_at: string; last_used_at: string | null; revoked_at: string | null }>;
  connectedApps?: ConnectedAppView[];
  teamUsers?: UserRecord[];
  teamActivityByEmail?: Record<string, { lastActiveIso: string | null; weeklyCalls: number }>;
  teamMilestonesByUserId?: Record<string, { firstConnectionAt: string | null; firstBriefAt: string | null }>;
  teamAdoption?: TeamAdoptionView | null;
  syncStates?: SyncStateLite[];
  syncHistory?: Array<{
    id: number;
    source: string;
    trigger_kind: string;
    actor: string;
    status: string;
    fetched_count: number | null;
    expected_count: number | null;
    feed_inserted: number;
    duration_ms: number;
    error_text: string | null;
    finished_at: string;
  }>;
  googleHistoryCounts?: { gmail: number; drive: number };
  googleOAuthReady: boolean;
  pumbleImportCode?: string;
  mondayImportCode?: string;
  smsPending?: boolean;
  revealItem?: RevealItem;
  flash?: string;
  error?: string;
}): Response {
  const byId = new Map(opts.vault.map((v) => [v.service, v]));
  const syncBySrc = new Map((opts.syncStates || []).map((s) => [s.source, s]));

  const pumbleBookmarklet = opts.pumbleImportCode
    ? "javascript:" +
      encodeURIComponent(
        `(function(){var m=location.pathname.match(/\\/workspace\\/([0-9a-f]+)/i);var ws=m?m[1]:"";var tok="",ref="",uid="";for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i)||"";var v=(localStorage.getItem(k)||"").replace(/^"|"$/g,"");if(/^(token|authtoken|auth_token|jwt)$/i.test(k)&&v.length>20)tok=v;if(/refresh/i.test(k)&&v.length>10)ref=v;if(/workspaceUserId|selfUserId/i.test(k)&&v.length>10)uid=v;}fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${opts.pumbleImportCode}",service:"pumble",workspaceId:ws,authToken:tok,refreshToken:ref,selfUserId:uid,cookieHeader:document.cookie})}).then(function(r){return r.json()}).then(function(d){alert(d.ok?"Pumble synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))}).catch(function(e){alert("Sync failed: "+e)})})();`,
      )
    : "";

  const mondayBookmarklet = opts.mondayImportCode
    ? "javascript:" +
      encodeURIComponent(
        `(function(){fetch("${opts.issuer}/api/me/session-import",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({code:"${opts.mondayImportCode}",service:"monday",cookieHeader:document.cookie})}).then(function(r){return r.json()}).then(function(d){alert(d.ok?"Monday session synced to Zenith Cloud MCP!":"Sync error: "+(d.error||"unknown"))}).catch(function(e){alert("Sync failed: "+e)})})();`,
      )
    : "";

  const catalog = opts.activeTab === "team" ? [] : SERVICE_CATALOG.filter((c) => !c.personalOnly || opts.editingScope === "personal");
  const services: ServiceView[] = catalog.map((c) => {
    const primary = byId.get(c.id);
    const v = c.id === "amare_work_web" && !primary?.connected ? byId.get("amare_work_oauth") : primary;
    const state: ServiceView["state"] =
      !v || !v.connected ? "missing" : v.scope === "workspace" && opts.editingScope === "personal" ? "shared" : "connected";

    let identity = "";
    if (v?.connected) {
      const who = metaString(v, "email") || metaString(v, "username") || metaString(v, "userName") || metaString(v, "workspaceId");
      identity = [who || "", KIND_LABELS[v.kind] || ""].filter(Boolean).join(" ");
    }

    let expiry: ServiceView["expiry"] = null;
    if (v?.expiresAt) {
      const days = Math.round((Date.parse(v.expiresAt) - Date.now()) / 86400_000);
      if (Number.isFinite(days)) {
        const ph = formatPhTime(v.expiresAt) || v.expiresAt;
        const expired = Date.parse(v.expiresAt) <= Date.now();
        const label = expired ? "Session date passed. Check login" : days < 1 ? "Expires within a day" : "Expires in about " + days + "d";
        expiry = { label, ph, warn: days <= 3, expired };
      }
    }

    let sync: ServiceView["sync"] = null;
    const s = c.syncSrc ? syncBySrc.get(c.syncSrc) : undefined;
    if (s && state !== "missing") {
      const ph = formatPhTime(s.lastSyncAt) || "No sync time recorded";
      sync = {
        prefix: c.syncSrc === "gmail" ? "Your Gmail sync" : c.syncSrc === "amare" && opts.editingScope === "personal" ? "Your sync" : "Team sync",
        label: formatRelativeAge(s.lastSyncAt) || ph,
        ph,
        failedStatus: s.status !== "complete" ? s.status : null,
      };
    }

    const prefill: ServiceView["prefill"] = {};
    if (c.id === "wordpress" || c.id === "github_amare") prefill.username = metaString(v, "username");
    if (c.id === "checkout") prefill.email = metaString(v, "email") || opts.user.email;

    return {
      id: c.id,
      name: c.name,
      blurb: c.blurb,
      state,
      identity,
      expiry,
      sync,
      ownScope: v?.scope === opts.editingScope,
      canDisconnect: Boolean(v?.connected && v.scope === opts.editingScope),
      prefill,
    };
  });

  const isAdmin = opts.user.role === "admin";
  const buildGoogleSlot = (srcKey: "gmail" | "drive", histCount: number) => {
    const row = syncBySrc.get(srcKey);
    const connected = Boolean(byId.get("google_workspace")?.connected);
    if (!row) {
      return {
        status: connected ? "pending" : histCount > 0 ? "historical_only" : "not_connected",
        label: null,
        ph: null,
        historicalOnly: !connected && histCount > 0,
      };
    }
    const ph = formatPhTime(row.lastSyncAt) || null;
    return {
      status: !connected && histCount > 0 ? "historical_only" : row.status,
      label: row.lastSyncAt ? formatRelativeAge(row.lastSyncAt) || ph : null,
      ph,
      historicalOnly: !connected && histCount > 0,
    };
  };
  const googleAvailability: GoogleAvailabilityView | null =
    opts.activeTab === "personal"
      ? {
          gmail: buildGoogleSlot("gmail", opts.googleHistoryCounts?.gmail || 0),
          drive: buildGoogleSlot("drive", opts.googleHistoryCounts?.drive || 0),
        }
      : null;
  const syncHistoryViews: SyncRunHistoryView[] = (opts.syncHistory || []).map((r) => {
    const ph = formatPhTime(r.finished_at) || r.finished_at;
    return {
      id: r.id,
      source: r.source,
      triggerKind: r.trigger_kind,
      actor: r.actor,
      status: r.status,
      fetchedCount: r.fetched_count,
      expectedCount: r.expected_count,
      feedInserted: r.feed_inserted,
      durationMs: r.duration_ms,
      errorText: r.error_text,
      finishedLabel: formatRelativeAge(r.finished_at) || ph,
      finishedPh: ph,
    };
  });
  const data: ConnectionsData = {
    page: "connections",
    brand: opts.brand,
    issuer: opts.issuer,
    mcpUrl: opts.mcpUrl,
    wpUrl: opts.wpUrl,
    awUrl: opts.awUrl,
    pumbleWorkspaceId: opts.pumbleWorkspaceId || "",
    user: { ...portalUser(opts.user), id: opts.user.id },
    activeTab: opts.activeTab,
    editingScope: opts.editingScope,
    googleOAuthReady: opts.googleOAuthReady,
    smsPending: Boolean(opts.smsPending),
    bookmarklets: { pumble: pumbleBookmarklet, monday: mondayBookmarklet },
    services,
    tokens: opts.tokens
      .filter((t) => !t.revoked_at)
      .map((t) => ({
        id: t.id,
        label: t.label,
        prefix: t.token_prefix,
        createdDate: t.created_at.slice(0, 10),
        lastUsed: t.last_used_at
          ? { label: formatRelativeAge(t.last_used_at) || t.last_used_at.slice(0, 10), ph: formatPhTime(t.last_used_at) || t.last_used_at }
          : null,
      })),
    connectedApps: opts.connectedApps || [],
    team:
      isAdmin && opts.teamUsers
        ? opts.teamUsers.map((u) => {
            const act = opts.teamActivityByEmail?.[u.email.toLowerCase()];
            const ms = opts.teamMilestonesByUserId?.[u.id];
            const lastIso = [act?.lastActiveIso, u.lastLoginAt].filter(Boolean).sort().at(-1) ?? null;
            return {
              id: u.id,
              name: u.name,
              email: u.email,
              initials: initials(u.name || u.email),
              role: u.role,
              status: u.status,
              isSelf: u.id === opts.user.id,
              lastActiveLabel: lastIso ? formatRelativeAge(lastIso) || lastIso.slice(0, 10) : null,
              lastActivePh: lastIso ? formatPhTime(lastIso) : null,
              weeklyCalls: act?.weeklyCalls ?? 0,
              firstConnectionDate: ms?.firstConnectionAt ? ms.firstConnectionAt.slice(0, 10) : null,
              firstBriefDate: ms?.firstBriefAt ? ms.firstBriefAt.slice(0, 10) : null,
            };
          })
        : null,
    teamAdoption: isAdmin ? (opts.teamAdoption ?? null) : null,
    googleAvailability,
    syncHistory: syncHistoryViews,
    reveal: opts.revealItem ? { kind: opts.revealItem.kind, label: opts.revealItem.label, value: opts.revealItem.value } : null,
    flash: opts.flash || null,
    error: opts.error || null,
  };

  const title = `Connections | ${opts.brand} Cloud MCP`;
  const bookmarkLinks = [
    pumbleBookmarklet ? `<p style="margin:0 0 8px"><a href="${esc(pumbleBookmarklet)}">Sync Pumble</a> (drag to your bookmarks bar)</p>` : "",
    mondayBookmarklet ? `<p style="margin:0 0 8px"><a href="${esc(mondayBookmarklet)}">Sync Monday</a> (drag to your bookmarks bar)</p>` : "",
  ].join("");
  return pageShell(title, data, noscriptFallback(title, bookmarkLinks));
}
