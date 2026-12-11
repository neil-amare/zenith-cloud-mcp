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
    const res = await fetch(url.toString(), { method: opts.method || "GET", headers, body: bodyStr, signal: AbortSignal.timeout(25_000) });
    const raw = await res.text();
    let parsed: Record<string, unknown>;
    try { parsed = JSON.parse(raw); } catch { parsed = { raw }; }
    if (!res.ok || parsed.success === false) {
      throw new Error(`Cloudflare (${profile}) HTTP ${res.status}: ${JSON.stringify(parsed.errors || parsed).slice(0, 300)}`);
    }
    return parsed;
  }

  async resolveAccountId(profile: CfProfile, accountId?: string): Promise<string> {
    if (accountId) return accountId;
    const creds = await this.load(profile);
    if (creds.defaultAccountId) return creds.defaultAccountId;
    const accts = (await this.api(profile, "/accounts", { params: { per_page: 5 } })) as { result?: Array<{ id: string }> };
    const id = accts.result?.[0]?.id;
    if (!id) throw new Error(`No Cloudflare accounts found for ${profile}`);
    return id;
  }

  async status() {
    const [amare, personal] = await Promise.allSettled([
      this.api("amare", "/accounts", { params: { per_page: 10 } }),
      this.api("personal", "/accounts", { params: { per_page: 10 } }),
    ]);
    const fmt = (r: PromiseSettledResult<Record<string, unknown>>) =>
      r.status === "fulfilled"
        ? { ok: true, accounts: ((r.value.result as Array<{ id: string; name: string }>) || []).map((a) => ({ id: a.id, name: a.name })) }
        : { ok: false, error: String(r.reason).slice(0, 160) };
    return { amare: fmt(amare), personal: fmt(personal) };
  }

  async listZones(profile: CfProfile, name?: string) {
    const res = (await this.api(profile, "/zones", { params: { per_page: 50, ...(name ? { name } : {}) } })) as {
      result?: Array<{ id: string; name: string; status: string; account?: { id?: string; name?: string } }>;
    };
    return {
      profile,
      count: res.result?.length ?? 0,
      zones: (res.result || []).map((z) => ({ id: z.id, name: z.name, status: z.status, account: z.account?.name })),
    };
  }

  async listWorkers(profile: CfProfile, accountId?: string) {
    const aid = await this.resolveAccountId(profile, accountId);
    const res = (await this.api(profile, `/accounts/${aid}/workers/scripts`)) as {
      result?: Array<{ id: string; modified_on?: string; compatibility_date?: string }>;
    };
    return {
      profile,
      accountId: aid,
      count: res.result?.length ?? 0,
      workers: (res.result || []).map((w) => ({ id: w.id, modified: w.modified_on, compat: w.compatibility_date })),
    };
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

