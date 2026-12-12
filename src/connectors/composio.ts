type AccountsResult = {
  count: number;
  complete?: boolean;
  accounts: Array<{ id: unknown; toolkit: string | undefined; status: unknown; userId: unknown; updatedAt: unknown }>;
};
const COMPOSIO_L1_FRESH_MS = 180_000;
const COMPOSIO_L1_STALE_MS = 900_000;
const isolateAccountsCache = new Map<string, { freshUntilMs: number; staleUntilMs: number; value: AccountsResult }>();
const inflightAccounts = new Map<string, Promise<AccountsResult>>();

export class ComposioConnector {
  constructor(
    private readonly apiKey: string | undefined,
    private readonly kv?: KVNamespace,
  ) {}

  private assertKey(): string {
    if (!this.apiKey) throw new Error("COMPOSIO_API_KEY secret is not set on this Worker");
    return this.apiKey;
  }

  private async req(path: string, opts: { method?: string; body?: unknown } = {}) {
    const key = this.assertKey();
    const method = (opts.method || "GET").toUpperCase();
    // Never retry non-idempotent POST/PUT/PATCH/DELETE writes on network errors or 5xx to prevent duplicate side effects (e.g. duplicate Gmail sends)
    const isSafeRead = method === "GET" || method === "HEAD";
    const maxAttempts = isSafeRead ? 3 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let res: Response;
      try {
        res = await fetch(`https://backend.composio.dev${path}`, {
          method,
          headers: {
            "x-api-key": key,
            Accept: "application/json",
            ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
          signal: AbortSignal.timeout(25_000),
        });
      } catch (err) {
        if (isSafeRead && attempt < maxAttempts) {
          const jitter = 0.5 + Math.random() * 0.5;
          await new Promise((r) => setTimeout(r, Math.round(Math.min(350 * Math.pow(2, attempt - 1), 3_000) * jitter)));
          continue;
        }
        throw err;
      }
      const raw = await res.text();
      if (isSafeRead && (res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        const ra = Number(res.headers.get("retry-after"));
        const jitter = 0.5 + Math.random() * 0.5;
        const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5_000) : Math.round(Math.min(300 * Math.pow(2, attempt - 1), 3_000) * jitter);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) throw new Error(`Composio HTTP ${res.status}: ${raw.slice(0, 300)}`);
      return raw ? JSON.parse(raw) : null;
    }
    throw new Error("Composio request failed after retries");
  }

  async listConnectedAccounts(toolkitSlug?: string, userId?: string, opts: { bypassCache?: boolean; waitUntil?: (p: Promise<unknown>) => void } = {}) {
    const keyScope = this.apiKey ? this.apiKey.slice(-8) : "nokey";
    const cacheKey = JSON.stringify([keyScope, toolkitSlug ?? null, userId ?? null]);
    const kvKey = `cache:composio:accts:${cacheKey}`;
    const fetchAndStore = (): Promise<AccountsResult> => {
      const pending = inflightAccounts.get(cacheKey);
      if (pending) return pending;
      const promise = (async (): Promise<AccountsResult> => {
        const allItems: Array<Record<string, unknown>> = [];
        let cursor: string | undefined;
        let complete = true;
        for (let page = 0; page < 30; page++) {
          const qs = new URLSearchParams({ limit: "100" });
          if (toolkitSlug) qs.set("toolkit_slugs", toolkitSlug);
          if (userId) qs.set("user_ids", userId);
          if (cursor) qs.set("cursor", cursor);
          const data = (await this.req(`/api/v3/connected_accounts?${qs.toString()}`)) as { items?: Array<Record<string, unknown>>; next_cursor?: string | null };
          if (Array.isArray(data?.items)) allItems.push(...data.items);
          if (!data?.next_cursor || (data.items?.length ?? 0) === 0) break;
          cursor = data.next_cursor;
          if (page === 29) complete = false;
        }
        const out: AccountsResult = {
          count: allItems.length,
          complete,
          accounts: allItems.map((a) => ({
            id: a.id,
            toolkit: (a.toolkit as { slug?: string } | undefined)?.slug,
            status: a.status,
            userId: a.user_id,
            updatedAt: a.updated_at,
          })),
        };
        // Only cache complete account directories so truncated pages never poison sync or selection
        if (complete) {
          const nowDone = Date.now();
          if (isolateAccountsCache.size >= 128) {
            const oldest = isolateAccountsCache.keys().next().value;
            if (oldest !== undefined) isolateAccountsCache.delete(oldest);
          }
          isolateAccountsCache.set(cacheKey, {
            freshUntilMs: nowDone + COMPOSIO_L1_FRESH_MS,
            staleUntilMs: nowDone + COMPOSIO_L1_STALE_MS,
            value: out,
          });
          if (this.kv) {
            const putP = this.kv.put(kvKey, JSON.stringify(out), { expirationTtl: 600 }).catch(() => {});
            if (opts.waitUntil) opts.waitUntil(putP);
            else await putP;
          }
        }
        return out;
      })().finally(() => {
        if (inflightAccounts.get(cacheKey) === promise) inflightAccounts.delete(cacheKey);
      });
      inflightAccounts.set(cacheKey, promise);
      return promise;
    };

    if (!opts.bypassCache) {
      const hit = isolateAccountsCache.get(cacheKey);
      const nowMs = Date.now();
      if (hit && hit.freshUntilMs > nowMs) return hit.value;
      if (hit && hit.staleUntilMs > nowMs) {
        if (opts.waitUntil) {
          opts.waitUntil(fetchAndStore().catch(() => {}));
          return hit.value;
        }
      }
      if (this.kv) {
        const kvHit = (await this.kv.get(kvKey, "json").catch(() => null)) as AccountsResult | null;
        if (kvHit && Array.isArray(kvHit.accounts) && kvHit.complete !== false) {
          isolateAccountsCache.set(cacheKey, {
            freshUntilMs: nowMs + COMPOSIO_L1_FRESH_MS,
            staleUntilMs: nowMs + COMPOSIO_L1_STALE_MS,
            value: kvHit,
          });
          return kvHit;
        }
      }
    }
    return fetchAndStore();
  }

  async searchTools(args: { toolkit?: string; search?: string; limit?: number }) {
    const qs = new URLSearchParams({ limit: String(Math.min(args.limit ?? 30, 100)) });
    if (args.toolkit) qs.set("toolkit_slug", args.toolkit);
    if (args.search) qs.set("search", args.search);
    const data = (await this.req(`/api/v3/tools?${qs.toString()}`)) as { items?: Array<Record<string, unknown>> };
    return {
      count: data.items?.length ?? 0,
      tools: (data.items || []).map((t) => ({
        slug: t.slug,
        name: t.name,
        description: String(t.description || "").slice(0, 220),
        toolkit: (t.toolkit as { slug?: string } | undefined)?.slug,
      })),
    };
  }

  async executeTool(args: { toolSlug: string; connectedAccountId?: string; userId?: string; arguments?: Record<string, unknown> }) {
    const res = (await this.req(`/api/v3/tools/execute/${encodeURIComponent(args.toolSlug)}`, {
      method: "POST",
      body: {
        ...(args.connectedAccountId ? { connected_account_id: args.connectedAccountId } : {}),
        ...(args.userId ? { user_id: args.userId } : {}),
        arguments: args.arguments || {},
      },
    })) as Record<string, unknown> | null;
    if (res && res.successful === false) {
      const errMsg = typeof res.error === "string" && res.error ? res.error : JSON.stringify(res.error || res).slice(0, 300);
      throw new Error(`Composio tool ${args.toolSlug} failed: ${errMsg}`);
    }
    return res;
  }

  async proxyExecute(args: { connectedAccountId: string; endpoint: string; method?: string; body?: unknown; parameters?: Array<{ name: string; value: string; in: "header" | "query" }> }) {
    const res = (await this.req("/api/v3/tools/execute/proxy", {
      method: "POST",
      body: {
        connected_account_id: args.connectedAccountId,
        endpoint: args.endpoint,
        method: (args.method || "GET").toUpperCase(),
        ...(args.body !== undefined ? { body: args.body } : {}),
        ...(args.parameters ? { parameters: args.parameters } : {}),
      },
    })) as { successful?: boolean; error?: unknown; status?: number; statusCode?: number; data?: { error?: unknown } } | null;
    if (res && res.successful === false) {
      const errMsg = typeof res.error === "string" && res.error ? res.error : JSON.stringify(res.error || res).slice(0, 300);
      throw new Error(`Composio proxy failed (${args.endpoint}): ${errMsg}`);
    }
    const upstreamStatus = typeof res?.status === "number" ? res.status : typeof res?.statusCode === "number" ? res.statusCode : 200;
    if (upstreamStatus >= 400) {
      const detail = res?.data?.error ? JSON.stringify(res.data.error).slice(0, 260) : JSON.stringify(res).slice(0, 260);
      throw new Error(`Composio proxy upstream HTTP ${upstreamStatus} (${args.endpoint}): ${detail}`);
    }
    return res;
  }

  async findManagedAuthConfigId(toolkitSlug: string): Promise<string | null> {
    const qs = new URLSearchParams({ toolkit_slug: toolkitSlug, limit: "25" });
    const data = (await this.req(`/api/v3/auth_configs?${qs.toString()}`)) as {
      items?: Array<{ id?: string; status?: string; is_composio_managed?: boolean; auth_scheme?: string; toolkit?: { slug?: string } }>;
    };
    const items = (data?.items || []).filter(
      (item) => item?.id && item.status === "ENABLED" && item.toolkit?.slug === toolkitSlug,
    );
    const preferred = items.find((i) => i.is_composio_managed) || items[0];
    return preferred?.id || null;
  }

  async createConnectLink(args: { authConfigId: string; userId: string; callbackUrl: string }): Promise<{
    redirectUrl: string;
    connectedAccountId: string;
    expiresAt?: string;
  }> {
    const res = (await this.req("/api/v3/connected_accounts/link", {
      method: "POST",
      body: {
        auth_config_id: args.authConfigId,
        user_id: args.userId,
        callback_url: args.callbackUrl,
      },
    })) as { redirect_url?: string; connected_account_id?: string; expires_at?: string } | null;
    if (!res?.redirect_url || !res?.connected_account_id) {
      throw new Error("Hosted Google sign-in link failed to initialize");
    }
    return {
      redirectUrl: res.redirect_url,
      connectedAccountId: res.connected_account_id,
      expiresAt: res.expires_at,
    };
  }

  async getConnectedAccount(connectedAccountId: string): Promise<{
    id?: string;
    status?: string;
    user_id?: string;
    toolkit?: { slug?: string };
    state?: { val?: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string } };
  } | null> {
    return (await this.req(`/api/v3/connected_accounts/${encodeURIComponent(connectedAccountId)}`)) as {
      id?: string;
      status?: string;
      user_id?: string;
      toolkit?: { slug?: string };
      state?: { val?: { access_token?: string; refresh_token?: string; expires_in?: number; scope?: string } };
    } | null;
  }
}

