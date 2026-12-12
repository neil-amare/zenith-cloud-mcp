import { extractSetCookies, mergeSetCookies } from "../shared/cookies.js";
import { pkceChallenge, randomToken } from "../shared/crypto.js";
import { humanHeaders, humanPause } from "../shared/human.js";
import { normalizeIsoUtc, upsertFtsDocs } from "../shared/intelligence.js";
import { acquireD1Lock, releaseD1Lock } from "../shared/locks.js";
import { extractLinks } from "../shared/redaction.js";
import { assertSameOriginPath } from "../shared/urlGuard.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential, putCredential } from "../shared/vault.js";

export interface AmareWorkOAuthCreds {
  access_token: string;
  refresh_token?: string;
  expires_at_ms: number;
  client_id: string;
  scope?: string;
  connection_expires_at?: string;
}

export interface AmareWorkWebCreds {
  cookieHeader: string;
  userName?: string;
  userEmail?: string;
  password?: string;
  fullSignInBy?: string;
  sessionExpiresAt?: string;
}

export interface AmareSyncProgress {
  checked?: Record<string, number>;
  before?: Record<string, number>;
  threads?: Record<string, Record<string, number>>;
}

export class AmareWorkConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly baseUrl: string,
    private readonly kv?: KVNamespace,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
  ) {}

  private portalUrl(): string {
    return this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
  }

  private async getValidOAuthToken(forceRefresh = false): Promise<{ token: string; expiresAtMs: number; scope?: string } | null> {
    let cred = await getCredential<AmareWorkOAuthCreds>(this.db, this.vaultKey, "amare_work_oauth", this.userId);
    if (!cred) return null;
    if (!forceRefresh && cred.data.expires_at_ms - 60_000 > Date.now()) {
      return { token: cred.data.access_token, expiresAtMs: cred.data.expires_at_ms, scope: cred.data.scope };
    }
    if (!cred.data.refresh_token) return null;
    // Atomic D1 lock prevents two concurrent invocations from both consuming a rotating refresh token
    const lockKey = `lock:refresh:amare_work_oauth:${this.userId}`;
    let lockHolder = await acquireD1Lock(this.db, lockKey, 30_000);
    if (!lockHolder) {
      for (let wait = 0; wait < 3; wait++) {
        await new Promise((r) => setTimeout(r, 1200));
        const reloaded = await getCredential<AmareWorkOAuthCreds>(this.db, this.vaultKey, "amare_work_oauth", this.userId);
        if (reloaded && reloaded.data.expires_at_ms - 60_000 > Date.now()) {
          return { token: reloaded.data.access_token, expiresAtMs: reloaded.data.expires_at_ms, scope: reloaded.data.scope };
        }
        lockHolder = await acquireD1Lock(this.db, lockKey, 30_000);
        if (lockHolder) {
          if (reloaded) cred = reloaded;
          break;
        }
      }
      if (!lockHolder) {
        const finalReload = await getCredential<AmareWorkOAuthCreds>(this.db, this.vaultKey, "amare_work_oauth", this.userId);
        if (finalReload && finalReload.data.expires_at_ms - 60_000 > Date.now()) {
          return { token: finalReload.data.access_token, expiresAtMs: finalReload.data.expires_at_ms, scope: finalReload.data.scope };
        }
        throw new Error("Amare Work OAuth refresh lock held by another worker");
      }
    }
    try {
    // Re-read inside lock in case another worker just rotated the refresh token before we acquired it
    const freshCred = await getCredential<AmareWorkOAuthCreds>(this.db, this.vaultKey, "amare_work_oauth", this.userId);
    if (freshCred) {
      if (!forceRefresh && freshCred.data.expires_at_ms - 60_000 > Date.now()) {
        return { token: freshCred.data.access_token, expiresAtMs: freshCred.data.expires_at_ms, scope: freshCred.data.scope };
      }
      cred = freshCred;
    }
    if (!cred.data.refresh_token) return null;
    const body = new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: cred.data.refresh_token,
      client_id: cred.data.client_id,
      resource: `${this.baseUrl}/mcp`,
    });
    let res: Response | null = null;
    let rawErr = "";
    for (let attempt = 1; attempt <= 3; attempt++) {
      res = await fetch(`${this.baseUrl}/api/auth/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: body.toString(),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) break;
      rawErr = await res.text().catch(() => "");
      // Retry transient 429/5xx without burning the 30-day connection via headless regrant (AW-05)
      if ((res.status === 429 || res.status >= 500) && attempt < 3) {
        const ra = Number(res.headers.get("retry-after") || "");
        await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5_000) : 700 * attempt));
        continue;
      }
      break;
    }
    if (!res || !res.ok) {
      const status = res?.status ?? 0;
      const isDeadGrant = (status === 400 || status === 401) && /invalid_grant|expired|revoked|invalid_token/i.test(rawErr);
      if (isDeadGrant) {
        const regranted = await this.renewOAuthViaWebSession().catch(() => null);
        if (regranted) {
          return { token: regranted.access_token, expiresAtMs: regranted.expires_at_ms, scope: regranted.scope };
        }
      }
      throw new Error(`Amare Work token refresh failed (${status}): ${rawErr.slice(0, 180)}`);
    }
    const refreshed = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
    const nextExpires = Date.now() + (refreshed.expires_in ?? 3600) * 1000;
    const nextData: AmareWorkOAuthCreds = {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || cred.data.refresh_token,
      expires_at_ms: nextExpires,
      client_id: cred.data.client_id,
      scope: refreshed.scope || cred.data.scope,
      connection_expires_at: cred.data.connection_expires_at || new Date(Date.now() + 29 * 86400_000).toISOString(),
    };
    // Retry persisting a rotated refresh token so a transient D1 hiccup never drops it (AW-07)
    let saved = false;
    for (let saveTry = 1; saveTry <= 3; saveTry++) {
      try {
        await putCredential(
          this.db,
          this.vaultKey,
          "amare_work_oauth",
          "oauth2",
          nextData,
          { ...cred.meta, scope: nextData.scope, refreshedAt: new Date().toISOString() },
          new Date(nextExpires).toISOString(),
          this.userId,
        );
        saved = true;
        break;
      } catch {
        if (saveTry < 3) await new Promise((r) => setTimeout(r, 300 * saveTry));
      }
    }
    if (!saved) {
      throw new Error("CRITICAL: Amare Work rotated refresh token could not be saved to D1");
    }
    return { token: nextData.access_token, expiresAtMs: nextExpires, scope: nextData.scope };
    } finally {
      if (lockHolder) await releaseD1Lock(this.db, lockKey, lockHolder);
    }
  }

  /**
   * Automatically mints a fresh 30-day Amare Work OAuth 2.1 grant (access + rotating refresh token)
   * over pure HTTPS using the live amare_work_web session cookie and saved password.
   */
  async renewOAuthViaWebSession(): Promise<AmareWorkOAuthCreds | null> {
    const diag = await this.renewOAuthViaWebSessionDetailed();
    return diag.creds;
  }

  async renewOAuthViaWebSessionDetailed(): Promise<{ creds: AmareWorkOAuthCreds | null; step: string; detail?: string }> {
    const web = await getCredential<AmareWorkWebCreds>(this.db, this.vaultKey, "amare_work_web", this.userId);
    if (!web?.data.cookieHeader) return { creds: null, step: "no_web_cookie" };

    let cookieHdr = web.data.cookieHeader;
    let cookieDirty = false;
    const mergeRespCookies = (res: Response) => {
      const sc = extractSetCookies(res.headers);
      if (sc.length > 0) {
        const m = mergeSetCookies(cookieHdr, sc);
        if (m.changed) {
          cookieHdr = m.header;
          cookieDirty = true;
        }
      }
    };
    const persistRolledCookie = async () => {
      if (!cookieDirty || cookieHdr === web.data.cookieHeader) return;
      await putCredential(
        this.db,
        this.vaultKey,
        "amare_work_web",
        "session_cookie",
        { ...web.data, cookieHeader: cookieHdr },
        { ...web.meta, rolledAt: new Date().toISOString() },
        web.expiresAt,
        this.userId,
      ).catch(() => {});
      cookieDirty = false;
    };

    try {

    // Fetch expectedUserId from /api/me for consent payload
    let expectedUserId: string | undefined;
    try {
      const rMe = await fetch(`${this.baseUrl}/api/me`, {
        headers: humanHeaders(this.baseUrl, { Cookie: cookieHdr }),
        signal: AbortSignal.timeout(15_000),
      });
      mergeRespCookies(rMe);
      if (rMe.ok) {
        const meJson = (await rMe.json().catch(() => null)) as { user?: { id?: string } } | null;
        expectedUserId = meJson?.user?.id;
      }
    } catch {}

    const clientId = "https://claude.ai/oauth/claude-code-client-metadata";
    const redirectUri = "http://127.0.0.1:49152/callback";
    const state = randomToken(16);
    const verifier = randomToken(48);
    const challenge = await pkceChallenge(verifier);

    const authUrl = new URL(`${this.baseUrl}/api/auth/oauth2/authorize`);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("client_id", clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", "reports:read offline_access");
    authUrl.searchParams.set("resource", `${this.baseUrl}/mcp`);
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("code_challenge", challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    let curUrl = authUrl.toString();
    let loc1 = "";
    for (let hop = 0; hop < 4; hop++) {
      const rAuth = await fetch(curUrl, {
        method: "GET",
        headers: humanHeaders(this.baseUrl, {
          Cookie: cookieHdr,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        }),
        redirect: "manual",
        signal: AbortSignal.timeout(15_000),
      });
      mergeRespCookies(rAuth);
      let nextLoc = rAuth.headers.get("location") || "";
      if (!nextLoc && rAuth.ok) {
        const bodyText = await rAuth.text().catch(() => "");
        try {
          const j = JSON.parse(bodyText) as { url?: string; redirect?: string };
          nextLoc = j.url || j.redirect || "";
        } catch {}
        if (!nextLoc) {
          return { creds: null, step: "authorize_no_loc", detail: `hop=${hop} HTTP ${rAuth.status}: ${bodyText.slice(0, 180)}` };
        }
      }
      if (!nextLoc) return { creds: null, step: "authorize_no_loc", detail: `hop=${hop} HTTP ${rAuth.status}` };
      const resolvedNext = new URL(nextLoc, this.baseUrl);
      const expectedCb = new URL(redirectUri);
      if (resolvedNext.origin === expectedCb.origin && resolvedNext.pathname === expectedCb.pathname) {
        loc1 = nextLoc;
        break;
      }
      const resolved = resolvedNext;
      if (resolved.pathname.startsWith("/api/auth/oauth2/authorize") && resolved.origin === new URL(this.baseUrl).origin) {
        curUrl = resolved.toString();
        continue;
      }
      if (/\/login|\/sign-in/i.test(resolved.pathname)) {
        return { creds: null, step: "web_session_expired", detail: `redirected to ${resolved.pathname}` };
      }
      loc1 = resolved.toString();
      break;
    }
    if (!loc1) return { creds: null, step: "authorize_redirect_loop" };

    let code: string | null = null;
    const locUrl = new URL(loc1, this.baseUrl);
    const cbTarget = new URL(redirectUri);
    if (locUrl.origin === cbTarget.origin && locUrl.pathname === cbTarget.pathname) {
      const retState = locUrl.searchParams.get("state");
      if (retState && retState !== state) return { creds: null, step: "state_mismatch" };
      code = locUrl.searchParams.get("code");
    } else {
      // Filter oauth_query to only sig, ba_param, and declared ba_param keys (matches Amare Work's signature verifier)
      const consentUrl = new URL(loc1, this.baseUrl);
      const rawParams = consentUrl.searchParams;
      let oauthQuery = consentUrl.search.replace(/^\?/, "");
      if (rawParams.has("sig")) {
        const allowed = new Set<string>(["sig", "ba_param", ...rawParams.getAll("ba_param")]);
        oauthQuery = new URLSearchParams([...rawParams.entries()].filter(([k]) => allowed.has(k))).toString();
      }
      if (!oauthQuery) return { creds: null, step: "consent_no_query", detail: loc1.slice(0, 120) };

      // Step-up password check if password is stored
      if (web.data.password) {
        const rPw = await fetch(`${this.baseUrl}/api/account/password-check`, {
          method: "POST",
          headers: humanHeaders(this.baseUrl, { Cookie: cookieHdr, "Content-Type": "application/json" }),
          body: JSON.stringify({ password: web.data.password }),
          signal: AbortSignal.timeout(15_000),
        });
        mergeRespCookies(rPw);
        if (!rPw.ok) {
          return { creds: null, step: "password_check_failed", detail: `HTTP ${rPw.status} from /api/account/password-check (stored password may be stale)` };
        }
      }

      const rConsent = await fetch(`${this.baseUrl}/api/auth/oauth2/consent`, {
        method: "POST",
        headers: humanHeaders(this.baseUrl, { Cookie: cookieHdr, "Content-Type": "application/json" }),
        body: JSON.stringify({
          accept: true,
          oauth_query: oauthQuery,
          level: "act",
          ...(expectedUserId ? { expectedUserId } : {}),
        }),
        signal: AbortSignal.timeout(15_000),
      });
      mergeRespCookies(rConsent);
      if (!rConsent.ok) {
        return {
          creds: null,
          step: "consent_http_err",
          detail: `HTTP ${rConsent.status}: ${(await rConsent.text()).slice(0, 200)} | locPath=${consentUrl.pathname} | queryKeys=${[...rawParams.keys()].join(",")}`,
        };
      }
      const cJson = (await rConsent.json().catch(() => null)) as { url?: string } | null;
      if (!cJson?.url) return { creds: null, step: "consent_no_url", detail: JSON.stringify(cJson).slice(0, 200) };
      const cbUrl = new URL(cJson.url, this.baseUrl);
      const retState = cbUrl.searchParams.get("state");
      if (retState && retState !== state) return { creds: null, step: "state_mismatch" };
      code = cbUrl.searchParams.get("code");
    }

    if (!code) return { creds: null, step: "no_code" };
    const tokRes = await fetch(`${this.baseUrl}/api/auth/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: verifier,
        resource: `${this.baseUrl}/mcp`,
      }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    if (!tokRes.ok) return { creds: null, step: "token_http_err", detail: `HTTP ${tokRes.status}: ${(await tokRes.text()).slice(0, 200)}` };
    const tok = (await tokRes.json()) as { access_token: string; refresh_token?: string; expires_in?: number; scope?: string };
    const expMs = Date.now() + (tok.expires_in ?? 3600) * 1000;
    const connExp = new Date(Date.now() + 30 * 86400_000).toISOString();
    const nextData: AmareWorkOAuthCreds = {
      access_token: tok.access_token,
      refresh_token: tok.refresh_token,
      expires_at_ms: expMs,
      client_id: clientId,
      scope: tok.scope || "reports:read offline_access",
      connection_expires_at: connExp,
    };
    await putCredential(
      this.db,
      this.vaultKey,
      "amare_work_oauth",
      "oauth2",
      nextData,
      { scope: nextData.scope, autoRenewedAt: new Date().toISOString(), connectionExpiresAt: connExp },
      new Date(expMs).toISOString(),
      this.userId,
    );
    return { creds: nextData, step: "ok" };
    } finally {
      // Always persist rotated session cookie even if an OAuth step failed partway (AW-49)
      await persistRolledCookie();
    }
  }

  /**
   * Keepalive called by the 15-min cron:
   * 1. Hits /api/me to roll the 7-day idle web cookie and capture fullSignInBy.
   * 2. Proactively refreshes the 1-hour OAuth access token before it expires.
   * 3. Automatically re-mints the 30-day OAuth connection when <= 5 days remain.
   */
  async keepalive(): Promise<{
    webAlive: boolean;
    fullSignInBy: string | null;
    daysUntilFullSignIn: number | null;
    oauthAlive: boolean;
    oauthRenewed: boolean;
  }> {
    let webAlive = false;
    let fullSignInBy: string | null = null;
    let daysUntilFullSignIn: number | null = null;
    let oauthAlive = false;
    let oauthRenewed = false;

    try {
      const me = (await this.callWebApi("/api/me")) as { user?: { id?: string }; session?: { fullSignInBy?: string } } | null;
      // Require an actual user/session object so HTML login pages never count as alive (AW-08)
      if (!me || (!me.user?.id && !me.session)) {
        webAlive = false;
      } else {
        webAlive = true;
      }
      fullSignInBy = me?.session?.fullSignInBy || null;
      if (fullSignInBy) {
        daysUntilFullSignIn = Math.round(((Date.parse(fullSignInBy) - Date.now()) / 86400_000) * 10) / 10;
        const web = await getCredential<AmareWorkWebCreds>(this.db, this.vaultKey, "amare_work_web", this.userId);
        if (web && (web.data.fullSignInBy !== fullSignInBy || web.expiresAt !== fullSignInBy)) {
          await putCredential(
            this.db,
            this.vaultKey,
            "amare_work_web",
            "session_cookie",
            { ...web.data, fullSignInBy },
            { ...web.meta, fullSignInBy, lastKeepaliveAt: new Date().toISOString() },
            fullSignInBy,
            this.userId,
          );
        }
      }
    } catch {
      webAlive = false;
    }
    // Fall back to stored fullSignInBy from vault when web session is down so 30-day alerts still fire (AW-30)
    if (!fullSignInBy) {
      const storedWeb = await getCredential<AmareWorkWebCreds>(this.db, this.vaultKey, "amare_work_web", this.userId).catch(() => null);
      const storedDeadline = storedWeb?.data.fullSignInBy || storedWeb?.expiresAt || null;
      if (storedDeadline && !Number.isNaN(Date.parse(storedDeadline))) {
        fullSignInBy = storedDeadline;
        daysUntilFullSignIn = Math.round(((Date.parse(storedDeadline) - Date.now()) / 86400_000) * 10) / 10;
      }
    }

    try {
      const oauth = await getCredential<AmareWorkOAuthCreds>(this.db, this.vaultKey, "amare_work_oauth", this.userId);
      // Proactively refresh access token if within 15 minutes of expiry (transient errors won't re-mint 30-day grant, AW-32)
      if (oauth && oauth.data.expires_at_ms - 15 * 60_000 < Date.now()) {
        try {
          const refreshed = await this.getValidOAuthToken(true);
          oauthAlive = Boolean(refreshed);
        } catch (e) {
          // Only mark oauth dead on explicit invalid_grant/401, not transient 5xx/429
          const msg = e instanceof Error ? e.message : String(e);
          oauthAlive = !/(400|401|invalid_grant|revoked)/i.test(msg);
        }
      } else if (oauth) {
        oauthAlive = true;
      }
      // Auto-renew the 30-day OAuth connection when <= 5 days remain (or if missing)
      const connExpMs = oauth?.data.connection_expires_at ? Date.parse(oauth.data.connection_expires_at) : 0;
      const needsConnRenew = !oauthAlive || (connExpMs > 0 && connExpMs - Date.now() < 5 * 86400_000);
      if (webAlive && needsConnRenew) {
        const renewed = await this.renewOAuthViaWebSession().catch(() => null);
        if (renewed) {
          oauthAlive = true;
          oauthRenewed = true;
        }
      }
    } catch {
      oauthAlive = false;
    }

    return { webAlive, fullSignInBy, daysUntilFullSignIn, oauthAlive, oauthRenewed };
  }

  async callNativeMcp(method: string, params: Record<string, unknown> = {}): Promise<unknown> {
    const auth = await this.getValidOAuthToken();
    if (!auth) throw new Error(`Amare Work OAuth is not connected. Open ${this.portalUrl()}`);
    const post = async (tok: string, m: string, p: Record<string, unknown>, sessionId?: string) => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${tok}`,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
      };
      if (sessionId) headers["Mcp-Session-Id"] = sessionId;
      const res = await fetch(`${this.baseUrl}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method: m, params: p }),
        signal: AbortSignal.timeout(25_000),
      });
      const ct = res.headers.get("content-type") || "";
      const sid = res.headers.get("mcp-session-id") || sessionId;
      const text = await res.text();
      if (res.status === 401) throw Object.assign(new Error("Amare Work native MCP 401"), { status: 401 });
      if (!res.ok) throw new Error(`Amare Work native MCP HTTP ${res.status}: ${text.slice(0, 260)}`);
      let parsed: unknown = {};
      if (ct.includes("text/event-stream")) {
        const dataLines = text.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).filter(Boolean);
        const last = dataLines.at(-1);
        parsed = last ? JSON.parse(last) : { raw: text };
      } else if (text.trim()) {
        parsed = JSON.parse(text);
      }
      return { parsed, sid };
    };

    const exec = async (tok: string) => {
      if (method === "initialize") return (await post(tok, method, params)).parsed;
      const init = await post(tok, "initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "zenith-cloud-mcp", version: "1.0.0" },
      });
      return (await post(tok, method, params, init.sid)).parsed;
    };
    try {
      return await exec(auth.token);
    } catch (e) {
      if ((e as { status?: number })?.status === 401) {
        const refreshed = await this.getValidOAuthToken(true);
        if (refreshed) return exec(refreshed.token);
      }
      throw e;
    }
  }

  async callWebApi(
    path: string,
    opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE" | "POST_FORM"; body?: unknown } = {},
  ) {
    const targetUrl = assertSameOriginPath(this.baseUrl, path, "/api/");
    const cred = await getCredential<AmareWorkWebCreds>(this.db, this.vaultKey, "amare_work_web", this.userId);
    if (!cred?.data.cookieHeader) {
      throw new Error(`Amare Work web session is not connected. Open ${this.portalUrl()}`);
    }
    const rawMethod = (opts.method || "GET").toUpperCase();
    const isForm = rawMethod === "POST_FORM";
    const httpMethod = isForm ? "POST" : rawMethod;
    if (httpMethod !== "GET") await humanPause(150, 400);

    const headers = humanHeaders(this.baseUrl, { Cookie: cred.data.cookieHeader });
    let bodyPayload: BodyInit | undefined;
    if (isForm && opts.body && typeof opts.body === "object") {
      const fd = new FormData();
      for (const [k, v] of Object.entries(opts.body as Record<string, unknown>)) {
        if (v !== undefined && v !== null) fd.set(k, String(v));
      }
      bodyPayload = fd;
    } else if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyPayload = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    let res: Response | null = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      res = await fetch(targetUrl, { method: httpMethod, headers, body: bodyPayload, redirect: "manual", signal: AbortSignal.timeout(25_000) });
      if (res.status === 429 && attempt < 3) {
        const ra = Number(res.headers.get("retry-after") || "");
        await new Promise((r) => setTimeout(r, Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 6_000) : 700 * attempt));
        continue;
      }
      break;
    }
    if (!res) throw new Error("Amare Work web API request failed");
    const setCookies = extractSetCookies(res.headers);
    if (setCookies.length > 0) {
      // Re-read latest vault cookie right before merging so concurrent calls don't clobber rotations (AW-19/AW-20)
      const latestCred = (await getCredential<AmareWorkWebCreds>(this.db, this.vaultKey, "amare_work_web", this.userId).catch(() => null)) || cred;
      const merged = mergeSetCookies(latestCred.data.cookieHeader, setCookies);
      if (merged.changed) {
        await putCredential(
          this.db,
          this.vaultKey,
          "amare_work_web",
          "session_cookie",
          { ...latestCred.data, cookieHeader: merged.header },
          { ...latestCred.meta, rolledAt: new Date().toISOString() },
          latestCred.expiresAt,
          this.userId,
        );
      }
    }
    // Treat redirects to /login or non-API HTML pages as dead session (AW-57)
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location") || "";
      throw Object.assign(
        new Error(`Amare Work web session redirected (${res.status} -> ${loc}). Re-sign in at ${this.portalUrl()}`),
        { status: 401, sessionExpired: true },
      );
    }
    if (res.status === 401) {
      throw Object.assign(
        new Error(`Amare Work web session expired (401). Re-sign in at ${this.portalUrl()}`),
        { status: 401, sessionExpired: true },
      );
    }
    if (res.status === 403) {
      throw Object.assign(
        new Error(`Amare Work forbidden (403) on ${path}`),
        { status: 403, forbidden: true },
      );
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`Amare Work web API HTTP ${res.status}: ${text.slice(0, 300)}`);
    if (!text.trim()) return { ok: true, status: res.status };
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("text/html") || /^\s*<!doctype html|^\s*<html/i.test(text)) {
      throw Object.assign(
        new Error("Amare Work returned HTML login page instead of API JSON; web session expired"),
        { status: 401, sessionExpired: true },
      );
    }
    try {
      return JSON.parse(text);
    } catch {
      return { ok: true, status: res.status, text };
    }
  }

  async status(probeNative = false) {
    const oauth = await getCredential<AmareWorkOAuthCreds>(this.db, this.vaultKey, "amare_work_oauth", this.userId);
    const web = await getCredential<AmareWorkWebCreds>(this.db, this.vaultKey, "amare_work_web", this.userId);
    let webAlive = false;
    let me: unknown = null;
    if (web?.data.cookieHeader) {
      try {
        const m = (await this.callWebApi("/api/me")) as { user?: { id?: string }; session?: unknown } | null;
        if (m && (m.user?.id || m.session)) {
          me = m;
          webAlive = true;
        }
      } catch {
        webAlive = false;
      }
    }
    // Never trigger a token refresh / 30-day re-mint during a read-only status poll unless probeNative=true (AW-55)
    let nativeTools = 0;
    if (oauth && probeNative) {
      try {
        const listed = (await this.callNativeMcp("tools/list")) as { result?: { tools?: unknown[] } };
        nativeTools = listed.result?.tools?.length ?? 0;
      } catch {
        nativeTools = 0;
      }
    } else if (oauth) {
      nativeTools = oauth.data.expires_at_ms > Date.now() ? 18 : 0;
    }
    return {
      writesEnabled: true,
      oauthConnected: Boolean(oauth),
      oauthExpiresAt: oauth?.expiresAt ?? null,
      nativeTools,
      webConnected: Boolean(web),
      webAlive,
      me,
    };
  }

  async syncRecentMessages(sinceIso?: string, maxConversations = 24, progress: AmareSyncProgress = {}) {
    const cutoffMs = sinceIso ? Date.parse(sinceIso) : Date.now() - 48 * 3600_000;
    const safeCutoffMs = Number.isNaN(cutoffMs) ? Date.now() - 48 * 3600_000 : cutoffMs;
    const [convsRaw, mentionsRaw] = await Promise.all([
      this.callWebApi("/api/messages/conversations").catch(() => null),
      this.callWebApi("/api/messages/mentions").catch(() => null),
    ]);
    if (!convsRaw || !Array.isArray((convsRaw as { conversations?: unknown }).conversations)) {
      throw new Error("Amare Work /api/messages/conversations failed");
    }
    const parseBool = (v: unknown) => v === true || v === 1 || v === "true";
    const parseNum = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : 0;
    };
    // Keep archived conversations in the sync set (AW-01) and parse archived/unread explicitly (AW-58)
    const rawConvs = (convsRaw as { conversations: Array<Record<string, unknown>> }).conversations;
    const convList = rawConvs.map((c) => ({
      id: String(c.id || ""),
      name: String(c.name || c.title || c.id || ""),
      archived: parseBool(c.archived),
      unread: parseNum(c.unread),
      lastPostAt: normalizeIsoUtc(String(c.lastPostAt || "")),
      lastPostMs: c.lastPostAt ? Date.parse(normalizeIsoUtc(String(c.lastPostAt)) || "") : 0,
    })).filter((c) => Boolean(c.id));

    // Rank by lastPostMs first so stale unreads cannot starve active channels (AW-43), and use wide 48h lookback (AW-28)
    const lookbackMs = Math.min(safeCutoffMs, Date.now() - 48 * 3600_000);
    const allActive = convList
      .filter((c) => (c.lastPostMs > 0 && c.lastPostMs >= lookbackMs) || (!c.archived && c.unread > 0))
      .sort((a, b) => (b.lastPostMs || 0) - (a.lastPostMs || 0));
    const checked = new Map(Object.entries(progress.checked || {}));
    const before = new Map(Object.entries(progress.before || {}));
    const threads = new Map(Object.entries(progress.threads || {}));
    const pending = allActive.filter(c => checked.get(c.id) !== c.lastPostMs);
    // Give conversations waiting for their first page a turn before resuming busy ones.
    const activeConvs = pending.sort((a, b) => Number(before.has(a.id) || threads.has(a.id)) -
      Number(before.has(b.id) || threads.has(b.id))).slice(0, maxConversations);
    const convErrors: Array<{ convId: string; name: string; error: string }> = [];
    const truncatedConvs = pending.length > maxConversations;
    const mentionsFailed = mentionsRaw === null;

    const now = new Date().toISOString();
    const fetchedPosts: Array<{ id: string; convId: string; convName: string; authorName: string; body: string; createdAt: string; createdMs: number; hasExplicitTs: boolean; threadRootId: string | null; links: string[] }> = [];
    const seenPostIds = new Set<string>();

    const absorbPost = (conv: { id: string; name: string }, p: Record<string, unknown>, fallbackRootId: string | null = null) => {
      const id = String(p.id || "");
      if (!id || seenPostIds.has(id)) return;
      seenPostIds.add(id);
      const rawBody = String(p.body || p.text || "").trim();
      const files = Array.isArray(p.files) ? (p.files as Array<Record<string, unknown>>) : Array.isArray(p.attachments) ? (p.attachments as Array<Record<string, unknown>>) : [];
      const fileLabels: string[] = [];
      const extraLinks = new Set<string>(extractLinks(rawBody));
      for (const f of files) {
        const fn = String(f.name || f.filename || f.title || "").trim();
        const fu = String(f.url || f.downloadUrl || "").trim();
        if (fn) fileLabels.push(`[file: ${fn}]`);
        if (/^https?:\/\//i.test(fu)) extraLinks.add(fu);
      }
      const body = [rawBody, ...fileLabels].filter(Boolean).join(" ").slice(0, 12_000);
      const rawTs = p.createdAt ? normalizeIsoUtc(String(p.createdAt)) : null;
      const createdAt = rawTs || now;
      const createdMs = Date.parse(createdAt) || 0;
      const authorName = String((p.author as { name?: string } | undefined)?.name || p.authorName || "");
      const threadRootId = fallbackRootId || (p.threadRootId ? String(p.threadRootId) : null);
      // Keep attachment-only posts even when body is blank (AW-16)
      fetchedPosts.push({
        id,
        convId: conv.id,
        convName: conv.name,
        authorName,
        body,
        createdAt,
        createdMs,
        hasExplicitTs: Boolean(rawTs),
        threadRootId,
        links: [...extraLinks],
      });
    };

    // Fetch conversations sequentially with paging (beforeSeq) + thread replies (AW-03, AW-13, AW-19)
    for (const conv of activeConvs) {
      try {
        const resumeBefore = before.get(conv.id);
        let beforeSeq = resumeBefore;
        const checkedThreads = new Map(Object.entries(threads.get(conv.id) || {}));
        const verifiedRoots = new Set<string>();
        const threadRootsToFetch = new Map<string, number>();
        const seenInConv = new Set<string>();
        let reachedEndOfWindow = false;
        for (let page = 0; page < 4; page++) {
          const qs = beforeSeq !== undefined ? `?before=${encodeURIComponent(String(beforeSeq))}` : "";
          const postsRaw = (await this.callWebApi(`/api/messages/conversations/${encodeURIComponent(conv.id)}/posts${qs}`)) as {
            posts?: Array<Record<string, unknown>>;
            hasMore?: boolean;
          };
          if (!Array.isArray(postsRaw?.posts)) throw new Error("Missing conversation posts");
          const posts = postsRaw.posts;
          if (posts.length === 0) {
            if (postsRaw.hasMore) throw new Error("Empty conversation page with more posts pending");
            reachedEndOfWindow = true;
            break;
          }
          let minSeq = Number.POSITIVE_INFINITY;
          let oldestMs = Number.POSITIVE_INFINITY;
          for (const p of posts) {
            const id = String(p.id || "");
            if (!id) throw new Error("Missing Amare post ID");
            seenInConv.add(id);
            absorbPost(conv, p, null);
            const seq = Number(p.seq);
            if (Number.isFinite(seq) && seq < minSeq) minSeq = seq;
            const tsMs = p.createdAt ? Date.parse(normalizeIsoUtc(String(p.createdAt)) || "") : 0;
            if (tsMs > 0 && tsMs < oldestMs) oldestMs = tsMs;
            const reported = p.replyCount ?? p.repliesCount ?? (p.thread as { replyCount?: number } | undefined)?.replyCount;
            if (reported == null) continue;
            const replyCount = Number(reported);
            if (!Number.isSafeInteger(replyCount) || replyCount < 0) throw new Error("Invalid Amare reply count");
            if (replyCount === 0) verifiedRoots.add(id);
            else if (checkedThreads.get(id) !== replyCount) threadRootsToFetch.set(id, replyCount);
          }
          if (oldestMs < lookbackMs || postsRaw.hasMore === false) {
            reachedEndOfWindow = true;
            break;
          }
          if (!Number.isFinite(minSeq) || minSeq === beforeSeq) {
            if (postsRaw.hasMore || minSeq === beforeSeq) throw new Error("Amare pagination stopped advancing");
            reachedEndOfWindow = true;
            break;
          }
          beforeSeq = minSeq;
        }
        // Fetch thread replies for active threads (AW-13)
        let convThreadFailed = false;
        const threadFetchTruncated = threadRootsToFetch.size > 15;
        if (!reachedEndOfWindow || threadFetchTruncated) {
          convErrors.push({ convId: conv.id, name: conv.name, error: "Incomplete conversation pages or threads" });
        }
        for (const [rootId, expected] of [...threadRootsToFetch].slice(0, 15)) {
          try {
            const tRaw = (await this.callWebApi(`/api/messages/posts/${encodeURIComponent(rootId)}/thread`)) as {
              replies?: Array<Record<string, unknown>>;
              posts?: Array<Record<string, unknown>>;
            };
            const replies = Array.isArray(tRaw?.replies) ? tRaw.replies : Array.isArray(tRaw?.posts) ? tRaw.posts : [];
            const replyIds = new Set(replies.map(r => String(r.id || "")).filter(id => id && id !== rootId));
            if (replyIds.size !== expected || replies.some(r => !r.id)) {
              convThreadFailed = true;
              convErrors.push({ convId: conv.id, name: conv.name, error: `Fetched ${replyIds.size} of ${expected} replies` });
              continue;
            }
            verifiedRoots.add(rootId);
            checkedThreads.set(rootId, expected);
            for (const r of replies) {
              if (String(r.id) === rootId) continue;
              if (r.id) seenInConv.add(String(r.id));
              absorbPost(conv, r, rootId);
            }
          } catch (e) {
            convThreadFailed = true;
            convErrors.push({ convId: conv.id, name: `${conv.name} (thread ${rootId})`, error: e instanceof Error ? e.message : String(e) });
          }
        }
        if (threadFetchTruncated) {
          threads.set(conv.id, Object.fromEntries(checkedThreads));
        } else {
          threads.delete(conv.id);
          if (convThreadFailed) {
            checked.delete(conv.id);
          } else if (reachedEndOfWindow) {
            before.delete(conv.id);
            checked.set(conv.id, conv.lastPostMs);
          } else if (beforeSeq !== undefined) {
            before.set(conv.id, beforeSeq);
          }
        }
        // A resumed page cannot establish that a top-level post on an earlier page disappeared.
        const fullWindow = reachedEndOfWindow && resumeBefore === undefined && !threadFetchTruncated && !convThreadFailed;
        if ((fullWindow && seenInConv.size) || verifiedRoots.size) {
          const storedRecent = await this.db
            .prepare(`SELECT id FROM amare_posts WHERE owner_user_id = ?1 AND conv_id = ?2 AND deleted = 0
              AND ((?3=1 AND created_at >= ?4 AND thread_root_id IS NULL)
                OR thread_root_id IN (SELECT value FROM json_each(?5)))`)
            .bind(this.userId, conv.id, Number(fullWindow && seenInConv.size > 0), new Date(lookbackMs).toISOString(), JSON.stringify([...verifiedRoots]))
            .all<{ id: string }>();
          const missing = storedRecent.results.map((r) => r.id).filter((id) => !seenInConv.has(id));
          if (missing.length > 0) {
            const delStmts: D1PreparedStatement[] = [];
            for (const mid of missing) {
              delStmts.push(this.db.prepare("UPDATE amare_posts SET deleted = 1 WHERE owner_user_id = ?1 AND id = ?2").bind(this.userId, mid));
              delStmts.push(this.db.prepare("DELETE FROM search_docs WHERE doc_key IN (?1, ?2)").bind(`amare:${this.userId}:${mid}`, `amare:${mid}`));
              delStmts.push(this.db.prepare("DELETE FROM search_fts WHERE doc_key IN (?1, ?2)").bind(`amare:${this.userId}:${mid}`, `amare:${mid}`));
            }
            for (let i = 0; i < delStmts.length; i += 60) {
              await this.db.batch(delStmts.slice(i, i + 60));
            }
          }
        }
      } catch (e) {
        checked.delete(conv.id);
        convErrors.push({ convId: conv.id, name: conv.name, error: e instanceof Error ? e.message : String(e) });
      }
    }

    const stmts: D1PreparedStatement[] = [];
    for (const p of fetchedPosts) {
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO amare_posts (id, conv_id, conv_name, author_name, body, created_at, thread_root_id, links_json, captured_at, owner_user_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(owner_user_id, id) DO UPDATE SET body = excluded.body, conv_name = excluded.conv_name,
               author_name = excluded.author_name, conv_id = excluded.conv_id,
               thread_root_id = COALESCE(excluded.thread_root_id, amare_posts.thread_root_id),
               links_json = excluded.links_json, deleted = 0, captured_at = excluded.captured_at`,
          )
          .bind(p.id, p.convId, p.convName, p.authorName, p.body, p.createdAt, p.threadRootId, JSON.stringify(p.links), now, this.userId),
      );
    }
    for (let i = 0; i < stmts.length; i += 60) {
      await this.db.batch(stmts.slice(i, i + 60));
    }
    let ftsFailed = false;
    if (fetchedPosts.length > 0) {
      try {
        await upsertFtsDocs(
          this.db,
          fetchedPosts
            .filter((p) => p.body.length > 0)
            .map((p) => ({
              docKey: `amare:${this.userId}:${p.id}`,
              ownerUserId: this.userId,
              source: "amare",
              refId: p.id,
              container: p.convName,
              author: p.authorName,
              ts: p.createdAt,
              title: p.convName,
              body: p.body,
            })),
        );
      } catch {
        ftsFailed = true;
      }
    }

    // Exclude posts without explicit createdAt from re-firing as new on every run (AW-54), compare epoch ms (AW-11), and return ALL new posts (AW-23)
    const recentPosts = fetchedPosts
      .filter((p) => p.hasExplicitTs && p.createdMs >= lookbackMs)
      .sort((a, b) => b.createdMs - a.createdMs);
    const newPosts = recentPosts.filter(p => p.createdMs >= safeCutoffMs);
    const mentionsList = Array.isArray((mentionsRaw as { mentions?: unknown[] } | null)?.mentions)
      ? ((mentionsRaw as { mentions: Array<Record<string, unknown>> }).mentions).slice(0, 15)
      : [];
    // Advance newestAt from actually fetched posts (never jump past failed conversation fetches)
    const newestFetchedMs = fetchedPosts.reduce((acc, p) => (p.hasExplicitTs && p.createdMs > acc ? p.createdMs : acc), 0);
    const fallbackConvMs = convErrors.length === 0 ? convList.reduce((acc, c) => (c.lastPostMs > acc ? c.lastPostMs : acc), 0) : 0;
    const newestAt = newestFetchedMs > 0 ? new Date(newestFetchedMs).toISOString() : fallbackConvMs > 0 ? new Date(fallbackConvMs).toISOString() : null;
    const complete = convErrors.length === 0 && !truncatedConvs && !mentionsFailed && !ftsFailed;
    return {
      complete,
      convErrors,
      mentionsFailed,
      ftsFailed,
      conversations: convList.length,
      conversationsDue: allActive.length,
      conversationsCovered: allActive.filter(c => checked.get(c.id) === c.lastPostMs).length,
      progress: truncatedConvs || convErrors.length ? {
        checked: truncatedConvs || before.size || threads.size ? Object.fromEntries(checked) : {},
        before: Object.fromEntries(before),
        threads: Object.fromEntries(threads),
      } : {},
      recentPosts,
      unreadConversations: convList.filter((c) => (c.unread || 0) > 0).length,
      conversationsChecked: activeConvs.length,
      postsSaved: fetchedPosts.length,
      newestAt: normalizeIsoUtc(newestAt),
      mentionsCount: mentionsList.length,
      mentions: mentionsList.slice(0, 10),
      newPosts,
    };
  }

  async postsSince(sinceIso: string, limit = 50) {
    const rows = await this.db
      .prepare("SELECT id, conv_id, conv_name, author_name, body, created_at, thread_root_id FROM amare_posts WHERE owner_user_id = ?1 AND COALESCE(deleted, 0) = 0 AND created_at >= ?2 ORDER BY created_at DESC LIMIT ?3")
      .bind(this.userId, sinceIso, Math.min(Math.max(limit, 1), 100))
      .all<{ id: string; conv_id: string; conv_name: string; author_name: string; body: string; created_at: string; thread_root_id: string | null }>();
    return rows.results;
  }
}

