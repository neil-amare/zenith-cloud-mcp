import { HUMAN_UA } from "../shared/human.js";
import { normalizeIsoUtc } from "../shared/intelligence.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { resolveCredentialForActor, type StoredCredential } from "../shared/vault.js";

export interface WordPressCreds {
  baseUrl?: string;
  username: string;
  password: string;
}

function cleanRoute(route: string): string {
  const trimmed = route.trim();
  if (!trimmed || trimmed.includes("..") || trimmed.includes("://")) {
    throw new Error("Invalid WordPress REST route");
  }
  return trimmed.startsWith("/") ? trimmed : "/" + trimmed;
}

const HTML_BLOCK_PREFIX =
  /^\s*(?:<!--[\s\S]*?-->|<style\b[\s\S]*?<\/style\s*>|<script\b[\s\S]*?<\/script\s*>)/i;

function parseMaybePrefixedJson(raw: string): { data: unknown; repairedPrefix: boolean } {
  if (!raw.trim()) return { data: null, repairedPrefix: false };
  try {
    return { data: JSON.parse(raw), repairedPrefix: false };
  } catch {
    let rest = raw;
    let repairedPrefix = false;
    while (true) {
      const m = rest.match(HTML_BLOCK_PREFIX);
      if (!m) break;
      rest = rest.slice(m[0].length);
      repairedPrefix = true;
    }
    if (repairedPrefix) {
      return { data: JSON.parse(rest.trimStart()), repairedPrefix: true };
    }
    return { data: { rawText: raw.slice(0, 4000) }, repairedPrefix: false };
  }
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export class WordPressConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly defaultBaseUrl: string,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly authPortalUrl = "",
    private readonly kv?: KVNamespace,
  ) {}

  private async loadCreds(mode: "read" | "write" = "read"): Promise<StoredCredential<WordPressCreds> | null> {
    return resolveCredentialForActor<WordPressCreds>(this.db, this.vaultKey, "wordpress", this.userId, mode);
  }

  async request(
    path: string,
    opts: {
      method?: string;
      params?: Record<string, string | number | boolean | undefined>;
      body?: unknown;
      auth?: boolean;
      extraHeaders?: Record<string, string>;
    } = {},
  ): Promise<{ status: number; headers: Headers; data: unknown; repairedPrefix: boolean; baseUrl: string; authUsed: boolean }> {
    const reqMethod = (opts.method || "GET").toUpperCase();
    const isWrite = reqMethod !== "GET" && reqMethod !== "HEAD" && reqMethod !== "OPTIONS";
    const creds = await this.loadCreds(isWrite ? "write" : "read");
    if (isWrite && !creds) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw new Error(`Connect your personal WordPress Application Password at ${portal} to make WordPress writes under your own name.`);
    }
    const baseUrl = (creds?.data.baseUrl || this.defaultBaseUrl).replace(/\/+$/, "");
    const route = path === "/" ? "" : cleanRoute(path);
    const url = new URL(baseUrl + "/wp-json" + route);
    if (opts.params) {
      for (const [k, v] of Object.entries(opts.params)) {
        if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
      }
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": HUMAN_UA,
      ...(opts.extraHeaders || {}),
    };
    let authUsed = false;
    if (opts.auth !== false && creds?.data.username && creds?.data.password) {
      headers.Authorization = "Basic " + btoa(`${creds.data.username}:${creds.data.password}`);
      authUsed = true;
    }
    const method = (opts.method || "GET").toUpperCase();
    let bodyPayload: BodyInit | undefined;
    if (opts.body instanceof Uint8Array) {
      bodyPayload = opts.body as unknown as BodyInit;
    } else if (opts.body !== undefined) {
      headers["Content-Type"] = headers["Content-Type"] || "application/json";
      bodyPayload = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const retryable = method === "GET" || method === "HEAD";
    const maxAttempts = retryable ? 3 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(url.toString(), { method, headers, body: bodyPayload, signal: AbortSignal.timeout(25_000) });
      const raw = await res.text();
      if ((res.status === 429 || res.status >= 500) && attempt < maxAttempts) {
        const ra = Number(res.headers.get("retry-after"));
        const waitMs = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5_000) : Math.min(400 * Math.pow(2, attempt - 1), 3_000);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      const parsed = parseMaybePrefixedJson(raw);
      if (!res.ok) {
        throw new Error(`WordPress HTTP ${res.status}: ${JSON.stringify(parsed.data).slice(0, 320)}`);
      }
      return { status: res.status, headers: res.headers, data: parsed.data, repairedPrefix: parsed.repairedPrefix, baseUrl, authUsed };
    }
    throw new Error("WordPress request failed after retries");
  }

  async status() {
    const cacheKey = `cache:wp:status:${this.userId}`;
    if (this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as Record<string, unknown>;
    }
    const creds = await this.loadCreds();
    const root = await this.request("/", { auth: false });
    const d = (root.data || {}) as Record<string, unknown>;
    let authVerified = false;
    let user: Record<string, unknown> | null = null;
    if (creds?.data.username && creds?.data.password) {
      try {
        const me = await this.request("/wp/v2/users/me", { auth: true });
        const md = me.data as Record<string, unknown>;
        authVerified = true;
        user = { id: md.id, slug: md.slug, name: md.name, roles: md.roles };
      } catch {
        authVerified = false;
      }
    }
    const out = {
      ok: true,
      baseUrl: root.baseUrl,
      name: d.name,
      description: d.description,
      siteUrl: d.url,
      home: d.home,
      namespaces: Array.isArray(d.namespaces) ? d.namespaces : [],
      routeCount: d.routes && typeof d.routes === "object" ? Object.keys(d.routes as object).length : 0,
      authConfigured: Boolean(creds),
      authVerified,
      user,
      writesEnabled: true,
      repairedPrefix: root.repairedPrefix,
    };
    if (this.kv) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async listTypes() {
    const res = await this.request("/wp/v2/types");
    const raw = (res.data || {}) as Record<string, Record<string, unknown>>;
    return {
      types: Object.entries(raw).map(([key, t]) => ({
        key,
        name: t.name,
        slug: t.slug,
        restBase: t.rest_base,
        restNamespace: t.rest_namespace,
        hierarchical: t.hierarchical,
        taxonomies: t.taxonomies,
      })),
    };
  }

  async listTaxonomies() {
    const res = await this.request("/wp/v2/taxonomies");
    return { taxonomies: res.data };
  }

  async listTerms(args: { taxonomy: string; search?: string; slug?: string; page?: number; perPage?: number }) {
    const res = await this.request(`/wp/v2/${args.taxonomy}`, {
      params: { search: args.search, slug: args.slug, page: args.page ?? 1, per_page: Math.min(args.perPage ?? 50, 100) },
    });
    return { total: Number(res.headers.get("x-wp-total") || 0), terms: res.data };
  }

  async listContent(args: { type?: string; search?: string; slug?: string; page?: number; perPage?: number; status?: string; orderby?: string; order?: "asc" | "desc"; modifiedAfter?: string }) {
    const restBase = args.type || "pages";
    const res = await this.request(`/wp/v2/${restBase}`, {
      auth: true,
      params: {
        search: args.search,
        slug: args.slug,
        page: args.page ?? 1,
        per_page: Math.min(Math.max(args.perPage ?? 20, 1), 100),
        status: args.status,
        ...(args.orderby ? { orderby: args.orderby } : {}),
        ...(args.order ? { order: args.order } : {}),
        ...(args.modifiedAfter ? { modified_after: args.modifiedAfter } : {}),
        _fields: "id,slug,status,link,title,modified,modified_gmt,date,date_gmt,template",
      },
    });
    const rows = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
    return {
      total: Number(res.headers.get("x-wp-total") || rows.length),
      totalPages: Number(res.headers.get("x-wp-totalpages") || 1),
      page: args.page ?? 1,
      repairedPrefix: res.repairedPrefix,
      items: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        status: r.status,
        link: r.link,
        title: typeof r.title === "object" && r.title ? (r.title as { rendered?: string }).rendered : r.title,
        modified: normalizeIsoUtc(String(r.modified_gmt || ""), 0) || normalizeIsoUtc(String(r.modified || ""), 8) || r.modified,
        date: normalizeIsoUtc(String(r.date_gmt || ""), 0) || normalizeIsoUtc(String(r.date || ""), 8) || r.date,
        template: r.template,
      })),
    };
  }

  async getContent(args: { type?: string; id?: number; slug?: string; maxContentChars?: number; context?: "view" | "edit" }) {
    const restBase = args.type || "pages";
    let record: Record<string, unknown> | null = null;
    let repairedPrefix = false;
    if (args.id !== undefined) {
      const res = await this.request(`/wp/v2/${restBase}/${args.id}`, { params: args.context ? { context: args.context } : undefined });
      record = res.data as Record<string, unknown>;
      repairedPrefix = res.repairedPrefix;
    } else if (args.slug) {
      const res = await this.request(`/wp/v2/${restBase}`, { params: { slug: args.slug, per_page: 5, ...(args.context ? { context: args.context } : {}) } });
      const rows = Array.isArray(res.data) ? (res.data as Record<string, unknown>[]) : [];
      record = rows[0] ?? null;
      repairedPrefix = res.repairedPrefix;
    } else {
      throw new Error("Provide either id or slug");
    }
    if (!record) return { found: false };
    const html = (record.content as { rendered?: string; raw?: string } | undefined)?.raw || (record.content as { rendered?: string } | undefined)?.rendered || "";
    const maxChars = Math.min(Math.max(args.maxContentChars ?? 16_000, 500), 100_000);
    return {
      found: true,
      id: record.id,
      slug: record.slug,
      status: record.status,
      link: record.link,
      title: (record.title as { rendered?: string } | undefined)?.rendered || "",
      modified: record.modified,
      meta: record.meta,
      text: stripHtml(html).slice(0, maxChars),
      html: html.slice(0, maxChars),
      truncated: html.length > maxChars,
      repairedPrefix,
    };
  }

  async createContent(args: { type?: string; payload: Record<string, unknown> }) {
    const restBase = args.type || "pages";
    const res = await this.request(`/wp/v2/${restBase}`, { method: "POST", body: args.payload });
    return { status: res.status, data: res.data };
  }

  async updateContent(args: { type?: string; id: number; payload: Record<string, unknown> }) {
    const restBase = args.type || "pages";
    const res = await this.request(`/wp/v2/${restBase}/${args.id}`, { method: "POST", body: args.payload });
    return { status: res.status, data: res.data };
  }

  async deleteContent(args: { type?: string; id: number; force?: boolean }) {
    const restBase = args.type || "pages";
    const res = await this.request(`/wp/v2/${restBase}/${args.id}`, {
      method: "DELETE",
      params: args.force ? { force: true } : undefined,
    });
    return { status: res.status, data: res.data };
  }

  async listMedia(args: { search?: string; mediaType?: string; page?: number; perPage?: number }) {
    const res = await this.request("/wp/v2/media", {
      params: {
        search: args.search,
        media_type: args.mediaType,
        page: args.page ?? 1,
        per_page: Math.min(args.perPage ?? 20, 100),
        _fields: "id,slug,title,mime_type,source_url,alt_text,date,media_details.width,media_details.height",
      },
    });
    const rows = Array.isArray(res.data) ? (res.data as Array<Record<string, unknown>>) : [];
    return {
      total: Number(res.headers.get("x-wp-total") || rows.length),
      items: rows.map((r) => {
        const md = (r.media_details || {}) as { width?: number; height?: number };
        return {
          id: r.id,
          slug: r.slug,
          title: typeof r.title === "object" && r.title ? (r.title as { rendered?: string }).rendered : r.title,
          mime: r.mime_type,
          url: r.source_url,
          alt: r.alt_text || undefined,
          w: md.width,
          h: md.height,
          date: r.date,
        };
      }),
    };
  }

  async uploadMediaFromUrl(args: { imageUrl: string; filename: string; altText?: string; title?: string }) {
    const imgRes = await fetch(args.imageUrl, { signal: AbortSignal.timeout(20_000) });
    if (!imgRes.ok) throw new Error(`Image download failed: HTTP ${imgRes.status}`);
    const bytes = new Uint8Array(await imgRes.arrayBuffer());
    const contentType = imgRes.headers.get("content-type") || "application/octet-stream";
    const upload = await this.request("/wp/v2/media", {
      method: "POST",
      body: bytes,
      extraHeaders: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${args.filename.replace(/"/g, "")}"`,
      },
    });
    const created = upload.data as { id?: number };
    if (created?.id && (args.altText || args.title)) {
      await this.request(`/wp/v2/media/${created.id}`, {
        method: "POST",
        body: { ...(args.altText ? { alt_text: args.altText } : {}), ...(args.title ? { title: args.title } : {}) },
      });
    }
    return { status: upload.status, media: upload.data };
  }

  async search(args: { query: string; subtype?: string; page?: number; perPage?: number }) {
    const res = await this.request("/wp/v2/search", {
      params: { search: args.query, subtype: args.subtype, page: args.page ?? 1, per_page: Math.min(args.perPage ?? 20, 100) },
    });
    return { total: Number(res.headers.get("x-wp-total") || 0), items: res.data };
  }

  async restRoutes(namespace?: string) {
    const res = await this.request("/", { auth: true });
    const d = (res.data || {}) as { namespaces?: string[]; routes?: Record<string, { methods?: string[] }> };
    const prefix = namespace ? (namespace.startsWith("/") ? namespace : "/" + namespace) : null;
    const routes = Object.entries(d.routes || {})
      .filter(([path]) => (!prefix ? true : path.startsWith(prefix)))
      .map(([path, info]) => `${(info.methods || []).join(",")} ${path}`);
    return { namespaces: d.namespaces || [], routeCount: routes.length, routes };
  }

  async restRequest(args: { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; params?: Record<string, string | number | boolean>; body?: unknown }) {
    const res = await this.request(args.path, { method: args.method, params: args.params, body: args.body, auth: true });
    return { status: res.status, authUsed: res.authUsed, repairedPrefix: res.repairedPrefix, data: res.data };
  }
}

