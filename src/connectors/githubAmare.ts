import { assertSameOriginPath } from "../shared/urlGuard.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { getCredential } from "../shared/vault.js";

export interface GitHubCreds {
  token: string;
  username?: string;
}

const GH_API = "https://api.github.com";

export class GitHubAmareConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly kv?: KVNamespace,
  ) {}

  async api(
    path: string,
    opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; params?: Record<string, string | number> } = {},
  ) {
    return (await this.apiWithMeta(path, opts)).data;
  }

  private async apiWithMeta(
    path: string,
    opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; params?: Record<string, string | number>; etagKey?: string } = {},
  ): Promise<{ data: unknown; headers: Headers; notModified: boolean; lastPage: number | null }> {
    const cred = await getCredential<GitHubCreds>(this.db, this.vaultKey, "github_amare", this.userId);
    if (!cred?.data.token) throw new Error("Connect your personal GitHub PAT at /connections to use GitHub tools.");
    const url = new URL(assertSameOriginPath(GH_API, path));
    if (opts.params) {
      for (const [k, v] of Object.entries(opts.params)) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = {
      Authorization: `Bearer ${cred.data.token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "zenith-cloud-mcp/1.0",
    };
    const method = opts.method || "GET";
    const scopedEtagKey = opts.etagKey ? `${opts.etagKey}:${this.userId}` : undefined;
    let cachedEtag: { etag: string; data: unknown; lastPage?: number | null } | null = null;
    if (method === "GET" && scopedEtagKey && this.kv) {
      cachedEtag = (await this.kv.get(scopedEtagKey, "json").catch(() => null)) as { etag: string; data: unknown; lastPage?: number | null } | null;
      if (cachedEtag?.etag) headers["If-None-Match"] = cachedEtag.etag;
    }
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyStr = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const maxAttempts = method === "GET" ? 3 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(url.toString(), { method, headers, body: bodyStr, signal: AbortSignal.timeout(25_000) });
      if (res.status === 304 && cachedEtag) {
        const parsedLast = this.parseLastPage(res.headers.get("link")) ?? cachedEtag.lastPage ?? null;
        return { data: cachedEtag.data, headers: res.headers, notModified: true, lastPage: parsedLast };
      }
      const raw = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        const ra = Number(res.headers.get("retry-after"));
        const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5_000) : Math.min(400 * Math.pow(2, attempt - 1), 3_000);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) throw new Error(`GitHub HTTP ${res.status}: ${raw.slice(0, 300)}`);
      const data = raw ? JSON.parse(raw) : { ok: true, status: res.status };
      const etag = res.headers.get("etag");
      const lastPage = this.parseLastPage(res.headers.get("link"));
      if (method === "GET" && scopedEtagKey && etag && this.kv) {
        await this.kv.put(scopedEtagKey, JSON.stringify({ etag, data, lastPage }), { expirationTtl: 600 }).catch(() => {});
      }
      return { data, headers: res.headers, notModified: false, lastPage };
    }
    throw new Error("GitHub request failed after retries");
  }

  private parseLastPage(linkHeader: string | null): number | null {
    if (!linkHeader) return null;
    const m = linkHeader.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
    return m ? Number(m[1]) : null;
  }

  async status() {
    const cacheKey = `cache:gh:status:${this.userId}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { ok: boolean; login: string | undefined; name: string | undefined; email: string | undefined };
    }
    const user = (await this.api("/user")) as { login?: string; name?: string; email?: string };
    const out = { ok: true, login: user.login, name: user.name, email: user.email };
    if (this.kv) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async listRepos(perPage = 100) {
    const step = Math.min(Math.max(perPage, 1), 100);
    type GhRepo = { full_name: string; private: boolean; default_branch: string; pushed_at: string; html_url: string };
    const first = await this.apiWithMeta("/user/repos", {
      params: { sort: "updated", per_page: step, page: 1 },
      etagKey: `cache:gh:etag:repos:${step}:1`,
    });
    const repos: GhRepo[] = Array.isArray(first.data) ? [...(first.data as GhRepo[])] : [];
    let complete = repos.length < step;
    if (!complete) {
      const lastPage = Math.min(first.lastPage ?? 10, 10);
      for (let start = 2; start <= lastPage; start += 5) {
        const nums = Array.from({ length: Math.min(5, lastPage - start + 1) }, (_, i) => start + i);
        const pages = await Promise.all(
          nums.map((p) => this.api("/user/repos", { params: { sort: "updated", per_page: step, page: p } }) as Promise<GhRepo[]>),
        );
        let sawShort = false;
        let allArrays = true;
        for (const batch of pages) {
          if (Array.isArray(batch)) repos.push(...batch);
          else allArrays = false;
          if (Array.isArray(batch) && batch.length < step) sawShort = true;
        }
        if (sawShort || start + 4 >= lastPage) {
          complete = allArrays && (sawShort || (first.lastPage !== null && first.lastPage <= 10));
          break;
        }
      }
    }
    return {
      count: repos.length,
      complete,
      repos: repos.map((r) => ({ name: r.full_name, private: r.private, branch: r.default_branch, pushed: r.pushed_at, url: r.html_url })),
    };
  }

  async listPrs(repo: string, state: "open" | "closed" | "all" = "open") {
    type GhPr = { number: number; title: string; state: string; user?: { login?: string }; head?: { ref?: string }; updated_at: string; html_url: string };
    const first = await this.apiWithMeta(`/repos/${repo}/pulls`, {
      params: { state, per_page: 100, page: 1 },
      etagKey: `cache:gh:etag:prs:${repo}:${state}:1`,
    });
    const prs: GhPr[] = Array.isArray(first.data) ? [...(first.data as GhPr[])] : [];
    let complete = prs.length < 100;
    if (!complete) {
      const lastPage = Math.min(first.lastPage ?? 10, 10);
      for (let start = 2; start <= lastPage; start += 5) {
        const nums = Array.from({ length: Math.min(5, lastPage - start + 1) }, (_, i) => start + i);
        const pages = await Promise.all(
          nums.map((p) => this.api(`/repos/${repo}/pulls`, { params: { state, per_page: 100, page: p } }) as Promise<GhPr[]>),
        );
        let sawShort = false;
        let allArrays = true;
        for (const batch of pages) {
          if (Array.isArray(batch)) prs.push(...batch);
          else allArrays = false;
          if (Array.isArray(batch) && batch.length < 100) sawShort = true;
        }
        if (sawShort || start + 4 >= lastPage) {
          complete = allArrays && (sawShort || (first.lastPage !== null && first.lastPage <= 10));
          break;
        }
      }
    }
    return {
      repo,
      count: prs.length,
      complete,
      prs: prs.map((p) => ({ number: p.number, title: p.title, state: p.state, author: p.user?.login, head: p.head?.ref, updated: p.updated_at, url: p.html_url })),
    };
  }
}

