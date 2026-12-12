import { assertSameOriginPath } from "../shared/urlGuard.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential, type ServiceId } from "../shared/vault.js";

export interface CloudflareCreds {
  email?: string;
  globalApiKey?: string;
  apiToken?: string;
  defaultAccountId?: string;
}

export type CfProfile = "amare" | "personal";

const CF_API = "https://api.cloudflare.com";

export class CloudflareConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly kv?: KVNamespace,
  ) {}

  private serviceOf(profile: CfProfile): ServiceId {
    return profile === "personal" ? "cloudflare_personal" : "cloudflare_amare";
  }

  private async load(profile: CfProfile): Promise<CloudflareCreds> {
    const cred = await getCredential<CloudflareCreds>(this.db, this.vaultKey, this.serviceOf(profile), this.userId);
    if (!cred?.data) throw new Error(`Connect your personal Cloudflare (${profile}) credentials at /connections.`);
    return cred.data;
  }

  async api(
    profile: CfProfile,
    path: string,
    opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; params?: Record<string, string | number | boolean> } = {},
  ) {
    const creds = await this.load(profile);
    const clean = path.startsWith("/client/v4/") ? path : "/client/v4/" + path.replace(/^\/+/, "");
    const url = new URL(assertSameOriginPath(CF_API, clean, "/client/v4/"));
    if (opts.params) {
      for (const [k, v] of Object.entries(opts.params)) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": "zenith-cloud-mcp/1.0" };
    if (creds.email && creds.globalApiKey) {
      headers["X-Auth-Email"] = creds.email;
      headers["X-Auth-Key"] = creds.globalApiKey;
    } else if (creds.apiToken) {
      headers.Authorization = `Bearer ${creds.apiToken}`;
    } else {
      throw new Error(`Cloudflare (${profile}) missing auth key/token`);
    }
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyStr = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const method = opts.method || "GET";
    const maxAttempts = method === "GET" ? 3 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(url.toString(), { method, headers, body: bodyStr, signal: AbortSignal.timeout(25_000) });
      const raw = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        const ra = Number(res.headers.get("retry-after"));
        const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5_000) : Math.min(400 * Math.pow(2, attempt - 1), 3_000);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      let parsed: Record<string, unknown>;
      try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
      if (!res.ok || parsed.success === false) {
        throw new Error(`Cloudflare (${profile}) HTTP ${res.status}: ${JSON.stringify(parsed.errors || parsed).slice(0, 300)}`);
      }
      return parsed;
    }
    throw new Error(`Cloudflare (${profile}) request failed after retries`);
  }

  async resolveAccountId(profile: CfProfile, accountId?: string): Promise<string> {
    if (accountId) return accountId;
    const creds = await this.load(profile);
    if (creds.defaultAccountId) return creds.defaultAccountId;
    const cacheKey = `cache:cf:acct:${this.userId}:${profile}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey).catch(() => null);
      if (cached) return cached;
    }
    const accts = (await this.api(profile, "/accounts", { params: { per_page: 5 } })) as { result?: Array<{ id: string }> };
    const id = accts.result?.[0]?.id;
    if (!id) throw new Error(`No Cloudflare accounts found for ${profile}`);
    if (this.kv) await this.kv.put(cacheKey, id, { expirationTtl: 86400 }).catch(() => {});
    return id;
  }

  async status() {
    const cacheKey = `cache:cf:status:${this.userId}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { amare: Record<string, unknown>; personal: Record<string, unknown> };
    }
    const [amare, personal] = await Promise.allSettled([
      this.api("amare", "/accounts", { params: { per_page: 10 } }),
      this.api("personal", "/accounts", { params: { per_page: 10 } }),
    ]);
    const fmt = (r: PromiseSettledResult<Record<string, unknown>>) =>
      r.status === "fulfilled"
        ? { ok: true, accounts: ((r.value.result as Array<{ id: string; name: string }>) || []).map((a) => ({ id: a.id, name: a.name })) }
        : { ok: false, error: String(r.reason).slice(0, 160) };
    const out = { amare: fmt(amare), personal: fmt(personal) };
    if (this.kv) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async listZones(profile: CfProfile, name?: string) {
    const cacheKey = `cache:cf:zones:${this.userId}:${profile}:${name || "*"}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { profile: CfProfile; count: number; complete: boolean; zones: Array<{ id: string; name: string; status: string; account: string | undefined }> };
    }
    const zones: Array<{ id: string; name: string; status: string; account?: { id?: string; name?: string } }> = [];
    const first = (await this.api(profile, "/zones", { params: { page: 1, per_page: 50, ...(name ? { name } : {}) } })) as {
      result?: Array<{ id: string; name: string; status: string; account?: { id?: string; name?: string } }>;
      result_info?: { total_pages?: number };
    };
    if (Array.isArray(first.result)) zones.push(...first.result);
    const totalPages = Math.max(1, Number(first.result_info?.total_pages || 1));
    const maxPage = Math.min(totalPages, 20);
    for (let start = 2; start <= maxPage; start += 5) {
      const batch = Array.from({ length: Math.min(5, maxPage - start + 1) }, (_, idx) => start + idx);
      const pages = await Promise.all(
        batch.map((p) =>
          this.api(profile, "/zones", { params: { page: p, per_page: 50, ...(name ? { name } : {}) } }) as Promise<{
            result?: Array<{ id: string; name: string; status: string; account?: { id?: string; name?: string } }>;
          }>,
        ),
      );
      for (const res of pages) {
        if (Array.isArray(res.result)) zones.push(...res.result);
      }
    }
    const out = {
      profile,
      count: zones.length,
      complete: maxPage >= totalPages,
      zones: zones.map((z) => ({ id: z.id, name: z.name, status: z.status, account: z.account?.name })),
    };
    if (this.kv && out.complete) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 300 }).catch(() => {});
    return out;
  }

  async listWorkers(profile: CfProfile, accountId?: string) {
    const aid = await this.resolveAccountId(profile, accountId);
    const cacheKey = `cache:cf:workers:${this.userId}:${profile}:${aid}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { profile: CfProfile; accountId: string; count: number; complete: boolean; workers: Array<{ id: string; modified: string | undefined; compat: string | undefined }> };
    }
    const workers: Array<{ id: string; modified_on?: string; compatibility_date?: string }> = [];
    let page = 1;
    let totalPages = 1;
    while (page <= totalPages && page <= 20) {
      const res = (await this.api(profile, `/accounts/${aid}/workers/scripts`, { params: { page, per_page: 100 } })) as {
        result?: Array<{ id: string; modified_on?: string; compatibility_date?: string }>;
        result_info?: { total_pages?: number };
      };
      if (Array.isArray(res.result)) workers.push(...res.result);
      totalPages = Math.max(1, Number(res.result_info?.total_pages || 1));
      if (!res.result_info?.total_pages) break;
      page++;
    }
    const out = {
      profile,
      accountId: aid,
      count: workers.length,
      complete: page > totalPages || totalPages === 1,
      workers: workers.map((w) => ({ id: w.id, modified: w.modified_on, compat: w.compatibility_date })),
    };
    if (this.kv && out.complete) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async queryD1(profile: CfProfile, databaseId: string, sql: string, params?: unknown[], accountId?: string) {
    const aid = await this.resolveAccountId(profile, accountId);
    const res = await this.api(profile, `/accounts/${aid}/d1/database/${encodeURIComponent(databaseId)}/query`, {
      method: "POST",
      body: { sql, ...(params?.length ? { params } : {}) },
    });
    return { profile, accountId: aid, databaseId, result: res.result };
  }

  async purgeCache(profile: CfProfile, zoneId: string, opts: { files?: string[]; prefixes?: string[]; tags?: string[]; purgeEverything?: boolean }) {
    const body = opts.purgeEverything
      ? { purge_everything: true }
      : {
          ...(opts.files?.length ? { files: opts.files } : {}),
          ...(opts.prefixes?.length ? { prefixes: opts.prefixes } : {}),
          ...(opts.tags?.length ? { tags: opts.tags } : {}),
        };
    return this.api(profile, `/zones/${encodeURIComponent(zoneId)}/purge_cache`, { method: "POST", body });
  }
}

