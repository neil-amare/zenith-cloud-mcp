import { extractSetCookies, mergeSetCookies } from "../shared/cookies.js";
import { isCampaignActiveAt, isDraftInWindowAt, normalizeIsoUtc } from "../shared/intelligence.js";
import { acquireD1Lock, releaseD1Lock } from "../shared/locks.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { putCredential, resolveCredentialForActor } from "../shared/vault.js";

export interface ZenithCmsCreds {
  mcpUrl?: string;
  tokenType: "pat" | "oauth";
  accessToken: string;
  refreshToken?: string;
  expiresAtMs?: number;
  clientId?: string;
  email?: string;
}

export class ZenithCmsConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly defaultMcpUrl: string,
    private readonly kv?: KVNamespace,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
  ) {}

  async loginAndMintToken(args: {
    adminOrigin: string;
    mcpUrl: string;
    email: string;
    password: string;
    tokenLabel?: string;
  }): Promise<{ ok: boolean; email?: string; name?: string; role?: number; error?: string }> {
    const origin = args.adminOrigin.replace(/\/+$/, "");
    const loginUrl = `${origin}/admin-login`;
    const loginRes = await fetch(loginUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Origin: origin,
        Referer: loginUrl,
        Accept: "text/html,application/xhtml+xml",
      },
      body: new URLSearchParams({ email: args.email, password: args.password }).toString(),
      redirect: "manual",
      signal: AbortSignal.timeout(15_000),
    });
    const setCookies = extractSetCookies(loginRes.headers);
    const { header: cookieHeader } = mergeSetCookies("", setCookies);
    if (!cookieHeader || (loginRes.status !== 302 && loginRes.status !== 303 && loginRes.status !== 200)) {
      return { ok: false, error: "Incorrect Zenith Studio email or password." };
    }
    const meRes = await fetch(`${origin}/_emdash/api/auth/me`, {
      headers: { Cookie: cookieHeader, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    const meJson = (await meRes.json().catch(() => null)) as {
      success?: boolean;
      data?: { id?: string; email?: string; name?: string; role?: number };
    } | null;
    if (!meRes.ok || !meJson?.success || !meJson.data?.email) {
      return { ok: false, error: "Incorrect Zenith Studio email or password." };
    }
    const cmsEmail = meJson.data.email;
    const cmsName = meJson.data.name || cmsEmail;
    const cmsRole = meJson.data.role ?? 0;
    const tokRes = await fetch(`${origin}/_emdash/api/admin/api-tokens`, {
      method: "POST",
      headers: {
        Cookie: cookieHeader,
        Origin: origin,
        Referer: `${origin}/_emdash/admin`,
        "X-EmDash-Request": "1",
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        name: (args.tokenLabel || `Zenith Cloud MCP (${cmsEmail})`).slice(0, 96),
        scopes: ["content:read", "content:write", "media:read", "media:write", "schema:read", "settings:read", "mcp:tools"],
      }),
      signal: AbortSignal.timeout(15_000),
    });
    const tokJson = (await tokRes.json().catch(() => null)) as {
      success?: boolean;
      data?: { token?: string; rawToken?: string; id?: string; prefix?: string };
      token?: string;
      error?: { code?: string; message?: string };
    } | null;
    const rawToken = tokJson?.data?.token || tokJson?.data?.rawToken || tokJson?.token || "";
    if (!tokRes.ok || !rawToken) {
      if (tokRes.status === 403) {
        return {
          ok: false,
          error: `Signed in as ${cmsEmail}, but Zenith Studio requires admin role to mint personal tokens. Your account can still use shared CMS reads automatically.`,
        };
      }
      return { ok: false, error: tokJson?.error?.message || `Could not create a Zenith Studio token (HTTP ${tokRes.status}).` };
    }
    await putCredential(
      this.db,
      this.vaultKey,
      "zenith_cms",
      "pat",
      {
        mcpUrl: args.mcpUrl,
        tokenType: "pat",
        accessToken: rawToken,
        email: cmsEmail,
      },
      { email: cmsEmail, name: cmsName, connectedVia: "hosted_login" },
      null,
      this.userId,
    );
    if (this.kv) {
      await this.kv.delete(`cache:cms:status:${this.userId}`).catch(() => {});
    }
    return { ok: true, email: cmsEmail, name: cmsName, role: cmsRole };
  }

  private async getToken(mode: "read" | "write" = "read"): Promise<{ token: string; mcpUrl: string }> {
    const cred = await resolveCredentialForActor<ZenithCmsCreds>(this.db, this.vaultKey, "zenith_cms", this.userId, mode);
    if (!cred?.data.accessToken) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw new Error(
        mode === "write"
          ? `Connect your personal Zenith CMS token at ${portal} to make CMS edits under your own account.`
          : `Zenith CMS is not connected. Open ${portal} to connect.`,
      );
    }
    const mcpUrl = cred.data.mcpUrl || this.defaultMcpUrl;
    if (
      cred.data.tokenType === "oauth" &&
      cred.data.refreshToken &&
      cred.data.expiresAtMs &&
      cred.data.expiresAtMs - 60_000 < Date.now()
    ) {
      const lockKey = `oauth_refresh:zenith_cms:${cred.userId}`;
      let holder = await acquireD1Lock(this.db, lockKey, 25_000);
      if (!holder) {
        for (let attempt = 0; attempt < 6; attempt++) {
          await new Promise((r) => setTimeout(r, 350));
          const reloaded = await resolveCredentialForActor<ZenithCmsCreds>(this.db, this.vaultKey, "zenith_cms", this.userId, mode, false, { bypassCache: true });
          if (reloaded?.data.accessToken && reloaded.data.expiresAtMs && reloaded.data.expiresAtMs - 60_000 >= Date.now()) {
            return { token: reloaded.data.accessToken, mcpUrl: reloaded.data.mcpUrl || this.defaultMcpUrl };
          }
          holder = await acquireD1Lock(this.db, lockKey, 25_000);
          if (holder) break;
        }
      }
      if (holder) {
        try {
          const latest = await resolveCredentialForActor<ZenithCmsCreds>(this.db, this.vaultKey, "zenith_cms", this.userId, mode, false, { bypassCache: true });
          const active = latest?.data || cred.data;
          if (active.expiresAtMs && active.expiresAtMs - 60_000 >= Date.now()) {
            return { token: active.accessToken, mcpUrl: active.mcpUrl || this.defaultMcpUrl };
          }
          if (active.refreshToken) {
            const origin = new URL(active.mcpUrl || this.defaultMcpUrl).origin;
            const body = new URLSearchParams({
              grant_type: "refresh_token",
              refresh_token: active.refreshToken,
              ...(active.clientId ? { client_id: active.clientId } : {}),
            });
            const res = await fetch(`${origin}/_emdash/api/oauth/token`, {
              method: "POST",
              headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
              body: body.toString(),
              signal: AbortSignal.timeout(15_000),
            });
            if (res.ok) {
              const refreshed = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
              const nextExp = Date.now() + (refreshed.expires_in ?? 3600) * 1000;
              await putCredential(
                this.db,
                this.vaultKey,
                "zenith_cms",
                "oauth",
                {
                  ...active,
                  accessToken: refreshed.access_token,
                  refreshToken: refreshed.refresh_token || active.refreshToken,
                  expiresAtMs: nextExp,
                },
                latest?.meta || cred.meta,
                new Date(nextExp).toISOString(),
                latest?.userId || cred.userId,
              );
              return { token: refreshed.access_token, mcpUrl: active.mcpUrl || this.defaultMcpUrl };
            }
          }
        } finally {
          await releaseD1Lock(this.db, lockKey, holder);
        }
      }
    }
    return { token: cred.data.accessToken, mcpUrl };
  }

  async rpc(method: string, params: Record<string, unknown> = {}, mode?: "read" | "write") {
    const inferredMode: "read" | "write" =
      mode ||
      (method === "tools/call" &&
      typeof params.name === "string" &&
      !/^(content_list|content_get|schema_|media_list|media_get|zenith-studio__(get|list|preview|audit|check))/i.test(params.name)
        ? "write"
        : "read");
    const { token, mcpUrl } = await this.getToken(inferredMode);
    const runOnce = () =>
      fetch(mcpUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: Date.now(), method, params }),
        signal: AbortSignal.timeout(20_000),
      });
    let res = await runOnce();
    if (res.status === 404 || res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get("retry-after"));
      const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 4_000) : 400;
      await new Promise((r) => setTimeout(r, waitMs));
      res = await runOnce();
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`Zenith CMS MCP HTTP ${res.status}: ${text.slice(0, 260)}`);
    const ct = res.headers.get("content-type") || "";
    if (ct.includes("text/event-stream")) {
      const lines = text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trim())
        .filter(Boolean);
      return JSON.parse(lines.at(-1) || "{}");
    }
    return JSON.parse(text);
  }

  async status() {
    const cred = await resolveCredentialForActor<ZenithCmsCreds>(this.db, this.vaultKey, "zenith_cms", this.userId, "read");
    if (!cred) return { connected: false };
    const cacheKey = `cache:cms:status:${cred.userId}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey);
      if (cached) {
        try { return JSON.parse(cached); } catch {}
      }
    }
    try {
      const listed = (await this.rpc("tools/list")) as { result?: { tools?: Array<{ name: string }> } };
      const names = (listed.result?.tools || []).map((t) => t.name);
      const out = {
        connected: true,
        mcpUrl: cred.data.mcpUrl || this.defaultMcpUrl,
        tokenType: cred.data.tokenType,
        totalTools: names.length,
        studioTools: names.filter((n) => n.startsWith("zenith-studio__")).length,
      };
      if (this.kv) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 300 }).catch(() => {});
      return out;
    } catch (e) {
      return { connected: false, healthy: false, error: (e as Error).message };
    }
  }

  private parseToolJson(raw: unknown): Record<string, unknown> | null {
    const txt = (raw as { result?: { content?: Array<{ text?: string }>; isError?: boolean } } | null)?.result?.content?.[0]?.text;
    if (!txt || (raw as { result?: { isError?: boolean } } | null)?.result?.isError) return null;
    try {
      return JSON.parse(txt) as Record<string, unknown>;
    } catch {
      return null;
    }
  }

  private async listCollectionAll(collection: string, maxPages = 15): Promise<{
    items: Array<Record<string, unknown>>;
    total: number | null;
    pagesFetched: number;
    complete: boolean;
    error?: string;
  }> {
    const items: Array<Record<string, unknown>> = [];
    const seen = new Set<string>();
    let offset = 0;
    let cursor: string | undefined;
    let total: number | null = null;
    let pagesFetched = 0;
    const limit = 100;
    try {
      for (let p = 0; p < maxPages; p++) {
        const args: Record<string, unknown> = { collection, limit, orderBy: "updatedAt", order: "desc" };
        if (cursor) args.cursor = cursor;
        else if (offset > 0) args.offset = offset;
        const raw = await this.rpc("tools/call", { name: "content_list", arguments: args });
        const parsed = this.parseToolJson(raw);
        if (!parsed) {
          return { items, total, pagesFetched, complete: false, error: `content_list(${collection}) returned error or empty` };
        }
        pagesFetched++;
        if (typeof parsed.total === "number") total = parsed.total;
        const pageItems = Array.isArray(parsed.items) ? (parsed.items as Array<Record<string, unknown>>) : [];
        let added = 0;
        for (const it of pageItems) {
          const id = String(it.id || it.slug || "");
          if (!id || seen.has(id)) continue;
          seen.add(id);
          items.push(it);
          added++;
        }
        const nextCursor = typeof parsed.nextCursor === "string" && parsed.nextCursor ? parsed.nextCursor : undefined;
        const hasMore = Boolean(parsed.hasMore) || Boolean(nextCursor) || (total !== null && items.length < total);
        if (added === 0 && hasMore) {
          return { items, total, pagesFetched, complete: false, error: `stalled pagination (0 new items with hasMore=true) on ${collection}` };
        }
        if (!hasMore) {
          return { items, total: total ?? items.length, pagesFetched, complete: total === null || items.length >= total };
        }
        // Parallelize remaining offset-based pages in batches of 4 once page 1 reveals total
        if (p === 0 && !nextCursor && total !== null && pageItems.length > 0 && total > items.length) {
          const remainingPages = Math.min(Math.ceil((total - pageItems.length) / pageItems.length), maxPages - 1);
          const offsets = Array.from({ length: remainingPages }, (_, i) => (i + 1) * pageItems.length);
          for (let bi = 0; bi < offsets.length; bi += 4) {
            const chunk = offsets.slice(bi, bi + 4);
            const batch = await Promise.all(
              chunk.map((off) => this.rpc("tools/call", { name: "content_list", arguments: { collection, limit, orderBy: "updatedAt", order: "desc", offset: off } })),
            );
            for (const bRaw of batch) {
              const bParsed = this.parseToolJson(bRaw);
              if (!bParsed) {
                return { items, total, pagesFetched, complete: false, error: `content_list(${collection}) parallel page failed` };
              }
              pagesFetched++;
              const bItems = Array.isArray(bParsed.items) ? (bParsed.items as Array<Record<string, unknown>>) : [];
              for (const it of bItems) {
                const id = String(it.id || it.slug || "");
                if (!id || seen.has(id)) continue;
                seen.add(id);
                items.push(it);
              }
            }
          }
          return { items, total, pagesFetched, complete: items.length >= total, ...(items.length < total ? { error: `fetched ${items.length} of ${total} on ${collection}` } : {}) };
        }
        if (nextCursor) cursor = nextCursor;
        else offset += pageItems.length;
      }
      return { items, total, pagesFetched, complete: false, error: `reached maxPages (${maxPages}) on ${collection}` };
    } catch (e) {
      return { items, total, pagesFetched, complete: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  async syncSummary() {
    const errors: string[] = [];
    const [siteSummaryRaw, problemsRaw, campsRes, lpRes, pagesRes, productsRes, bundlesRes, offersRes] = await Promise.allSettled([
      this.rpc("tools/call", { name: "zenith-studio__getSiteSummary", arguments: {} }),
      this.rpc("tools/call", { name: "zenith-studio__getCampaignProblems", arguments: {} }),
      this.listCollectionAll("campaigns", 10),
      this.listCollectionAll("landing_pages", 10),
      this.listCollectionAll("pages", 10),
      this.listCollectionAll("products", 10),
      this.listCollectionAll("bundles", 10),
      this.listCollectionAll("offers", 10),
    ]);

    const siteSummary = siteSummaryRaw.status === "fulfilled" ? this.parseToolJson(siteSummaryRaw.value) : null;
    if (!siteSummary) {
      errors.push(siteSummaryRaw.status === "rejected" ? String(siteSummaryRaw.reason) : "getSiteSummary failed");
    }
    const problemsJson = problemsRaw.status === "fulfilled" ? this.parseToolJson(problemsRaw.value) : null;

    const unwrap = (r: PromiseSettledResult<{ items: Array<Record<string, unknown>>; total: number | null; pagesFetched: number; complete: boolean; error?: string }>, name: string) => {
      if (r.status === "rejected") {
        errors.push(`${name}: ${String(r.reason)}`);
        return { items: [] as Array<Record<string, unknown>>, total: null as number | null, pagesFetched: 0, complete: false };
      }
      if (!r.value.complete || r.value.error) {
        errors.push(`${name}: ${r.value.error || "incomplete"}`);
      }
      return r.value;
    };

    const campsCol = unwrap(campsRes, "campaigns");
    const lpCol = unwrap(lpRes, "landing_pages");
    const pagesCol = unwrap(pagesRes, "pages");
    const productsCol = unwrap(productsRes, "products");
    const bundlesCol = unwrap(bundlesRes, "bundles");
    const offersCol = unwrap(offersRes, "offers");

    const nowMs = Date.now();
    const summaryLps = Array.isArray(siteSummary?.landingPages) ? (siteSummary.landingPages as Array<Record<string, unknown>>) : [];
    const summaryCamps = Array.isArray(siteSummary?.campaigns) ? (siteSummary.campaigns as Array<Record<string, unknown>>) : [];
    const summaryLiveNow = Array.isArray(siteSummary?.liveNow) ? (siteSummary.liveNow as Array<Record<string, unknown>>) : null;
    const summaryPendingDrafts = Array.isArray(siteSummary?.pendingDrafts) ? (siteSummary.pendingDrafts as Array<Record<string, unknown>>) : [];

    const campBySlug = new Map<string, Record<string, unknown>>();
    for (const c of campsCol.items) {
      const d = (c.data as Record<string, unknown>) || {};
      campBySlug.set(String(c.slug || c.id), {
        id: c.id,
        slug: c.slug,
        status: c.status,
        startAt: normalizeIsoUtc(String(d.start_at || "")),
        endAt: normalizeIsoUtc(String(d.end_at || "")),
        updatedAt: normalizeIsoUtc(String(c.updated_at || c.updatedAt || "")),
      });
    }
    for (const sc of summaryCamps) {
      const slug = String(sc.slug || sc.id || "");
      const prev = campBySlug.get(slug) || {};
      campBySlug.set(slug, {
        ...prev,
        id: sc.id || prev.id,
        slug,
        title: sc.title,
        publishStatus: sc.publishStatus || prev.status,
        status: sc.publishStatus || prev.status,
        timing: sc.timing || null,
        pendingDraft: Boolean(sc.pendingDraft),
        landingPage: sc.landingPage || null,
        startAt: prev.startAt || null,
        endAt: prev.endAt || null,
      });
    }
    const campaigns = [...campBySlug.values()];
    const activeCampaigns =
      summaryLiveNow
        ? summaryLiveNow.map((ln) => {
            const slug = String(ln.campaign || "");
            const match = campBySlug.get(slug);
            return {
              slug,
              landingPage: ln.landingPage || match?.landingPage || null,
              status: String(match?.status ?? "published"),
              timing: String(match?.timing ?? "running"),
              startAt: match?.startAt ? String(match.startAt) : null,
              endAt: match?.endAt ? String(match.endAt) : null,
              endsAtLabel: ln.endsAt || null,
            };
          }).filter(c => c.slug && isCampaignActiveAt(c, nowMs))
        : campaigns.filter((c) => isCampaignActiveAt(c, nowMs));

    const draftCampaignsInWindow = campaigns.filter((c) => isDraftInWindowAt(c, nowMs));

    const allCollectionItems = [...campsCol.items, ...lpCol.items, ...pagesCol.items, ...productsCol.items, ...bundlesCol.items, ...offersCol.items];
    const newestAt = allCollectionItems.reduce((acc, item) => {
      const u = normalizeIsoUtc(String(item.updated_at || item.updatedAt || "")) || "";
      return u > acc ? u : acc;
    }, "") || null;

    const pageVersions = lpCol.items.map((page) => ({
      id: String(page.id || ""),
      slug: String(page.slug || ""),
      status: String(page.status || ""),
      updatedAt: normalizeIsoUtc(String(page.updated_at || page.updatedAt || "")),
    })).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
    const versionsBySlug = new Map(pageVersions.map(page => [page.slug, page.updatedAt]));
    const landingPagesCount = Math.max(summaryLps.length, lpCol.items.length);
    const expectedLandingPages = summaryLps.length || lpCol.total || lpCol.items.length;
    const publishedLandingPages = summaryLps.length
      ? summaryLps.filter((p) => p.status === "published").length
      : lpCol.items.filter((p) => p.status === "published").length;
    const draftLandingPages = summaryLps.length
      ? summaryLps.filter((p) => p.status === "draft").length
      : lpCol.items.filter((p) => p.status === "draft").length;

    const pagesFetched =
      (siteSummary ? 1 : 0) +
      campsCol.pagesFetched +
      lpCol.pagesFetched +
      pagesCol.pagesFetched +
      productsCol.pagesFetched +
      bundlesCol.pagesFetched +
      offersCol.pagesFetched;
    const connected = Boolean(siteSummary) || lpCol.items.length > 0 || campsCol.items.length > 0;
    const complete = connected && errors.length === 0 && lpCol.items.length >= expectedLandingPages;

    return {
      connected,
      complete,
      pagesFetched,
      expectedCount: expectedLandingPages,
      fetchedCount: lpCol.items.length,
      errors,
      campaignsCount: campaigns.length,
      activeCampaigns,
      draftCampaignsInWindow: draftCampaignsInWindow.map(({ slug, landingPage, status, timing, startAt, endAt }) =>
        ({ slug, landingPage, status, timing, startAt, endAt })),
      landingPagesCount,
      publishedLandingPages,
      draftLandingPages,
      pendingDraftsCount: summaryPendingDrafts.length,
      collections: {
        landing_pages: { fetched: lpCol.items.length, expected: expectedLandingPages, complete: lpCol.complete },
        campaigns: { fetched: campsCol.items.length, expected: campsCol.total, complete: campsCol.complete },
        pages: { fetched: pagesCol.items.length, expected: pagesCol.total, complete: pagesCol.complete },
        products: { fetched: productsCol.items.length, expected: productsCol.total, complete: productsCol.complete },
        bundles: { fetched: bundlesCol.items.length, expected: bundlesCol.total, complete: bundlesCol.complete },
        offers: { fetched: offersCol.items.length, expected: offersCol.total, complete: offersCol.complete },
      },
      recentPages: pageVersions.slice(0, 12),
      pageVersions,
      publishedPagesList: (summaryLps.length ? summaryLps : lpCol.items)
        .filter((p) => String(p.status || "") === "published" && Boolean(p.slug))
        .map((p) => ({
          id: String(p.id || p.slug || ""),
          slug: String(p.slug || ""),
          title: String(p.title || p.slug || ""),
          updatedAt: versionsBySlug.get(String(p.slug || "")) ?? null,
        })),
      campaignProblems: problemsJson,
      newestAt,
    };
  }
}

