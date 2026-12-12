// Bootstrap contract between the auth Worker (src/auth/html.ts) and the React portal (web/src).
// The Worker serializes one PortalData object into #zenith-portal-data. The portal renders it.

import type { ServiceId } from "../shared/vault.js";
import { BRIEF_SPEEDUP } from "./benchmarks.js";
import type { MonitorSnapshot } from "./monitorData.js";
import type { SiteHealthSummary } from "../watchdog/types.js";

export const BENCH = {
  briefWarmMs: "41 ms",
  searchWarmMs: "40 ms",
  briefSpeedup: BRIEF_SPEEDUP,
  tokensPerBrief: "2,218",
  legacyTokens: "40,000+",
  legacySeconds: "90+ sec",
  checkoutPages: "282",
  checkoutOffers: "144",
  checkoutSplitTests: "3",
  cmsPages: "96",
  cmsActive: "4",
  klaviyoCampaigns: "226",
  klaviyoFlows: "20",
  klaviyoLists: "13",
  klaviyoSegments: "45",
  mondayItems: "729",
  wpPages: "100",
} as const;

export type IconId = ServiceId | "chatgpt" | "claude" | "terminal";

export type VaultScope = "personal" | "workspace";
export type ConnectionsTab = "personal" | "workspace" | "team";

export interface PortalUser {
  name: string;
  email: string;
  initials: string;
  role: "admin" | "member";
}

export interface ServiceCatalogEntry {
  id: ServiceId;
  name: string;
  blurb: string;
  syncSrc?: string;
  personalOnly?: boolean;
}

/** Connections page rows, in display order. */
export const SERVICE_CATALOG: readonly ServiceCatalogEntry[] = [
  { id: "zenith_cms", name: "Zenith CMS", syncSrc: "cms", blurb: "Use team access to read pages and campaigns. Sign in to publish as yourself." },
  { id: "amare_work_web", name: "Amare Work", syncSrc: "amare", blurb: "Hosted SMS login with automatic 30-day OAuth renewal." },
  { id: "monday", name: "Monday.com", syncSrc: "monday", blurb: "Sign in with your normal Monday email and password, or use the 1-click bookmark if you sign in with Google." },
  { id: "pumble", name: "Pumble", syncSrc: "pumble", blurb: "No workspace owner permissions needed. Sync your own signed-in Pumble tab with one bookmark click." },
  { id: "google_workspace", name: "Google Workspace", syncSrc: "gmail", personalOnly: true, blurb: "1-click Google sign-in for your private Gmail and Google Drive. Only you can see your inbox and files." },
  { id: "wordpress", name: "WordPress", syncSrc: "wordpress", blurb: "Use team access to read published pages. Sign in to publish edits." },
  { id: "checkout", name: "Amare Checkout", syncSrc: "checkout", blurb: "Use team access to review pages, offers and split tests. Sign in to edit offers or prices." },
  { id: "klaviyo_amare", name: "Klaviyo", syncSrc: "klaviyo", blurb: "Use team access to review campaigns, flows and audiences. Save a private API key to edit them." },
  { id: "github_amare", name: "GitHub", blurb: "Personal fine-grained token for repo, PR, and workflow tools." },
];

export interface TimeLabel {
  /** Short relative label, e.g. "12 min ago". */
  label: string;
  /** Exact Philippine time, e.g. "Dec 12, 2026 3:44 AM PHT (GMT+8)". */
  ph: string;
}

export interface ServiceView {
  id: ServiceId;
  name: string;
  blurb: string;
  state: "connected" | "shared" | "missing";
  /** e.g. "neil.d@amaregroup.ph via OAuth" */
  identity: string;
  expiry: (TimeLabel & { warn: boolean; expired?: boolean }) | null;
  sync: (TimeLabel & { prefix: string; failedStatus: string | null }) | null;
  /** True when the saved credential lives in the vault scope being edited. */
  ownScope: boolean;
  canDisconnect: boolean;
  prefill: { username?: string; email?: string };
}

export interface TokenView {
  id: string;
  label: string;
  prefix: string;
  createdDate: string;
  lastUsed: TimeLabel | null;
}

export interface TeamMemberView {
  id: string;
  name: string;
  email: string;
  initials: string;
  role: "admin" | "member";
  status: "active" | "disabled";
  isSelf: boolean;
  lastActiveLabel?: string | null;
  lastActivePh?: string | null;
  weeklyCalls?: number;
  firstConnectionDate?: string | null;
  firstBriefDate?: string | null;
}

export interface ConnectedAppView {
  grantId: string;
  clientId: string;
  name: string;
  icon: IconId | null;
  accessMode: "full" | "readonly" | "custom";
  createdDate: string;
}

export interface TeamAdoptionView {
  activeThisWeek: number;
  totalActiveMembers: number;
  weeklyToolCalls: number;
  connectedMembers: number;
  firstBriefMembers: number;
}

export interface SyncRunHistoryView {
  id: number;
  source: string;
  triggerKind: string;
  actor: string;
  status: string;
  fetchedCount: number | null;
  expectedCount: number | null;
  feedInserted: number;
  durationMs: number;
  errorText: string | null;
  finishedLabel: string;
  finishedPh: string;
}

export interface GoogleAvailabilityView {
  gmail: { status: string; label: string | null; ph: string | null; historicalOnly: boolean };
  drive: { status: string; label: string | null; ph: string | null; historicalOnly: boolean };
}

export interface LiveCountsView {
  healthySources: number;
  totalSources: number;
  checkoutPages: number | null;
  checkoutOffers: number | null;
  cmsPages: number | null;
  cmsActive: number | null;
  klaviyoCampaigns: number | null;
  mondayItems: number | null;
  wpPages: number | null;
}

export interface RevealView {
  kind: "token" | "reset_link" | "invite_link";
  label: string;
  value: string;
}

interface PageBase {
  brand: string;
}

export interface LoginData extends PageBase {
  page: "login";
  next: string;
  firstDomain: string;
  email: string;
  error: string | null;
  info: string | null;
}

export interface SignupData extends PageBase {
  page: "signup";
  next: string;
  firstDomain: string;
  requireInvite: boolean;
  invitedMode: boolean;
  inviteToken: string | null;
  email: string;
  name: string;
  error: string | null;
}

export interface ResetData extends PageBase {
  page: "reset";
  token: string;
  email: string;
  expiresPh: string | null;
  error: string | null;
}

export interface ResetExpiredData extends PageBase {
  page: "reset-expired";
  adminContact: string;
}

export interface ConsentData extends PageBase {
  page: "consent";
  user: PortalUser;
  handle: string;
  clientName: string;
  clientIcon: IconId | null;
  redirectHost: string;
  allScopes: string[];
  chosenScopes: string[];
}

export interface SetupData extends PageBase {
  page: "setup";
  issuer: string;
  mcpUrl: string;
  user: PortalUser | null;
  googleOAuthReady: boolean;
  liveCounts: LiveCountsView;
}

export interface ConnectionsData extends PageBase {
  page: "connections";
  issuer: string;
  mcpUrl: string;
  wpUrl: string;
  awUrl: string;
  pumbleWorkspaceId: string;
  user: PortalUser & { id: string };
  activeTab: ConnectionsTab;
  editingScope: VaultScope;
  googleOAuthReady: boolean;
  smsPending: boolean;
  bookmarklets: { pumble: string; monday: string };
  services: ServiceView[];
  tokens: TokenView[];
  connectedApps: ConnectedAppView[];
  team: TeamMemberView[] | null;
  teamAdoption: TeamAdoptionView | null;
  googleAvailability?: GoogleAvailabilityView | null;
  syncHistory?: SyncRunHistoryView[];
  reveal: RevealView | null;
  flash: string | null;
  error: string | null;
}

/** One row of the public live freshness strip. Never carries user ids, emails, or error text. */
export interface LiveSourceView {
  source: string;
  name: string;
  icon: IconId;
  status: "complete" | "partial" | "missing";
  fetched: number | null;
  expected: number | null;
  /** Amare Work, Gmail, and Drive sync per teammate, so the public page shows freshness only. */
  perTeammate: boolean;
  lastSync: TimeLabel | null;
}

export interface BenchmarksData extends PageBase {
  page: "benchmarks";
  issuer: string;
  mcpUrl: string;
  user: PortalUser | null;
  sources: LiveSourceView[];
  /** Philippine time this page was rendered, e.g. "Dec 12, 2026 5:19 PM PHT (GMT+8)". */
  renderedPh: string;
}

export interface MonitorData extends PageBase {
  page: "monitor";
  issuer: string;
  mcpUrl: string;
  user: PortalUser & { id: string };
  snapshot: MonitorSnapshot;
  flash: string | null;
  error: string | null;
}

export interface SiteHealthPageData extends PageBase {
  page: "site-health";
  issuer: string;
  mcpUrl: string;
  user: PortalUser & { id: string };
  siteHealth: SiteHealthSummary | null;
  flash: string | null;
  error: string | null;
}

export interface PageSpeedPageData extends PageBase {
  page: "page-speed";
  issuer: string;
  mcpUrl: string;
  user: PortalUser & { id: string };
  siteHealth: SiteHealthSummary | null;
  flash: string | null;
  error: string | null;
}

export type PortalData =
  | LoginData
  | SignupData
  | ResetData
  | ResetExpiredData
  | ConsentData
  | SetupData
  | ConnectionsData
  | BenchmarksData
  | MonitorData
  | SiteHealthPageData
  | PageSpeedPageData;

export const PORTAL_DATA_ELEMENT_ID = "zenith-portal-data";
