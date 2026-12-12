import { assertSameOriginPath } from "../shared/urlGuard.js";
import { normalizeIsoUtc } from "../shared/intelligence.js";
import { WORKSPACE_USER_ID } from "../shared/users.js";
import { resolveCredentialForActor } from "../shared/vault.js";

export interface KlaviyoCreds {
  apiKey: string;
  revision?: string;
}

const KLAVIYO_API = "https://a.klaviyo.com";

export class KlaviyoConnector {
  constructor(
    private readonly db: D1Database,
    private readonly vaultKey: string,
    private readonly userId: string = WORKSPACE_USER_ID,
    private readonly allowSharedWrite = false,
    private readonly authPortalUrl = "",
    private readonly kv?: KVNamespace,
  ) {}

  async api(
    path: string,
    opts: { method?: "GET" | "POST" | "PATCH" | "DELETE"; body?: unknown; params?: Record<string, string | number> } = {},
  ) {
    const method = (opts.method || "GET").toUpperCase();
    const isWrite = method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    const cred = await resolveCredentialForActor<KlaviyoCreds>(
      this.db,
      this.vaultKey,
      "klaviyo_amare",
      this.userId,
      isWrite ? "write" : "read",
      this.allowSharedWrite,
    );
    if (!cred?.data.apiKey) {
      const portal = this.authPortalUrl ? `${this.authPortalUrl}/connections` : "/connections";
      throw new Error(
        isWrite
          ? `Connect your Klaviyo API key at ${portal} (or ask an admin to enable shared Klaviyo writes).`
          : `Klaviyo API key is not configured. Connect it at ${portal}.`,
      );
    }
    let url: URL;
    if (/^https?:\/\//i.test(path)) {
      const parsed = new URL(path);
      if (parsed.origin !== KLAVIYO_API || !parsed.pathname.startsWith("/api/")) {
        throw new Error(`Blocked cross-origin Klaviyo URL: ${parsed.origin}`);
      }
      url = parsed;
    } else {
      const clean = path.startsWith("/api/") ? path : "/api/" + path.replace(/^\/+/, "");
      url = new URL(assertSameOriginPath(KLAVIYO_API, clean, "/api/"));
    }
    if (opts.params) {
      for (const [k, v] of Object.entries(opts.params)) url.searchParams.set(k, String(v));
    }
    const headers: Record<string, string> = {
      Authorization: `Klaviyo-API-Key ${cred.data.apiKey}`,
      revision: cred.data.revision || "2024-10-15",
      Accept: "application/json",
      "User-Agent": "zenith-cloud-mcp/1.0",
    };
    let bodyStr: string | undefined;
    if (opts.body !== undefined) {
      headers["Content-Type"] = "application/json";
      bodyStr = typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
    }
    const maxAttempts = 4;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const res = await fetch(url.toString(), { method: opts.method || "GET", headers, body: bodyStr, signal: AbortSignal.timeout(25_000) });
      const raw = await res.text();
      if (res.status === 429 && attempt < maxAttempts) {
        const raHeader = res.headers.get("retry-after");
        const raSec = raHeader ? Number(raHeader) : NaN;
        const waitMs = Number.isFinite(raSec) && raSec > 0 ? Math.min(raSec * 1000, 8_000) : Math.min(800 * attempt, 5_000);
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      if (!res.ok) throw new Error(`Klaviyo HTTP ${res.status}: ${raw.slice(0, 300)}`);
      return raw ? JSON.parse(raw) : { ok: true, status: res.status };
    }
    throw new Error("Klaviyo request failed after retries");
  }

  async paginateAll<T = Record<string, unknown>>(
    path: string,
    params?: Record<string, string | number>,
    maxPages = 50,
  ): Promise<{ items: T[]; pagesFetched: number; complete: boolean; hasNext: boolean }> {
    const items: T[] = [];
    let nextUrl: string | null = path;
    let nextParams = params;
    let pagesFetched = 0;
    let hasNext = false;
    const seenUrls = new Set<string>();
    while (nextUrl && pagesFetched < maxPages) {
      if (seenUrls.has(nextUrl)) {
        hasNext = true;
        break;
      }
      seenUrls.add(nextUrl);
      const res = (await this.api(nextUrl, nextParams ? { params: nextParams } : {})) as {
        data?: T[];
        links?: { next?: string | null };
      };
      pagesFetched++;
      if (Array.isArray(res?.data)) items.push(...res.data);
      const n = res?.links?.next || null;
      hasNext = Boolean(n);
      nextUrl = n;
      nextParams = undefined;
    }
    return { items, pagesFetched, complete: !hasNext, hasNext };
  }

  async listLists(opts: { bypassCache?: boolean } = {}) {
    const cacheKey = `cache:klaviyo:lists:${this.userId}`;
    if (!opts.bypassCache && this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { count: number; pagesFetched: number; complete: boolean; lists: Array<{ id: string; name: string | undefined; updated: string | null }> };
    }
    const paged = await this.paginateAll<{ id: string; attributes?: { name?: string; created?: string; updated?: string } }>("/api/lists/");
    const out = {
      count: paged.items.length,
      pagesFetched: paged.pagesFetched,
      complete: paged.complete,
      lists: paged.items.map((l) => ({ id: l.id, name: l.attributes?.name, updated: normalizeIsoUtc(l.attributes?.updated) })),
    };
    if (this.kv && paged.complete) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async listCampaigns(channel: "email" | "sms" = "email", opts: { bypassCache?: boolean } = {}) {
    const cacheKey = `cache:klaviyo:campaigns:${this.userId}:${channel}`;
    if (!opts.bypassCache && this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { count: number; pagesFetched: number; complete: boolean; campaigns: Array<{ id: string; name: string | undefined; status: string | undefined; sendTime: string | null; updated: string | null }> };
    }
    const paged = await this.paginateAll<{ id: string; attributes?: { name?: string; status?: string; send_time?: string; updated_at?: string } }>(
      "/api/campaigns/",
      { filter: `equals(messages.channel,'${channel}')` },
    );
    const out = {
      count: paged.items.length,
      pagesFetched: paged.pagesFetched,
      complete: paged.complete,
      campaigns: paged.items.map((c) => ({
        id: c.id,
        name: c.attributes?.name,
        status: c.attributes?.status,
        sendTime: normalizeIsoUtc(c.attributes?.send_time),
        updated: normalizeIsoUtc(c.attributes?.updated_at),
      })),
    };
    if (this.kv && paged.complete) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async getCampaign(campaignId: string) {
    return this.api(`/api/campaigns/${encodeURIComponent(campaignId)}/`, {
      params: { include: "campaign-messages" },
    });
  }

  async listFlows(opts: { bypassCache?: boolean } = {}) {
    const cacheKey = `cache:klaviyo:flows:${this.userId}`;
    if (!opts.bypassCache && this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { count: number; pagesFetched: number; complete: boolean; flows: Array<{ id: string; name: string | undefined; status: string | undefined; archived: boolean | undefined; trigger: string | undefined; updated: string | null }> };
    }
    const paged = await this.paginateAll<{ id: string; attributes?: { name?: string; status?: string; archived?: boolean; trigger_type?: string; updated?: string } }>("/api/flows/");
    const out = {
      count: paged.items.length,
      pagesFetched: paged.pagesFetched,
      complete: paged.complete,
      flows: paged.items.map((f) => ({
        id: f.id,
        name: f.attributes?.name,
        status: f.attributes?.status,
        archived: f.attributes?.archived,
        trigger: f.attributes?.trigger_type,
        updated: normalizeIsoUtc(f.attributes?.updated),
      })),
    };
    if (this.kv && paged.complete) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async updateFlowStatus(flowId: string, status: "draft" | "manual" | "live") {
    const res = await this.api(`/api/flows/${encodeURIComponent(flowId)}/`, {
      method: "PATCH",
      body: { data: { type: "flow", id: flowId, attributes: { status } } },
    });
    if (this.kv) await this.kv.delete(`cache:klaviyo:flows:${this.userId}`).catch(() => {});
    return res;
  }

  async listSegments(opts: { bypassCache?: boolean } = {}) {
    const cacheKey = `cache:klaviyo:segments:${this.userId}`;
    if (!opts.bypassCache && this.kv) {
      const cached = await this.kv.get(cacheKey, "json").catch(() => null);
      if (cached) return cached as { count: number; pagesFetched: number; complete: boolean; segments: Array<{ id: string; name: string | undefined; active: boolean | undefined; updated: string | null }> };
    }
    const paged = await this.paginateAll<{ id: string; attributes?: { name?: string; is_active?: boolean; updated?: string } }>("/api/segments/");
    const out = {
      count: paged.items.length,
      pagesFetched: paged.pagesFetched,
      complete: paged.complete,
      segments: paged.items.map((s) => ({
        id: s.id,
        name: s.attributes?.name,
        active: s.attributes?.is_active,
        updated: normalizeIsoUtc(s.attributes?.updated),
      })),
    };
    if (this.kv && paged.complete) await this.kv.put(cacheKey, JSON.stringify(out), { expirationTtl: 180 }).catch(() => {});
    return out;
  }

  async listMetrics() {
    const res = (await this.api("/api/metrics/")) as {
      data?: Array<{ id: string; attributes?: { name?: string; integration?: { name?: string } } }>;
    };
    return {
      count: res.data?.length ?? 0,
      metrics: (res.data || []).map((m) => ({
        id: m.id,
        name: m.attributes?.name,
        integration: m.attributes?.integration?.name,
      })),
    };
  }

  async listTemplates() {
    const paged = await this.paginateAll<{ id: string; attributes?: { name?: string; editor_type?: string; updated?: string } }>("/api/templates/");
    return {
      count: paged.items.length,
      pagesFetched: paged.pagesFetched,
      complete: paged.complete,
      templates: paged.items.map((t) => ({
        id: t.id,
        name: t.attributes?.name,
        editorType: t.attributes?.editor_type,
        updated: normalizeIsoUtc(t.attributes?.updated),
      })),
    };
  }

  async getTemplate(templateId: string) {
    return this.api(`/api/templates/${encodeURIComponent(templateId)}/`);
  }

  async upsertTemplate(args: { templateId?: string; name: string; html: string; text?: string; editorType?: "CODE" | "USER_DRAGGABLE" }) {
    if (args.templateId) {
      return this.api(`/api/templates/${encodeURIComponent(args.templateId)}/`, {
        method: "PATCH",
        body: {
          data: {
            type: "template",
            id: args.templateId,
            attributes: { name: args.name, html: args.html, ...(args.text !== undefined ? { text: args.text } : {}) },
          },
        },
      });
    }
    return this.api("/api/templates/", {
      method: "POST",
      body: {
        data: {
          type: "template",
          attributes: {
            name: args.name,
            editor_type: args.editorType || "CODE",
            html: args.html,
            ...(args.text !== undefined ? { text: args.text } : {}),
          },
        },
      },
    });
  }

  async upsertProfile(args: {
    email?: string;
    phoneNumber?: string;
    firstName?: string;
    lastName?: string;
    properties?: Record<string, unknown>;
    listId?: string;
  }) {
    const res = (await this.api("/api/profile-import/", {
      method: "POST",
      body: {
        data: {
          type: "profile",
          attributes: {
            ...(args.email ? { email: args.email } : {}),
            ...(args.phoneNumber ? { phone_number: args.phoneNumber } : {}),
            ...(args.firstName ? { first_name: args.firstName } : {}),
            ...(args.lastName ? { last_name: args.lastName } : {}),
            ...(args.properties ? { properties: args.properties } : {}),
          },
        },
      },
    })) as { data?: { id?: string } };
    const profileId = res?.data?.id;
    if (args.listId && profileId) {
      await this.api(`/api/lists/${encodeURIComponent(args.listId)}/relationships/profiles/`, {
        method: "POST",
        body: { data: [{ type: "profile", id: profileId }] },
      });
    }
    return { ok: true, profileId, addedToList: args.listId || null, raw: res };
  }

  async queryMetricAggregates(args: {
    metricId: string;
    measurements?: Array<"count" | "sum_value" | "unique">;
    interval?: "hour" | "day" | "week" | "month";
    filter: string[];
    by?: string[];
    timezone?: string;
  }) {
    return this.api("/api/metric-aggregates/", {
      method: "POST",
      body: {
        data: {
          type: "metric-aggregate",
          attributes: {
            metric_id: args.metricId,
            measurements: args.measurements?.length ? args.measurements : ["count", "unique"],
            interval: args.interval || "day",
            filter: args.filter,
            ...(args.by?.length ? { by: args.by } : {}),
            timezone: args.timezone || "Asia/Manila",
          },
        },
      },
    });
  }

  async queryCampaignReport(args: {
    timeframeKey?: "last_7_days" | "last_30_days" | "last_90_days" | "last_365_days";
    conversionMetricId: string;
    statistics?: string[];
    filter?: string;
  }) {
    return this.api("/api/campaign-values-reports/", {
      method: "POST",
      body: {
        data: {
          type: "campaign-values-report",
          attributes: {
            timeframe: { key: args.timeframeKey || "last_30_days" },
            conversion_metric_id: args.conversionMetricId,
            statistics: args.statistics?.length
              ? args.statistics
              : ["opens", "open_rate", "clicks", "click_rate", "recipients", "delivered", "conversions", "conversion_value", "unsubscribes"],
            ...(args.filter ? { filter: args.filter } : {}),
          },
        },
      },
    });
  }

  async trackEvent(args: {
    metricName: string;
    email?: string;
    phoneNumber?: string;
    profileId?: string;
    value?: number;
    properties?: Record<string, unknown>;
  }) {
    return this.api("/api/events/", {
      method: "POST",
      body: {
        data: {
          type: "event",
          attributes: {
            metric: { data: { type: "metric", attributes: { name: args.metricName } } },
            profile: {
              data: {
                type: "profile",
                ...(args.profileId ? { id: args.profileId } : {}),
                attributes: {
                  ...(args.email ? { email: args.email } : {}),
                  ...(args.phoneNumber ? { phone_number: args.phoneNumber } : {}),
                },
              },
            },
            ...(args.value !== undefined ? { value: args.value } : {}),
            properties: args.properties || {},
          },
        },
      },
    });
  }

  async syncSummary() {
    const [lists, emailCampaigns, smsCampaigns, flows, segments] = await Promise.all([
      this.listLists(),
      this.listCampaigns("email"),
      this.listCampaigns("sms"),
      this.listFlows(),
      this.listSegments(),
    ]);
    const sortedCampaigns = [...emailCampaigns.campaigns, ...smsCampaigns.campaigns].sort((a, b) =>
      String(b.updated || b.sendTime || "").localeCompare(String(a.updated || a.sendTime || "")),
    );
    const newestAt = normalizeIsoUtc(sortedCampaigns[0]?.updated || sortedCampaigns[0]?.sendTime || null);
    const complete = lists.complete && emailCampaigns.complete && smsCampaigns.complete && flows.complete && segments.complete;
    const pagesFetched = lists.pagesFetched + emailCampaigns.pagesFetched + smsCampaigns.pagesFetched + flows.pagesFetched + segments.pagesFetched;
    return {
      complete,
      pagesFetched,
      listsCount: lists.count,
      segmentsCount: segments.count,
      flowsCount: flows.count,
      liveFlowsCount: flows.flows.filter((f) => f.status === "live").length,
      emailCampaignsCount: emailCampaigns.count,
      smsCampaignsCount: smsCampaigns.count,
      newestAt,
      allCampaigns: sortedCampaigns,
      recentCampaigns: sortedCampaigns.slice(0, 50),
      flows: flows.flows,
    };
  }

  async listProfiles(email?: string) {
    const params: Record<string, string> = {};
    if (email) params.filter = `equals(email,"${email.replace(/"/g, "")}")`;
    const res = (await this.api("/api/profiles/", { params })) as {
      data?: Array<{ id: string; attributes?: { email?: string; phone_number?: string; first_name?: string; last_name?: string } }>;
    };
    return {
      count: res.data?.length ?? 0,
      profiles: (res.data || []).map((p) => ({
        id: p.id,
        email: p.attributes?.email,
        phone: p.attributes?.phone_number,
        name: [p.attributes?.first_name, p.attributes?.last_name].filter(Boolean).join(" "),
      })),
    };
  }
}

