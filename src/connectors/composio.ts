export class ComposioConnector {
  constructor(private readonly apiKey: string | undefined) {}

  private assertKey(): string {
    if (!this.apiKey) throw new Error("COMPOSIO_API_KEY secret is not set on this Worker");
    return this.apiKey;
  }

  private async req(path: string, opts: { method?: string; body?: unknown } = {}) {
    const key = this.assertKey();
    const res = await fetch(`https://backend.composio.dev${path}`, {
      method: opts.method || "GET",
      headers: {
        "x-api-key": key,
        Accept: "application/json",
        ...(opts.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: AbortSignal.timeout(25_000),
    });
    const raw = await res.text();
    if (!res.ok) throw new Error(`Composio HTTP ${res.status}: ${raw.slice(0, 300)}`);
    return raw ? JSON.parse(raw) : null;
  }

  async listConnectedAccounts(toolkitSlug?: string, userId?: string) {
    const qs = new URLSearchParams({ limit: "100" });
    if (toolkitSlug) qs.set("toolkit_slugs", toolkitSlug);
    if (userId) qs.set("user_ids", userId);
    const data = (await this.req(`/api/v3/connected_accounts?${qs.toString()}`)) as { items?: Array<Record<string, unknown>> };
    return {
      count: data.items?.length ?? 0,
      accounts: (data.items || []).map((a) => ({
        id: a.id,
        toolkit: (a.toolkit as { slug?: string } | undefined)?.slug,
        status: a.status,
        userId: a.user_id,
        updatedAt: a.updated_at,
      })),
    };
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
}

