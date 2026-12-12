import { siteCheckRequest } from "./siteChecks.js";
import { syncIsCurrent, visibleSyncStates } from "../shared/syncScope.js";
import { revokeIdentityLink, upsertVerifiedIdentityLink, verifyAndLinkPersonalMonday, verifyAndLinkPersonalPumble } from "../shared/identityLinks.js";
import { recordAdoptionMilestone } from "../shared/portalInbox.js";
import { formatPhTime } from "../shared/timePh.js";
import {
  AuthorizationError,
  OAuthAuthorizationServer,
  type AuthRequest,
} from "@cloudflare/workers-oauth-provider";
import { WorkerEntrypoint } from "cloudflare:workers";
import { decryptJson, encryptJson, hmacSign, hmacVerify, pkceChallenge, randomToken, timingSafeEqual } from "../shared/crypto.js";
import { extractSetCookies, mergeSetCookies } from "../shared/cookies.js";
import { humanHeaders } from "../shared/human.js";
import { ALL_SCOPES } from "../shared/scopes.js";
import {
  createUser,
  getUserByEmail,
  getUserById,
  isAllowedEmail,
  listAllUsers,
  listUserApiTokens,
  mintUserApiToken,
  normalizeEmail,
  revokeUserApiToken,
  touchUserLogin,
  updateUserAccess,
  updateUserPassword,
  verifyPassword,
  WORKSPACE_USER_ID,
  type UserRecord,
} from "../shared/users.js";
import { listAllSyncStates } from "../shared/intelligence.js";
import { GoogleDirectConnector } from "../connectors/googleDirect.js";
import { ComposioConnector } from "../connectors/composio.js";
import { KlaviyoConnector } from "../connectors/klaviyo.js";
import { PumbleConnector } from "../connectors/pumble.js";
import { WordPressConnector } from "../connectors/wordpress.js";
import { ZenithCmsConnector } from "../connectors/zenithCms.js";
import { GitHubAmareConnector } from "../connectors/githubAmare.js";
import { deleteCredential, getCredential, listVaultSummaries, logAudit, putCredential, type ServiceId } from "../shared/vault.js";
import { AmareWorkConnector, type AmareWorkWebCreds } from "../connectors/amareWork.js";
import { MondayConnector } from "../connectors/monday.js";
import { CheckoutConnector } from "../connectors/checkout.js";
import { renderInstallerScript } from "./installerScript.js";
import {
  renderConnectionsPage,
  renderConsentPage,
  renderLoginPage,
  renderMonitorPage,
  renderPageSpeedPage,
  renderResetPasswordPage,
  renderSetupWizardPage,
  renderBenchmarksPage,
  renderSignupPage,
  renderSiteHealthPage,
  ZENITH_ICON_SVG,
  ZENITH_WORDMARK_SVG,
} from "./html.js";
import { buildMonitorSnapshot } from "./monitorData.js";
import type { ConnectedAppView, LiveCountsView, TeamAdoptionView } from "./portalData.js";
import type { WatchdogRpc } from "../mcp/tools/siteHealth.js";

const SERVICE_LABELS: Record<string, string> = {
  zenith_cms: "Zenith CMS",
  amare_work_web: "Amare Work",
  amare_work_oauth: "Amare Work OAuth",
  monday: "Monday.com",
  pumble: "Pumble",
  google_workspace: "Google Workspace",
  wordpress: "WordPress",
  checkout: "Amare Checkout",
  klaviyo_amare: "Klaviyo",
  github_amare: "GitHub",
};

export interface AuthEnv {
  BRAND_NAME?: string;
  ISSUER: string;
  MCP_SERVER_URL: string;
  ALLOWED_EMAIL_DOMAINS?: string;
  ADMIN_EMAILS?: string;
  TEAM_INVITE_CODE?: string;
  AMARE_WORK_BASE_URL?: string;
  ZENITH_CMS_URL?: string;
  ZENITH_CMS_ADMIN_URL?: string;
  WORDPRESS_BASE_URL?: string;
  AMARE_CHECKOUT_URL?: string;
  MONDAY_BASE_URL?: string;
  PUMBLE_WORKSPACE_ID?: string;
  OAUTH_KV: KVNamespace;
  DB: D1Database;
  ARTIFACTS: R2Bucket;
  BROWSER?: Fetcher;
  WATCHDOG?: WatchdogRpc;
  MCP_WORKER?: Fetcher;
  SESSION_SECRET: string;
  VAULT_KEY: string;
  INGEST_TOKEN: string;
  COMPOSIO_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

const SESSION_COOKIE = "zenith_mcp_session";
const SESSION_TTL_SEC = 7 * 86400;

function getAuthServer(env: AuthEnv) {
  return new OAuthAuthorizationServer<AuthEnv>({
    issuer: env.ISSUER,
    resources: [env.MCP_SERVER_URL],
    defaultResource: env.MCP_SERVER_URL,
    scopesSupported: [...ALL_SCOPES],
    clientIdMetadataDocumentEnabled: true,
    clientRegistrationEndpoint: "/oauth/register",
    authorizeEndpoint: "/authorize",
    tokenEndpoint: "/oauth/token",
  });
}

function parseCookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = req.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx > 0) out[part.slice(0, idx).trim()] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

async function createSessionCookie(env: AuthEnv, userId: string, sessionVersion = 1): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SEC;
  const payload = `${userId}.${exp}.${sessionVersion}`;
  const sig = await hmacSign(env.SESSION_SECRET, payload);
  return `${SESSION_COOKIE}=${encodeURIComponent(payload + "." + sig)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_TTL_SEC}`;
}

async function getSignedInUser(req: Request, env: AuthEnv): Promise<UserRecord | null> {
  const raw = parseCookies(req)[SESSION_COOKIE];
  if (!raw) return null;
  const parts = raw.split(".");
  if (parts.length !== 3 && parts.length !== 4) return null;
  const userId = parts[0];
  const expStr = parts[1];
  const svStr = parts.length === 4 ? parts[2] : "1";
  const sig = parts.length === 4 ? parts[3] : parts[2];
  const exp = Number(expStr);
  const cookieSv = Number(svStr);
  if (!userId || !Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const signedPayload = parts.length === 4 ? `${userId}.${expStr}.${svStr}` : `${userId}.${expStr}`;
  const valid = await hmacVerify(env.SESSION_SECRET, signedPayload, sig);
  if (!valid) return null;
  const user = await getUserById(env.DB, userId);
  if (!user || user.status !== "active") return null;
  if (user.sessionVersion !== cookieSv) return null;
  return user;
}

function isAdminEmail(email: string, adminEmailsCsv: string | undefined): boolean {
  const target = normalizeEmail(email);
  return String(adminEmailsCsv || "")
    .split(",")
    .map((e) => normalizeEmail(e))
    .filter(Boolean)
    .includes(target);
}

function isIngestAuthorized(req: Request, env: AuthEnv): boolean {
  const auth = req.headers.get("authorization") || "";
  if (!auth.startsWith("Bearer ")) return false;
  const tok = auth.slice(7).trim();
  const dummy = "0000000000000000000000000000000000000000";
  const matched = timingSafeEqual(tok, env.INGEST_TOKEN || dummy);
  return Boolean(env.INGEST_TOKEN) && matched;
}

function sanitizeNextPath(raw: string | null | undefined): string {
  const v = String(raw || "/connections").trim();
  if (!v.startsWith("/") || v.startsWith("//") || v.includes("\\")) return "/connections";
  return v;
}

async function checkLoginRateLimit(req: Request, kv: KVNamespace): Promise<{ blocked: boolean; retryAfter: number }> {
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "unknown";
  const raw = await kv.get(`rl:login:${ip}`);
  const count = raw ? Number(raw) : 0;
  if (count >= 8) return { blocked: true, retryAfter: 600 };
  return { blocked: false, retryAfter: 0 };
}

async function recordLoginFailure(req: Request, kv: KVNamespace): Promise<void> {
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "unknown";
  const key = `rl:login:${ip}`;
  const raw = await kv.get(key);
  await kv.put(key, String((raw ? Number(raw) : 0) + 1), { expirationTtl: 600 });
}

async function clearLoginFailures(req: Request, kv: KVNamespace): Promise<void> {
  const ip = req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for") || "unknown";
  await kv.delete(`rl:login:${ip}`);
}

function isCrossOriginPost(req: Request, issuer: string): boolean {
  const origin = req.headers.get("origin");
  const expectedOrigin = new URL(issuer).origin;
  if (origin) {
    try {
      return new URL(origin).origin !== expectedOrigin;
    } catch {
      return true;
    }
  }
  const fetchSite = (req.headers.get("sec-fetch-site") || "").toLowerCase();
  if (fetchSite === "cross-site") return true;
  const referer = req.headers.get("referer");
  if (referer) {
    try {
      return new URL(referer).origin !== expectedOrigin;
    } catch {
      return true;
    }
  }
  return false;
}

export default class AuthServer extends WorkerEntrypoint<AuthEnv> {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const server = getAuthServer(this.env);
    const oauth = server.getOAuthApi(this.env);
    const brand = this.env.BRAND_NAME || "Zenith";
    const allowedDomains = this.env.ALLOWED_EMAIL_DOMAINS || "amaregroup.ph";
    const awBase = (this.env.AMARE_WORK_BASE_URL || "https://work.amaregroup.ph").replace(/\/+$/, "");

    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "zenith-cloud-mcp-auth", multiUser: true, issuer: this.env.ISSUER });
    }

    if ((url.pathname === "/favicon.svg" || url.pathname === "/favicon.ico") && request.method === "GET") {
      return new Response(ZENITH_ICON_SVG, {
        headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=86400" },
      });
    }

    if (url.pathname === "/logo.svg" && request.method === "GET") {
      return new Response(ZENITH_WORDMARK_SVG, {
        headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=86400" },
      });
    }

    // Hosted 1-line installer script (zero repo clone needed for coding agents)
    if (url.pathname === "/install.mjs" && request.method === "GET") {
      return new Response(renderInstallerScript(this.env.MCP_SERVER_URL, this.env.ISSUER), {
        headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "public, max-age=300" },
      });
    }

    // One-time password reset page (admin-generated link, 30-min TTL)
    if (url.pathname === "/reset-password" && request.method === "GET") {
      const tok = url.searchParams.get("token") || "";
      const raw = tok ? await this.env.OAUTH_KV.get(`pwreset:${tok}`) : null;
      if (!raw) {
        return renderResetPasswordPage({
          brand,
          expired: true,
          adminContact: (this.env.ADMIN_EMAILS || "neil.d@amaregroup.ph").split(",")[0].trim(),
        });
      }
      const info = JSON.parse(raw) as { userId: string; email: string; expiresAt?: string };
      return renderResetPasswordPage({ brand, token: tok, email: info.email, expiresAt: info.expiresAt });
    }
    if (url.pathname === "/reset-password" && request.method === "POST") {
      const form = await request.formData();
      const tok = String(form.get("token") || "").trim();
      const password = String(form.get("password") || "");
      const raw = tok ? await this.env.OAUTH_KV.get(`pwreset:${tok}`) : null;
      if (!raw) {
        return renderResetPasswordPage({
          brand,
          expired: true,
          adminContact: (this.env.ADMIN_EMAILS || "neil.d@amaregroup.ph").split(",")[0].trim(),
        });
      }
      const info = JSON.parse(raw) as { userId: string; email: string; expiresAt?: string };
      if (password.length < 10) {
        return renderResetPasswordPage({ brand, token: tok, email: info.email, expiresAt: info.expiresAt, error: "Password must be at least 10 characters." });
      }
      await this.env.OAUTH_KV.delete(`pwreset:${tok}`);
      await updateUserPassword(this.env.DB, info.userId, password);
      await logAudit(this.env.DB, info.email, "auth", "password_reset_complete", true, 0);
      return renderLoginPage({ brand, next: "/connections", allowedDomains, email: info.email, info: `Password updated for ${info.email}. Sign in with your new password.` });
    }

    // CORS preflight for browser one-click session sync (Pumble / Google-SSO Monday)
    if (url.pathname === "/api/me/session-import" && request.method === "OPTIONS") {
      const origin = request.headers.get("origin") || "";
      const allowed = /^https:\/\/(app\.pumble\.com|tryzenith\.monday\.com)$/i.test(origin);
      return new Response(null, {
        status: 204,
        headers: {
          ...(allowed ? { "Access-Control-Allow-Origin": origin } : {}),
          "Access-Control-Allow-Methods": "POST, OPTIONS",
          "Access-Control-Allow-Headers": "Content-Type",
          "Access-Control-Max-Age": "600",
        },
      });
    }

    // One-time code exchange for employee browser session capture (zero owner permissions needed)
    if (url.pathname === "/api/me/session-import" && request.method === "POST") {
      const origin = request.headers.get("origin") || "";
      const corsHeaders: Record<string, string> = /^https:\/\/(app\.pumble\.com|tryzenith\.monday\.com)$/i.test(origin)
        ? { "Access-Control-Allow-Origin": origin }
        : {};
      const body = (await request.json().catch(() => null)) as {
        code?: string;
        service?: "pumble" | "monday";
        workspaceId?: string;
        authToken?: string;
        refreshToken?: string;
        selfUserId?: string;
        cookieHeader?: string;
      } | null;
      const code = String(body?.code || "").trim();
      if (!code || !body?.service) {
        return Response.json({ ok: false, error: "Missing import code or service" }, { status: 400, headers: corsHeaders });
      }
      const pendingRaw = await this.env.OAUTH_KV.get(`session:import:${code}`);
      if (!pendingRaw) {
        return Response.json({ ok: false, error: "Import code expired or already used. Generate a new one on /connections." }, { status: 401, headers: corsHeaders });
      }
      await this.env.OAUTH_KV.delete(`session:import:${code}`);
      const pending = JSON.parse(pendingRaw) as { userId: string; email: string; scope: "personal" | "workspace"; service?: "pumble" | "monday" };
      if (pending.service && pending.service !== body.service) {
        return Response.json({ ok: false, error: `This sync bookmark is for ${pending.service}, not ${body.service}.` }, { status: 400, headers: corsHeaders });
      }
      const targetUserId = pending.scope === "workspace" ? WORKSPACE_USER_ID : pending.userId;
      if (body.service === "pumble") {
        const workspaceId = String(body.workspaceId || this.env.PUMBLE_WORKSPACE_ID || "").trim();
        const authToken = String(body.authToken || "").trim();
        const cookieHeader = String(body.cookieHeader || "").trim();
        if (!workspaceId || (!authToken && !cookieHeader)) {
          return Response.json({ ok: false, error: "Could not find Pumble workspaceId or authToken in this tab. Make sure app.pumble.com is signed in." }, { status: 400, headers: corsHeaders });
        }
        // Always verify via Pumble API directly; never trust client-submitted selfUserId for identity linking
        let resolvedSelfUserId = "";
        let verifiedLinked = false;
        if (pending.scope === "personal") {
          const check = await verifyAndLinkPersonalPumble(this.env.DB, {
            userId: pending.userId,
            expectedEmail: pending.email,
            cred: { workspaceId, authToken, cookieHeader },
          });
          if (!check.ok) {
            return Response.json({ ok: false, error: check.error || "Could not verify your Pumble account." }, { status: 401, headers: corsHeaders });
          }
          resolvedSelfUserId = check.externalId || "";
          verifiedLinked = check.linked;
        } else {
          try {
            const infoRes = await fetch(`https://api-ga.pumble.com/workspaces/${encodeURIComponent(workspaceId)}/workspaceUsers/me`, {
              headers: {
                ...humanHeaders("https://app.pumble.com"),
                ...(authToken ? { authtoken: authToken } : {}),
                ...(cookieHeader ? { Cookie: cookieHeader } : {}),
              },
              signal: AbortSignal.timeout(10_000),
            });
            if (infoRes.ok) {
              const info = (await infoRes.json().catch(() => null)) as { id?: string; workspaceUser?: { id?: string } } | null;
              resolvedSelfUserId = String(info?.id || info?.workspaceUser?.id || "").trim();
            }
          } catch {}
        }
        await putCredential(
          this.env.DB,
          this.env.VAULT_KEY,
          "pumble",
          "session_vault",
          {
            workspaceId,
            ...(authToken ? { authToken } : {}),
            ...(body.refreshToken ? { refreshToken: String(body.refreshToken).trim() } : {}),
            ...(resolvedSelfUserId ? { selfUserId: resolvedSelfUserId } : {}),
            ...(cookieHeader ? { cookieHeader } : {}),
          },
          { workspaceId, ...(resolvedSelfUserId ? { selfUserId: resolvedSelfUserId } : {}), connectedVia: "browser_one_click_sync" },
          null,
          targetUserId,
        );
        await logAudit(this.env.DB, pending.email, "pumble", "session_import", true, 0, { scope: pending.scope, verifiedLinked });
        return Response.json({ ok: true, service: "pumble", message: "Pumble session synced to your encrypted Zenith vault." }, { headers: corsHeaders });
      }
      if (body.service === "monday") {
        const cookieHeader = String(body.cookieHeader || "").trim();
        if (!cookieHeader) {
          return Response.json({ ok: false, error: "No Monday cookie header provided." }, { status: 400, headers: corsHeaders });
        }
        const monBase = (this.env.MONDAY_BASE_URL || "https://tryzenith.monday.com").replace(/\/+$/, "");
        const verifyRes = await fetch(`${monBase}/v2`, {
          method: "POST",
          headers: humanHeaders(monBase, { Cookie: cookieHeader, "Content-Type": "application/json", "api-version": "2025-04" }),
          body: JSON.stringify({ query: "query { me { id name email } }" }),
          signal: AbortSignal.timeout(12_000),
        }).catch(() => null);
        const verifyJson = verifyRes?.ok
          ? ((await verifyRes.json().catch(() => null)) as { data?: { me?: { id?: string; name?: string; email?: string } }; errors?: unknown[] } | null)
          : null;
        const monMe = verifyJson?.data?.me;
        if (!monMe?.id) {
          return Response.json(
            { ok: false, error: "Could not verify your Monday session cookie. Make sure tryzenith.monday.com is signed in, or use the email/password login." },
            { status: 401, headers: corsHeaders },
          );
        }
        let verifiedLinked = false;
        if (pending.scope === "personal") {
          const monEmail = String(monMe.email || "").trim().toLowerCase();
          const expectedEmail = pending.email.trim().toLowerCase();
          if (!monEmail || monEmail !== expectedEmail) {
            return Response.json(
              {
                ok: false,
                error: monEmail
                  ? "Signed-in Monday account email does not match your Zenith account."
                  : "Monday did not return a verified email address for this session.",
              },
              { status: 401, headers: corsHeaders },
            );
          }
          const saved = await upsertVerifiedIdentityLink(this.env.DB, {
            userId: pending.userId,
            service: "monday",
            externalId: String(monMe.id).trim(),
            externalEmail: monEmail,
            displayName: String(monMe.name || "").trim(),
            verifiedBy: "provider_api",
          });
          if (!saved) {
            return Response.json({ ok: false, error: "Monday verified, but saving the identity link failed." }, { status: 500, headers: corsHeaders });
          }
          verifiedLinked = true;
        }
        await putCredential(
          this.env.DB,
          this.env.VAULT_KEY,
          "monday",
          "session_cookie",
          { cookieHeader, baseUrl: monBase },
          { userName: monMe.name || monMe.email, email: monMe.email, connectedVia: "browser_one_click_sync" },
          null,
          targetUserId,
        );
        await logAudit(this.env.DB, pending.email, "monday", "session_import", true, 0, { scope: pending.scope, verifiedLinked });
        return Response.json({ ok: true, service: "monday", message: `Monday connected as ${monMe.name || monMe.email}.` }, { headers: corsHeaders });
      }
      return Response.json({ ok: false, error: "Unsupported service" }, { status: 400, headers: corsHeaders });
    }

    // Public turnkey setup wizard (no login required to see instructions; personalizes once signed in)
    if (url.pathname === "/setup" && request.method === "GET") {
      const [user, allStates] = await Promise.all([
        getSignedInUser(request, this.env),
        listAllSyncStates(this.env.DB).catch(() => []),
      ]);
      const syncStates = visibleSyncStates(allStates, user?.id ?? null);
      const bySrc = new Map(syncStates.map((s) => [s.source, s]));
      const count = (source: string, key: string) => {
        const state = bySrc.get(source);
        if (!state || !syncIsCurrent(state)) return null;
        const value = state.summary[key];
        return typeof value === "number" && Number.isFinite(value) ? value : null;
      };
      const coreSources = ["pumble", "monday", "cms", "wordpress", "checkout", "klaviyo"];
      for (const source of ["amare", "gmail", "drive"]) {
        if (bySrc.has(source)) coreSources.push(source);
      }
      const healthySources = syncStates.filter((s) => coreSources.includes(s.source) && syncIsCurrent(s)).length;
      const liveCounts: LiveCountsView = {
        healthySources,
        totalSources: coreSources.length,
        checkoutPages: count("checkout", "pagesCount"),
        checkoutOffers: count("checkout", "offersCount"),
        cmsPages: count("cms", "landingPagesCount"),
        cmsActive: count("cms", "activeCampaigns"),
        klaviyoCampaigns: count("klaviyo", "emailCampaigns"),
        mondayItems: count("monday", "items") ?? count("monday", "fetchedItems"),
        wpPages: count("wordpress", "totalPages"),
      };
      return renderSetupWizardPage({
        brand,
        issuer: this.env.ISSUER,
        mcpUrl: this.env.MCP_SERVER_URL,
        user,
        googleOAuthReady: Boolean((this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET) || this.env.COMPOSIO_API_KEY),
        liveCounts,
      });
    }

    // Live real-time team monitor (combines all 9 synced sources, categorized open asks, tasks, campaigns, events, alerts)
    if (url.pathname === "/monitor" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      const tabParam = url.searchParams.get("tab") || "";
      if (tabParam === "site-health") {
        return Response.redirect(`${this.env.ISSUER}/site-health`, 302);
      }
      if (tabParam === "migration") {
        return Response.redirect(`${this.env.ISSUER}/page-speed?view=migration`, 302);
      }
      if (tabParam === "page-speed") {
        return Response.redirect(`${this.env.ISSUER}/page-speed`, 302);
      }
      if (!user) {
        const nextTarget = encodeURIComponent(url.pathname + url.search);
        return Response.redirect(`${this.env.ISSUER}/login?next=${nextTarget}`, 302);
      }
      const hoursRaw = Number(url.searchParams.get("hours") || 24);
      const hours = Number.isFinite(hoursRaw) ? Math.min(Math.max(hoursRaw, 1), 168) : 24;
      const todayPh = url.searchParams.get("today") === "1";
      const rawScopeParam = url.searchParams.get("scope");
      const rawWhoParam = url.searchParams.get("who");
      const scope: "shared" | "personal" =
        rawScopeParam === "personal"
          ? "personal"
          : rawScopeParam === "shared"
            ? "shared"
            : rawWhoParam === "mine"
              ? "personal"
              : "shared";
      const query = url.searchParams.get("q") || "";
      const tasksLimit = Number(url.searchParams.get("tasksLimit") || 60);
      const tasksOffset = Number(url.searchParams.get("tasksOffset") || 0);
      const eventsLimit = Number(url.searchParams.get("eventsLimit") || 80);
      const eventsOffset = Number(url.searchParams.get("eventsOffset") || 0);
      // Team Monitor never loads Watchdog payloads on refresh, Website Health and Page Speed have their own routes
      const snapshot = await buildMonitorSnapshot(this.env.DB, user.id, {
        hours,
        todayPh,
        scope,
        query,
        tasksLimit: Number.isFinite(tasksLimit) ? tasksLimit : 60,
        tasksOffset: Number.isFinite(tasksOffset) ? tasksOffset : 0,
        eventsLimit: Number.isFinite(eventsLimit) ? eventsLimit : 80,
        eventsOffset: Number.isFinite(eventsOffset) ? eventsOffset : 0,
        siteHealth: null,
      });
      return renderMonitorPage({
        brand,
        issuer: this.env.ISSUER,
        mcpUrl: this.env.MCP_SERVER_URL,
        user,
        snapshot,
        flash: url.searchParams.get("flash")?.slice(0, 160) || undefined,
        error: url.searchParams.get("error")?.slice(0, 200) || undefined,
      });
    }

    // Dedicated Website Health route (Watchdog live pages, incidents, checkout & tracking checks)
    if (url.pathname === "/site-health" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
      const siteHealth = this.env.WATCHDOG ? await this.env.WATCHDOG.getSiteHealth().catch(() => null) : null;
      return renderSiteHealthPage({
        brand,
        issuer: this.env.ISSUER,
        mcpUrl: this.env.MCP_SERVER_URL,
        user,
        siteHealth,
        flash: url.searchParams.get("flash")?.slice(0, 160) || undefined,
        error: url.searchParams.get("error")?.slice(0, 200) || undefined,
      });
    }

    // Dedicated Page Speed & WordPress-to-CMS Migration Parity route
    if (url.pathname === "/page-speed" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302);
      const siteHealth = this.env.WATCHDOG ? await this.env.WATCHDOG.getSiteHealth().catch(() => null) : null;
      return renderPageSpeedPage({
        brand,
        issuer: this.env.ISSUER,
        mcpUrl: this.env.MCP_SERVER_URL,
        user,
        siteHealth,
        flash: url.searchParams.get("flash")?.slice(0, 160) || undefined,
        error: url.searchParams.get("error")?.slice(0, 200) || undefined,
      });
    }

    // Dedicated Migration tracker shortcut route -> points cleanly to /page-speed?view=migration
    if (url.pathname === "/migration" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=${encodeURIComponent("/page-speed?view=migration")}`, 302);
      return Response.redirect(`${this.env.ISSUER}/page-speed?view=migration`, 302);
    }

    if (url.pathname === "/api/site-health" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      const forceRebuild = url.searchParams.get("force") === "1";
      const siteHealth = this.env.WATCHDOG ? await this.env.WATCHDOG.getSiteHealth({ forceRebuild }).catch(() => null) : null;
      return Response.json({ ok: true, siteHealth }, { headers: { "Cache-Control": "private, no-cache" } });
    }

    if (url.pathname === "/api/monitor/snapshot" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ error: "unauthorized" }, { status: 401 });
      const hoursRaw = Number(url.searchParams.get("hours") || 24);
      const hours = Number.isFinite(hoursRaw) ? Math.min(Math.max(hoursRaw, 1), 168) : 24;
      const todayPh = url.searchParams.get("today") === "1";
      const rawScopeParam = url.searchParams.get("scope");
      const rawWhoParam = url.searchParams.get("who");
      const scope: "shared" | "personal" =
        rawScopeParam === "personal"
          ? "personal"
          : rawScopeParam === "shared"
            ? "shared"
            : rawWhoParam === "mine"
              ? "personal"
              : "shared";
      const query = url.searchParams.get("q") || "";
      const tasksLimit = Number(url.searchParams.get("tasksLimit") || 60);
      const tasksOffset = Number(url.searchParams.get("tasksOffset") || 0);
      const eventsLimit = Number(url.searchParams.get("eventsLimit") || 80);
      const eventsOffset = Number(url.searchParams.get("eventsOffset") || 0);
      const snapshot = await buildMonitorSnapshot(this.env.DB, user.id, {
        hours,
        todayPh,
        scope,
        query,
        tasksLimit: Number.isFinite(tasksLimit) ? tasksLimit : 60,
        tasksOffset: Number.isFinite(tasksOffset) ? tasksOffset : 0,
        eventsLimit: Number.isFinite(eventsLimit) ? eventsLimit : 80,
        eventsOffset: Number.isFinite(eventsOffset) ? eventsOffset : 0,
        siteHealth: null,
      });
      const { generatedAt: _g, generatedAtPh: _gp, ...stable } = snapshot;
      const digestBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(stable)));
      const etag = `W/"mon-${[...new Uint8Array(digestBuf)].slice(0, 10).map((b) => b.toString(16).padStart(2, "0")).join("")}"`;
      const inm = request.headers.get("if-none-match") || "";
      if (inm && inm.split(",").some((t) => t.trim() === etag || t.trim() === "*")) {
        return new Response(null, { status: 304, headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
      }
      return Response.json(snapshot, { headers: { ETag: etag, "Cache-Control": "private, no-cache" } });
    }

    // Per-user private inbox actions: mark reviewed, snooze, follow, read later
    if (url.pathname === "/monitor/item-state" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      const body = (await request.json().catch(() => null)) as {
        itemKey?: string;
        reviewed?: boolean;
        followed?: boolean;
        readLater?: boolean;
        snoozedUntil?: string | null;
      } | null;
      const itemKey = String(body?.itemKey || "").trim().slice(0, 160);
      if (!itemKey) return Response.json({ ok: false, error: "missing itemKey" }, { status: 400 });
      const now = new Date().toISOString();
      const existing = await this.env.DB
        .prepare("SELECT reviewed_at, snoozed_until, followed, read_later FROM monitor_user_item_state WHERE user_id = ?1 AND item_key = ?2")
        .bind(user.id, itemKey)
        .first<{ reviewed_at: string | null; snoozed_until: string | null; followed: number; read_later: number }>()
        .catch(() => null);
      const nextReviewed = body?.reviewed !== undefined ? (body.reviewed ? now : null) : (existing?.reviewed_at ?? null);
      const nextFollowed = body?.followed !== undefined ? (body.followed ? 1 : 0) : (existing?.followed ?? 0);
      const nextReadLater = body?.readLater !== undefined ? (body.readLater ? 1 : 0) : (existing?.read_later ?? 0);
      const nextSnoozed = body?.snoozedUntil !== undefined ? body.snoozedUntil : (existing?.snoozed_until ?? null);
      await this.env.DB
        .prepare(
          `INSERT INTO monitor_user_item_state (user_id, item_key, reviewed_at, snoozed_until, followed, read_later, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(user_id, item_key) DO UPDATE SET
             reviewed_at = excluded.reviewed_at,
             snoozed_until = excluded.snoozed_until,
             followed = excluded.followed,
             read_later = excluded.read_later,
             updated_at = excluded.updated_at`,
        )
        .bind(user.id, itemKey, nextReviewed, nextSnoozed, nextFollowed, nextReadLater, now)
        .run();
      return Response.json({ ok: true, itemKey, reviewed: Boolean(nextReviewed), followed: Boolean(nextFollowed), readLater: Boolean(nextReadLater), snoozedUntil: nextSnoozed });
    }

    // Per-user saved filter views (create / delete)
    if (url.pathname === "/monitor/saved-views" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      const body = (await request.json().catch(() => null)) as { action?: "save" | "delete"; id?: string; label?: string; queryJson?: string } | null;
      if (body?.action === "delete" && body.id) {
        await this.env.DB.prepare("DELETE FROM monitor_saved_views WHERE id = ?1 AND user_id = ?2").bind(String(body.id), user.id).run();
        return Response.json({ ok: true, deleted: body.id });
      }
      const label = String(body?.label || "").trim().slice(0, 60);
      const queryJson = String(body?.queryJson || "{}").slice(0, 800);
      if (!label) return Response.json({ ok: false, error: "missing label" }, { status: 400 });
      const id = `sv_${randomToken(10)}`;
      const now = new Date().toISOString();
      await this.env.DB
        .prepare("INSERT INTO monitor_saved_views (id, user_id, label, query_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5)")
        .bind(id, user.id, label, queryJson, now)
        .run();
      return Response.json({ ok: true, view: { id, label, queryJson, createdAt: now } });
    }

    // Per-user Monitor preferences: role view, English/Filipino wording, opt-in digest & quiet hours (strictly scoped to signed-in user)
    if (url.pathname === "/monitor/prefs" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      const body = (await request.json().catch(() => null)) as {
        roleView?: string;
        lang?: string;
        digestOptIn?: boolean;
        digestChannel?: string;
        quietStartPh?: string;
        quietEndPh?: string;
      } | null;
      const roleView = ["all", "marketing", "design", "engineering", "leadership"].includes(String(body?.roleView || "")) ? String(body?.roleView) : "all";
      const lang = body?.lang === "tl" ? "tl" : "en";
      const digestOptIn = body?.digestOptIn ? 1 : 0;
      const digestChannel = ["none", "portal_preview", "email"].includes(String(body?.digestChannel || "")) ? String(body?.digestChannel) : (digestOptIn ? "portal_preview" : "none");
      const hmOk = (v: string | undefined, fallback: string) => (v && /^\d{1,2}:\d{2}$/.test(v.trim()) ? v.trim() : fallback);
      const quietStartPh = hmOk(body?.quietStartPh, "21:00");
      const quietEndPh = hmOk(body?.quietEndPh, "08:00");
      const now = new Date().toISOString();
      await this.env.DB
        .prepare(
          `INSERT INTO monitor_user_prefs (user_id, role_view, lang, digest_opt_in, digest_channel, quiet_start_ph, quiet_end_ph, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
           ON CONFLICT(user_id) DO UPDATE SET
             role_view = excluded.role_view,
             lang = excluded.lang,
             digest_opt_in = excluded.digest_opt_in,
             digest_channel = excluded.digest_channel,
             quiet_start_ph = excluded.quiet_start_ph,
             quiet_end_ph = excluded.quiet_end_ph,
             updated_at = excluded.updated_at`,
        )
        .bind(user.id, roleView, lang, digestOptIn, digestChannel, quietStartPh, quietEndPh, now)
        .run();
      return Response.json({ ok: true, prefs: { roleView, lang, digestOptIn: Boolean(digestOptIn), digestChannel, quietStartPh, quietEndPh } });
    }

    // Ask ownership, backup, approver, reminder, escalation & handoff metadata (with correction audit)
    if (url.pathname === "/monitor/asks/meta" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      const body = (await request.json().catch(() => null)) as {
        askId?: string;
        assigneeEmail?: string | null;
        backupEmail?: string | null;
        approverEmail?: string | null;
        reminderAt?: string | null;
        escalateAt?: string | null;
        handoffNote?: string | null;
      } | null;
      const askId = String(body?.askId || "").trim().slice(0, 140);
      if (!askId) return Response.json({ ok: false, error: "missing askId" }, { status: 400 });
      const askRow = await this.env.DB
        .prepare("SELECT id, status FROM open_asks WHERE id = ?1 AND owner_user_id IN (?2, ?3)")
        .bind(askId, user.id, WORKSPACE_USER_ID)
        .first<{ id: string; status: string }>()
        .catch(() => null);
      if (!askRow) return Response.json({ ok: false, error: "Ask not found or not editable by this account" }, { status: 404 });
      const existing = await this.env.DB
        .prepare("SELECT assignee_email, backup_email, approver_email, reminder_at, escalate_at, handoff_note FROM ask_workflow_meta WHERE ask_id = ?1")
        .bind(askId)
        .first<{ assignee_email: string | null; backup_email: string | null; approver_email: string | null; reminder_at: string | null; escalate_at: string | null; handoff_note: string | null }>()
        .catch(() => null);
      const cleanStr = (v: string | null | undefined, max: number) => (v === undefined ? undefined : v === null || !v.trim() ? null : v.trim().slice(0, max));
      const nextAssignee = cleanStr(body?.assigneeEmail, 120) !== undefined ? cleanStr(body?.assigneeEmail, 120)! : (existing?.assignee_email ?? null);
      const nextBackup = cleanStr(body?.backupEmail, 120) !== undefined ? cleanStr(body?.backupEmail, 120)! : (existing?.backup_email ?? null);
      const nextApprover = cleanStr(body?.approverEmail, 120) !== undefined ? cleanStr(body?.approverEmail, 120)! : (existing?.approver_email ?? null);
      const nextReminder = cleanStr(body?.reminderAt, 40) !== undefined ? cleanStr(body?.reminderAt, 40)! : (existing?.reminder_at ?? null);
      const nextEscalate = cleanStr(body?.escalateAt, 40) !== undefined ? cleanStr(body?.escalateAt, 40)! : (existing?.escalate_at ?? null);
      const nextNote = cleanStr(body?.handoffNote, 300) !== undefined ? cleanStr(body?.handoffNote, 300)! : (existing?.handoff_note ?? null);
      const now = new Date().toISOString();
      await this.env.DB
        .prepare(
          `INSERT INTO ask_workflow_meta (ask_id, assignee_email, backup_email, approver_email, reminder_at, escalate_at, handoff_note, updated_by, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
           ON CONFLICT(ask_id) DO UPDATE SET
             assignee_email = excluded.assignee_email,
             backup_email = excluded.backup_email,
             approver_email = excluded.approver_email,
             reminder_at = excluded.reminder_at,
             escalate_at = excluded.escalate_at,
             handoff_note = excluded.handoff_note,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
        )
        .bind(askId, nextAssignee, nextBackup, nextApprover, nextReminder, nextEscalate, nextNote, user.email, now)
        .run();
      await this.env.DB
        .prepare("INSERT INTO ask_corrections (ask_id, actor_email, action, prev_status, next_status, note, created_at) VALUES (?1, ?2, 'workflow_meta', ?3, ?3, ?4, ?5)")
        .bind(askId, user.email, askRow.status, `assignee=${nextAssignee || "none"}; backup=${nextBackup || "none"}${nextNote ? `; note=${nextNote}` : ""}`, now)
        .run()
        .catch(() => {});
      return Response.json({ ok: true, askId, assigneeEmail: nextAssignee, backupEmail: nextBackup, approverEmail: nextApprover, reminderAt: nextReminder, escalateAt: nextEscalate, handoffNote: nextNote });
    }

    // Split or regroup a mistakenly grouped topic item
    if (url.pathname === "/monitor/topics/override" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      const body = (await request.json().catch(() => null)) as { itemKey?: string; topicId?: string; split?: boolean } | null;
      const itemKey = String(body?.itemKey || "").trim().slice(0, 140);
      if (!itemKey) return Response.json({ ok: false, error: "missing itemKey" }, { status: 400 });
      const now = new Date().toISOString();
      await this.env.DB
        .prepare(
          `INSERT INTO monitor_topic_overrides (item_key, topic_id, split_flag, updated_by, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT(item_key) DO UPDATE SET topic_id = excluded.topic_id, split_flag = excluded.split_flag, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        )
        .bind(itemKey, String(body?.topicId || "").trim().slice(0, 100), body?.split ? 1 : 0, user.email, now)
        .run();
      return Response.json({ ok: true, itemKey, split: Boolean(body?.split) });
    }

    if (url.pathname === "/api/site-evidence") {
      if (request.method !== "GET" && isCrossOriginPost(request, this.env.ISSUER)) return Response.json({error:"Invalid origin"}, {status:403});
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({error:"Sign in again"}, {status:401});
      if (!this.env.WATCHDOG) return Response.json({error:"Website checks unavailable"}, {status:503});
      const response = await siteCheckRequest(request, this.env.WATCHDOG, this.env.BROWSER, user);
      if (request.method === "POST") await logAudit(this.env.DB, user.email, "watchdog","site_evidence",response.ok,0,{status:response.status});
      return response;
    }

    if (url.pathname === "/monitor/site-health/verify" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
      if (!user) return wantsJson ? Response.json({ ok: false, error: "unauthorized" }, { status: 401 }) : Response.redirect(`${this.env.ISSUER}/login?next=/monitor`, 302);
      if (!this.env.WATCHDOG) {
        return wantsJson ? Response.json({ ok: false, error: "Watchdog not configured" }, { status: 503 }) : Response.redirect(`${this.env.ISSUER}/monitor?error=Watchdog+unavailable`, 302);
      }
      const ct = request.headers.get("Content-Type") || "";
      let target = "";
      if (ct.includes("application/json")) {
        const body = (await request.json().catch(() => null)) as { target?: string } | null;
        target = String(body?.target || "").trim();
      } else {
        const form = await request.formData().catch(() => null);
        target = String(form?.get("target") || "").trim();
      }
      const res = target
        ? await this.env.WATCHDOG.checkTargetNow(target)
        : await this.env.WATCHDOG.runPrioritySweep(16);
      await logAudit(this.env.DB, user.email, "watchdog", target ? "verify_target" : "priority_sweep", true, 0, { target: target || "priority_16" });
      if (wantsJson) return Response.json({ ok: true, result: res });
      return Response.redirect(`${this.env.ISSUER}/monitor?tab=site-health&flash=${encodeURIComponent(target ? `Checked ${target}` : "Verified live pages")}`, 302);
    }

    // Mark an in-portal notification as read (strictly scoped to signed-in user)
    if (url.pathname === "/monitor/notifications/read" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.json({ ok: false, error: "unauthorized" }, { status: 401 });
      const body = (await request.json().catch(() => null)) as { id?: string; all?: boolean } | null;
      const now = new Date().toISOString();
      if (body?.all) {
        await this.env.DB.prepare("UPDATE portal_notifications SET read_at = ?1 WHERE user_id = ?2 AND read_at IS NULL").bind(now, user.id).run();
      } else if (body?.id) {
        await this.env.DB.prepare("UPDATE portal_notifications SET read_at = ?1 WHERE id = ?2 AND user_id = ?3").bind(now, String(body.id), user.id).run();
      }
      return Response.json({ ok: true });
    }

    // Admin-only single-source safe retry forwarded to the MCP scheduler with lease and audit log
    if (url.pathname === "/admin/sync/retry" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user || user.role !== "admin") return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
      const form = await request.formData().catch(() => null);
      const source = String(form?.get("source") || "").trim();
      const sharedSources = new Set(["pumble", "monday", "wordpress", "checkout", "cms", "klaviyo"]);
      if (!sharedSources.has(source)) return Response.redirect(`${this.env.ISSUER}/connections?scope=workspace&error=${encodeURIComponent("Only shared team sources can be retried here")}`, 302);
      if (!this.env.MCP_WORKER) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=workspace&error=${encodeURIComponent("Sync scheduler binding unavailable")}`, 302);
      }
      const retryRes = await this.env.MCP_WORKER.fetch("https://zenith-mcp.internal/api/admin/sync/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.env.INGEST_TOKEN}` },
        body: JSON.stringify({ source, actorEmail: user.email, ownerUserId: WORKSPACE_USER_ID }),
      }).catch(() => null);
      if (!retryRes || !retryRes.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=workspace&error=${encodeURIComponent(`Retry failed for ${source}`)}`, 302);
      }
      const payload = (await retryRes.json().catch(() => null)) as { result?: { status?: string; reason?: string; error?: string } } | null;
      const st = payload?.result?.status || "done";
      const msg = st === "skipped" ? `${source} is already syncing (${payload?.result?.reason || "lease active"})` : `Retried ${source} sync (${st})`;
      return Response.redirect(`${this.env.ISSUER}/connections?scope=workspace&flash=${encodeURIComponent(msg)}`, 302);
    }

    // Admin-only fixed read-only AI gateway smoke check via private MCP_WORKER service binding
    if (url.pathname === "/admin/sync/check-tools" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user || user.role !== "admin") return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
      if (!this.env.MCP_WORKER) return Response.json({ ok: false, error: "MCP service binding unavailable" }, { status: 503 });
      const checkedAt = new Date().toISOString();
      const rpc = async (id: number, method: string, params: Record<string, unknown>) => {
        const r = await this.env.MCP_WORKER!.fetch("https://zenith-mcp.internal/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.env.INGEST_TOKEN}` },
          body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
        });
        const json = (await r.json().catch(() => null)) as { result?: { isError?: boolean; tools?: Array<{ name?: string }>; content?: Array<{ text?: string }> }; error?: { message?: string } } | null;
        return { status: r.status, json };
      };
      const [listRes, evRes, incRes] = await Promise.all([
        rpc(1, "tools/list", {}).catch(() => null),
        rpc(2, "tools/call", { name: "zenith_page_evidence", arguments: { target: "cms:lp-1" } }).catch(() => null),
        rpc(3, "tools/call", { name: "zenith_incidents", arguments: { resolved: true } }).catch(() => null),
      ]);
      const toolsArr = listRes?.json?.result?.tools || [];
      const toolNames = new Set(toolsArr.map((t) => String(t?.name || "")));
      const toolsOk = Boolean(
        listRes &&
        listRes.status === 200 &&
        Array.isArray(toolsArr) &&
        toolsArr.length > 0 &&
        toolNames.has("zenith_page_evidence") &&
        toolNames.has("zenith_incidents"),
      );
      const parseCall = (res: Awaited<ReturnType<typeof rpc>> | null) => {
        if (!res || res.status !== 200 || res.json?.error || res.json?.result?.isError) return { ok: false, parsed: null as Record<string, unknown> | null };
        const txt = res.json?.result?.content?.[0]?.text || "";
        try {
          const parsed = JSON.parse(txt) as Record<string, unknown>;
          if (parsed && typeof parsed.error === "string" && parsed.error) return { ok: false, parsed };
          return { ok: true, parsed };
        } catch {
          return { ok: false, parsed: null as Record<string, unknown> | null };
        }
      };
      const ev = parseCall(evRes);
      const inc = parseCall(incRes);
      const evValid = Boolean(
        ev.ok &&
        ev.parsed &&
        Array.isArray(ev.parsed.days) &&
        Array.isArray(ev.parsed.browser) &&
        typeof ev.parsed.samples === "number",
      );
      const incValid = Boolean(
        inc.ok &&
        inc.parsed &&
        typeof inc.parsed.count === "number" &&
        Array.isArray(inc.parsed.incidents),
      );
      const summary = {
        ok: toolsOk && evValid && incValid,
        checkedAt,
        checkedPh: formatPhTime(checkedAt) || checkedAt,
        toolsList: { ok: toolsOk, count: toolsArr.length },
        pageEvidence: {
          ok: evValid,
          target: "cms:lp-1",
          historyCount: typeof ev.parsed?.samples === "number" ? ev.parsed.samples : 0,
          checksCount: Array.isArray(ev.parsed?.browser) ? ev.parsed.browser.length : 0,
          generatedAtPh: typeof ev.parsed?.generatedAtPH === "string" ? ev.parsed!.generatedAtPH : null,
        },
        incidentsResolved: {
          ok: incValid,
          count: typeof inc.parsed?.count === "number" ? inc.parsed!.count : 0,
          shown: typeof inc.parsed?.shown === "number" ? inc.parsed!.shown : (Array.isArray(inc.parsed?.incidents) ? inc.parsed!.incidents.length : 0),
          generatedAtPh: typeof inc.parsed?.generatedAtPH === "string" ? inc.parsed!.generatedAtPH : null,
        },
      };
      await logAudit(this.env.DB, user.email, "gateway", "admin_check_ai_tools", summary.ok, 0, {
        toolsCount: summary.toolsList.count,
        pageEvidenceOk: summary.pageEvidence.ok,
        incidentsOk: summary.incidentsResolved.ok,
      });
      return Response.json(summary);
    }

    if (url.pathname === "/monitor/incidents/ack" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
      if (!user) return wantsJson ? Response.json({ ok: false, error: "unauthorized" }, { status: 401 }) : Response.redirect(`${this.env.ISSUER}/login?next=/monitor`, 302);
      const ct = request.headers.get("Content-Type") || "";
      let incidentId = "";
      if (ct.includes("application/json")) {
        const body = (await request.json().catch(() => null)) as { incidentId?: string } | null;
        incidentId = String(body?.incidentId || "").trim();
      } else {
        const form = await request.formData().catch(() => null);
        incidentId = String(form?.get("incidentId") || "").trim();
      }
      const ack = incidentId && this.env.WATCHDOG ? await this.env.WATCHDOG.acknowledgeIncident(incidentId, user.email) : { ok: false };
      await logAudit(this.env.DB, user.email, "watchdog", "ack_incident", ack.ok, 0, { incidentId });
      if (wantsJson) return Response.json(ack, { status: ack.ok ? 200 : 404 });
      return Response.redirect(`${this.env.ISSUER}/monitor?tab=site-health&flash=${encodeURIComponent(ack.ok ? "Incident acknowledged" : "Incident not found")}`, 302);
    }

    // Revoke a connected AI app OAuth grant (ChatGPT, Claude, etc.) from /connections
    if (url.pathname === "/connections/apps/revoke" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const grantId = String(form.get("grantId") || "").trim();
      if (grantId) {
        await oauth.revokeGrant(grantId, user.id).catch(() => {});
        await logAudit(this.env.DB, user.email, "auth", "oauth_revoke_app", true, 0, { grantId });
      }
      return Response.redirect(`${this.env.ISSUER}/connections?flash=${encodeURIComponent("Disconnected AI app")}`, 302);
    }

    if (url.pathname === "/monitor/asks/update" && request.method === "POST") {
      if (isCrossOriginPost(request, this.env.ISSUER)) return new Response("Cross-origin POST rejected", { status: 403 });
      const user = await getSignedInUser(request, this.env);
      const wantsJson = (request.headers.get("Accept") || "").includes("application/json");
      if (!user) {
        return wantsJson ? Response.json({ ok: false, error: "unauthorized" }, { status: 401 }) : Response.redirect(`${this.env.ISSUER}/login?next=/monitor`, 302);
      }
      const ct = request.headers.get("Content-Type") || "";
      let askId = "";
      let nextStatus = "";
      let note = "";
      if (ct.includes("application/json")) {
        const body = (await request.json().catch(() => null)) as { askId?: string; status?: string; note?: string } | null;
        askId = String(body?.askId || "").trim();
        nextStatus = String(body?.status || "").trim();
        note = String(body?.note || "").trim().slice(0, 240);
      } else {
        const form = await request.formData();
        askId = String(form.get("askId") || "").trim();
        nextStatus = String(form.get("status") || "").trim();
        note = String(form.get("note") || "").trim().slice(0, 240);
      }
      if (askId && (nextStatus === "cleared" || nextStatus === "open" || nextStatus === "answered")) {
        const now = new Date().toISOString();
        const prevRow = await this.env.DB
          .prepare("SELECT status FROM open_asks WHERE id = ?1 AND owner_user_id IN (?2, ?3)")
          .bind(askId, user.id, WORKSPACE_USER_ID)
          .first<{ status: string }>()
          .catch(() => null);
        const reasonText = note || (nextStatus === "answered" ? `Marked answered by ${user.email}` : `Updated in Monitor by ${user.email}`);
        const upd = await this.env.DB
          .prepare(
            `UPDATE open_asks
             SET status = ?1,
                 updated_at = ?2,
                 cleared_at = CASE WHEN ?1 IN ('cleared', 'answered') THEN ?2 ELSE NULL END,
                 cleared_reason = CASE WHEN ?1 IN ('cleared', 'answered') THEN ?3 ELSE NULL END
             WHERE id = ?4 AND owner_user_id IN (?5, ?6)`,
          )
          .bind(nextStatus, now, reasonText, askId, user.id, WORKSPACE_USER_ID)
          .run();
        const changed = Number(upd.meta?.changes ?? 0);
        if (changed === 0) {
          await logAudit(this.env.DB, user.email, "monitor", "update_ask_status", false, 0, { askId, nextStatus, reason: "not_found_or_forbidden" });
          if (wantsJson) return Response.json({ ok: false, error: "Ask not found or not editable by this account" }, { status: 404 });
          return Response.redirect(`${this.env.ISSUER}/monitor?error=${encodeURIComponent("Ask not found or cannot be updated.")}`, 302);
        }
        await this.env.DB
          .prepare(
            "INSERT INTO ask_corrections (ask_id, actor_email, action, prev_status, next_status, note, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
          )
          .bind(askId, user.email, `status_${nextStatus}`, prevRow?.status || null, nextStatus, note || null, now)
          .run()
          .catch(() => {});
        await logAudit(this.env.DB, user.email, "monitor", "update_ask_status", true, 0, { askId, nextStatus });
        if (wantsJson) {
          return Response.json({ ok: true, askId, status: nextStatus, updatedAt: now });
        }
      } else if (wantsJson) {
        return Response.json({ ok: false, error: "invalid_request" }, { status: 400 });
      }
      return Response.redirect(`${this.env.ISSUER}/monitor?flash=${encodeURIComponent(nextStatus === "cleared" ? "Marked ask as done" : "Reopened ask")}`, 302);
    }

    // Public benchmarks with a live freshness strip read straight from production sync_state
    if (url.pathname === "/benchmarks" && request.method === "GET") {
      const [user, allStates] = await Promise.all([getSignedInUser(request, this.env), listAllSyncStates(this.env.DB).catch(() => [])]);
      return renderBenchmarksPage({ brand, issuer: this.env.ISSUER, mcpUrl: this.env.MCP_SERVER_URL, user, syncStates: user ? visibleSyncStates(allStates, user.id) : allStates });
    }

    if (url.pathname === "/oauth/client-metadata.json") {
      return Response.json(
        {
          client_id: `${this.env.ISSUER}/oauth/client-metadata.json`,
          client_name: `${brand} Cloud MCP Gateway`,
          client_uri: this.env.ISSUER,
          redirect_uris: [
            `${this.env.ISSUER}/connect/amare-work/callback`,
            `${this.env.ISSUER}/connect/zenith-cms/callback`,
          ],
          grant_types: ["authorization_code", "refresh_token"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
        { headers: { "Cache-Control": "public, max-age=3600" } },
      );
    }

    // Enforce same-origin Origin check on browser POST routes (excluding CORS /api/me/session-import and M2M /api/vault/put)
    if (
      request.method === "POST" &&
      !url.pathname.startsWith("/api/") &&
      !url.pathname.startsWith("/oauth/") &&
      isCrossOriginPost(request, this.env.ISSUER)
    ) {
      return new Response("Forbidden: cross-origin POST", { status: 403 });
    }

    // Signup
    if (url.pathname === "/signup" && request.method === "GET") {
      const inviteToken = url.searchParams.get("invite") || "";
      let invitedEmail: string | undefined;
      if (inviteToken) {
        const invRaw = await this.env.OAUTH_KV.get(`invite:${inviteToken}`);
        if (invRaw) {
          try { invitedEmail = (JSON.parse(invRaw) as { email?: string }).email; } catch {}
        }
      }
      return renderSignupPage({
        brand,
        next: sanitizeNextPath(url.searchParams.get("next")),
        allowedDomains,
        requireInvite: Boolean(this.env.TEAM_INVITE_CODE) || !inviteToken,
        inviteToken: inviteToken || undefined,
        email: invitedEmail,
      });
    }
    if (url.pathname === "/signup" && request.method === "POST") {
      const rl = await checkLoginRateLimit(request, this.env.OAUTH_KV);
      if (rl.blocked) return new Response("Too many attempts. Try again later.", { status: 429 });
      const form = await request.formData();
      const name = String(form.get("name") || "").trim();
      let email = normalizeEmail(String(form.get("email") || ""));
      const password = String(form.get("password") || "");
      const inviteCode = String(form.get("inviteCode") || "").trim();
      const inviteToken = String(form.get("inviteToken") || "").trim();
      const safeNext = sanitizeNextPath(String(form.get("next") || "/connections"));

      let verifiedByInvite = false;
      let invitedRole: "admin" | "member" = "member";
      if (inviteToken) {
        const invRaw = await this.env.OAUTH_KV.get(`invite:${inviteToken}`);
        if (!invRaw) {
          return renderSignupPage({ brand, next: safeNext, allowedDomains, requireInvite: true, email, name, error: "This invite link expired or was already used. Ask an admin for a fresh invite link." });
        }
        const inv = JSON.parse(invRaw) as { email: string; role?: "admin" | "member" };
        email = normalizeEmail(inv.email);
        invitedRole = inv.role === "admin" ? "admin" : "member";
        verifiedByInvite = true;
      }

      if (!isAllowedEmail(email, allowedDomains)) {
        return renderSignupPage({ brand, next: safeNext, allowedDomains, requireInvite: Boolean(this.env.TEAM_INVITE_CODE), email, name, error: `Email must end with @${allowedDomains.split(",")[0].trim()}.` });
      }
      if (password.length < 10) {
        return renderSignupPage({ brand, next: safeNext, allowedDomains, requireInvite: Boolean(this.env.TEAM_INVITE_CODE), inviteToken: inviteToken || undefined, email, name, error: "Password must be at least 10 characters." });
      }
      if (!verifiedByInvite) {
        const existingUsersCount = await this.env.DB.prepare("SELECT COUNT(*) as c FROM users").first<{ c: number }>().catch(() => ({ c: 1 }));
        const hasAnyUsers = Number(existingUsersCount?.c || 0) > 0;
        if (this.env.TEAM_INVITE_CODE) {
          if (!timingSafeEqual(inviteCode, this.env.TEAM_INVITE_CODE)) {
            await recordLoginFailure(request, this.env.OAUTH_KV);
            return renderSignupPage({ brand, next: safeNext, allowedDomains, requireInvite: true, email, name, error: "Invalid team invite code." });
          }
        } else if (hasAnyUsers) {
          return renderSignupPage({
            brand,
            next: safeNext,
            allowedDomains,
            requireInvite: true,
            email,
            name,
            error: "New accounts require an invite link from a Zenith admin so nobody can spoof a company email. Ask your admin on Pumble for your invite link.",
          });
        }
      }
      const existing = await getUserByEmail(this.env.DB, email);
      if (existing) {
        return renderSignupPage({ brand, next: safeNext, allowedDomains, requireInvite: Boolean(this.env.TEAM_INVITE_CODE), email, name, error: "An account with this email already exists. Sign in instead." });
      }
      if (inviteToken) await this.env.OAUTH_KV.delete(`invite:${inviteToken}`).catch(() => {});
      const role = verifiedByInvite ? invitedRole : isAdminEmail(email, this.env.ADMIN_EMAILS) ? "admin" : "member";
      const user = await createUser(this.env.DB, { email, name, password, role });
      this.ctx.waitUntil(logAudit(this.env.DB, user.email, "auth", "user_signup", true, 0, { role, verifiedByInvite }));
      const cookie = await createSessionCookie(this.env, user.id, user.sessionVersion);
      return new Response(null, { status: 302, headers: { Location: safeNext, "Set-Cookie": cookie } });
    }

    // Login
    if (url.pathname === "/login" && request.method === "GET") {
      return renderLoginPage({ brand, next: sanitizeNextPath(url.searchParams.get("next")), allowedDomains });
    }
    if (url.pathname === "/login" && request.method === "POST") {
      const rl = await checkLoginRateLimit(request, this.env.OAUTH_KV);
      if (rl.blocked) return new Response("Too many failed attempts. Try again later.", { status: 429, headers: { "Retry-After": String(rl.retryAfter) } });
      const form = await request.formData();
      const email = normalizeEmail(String(form.get("email") || ""));
      const password = String(form.get("password") || "");
      const safeNext = sanitizeNextPath(String(form.get("next") || "/connections"));
      const user = await getUserByEmail(this.env.DB, email);
      const ok = user && user.status === "active" && (await verifyPassword(password, user.passwordSalt, user.passwordHash));
      if (!ok || !user) {
        await recordLoginFailure(request, this.env.OAUTH_KV);
        this.ctx.waitUntil(logAudit(this.env.DB, email || "anonymous", "auth", "user_login", false, 0));
        return renderLoginPage({ brand, next: safeNext, allowedDomains, email, error: "Invalid email or password." });
      }
      await clearLoginFailures(request, this.env.OAUTH_KV);
      await touchUserLogin(this.env.DB, user.id);
      this.ctx.waitUntil(logAudit(this.env.DB, user.email, "auth", "user_login", true, 0));
      const cookie = await createSessionCookie(this.env, user.id, user.sessionVersion);
      return new Response(null, { status: 302, headers: { Location: safeNext, "Set-Cookie": cookie } });
    }

    if (url.pathname === "/logout" && request.method === "POST") {
      return new Response(null, {
        status: 302,
        headers: {
          Location: "/login",
          "Set-Cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`,
        },
      });
    }

    // OAuth 2.1 /authorize (ChatGPT web, Claude web, Claude Desktop, Composio)
    if (url.pathname === "/authorize" && request.method === "GET") {
      let authRequest: AuthRequest;
      try {
        authRequest = await oauth.parseAuthRequest(request);
      } catch (error) {
        if (!(error instanceof AuthorizationError)) throw error;
        if (error.redirectTo) return Response.redirect(error.redirectTo, 302);
        return new Response(error.description, { status: 400 });
      }
      const user = await getSignedInUser(request, this.env);
      if (!user) {
        const nextUrl = encodeURIComponent(url.pathname + url.search);
        return Response.redirect(`${this.env.ISSUER}/login?next=${nextUrl}`, 302);
      }
      const [desc, tx] = await Promise.all([oauth.describeConsent(authRequest), oauth.beginConsent(authRequest)]);
      const redirectHost = (() => {
        try { return new URL(authRequest.redirectUri).host; } catch { return authRequest.redirectUri; }
      })();
      return renderConsentPage({
        brand,
        mcpUrl: this.env.MCP_SERVER_URL,
        user,
        handle: tx.handle,
        clientName: desc.clientName || authRequest.clientId,
        redirectHost,
        requestedScopes: authRequest.scope,
        allScopes: ALL_SCOPES,
        headers: tx.headers,
      });
    }

    if (url.pathname === "/authorize/decision" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return new Response("Unauthorized", { status: 401 });
      const form = await request.formData();
      const handle = String(form.get("handle") || "");
      const decision = String(form.get("decision") || "deny");
      if (decision !== "approve") {
        const denied = await oauth.denyConsent(request, handle);
        return new Response(null, { status: 302, headers: { Location: denied.redirectTo } });
      }
      const accessMode = String(form.get("accessMode") || "custom");
      const selectedScopes = form.getAll("scope").map(String).filter((s) => (ALL_SCOPES as readonly string[]).includes(s));
      let grantedScopes: string[];
      if (accessMode === "full") {
        grantedScopes = [...ALL_SCOPES];
      } else if (accessMode === "readonly") {
        grantedScopes = ["mcp:read", "pumble:read", "monday:read", "wordpress:read", "cms:read", "amare:read", "checkout:read"];
      } else {
        grantedScopes = selectedScopes.length ? selectedScopes : ["mcp:read"];
      }
      const approved = await oauth.approveConsent(request, handle);
      const { redirectTo } = await oauth.completeAuthorization({
        request: approved.request,
        userId: user.id,
        metadata: { approvedAt: new Date().toISOString(), clientId: approved.request.clientId, email: user.email },
        scope: grantedScopes,
        props: { userId: user.id, email: user.email, role: user.role, scopes: grantedScopes, sessionVersion: user.sessionVersion },
      });
      await logAudit(this.env.DB, user.email, "auth", "oauth_consent_approve", true, 0, { clientId: approved.request.clientId, accessMode, scopesCount: grantedScopes.length });
      return new Response(null, { status: 302, headers: { Location: redirectTo } });
    }

    // Admin machine-to-machine workspace credential seed (INGEST_TOKEN)
    if (url.pathname === "/api/vault/put" && request.method === "POST") {
      if (!isIngestAuthorized(request, this.env)) return new Response("Unauthorized", { status: 401 });
      const body = (await request.json()) as {
        userId?: string;
        service: ServiceId;
        kind: string;
        data: unknown;
        meta?: Record<string, unknown>;
        expiresAt?: string | null;
        merge?: boolean;
      };
      const targetUserId = body.userId || WORKSPACE_USER_ID;
      let finalData = body.data;
      let finalMeta = body.meta || {};
      let finalExpires = body.expiresAt ?? null;
      if (body.merge && body.data && typeof body.data === "object") {
        const existing = await getCredential<Record<string, unknown>>(this.env.DB, this.env.VAULT_KEY, body.service, targetUserId);
        if (existing) {
          finalData = { ...existing.data, ...(body.data as Record<string, unknown>) };
          finalMeta = { ...existing.meta, ...finalMeta };
          if (body.expiresAt === undefined) finalExpires = existing.expiresAt;
        }
      }
      await putCredential(this.env.DB, this.env.VAULT_KEY, body.service, body.kind, finalData, finalMeta, finalExpires, targetUserId);
      await logAudit(this.env.DB, "ingest-cli", body.service, "vault_put", true, 0, { kind: body.kind, targetUserId });
      return Response.json({ ok: true, service: body.service, userId: targetUserId });
    }

    // Personal API token mint / revoke
    if (url.pathname === "/tokens/create" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const label = String(form.get("label") || "agent-cli").trim();
      const minted = await mintUserApiToken(this.env.DB, user.id, label);
      await logAudit(this.env.DB, user.email, "auth", "token_create", true, 0, { label, prefix: minted.prefix });
      // Post-Redirect-Get with a 60s 1-time KV reveal nonce so refresh never double-mints a token
      const revealNonce = randomToken(18);
      await this.env.OAUTH_KV.put(
        `reveal:${user.id}:${revealNonce}`,
        JSON.stringify({ kind: "token", label: minted.label, value: minted.token }),
        { expirationTtl: 90 },
      );
      return Response.redirect(`${this.env.ISSUER}/connections?scope=personal&reveal=${revealNonce}`, 302);
    }

    if (url.pathname === "/tokens/revoke" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return new Response("Unauthorized", { status: 401 });
      const form = await request.formData();
      const tokenId = String(form.get("tokenId") || "");
      await revokeUserApiToken(this.env.DB, user.id, tokenId);
      await logAudit(this.env.DB, user.email, "auth", "token_revoke", true, 0, { tokenId });
      return Response.redirect(`${this.env.ISSUER}/connections?flash=${encodeURIComponent("Token revoked")}`, 302);
    }

    // Connections portal
    if ((url.pathname === "/" || url.pathname === "/connections") && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const rawScope = url.searchParams.get("scope") || "personal";
      const reqTab: "personal" | "workspace" | "team" =
        user.role === "admin" && rawScope === "workspace"
          ? "workspace"
          : user.role === "admin" && rawScope === "team"
            ? "team"
            : "personal";
      const reqScope: "personal" | "workspace" = reqTab === "workspace" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const [vault, tokens, syncStates, grantsRes] = await Promise.all([
        reqTab === "team" ? [] : listVaultSummaries(this.env.DB, targetUserId),
        reqTab === "personal" ? listUserApiTokens(this.env.DB, user.id) : [],
        reqTab === "team" ? [] : listAllSyncStates(this.env.DB).catch(() => []),
        reqTab !== "personal" ? null : oauth.listUserGrants(user.id, { limit: 30 }).catch(() => ({ items: [] as Array<{ id: string; clientId: string; scope?: string[]; createdAt?: number; metadata?: Record<string, unknown> }> })),
      ]);
      const connectedApps: ConnectedAppView[] = (grantsRes?.items || []).map((g) => {
        const cid = String(g.clientId || "");
        const lower = cid.toLowerCase();
        const metaName = typeof (g.metadata as { clientName?: unknown } | undefined)?.clientName === "string"
          ? String((g.metadata as { clientName?: string }).clientName)
          : "";
        const name =
          metaName ||
          (lower.includes("openai") || lower.includes("chatgpt")
            ? "ChatGPT"
            : lower.includes("claude") || lower.includes("anthropic")
              ? "Claude"
              : lower.includes("cursor")
                ? "Cursor"
                : cid.replace(/^https?:\/\//, "").slice(0, 40) || "Connected AI app");
        const icon = lower.includes("openai") || lower.includes("chatgpt")
          ? ("chatgpt" as const)
          : lower.includes("claude") || lower.includes("anthropic")
            ? ("claude" as const)
            : ("terminal" as const);
        const sc = Array.isArray(g.scope) ? g.scope : [];
        const accessMode: ConnectedAppView["accessMode"] = sc.includes("mcp:full")
          ? "full"
          : sc.every((s) => s.endsWith(":read"))
            ? "readonly"
            : "custom";
        const createdMs = typeof g.createdAt === "number" ? (g.createdAt < 1e12 ? g.createdAt * 1000 : g.createdAt) : Date.now();
        return {
          grantId: g.id,
          clientId: cid,
          name,
          icon,
          accessMode,
          createdDate: new Date(createdMs).toISOString().slice(0, 10),
        };
      });
      let teamUsers: UserRecord[] | undefined;
      let teamActivityByEmail: Record<string, { lastActiveIso: string | null; weeklyCalls: number }> | undefined;
      let teamMilestonesByUserId: Record<string, { firstConnectionAt: string | null; firstBriefAt: string | null }> | undefined;
      let teamAdoption: TeamAdoptionView | null = null;
      let syncHistoryRows: Array<{ id: number; source: string; trigger_kind: string; actor: string; status: string; fetched_count: number | null; expected_count: number | null; feed_inserted: number; duration_ms: number; error_text: string | null; finished_at: string }> = [];
      let googleHistoryCounts = { gmail: 0, drive: 0 };
      if (reqTab === "personal") {
        const [gRow, dRow] = await Promise.all([
          this.env.DB.prepare("SELECT COUNT(*) as c FROM search_docs WHERE owner_user_id = ?1 AND source = 'gmail' AND deleted = 0").bind(user.id).first<{ c: number }>().catch(() => ({ c: 0 })),
          this.env.DB.prepare("SELECT COUNT(*) as c FROM search_docs WHERE owner_user_id = ?1 AND source = 'drive' AND deleted = 0").bind(user.id).first<{ c: number }>().catch(() => ({ c: 0 })),
        ]);
        googleHistoryCounts = { gmail: Number(gRow?.c || 0), drive: Number(dRow?.c || 0) };
      }
      if (reqTab === "workspace" && user.role === "admin") {
        const hist = await this.env.DB
          .prepare("SELECT id, source, trigger_kind, actor, status, fetched_count, expected_count, feed_inserted, duration_ms, error_text, finished_at FROM sync_run_history WHERE scope_owner_id = '__workspace__' ORDER BY finished_at DESC LIMIT 30")
          .all<{ id: number; source: string; trigger_kind: string; actor: string; status: string; fetched_count: number | null; expected_count: number | null; feed_inserted: number; duration_ms: number; error_text: string | null; finished_at: string }>()
          .catch(() => ({ results: [] as Array<{ id: number; source: string; trigger_kind: string; actor: string; status: string; fetched_count: number | null; expected_count: number | null; feed_inserted: number; duration_ms: number; error_text: string | null; finished_at: string }> }));
        syncHistoryRows = hist.results || [];
      }
      if (reqTab === "team") {
        const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
        const [usersList, auditRows, milestoneRows, credUsersRows] = await Promise.all([
          listAllUsers(this.env.DB),
          this.env.DB
            .prepare("SELECT lower(actor) as email, MAX(ts) as last_ts, COUNT(*) as calls FROM audit_log WHERE ts >= ?1 AND ok = 1 AND actor LIKE '%@%' GROUP BY lower(actor)")
            .bind(weekAgo)
            .all<{ email: string; last_ts: string | null; calls: number }>()
            .catch(() => ({ results: [] as Array<{ email: string; last_ts: string | null; calls: number }> })),
          this.env.DB
            .prepare("SELECT user_id, first_connection_at, first_brief_at FROM user_adoption_milestones")
            .all<{ user_id: string; first_connection_at: string | null; first_brief_at: string | null }>()
            .catch(() => ({ results: [] as Array<{ user_id: string; first_connection_at: string | null; first_brief_at: string | null }> })),
          this.env.DB
            .prepare("SELECT DISTINCT user_id FROM user_credentials WHERE user_id != '__workspace__'")
            .all<{ user_id: string }>()
            .catch(() => ({ results: [] as Array<{ user_id: string }> })),
        ]);
        teamUsers = usersList;
        teamActivityByEmail = {};
        teamMilestonesByUserId = {};
        const credUserSet = new Set((credUsersRows.results || []).map((r) => r.user_id));
        for (const m of milestoneRows.results || []) {
          teamMilestonesByUserId[m.user_id] = { firstConnectionAt: m.first_connection_at, firstBriefAt: m.first_brief_at };
        }
        let weeklyToolCalls = 0;
        let activeThisWeek = 0;
        let connectedMembers = 0;
        let firstBriefMembers = 0;
        for (const r of auditRows.results || []) {
          teamActivityByEmail[r.email] = { lastActiveIso: r.last_ts, weeklyCalls: Number(r.calls || 0) };
        }
        const activeMembers = usersList.filter((u) => u.status === "active");
        for (const u of activeMembers) {
          const em = u.email.toLowerCase();
          const calls = teamActivityByEmail[em]?.weeklyCalls ?? 0;
          weeklyToolCalls += calls;
          const hasAudit = calls > 0;
          const recentLogin = Boolean(u.lastLoginAt && u.lastLoginAt >= weekAgo);
          if (hasAudit || recentLogin) activeThisWeek++;
          const ms = teamMilestonesByUserId[u.id];
          if (ms?.firstConnectionAt || credUserSet.has(u.id)) connectedMembers++;
          if (ms?.firstBriefAt) firstBriefMembers++;
        }
        teamAdoption = {
          activeThisWeek,
          totalActiveMembers: activeMembers.length,
          weeklyToolCalls,
          connectedMembers,
          firstBriefMembers,
        };
      }
      // Mint separate 10-minute 1-time import codes for Pumble and Monday so syncing one does not invalidate the other
      const mintImportCode = async (service: "monday" | "pumble") => {
        if (reqTab === "team") return;
        const code = randomToken(18);
        await this.env.OAUTH_KV.put(
          `session:import:${code}`,
          JSON.stringify({ userId: user.id, email: user.email, scope: reqScope, service }),
          { expirationTtl: 600 },
        );
        return code;
      };
      const [pumbleImportCode, mondayImportCode] = await Promise.all([
        mintImportCode("pumble").catch(() => undefined),
        mintImportCode("monday").catch(() => undefined),
      ]);
      // Consume 1-time reveal payload (new PAT, admin password reset link, or admin team invite link)
      const revealNonce = url.searchParams.get("reveal") || "";
      let revealItem: { kind: "token" | "reset_link" | "invite_link"; label: string; value: string } | undefined;
      if (revealNonce) {
        const rawReveal = await this.env.OAUTH_KV.get(`reveal:${user.id}:${revealNonce}`);
        if (rawReveal) {
          await this.env.OAUTH_KV.delete(`reveal:${user.id}:${revealNonce}`).catch(() => {});
          try { revealItem = JSON.parse(rawReveal) as { kind: "token" | "reset_link" | "invite_link"; label: string; value: string }; } catch {}
        }
      }
      return renderConnectionsPage({
        brand,
        issuer: this.env.ISSUER,
        mcpUrl: this.env.MCP_SERVER_URL,
        wpUrl: this.env.WORDPRESS_BASE_URL || "https://lp.tryzenith.ph",
        cmsUrl: this.env.ZENITH_CMS_URL || "https://promo.tryzenith.ph",
        awUrl: awBase,
        checkoutUrl: this.env.AMARE_CHECKOUT_URL || "https://app.amaregroup.ph",
        pumbleWorkspaceId: this.env.PUMBLE_WORKSPACE_ID || "",
        user,
        activeTab: reqTab,
        editingScope: reqScope,
        vault,
        tokens,
        connectedApps,
        teamUsers,
        teamActivityByEmail,
        teamMilestonesByUserId,
        teamAdoption,
        syncHistory: syncHistoryRows,
        googleHistoryCounts,
        syncStates: visibleSyncStates(syncStates, targetUserId).map((s) =>
          s.status === "complete" && !syncIsCurrent(s) ? { ...s, status: "overdue" } : s,
        ),
        googleOAuthReady: Boolean((this.env.GOOGLE_CLIENT_ID && this.env.GOOGLE_CLIENT_SECRET) || this.env.COMPOSIO_API_KEY),
        pumbleImportCode,
        mondayImportCode,
        smsPending: url.searchParams.get("sms") === "sent",
        revealItem,
        flash: url.searchParams.get("flash") || undefined,
        error: url.searchParams.get("error") || undefined,
      });
    }

    // Disconnect a saved credential from the active vault scope
    if (url.pathname === "/connections/disconnect" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const service = String(form.get("service") || "") as ServiceId;
      if (service) {
        await deleteCredential(this.env.DB, service, targetUserId);
        if (service === "amare_work_web") {
          await deleteCredential(this.env.DB, "amare_work_oauth", targetUserId).catch(() => {});
        }
        if (reqScope === "personal") {
          const mappedSvc = service === "google_workspace" ? "google" : service === "amare_work_web" || service === "amare_work_oauth" ? "amare" : service;
          await revokeIdentityLink(this.env.DB, user.id, mappedSvc);
        }
        await logAudit(this.env.DB, user.email, service, "portal_disconnect_credential", true, 0, { scope: reqScope });
      }
      const label = SERVICE_LABELS[service] || service;
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&flash=${encodeURIComponent(`Disconnected ${label}`)}`, 302);
    }

    // Live 1-click Test Connection per service right from /connections
    if (url.pathname === "/connections/test" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const service = String(form.get("service") || "");
      try {
        let summary = "";
        if (service === "zenith_cms") {
          const cms = new ZenithCmsConnector(this.env.DB, this.env.VAULT_KEY, `${(this.env.ZENITH_CMS_URL || "https://promo.tryzenith.ph").replace(/\/+$/, "")}/_emdash/api/mcp`, this.env.OAUTH_KV, targetUserId, this.env.ISSUER);
          const st = await cms.status();
          if (!st.connected) throw new Error(st.error || "Not connected");
          summary = `Zenith CMS live (${st.totalTools} tools)`;
        } else if (service === "wordpress") {
          const wp = new WordPressConnector(this.env.DB, this.env.VAULT_KEY, this.env.WORDPRESS_BASE_URL || "https://lp.tryzenith.ph", targetUserId, this.env.ISSUER);
          const st = await wp.status();
          if (!st.authVerified) throw new Error("WordPress auth rejected");
          summary = `WordPress live as ${(st.user as { name?: string } | null)?.name || "authenticated user"}`;
        } else if (service === "amare_work_web") {
          const aw = new AmareWorkConnector(this.env.DB, this.env.VAULT_KEY, awBase, this.env.OAUTH_KV, targetUserId, this.env.ISSUER);
          const st = await aw.status(true);
          if (!st.webAlive && !st.nativeTools) throw new Error("Sign in to Amare Work again.");
          summary = st.webAlive ? "Amare Work is connected." : "Amare Work tools are connected. Use SMS sign-in to sync messages.";
        } else if (service === "monday") {
          if (reqScope === "personal") {
            const personalCred = await getCredential<{ apiToken?: string; cookieHeader?: string; baseUrl?: string }>(
              this.env.DB,
              this.env.VAULT_KEY,
              "monday",
              user.id,
              { allowWorkspaceFallback: false },
            );
            const check = await verifyAndLinkPersonalMonday(this.env.DB, {
              userId: user.id,
              expectedEmail: user.email,
              baseUrl: this.env.MONDAY_BASE_URL || "https://tryzenith.monday.com",
              cred: personalCred?.data || null,
            });
            if (!check.ok) throw new Error(check.error || "Monday session rejected");
            summary = `Monday live as ${check.name || check.email} (verified ID linked)`;
          } else {
            const mon = new MondayConnector(this.env.DB, this.env.VAULT_KEY, this.env.MONDAY_BASE_URL || "https://tryzenith.monday.com", this.env.BROWSER, targetUserId, this.env.ISSUER);
            const r = await mon.graphql("query { me { id name } }");
            const me = (r.data as { data?: { me?: { name?: string } } } | null)?.data?.me;
            if (!me?.name) throw new Error("Monday session rejected");
            summary = `Monday live as ${me.name}`;
          }
        } else if (service === "pumble") {
          if (reqScope === "personal") {
            const personalCred = await getCredential<{ workspaceId?: string; authToken?: string; cookieHeader?: string }>(
              this.env.DB,
              this.env.VAULT_KEY,
              "pumble",
              user.id,
              { allowWorkspaceFallback: false },
            );
            const check = await verifyAndLinkPersonalPumble(this.env.DB, {
              userId: user.id,
              expectedEmail: user.email,
              cred: personalCred?.data || null,
            });
            if (!check.ok) throw new Error(check.error || "Pumble session rejected");
            summary = `Pumble live as ${check.name || check.email} (verified ID linked)`;
          } else {
            const pum = new PumbleConnector(this.env.DB, this.env.VAULT_KEY, "https://api-ga.pumble.com", this.env.BROWSER, targetUserId, this.env.ISSUER);
            const st = await pum.status();
            if (!st.credentialConnected) throw new Error("No Pumble session saved");
            const cred = await getCredential<{ workspaceId?: string }>(this.env.DB, this.env.VAULT_KEY, "pumble", targetUserId, { allowWorkspaceFallback: true });
            if (!cred?.data.workspaceId) throw new Error("Missing workspaceId");
            const u = await pum.apiRequest(`/workspaces/${cred.data.workspaceId}/workspaceUsers`);
            const count = Array.isArray(u.data) ? u.data.length : 0;
            summary = `Pumble live (${count} workspace members reachable)`;
          }
        } else if (service === "klaviyo_amare") {
          const kl = new KlaviyoConnector(this.env.DB, this.env.VAULT_KEY, targetUserId, false, this.env.ISSUER);
          const lists = await kl.listLists();
          summary = `Klaviyo live (${lists.count} lists)`;
        } else if (service === "google_workspace") {
          const gd = new GoogleDirectConnector(this.env.DB, this.env.VAULT_KEY, this.env.GOOGLE_CLIENT_ID, this.env.GOOGLE_CLIENT_SECRET, targetUserId, this.env.ISSUER, this.env.COMPOSIO_API_KEY);
          const prof = await gd.getProfile();
          summary = `Google Workspace live as ${prof.emailAddress}`;
        } else if (service === "checkout") {
          const chk = new CheckoutConnector(this.env.DB, this.env.VAULT_KEY, this.env.BROWSER, this.env.AMARE_CHECKOUT_URL || "https://app.amaregroup.ph", "zenith", targetUserId, this.env.ISSUER);
          const st = await chk.status();
          if (!st.configured) throw new Error("No Checkout Admin credentials saved");
          summary = "Amare Checkout has a saved login. This check only reads saved settings.";
        } else if (service === "github_amare") {
          const gh = new GitHubAmareConnector(this.env.DB, this.env.VAULT_KEY, targetUserId);
          const st = await gh.status();
          if (!st.ok) throw new Error("GitHub PAT rejected");
          summary = `GitHub live as ${st.login || "authenticated"}`;
        } else {
          throw new Error(`No live probe for ${service}`);
        }
        await logAudit(this.env.DB, user.email, service, "portal_test_connection", true, 0, { scope: reqScope, summary });
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&flash=${encodeURIComponent(summary)}`, 302);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await logAudit(this.env.DB, user.email, service, "portal_test_connection", false, 0, { scope: reqScope, error: msg });
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent(`Test failed (${SERVICE_LABELS[service] || service}): ${msg}`)}`, 302);
      }
    }

    // Admin 1-time invite link generator (7-day TTL, proves teammate email ownership without an SMTP server)
    if (url.pathname === "/admin/users/invite-link" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user || user.role !== "admin") return new Response("Forbidden", { status: 403 });
      const form = await request.formData();
      const email = normalizeEmail(String(form.get("email") || ""));
      const role = String(form.get("role") || "member") === "admin" ? "admin" : "member";
      if (!isAllowedEmail(email, allowedDomains)) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=team&error=${encodeURIComponent(`Invite email must belong to ${allowedDomains}`)}`, 302);
      }
      const existing = await getUserByEmail(this.env.DB, email);
      if (existing) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=team&error=${encodeURIComponent(`${email} already has an account`)}`, 302);
      }
      const invToken = randomToken(24);
      await this.env.OAUTH_KV.put(
        `invite:${invToken}`,
        JSON.stringify({ email, role, invitedBy: user.email }),
        { expirationTtl: 7 * 86400 },
      );
      const link = `${this.env.ISSUER}/signup?invite=${invToken}`;
      const revealNonce = randomToken(18);
      await this.env.OAUTH_KV.put(
        `reveal:${user.id}:${revealNonce}`,
        JSON.stringify({ kind: "invite_link", label: `7-day invite link for ${email}`, value: link }),
        { expirationTtl: 120 },
      );
      await logAudit(this.env.DB, user.email, "auth", "admin_mint_invite_link", true, 0, { email, role });
      return Response.redirect(`${this.env.ISSUER}/connections?scope=team&reveal=${revealNonce}`, 302);
    }

    // Admin 1-time password reset link generator (30-min TTL, delivered via 1-time KV reveal box instead of URL query string)
    if (url.pathname === "/admin/users/reset-link" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user || user.role !== "admin") return new Response("Forbidden", { status: 403 });
      const form = await request.formData();
      const targetUserId = String(form.get("targetUserId") || "").trim();
      const target = targetUserId ? await getUserById(this.env.DB, targetUserId) : null;
      if (!target) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=team&error=${encodeURIComponent("User not found")}`, 302);
      }
      const resetToken = randomToken(24);
      const expiresAt = new Date(Date.now() + 1800_000).toISOString();
      await this.env.OAUTH_KV.put(
        `pwreset:${resetToken}`,
        JSON.stringify({ userId: target.id, email: target.email, expiresAt }),
        { expirationTtl: 1800 },
      );
      const link = `${this.env.ISSUER}/reset-password?token=${resetToken}`;
      const revealNonce = randomToken(18);
      await this.env.OAUTH_KV.put(
        `reveal:${user.id}:${revealNonce}`,
        JSON.stringify({ kind: "reset_link", label: `30-min reset link for ${target.email}`, value: link }),
        { expirationTtl: 120 },
      );
      await logAudit(this.env.DB, user.email, "auth", "admin_mint_reset_link", true, 0, { targetEmail: target.email });
      return Response.redirect(`${this.env.ISSUER}/connections?scope=team&reveal=${revealNonce}`, 302);
    }

    // Hosted Monday direct browser login (email + password -> Cloudflare Browser Run captures + verifies session cookie; zero owner API perms needed)
    if (url.pathname === "/connect/monday/login" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const email = String(form.get("email") || user.email).trim();
      const password = String(form.get("password") || "");
      if (!email || !password) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent("Enter your Monday email and password")}`, 302);
      }
      const monday = new MondayConnector(
        this.env.DB,
        this.env.VAULT_KEY,
        this.env.MONDAY_BASE_URL || "https://tryzenith.monday.com",
        this.env.BROWSER,
        targetUserId,
        this.env.ISSUER,
      );
      const loginRes = await monday.loginWithCredentials(email, password, reqScope === "personal" ? user.email : undefined).catch((e) => ({ ok: false, error: String(e), userName: undefined }));
      await logAudit(this.env.DB, user.email, "monday", "hosted_browser_login", loginRes.ok, 0, { scope: reqScope, error: loginRes.error });
      if (!loginRes.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent(loginRes.error || "Monday login failed")}`, 302);
      }
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&flash=${encodeURIComponent(`Connected Monday as ${loginRes.userName || email}`)}`, 302);
    }

    // Hosted Zenith Studio login (signs in at zenith.zeian.cc/admin-login and mints a personal token automatically)
    if (url.pathname === "/connect/zenith-cms/login" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const email = String(form.get("email") || user.email).trim();
      const password = String(form.get("password") || "");
      if (!email || !password) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent("Enter your Zenith Studio email and password.")}`, 302);
      }
      const cmsOrigin = (this.env.ZENITH_CMS_URL || "https://promo.tryzenith.ph").replace(/\/+$/, "");
      const adminOrigin = (this.env.ZENITH_CMS_ADMIN_URL || "https://zenith.zeian.cc").replace(/\/+$/, "");
      const cms = new ZenithCmsConnector(this.env.DB, this.env.VAULT_KEY, `${cmsOrigin}/_emdash/api/mcp`, this.env.OAUTH_KV, targetUserId, this.env.ISSUER);
      const loginRes = await cms.loginAndMintToken({
        adminOrigin,
        mcpUrl: `${cmsOrigin}/_emdash/api/mcp`,
        email,
        password,
        tokenLabel: `Zenith Cloud MCP (${user.email})`,
      });
      await logAudit(this.env.DB, user.email, "zenith_cms", "hosted_studio_login", loginRes.ok, 0, { scope: reqScope, error: loginRes.error });
      if (!loginRes.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent(loginRes.error || "Zenith Studio sign-in failed.")}`, 302);
      }
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&flash=${encodeURIComponent(`Connected Zenith CMS as ${loginRes.email || email}`)}`, 302);
    }

    // 1-click WordPress Application Authorization (built-in WordPress approve flow, zero manual password copying)
    if (url.pathname === "/connect/wordpress/start" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connect/wordpress/start`, 302);
      const reqScope = url.searchParams.get("scope") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const wpOrigin = (this.env.WORDPRESS_BASE_URL || "https://lp.tryzenith.ph").replace(/\/+$/, "");
      const state = randomToken(24);
      await this.env.OAUTH_KV.put(
        `oauth:wp:${state}`,
        JSON.stringify({ userId: user.id, email: user.email, scope: reqScope }),
        { expirationTtl: 900 },
      );
      const authUrl = new URL(`${wpOrigin}/wp-admin/authorize-application.php`);
      authUrl.searchParams.set("app_name", `${brand} Cloud MCP (${user.email})`);
      authUrl.searchParams.set("app_id", "8c6d2f74-3a9d-4c8d-b21e-5a84d6c4e120");
      authUrl.searchParams.set("success_url", `${this.env.ISSUER}/connect/wordpress/callback?state=${encodeURIComponent(state)}`);
      authUrl.searchParams.set("reject_url", `${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent("WordPress approval was canceled.")}`);
      return Response.redirect(authUrl.toString(), 302);
    }

    if (url.pathname === "/connect/wordpress/callback" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const state = url.searchParams.get("state") || "";
      const wpUser = (url.searchParams.get("user_login") || "").trim();
      const wpPass = (url.searchParams.get("password") || "").trim();
      const savedRaw = state ? await this.env.OAUTH_KV.get(`oauth:wp:${state}`) : null;
      if (!savedRaw || !wpUser || !wpPass) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("WordPress approval expired or did not return credentials. Try approving again.")}`, 302);
      }
      await this.env.OAUTH_KV.delete(`oauth:wp:${state}`).catch(() => {});
      const saved = JSON.parse(savedRaw) as { userId: string; email: string; scope: "personal" | "workspace" };
      if (saved.userId !== user.id) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("WordPress approval session did not match the signed-in user.")}`, 302);
      }
      const targetUserId = saved.scope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const wpOrigin = (this.env.WORDPRESS_BASE_URL || "https://lp.tryzenith.ph").replace(/\/+$/, "");
      const verifyRes = await fetch(`${wpOrigin}/wp-json/wp/v2/users/me`, {
        headers: { Authorization: "Basic " + btoa(`${wpUser}:${wpPass}`), Accept: "application/json" },
        signal: AbortSignal.timeout(15_000),
      }).catch(() => null);
      if (!verifyRes || !verifyRes.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${saved.scope}&error=${encodeURIComponent("WordPress returned credentials that failed verification. Try approving again.")}`, 302);
      }
      await putCredential(
        this.env.DB,
        this.env.VAULT_KEY,
        "wordpress",
        "basic_auth",
        { baseUrl: wpOrigin, username: wpUser, password: wpPass },
        { username: wpUser, connectedVia: "wp_authorize_app" },
        null,
        targetUserId,
      );
      await logAudit(this.env.DB, user.email, "wordpress", "wp_authorize_connect", true, 0, { scope: saved.scope, wpUser });
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${saved.scope}&flash=${encodeURIComponent(`Connected WordPress as ${wpUser}`)}`, 302);
    }

    // Legacy OAuth redirect route (promo.tryzenith.ph blocks /_emdash/api/oauth/*; route cleanly to the hosted login card)
    if (url.pathname === "/connect/zenith-cms/start" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const reqScope = url.searchParams.get("scope") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}#svc-zenith_cms`, 302);
    }

    if (url.pathname === "/connect/zenith-cms/callback" && request.method === "GET") {
      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      const savedRaw = state ? await this.env.OAUTH_KV.get(`upstream:cms:${state}`) : null;
      if (!code || !savedRaw) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Zenith CMS OAuth expired. Try connecting again.")}`, 302);
      }
      await this.env.OAUTH_KV.delete(`upstream:cms:${state}`).catch(() => {});
      const saved = JSON.parse(savedRaw) as { verifier: string; clientId: string; userId: string; email: string; scope: "personal" | "workspace" };
      const targetUserId = saved.scope === "workspace" ? WORKSPACE_USER_ID : saved.userId;
      const cmsOrigin = (this.env.ZENITH_CMS_URL || "https://promo.tryzenith.ph").replace(/\/+$/, "");
      const res = await fetch(`${cmsOrigin}/_emdash/api/oauth/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: `${this.env.ISSUER}/connect/zenith-cms/callback`,
          client_id: saved.clientId,
          code_verifier: saved.verifier,
        }).toString(),
      });
      if (!res.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${saved.scope}&error=${encodeURIComponent(`Zenith CMS token exchange failed (${res.status})`)}`, 302);
      }
      const tok = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
      const expMs = Date.now() + (tok.expires_in ?? 3600) * 1000;
      await putCredential(
        this.env.DB,
        this.env.VAULT_KEY,
        "zenith_cms",
        "oauth",
        {
          mcpUrl: `${cmsOrigin}/_emdash/api/mcp`,
          tokenType: "oauth",
          accessToken: tok.access_token,
          refreshToken: tok.refresh_token,
          expiresAtMs: expMs,
          clientId: saved.clientId,
        },
        { clientId: saved.clientId, connectedVia: "oauth2" },
        new Date(expMs).toISOString(),
        targetUserId,
      );
      await logAudit(this.env.DB, saved.email, "zenith_cms", "oauth_connect", true, 0, { scope: saved.scope });
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${saved.scope}&flash=${encodeURIComponent("Zenith CMS connected via OAuth")}`, 302);
    }

    // Hosted 1-click Amare Work OAuth (official OAuth 2.1 link alongside 1-click SMS)
    if (url.pathname === "/connect/amare-work/start" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connect/amare-work/start`, 302);
      const reqScope = url.searchParams.get("scope") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const state = randomToken(24);
      const verifier = randomToken(48);
      const challenge = await pkceChallenge(verifier);
      const clientId = `${this.env.ISSUER}/oauth/client-metadata.json`;
      await this.env.OAUTH_KV.put(
        `upstream:amare:${state}`,
        JSON.stringify({ verifier, clientId, userId: user.id, email: user.email, scope: reqScope }),
        { expirationTtl: 600 },
      );
      const authUrl = new URL(`${awBase}/api/auth/oauth2/authorize`);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", `${this.env.ISSUER}/connect/amare-work/callback`);
      authUrl.searchParams.set("scope", "reports:read offline_access");
      authUrl.searchParams.set("resource", `${awBase}/mcp`);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      return Response.redirect(authUrl.toString(), 302);
    }

    if (url.pathname === "/connect/amare-work/callback" && request.method === "GET") {
      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      const savedRaw = state ? await this.env.OAUTH_KV.get(`upstream:amare:${state}`) : null;
      if (!code || !savedRaw) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Amare Work OAuth expired. Try connecting again.")}`, 302);
      }
      await this.env.OAUTH_KV.delete(`upstream:amare:${state}`).catch(() => {});
      const saved = JSON.parse(savedRaw) as { verifier: string; clientId: string; userId: string; email: string; scope: "personal" | "workspace" };
      const targetUserId = saved.scope === "workspace" ? WORKSPACE_USER_ID : saved.userId;
      const res = await fetch(`${awBase}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: `${this.env.ISSUER}/connect/amare-work/callback`,
          client_id: saved.clientId,
          code_verifier: saved.verifier,
          resource: `${awBase}/mcp`,
        }).toString(),
      });
      if (!res.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${saved.scope}&error=${encodeURIComponent(`Amare Work token exchange failed (${res.status})`)}`, 302);
      }
      const tok = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
      const expMs = Date.now() + (tok.expires_in ?? 3600) * 1000;
      const connExp = new Date(Date.now() + 30 * 86400_000).toISOString();
      await putCredential(
        this.env.DB,
        this.env.VAULT_KEY,
        "amare_work_oauth",
        "oauth2",
        {
          access_token: tok.access_token,
          refresh_token: tok.refresh_token,
          expires_at_ms: expMs,
          client_id: saved.clientId,
          scope: tok.scope,
          connection_expires_at: connExp,
        },
        { scope: tok.scope, connectedVia: "oauth2" },
        new Date(expMs).toISOString(),
        targetUserId,
      );
      await logAudit(this.env.DB, saved.email, "amare_work_oauth", "oauth_connect", true, 0, { scope: saved.scope });
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${saved.scope}&flash=${encodeURIComponent("Amare Work OAuth connected")}`, 302);
    }

    // Admin user role / disable management
    if (url.pathname === "/admin/users/update" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user || user.role !== "admin") return new Response("Forbidden", { status: 403 });
      const form = await request.formData();
      const targetUserId = String(form.get("targetUserId") || "").trim();
      const roleRaw = String(form.get("role") || "").trim();
      const statusRaw = String(form.get("status") || "").trim();
      if (targetUserId && targetUserId !== user.id) {
        await updateUserAccess(this.env.DB, targetUserId, {
          ...(roleRaw === "admin" || roleRaw === "member" ? { role: roleRaw } : {}),
          ...(statusRaw === "active" || statusRaw === "disabled" ? { status: statusRaw } : {}),
        });
        await logAudit(this.env.DB, user.email, "auth", "admin_update_user", true, 0, { targetUserId, role: roleRaw || undefined, status: statusRaw || undefined });
      }
      return Response.redirect(`${this.env.ISSUER}/connections?scope=team&flash=${encodeURIComponent("Updated team member access")}`, 302);
    }

    // 1-click Google Workspace sign-in (uses direct Google OAuth when configured, or hosted managed OAuth fallback seamlessly)
    if (url.pathname === "/connect/google/start" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      if (!this.env.GOOGLE_CLIENT_ID || !this.env.GOOGLE_CLIENT_SECRET) {
        if (this.env.COMPOSIO_API_KEY) {
          try {
            const composio = new ComposioConnector(this.env.COMPOSIO_API_KEY, this.env.OAUTH_KV);
            const gmailConfigId = await composio.findManagedAuthConfigId("gmail");
            if (!gmailConfigId) {
              return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Google sign-in is temporarily unavailable. Ask your admin to check the Google auth config.")}`, 302);
            }
            const state = randomToken(24);
            const callbackUrl = `${this.env.ISSUER}/connect/google/managed-callback?state=${encodeURIComponent(state)}&step=gmail`;
            const link = await composio.createConnectLink({
              authConfigId: gmailConfigId,
              userId: user.email,
              callbackUrl,
            });
            await this.env.OAUTH_KV.put(
              `oauth:google_managed:${state}`,
              JSON.stringify({ userId: user.id, email: user.email, step: "gmail", gmailAccountId: link.connectedAccountId }),
              { expirationTtl: 900 },
            );
            return Response.redirect(link.redirectUrl, 302);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent(`Google sign-in failed to start: ${msg}`)}`, 302);
          }
        }
        return Response.redirect(
          `${this.env.ISSUER}/connections?error=${encodeURIComponent("Google sign-in is not enabled yet. Ask your team admin.")}`,
          302,
        );
      }
      const state = randomToken(24);
      const verifier = randomToken(48);
      const challenge = await pkceChallenge(verifier);
      await this.env.OAUTH_KV.put(
        `oauth:google:${state}`,
        JSON.stringify({ userId: user.id, email: user.email, verifier }),
        { expirationTtl: 600 },
      );
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", this.env.GOOGLE_CLIENT_ID);
      authUrl.searchParams.set("redirect_uri", `${this.env.ISSUER}/connect/google/callback`);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set(
        "scope",
        "openid email profile https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/spreadsheets.readonly",
      );
      authUrl.searchParams.set("access_type", "offline");
      authUrl.searchParams.set("prompt", "consent");
      authUrl.searchParams.set("login_hint", user.email);
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("code_challenge", challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");
      return Response.redirect(authUrl.toString(), 302);
    }

    if (url.pathname === "/connect/google/callback" && request.method === "GET") {
      const code = url.searchParams.get("code") || "";
      const state = url.searchParams.get("state") || "";
      const err = url.searchParams.get("error");
      if (err) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent(`Google sign-in canceled: ${err}`)}`, 302);
      }
      const pendingRaw = state ? await this.env.OAUTH_KV.get(`oauth:google:${state}`) : null;
      if (!pendingRaw || !code || !this.env.GOOGLE_CLIENT_ID || !this.env.GOOGLE_CLIENT_SECRET) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Google OAuth session expired. Try connecting again.")}`, 302);
      }
      await this.env.OAUTH_KV.delete(`oauth:google:${state}`);
      const pending = JSON.parse(pendingRaw) as { userId: string; email: string; verifier: string };
      const tokRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: this.env.GOOGLE_CLIENT_ID,
          client_secret: this.env.GOOGLE_CLIENT_SECRET,
          redirect_uri: `${this.env.ISSUER}/connect/google/callback`,
          grant_type: "authorization_code",
          code_verifier: pending.verifier,
        }).toString(),
      });
      if (!tokRes.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent(`Google token exchange failed (${tokRes.status})`)}`, 302);
      }
      const tok = (await tokRes.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
      const expMs = Date.now() + (tok.expires_in ?? 3600) * 1000;
      // Verify actual Google account email from Gmail profile before saving
      let verifiedEmail = pending.email;
      let providerVerified = false;
      try {
        const profRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
          headers: { Authorization: `Bearer ${tok.access_token}`, Accept: "application/json" },
        });
        if (profRes.ok) {
          const prof = (await profRes.json()) as { emailAddress?: string };
          if (prof.emailAddress) {
            verifiedEmail = prof.emailAddress;
            providerVerified = true;
          }
        }
      } catch {}
      await putCredential(
        this.env.DB,
        this.env.VAULT_KEY,
        "google_workspace",
        "oauth2",
        {
          access_token: tok.access_token,
          refresh_token: tok.refresh_token,
          expires_at_ms: expMs,
          email: verifiedEmail,
          scope: tok.scope,
        },
        { email: verifiedEmail, connectedAt: new Date().toISOString() },
        new Date(expMs).toISOString(),
        pending.userId,
      );
      await logAudit(this.env.DB, pending.email, "google_workspace", "google_oauth_connect", true, 0, { verifiedEmail, providerVerified });
      await recordAdoptionMilestone(this.env.DB, pending.userId, { kind: "connection", service: "google_workspace" });
      if (providerVerified) {
        await upsertVerifiedIdentityLink(this.env.DB, {
          userId: pending.userId,
          service: "google",
          externalId: verifiedEmail,
          externalEmail: verifiedEmail,
          verifiedBy: "provider_api",
        });
      }
      return Response.redirect(`${this.env.ISSUER}/connections?scope=personal&flash=${encodeURIComponent(`Connected Google Workspace as ${verifiedEmail}`)}`, 302);
    }

    // Managed Google OAuth callback (chains Gmail -> Drive cleanly in 2 quick Google clicks, zero admin client setup)
    if (url.pathname === "/connect/google/managed-callback" && request.method === "GET") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const state = url.searchParams.get("state") || "";
      const step = url.searchParams.get("step") || "gmail";
      const pendingRaw = state ? await this.env.OAUTH_KV.get(`oauth:google_managed:${state}`) : null;
      if (!pendingRaw || !this.env.COMPOSIO_API_KEY) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Google sign-in session expired. Try connecting again.")}`, 302);
      }
      const pending = JSON.parse(pendingRaw) as {
        userId: string;
        email: string;
        step: "gmail" | "drive";
        gmailAccountId?: string;
        driveAccountId?: string;
      };
      if (pending.userId !== user.id) {
        return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Google sign-in did not match the signed-in user.")}`, 302);
      }
      const composio = new ComposioConnector(this.env.COMPOSIO_API_KEY, this.env.OAUTH_KV);
      if (step === "gmail" && pending.gmailAccountId) {
        const gmailAcct = await composio.getConnectedAccount(pending.gmailAccountId).catch(() => null);
        if (!gmailAcct || gmailAcct.status !== "ACTIVE") {
          await this.env.OAUTH_KV.delete(`oauth:google_managed:${state}`).catch(() => {});
          return Response.redirect(`${this.env.ISSUER}/connections?error=${encodeURIComponent("Google sign-in was not completed. Try again.")}`, 302);
        }
        let verifiedEmail = user.email;
        const tok = gmailAcct.state?.val?.access_token;
        if (tok) {
          try {
            const profRes = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/profile", {
              headers: { Authorization: `Bearer ${tok}`, Accept: "application/json" },
            });
            if (profRes.ok) {
              const prof = (await profRes.json()) as { emailAddress?: string };
              if (prof.emailAddress) verifiedEmail = prof.emailAddress;
            }
          } catch {}
        }
        // Save Gmail immediately so user already has a working connection even if they skip Drive
        await putCredential(
          this.env.DB,
          this.env.VAULT_KEY,
          "google_workspace",
          "oauth2",
          {
            provider: "managed",
            email: verifiedEmail,
            gmailAccountId: pending.gmailAccountId,
            composioUserId: user.email,
          },
          { email: verifiedEmail, connectedVia: "google_oauth", services: ["gmail"] },
          null,
          user.id,
        );
        // Chain Google Drive authorization right after Gmail
        const driveConfigId = await composio.findManagedAuthConfigId("googledrive").catch(() => null);
        if (driveConfigId) {
          const nextState = randomToken(24);
          const callbackUrl = `${this.env.ISSUER}/connect/google/managed-callback?state=${encodeURIComponent(nextState)}&step=drive`;
          const driveLink = await composio.createConnectLink({
            authConfigId: driveConfigId,
            userId: user.email,
            callbackUrl,
          }).catch(() => null);
          if (driveLink) {
            await this.env.OAUTH_KV.delete(`oauth:google_managed:${state}`).catch(() => {});
            await this.env.OAUTH_KV.put(
              `oauth:google_managed:${nextState}`,
              JSON.stringify({ userId: user.id, email: verifiedEmail, step: "drive", gmailAccountId: pending.gmailAccountId, driveAccountId: driveLink.connectedAccountId }),
              { expirationTtl: 900 },
            );
            return Response.redirect(driveLink.redirectUrl, 302);
          }
        }
        await this.env.OAUTH_KV.delete(`oauth:google_managed:${state}`).catch(() => {});
        await logAudit(this.env.DB, user.email, "google_workspace", "google_managed_connect", true, 0, { verifiedEmail, services: ["gmail"] });
        return Response.redirect(`${this.env.ISSUER}/connections?scope=personal&flash=${encodeURIComponent(`Connected Google Workspace (Gmail) as ${verifiedEmail}`)}`, 302);
      }

      // Step 2: Drive completed
      await this.env.OAUTH_KV.delete(`oauth:google_managed:${state}`).catch(() => {});
      const driveAcct = pending.driveAccountId ? await composio.getConnectedAccount(pending.driveAccountId).catch(() => null) : null;
      const driveActive = driveAcct?.status === "ACTIVE";
      await putCredential(
        this.env.DB,
        this.env.VAULT_KEY,
        "google_workspace",
        "oauth2",
        {
          provider: "managed",
          email: pending.email,
          gmailAccountId: pending.gmailAccountId,
          ...(driveActive && pending.driveAccountId ? { driveAccountId: pending.driveAccountId } : {}),
          composioUserId: user.email,
        },
        { email: pending.email, connectedVia: "google_oauth", services: driveActive ? ["gmail", "drive"] : ["gmail"] },
        null,
        user.id,
      );
      await logAudit(this.env.DB, user.email, "google_workspace", "google_managed_connect", true, 0, { verifiedEmail: pending.email, driveActive });
      return Response.redirect(
        `${this.env.ISSUER}/connections?scope=personal&flash=${encodeURIComponent(`Connected Google Workspace (${driveActive ? "Gmail + Drive" : "Gmail"}) as ${pending.email}`)}`,
        302,
      );
    }

    if (url.pathname === "/connections/save" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const service = String(form.get("service") || "") as ServiceId;

      if (service === "wordpress") {
        await putCredential(this.env.DB, this.env.VAULT_KEY, "wordpress", "basic_auth", {
          username: String(form.get("username") || "").trim(),
          password: String(form.get("password") || "").trim(),
        }, { username: String(form.get("username") || "").trim() }, null, targetUserId);
      } else if (service === "zenith_cms") {
        await putCredential(this.env.DB, this.env.VAULT_KEY, "zenith_cms", "pat", {
          tokenType: "pat",
          accessToken: String(form.get("accessToken") || "").trim(),
        }, {}, null, targetUserId);
      } else if (service === "checkout") {
        await putCredential(this.env.DB, this.env.VAULT_KEY, "checkout", "password", {
          email: String(form.get("email") || "").trim(),
          password: String(form.get("password") || ""),
        }, { email: String(form.get("email") || "").trim() }, null, targetUserId);
      } else if (service === "monday") {
        const apiToken = String(form.get("apiToken") || "").trim();
        const cookieHeader = String(form.get("cookieHeader") || "").trim();
        if (apiToken) {
          await putCredential(this.env.DB, this.env.VAULT_KEY, "monday", "api_token", { apiToken }, { mode: "api_v2" }, null, targetUserId);
        } else if (cookieHeader) {
          await putCredential(this.env.DB, this.env.VAULT_KEY, "monday", "session_cookie", { cookieHeader }, { mode: "cookie" }, null, targetUserId);
        }
      } else if (service === "pumble") {
        const apiKey = String(form.get("apiKey") || "").trim();
        const authToken = String(form.get("authToken") || "").trim();
        await putCredential(this.env.DB, this.env.VAULT_KEY, "pumble", apiKey ? "api_key" : "direct_token", {
          workspaceId: String(form.get("workspaceId") || "").trim(),
          ...(apiKey ? { apiKey } : {}),
          ...(authToken ? { authToken } : {}),
          selfUserId: String(form.get("selfUserId") || "").trim() || undefined,
        }, { workspaceId: String(form.get("workspaceId") || "").trim() }, null, targetUserId);
      } else if (service === "klaviyo_amare") {
        await putCredential(this.env.DB, this.env.VAULT_KEY, "klaviyo_amare", "api_key", {
          apiKey: String(form.get("apiKey") || "").trim(),
          revision: "2024-10-15",
        }, {}, null, targetUserId);
      } else if (service === "github_amare") {
        const username = String(form.get("username") || "").trim();
        await putCredential(this.env.DB, this.env.VAULT_KEY, "github_amare", "pat", {
          token: String(form.get("token") || "").trim(),
          username,
        }, { username }, null, targetUserId);
      }
      await logAudit(this.env.DB, user.email, service, "portal_save_credential", true, 0, { scope: reqScope });
      if (reqScope === "personal") await recordAdoptionMilestone(this.env.DB, user.id, { kind: "connection", service });
      const friendly = SERVICE_LABELS[service] || service;
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&flash=${encodeURIComponent(`Saved ${friendly}`)}`, 302);
    }

    // Per-user Amare Work 1-click SMS login + headless OAuth renewal
    if (url.pathname === "/connect/amare-work/sms-start" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const stored = await getCredential<AmareWorkWebCreds>(this.env.DB, this.env.VAULT_KEY, "amare_work_web", targetUserId);
      const email = String(form.get("email") || stored?.data.userEmail || user.email).trim();
      const password = String(form.get("password") || stored?.data.password || "").trim();
      if (!password) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent("Enter your Amare Work password first")}`, 302);
      }
      const r1 = await fetch(`${awBase}/api/auth/sign-in/email`, {
        method: "POST",
        headers: humanHeaders(awBase, { "Content-Type": "application/json" }),
        body: JSON.stringify({ email, password }),
      });
      const m1 = mergeSetCookies("", extractSetCookies(r1.headers));
      if (!r1.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent(`Amare Work sign-in failed (${r1.status})`)}`, 302);
      }
      const r2 = await fetch(`${awBase}/api/auth/two-factor/send-otp`, {
        method: "POST",
        headers: humanHeaders(awBase, { Cookie: m1.header, "Content-Type": "application/json" }),
        body: "{}",
      });
      const m2 = mergeSetCookies(m1.header, extractSetCookies(r2.headers));
      if (!r2.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent(`SMS send failed (${r2.status})`)}`, 302);
      }
      const encPending = await encryptJson(this.env.VAULT_KEY, { cookieHeader: m2.header, email, password, targetUserId });
      await this.env.OAUTH_KV.put(
        `pending:aw:sms:${targetUserId}`,
        JSON.stringify(encPending),
        { expirationTtl: 600 },
      );
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&sms=sent&flash=${encodeURIComponent("SMS code sent. Enter the 6-digit code below.")}`, 302);
    }

    if (url.pathname === "/connect/amare-work/sms-verify" && request.method === "POST") {
      const user = await getSignedInUser(request, this.env);
      if (!user) return Response.redirect(`${this.env.ISSUER}/login?next=/connections`, 302);
      const form = await request.formData();
      const reqScope = String(form.get("vaultScope") || "personal") === "workspace" && user.role === "admin" ? "workspace" : "personal";
      const targetUserId = reqScope === "workspace" ? WORKSPACE_USER_ID : user.id;
      const pendingRaw = await this.env.OAUTH_KV.get(`pending:aw:sms:${targetUserId}`);
      if (!pendingRaw) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent("SMS session expired. Click Send SMS Code again.")}`, 302);
      }
      const encObj = JSON.parse(pendingRaw) as { ciphertext?: string; iv?: string; cookieHeader?: string; email?: string; password?: string };
      const pending = encObj.ciphertext && encObj.iv
        ? await decryptJson<{ cookieHeader: string; email: string; password: string }>(this.env.VAULT_KEY, encObj.ciphertext, encObj.iv)
        : (encObj as { cookieHeader: string; email: string; password: string });
      const code = String(form.get("code") || "").replace(/\D/g, "").slice(0, 6);
      const r3 = await fetch(`${awBase}/api/auth/two-factor/verify-otp`, {
        method: "POST",
        headers: humanHeaders(awBase, { Cookie: pending.cookieHeader, "Content-Type": "application/json" }),
        body: JSON.stringify({ code }),
      });
      const merged = mergeSetCookies(pending.cookieHeader, extractSetCookies(r3.headers));
      if (!r3.ok) {
        return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&error=${encodeURIComponent(`SMS code rejected (${r3.status})`)}`, 302);
      }
      await this.env.OAUTH_KV.delete(`pending:aw:sms:${targetUserId}`);
      const meRes = await fetch(`${awBase}/api/me`, { headers: humanHeaders(awBase, { Cookie: merged.header }) });
      const me = (meRes.ok ? await meRes.json().catch(() => null) : null) as { user?: { name?: string; email?: string }; session?: { fullSignInBy?: string } } | null;
      const fullSignInBy = me?.session?.fullSignInBy || new Date(Date.now() + 30 * 86400_000).toISOString();
      await putCredential(
        this.env.DB,
        this.env.VAULT_KEY,
        "amare_work_web",
        "session_cookie",
        { cookieHeader: merged.header, userName: me?.user?.name, userEmail: pending.email, password: pending.password, fullSignInBy },
        { fullSignInBy, signedInViaPortalAt: new Date().toISOString() },
        fullSignInBy,
        targetUserId,
      );
      const aw = new AmareWorkConnector(this.env.DB, this.env.VAULT_KEY, awBase, this.env.OAUTH_KV, targetUserId, this.env.ISSUER);
      const oauthDiag = await aw.renewOAuthViaWebSessionDetailed().catch((e) => ({ creds: null, step: "exception", detail: String(e) }));
      const oauthOk = Boolean(oauthDiag.creds);
      await logAudit(this.env.DB, user.email, "amare_work_web", "portal_sms_renew", true, 0, { scope: reqScope, fullSignInBy, oauthRenewed: oauthOk, oauthStep: oauthDiag.step });
      const flashMsg = oauthOk
        ? `Amare Work web + OAuth renewed until ${fullSignInBy.slice(0, 10)}`
        : `Amare Work web renewed until ${fullSignInBy.slice(0, 10)}, but OAuth renewal failed (${oauthDiag.step})`;
      return Response.redirect(`${this.env.ISSUER}/connections?scope=${reqScope}&flash=${encodeURIComponent(flashMsg)}`, 302);
    }

    return server.fetch(request, this.env, this.ctx);
  }

  // Called by zenith-cloud-mcp-gateway over private Service Binding
  async validateToken(resource: string, token: string) {
    const server = getAuthServer(this.env);
    return server.validateToken(resource, token, this.env);
  }
}
