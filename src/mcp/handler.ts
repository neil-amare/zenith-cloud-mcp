import { hasScope } from "../shared/scopes.js";
import { syncIsCurrent, visibleSyncStates } from "../shared/syncScope.js";
import { z } from "zod";
import { AmareWorkConnector } from "../connectors/amareWork.js";
import { CheckoutConnector } from "../connectors/checkout.js";
import { CloudflareConnector } from "../connectors/cloudflare.js";
import { ComposioConnector } from "../connectors/composio.js";
import { GitHubAmareConnector } from "../connectors/githubAmare.js";
import { GoogleDirectConnector } from "../connectors/googleDirect.js";
import { KlaviyoConnector } from "../connectors/klaviyo.js";
import { MondayConnector } from "../connectors/monday.js";
import { PumbleConnector } from "../connectors/pumble.js";
import { WordPressConnector } from "../connectors/wordpress.js";
import { ZenithCmsConnector } from "../connectors/zenithCms.js";
import { getLocalFtsGeneration, listAllSyncStates } from "../shared/intelligence.js";
import { ALL_SYNC_SOURCES, rebuildCloudDigest, runSyncSources, type SyncEngineDeps, type SyncSourceName } from "../shared/syncEngine.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { listVaultSummaries, preloadAllCredentials } from "../shared/vault.js";
import { registerAmareOpsTools } from "./tools/amareOps.js";
import { registerAmareWorkTools } from "./tools/amareWork.js";
import { registerCheckoutTools } from "./tools/checkout.js";
import { registerComposioTools } from "./tools/composio.js";
import { registerIntelligenceTools } from "./tools/intelligence.js";
import { registerMondayTools, registerPumbleTools } from "./tools/pumbleAndMonday.js";
import { buildToolsListResultJson, createDirectRegistry, executeDirectTool, type DirectToolEntry, type ToolRegistrar } from "./tools/registrar.js";
import { registerSiteHealthTools, type WatchdogRpc } from "./tools/siteHealth.js";
import { registerWordPressAndCmsTools } from "./tools/wpCmsBrowser.js";

export const GATEWAY_VERSION = "1.1.0";

export interface ActorContext {
  userId: string;
  actor: string;
  email?: string;
  role: "admin" | "member";
  scopes?: string[];
}

export interface GatewayDepsEnv {
  BRAND_NAME?: string;
  AUTH_SERVER_URL: string;
  MCP_SERVER_URL: string;
  ALERT_EMAIL?: string;
  WORDPRESS_BASE_URL: string;
  ZENITH_CMS_URL: string;
  AMARE_WORK_BASE_URL: string;
  AMARE_CHECKOUT_URL: string;
  AMARE_CHECKOUT_BRAND: string;
  MONDAY_BASE_URL: string;
  PUMBLE_API_BASE_URL: string;
  PUMBLE_WORKSPACE_ID?: string;
  ALLOW_SHARED_KLAVIYO_WRITE?: string;
  DB: D1Database;
  CACHE_KV?: KVNamespace;
  ARTIFACTS: R2Bucket;
  BROWSER?: Fetcher;
  SYNC_COORDINATOR?: DurableObjectNamespace;
  WATCHDOG?: WatchdogRpc;
  VAULT_KEY: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  COMPOSIO_API_KEY?: string;
}

type CachedDirectState = {
  envRef: GatewayDepsEnv;
  tools: Map<string, DirectToolEntry>;
  listJson?: string;
};

// Per-user registry cache (bounded LRU of 32 users) so User A and User B never share actor-bound connectors
const cachedDirectByUser = new Map<string, CachedDirectState>();
const DIRECT_REGISTRY_MAX = 32;

const HOT_L1_READ_TOOLS = new Set([
  "zenith_latest_brief",
  "zenith_search_all",
  "pumble_search",
  "monday_search",
  "pumble_list_channels",
  "pumble_list_people",
  "monday_list_boards",
  "composio_list_accounts",
  "gateway_status",
]);
const SEARCH_L1_TOOLS = new Set(["zenith_search_all", "pumble_search", "monday_search"]);
const L1_TOOL_CACHE_TTL_MS = 15_000;
const L1_SEARCH_CACHE_TTL_MS = 30_000;
const L1_SWR_GRACE_MS = 45_000;
const L1_MAX_ENTRIES = 128;
type L1Entry = { expiresAtMs: number; staleUntilMs: number; service: string; gen: number; resultJson: string };
const l1ToolResultCache = new Map<string, L1Entry>();
const inflightToolCalls = new Map<string, { promise: Promise<{ resultJson: string; isError: boolean }>; startedAt: number; gen: number }>();
const preloadedUserKeys = new Map<string, number>();
let l1CacheGen = 0;
let cachedSearchVersion: { expiresAtMs: number; value: string } | null = null;
const SUPPORTED_MCP_VERSIONS = new Set(["2025-06-18", "2025-03-26", "2024-11-05"]);

type JsonRpcReq = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

function canonicalJson(val: unknown): string {
  if (val === null || val === undefined || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return "[" + val.map(canonicalJson).join(",") + "]";
  const obj = val as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

function evictL1ByService(service: string): void {
  l1CacheGen++;
  for (const [key, entry] of l1ToolResultCache.entries()) {
    if (entry.service === service || entry.service === "intelligence" || entry.service === "gateway") {
      l1ToolResultCache.delete(key);
    }
  }
}

export function invalidateMcpReadCaches(): void {
  l1CacheGen++;
  cachedSearchVersion = null;
  l1ToolResultCache.clear();
}

export function resetMcpHandlerCaches(): void {
  cachedDirectByUser.clear();
  preloadedUserKeys.clear();
  inflightToolCalls.clear();
  invalidateMcpReadCaches();
}

function putL1Entry(key: string, entry: L1Entry): void {
  if (l1ToolResultCache.size >= L1_MAX_ENTRIES) {
    const oldest = l1ToolResultCache.keys().next().value;
    if (oldest !== undefined) l1ToolResultCache.delete(oldest);
  }
  l1ToolResultCache.set(key, entry);
}

function coalesceToolCall(
  key: string,
  gen: number,
  run: () => Promise<{ resultJson: string; isError: boolean }>,
): Promise<{ resultJson: string; isError: boolean }> {
  const existing = inflightToolCalls.get(key);
  if (existing && existing.gen === gen && Date.now() - existing.startedAt < 15_000) return existing.promise;
  const entry: { promise: Promise<{ resultJson: string; isError: boolean }>; startedAt: number; gen: number } = {
    startedAt: Date.now(),
    gen,
    promise: Promise.resolve({ resultJson: "", isError: true }),
  };
  entry.promise = run().finally(() => {
    if (inflightToolCalls.get(key) === entry) inflightToolCalls.delete(key);
  });
  inflightToolCalls.set(key, entry);
  return entry.promise;
}

function responseHasSoftErrors(result: { content: Array<{ type: "text"; text: string }>; isError?: true }): boolean {
  if (result.isError) return true;
  const text = result.content?.[0]?.text;
  if (!text || (text.length > 100_000 && !text.includes('"complete"'))) return false;
  try {
    const parsed = JSON.parse(text) as { errors?: Record<string, unknown>; complete?: boolean };
    if (parsed?.errors && typeof parsed.errors === "object" && Object.keys(parsed.errors).length > 0) return true;
    if (parsed?.complete === false) return true;
  } catch {
    // Non-JSON text payload
  }
  return false;
}

async function readSearchVersion(kv?: KVNamespace): Promise<string> {
  if (!kv) return "0";
  const now = Date.now();
  if (cachedSearchVersion && cachedSearchVersion.expiresAtMs > now) return cachedSearchVersion.value;
  const val = (await kv.get("search:version").catch(() => null)) || "0";
  cachedSearchVersion = { expiresAtMs: now + 5_000, value: val };
  return val;
}

export function createEngineDeps(env: GatewayDepsEnv, userId: string = WORKSPACE_USER_ID): SyncEngineDeps {
  const allowSharedKlaviyoWrite = String(env.ALLOW_SHARED_KLAVIYO_WRITE || "").toLowerCase() === "true";
  return {
    db: env.DB,
    artifacts: env.ARTIFACTS,
    kv: env.CACHE_KV,
    ownerUserId: userId,
    pumble: new PumbleConnector(env.DB, env.VAULT_KEY, env.PUMBLE_API_BASE_URL, env.BROWSER, userId, env.AUTH_SERVER_URL),
    monday: new MondayConnector(env.DB, env.VAULT_KEY, env.MONDAY_BASE_URL, env.BROWSER, userId, env.AUTH_SERVER_URL),
    amare: new AmareWorkConnector(env.DB, env.VAULT_KEY, env.AMARE_WORK_BASE_URL, env.CACHE_KV, userId, env.AUTH_SERVER_URL),
    wp: new WordPressConnector(env.DB, env.VAULT_KEY, env.WORDPRESS_BASE_URL, userId, env.AUTH_SERVER_URL, env.CACHE_KV),
    checkout: new CheckoutConnector(env.DB, env.VAULT_KEY, env.BROWSER, env.AMARE_CHECKOUT_URL, env.AMARE_CHECKOUT_BRAND, userId, env.AUTH_SERVER_URL),
    cms: new ZenithCmsConnector(env.DB, env.VAULT_KEY, env.ZENITH_CMS_URL, env.CACHE_KV, userId, env.AUTH_SERVER_URL),
    klaviyo: new KlaviyoConnector(env.DB, env.VAULT_KEY, userId, allowSharedKlaviyoWrite, env.AUTH_SERVER_URL, env.CACHE_KV),
    composio: new ComposioConnector(env.COMPOSIO_API_KEY, env.CACHE_KV),
    googleDirect: new GoogleDirectConnector(env.DB, env.VAULT_KEY, env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, userId, env.AUTH_SERVER_URL, env.COMPOSIO_API_KEY),
  };
}

function compactSyncResultForResponse(res: unknown): unknown {
  if (!res || typeof res !== "object" || Array.isArray(res)) return res;
  const copy: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(res as Record<string, unknown>)) {
    if (k === "pagesRows" || k === "offersRows" || k === "messageIds" || k === "newMessages" || k === "newFiles" || k === "newPosts" || k === "recentCampaigns" || k === "flows" || k === "boardCoverage") {
      if (Array.isArray(v)) copy[`${k}PreviewCount`] = v.length;
      continue;
    }
    copy[k] = v;
  }
  return copy;
}

const ONBOARDING_PROMPT_META = {
  name: "setup_my_zenith_workspace",
  title: "Set up my Zenith Cloud MCP workspace",
  description: "Zero-Bitwarden step-by-step interactive onboarding interview that checks what is connected, detects old local MCPs (if any), asks everything in one batch, automates setup, and verifies live.",
};

const ONBOARDING_PROMPT_MESSAGES = [
  {
    role: "user",
    content: {
      type: "text",
      text: [
        "Help me set up Zenith Cloud MCP step by step for my role on the Zenith team.",
        "Rules: Do NOT assume I have Bitwarden, any password manager CLI, or admin/owner permissions on Monday or Pumble. Never ask me to paste passwords in chat. Point me to the hosted portal buttons instead.",
        "Step 1: Call zenith_onboarding_guide right now to inspect what is already connected for me (shared reads vs my personal logins). If you have local shell access, also detect whether I have any legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) on this machine without changing files yet.",
        "Step 2: Ask me in ONE short interactive batch of multiple-choice questions:",
        "  - My role on the Zenith team (Marketing/Copy, Media Buying/Funnel Ops, Design, Engineering, or Leadership)",
        "  - Which AI apps I use (ChatGPT web, Claude web/Desktop, Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code)",
        "  - Whether I want shared company reads only (already ready) OR also want to connect my personal logins (Zenith CMS 1-click OAuth, Amare Work 1-click SMS, Monday hosted login/sync, Pumble 1-click bookmark sync, Google Workspace, WordPress)",
        "  - Whether to cut over and remove old legacy local MCP servers + old local browser folders (or do a fresh install if none exist).",
        "Step 3: Automate every local config edit for me (creating backups and never printing tokens), guide me step by step through only the hosted portal links I picked, and finish by running gateway_status and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8) to prove everything works.",
      ].join("\n"),
    },
  },
];

function registerAllGatewayTools(reg: ToolRegistrar, env: GatewayDepsEnv, ctxActor: ActorContext) {
  const deps = createEngineDeps(env, ctxActor.userId);
  const cf = new CloudflareConnector(env.DB, env.VAULT_KEY, ctxActor.userId, env.CACHE_KV);
  const ghAmare = new GitHubAmareConnector(env.DB, env.VAULT_KEY, ctxActor.userId, env.CACHE_KV);
  const googleDirect = deps.googleDirect!;

  reg(
    "zenith_onboarding_guide",
    "gateway",
    "Inspect what is already connected for the current teammate (shared reads vs personal logins), return exact hosted portal links, zero-Bitwarden step-by-step playbook, legacy MCP cutover checklist, and a ready-to-ask interactive batch of questions so any AI agent can fully onboard its owner.",
    {},
    async () => {
      const [vault, syncStates] = await Promise.all([
        listVaultSummaries(env.DB, ctxActor.userId),
        listAllSyncStates(env.DB),
      ]);
      const sharedReady = vault.filter((v) => v.connected && v.scope === "workspace").map((v) => v.service);
      const personalReady = vault.filter((v) => v.connected && v.scope === "personal").map((v) => v.service);
      const missingPersonal = vault
        .filter((v) => v.scope !== "personal" && !v.service.startsWith("cloudflare_") && v.service !== "amare_work_oauth")
        .filter((v) => v.service !== "amare_work_web" || !personalReady.includes("amare_work_oauth"))
        .map((v) => v.service);
      const healthySources = visibleSyncStates(syncStates, ctxActor.userId).filter(syncIsCurrent).map((s) => s.source);
      return {
        user: { userId: ctxActor.userId, email: ctxActor.email ?? null, role: ctxActor.role },
        agentRules: {
          noPasswordManagerAssumed: "Never assume the user has Bitwarden, 1Password CLI, or any local secret store. Guide them to sign in directly on the hosted /connections page.",
          neverAskPasswordsInChat: "Never ask the user to type passwords or API keys into chat if a hosted login/OAuth/SMS/bookmark sync button exists on /connections.",
          alwaysUsePhilippineTime: "Always show timestamps in Philippine time (Asia/Manila, GMT+8) using *PH fields.",
          automateConfigCutover: "If you have local filesystem/shell access, detect legacy local MCP configs first, ask confirmation in one batch, then configure only selected clients with --clients and use --keep-legacy unless the user approved removal.",
        },
        urls: {
          setupWizard: `${env.AUTH_SERVER_URL}/setup`,
          signupPage: `${env.AUTH_SERVER_URL}/signup`,
          connectionsPortal: `${env.AUTH_SERVER_URL}/connections`,
          installerScript: `${env.AUTH_SERVER_URL}/install.mjs`,
          mcpEndpoint: env.MCP_SERVER_URL,
        },
        sharedReadsReady: sharedReady,
        personalAccountsConnected: personalReady,
        optionalPersonalToConnect: missingPersonal,
        healthySyncedSources: healthySources,
        serviceConnectionMethods: {
          zenith_cms: `Open ${env.AUTH_SERVER_URL}/connections and click 'Sign in with Zenith CMS' (1-click OAuth, works for any editor).`,
          amare_work: `Open ${env.AUTH_SERVER_URL}/connections -> Amare Work -> enter your Amare Work email/password, click '1. Send SMS code', then enter the 6-digit SMS code.`,
          monday: `Open ${env.AUTH_SERVER_URL}/connections -> Monday.com -> sign in with email/password OR drag 'Sync Monday Session' to bookmarks if you use Google Sign-In.`,
          pumble: `Open ${env.AUTH_SERVER_URL}/connections -> Pumble -> drag 'Drag to bookmarks: Sync Pumble' to your bookmarks bar, open app.pumble.com, and click it once (no owner permissions needed).`,
          google_workspace: `Open ${env.AUTH_SERVER_URL}/connections -> Google Workspace -> click 'Sign in with Google'.`,
          wordpress: `Open ${env.AUTH_SERVER_URL}/connections -> WordPress -> follow the 30-second Application Password link.`,
          checkout: "Use team access for pages, offers and split tests. Connect your own Checkout Admin login only if you edit offers/prices.",
          klaviyo: "Use team access for campaigns, flows, lists and segments. Connect a private API key only if you make edits.",
        },
        legacyLocalMcpCutover: {
          legacyServerNamesToDetect: ["pumble", "pumble-reader", "monday", "monday-reader", "checkout", "checkout-reader", "wordpress", "wordpress-reader", "amare-work", "amare-work-mcp"],
          legacyProfileFolders: {
            windows: ["%LOCALAPPDATA%/zenith-pumble", "%LOCALAPPDATA%/zenith-monday", "%LOCALAPPDATA%/zenith-checkout", "%LOCALAPPDATA%/zenith-amare-work"],
            macosOrLinux: ["~/.local/share/zenith-pumble", "~/.local/share/zenith-monday", "~/.local/share/zenith-checkout", "~/.local/share/zenith-amare-work"],
          },
          freshInstallBehavior: "If no legacy local MCPs exist on the user's machine (or they only use ChatGPT/Claude web), skip cutover cleanly and simply verify zenith_latest_brief.",
        },
        recommendedQuestionsToAskUser: [
          {
            id: "role_and_tools",
            question: "Which AI tools do you use day to day?",
            options: ["ChatGPT web / Claude web / Claude Desktop (no coding CLI)", "Codex / Claude Code / Cursor / Devin / OpenCode / T3 Code", "Both web AI and coding agents"],
          },
          {
            id: "personal_logins",
            question: "Shared Zenith company reads already work right now. Do you also want to connect your own logins for private DMs/inbox or making edits under your name?",
            options: ["Yes, walk me through connecting my personal logins (Recommended)", "No, shared Zenith reads are enough for now"],
          },
          {
            id: "legacy_cutover",
            question: "Should I cut over any old local Zenith MCP servers on this computer to Zenith Cloud MCP and clean up old local browser folders?",
            options: ["Yes, replace legacy local MCPs and clean up old folders (Recommended)", "Add Zenith Cloud MCP alongside existing setup (keep old configs)", "Fresh setup / web client only (no legacy MCPs)"],
          },
        ],
        quickStartCommands: {
          catchUp: "Call zenith_latest_brief({ hours: 24 })",
          team: "Call zenith_latest_brief({ view: 'team' })",
          personal: "Call zenith_latest_brief({ view: 'personal' })",
          sites: "Call zenith_latest_brief({ view: 'sites' })",
          pageHealth: "Call zenith_site_health({ includeTargets: false })",
          searchAll: "Call zenith_search_all({ query: '...' })",
          verifyAccuracy: "Call zenith_sync_verify({})",
        },
      };
    },
    true,
  );

  reg("google_direct_gmail_search", "gmail", "Search your connected Google Workspace Gmail directly via official Google OAuth (no third-party middleware).", {
    query: z.string(),
    maxResults: z.number().int().min(1).max(50).optional(),
  }, async ({ query, maxResults }) => {
    const qs = new URLSearchParams({ q: query, maxResults: String(maxResults ?? 15) });
    const list = (await googleDirect.api(`https://gmail.googleapis.com/gmail/v1/users/me/messages?${qs}`)) as { messages?: Array<{ id: string }> };
    const ids = (list.messages || []).slice(0, maxResults ?? 15);
    const details = await Promise.all(
      ids.map(async (m) => {
        const msg = (await googleDirect.api(`https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`)) as {
          id: string;
          threadId: string;
          snippet?: string;
          internalDate?: string;
          payload?: { headers?: Array<{ name: string; value: string }> };
        };
        const hdr = (n: string) => msg.payload?.headers?.find((h) => h.name.toLowerCase() === n)?.value || "";
        return { id: msg.id, threadId: msg.threadId, from: hdr("from"), subject: hdr("subject"), ts: msg.internalDate ? Number(msg.internalDate) : undefined, snippet: msg.snippet || "" };
      }),
    );
    return { count: details.length, messages: details };
  }, true);

  reg("google_direct_drive_search", "drive", "Search your connected Google Drive directly via official Google OAuth (no third-party middleware).", {
    query: z.string(),
    limit: z.number().int().min(1).max(50).optional(),
  }, async ({ query, limit }) => {
    const safe = query.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const qs = new URLSearchParams({
      q: `(name contains '${safe}' or fullText contains '${safe}') and trashed = false`,
      pageSize: String(limit ?? 20),
      includeItemsFromAllDrives: "true",
      supportsAllDrives: "true",
      corpora: "allDrives",
      fields: "files(id,name,mimeType,modifiedTime,webViewLink)",
    });
    const res = (await googleDirect.api(`https://www.googleapis.com/drive/v3/files?${qs}`)) as { files?: unknown[] };
    return { count: res.files?.length ?? 0, files: res.files || [] };
  }, true);

  reg("gateway_status", "gateway", "Compact health and connection status across every cloud service, vault entry, and always-on sync watermark. Always report times in Philippine time (Asia/Manila, GMT+8) using *PH fields.", {}, async () => {
    const [vault, syncStates, pSt, mSt, cSt, wSt, awSt, cmsSt] = await Promise.allSettled([
      listVaultSummaries(env.DB, ctxActor.userId),
      listAllSyncStates(env.DB),
      deps.pumble.status(),
      deps.monday.status(),
      deps.checkout.status(),
      deps.wp.status(),
      deps.amare.status(),
      deps.cms.status(),
    ]);
    return {
      ok: [vault, syncStates, pSt, mSt, cSt, wSt, awSt, cmsSt].every((result) => result.status === "fulfilled"),
      version: GATEWAY_VERSION,
      actor: ctxActor.actor,
      userId: ctxActor.userId,
      email: ctxActor.email ?? null,
      role: ctxActor.role,
      fullAccess: hasScope(ctxActor.scopes ?? [], "mcp:full"),
      multiUser: true,
      alwaysOnSync: true,
      vault: vault.status === "fulfilled"
        ? vault.value.map((v) => ({ service: v.service, connected: v.connected, scope: v.scope, kind: v.kind, expiresAt: v.expiresAt }))
        : { error: String(vault.reason) },
      syncStates: syncStates.status === "fulfilled" ? visibleSyncStates(syncStates.value, ctxActor.userId) : { error: String(syncStates.reason) },
      services: {
        pumble: pSt.status === "fulfilled" ? pSt.value : { error: String(pSt.reason) },
        monday: mSt.status === "fulfilled" ? mSt.value : { error: String(mSt.reason) },
        checkout: cSt.status === "fulfilled" ? cSt.value : { error: String(cSt.reason) },
        wordpress: wSt.status === "fulfilled"
          ? { ok: wSt.value.ok, baseUrl: wSt.value.baseUrl, authVerified: wSt.value.authVerified, user: wSt.value.user, routeCount: wSt.value.routeCount }
          : { error: String(wSt.reason) },
        amare_work: awSt.status === "fulfilled"
          ? {
              oauthConnected: awSt.value.oauthConnected,
              oauthExpiresAt: awSt.value.oauthExpiresAt,
              nativeTools: awSt.value.nativeTools,
              webAlive: awSt.value.webAlive,
              user: (awSt.value.me as { user?: { name?: string; email?: string; role?: string } } | null)?.user || null,
            }
          : { error: String(awSt.reason) },
        zenith_cms: cmsSt.status === "fulfilled" ? cmsSt.value : { error: String(cmsSt.reason) },
      },
    };
  }, true);

  reg("gateway_audit_log", "gateway", "Read recent MCP tool execution audit events.", {
    limit: z.number().int().min(1).max(200).optional(),
    beforeId: z.number().int().positive().optional(),
  }, async ({ limit, beforeId }) => {
    const cap = limit ?? 30;
    const isAdmin = ctxActor.role === "admin";
    const rows = isAdmin
      ? (beforeId
          ? await env.DB
              .prepare("SELECT id, ts, actor, service, action, ok, duration_ms FROM audit_log WHERE id < ?1 ORDER BY id DESC LIMIT ?2")
              .bind(beforeId, cap + 1)
              .all<{ id: number }>()
          : await env.DB
              .prepare("SELECT id, ts, actor, service, action, ok, duration_ms FROM audit_log ORDER BY id DESC LIMIT ?1")
              .bind(cap + 1)
              .all<{ id: number }>())
      : (beforeId
          ? await env.DB
              .prepare("SELECT id, ts, actor, service, action, ok, duration_ms FROM audit_log WHERE actor = ?1 AND id < ?2 ORDER BY id DESC LIMIT ?3")
              .bind(ctxActor.actor, beforeId, cap + 1)
              .all<{ id: number }>()
          : await env.DB
              .prepare("SELECT id, ts, actor, service, action, ok, duration_ms FROM audit_log WHERE actor = ?1 ORDER BY id DESC LIMIT ?2")
              .bind(ctxActor.actor, cap + 1)
              .all<{ id: number }>());
    const truncated = rows.results.length > cap;
    const events = truncated ? rows.results.slice(0, cap) : rows.results;
    const nextBeforeId = truncated ? events[events.length - 1]?.id ?? null : null;
    return { events, truncated, nextBeforeId };
  }, true);

  reg("gateway_artifacts_list", "gateway", "List stored R2 digests, state snapshots, and artifacts.", {
    prefix: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().optional(),
  }, async ({ prefix, limit, cursor }) => {
    const requestedPrefix = prefix || "digests/";
    // Never let a user list another user's private artifact folder
    if (requestedPrefix.startsWith("users/") && !requestedPrefix.startsWith(`users/${ctxActor.userId}/`) && ctxActor.role !== "admin") {
      return { objects: [], truncated: false, nextCursor: null, error: "Forbidden prefix" };
    }
    const listed = await env.ARTIFACTS.list({ prefix: requestedPrefix, limit: limit ?? 30, ...(cursor ? { cursor } : {}) });
    const visible = listed.objects.filter(
      (o) => !o.key.startsWith("users/") || o.key.startsWith(`users/${ctxActor.userId}/`),
    );
    return {
      objects: visible.map((o) => ({ key: o.key, size: o.size, uploaded: o.uploaded })),
      truncated: listed.truncated,
      nextCursor: listed.truncated ? listed.cursor : null,
    };
  }, true);

  reg("gateway_artifact_get", "gateway", "Read an R2 artifact (digest markdown, JSON, or state.json) by key.", {
    key: z.string(),
    maxChars: z.number().int().optional(),
  }, async ({ key, maxChars }) => {
    if (key.startsWith("users/") && !key.startsWith(`users/${ctxActor.userId}/`) && ctxActor.role !== "admin") {
      throw new Error("Forbidden: cannot read another teammate's private sync artifact");
    }
    const obj = await env.ARTIFACTS.get(key);
    if (!obj) return { found: false, key };
    const text = await obj.text();
    const cap = Math.min(Math.max(maxChars ?? 30_000, 500), 120_000);
    return { found: true, key, size: obj.size, truncated: text.length > cap, content: text.slice(0, cap) };
  }, true);

  reg("zenith_sync_run", "sync", "Force-refresh selected (or all 9) cloud sources on demand using the same always-on sync engine, then rebuild digests/latest.md and state.json in R2.", {
    sources: z.array(z.enum(["pumble", "monday", "wordpress", "checkout", "amare", "cms", "gmail", "drive", "klaviyo"])).optional(),
    keyword: z.string().optional(),
    refreshLive: z.boolean().optional(),
    maxGmailPages: z.number().int().min(1).max(10).optional(),
    verbose: z.boolean().optional(),
  }, async ({ sources, keyword, refreshLive, maxGmailPages, verbose }) => {
    const picked: SyncSourceName[] = sources?.length ? sources : [...ALL_SYNC_SOURCES];
    const kw = keyword || "zenith";
    const sharedPicked = picked.filter((s) => s !== "gmail" && s !== "drive" && s !== "amare");
    const privatePicked = picked.filter((s) => s === "gmail" || s === "drive" || s === "amare");
    const workspaceDeps = sharedPicked.length > 0 && ctxActor.userId !== WORKSPACE_USER_ID ? createEngineDeps(env, WORKSPACE_USER_ID) : deps;
    const [sharedRes, privateRes] = await Promise.all([
      sharedPicked.length > 0
        ? runSyncSources(workspaceDeps, sharedPicked, { keyword: kw, refreshLive: refreshLive !== false, maxGmailPages, useLease: true })
        : Promise.resolve({} as Record<string, Record<string, unknown>>),
      privatePicked.length > 0
        ? runSyncSources(deps, privatePicked, { keyword: kw, refreshLive: refreshLive !== false, maxGmailPages, useLease: true })
        : Promise.resolve({} as Record<string, Record<string, unknown>>),
    ]);
    const results: Record<string, Record<string, unknown>> = { ...sharedRes, ...privateRes };
    const isPersonalRun = ctxActor.userId !== WORKSPACE_USER_ID && privatePicked.length > 0;
    const digest = await rebuildCloudDigest(workspaceDeps, 24);
    const ranAt = new Date().toISOString();
    const allComplete = picked.every((s) => results[s]?.status === "complete");
    const isFull = picked.length === ALL_SYNC_SOURCES.length && allComplete;
    const scopeTag = isFull ? "" : `-${picked.slice(0, 3).join("-")}${allComplete ? "" : "-partial"}`;
    // Store private runs under users/<userId>/digests/... so personal Gmail/Drive/Amare data never lands in shared digests/
    const keyPrefix = isPersonalRun ? `users/${ctxActor.userId}/digests` : "digests";
    const jsonKey = `${keyPrefix}/${ranAt.replace(/[:.]/g, "-")}${scopeTag}.json`;
    await env.ARTIFACTS.put(jsonKey, JSON.stringify({ ranAt, keyword: kw, sources: picked, results }, null, 2));
    if (env.CACHE_KV) {
      await env.CACHE_KV.put("search:version", String(Date.now())).catch(() => {});
    }
    const responseResults = verbose
      ? results
      : Object.fromEntries(Object.entries(results).map(([src, val]) => [src, compactSyncResultForResponse(val)]));
    return {
      ranAt,
      keyword: kw,
      scoped: !isFull,
      privateArtifact: isPersonalRun,
      artifactKey: jsonKey,
      markdownKey: digest.markdownKey,
      dailyKey: digest.dailyKey,
      stateKey: "digests/state.json",
      eventsCount: digest.eventsCount,
      openAsksCount: digest.openAsksCount,
      results: responseResults,
    };
  });

  registerWordPressAndCmsTools(reg, deps.wp, deps.cms, env.BROWSER);
  registerAmareWorkTools(reg, deps.amare);
  registerPumbleTools(reg, deps.pumble, env.PUMBLE_WORKSPACE_ID || "");
  registerMondayTools(reg, deps.monday);
  registerCheckoutTools(reg, deps.checkout);
  registerComposioTools(reg, deps.composio, ctxActor.email, ctxActor.role === "admin");
  registerAmareOpsTools(reg, cf, deps.klaviyo, ghAmare);
  registerSiteHealthTools(reg, env.WATCHDOG, ctxActor.email || ctxActor.actor);
  const teamPumble = ctxActor.userId === WORKSPACE_USER_ID
    ? deps.pumble
    : new PumbleConnector(env.DB, env.VAULT_KEY, env.PUMBLE_API_BASE_URL, env.BROWSER, WORKSPACE_USER_ID, env.AUTH_SERVER_URL);
  registerIntelligenceTools(reg, deps, ctxActor.userId, env.WATCHDOG, teamPumble);
}

function canUseTool(entry: DirectToolEntry, actor: ActorContext): boolean {
  const grants = actor.scopes ?? [];
  const aliases: Record<string, string> = { zenith_cms: "cms", amare_work: "amare" };
  const service = aliases[entry.service] ?? entry.service;
  const action = entry.readOnly ? "read" : "write";
  return hasScope(grants, `${service}:${action}`) ||
    grants.includes(`${entry.service}:${action}`) ||
    grants.includes(`${entry.service}:full`) ||
    (service === "wordpress" && grants.includes(`wp:${action}`)) ||
    (service === "sync" && grants.includes("sync:run"));
}

function getOrBuildDirectRegistry(env: GatewayDepsEnv, ctxActor: ActorContext): CachedDirectState {
  const cacheKey = JSON.stringify([ctxActor.userId, ctxActor.email, ctxActor.role, ctxActor.scopes]);
  const existing = cachedDirectByUser.get(cacheKey);
  if (existing && existing.envRef === env) {
    cachedDirectByUser.delete(cacheKey);
    cachedDirectByUser.set(cacheKey, existing);
    return existing;
  }
  const { reg, tools } = createDirectRegistry();
  registerAllGatewayTools(reg, env, ctxActor);
  const state: CachedDirectState = { envRef: env, tools };
  if (cachedDirectByUser.size >= DIRECT_REGISTRY_MAX) {
    const oldest = cachedDirectByUser.keys().next().value;
    if (oldest !== undefined) cachedDirectByUser.delete(oldest);
  }
  cachedDirectByUser.set(cacheKey, state);
  return state;
}

function buildServerInstructions(authUrl: string): string {
  return [
    "You are connected to Zenith Cloud MCP, the official always-on workspace gateway covering 9 Zenith sources (Pumble, Monday, Amare Work, Zenith CMS, WordPress, Amare Checkout, Klaviyo, Gmail, Google Drive).",
    "TIMEZONE RULE: Always show times to the user in Philippine time (Asia/Manila, GMT+8). Use the *PH fields. Never show raw UTC to the user.",
    "FAST CATCH-UP: Use zenith_latest_brief with view team for team updates, personal for private messages and files, or sites for page changes. Use zenith_site_health for availability and speed. Use zenith_search_all for lookup. Run zenith_sync_verify if the user asks whether data is accurate.",
    `ZERO-ASSUMPTION TEAM ONBOARDING: Never assume the user has Bitwarden, 1Password, a password manager CLI, developer/owner permissions, or prior MCP setup. Never ask the user to paste passwords into chat; direct them to sign in themselves on ${authUrl}/connections.`,
    "STEP-BY-STEP INTERACTIVE GUIDE: Whenever the user asks to set up Zenith Cloud MCP, or if any tool returns a 'Connect your personal ... at /connections' error, call zenith_onboarding_guide first. Detect whether they have legacy local MCP configs (pumble, monday, checkout, wordpress, amare-work) if you have local access, then ask them in ONE short interactive batch of multiple-choice questions: (1) which AI tools they use, (2) whether they want shared company reads only or also personal logins, and (3) whether to cut over and remove any legacy local MCP servers/folders (or do a clean fresh install if they have none). Then automate every config edit for them, guide them step by step through only the portal buttons they chose, and finish with gateway_status + zenith_latest_brief in Philippine time.",
    `WRITES & PRIVACY: Shared company reads work automatically on day one. Personal writes (WordPress, CMS, Monday, Pumble, Checkout) and private DMs/Gmail/Drive use the user's own encrypted credentials at ${authUrl}/connections.`,
  ].join(" ");
}

async function dispatchSingleRpc(
  rpc: JsonRpcReq,
  env: GatewayDepsEnv,
  ctxActor: ActorContext,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<string | null> {
  if (typeof rpc.method !== "string" || rpc.method.length === 0) {
    return JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id ?? null,
      error: { code: -32600, message: "Invalid Request: method must be a non-empty string" },
    });
  }
  if (rpc.id === undefined) return null;
  if (rpc.method.startsWith("notifications/")) return null;
  if (rpc.method === "ping") {
    return `{"jsonrpc":"2.0","id":${JSON.stringify(rpc.id)},"result":{}}`;
  }
  if (rpc.method === "initialize") {
    const rawVer = typeof rpc.params?.protocolVersion === "string" ? rpc.params.protocolVersion : "2025-03-26";
    const negotiatedVer = SUPPORTED_MCP_VERSIONS.has(rawVer) ? rawVer : "2025-03-26";
    return JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id,
      result: {
        protocolVersion: negotiatedVer,
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: { name: "zenith-cloud-mcp", version: GATEWAY_VERSION },
        instructions: buildServerInstructions(env.AUTH_SERVER_URL),
      },
    });
  }
  if (rpc.method === "tools/list") {
    const state = getOrBuildDirectRegistry(env, ctxActor);
    if (!state.listJson) {
      const available = new Map([...state.tools].filter(([, tool]) => canUseTool(tool, ctxActor)));
      state.listJson = buildToolsListResultJson(available);
    }
    return `{"jsonrpc":"2.0","id":${JSON.stringify(rpc.id)},"result":${state.listJson}}`;
  }
  if (rpc.method === "resources/list") {
    return `{"jsonrpc":"2.0","id":${JSON.stringify(rpc.id)},"result":{"resources":[]}}`;
  }
  if (rpc.method === "prompts/list") {
    return JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id,
      result: { prompts: [ONBOARDING_PROMPT_META] },
    });
  }
  if (rpc.method === "prompts/get") {
    const name = typeof rpc.params?.name === "string" ? rpc.params.name : "";
    if (name !== ONBOARDING_PROMPT_META.name) {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: rpc.id,
        error: { code: -32602, message: `Unknown prompt: ${name}` },
      });
    }
    return JSON.stringify({
      jsonrpc: "2.0",
      id: rpc.id,
      result: {
        description: ONBOARDING_PROMPT_META.description,
        messages: ONBOARDING_PROMPT_MESSAGES,
      },
    });
  }
  if (rpc.method === "tools/call") {
    const toolName = typeof rpc.params?.name === "string" ? rpc.params.name : "";
    const state = getOrBuildDirectRegistry(env, ctxActor);
    const entry = state.tools.get(toolName);
    if (!entry) {
      return JSON.stringify({
        jsonrpc: "2.0",
        id: rpc.id,
        error: { code: -32602, message: `Unknown tool: ${toolName}` },
      });
    }
    if (!canUseTool(entry, ctxActor)) {
      const detail = entry.readOnly ? "This connection lacks read access for this tool." : "This connection has read-only or limited access.";
      return JSON.stringify({
        jsonrpc: "2.0",
        id: rpc.id,
        result: {
          content: [{ type: "text", text: `Error (${toolName}): ${detail} Check the permissions for this app in Connections.` }],
          isError: true,
        },
      });
    }
    const rawArgs = (rpc.params?.arguments && typeof rpc.params.arguments === "object") ? (rpc.params.arguments as Record<string, unknown>) : {};
    const nowPre = Date.now();
    const lastPre = preloadedUserKeys.get(ctxActor.userId) ?? 0;
    if (nowPre - lastPre > 45_000) {
      preloadedUserKeys.set(ctxActor.userId, nowPre);
      if (preloadedUserKeys.size > 64) {
        const oldest = preloadedUserKeys.keys().next().value;
        if (oldest !== undefined) preloadedUserKeys.delete(oldest);
      }
      const preload = preloadAllCredentials(env.DB, env.VAULT_KEY, ctxActor.userId).catch(() => {});
      if (waitUntil) waitUntil(preload);
    }
    const isCacheableRead =
      entry.readOnly &&
      HOT_L1_READ_TOOLS.has(toolName) &&
      rawArgs.fresh !== true &&
      rawArgs.includeLiveRemote !== true;
    const isSearchTool = SEARCH_L1_TOOLS.has(toolName);
    const searchScope = isCacheableRead && isSearchTool
      ? `sv${await readSearchVersion(env.CACHE_KV)}:fg${getLocalFtsGeneration(env.DB)}`
      : "";
    // Key strictly by ctxActor.userId so User A never receives User B's cached private search/brief
    const l1Key = isCacheableRead ? `${ctxActor.userId}:${ctxActor.role}:${JSON.stringify(ctxActor.scopes)}:${toolName}:${searchScope}:${canonicalJson(rawArgs)}` : null;
    const ttlMs = isSearchTool ? L1_SEARCH_CACHE_TTL_MS : L1_TOOL_CACHE_TTL_MS;
    const startGen = l1CacheGen;
    const runAndStore = () =>
      coalesceToolCall(l1Key || `${ctxActor.userId}:${toolName}:${Math.random()}`, startGen, async () => {
        const result = await executeDirectTool(entry, rawArgs, env.DB, ctxActor.actor, waitUntil);
        const resultJson = JSON.stringify(result);
        if (l1Key && startGen === l1CacheGen && !responseHasSoftErrors(result)) {
          const nowDone = Date.now();
          putL1Entry(l1Key, {
            expiresAtMs: nowDone + ttlMs,
            staleUntilMs: nowDone + ttlMs + L1_SWR_GRACE_MS,
            service: entry.service,
            gen: startGen,
            resultJson,
          });
        }
        return { resultJson, isError: Boolean(result.isError) };
      });
    if (l1Key) {
      const hit = l1ToolResultCache.get(l1Key);
      const nowMs = Date.now();
      if (hit && hit.gen === l1CacheGen && hit.expiresAtMs > nowMs) {
        return `{"jsonrpc":"2.0","id":${JSON.stringify(rpc.id)},"result":${hit.resultJson}}`;
      }
      if (hit && hit.gen === l1CacheGen && hit.staleUntilMs > nowMs && waitUntil) {
        waitUntil(runAndStore().catch(() => {}));
        return `{"jsonrpc":"2.0","id":${JSON.stringify(rpc.id)},"result":${hit.resultJson}}`;
      }
    }
    const { resultJson } = l1Key
      ? await runAndStore()
      : await (async () => {
          const result = await executeDirectTool(entry, rawArgs, env.DB, ctxActor.actor, waitUntil);
          return { resultJson: JSON.stringify(result), isError: Boolean(result.isError) };
        })();
    if (!entry.readOnly || rawArgs.fresh === true) {
      if (entry.service === "sync") {
        invalidateMcpReadCaches();
      } else {
        evictL1ByService(entry.service);
      }
    }
    return `{"jsonrpc":"2.0","id":${JSON.stringify(rpc.id)},"result":${resultJson}}`;
  }
  return undefined as unknown as string | null;
}

export async function handleMcpRequest(
  request: Request,
  env: GatewayDepsEnv,
  ctxActor: ActorContext,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<Response> {
  if (request.method === "GET" || request.method === "DELETE") {
    return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Stateless Streamable HTTP: use POST /mcp" } }), {
      status: 405,
      headers: { "Content-Type": "application/json", Allow: "POST" },
    });
  }
  const rawBody = await request.text();
  let parsedBody: unknown = null;
  try {
    parsedBody = JSON.parse(rawBody);
  } catch {
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error: invalid JSON" } }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  if (Array.isArray(parsedBody)) {
    if (parsedBody.length === 0 || parsedBody.length > 50) {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request: batch size must be 1..50" } }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    const batchOuts = await Promise.all(
      parsedBody.map(async (item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          return JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid Request" } });
        }
        const out = await dispatchSingleRpc(item as JsonRpcReq, env, ctxActor, waitUntil);
        if (out !== undefined) return out;
        return JSON.stringify({ jsonrpc: "2.0", id: (item as JsonRpcReq).id ?? null, error: { code: -32601, message: `Method not supported in batch: ${(item as JsonRpcReq).method || ""}` } });
      }),
    );
    const nonNull = batchOuts.filter((x): x is string => x !== null);
    if (nonNull.length === 0) return new Response(null, { status: 202 });
    return new Response(`[${nonNull.join(",")}]`, { headers: { "Content-Type": "application/json; charset=utf-8" } });
  }
  const parsedRpc = (parsedBody && typeof parsedBody === "object") ? (parsedBody as JsonRpcReq) : null;
  if (parsedRpc) {
    const fast = await dispatchSingleRpc(parsedRpc, env, ctxActor, waitUntil);
    if (fast === null) return new Response(null, { status: 202 });
    if (fast !== undefined) {
      return new Response(fast, { headers: { "Content-Type": "application/json; charset=utf-8" } });
    }
  }
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: parsedRpc?.id ?? null,
      error: { code: -32601, message: `Method not found: ${parsedRpc?.method || ""}` },
    }),
    { status: 200, headers: { "Content-Type": "application/json; charset=utf-8" } },
  );
}
