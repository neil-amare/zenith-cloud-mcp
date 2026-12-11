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
  ) {}

  async api(
    path: string,
    opts: { method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; body?: unknown; params?: Record<string, string | number> } = {},
  ) {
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
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyStr = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const res = await fetch(url.toString(), { method: opts.method || "GET", headers, body: bodyStr, signal: AbortSignal.timeout(25_000) });
    const raw = await res.text();
    if (!res.ok) throw new Error(`GitHub HTTP ${res.status}: ${raw.slice(0, 300)}`);
    return raw ? JSON.parse(raw) : { ok: true, status: res.status };
  }

  async status() {
    const user = (await this.api("/user")) as { login?: string; name?: string; email?: string };
    return { ok: true, login: user.login, name: user.name, email: user.email };
  }

  async listRepos(perPage = 30) {
    const repos = (await this.api("/user/repos", { params: { sort: "updated", per_page: Math.min(perPage, 100) } })) as Array<{
      full_name: string;
      private: boolean;
      default_branch: string;
      pushed_at: string;
      html_url: string;
    }>;
    return {
      count: repos.length,
      repos: repos.map((r) => ({ name: r.full_name, private: r.private, branch: r.default_branch, pushed: r.pushed_at, url: r.html_url })),
    };
  }

  async listPrs(repo: string, state: "open" | "closed" | "all" = "open") {
    const prs = (await this.api(`/repos/${repo}/pulls`, { params: { state, per_page: 30 } })) as Array<{
      number: number;
      title: string;
      state: string;
      user?: { login?: string };
      head?: { ref?: string };
      updated_at: string;
      html_url: string;
    }>;
    return {
      repo,
      count: prs.length,
      prs: prs.map((p) => ({ number: p.number, title: p.title, state: p.state, author: p.user?.login, head: p.head?.ref, updated: p.updated_at, url: p.html_url })),
    };
  }
}

