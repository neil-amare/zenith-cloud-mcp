import { OAuthResourceServer, type AuthorizationServerBinding } from "@cloudflare/workers-oauth-provider";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";
import { AmareWorkConnector } from "../connectors/amareWork.js";
import { CheckoutConnector } from "../connectors/checkout.js";
import { CloudflareConnector } from "../connectors/cloudflare.js";
import { ComposioConnector } from "../connectors/composio.js";
import { GitHubAmareConnector } from "../connectors/githubAmare.js";
import { GoogleDirectConnector } from "../connectors/googleDirect.js";
import { KlaviyoConnector } from "../connectors/klaviyo.js";
import { MondayConnector, type MondayIngestPayload } from "../connectors/monday.js";
import { PumbleConnector, type PumbleIngestPayload } from "../connectors/pumble.js";
import { WordPressConnector } from "../connectors/wordpress.js";
import { ZenithCmsConnector } from "../connectors/zenithCms.js";
import { timingSafeEqual } from "../shared/crypto.js";
import { listAllSyncStates, rebuildFtsFromStore, updateSyncState } from "../shared/intelligence.js";
import { attachPhTimestamps, formatPhDateStamp, formatPhTime } from "../shared/timePh.js";
import { listActiveUsersWithService, resolveUserByApiToken, WORKSPACE_USER_ID } from "../shared/users.js";
import {
  ALL_SYNC_SOURCES,
  rebuildCloudDigest,
  runSyncSources,
  selectScheduledTiers,
  type SyncEngineDeps,
  type SyncSourceName,
} from "../shared/syncEngine.js";
import { listVaultSummaries, logAudit } from "../shared/vault.js";
import { registerAmareOpsTools } from "./tools/amareOps.js";
import { registerAmareWorkTools } from "./tools/amareWork.js";
import { registerCheckoutTools } from "./tools/checkout.js";
import { registerComposioTools } from "./tools/composio.js";
import { registerIntelligenceTools } from "./tools/intelligence.js";
import { registerMondayTools, registerPumbleTools } from "./tools/pumbleAndMonday.js";
import { createRegistrar } from "./tools/registrar.js";
import { registerWordPressAndCmsTools } from "./tools/wpCmsBrowser.js";

export interface AuthProps {
  userId: string;
  email?: string;
  role?: "admin" | "member";
  scopes: string[];
}

export interface McpEnv {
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
  AUTH_SERVER: AuthorizationServerBinding<AuthProps>;
  DB: D1Database;
  CACHE_KV?: KVNamespace;
  ARTIFACTS: R2Bucket;
  BROWSER?: Fetcher;
  VAULT_KEY: string;
  INGEST_TOKEN: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  COMPOSIO_API_KEY?: string;
}

function createEngineDeps(env: McpEnv, userId: string = WORKSPACE_USER_ID): SyncEngineDeps {
  const allowSharedKlaviyoWrite = String(env.ALLOW_SHARED_KLAVIYO_WRITE || "").toLowerCase() === "true";
  return {
    db: env.DB,
    artifacts: env.ARTIFACTS,
    kv: env.CACHE_KV,
    ownerUserId: userId,
    pumble: new PumbleConnector(env.DB, env.VAULT_KEY, env.PUMBLE_API_BASE_URL, env.BROWSER, userId, env.AUTH_SERVER_URL),
    monday: new MondayConnector(env.DB, env.VAULT_KEY, env.MONDAY_BASE_URL, env.BROWSER, userId, env.AUTH_SERVER_URL),
    amare: new AmareWorkConnector(env.DB, env.VAULT_KEY, env.AMARE_WORK_BASE_URL, env.CACHE_KV, userId, env.AUTH_SERVER_URL),
    wp: new WordPressConnector(env.DB, env.VAULT_KEY, env.WORDPRESS_BASE_URL, userId, env.AUTH_SERVER_URL),
    checkout: new CheckoutConnector(env.DB, env.VAULT_KEY, env.BROWSER, env.AMARE_CHECKOUT_URL, env.AMARE_CHECKOUT_BRAND, userId, env.AUTH_SERVER_URL),
    cms: new ZenithCmsConnector(env.DB, env.VAULT_KEY, env.ZENITH_CMS_URL, env.CACHE_KV, userId, env.AUTH_SERVER_URL),
    klaviyo: new KlaviyoConnector(env.DB, env.VAULT_KEY, userId, allowSharedKlaviyoWrite, env.AUTH_SERVER_URL),
    composio: new ComposioConnector(env.COMPOSIO_API_KEY),
    googleDirect: new GoogleDirectConnector(env.DB, env.VAULT_KEY, env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, userId, env.AUTH_SERVER_URL),
  };
}

async function sendOwnerAlert(env: McpEnv, deps: SyncEngineDeps, subject: string, body: string): Promise<{ sent: boolean; channel: string; error?: string }> {
  const alertEmail = (env.ALERT_EMAIL || "").trim().toLowerCase();
  if (!alertEmail) {
    return { sent: false, channel: "none", error: "ALERT_EMAIL is not configured" };
  }
  const accts = await deps.composio.listConnectedAccounts("gmail", alertEmail).catch(() => null);
  const acct = accts?.accounts?.find(
    (a) => a.status === "ACTIVE" && a.toolkit === "gmail" && String(a.userId || "").toLowerCase() === alertEmail,
  );
  if (acct) {
    try {
      await deps.composio.executeTool({
        toolSlug: "GMAIL_SEND_EMAIL",
        connectedAccountId: String(acct.id),
        userId: String(acct.userId),
        arguments: {
          recipient_email: alertEmail,
          subject,
          body,
          is_html: false,
        },
      });
      return { sent: true, channel: "composio_gmail" };
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : String(e);
      await logAudit(deps.db, "scheduler", "alert", "owner_alert_failed", false, 0, { channel: "composio_gmail", subject, error: errMsg });
      await updateSyncState(deps.db, "alerts", {
        status: "error",
        lastError: `Alert delivery failed (${subject}): ${errMsg}`,
        summary: { subject, channel: "composio_gmail", error: errMsg },
      }).catch(() => {});
      return { sent: false, channel: "composio_gmail", error: errMsg };
    }
  }
  const errMsg = `No active Composio Gmail account for ${alertEmail}`;
  await logAudit(deps.db, "scheduler", "alert", "owner_alert_failed", false, 0, { channel: "composio_gmail", subject, error: errMsg });
  await updateSyncState(deps.db, "alerts", {
    status: "error",
    lastError: `Alert delivery failed (${subject}): ${errMsg}`,
    summary: { subject, error: errMsg },
  }).catch(() => {});
  return { sent: false, channel: "none", error: errMsg };
}

interface ActorContext {
  userId: string;
  actor: string;
  email?: string;
  role: "admin" | "member";
}

function createMcpServer(env: McpEnv, ctxActor: ActorContext, waitUntil?: (p: Promise<unknown>) => void) {
  const server = new McpServer(
    { name: "zenith-cloud-mcp", version: "1.0.0" },
    {
      instructions:
        [
          "You are connected to Zenith Cloud MCP, the official always-on workspace gateway covering 9 Zenith sources (Pumble, Monday, Amare Work, Zenith CMS, WordPress, Amare Checkout, Klaviyo, Gmail, Google Drive).",
          "TIMEZONE RULE: Always show times to the user in Philippine time (Asia/Manila, GMT+8). Use the *PH fields. Never show raw UTC to the user.",
          "FAST CATCH-UP: Start catch-up or status questions with zenith_latest_brief (compact, ~150ms) and zenith_search_all for cross-source lookup. Run zenith_sync_verify if the user asks whether data is accurate.",
          "ZERO-ASSUMPTION TEAM ONBOARDING: Never assume the user has Bitwarden, 1Password, a password manager CLI, developer/owner permissions, or prior MCP setup. Never ask the user to paste passwords into chat; direct them to sign in themselves on " + env.AUTH_SERVER_URL + "/connections.",
          "STEP-BY-STEP INTERACTIVE GUIDE: Whenever the user asks to set up Zenith Cloud MCP, or if any tool returns a 'Connect your personal ... at /connections' error, call zenith_onboarding_guide first. Detect whether they have legacy local MCP configs (pumble, monday, checkout, wordpress, amare-work) if you have local access, then ask them in ONE short interactive batch of multiple-choice questions: (1) which AI tools they use, (2) whether they want shared company reads only or also personal logins, and (3) whether to cut over and remove any legacy local MCP servers/folders (or do a clean fresh install if they have none). Then automate every config edit for them, guide them step by step through only the portal buttons they chose, and finish with gateway_status + zenith_latest_brief in Philippine time.",
          "WRITES & PRIVACY: Shared company reads work automatically on day one. Personal writes (WordPress, CMS, Monday, Pumble, Checkout) and private DMs/Gmail/Drive use the user's own encrypted credentials at " + env.AUTH_SERVER_URL + "/connections.",
        ].join(" "),
    },
  );
  const reg = createRegistrar(server, env.DB, ctxActor.actor, waitUntil);

  // Built-in MCP Prompt so ChatGPT / Claude / Codex / Cursor users can invoke /setup_my_zenith_workspace directly
  server.registerPrompt(
    "setup_my_zenith_workspace",
    {
      title: "Set up my Zenith Cloud MCP workspace",
      description: "Zero-Bitwarden step-by-step interactive onboarding interview that checks what is connected, detects old local MCPs (if any), asks everything in one batch, automates setup, and verifies live.",
    },
    async () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              "Help me set up Zenith Cloud MCP step by step for my role on the Zenith team.",
              "Rules: Do NOT assume I have Bitwarden, any password manager CLI, or admin/owner permissions on Monday or Pumble. Never ask me to paste passwords in chat — point me to the hosted portal buttons instead.",
              "Step 1: Call zenith_onboarding_guide right now to inspect what is already connected for me (shared reads vs my personal logins). If you have local shell access, also detect whether I have any legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) on this machine without changing files yet.",
              "Step 2: Ask me in ONE short interactive batch of multiple-choice questions:",
              "  - My role on the Zenith team (Marketing/Copy, Media Buying/Funnel Ops, Design, Engineering, or Leadership)",
              "  - Which AI apps I use (ChatGPT web, Claude web/Desktop, Codex, Claude Code, Cursor, Devin, OpenCode)",
              "  - Whether I want shared company reads only (already ready) OR also want to connect my personal logins (Zenith CMS 1-click OAuth, Amare Work 1-click SMS, Monday hosted login/sync, Pumble 1-click bookmark sync, Google Workspace, WordPress)",
              "  - Whether to cut over and remove old legacy local MCP servers + old local browser folders (or do a fresh install if none exist).",
              "Step 3: Automate every local config edit for me (creating backups and never printing tokens), guide me step by step through only the hosted portal links I picked, and finish by running gateway_status and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8) to prove everything works.",
            ].join("\n"),
          },
        },
      ],
    }),
  );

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
      const missingPersonal = vault.filter((v) => v.scope !== "personal").map((v) => v.service);
      const healthySources = syncStates.filter((s) => s.status === "complete").map((s) => s.source);
      return {
        user: { userId: ctxActor.userId, email: ctxActor.email ?? null, role: ctxActor.role },
        agentRules: {
          noPasswordManagerAssumed: "Never assume the user has Bitwarden, 1Password CLI, or any local secret store. Guide them to sign in directly on the hosted /connections page.",
          neverAskPasswordsInChat: "Never ask the user to type passwords or API keys into chat if a hosted login/OAuth/SMS/bookmark sync button exists on /connections.",
          alwaysUsePhilippineTime: "Always show timestamps in Philippine time (Asia/Manila, GMT+8) using *PH fields.",
          automateConfigCutover: "If you have local filesystem/shell access, detect legacy local MCP configs first, ask confirmation in one batch, then automatically configure all of the user's AI clients and remove legacy local MCP entries.",
        },
        urls: {
          setupWizard: `${env.AUTH_SERVER_URL}/setup`,
          signupPage: `${env.AUTH_SERVER_URL}/signup`,
          connectionsPortal: `${env.AUTH_SERVER_URL}/connections`,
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
          checkout: `Shared reads already cover all 282 pages, 144 offers, and 3 split tests. Connect your own Checkout Admin login only if you edit offers/prices.`,
          klaviyo: `Shared reads already cover all 226 campaigns, 20 flows, 13 lists, and 45 segments. Connect a private API key only if you make edits.`,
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
            options: ["ChatGPT web / Claude web / Claude Desktop (no coding CLI)", "Codex / Claude Code / Cursor / Devin / OpenCode", "Both web AI and coding agents"],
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
          searchAll: "Call zenith_search_all({ query: '...' })",
          verifyAccuracy: "Call zenith_sync_verify({})",
        },
      };
    },
    true,
  );

  const deps = createEngineDeps(env, ctxActor.userId);
  const cf = new CloudflareConnector(env.DB, env.VAULT_KEY, ctxActor.userId);
  const ghAmare = new GitHubAmareConnector(env.DB, env.VAULT_KEY, ctxActor.userId);
  const googleDirect = new GoogleDirectConnector(env.DB, env.VAULT_KEY, env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET, ctxActor.userId, env.AUTH_SERVER_URL);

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
      ok: true,
      actor: ctxActor.actor,
      userId: ctxActor.userId,
      email: ctxActor.email ?? null,
      role: ctxActor.role,
      fullAccess: true,
      multiUser: true,
      alwaysOnSync: true,
      vault: vault.status === "fulfilled"
        ? vault.value.map((v) => ({ service: v.service, connected: v.connected, scope: v.scope, kind: v.kind, expiresAt: v.expiresAt }))
        : { error: String(vault.reason) },
      syncStates: syncStates.status === "fulfilled" ? syncStates.value : { error: String(syncStates.reason) },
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
  }, async ({ limit }) => {
    const rows = await env.DB.prepare("SELECT id, ts, actor, service, action, ok, duration_ms FROM audit_log ORDER BY id DESC LIMIT ?1").bind(limit ?? 30).all();
    return { events: rows.results };
  }, true);

  reg("gateway_artifacts_list", "gateway", "List stored R2 digests, state snapshots, and artifacts.", {
    prefix: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }, async ({ prefix, limit }) => {
    const listed = await env.ARTIFACTS.list({ prefix: prefix || "digests/", limit: limit ?? 30 });
    return { objects: listed.objects.map((o) => ({ key: o.key, size: o.size, uploaded: o.uploaded })) };
  }, true);

  reg("gateway_artifact_get", "gateway", "Read an R2 artifact (digest markdown, JSON, or state.json) by key.", {
    key: z.string(),
    maxChars: z.number().int().optional(),
  }, async ({ key, maxChars }) => {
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
  }, async ({ sources, keyword, refreshLive, maxGmailPages }) => {
    const picked: SyncSourceName[] = sources?.length ? sources : [...ALL_SYNC_SOURCES];
    const kw = keyword || "zenith";
    const results = await runSyncSources(deps, picked, { keyword: kw, refreshLive: refreshLive !== false, maxGmailPages, useLease: true });
    const digest = await rebuildCloudDigest(deps, 24);
    const ranAt = new Date().toISOString();
    const allComplete = picked.every((s) => results[s]?.status === "complete");
    const isFull = picked.length === ALL_SYNC_SOURCES.length && allComplete;
    const scopeTag = isFull ? "" : `-${picked.slice(0, 3).join("-")}${allComplete ? "" : "-partial"}`;
    const jsonKey = `digests/${ranAt.replace(/[:.]/g, "-")}${scopeTag}.json`;
    await env.ARTIFACTS.put(jsonKey, JSON.stringify({ ranAt, keyword: kw, sources: picked, results }, null, 2));
    return {
      ranAt,
      keyword: kw,
      scoped: !isFull,
      artifactKey: jsonKey,
      markdownKey: digest.markdownKey,
      dailyKey: digest.dailyKey,
      stateKey: "digests/state.json",
      eventsCount: digest.eventsCount,
      openAsksCount: digest.openAsksCount,
      results,
    };
  });

  registerWordPressAndCmsTools(reg, deps.wp, deps.cms, env.BROWSER);
  registerAmareWorkTools(reg, deps.amare);
  registerPumbleTools(reg, deps.pumble, env.PUMBLE_WORKSPACE_ID || "");
  registerMondayTools(reg, deps.monday);
  registerCheckoutTools(reg, deps.checkout);
  registerComposioTools(reg, deps.composio, ctxActor.email);
  registerAmareOpsTools(reg, cf, deps.klaviyo, ghAmare);
  registerIntelligenceTools(reg, deps, ctxActor.userId);

  return server;
}

function readBearer(req: Request): string | null {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return null;
  const tok = auth.slice(7).trim();
  return tok || null;
}

function matchSecret(candidate: string | null, secret: string | undefined): boolean {
  const dummy = "0000000000000000000000000000000000000000";
  const matched = timingSafeEqual(candidate || "", secret || dummy);
  return Boolean(candidate && secret && matched);
}

function isIngestAuthorized(req: Request, env: McpEnv): boolean {
  return matchSecret(readBearer(req), env.INGEST_TOKEN);
}

async function resolveDirectActor(req: Request, env: McpEnv): Promise<ActorContext | null> {
  const tok = readBearer(req);
  if (!tok) return null;
  if (matchSecret(tok, env.INGEST_TOKEN)) {
    return { userId: WORKSPACE_USER_ID, actor: "workspace-admin-token", email: env.ALERT_EMAIL, role: "admin" };
  }
  if (tok.startsWith("zmcp_")) {
    const user = await resolveUserByApiToken(env.DB, tok);
    if (user) {
      return { userId: user.id, actor: user.email, email: user.email, role: user.role };
    }
  }
  return null;
}

async function handleMcpRequest(
  request: Request,
  env: McpEnv,
  ctxActor: ActorContext,
  waitUntil?: (p: Promise<unknown>) => void,
): Promise<Response> {
  if (request.method === "GET" || request.method === "DELETE") {
    return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Stateless Streamable HTTP: use POST /mcp" } }), {
      status: 405,
      headers: { "Content-Type": "application/json", Allow: "POST" },
    });
  }
  if (request.method === "POST") {
    const parsed = await request.clone().json().catch(() => null);
    if (Array.isArray(parsed) && parsed.length > 50) {
      return Response.json({ jsonrpc: "2.0", error: { code: -32600, message: "JSON-RPC batch size exceeds limit (50)" } }, { status: 400 });
    }
  }
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  const server = createMcpServer(env, ctxActor, waitUntil);
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close().catch(() => {});
  }
}

function createResourceServer(env: McpEnv) {
  return new OAuthResourceServer<McpEnv, AuthProps>({
    resourceMetadata: {
      resource: env.MCP_SERVER_URL,
      authorization_servers: [env.AUTH_SERVER_URL],
    },
    requiredScopes: ["mcp:read"],
    validateToken: (e) => (resource: string, token: string) => e.AUTH_SERVER.validateToken(resource, token),
    handler: {
      fetch(request, e, ctx) {
        const userId = ctx.props?.userId || ctx.auth.userId || WORKSPACE_USER_ID;
        const email = ctx.props?.email;
        const role = ctx.props?.role || "member";
        return handleMcpRequest(
          request,
          e,
          { userId, actor: email || userId, email, role },
          (p) => ctx.waitUntil(p),
        );
      },
    },
  });
}

export default {
  async fetch(request: Request, env: McpEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "zenith-cloud-mcp-gateway", version: "1.0.0", multiUser: true, alwaysOnSync: true, mcpUrl: env.MCP_SERVER_URL, authUrl: env.AUTH_SERVER_URL });
    }

    if (url.pathname === "/.well-known/oauth-protected-resource") {
      return Response.json({
        resource: env.MCP_SERVER_URL,
        authorization_servers: [env.AUTH_SERVER_URL],
        scopes_supported: ["mcp:full", "mcp:read", "mcp:write"],
        bearer_methods_supported: ["header"],
      });
    }

    // Lightweight authenticated HTTP endpoint for CLI scripts (e.g. scripts/angle/batch.mjs) to read the latest cloud brief & open asks
    if (url.pathname === "/api/brief/latest" && request.method === "GET") {
      const briefActor = await resolveDirectActor(request, env);
      if (!briefActor) return new Response("Unauthorized", { status: 401 });
      const format = url.searchParams.get("format") || "markdown";
      const [latestObj, openAsks, states] = await Promise.all([
        env.ARTIFACTS.get("digests/latest.md"),
        env.DB
          .prepare("SELECT id, source, source_ref, ask_text, owner, due_date, status, evidence_url, updated_at FROM open_asks WHERE status = 'open' ORDER BY updated_at DESC LIMIT 30")
          .all(),
        listAllSyncStates(env.DB),
      ]);
      const markdown = latestObj ? await latestObj.text() : "";
      if (format === "json") {
        return Response.json(
          attachPhTimestamps({
            updatedAt: latestObj?.uploaded?.toISOString() ?? null,
            markdown,
            openAsks: openAsks.results,
            sourceHealth: states,
          }),
        );
      }
      return new Response(markdown || "No cloud digest generated yet.", {
        headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    if (url.pathname.startsWith("/api/ingest/") && request.method === "POST") {
      if (!isIngestAuthorized(request, env)) return new Response("Unauthorized", { status: 401 });
      const target = url.pathname.slice("/api/ingest/".length);
      if (target === "pumble") {
        const pumble = new PumbleConnector(env.DB, env.VAULT_KEY, env.PUMBLE_API_BASE_URL, env.BROWSER);
        const body = (await request.json()) as PumbleIngestPayload;
        const res = await pumble.ingestSnapshot(body);
        ctx.waitUntil(logAudit(env.DB, "ingest-bridge", "pumble", "ingest", true, 0, res));
        return Response.json({ ok: true, ...res });
      }
      if (target === "monday") {
        const monday = new MondayConnector(env.DB, env.VAULT_KEY, env.MONDAY_BASE_URL, env.BROWSER);
        const body = (await request.json()) as MondayIngestPayload;
        const res = await monday.ingestSnapshot(body);
        ctx.waitUntil(logAudit(env.DB, "ingest-bridge", "monday", "ingest", true, 0, res));
        return Response.json({ ok: true, ...res });
      }
      if (target === "checkout") {
        const checkout = new CheckoutConnector(env.DB, env.VAULT_KEY, env.BROWSER, env.AMARE_CHECKOUT_URL, env.AMARE_CHECKOUT_BRAND);
        const body = (await request.json()) as { kind: string; payload: unknown };
        const res = await checkout.ingestSnapshot(body.kind, body.payload);
        ctx.waitUntil(logAudit(env.DB, "ingest-bridge", "checkout", "ingest", true, 0, { kind: body.kind }));
        return Response.json(res);
      }
      return new Response("Unknown ingest target", { status: 404 });
    }

    if (url.pathname === "/mcp") {
      const directActor = await resolveDirectActor(request, env);
      if (directActor) {
        return handleMcpRequest(request, env, directActor, (p) => ctx.waitUntil(p));
      }
    }

    const resourceServer = createResourceServer(env);
    return resourceServer.fetch(request, env, ctx);
  },

  async scheduled(controller: ScheduledController, env: McpEnv, _ctx: ExecutionContext): Promise<void> {
    const deps = createEngineDeps(env);
    const now = new Date(controller.scheduledTime || Date.now());
    const { runChat, runHourly, runCheckout, runDaily, toRun } = selectScheduledTiers(now);

    if (toRun.length > 0) {
      const results = await runSyncSources(deps, toRun, { keyword: "zenith", refreshLive: true, maxGmailPages: 4, useLease: true });
      const totalInserted = Object.values(results).reduce((acc, r) => acc + Number((r as { feedInserted?: number }).feedInserted || 0), 0);

      // Rebuild digests/latest.md + daily digest whenever new changes arrived or on the hourly tick
      if (totalInserted > 0 || runHourly || runCheckout) {
        await rebuildCloudDigest(deps, 24).catch(async (e) => {
          await logAudit(env.DB, "scheduler", "digest", "rebuild_failed", false, 0, { error: String(e) });
        });
      }
    }

    // Per-user private background sync (strictly scoped by owner_user_id so no cross-user data leaks)
    if (runChat) {
      const amareUsers = await listActiveUsersWithService(env.DB, ["amare_work_web", "amare_work_oauth"]).catch(() => []);
      for (const u of amareUsers.slice(0, 15)) {
        const userDeps = createEngineDeps(env, u.id);
        const uRes = await runSyncSources(userDeps, ["amare"], { refreshLive: true, useLease: true }).catch(() => ({} as Record<string, Record<string, unknown>>));
        // Check 30-day Amare Work SMS deadline alert for this user (0..3 days remaining)
        const awRes = uRes.amare as { daysUntilFullSignIn?: number | null; fullSignInBy?: string | null } | undefined;
        if (
          awRes?.daysUntilFullSignIn !== null &&
          awRes?.daysUntilFullSignIn !== undefined &&
          awRes.daysUntilFullSignIn >= 0 &&
          awRes.daysUntilFullSignIn <= 3 &&
          env.CACHE_KV &&
          u.email.toLowerCase() === (env.ALERT_EMAIL || "").trim().toLowerCase()
        ) {
          const deadlineKey = (awRes.fullSignInBy || now.toISOString()).slice(0, 10);
          const alertKey = `alert:aw:fullsignin:${u.id}:${deadlineKey}:${Math.max(0, Math.floor(awRes.daysUntilFullSignIn))}`;
          if (!(await env.CACHE_KV.get(alertKey))) {
            const sent = await sendOwnerAlert(
              env,
              deps,
              `[${env.BRAND_NAME || "Zenith"} Cloud MCP] Amare Work 30-day SMS renewal due in ${awRes.daysUntilFullSignIn}d`,
              `Amare Work's 30-day full sign-in cap (${awRes.fullSignInBy}) is coming up. Open ${env.AUTH_SERVER_URL}/connections, click "1. Send SMS code", and enter the 6-digit code to renew both web and OAuth for another 30 days.`,
            );
            if (sent.sent) {
              await env.CACHE_KV.put(alertKey, "sent", { expirationTtl: 7 * 86400 });
            }
          }
        }
      }
    }

    if (runHourly) {
      const googleUsers = await listActiveUsersWithService(env.DB, ["google_workspace"]).catch(() => []);
      for (const u of googleUsers.slice(0, 15)) {
        const userDeps = createEngineDeps(env, u.id);
        await runSyncSources(userDeps, ["gmail", "drive"], { refreshLive: true, useLease: true }).catch(() => {});
      }
    }

    if (runDaily) {
      // Nightly full reconcile: refresh structured sources + rebuild FTS5 index and record lastFullReconcileAt
      const reconcileAt = now.toISOString();
      const recSources: SyncSourceName[] = ["monday", "wordpress", "cms", "klaviyo"];
      await runSyncSources(deps, recSources, { keyword: "zenith", refreshLive: true, useLease: true }).catch(() => {});
      await rebuildFtsFromStore(env.DB).catch(() => {});
      const postRecStates = await listAllSyncStates(env.DB).catch(() => []);
      for (const s of postRecStates) {
        if (!recSources.includes(s.source as SyncSourceName)) continue;
        const drift =
          s.expectedCount !== null && s.fetchedCount !== null ? Math.abs(s.expectedCount - s.fetchedCount) : 0;
        await updateSyncState(env.DB, s.source, {
          status: (s.status as "complete" | "partial" | "blocked" | "error") || "complete",
          newestAt: s.newestAt,
          expectedCount: s.expectedCount,
          fetchedCount: s.fetchedCount,
          pagesFetched: s.pagesFetched,
          reconcileAt,
          reconcileDrift: drift,
          summary: s.summary,
          lastError: s.lastError,
        }).catch(() => {});
      }

      // Prune audit_log > 30d and change_feed > 60d
      const auditCutoff = new Date(Date.now() - 30 * 86400_000).toISOString();
      const feedCutoff = new Date(Date.now() - 60 * 86400_000).toISOString();
      await Promise.allSettled([
        env.DB.prepare("DELETE FROM audit_log WHERE ts < ?1").bind(auditCutoff).run(),
        env.DB.prepare("DELETE FROM change_feed WHERE ts < ?1").bind(feedCutoff).run(),
      ]);

      // Prune old timestamped JSON artifacts in R2 older than 14 days with cursor pagination (SE-29)
      const jsonCutoffMs = Date.now() - 14 * 86400_000;
      let listCursor: string | undefined;
      for (let page = 0; page < 15; page++) {
        const listed = await env.ARTIFACTS.list({ prefix: "digests/", limit: 200, ...(listCursor ? { cursor: listCursor } : {}) }).catch(() => null);
        if (!listed) break;
        const oldKeys = listed.objects
          .filter((o) => o.key.endsWith(".json") && o.key !== "digests/state.json" && o.uploaded.getTime() < jsonCutoffMs)
          .map((o) => o.key);
        if (oldKeys.length > 0) {
          await env.ARTIFACTS.delete(oldKeys).catch(async (e) => {
            await logAudit(env.DB, "scheduler", "r2_prune", "delete_failed", false, 0, { error: String(e), count: oldKeys.length });
          });
        }
        if (!listed.truncated || !listed.cursor) break;
        listCursor = listed.cursor;
      }

      // Send 1 daily digest alert if any source has >= 2 failures, count mismatch, stale sync, or vault entry expiring within 5d
      const states = await listAllSyncStates(env.DB).catch(() => []);
      const vaultRows = await listVaultSummaries(env.DB, WORKSPACE_USER_ID).catch(() => []);
      const issues: string[] = [];
      for (const s of states) {
        const expectedInterval = s.source === "checkout" ? 240 : s.source === "pumble" || s.source === "amare" ? 15 : 60;
        if (s.consecutiveFailures >= 2) {
          issues.push(`- ${s.source}: ${s.consecutiveFailures} consecutive failures (${s.lastError || s.status})`);
        } else if (s.expectedCount !== null && s.fetchedCount !== null && s.fetchedCount !== s.expectedCount) {
          issues.push(`- ${s.source}: count mismatch (fetched ${s.fetchedCount} vs expected ${s.expectedCount})`);
        } else if (s.ageMinutes !== null && s.ageMinutes > expectedInterval * 2) {
          issues.push(`- ${s.source}: stale (${s.ageMinutes}m old, limit ${expectedInterval * 2}m)`);
        }
      }
      for (const v of vaultRows) {
        if (!v.expiresAt) continue;
        const daysLeft = (Date.parse(v.expiresAt) - Date.now()) / 86400_000;
        if (Number.isFinite(daysLeft) && daysLeft <= 5) {
          issues.push(`- vault/${v.service}: expires in ${Math.max(0, Math.round(daysLeft * 10) / 10)}d (${v.expiresAt})`);
        }
      }
      if (issues.length > 0 && env.CACHE_KV) {
        const errAlertKey = `alert:sources:broken:${formatPhDateStamp(now)}`;
        if (!(await env.CACHE_KV.get(errAlertKey))) {
          const sent = await sendOwnerAlert(
            env,
            deps,
            `[${env.BRAND_NAME || "Zenith"} Cloud MCP] ${issues.length} sync health issue(s) need attention`,
            `Always-on sync health check flagged:\n\n${issues.join("\n")}\n\nInspect ${env.AUTH_SERVER_URL}/connections or run zenith_sync_verify.`,
          );
          if (sent.sent) {
            await env.CACHE_KV.put(errAlertKey, "sent", { expirationTtl: 86400 });
          }
        }
      }
    }
  },
};
