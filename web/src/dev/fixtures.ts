// Dev-only sample bootstraps for `npm run dev:web` (?page=setup|benchmarks|benchmarks-guest|connections|team|login|signup|reset|expired|consent).
// Loaded behind import.meta.env.DEV, so production builds drop this module.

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

export function devFixture(page: string | null): PortalData {
  switch (page) {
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
      return { page: "setup", brand, issuer, mcpUrl, user: admin, googleOAuthReady: false };
  }
}
