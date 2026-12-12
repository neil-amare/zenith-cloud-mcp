import { humanHeaders, humanPause } from "../shared/human.js";
import { deleteFtsDocKeys, normalizeIsoUtc, resolvePumbleMentions, safeJsonParse, upsertFtsDocs } from "../shared/intelligence.js";
import { extractLinks, scrubSecrets } from "../shared/redaction.js";
import { assertSameOriginPath } from "../shared/urlGuard.js";
import { sharedPumbleChannelSql } from "../shared/syncScope.js";
import { verifyAndLinkPersonalPumble } from "../shared/identityLinks.js";
import { getUserById, WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential, putCredential, resolveCredentialForActor } from "../shared/vault.js";

export interface PumbleCreds {
  workspaceId: string;
  selfUserId?: string;
  authToken?: string;
  ssoToken?: string;
  cookieHeader?: string;
  apiKey?: string;
  refreshToken?: string;
  exchangeToken?: string;
  cookies?: Array<{ name: string; value: string; domain: string; path?: string }>;
}

export interface PumbleIngestPayload {
  channels?: Array<{
    id: string;
    name: string;
    kind?: string;
    isPrivate?: boolean;
    isArchived?: boolean;
    topic?: string;
    memberCount?: number;
    members?: unknown[];
    pinned?: unknown[];
  }>;
  people?: Array<{
    id: string;
    name: string;
    displayName?: string;
    email?: string;
    role?: string;
    avatarUrl?: string;
  }>;
  messages?: Array<{
    id: string;
    channelId: string;
    authorId?: string;
    authorName?: string;
    text?: string;
    ts: number;
    threadRootId?: string | null;
    replyCount?: number;
    lastReplyAt?: number | null;
    deleted?: boolean;
    links?: string[];
  }>;
  summary?: Record<string, unknown>;
}

export class PumbleConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly apiBaseUrl: string,
    private readonly browserBinding?: Fetcher,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
  ) {}

  async refreshAuthToken(ownerId = this.userId): Promise<PumbleCreds | null> {
    const cred = await getCredential<PumbleCreds>(this.db, this.vaultKey, "pumble", ownerId, {
      allowWorkspaceFallback: false, bypassCache: true,
    });
    if (!cred?.data) return null;
    const save = async (updated: PumbleCreds, refreshVia: string) => {
      if (ownerId !== WORKSPACE_USER_ID) {
        const user = await getUserById(this.db, ownerId);
        if (user?.status !== "active") return null;
        const check = await verifyAndLinkPersonalPumble(this.db, {
          userId: ownerId, expectedEmail: user.email, apiBaseUrl: this.apiBaseUrl, cred: updated,
        });
        if (!check.ok) return null;
        updated.selfUserId = check.externalId;
      }
      await putCredential(this.db, this.vaultKey, "pumble", "session_vault", updated, {
        ...cred.meta, refreshedAt: new Date().toISOString(), refreshVia,
      }, null, ownerId);
      return updated;
    };
    const sso = cred.data.ssoToken;
    const cookieHdr = cred.data.cookieHeader || (sso ? `Sso-Token=${sso}` : "");
    if (!cookieHdr && !cred.data.refreshToken) return null;

    const candidates: Array<{ url: string; method: string; headers: Record<string, string>; body?: string; tag: string }> = [];
    const apiBase = this.apiBaseUrl.replace(/\/+$/, "");
    // CAKE.com / Pumble standard refresh endpoints (try refreshToken header + body + cookies)
    if (cred.data.refreshToken) {
      candidates.push({
        tag: "cake-auth-refresh",
        url: "https://api.cake.com/api/v1/auth/refresh",
        method: "POST",
        headers: { ...humanHeaders("https://app.pumble.com"), "Content-Type": "application/json", ...(cookieHdr ? { Cookie: cookieHdr } : {}) },
        body: JSON.stringify({ refreshToken: cred.data.refreshToken }),
      });
      candidates.push({
        tag: "pumble-refresh-v1",
        url: `${apiBase}/refresh`,
        method: "POST",
        headers: {
          ...humanHeaders("https://app.pumble.com"),
          "Content-Type": "application/json",
          ...(cred.data.authToken ? { authtoken: cred.data.authToken } : {}),
          ...(cookieHdr ? { Cookie: cookieHdr } : {}),
        },
        body: JSON.stringify({ refreshToken: cred.data.refreshToken, workspaceId: cred.data.workspaceId }),
      });
      candidates.push({
        tag: "pumble-auth-refresh",
        url: `${apiBase}/auth/refresh`,
        method: "POST",
        headers: { ...humanHeaders("https://app.pumble.com"), "Content-Type": "application/json", ...(cred.data.authToken ? { authtoken: cred.data.authToken } : {}), ...(cookieHdr ? { Cookie: cookieHdr } : {}) },
        body: JSON.stringify({ refreshToken: cred.data.refreshToken, workspaceId: cred.data.workspaceId }),
      });
      candidates.push({
        tag: "pumble-ws-refresh",
        url: `${apiBase}/workspaces/${cred.data.workspaceId}/refresh`,
        method: "POST",
        headers: { ...humanHeaders("https://app.pumble.com"), "Content-Type": "application/json", ...(cred.data.authToken ? { authtoken: cred.data.authToken } : {}), ...(cookieHdr ? { Cookie: cookieHdr } : {}) },
        body: JSON.stringify({ refreshToken: cred.data.refreshToken }),
      });
    }
    if (cookieHdr) {
      candidates.push({
        tag: "pumble-exchange-sso",
        url: `${apiBase}/exchangeSsoToken`,
        method: "POST",
        headers: { ...humanHeaders("https://app.pumble.com"), "Content-Type": "application/json", Cookie: cookieHdr },
        body: JSON.stringify({ ssoToken: sso, workspaceId: cred.data.workspaceId }),
      });
      candidates.push({
        tag: "cake-sso-exchange",
        url: "https://account.cake.com/api/v1/auth/sso/exchange",
        method: "POST",
        headers: { ...humanHeaders("https://app.pumble.com"), "Content-Type": "application/json", Cookie: cookieHdr },
        body: JSON.stringify({ product: "PUMBLE" }),
      });
      candidates.push({
        tag: "pumble-refresh-cookie",
        url: `${apiBase}/refresh`,
        method: "POST",
        headers: { ...humanHeaders("https://app.pumble.com"), "Content-Type": "application/json", Cookie: cookieHdr, ...(cred.data.authToken ? { authtoken: cred.data.authToken } : {}) },
        body: JSON.stringify({}),
      });
    }

    for (const c of candidates) {
      try {
        const res = await fetch(c.url, { method: c.method, headers: c.headers, body: c.body, signal: AbortSignal.timeout(15_000) });
        if (!res.ok) continue;
        // Also check response headers (x-auth-token / authtoken / Set-Cookie AuthToken)
        const hdrToken = res.headers.get("authtoken") || res.headers.get("x-auth-token") || "";
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const nextAuth = (data?.token || data?.authToken || data?.accessToken || data?.jwt || hdrToken) as string | undefined;
        const nextRefresh = (data?.refreshToken as string | undefined) || cred.data.refreshToken;
        if (nextAuth && nextAuth !== cred.data.authToken) {
          const updated: PumbleCreds = { ...cred.data, authToken: nextAuth, refreshToken: nextRefresh };
          return save(updated, c.tag);
        }
      } catch {
        // try next refresh path
      }
    }

    // Last resort: use Cloudflare Browser Run on app.pumble.com with saved Sso-Token / cookies to mint a fresh AuthToken
    if (this.browserBinding && (sso || cookieHdr)) {
      try {
        const refreshed = await this.refreshViaBrowser(cred.data);
        if (refreshed) return save(refreshed, "browser_run");
      } catch {
        // fall through
      }
    }
    return null;
  }

  private async refreshViaBrowser(cred: PumbleCreds): Promise<PumbleCreds | null> {
    if (!this.browserBinding) return null;
    const { launch } = await import("@cloudflare/playwright");
    const browser = await launch(this.browserBinding as never);
    try {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      });
      const cookiesToAdd: Array<{ name: string; value: string; domain: string; path: string; secure: boolean }> = [];
      const headerStr = cred.cookieHeader || (cred.ssoToken ? `Sso-Token=${cred.ssoToken}` : "");
      for (const part of headerStr.split(";")) {
        const idx = part.indexOf("=");
        if (idx <= 0) continue;
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (!name || !value) continue;
        const domain = name.toLowerCase().includes("sso") ? ".cake.com" : ".pumble.com";
        cookiesToAdd.push({ name, value, domain, path: "/", secure: true });
        cookiesToAdd.push({ name, value, domain: ".pumble.com", path: "/", secure: true });
      }
      if (cookiesToAdd.length > 0) {
        await context.addCookies(cookiesToAdd).catch(() => {});
      }
      const page = await context.newPage();
      let nextAuth = "";
      let nextRefresh = cred.refreshToken || "";
      await page.route(/pumble\.com/, (route) => {
        const m = route.request().method();
        const u = route.request().url();
        if (m === "GET" || m === "HEAD" || m === "OPTIONS" || /refresh|exchange|token|auth/i.test(u)) {
          return route.continue();
        }
        return route.abort("blockedbyclient");
      });
      page.on("request", (req) => {
        const h = req.headers();
        if (h.authtoken && h.authtoken !== cred.authToken && !nextAuth) nextAuth = h.authtoken;
      });
      page.on("response", async (res) => {
        if (/refresh|exchange|token/i.test(res.url()) && res.ok()) {
          try {
            const j = (await res.json()) as Record<string, unknown>;
            if (typeof j.token === "string") nextAuth = j.token;
            if (typeof j.authToken === "string") nextAuth = j.authToken;
            if (typeof j.refreshToken === "string") nextRefresh = j.refreshToken;
          } catch {}
        }
      });
      await page.goto(`https://app.pumble.com/workspace/${cred.workspaceId}`, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => {});
      await page.waitForTimeout(4500);
      if (!nextAuth) {
        const ls = await page.evaluate(() => {
          const out: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k) out[k] = localStorage.getItem(k) || "";
          }
          return out;
        }).catch(() => ({} as Record<string, string>));
        for (const [k, v] of Object.entries(ls)) {
          if (/^(token|authtoken|auth_token|jwt)$/i.test(k) && v.length > 20) nextAuth = v.replace(/^"|"$/g, "");
          if (/refresh/i.test(k) && v.length > 10) nextRefresh = v.replace(/^"|"$/g, "");
        }
      }
      if (!nextAuth) return null;
      const freshCookies = await context.cookies(["https://app.pumble.com", "https://api-ga.pumble.com", "https://account.cake.com"]);
      const mergedCookieHeader = freshCookies.length
        ? [...new Map(freshCookies.map((c) => [c.name, c.value])).entries()].map(([k, v]) => `${k}=${v}`).join("; ")
        : cred.cookieHeader;
      const updated: PumbleCreds = {
        ...cred,
        authToken: nextAuth,
        refreshToken: nextRefresh || cred.refreshToken,
        cookieHeader: mergedCookieHeader,
      };
      return updated;
    } finally {
      await browser.close().catch(() => {});
    }
  }

  async apiRequest(
    path: string,
    opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown } = {},
  ): Promise<{ status: number; data: unknown }> {
    const method = (opts.method || "GET").toUpperCase();
    const isWrite = method !== "GET";
    let cred = await resolveCredentialForActor<PumbleCreds>(this.db, this.vaultKey, "pumble", this.userId, isWrite ? "write" : "read");
    if (!cred?.data || (!cred.data.authToken && !cred.data.cookieHeader && !cred.data.apiKey)) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw new Error(
        isWrite
          ? `Connect your personal Pumble API Key or token at ${portal} to post or edit Pumble messages under your own account.`
          : `Pumble live token is not configured. Save it at ${portal}.`,
      );
    }
    if (method !== "GET") await humanPause(200, 550);
    const url = assertSameOriginPath(this.apiBaseUrl, path);
    const runOnce = async (data: PumbleCreds) => {
      const headers = humanHeaders("https://app.pumble.com");
      if (data.authToken) headers.authtoken = data.authToken;
      if (data.cookieHeader) headers.Cookie = data.cookieHeader;
      if (data.apiKey) headers.ApiKey = data.apiKey;
      let bodyStr: string | undefined;
      if (opts.body !== undefined) {
        headers["Content-Type"] = "application/json";
        bodyStr = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
      }
      return fetch(url, { method, headers, body: bodyStr, signal: AbortSignal.timeout(25_000) });
    };
    let res = await runOnce(cred.data);
    // Retry transient 429 and 5xx with Retry-After / exponential backoff (P-09)
    for (let attempt = 1; attempt <= 2 && (res.status === 429 || res.status >= 500); attempt++) {
      const ra = Number(res.headers.get("retry-after") || "");
      const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 6_000) : 700 * attempt;
      await new Promise((r) => setTimeout(r, waitMs));
      res = await runOnce(cred.data);
    }
    if (res.status === 401 || res.status === 403) {
      const refreshed = await this.refreshAuthToken(cred.userId);
      if (refreshed) res = await runOnce(refreshed);
    }
    const raw = await res.text();
    if (res.status === 401 || res.status === 403) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw Object.assign(
        new Error(`Pumble auth rejected (${res.status}). Refresh token at ${portal}`),
        { authExpired: true, status: res.status },
      );
    }
    if (!res.ok) throw new Error(`Pumble API HTTP ${res.status}: ${raw.slice(0, 260)}`);
    try {
      return { status: res.status, data: raw ? JSON.parse(raw) : null };
    } catch {
      return { status: res.status, data: { raw } };
    }
  }

  private async resolveWorkspace(): Promise<PumbleCreds> {
    const cred = await resolveCredentialForActor<PumbleCreds>(this.db, this.vaultKey, "pumble", this.userId, "write");
    if (!cred?.data.workspaceId) throw new Error("Pumble workspaceId not configured in vault");
    return cred.data;
  }

  async sendMessage(args: { channelId: string; text: string; threadRootId?: string }) {
    const creds = await this.resolveWorkspace();
    if (!creds.selfUserId) throw new Error("Pumble selfUserId not configured in vault");
    const path = args.threadRootId
      ? `/workspaces/${creds.workspaceId}/channels/${args.channelId}/workspaceUsers/${creds.selfUserId}/messages/${args.threadRootId}`
      : `/workspaces/${creds.workspaceId}/channels/${args.channelId}/workspaceUsers/${creds.selfUserId}/messages`;
    return this.apiRequest(path, {
      method: "POST",
      body: {
        text: args.text,
        blocks: [{ type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: args.text }] }] }],
        files: [],
        pLocalId: crypto.randomUUID(),
        retryNum: 0,
      },
    });
  }

  async editMessage(args: { channelId: string; messageId: string; text: string }) {
    const creds = await this.resolveWorkspace();
    return this.apiRequest(`/workspaces/${creds.workspaceId}/channels/${args.channelId}/messages/${args.messageId}`, {
      method: "PUT",
      body: {
        text: args.text,
        blocks: [{ type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: args.text }] }] }],
      },
    });
  }

  async deleteMessage(args: { channelId: string; messageId: string }) {
    const creds = await this.resolveWorkspace();
    return this.apiRequest(`/workspaces/${creds.workspaceId}/channels/${args.channelId}/messages/${args.messageId}?filesPolicy=DELETE_HANGING`, {
      method: "DELETE",
    });
  }

  async addReaction(args: { channelId: string; messageId: string; code: string }) {
    const creds = await this.resolveWorkspace();
    if (!creds.selfUserId) throw new Error("Pumble selfUserId not configured in vault");
    return this.apiRequest(`/workspaces/${creds.workspaceId}/messages/${args.messageId}/workspaceUsers/${creds.selfUserId}/reactions`, {
      method: "POST",
      body: { code: args.code },
    });
  }

  async removeReaction(args: { channelId: string; messageId: string; code: string }) {
    const creds = await this.resolveWorkspace();
    if (!creds.selfUserId) throw new Error("Pumble selfUserId not configured in vault");
    return this.apiRequest(
      `/workspaces/${creds.workspaceId}/messages/${args.messageId}/workspaceUsers/${creds.selfUserId}/reactions`,
      { method: "DELETE", body: { code: args.code } },
    );
  }

  async pinMessage(args: { channelId: string; messageId: string; action: "pin" | "unpin" }) {
    const creds = await this.resolveWorkspace();
    if (!creds.selfUserId) throw new Error("Pumble selfUserId not configured in vault");
    return this.apiRequest(
      `/workspaces/${creds.workspaceId}/channels/${args.channelId}/workspaceUsers/${creds.selfUserId}/messages/${args.messageId}/${args.action}`,
      { method: "PUT" },
    );
  }

  async ingestSnapshot(payload: PumbleIngestPayload): Promise<{ channels: number; people: number; messages: number }> {
    const now = new Date().toISOString();
    const clean = scrubSecrets(payload);
    let chCount = 0;
    let pplCount = 0;
    let msgCount = 0;
    const stmts: D1PreparedStatement[] = [];

    for (const ch of clean.channels || []) {
      if (!ch.id) continue;
      chCount++;
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO pumble_channels (id, name, kind, is_private, is_archived, topic, member_count, members_json, pinned_json, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
               name = COALESCE(NULLIF(excluded.name, ''), pumble_channels.name),
               kind = COALESCE(NULLIF(excluded.kind, ''), pumble_channels.kind),
               is_private = excluded.is_private,
               is_archived = excluded.is_archived,
               topic = COALESCE(NULLIF(excluded.topic, ''), pumble_channels.topic),
               member_count = CASE WHEN excluded.member_count > 0 THEN excluded.member_count ELSE pumble_channels.member_count END,
               members_json = CASE WHEN excluded.members_json != '[]' THEN excluded.members_json ELSE pumble_channels.members_json END,
               pinned_json = CASE WHEN excluded.pinned_json != '[]' THEN excluded.pinned_json ELSE pumble_channels.pinned_json END,
               captured_at = excluded.captured_at`,
          )
          .bind(
            String(ch.id),
            String(ch.name || ch.id),
            String(ch.kind || "channel"),
            ch.isPrivate ? 1 : 0,
            ch.isArchived ? 1 : 0,
            ch.topic ?? null,
            ch.memberCount ?? (Array.isArray(ch.members) ? ch.members.length : 0),
            JSON.stringify(ch.members || []),
            JSON.stringify(ch.pinned || []),
            now,
          ),
      );
    }

    for (const p of clean.people || []) {
      if (!p.id) continue;
      pplCount++;
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO pumble_people (id, name, display_name, email, role, avatar_url, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
               name = COALESCE(NULLIF(excluded.name, ''), pumble_people.name),
               display_name = COALESCE(NULLIF(excluded.display_name, ''), pumble_people.display_name),
               email = COALESCE(NULLIF(excluded.email, ''), pumble_people.email),
               role = COALESCE(NULLIF(excluded.role, ''), pumble_people.role),
               avatar_url = COALESCE(NULLIF(excluded.avatar_url, ''), pumble_people.avatar_url),
               captured_at = excluded.captured_at`,
          )
          .bind(String(p.id), String(p.name || p.id), p.displayName ?? null, p.email ?? null, p.role ?? null, p.avatarUrl ?? null, now),
      );
    }

    for (const m of clean.messages || []) {
      if (!m.id || !m.channelId) continue;
      if (!m.ts || Number(m.ts) <= 0) continue; // Skip timestamp-less rows so FTS/ts never drift (P-21)
      msgCount++;
      const text = String(m.text || "");
      const links = Array.isArray(m.links) ? m.links : extractLinks(text);
      stmts.push(
        this.db
          .prepare(
            `INSERT INTO pumble_messages (id, channel_id, author_id, author_name, text, ts, thread_root_id, reply_count, last_reply_at, deleted, links_json, captured_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
             ON CONFLICT(id) DO UPDATE SET
               text = excluded.text,
               author_id = COALESCE(excluded.author_id, pumble_messages.author_id),
               thread_root_id = COALESCE(excluded.thread_root_id, pumble_messages.thread_root_id),
               author_name = COALESCE(NULLIF(excluded.author_name, ''), pumble_messages.author_name),
               reply_count = excluded.reply_count,
               last_reply_at = excluded.last_reply_at,
               deleted = excluded.deleted,
               links_json = excluded.links_json,
               captured_at = excluded.captured_at`,
          )
          .bind(
            String(m.id),
            String(m.channelId),
            m.authorId ? String(m.authorId) : null,
            m.authorName ? String(m.authorName) : null,
            text,
            Number(m.ts || 0),
            m.threadRootId ? String(m.threadRootId) : null,
            Number(m.replyCount || 0),
            m.lastReplyAt ? Number(m.lastReplyAt) : null,
            m.deleted ? 1 : 0,
            JSON.stringify(links),
            now,
          ),
      );
    }

    for (let i = 0; i < stmts.length; i += 80) {
      await this.db.batch(stmts.slice(i, i + 80));
    }

    // Index newly ingested Pumble messages into FTS5 with mentions resolved
    if ((clean.messages || []).length > 0) {
      try {
        const deletedIds = (clean.messages || []).filter((m) => m.id && m.deleted).map((m) => String(m.id));
        if (deletedIds.length > 0) {
          await deleteFtsDocKeys(this.db, deletedIds.map((id) => `pumble:${id}`)).catch(() => {});
        }
        const ppl = await this.getPeopleMap();
        const chMap = new Map((clean.channels || []).map((c) => [String(c.id), String(c.name || c.id)]));
        await upsertFtsDocs(
          this.db,
          (clean.messages || [])
            .filter((m) => m.id && !m.deleted && Number(m.ts || 0) > 0 && String(m.text || "").trim().length > 0)
            .map((m) => ({
              docKey: `pumble:${m.id}`,
              source: "pumble",
              refId: String(m.id),
              container: chMap.get(String(m.channelId)) || String(m.channelId),
              author: String(m.authorName || m.authorId || ""),
              ts: new Date(Number(m.ts)).toISOString(),
              title: chMap.get(String(m.channelId)) || String(m.channelId),
              body: resolvePumbleMentions(String(m.text || ""), ppl),
            })),
        );
      } catch {
        // FTS indexing must not fail primary ingest
      }
    }

    return { channels: chCount, people: pplCount, messages: msgCount };
  }

  async syncLive(args: { channels?: string[]; maxMessagesPerChannel?: number } = {}) {
    const cred = await resolveCredentialForActor<PumbleCreds>(this.db, this.vaultKey, "pumble", this.userId, "read");
    if (!cred?.data.workspaceId || (!cred.data.authToken && !cred.data.cookieHeader && !cred.data.apiKey)) {
      return { mode: "snapshot_only", complete: false, message: "No live Pumble token in vault yet; serving D1 snapshot store." };
    }
    const ws = cred.data.workspaceId;
    let people: NonNullable<PumbleIngestPayload["people"]> = [];
    let peopleError: string | null = null;
    try {
      const usersResp = await this.apiRequest(`/workspaces/${ws}/workspaceUsers`);
      const usersRaw = Array.isArray(usersResp.data) ? (usersResp.data as Array<Record<string, unknown>>) : [];
      people = usersRaw.map((u) => ({
        id: String(u.id || u.workspaceUserId || ""),
        name: String(u.name || u.fullName || u.email || ""),
        displayName: String(u.displayName || u.name || ""),
        email: typeof u.email === "string" ? u.email : undefined,
        role: typeof u.role === "string" ? u.role : undefined,
      }));
    } catch (e) {
      peopleError = e instanceof Error ? e.message : String(e);
    }
    const existingPeopleMap = await this.getPeopleMap();
    const peopleById = new Map(existingPeopleMap);
    for (const p of people) {
      if (p.id) peopleById.set(p.id, p.displayName || p.name);
    }

    // Rebuild full channel list every run from /channels, /channels/my, and /channels/direct
    const channelMap = new Map<
      string,
      {
        id: string;
        name: string;
        kind: string;
        isPrivate: boolean;
        isArchived: boolean;
        topic?: string;
        members: unknown[];
        remoteLastMsgTs: number;
      }
    >();
    const absorbChannelList = (rawList: unknown) => {
      const arr = Array.isArray(rawList) ? (rawList as Array<Record<string, unknown>>) : [];
      for (const item of arr) {
        const ch = (item.channel as Record<string, unknown>) || item;
        const id = String(ch.id || "");
        if (!id) continue;
        const prev = channelMap.get(id);
        const users = Array.isArray(item.users)
          ? (item.users as unknown[])
          : Array.isArray(ch.directChannelParticipants)
            ? (ch.directChannelParticipants as unknown[])
            : prev?.members || [];
        const remoteLastMsgTs = Math.max(
          prev?.remoteLastMsgTs || 0,
          Number(ch.lastMessageTimestampMilli || 0),
        );
        let displayName = String(ch.name || prev?.name || "");
        if (!displayName && users.length > 0) {
          const otherNames = users
            .map((u) => String(u))
            .filter((uid) => uid && uid !== cred.data.selfUserId)
            .map((uid) => peopleById.get(uid) || uid);
          if (otherNames.length > 0) displayName = otherNames.join(", ");
        }
        channelMap.set(id, {
          id,
          name: displayName || id,
          kind: String(ch.channelType || prev?.kind || "channel").toLowerCase(),
          isPrivate: Boolean(ch.isPrivate || ch.channelType === "PRIVATE" || prev?.isPrivate),
          isArchived: typeof ch.isArchived === "boolean" ? ch.isArchived : Boolean(prev?.isArchived),
          topic: typeof ch.description === "string" && ch.description ? ch.description : prev?.topic,
          members: users.length > 0 ? users : prev?.members || [],
          remoteLastMsgTs,
        });
      }
    };

    let discoveryErrors: string[] = [];
    if (!cred.data.selfUserId) {
      throw new Error("Pumble selfUserId missing in vault; cannot discover channels");
    }
    if (cred.data.selfUserId) {
      const includeDirect = this.userId !== WORKSPACE_USER_ID;
      const [cAll, cMy, cDirect] = await Promise.allSettled([
        this.apiRequest(`/workspaces/${ws}/workspaceUsers/${cred.data.selfUserId}/channels`),
        this.apiRequest(`/workspaces/${ws}/workspaceUsers/${cred.data.selfUserId}/channels/my`),
        includeDirect
          ? this.apiRequest(`/workspaces/${ws}/workspaceUsers/${cred.data.selfUserId}/channels/direct`)
          : Promise.resolve({ data: [] }),
      ]);
      if (cAll.status === "fulfilled") absorbChannelList(cAll.value.data);
      else discoveryErrors.push(`channels: ${String(cAll.reason)}`);
      if (cMy.status === "fulfilled") absorbChannelList(cMy.value.data);
      else discoveryErrors.push(`channels/my: ${String(cMy.reason)}`);
      if (cDirect.status === "fulfilled") absorbChannelList(cDirect.value.data);
      else discoveryErrors.push(`channels/direct: ${String(cDirect.reason)}`);
      if (discoveryErrors.length === 3) {
        throw new Error(`All Pumble channel discovery endpoints failed: ${discoveryErrors[0]}`);
      }
    }

    const rawChannels = [...channelMap.values()];
    if (this.userId === WORKSPACE_USER_ID) {
      // A previously public channel can become private and drop out of the ingest below.
      const restricted = rawChannels.filter(ch => ch.isPrivate || !["channel", "public"].includes(ch.kind));
      if (restricted.length) {
        await this.db.prepare(`UPDATE pumble_channels SET is_private=1
          WHERE is_private=0 AND id IN (SELECT value FROM json_each(?1))`)
          .bind(JSON.stringify(restricted.map(ch => ch.id))).run();
      }
    }
    // Load admin channel policies so shared sync never indexes 1:1 DMs or self-notes,
    // and respects explicit per-channel deny/allow overrides for private team channels.
    const policyRows = await this.db
      .prepare("SELECT channel_id, allowed FROM shared_channel_policies WHERE source = 'pumble'")
      .all<{ channel_id: string; allowed: number }>()
      .catch(() => ({ results: [] as Array<{ channel_id: string; allowed: number }> }));
    const policyMap = new Map(policyRows.results.map((r) => [r.channel_id, r.allowed === 1]));
    const channels = (
      this.userId === WORKSPACE_USER_ID
        ? rawChannels.filter((ch) => {
            if (!["channel", "public", "private"].includes(ch.kind)) return false;
            return policyMap.get(ch.id) ?? (!ch.isPrivate && ch.kind !== "private");
          })
        : rawChannels
    ).sort((a, b) => b.remoteLastMsgTs - a.remoteLastMsgTs);
    if (channels.length === 0) {
      throw new Error("Pumble channel discovery returned 0 channels");
    }

    // Load per-channel root MAX(ts) (thread_root_id IS NULL so replies don't hide old roots, P-04) and thread meta
    const recentSince = Date.now() - 7 * 86400_000;
    const [wmRows, threadRows, stateRow] = await Promise.all([
      this.db
        .prepare("SELECT channel_id, MAX(ts) as max_ts, MAX(captured_at) as checked_at FROM pumble_messages WHERE deleted = 0 AND thread_root_id IS NULL GROUP BY channel_id")
        .all<{ channel_id: string; max_ts: number | null; checked_at: string }>(),
      this.db
        .prepare(`SELECT m.id, m.channel_id, m.last_reply_at, m.reply_count,
            count(r.id) AS stored, max(r.ts) AS latest, max(r.captured_at) AS checked_at
          FROM pumble_messages m LEFT JOIN pumble_messages r
            ON r.thread_root_id=m.id AND r.deleted=0 AND r.channel_id=m.channel_id
          WHERE m.deleted=0 AND m.thread_root_id IS NULL AND m.reply_count>0
            AND (m.ts>=?1 OR m.last_reply_at>=?1)
          GROUP BY m.id`)
        .bind(recentSince)
        .all<{ id: string; channel_id: string; last_reply_at: number | null; reply_count: number; stored: number; latest: number | null; checked_at: string | null }>(),
      this.db
        .prepare("SELECT cursor_meta_json FROM sync_state WHERE source = 'pumble'")
        .first<{ cursor_meta_json: string | null }>(),
    ]);
    const prevCursorMeta = safeJsonParse<{
      channelCompleteWatermarks?: Record<string, number>;
      channelCursors?: Record<string, string>;
      repairAfter?: string;
    }>(
      stateRow?.cursor_meta_json, {},
    ).value;
    const prevCompleteWatermarks: Record<string, number> = { ...(prevCursorMeta.channelCompleteWatermarks || {}) };
    const channelCursors = { ...prevCursorMeta.channelCursors };
    const existingChannelMaxTs = new Map<string, number>();
    for (const r of wmRows.results) {
      existingChannelMaxTs.set(r.channel_id, Number(r.max_ts || 0));
    }
    const lastChecked = new Map(wmRows.results.map(row => [row.channel_id, Date.parse(row.checked_at)]));
    const recentThreads = new Map(threadRows.results.map(row => [row.id, row]));
    const pendingThreads = new Map<string, Map<string, number>>();
    for (const row of recentThreads.values()) {
      const recentlyChecked = Date.now() - Date.parse(row.checked_at || "") < 15 * 60_000;
      if (recentlyChecked && row.stored === row.reply_count && (row.latest || 0) >= (row.last_reply_at || 0)) continue;
      const pending = pendingThreads.get(row.channel_id) ?? new Map<string, number>();
      pending.set(row.id, row.last_reply_at || 0);
      pendingThreads.set(row.channel_id, pending);
    }

    const wanted = args.channels?.length
      ? channels.filter((c) => args.channels!.some((q) => c.id === q || c.name.toLowerCase().includes(q.toLowerCase())))
      : channels;
    // Process channels with newest remote activity first so any subrequest cap hits quiet channels, not active ones
    wanted.sort((a, b) => (b.remoteLastMsgTs || 0) - (a.remoteLastMsgTs || 0));

    const messages: NonNullable<PumbleIngestPayload["messages"]> = [];
    const verifiedReplies = new Map<string, string[]>();
    const seenMsgIds = new Set<string>();
    const limit = Math.min(Math.max(args.maxMessagesPerChannel ?? 50, 10), 200);
    const channelWatermarks: Record<string, { name: string; newestTs: number; remoteLastMsgTs: number; fetched: number; pages: number; threadsFetched: number; complete: boolean }> = {};
    let anyPartial = Boolean(peopleError) || discoveryErrors.length > 0;
    let totalPagesFetched = 0;
    let subrequests = 4; // workspaceUsers + 3 channel list endpoints
    const maxSubrequests = 120; // Workers Paid allows 1,000+ subrequests; 120 drains all channels + threads in one pass safely
    const channelErrors: Array<{ channelId: string; name: string; error: string }> = [];
    if (peopleError) channelErrors.push({ channelId: "people", name: "workspaceUsers", error: peopleError });
    for (const de of discoveryErrors) channelErrors.push({ channelId: "discovery", name: "channels", error: de });

    const pushMessage = (chId: string, m: Record<string, unknown>, fallbackRootId: string | null = null) => {
      const id = String(m.id || "");
      if (!id || seenMsgIds.has(id)) return 0;
      seenMsgIds.add(id);
      const authorId = String(m.author || m.senderId || m.workspaceUserId || "");
      const ts = Number(m.timestampMilli || m.timestamp || m.createdAt || 0);
      const rootInfo = m.threadRootInfo as { repliesCount?: number; lastReplyTimestampMilli?: number } | undefined;
      const replyInfo = m.threadReplyInfo as { rootId?: string; repliesCount?: number; lastReplyTimestampMilli?: number } | undefined;
      const threadRootId =
        fallbackRootId ||
        (replyInfo?.rootId ? String(replyInfo.rootId) : null) ||
        (m.threadRootId ? String(m.threadRootId) : null);
      const replyCount = Number(rootInfo?.repliesCount || replyInfo?.repliesCount || 0);
      const lastReplyAt = Number(rootInfo?.lastReplyTimestampMilli || replyInfo?.lastReplyTimestampMilli || 0) || null;
      // Extract file/attachment names and URLs so file-only posts remain searchable (P-13)
      const rawFiles = Array.isArray(m.files) ? (m.files as Array<Record<string, unknown>>) : [];
      const rawAtts = Array.isArray(m.attachments) ? (m.attachments as Array<Record<string, unknown>>) : [];
      const baseText = resolvePumbleMentions(String(m.text || m.message || ""), peopleById);
      const fileParts: string[] = [];
      const extraLinks = new Set<string>(extractLinks(baseText));
      for (const f of [...rawFiles, ...rawAtts]) {
        const fname = String(f.name || f.title || f.filename || "").trim();
        const furl = String(f.path || f.url || f.permalink || f.downloadUrl || "").trim();
        if (fname) fileParts.push(`[file: ${fname}]`);
        if (/^https?:\/\//i.test(furl)) extraLinks.add(furl);
      }
      const finalText = [baseText.trim(), ...fileParts].filter(Boolean).join(" ");
      messages.push({
        id,
        channelId: chId,
        authorId,
        authorName: peopleById.get(authorId) || authorId,
        text: finalText,
        ts,
        threadRootId,
        replyCount,
        lastReplyAt,
        deleted: Boolean(m.deleted),
        links: [...extraLinks],
      });
      return ts;
    };

    const readReplies = async (channelId: string, rootId: string) => {
      subrequests++;
      const response = await this.apiRequest(`/workspaces/${ws}/channels/${channelId}/messages/${rootId}/repliesV1`);
      const data = response.data as { messages?: Array<Record<string, unknown>> } | Array<Record<string, unknown>>;
      const replies = Array.isArray(data) ? data : data?.messages;
      if (!Array.isArray(replies) || replies.some(reply => !reply?.id)) throw new Error("Incomplete Pumble thread");
      return replies.filter(reply => String(reply.id) !== rootId);
    };

    const maxPagesPerChannel = 6;
    for (const ch of wanted) {
      // Only trust recorded complete per-channel watermarks when stored messages actually exist for this channel
      const storedMaxTs = existingChannelMaxTs.get(ch.id) || 0;
      const prevComplete = storedMaxTs > 0 ? (prevCompleteWatermarks[ch.id] ?? 0) : 0;
      const resume = storedMaxTs > 0 ? channelCursors[ch.id] : undefined;
      // Thread replies and edits can leave the channel timestamp unchanged.
      const pending = pendingThreads.get(ch.id) ?? new Map<string, number>();
      const checkedRecently = Date.now() - (lastChecked.get(ch.id) || 0) < 15 * 60_000;
      if (!resume && !pending.size && checkedRecently && prevComplete > 0 && ch.remoteLastMsgTs > 0 &&
          ch.remoteLastMsgTs < recentSince && ch.remoteLastMsgTs <= prevComplete) {
        channelWatermarks[ch.id] = {
          name: ch.name,
          newestTs: Math.max(prevComplete, storedMaxTs),
          remoteLastMsgTs: ch.remoteLastMsgTs,
          fetched: 0,
          pages: 0,
          threadsFetched: 0,
          complete: true,
        };
        continue;
      }
      // Re-read a 15-minute overlap before the channel watermark so late-indexed or edited messages aren't missed
      const overlapWatermark = prevComplete ? prevComplete - 15 * 60_000 : recentSince;
      let chNewest = storedMaxTs;
      let fetched = 0;
      let pages = 0;
      let threadsFetched = 0;
      let reachedWatermarkOrEnd = false;
      let chHadError = false;
      const expectedReplies = new Map<string, number>();

      if (subrequests >= maxSubrequests) {
        anyPartial = true;
        channelErrors.push({ channelId: ch.id, name: ch.name, error: "stopped cleanly at subrequest budget" });
        channelWatermarks[ch.id] = {
          name: ch.name,
          newestTs: chNewest,
          remoteLastMsgTs: ch.remoteLastMsgTs,
          fetched: 0,
          pages: 0,
          threadsFetched: 0,
          complete: false,
        };
        continue;
      }

      try {
        let cursor = resume;
        for (let page = 0; page < maxPagesPerChannel; page++) {
          if (subrequests >= maxSubrequests) {
            anyPartial = true;
            break;
          }
          if (page > 0) await humanPause(80, 180);
          const qs = cursor ? `limit=${limit}&cursor=${encodeURIComponent(cursor)}` : `limit=${limit}`;
          subrequests++;
          const resp = await this.apiRequest(`/workspaces/${ws}/channels/${ch.id}/messages?${qs}`);
          const raw = resp.data as { messages?: Array<Record<string, unknown>>; hasMoreBefore?: boolean } | Array<Record<string, unknown>>;
          const list = Array.isArray(raw) ? raw : raw?.messages;
          if (!Array.isArray(list) || list.some(message => !message?.id)) throw new Error("Incomplete Pumble messages");
          const hasMoreBefore = Array.isArray(raw) ? false : Boolean(raw?.hasMoreBefore);
          pages++;
          totalPagesFetched++;
          if (list.length === 0) {
            if (hasMoreBefore) throw new Error("Missing Pumble message page");
            reachedWatermarkOrEnd = true;
            break;
          }

          let oldestTsInPage = Number.POSITIVE_INFINITY;
          let oldestIdInPage = "";
          for (const m of list) {
            const ts = pushMessage(ch.id, m, null);
            if (ts > chNewest) chNewest = ts;
            if (ts > 0 && ts < oldestTsInPage) {
              oldestTsInPage = ts;
              oldestIdInPage = String(m.id || "");
            }
            fetched++;
            const rootInfo = m.threadRootInfo as { repliesCount?: number; lastReplyTimestampMilli?: number } | undefined;
            const replyCount = Number(rootInfo?.repliesCount || 0);
            const lastReplyAt = Number(rootInfo?.lastReplyTimestampMilli || 0);
            const rootId = String(m.id || "");
            if (!rootId || rootInfo?.repliesCount == null) continue;
            expectedReplies.set(rootId, replyCount);
            const previous = recentThreads.get(rootId);
            if (replyCount === 0) {
              pending.delete(rootId);
              if (previous?.stored || ts < recentSince) verifiedReplies.set(rootId, []);
            } else if ((ts >= recentSince || lastReplyAt >= recentSince || ts > prevComplete) &&
                (pending.has(rootId) || previous?.stored !== replyCount || lastReplyAt > (previous?.latest || 0))) {
              pending.set(rootId, lastReplyAt);
            }
          }

          // Stop paging once we have crossed back past the previous channel watermark (after at least 1 page so active threads on page 1 are checked)
          if (hasMoreBefore && (!oldestIdInPage || oldestIdInPage === cursor)) throw new Error("Pumble pagination stopped advancing");
          if (!hasMoreBefore) {
            reachedWatermarkOrEnd = true;
            break;
          }
          // Strictly less than overlapWatermark so same-timestamp runs at boundary are never dropped (P-03)
          if (overlapWatermark > 0 && oldestTsInPage < overlapWatermark) {
            reachedWatermarkOrEnd = true;
            break;
          }
          cursor = oldestIdInPage;
        }
        if (reachedWatermarkOrEnd) delete channelCursors[ch.id];
        else if (cursor) channelCursors[ch.id] = cursor;

        // Fetch replies for threads whose reply count or lastReplyAt advanced (most recent threads first)
        const threadsToFetch = [...pending].map(([rootId, lastReplyAt]) => ({ rootId, lastReplyAt }))
          .sort((a, b) => b.lastReplyAt - a.lastReplyAt);
        if (threadsToFetch.length > 20) {
          anyPartial = true;
          reachedWatermarkOrEnd = false;
        }
        for (const t of threadsToFetch.slice(0, 20)) {
          if (subrequests >= maxSubrequests) {
            anyPartial = true;
            reachedWatermarkOrEnd = false;
            break;
          }
          try {
            const rList = await readReplies(ch.id, t.rootId);
            const expected = expectedReplies.get(t.rootId) ?? recentThreads.get(t.rootId)?.reply_count ?? 0;
            const replies = new Set(rList.filter(r => r.id && !r.deleted && r.id !== t.rootId).map(r => String(r.id)));
            if (replies.size !== expected) {
              anyPartial = true;
              chHadError = true;
              channelErrors.push({ channelId: ch.id, name: ch.name, error: `thread ${t.rootId}: ${replies.size} of ${expected} replies` });
              continue;
            } else if (expectedReplies.has(t.rootId)) {
              verifiedReplies.set(t.rootId, [...replies]);
            }
            threadsFetched++;
            for (const rm of rList) {
              const rts = pushMessage(ch.id, rm, t.rootId);
              if (rts > chNewest) chNewest = rts;
              fetched++;
            }
          } catch (e) {
            anyPartial = true;
            reachedWatermarkOrEnd = false;
            chHadError = true;
            channelErrors.push({ channelId: ch.id, name: ch.name, error: `thread ${t.rootId}: ${e instanceof Error ? e.message : String(e)}` });
          }
        }
      } catch (e) {
        anyPartial = true;
        chHadError = true;
        channelErrors.push({ channelId: ch.id, name: ch.name, error: e instanceof Error ? e.message : String(e) });
      }

      // A resumed scan covers the previous head. Pick up newer traffic from there on the next tick.
      const coveredThrough = resume ? storedMaxTs : chNewest;
      const covered = !chHadError && reachedWatermarkOrEnd;
      const chComplete = covered && coveredThrough >= ch.remoteLastMsgTs;
      if (!chComplete) {
        anyPartial = true;
      }
      if (covered && coveredThrough > 0) {
        prevCompleteWatermarks[ch.id] = coveredThrough;
      }
      channelWatermarks[ch.id] = {
        name: ch.name,
        newestTs: chNewest,
        remoteLastMsgTs: ch.remoteLastMsgTs,
        fetched,
        pages,
        threadsFetched,
        complete: chComplete,
      };
    }

    // Repair older gaps after current traffic. Rotate past failures and never infer a deletion from an old count.
    let repairAfter = prevCursorMeta.repairAfter || "";
    const older = await this.db.prepare(`
      SELECT m.id, m.channel_id, m.reply_count, m.last_reply_at, count(*) OVER () AS backlog
      FROM pumble_messages m LEFT JOIN pumble_messages r
        ON r.thread_root_id=m.id AND r.channel_id=m.channel_id AND r.deleted=0
      WHERE m.deleted=0 AND m.thread_root_id IS NULL AND m.reply_count>0
        AND m.ts<?1 AND coalesce(m.last_reply_at,0)<?1
        AND m.channel_id IN (SELECT value FROM json_each(?2))
      GROUP BY m.id
      HAVING count(r.id)<m.reply_count OR coalesce(max(r.ts),0)<coalesce(m.last_reply_at,0)
      ORDER BY m.id<=?3, m.id LIMIT 5`)
      .bind(recentSince, JSON.stringify(wanted.map(ch => ch.id)), repairAfter)
      .all<{ id: string; channel_id: string; reply_count: number; last_reply_at: number | null; backlog: number }>();
    let olderPending = older.results[0]?.backlog ?? 0;
    let olderChecked = 0;
    for (const root of older.results) {
      if (subrequests >= maxSubrequests) break;
      repairAfter = root.id;
      if (verifiedReplies.has(root.id)) {
        olderPending--;
        continue;
      }
      olderChecked++;
      try {
        const replies = await readReplies(root.channel_id, root.id);
        const active = replies.filter(reply => !reply.deleted);
        if (new Set(active.map(reply => String(reply.id))).size < root.reply_count) continue;
        const latest = active.reduce((max, reply) => Math.max(max, Number(reply.timestampMilli || reply.timestamp || reply.createdAt || 0)), 0);
        if (!latest || latest < (root.last_reply_at || 0)) continue;
        for (const reply of replies) pushMessage(root.channel_id, reply, root.id);
        olderPending--;
      } catch {
        // The gap stays in storage and comes up again after the other roots.
      }
    }

    // Only a reply list matching the server's count can establish a deletion.
    if (verifiedReplies.size) {
      const missing = await this.db.prepare(`SELECT m.id,m.channel_id,m.ts,m.thread_root_id
        FROM json_each(?1) roots JOIN pumble_messages m ON m.thread_root_id=roots.key
        WHERE m.deleted=0 AND m.id NOT IN (SELECT value FROM json_each(roots.value))`)
        .bind(JSON.stringify(Object.fromEntries(verifiedReplies)))
        .all<{ id: string; channel_id: string; ts: number; thread_root_id: string }>();
      for (const row of missing.results) {
        messages.push({ id: row.id, channelId: row.channel_id, ts: row.ts, threadRootId: row.thread_root_id, deleted: true });
      }
    }
    const newestTs = Object.values(channelWatermarks).reduce((acc, w) => Math.max(acc, w.newestTs), 0);
    const remoteNewestTs = channels.reduce((acc, c) => Math.max(acc, c.remoteLastMsgTs), 0);
    const complete = !anyPartial && (remoteNewestTs === 0 || newestTs >= remoteNewestTs);
    const counts = await this.ingestSnapshot({
      channels,
      people,
      messages,
      summary: {
        mode: "cloud_direct_api",
        complete,
        newestTs,
        remoteNewestTs,
        channelsSynced: wanted.length,
        channelWatermarks,
      },
    });
    return {
      mode: "cloud_direct_api",
      complete,
      newestTs,
      newestAt: normalizeIsoUtc(newestTs),
      remoteNewestTs,
      channelsSynced: wanted.length,
      pagesFetched: totalPagesFetched,
      subrequests,
      repairAfter,
      olderPending,
      olderChecked,
      channelErrors,
      channelWatermarks,
      channelCompleteWatermarks: prevCompleteWatermarks,
      channelCursors,
      ...counts,
    };
  }

  async status() {
    const [cred, syncRow, ch, ppl, msg] = await Promise.all([
      resolveCredentialForActor<PumbleCreds>(this.db, this.vaultKey, "pumble", this.userId, "read"),
      this.db.prepare("SELECT status, last_sync_at, whats_new_cursor, summary_json FROM sync_state WHERE source='pumble'").first<Record<string, unknown>>(),
      this.db.prepare("SELECT COUNT(*) as c FROM pumble_channels").first<{ c: number }>(),
      this.db.prepare("SELECT COUNT(*) as c FROM pumble_people").first<{ c: number }>(),
      this.db.prepare("SELECT COUNT(*) as c, MAX(ts) as max_ts FROM pumble_messages WHERE deleted=0").first<{ c: number; max_ts: number | null }>(),
    ]);
    return {
      credentialConnected: Boolean(cred),
      credentialKind: cred?.kind ?? null,
      writesEnabled: true,
      lastSyncAt: syncRow?.last_sync_at ?? null,
      status: syncRow?.status ?? "never_synced",
      whatsNewCursor: syncRow?.whats_new_cursor ?? null,
      summary: syncRow?.summary_json ? JSON.parse(String(syncRow.summary_json)) : {},
      store: {
        channels: ch?.c ?? 0,
        people: ppl?.c ?? 0,
        messages: msg?.c ?? 0,
        newestAt: normalizeIsoUtc(msg?.max_ts ?? null),
        newestTs: msg?.max_ts ?? null,
      },
    };
  }

  async listChannels() {
    const rows = await this.db
      .prepare("SELECT id, name, kind, is_private, is_archived, topic, member_count, captured_at FROM pumble_channels ORDER BY name ASC")
      .all();
    return { channels: rows.results };
  }

  async listPeople() {
    const rows = await this.db
      .prepare("SELECT id, name, display_name, email, role FROM pumble_people ORDER BY name ASC")
      .all();
    return { people: rows.results };
  }

  async getPeopleMap(): Promise<Map<string, string>> {
    const rows = await this.db
      .prepare("SELECT id, COALESCE(NULLIF(display_name, ''), name) as name FROM pumble_people")
      .all<{ id: string; name: string }>();
    return new Map(rows.results.map((r) => [r.id, r.name]));
  }

  async channelInfo(channelQuery: string) {
    const row = await this.db
      .prepare("SELECT * FROM pumble_channels WHERE id = ?1 OR lower(name) = lower(?1) OR lower(name) LIKE lower(?2) LIMIT 1")
      .bind(channelQuery, `%${channelQuery}%`)
      .first<Record<string, unknown>>();
    if (!row) return { found: false, query: channelQuery };
    const count = await this.db
      .prepare("SELECT COUNT(*) as c FROM pumble_messages WHERE channel_id = ?1 AND deleted = 0")
      .bind(row.id)
      .first<{ c: number }>();
    return {
      found: true,
      id: row.id,
      name: row.name,
      kind: row.kind,
      isPrivate: Boolean(row.is_private),
      topic: row.topic,
      memberCount: row.member_count,
      members: JSON.parse(String(row.members_json || "[]")),
      pinned: JSON.parse(String(row.pinned_json || "[]")),
      storedMessages: count?.c ?? 0,
    };
  }

  async readChannel(args: { channel: string; since?: number; limit?: number }) {
    const ch = await this.db
      .prepare("SELECT id, name FROM pumble_channels WHERE id = ?1 OR lower(name) = lower(?1) OR lower(name) LIKE lower(?2) LIMIT 1")
      .bind(args.channel, `%${args.channel}%`)
      .first<{ id: string; name: string }>();
    if (!ch) return { found: false, channel: args.channel, messages: [] };
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 500);
    const since = args.since ?? 0;
    const [rows, ppl] = await Promise.all([
      this.db
        .prepare(
          `SELECT id, author_id, author_name, text, ts, thread_root_id, reply_count, last_reply_at
           FROM pumble_messages WHERE channel_id = ?1 AND deleted = 0 AND ts >= ?2 ORDER BY ts DESC LIMIT ?3`,
        )
        .bind(ch.id, since, limit)
        .all<Record<string, unknown>>(),
      this.getPeopleMap(),
    ]);
    const resolved = rows.results.reverse().map((r) => ({ ...r, text: resolvePumbleMentions(String(r.text || ""), ppl) }));
    return { found: true, channel: ch, count: resolved.length, messages: resolved };
  }

  async readThread(args: { messageId: string }) {
    const [root, replies, ppl] = await Promise.all([
      this.db
        .prepare("SELECT id, channel_id, author_name, text, ts, reply_count FROM pumble_messages WHERE id = ?1")
        .bind(args.messageId)
        .first<Record<string, unknown>>(),
      this.db
        .prepare("SELECT id, author_name, text, ts FROM pumble_messages WHERE thread_root_id = ?1 AND deleted = 0 ORDER BY ts ASC")
        .bind(args.messageId)
        .all<Record<string, unknown>>(),
      this.getPeopleMap(),
    ]);
    return {
      root: root ? { ...root, text: resolvePumbleMentions(String(root.text || ""), ppl) } : null,
      replies: replies.results.map((r) => ({ ...r, text: resolvePumbleMentions(String(r.text || ""), ppl) })),
    };
  }

  async search(args: { query: string; channel?: string; limit?: number }) {
    const limit = Math.min(Math.max(args.limit ?? 50, 1), 200);
    const like = `%${args.query}%`;
    const sql = args.channel
      ? `SELECT m.id, m.channel_id, c.name as channel_name, m.author_name, m.text, m.ts, m.reply_count
         FROM pumble_messages m LEFT JOIN pumble_channels c ON c.id = m.channel_id
         WHERE m.deleted = 0 AND (lower(m.text) LIKE lower(?1) OR lower(m.author_name) LIKE lower(?1))
           AND (c.id = ?2 OR lower(c.name) LIKE lower(?3))
         ORDER BY m.ts DESC LIMIT ?4`
      : `SELECT m.id, m.channel_id, c.name as channel_name, m.author_name, m.text, m.ts, m.reply_count
         FROM pumble_messages m LEFT JOIN pumble_channels c ON c.id = m.channel_id
         WHERE m.deleted = 0 AND (lower(m.text) LIKE lower(?1) OR lower(m.author_name) LIKE lower(?1))
         ORDER BY m.ts DESC LIMIT ?2`;
    const [rows, ppl] = await Promise.all([
      args.channel
        ? this.db.prepare(sql).bind(like, args.channel, `%${args.channel}%`, limit).all<Record<string, unknown>>()
        : this.db.prepare(sql).bind(like, limit).all<Record<string, unknown>>(),
      this.getPeopleMap(),
    ]);
    const resolved = rows.results.map((r) => ({ ...r, text: resolvePumbleMentions(String(r.text || ""), ppl) }));
    return { count: resolved.length, messages: resolved };
  }

  async links(query?: string, limit = 60) {
    const rows = await this.db
      .prepare(
        `SELECT m.id, m.channel_id, c.name as channel_name, m.author_name, m.ts, m.links_json
         FROM pumble_messages m LEFT JOIN pumble_channels c ON c.id = m.channel_id
         WHERE m.deleted = 0 AND m.links_json != '[]' ORDER BY m.ts DESC LIMIT 400`,
      )
      .all<{ id: string; channel_name: string; author_name: string; ts: number; links_json: string }>();
    const seen = new Set<string>();
    const out: Array<{ url: string; ch: string; by: string; ts: number; mid: string }> = [];
    const needle = query?.toLowerCase();
    for (const r of rows.results) {
      const links = JSON.parse(r.links_json || "[]") as string[];
      for (const url of links) {
        if (needle && !url.toLowerCase().includes(needle) && !(r.channel_name || "").toLowerCase().includes(needle)) continue;
        if (seen.has(url)) continue;
        seen.add(url);
        out.push({ url, ch: r.channel_name || "", by: r.author_name || "", ts: r.ts, mid: r.id });
      }
    }
    const cap = Math.min(Math.max(limit, 1), 150);
    return { uniqueLinks: out.length, returned: Math.min(out.length, cap), links: out.slice(0, cap) };
  }

  async whatsNew(peek = true) {
    const syncRow = await this.db
      .prepare("SELECT whats_new_cursor FROM sync_state WHERE source='pumble'")
      .first<{ whats_new_cursor: string | null }>();
    const since = Number(syncRow?.whats_new_cursor || 0);
    const [rows, totalRow] = await Promise.all([
      this.db
        .prepare(
          `SELECT m.id, m.channel_id, c.name as channel_name, m.author_name, m.text, m.ts
           FROM pumble_messages m LEFT JOIN pumble_channels c ON c.id = m.channel_id
           WHERE m.deleted = 0 AND m.ts >= ?1 ORDER BY m.ts ASC LIMIT 100`,
        )
        .bind(since)
        .all<{ id: string; channel_id: string; channel_name: string; author_name: string; text: string; ts: number }>(),
      this.db
        .prepare("SELECT COUNT(*) as c FROM pumble_messages WHERE deleted = 0 AND ts >= ?1")
        .bind(since)
        .first<{ c: number }>(),
    ]);
    const total = totalRow?.c ?? rows.results.length;
    const truncated = total > rows.results.length;
    const newest = rows.results[rows.results.length - 1]?.ts || since;
    if (!peek && newest > since) {
      await this.db
        .prepare("UPDATE sync_state SET whats_new_cursor = ?1 WHERE source = 'pumble'")
        .bind(String(newest))
        .run();
    }
    return { since, newest, peek, count: rows.results.length, total, truncated, messages: rows.results };
  }

  async digest() {
    const st = await this.status();
    const recent = await this.whatsNew(true);
    return {
      ...st,
      newCount: recent.count,
      newestMessages: recent.messages.slice(0, 15).map((m) => ({
        id: m.id,
        ch: m.channel_name,
        by: m.author_name,
        ts: m.ts,
        text: String(m.text || "").slice(0, 240),
      })),
    };
  }

  async messagesSince(sinceTs: number, limit: number | null = 100, repairSinceTs = sinceTs) {
    const cap = limit === null ? -1 : Math.min(Math.max(limit, 1), 300);
    const visibilityClause =
      this.userId === WORKSPACE_USER_ID
        ? `AND ${sharedPumbleChannelSql}`
        : "";
    const [rows, ppl] = await Promise.all([
      this.db
        .prepare(
          `SELECT m.id, m.channel_id, c.name as channel_name, m.author_name, m.text, m.ts, m.thread_root_id
           FROM pumble_messages m INNER JOIN pumble_channels c ON c.id = m.channel_id
           WHERE m.deleted = 0 ${visibilityClause} AND m.ts > ?1
             AND (m.ts > ?2 OR NOT EXISTS (
               SELECT 1 FROM change_feed f WHERE f.dedupe_key = 'pumble:' || m.id
                 AND f.summary=substr(trim(replace(replace(m.text, char(10), ' '), char(13), ' ')),1,280)
             ))
           ORDER BY m.ts DESC, m.id DESC LIMIT ?3`,
        )
        .bind(Math.min(sinceTs, repairSinceTs), sinceTs, cap)
        .all<{ id: string; channel_id: string; channel_name: string | null; author_name: string | null; text: string; ts: number; thread_root_id: string | null }>(),
      this.getPeopleMap(),
    ]);
    return rows.results.map((r) => ({ ...r, text: resolvePumbleMentions(String(r.text || ""), ppl) }));
  }
}

