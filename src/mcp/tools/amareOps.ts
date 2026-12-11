import { z } from "zod";
import type { CloudflareConnector } from "../../connectors/cloudflare.js";
import type { GitHubAmareConnector } from "../../connectors/githubAmare.js";
import type { KlaviyoConnector } from "../../connectors/klaviyo.js";
import type { ToolRegistrar } from "./registrar.js";

const cfProfile = z.enum(["amare", "personal"]).optional();

export function registerAmareOpsTools(
  reg: ToolRegistrar,
  cf: CloudflareConnector,
  klaviyo: KlaviyoConnector,
  gh: GitHubAmareConnector,
) {
  // ===== CLOUDFLARE =====
  reg("cloudflare_status", "cloudflare", "Check live Cloudflare account connectivity for your connected Amare and personal profiles.", {}, () => cf.status(), true);
  reg("cloudflare_list_zones", "cloudflare", "List DNS zones on Amare or personal Cloudflare.", {
    profile: cfProfile,
    name: z.string().optional(),
  }, ({ profile, name }) => cf.listZones(profile || "amare", name), true);
  reg("cloudflare_list_workers", "cloudflare", "List Workers scripts on Amare or personal Cloudflare.", {
    profile: cfProfile,
    accountId: z.string().optional(),
  }, ({ profile, accountId }) => cf.listWorkers(profile || "amare", accountId), true);
  reg("cloudflare_query_d1", "cloudflare", "Run SQL against any D1 database on Amare or personal Cloudflare.", {
    profile: cfProfile,
    databaseId: z.string(),
    sql: z.string(),
    params: z.array(z.unknown()).optional(),
    accountId: z.string().optional(),
  }, ({ profile, databaseId, sql, params, accountId }) => cf.queryD1(profile || "amare", databaseId, sql, params, accountId));
  reg("cloudflare_purge_cache", "cloudflare", "Purge Cloudflare zone cache by URLs, prefixes, tags, or everything.", {
    profile: cfProfile,
    zoneId: z.string(),
    files: z.array(z.string()).optional(),
    prefixes: z.array(z.string()).optional(),
    tags: z.array(z.string()).optional(),
    purgeEverything: z.boolean().optional(),
  }, ({ profile, zoneId, ...opts }) => cf.purgeCache(profile || "amare", zoneId, opts));
  reg("cloudflare_api_request", "cloudflare", "Full-access Cloudflare v4 REST API call on Amare or personal account (DNS, Workers, KV, R2, D1, Pages, Rules, etc.).", {
    profile: cfProfile,
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    path: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
    body: z.unknown().optional(),
  }, ({ profile, method, path, params, body }) => cf.api(profile || "amare", path, { method, params, body }));

  // ===== KLAVIYO (AMARE) =====
  reg("klaviyo_list_lists", "klaviyo", "List all Klaviyo lists on the Amare account.", {}, () => klaviyo.listLists(), true);
  reg("klaviyo_list_campaigns", "klaviyo", "List Klaviyo email or SMS campaigns on the Amare account.", {
    channel: z.enum(["email", "sms"]).optional(),
  }, ({ channel }) => klaviyo.listCampaigns(channel || "email"), true);
  reg("klaviyo_get_campaign", "klaviyo", "Get a single Klaviyo campaign and its campaign messages.", {
    campaignId: z.string(),
  }, ({ campaignId }) => klaviyo.getCampaign(campaignId), true);
  reg("klaviyo_list_flows", "klaviyo", "List all Klaviyo automation flows on the Amare account.", {}, () => klaviyo.listFlows(), true);
  reg("klaviyo_update_flow_status", "klaviyo", "Set a Klaviyo flow status to draft, manual, or live.", {
    flowId: z.string(),
    status: z.enum(["draft", "manual", "live"]),
  }, ({ flowId, status }) => klaviyo.updateFlowStatus(flowId, status));
  reg("klaviyo_list_segments", "klaviyo", "List all Klaviyo segments on the Amare account.", {}, () => klaviyo.listSegments(), true);
  reg("klaviyo_list_metrics", "klaviyo", "List all Klaviyo metrics (Placed Order, Opened Email, Clicked Email, etc.).", {}, () => klaviyo.listMetrics(), true);
  reg("klaviyo_list_templates", "klaviyo", "List all Klaviyo email templates.", {}, () => klaviyo.listTemplates(), true);
  reg("klaviyo_get_template", "klaviyo", "Get a Klaviyo email template including HTML content.", {
    templateId: z.string(),
  }, ({ templateId }) => klaviyo.getTemplate(templateId), true);
  reg("klaviyo_upsert_template", "klaviyo", "Create or update a Klaviyo email template.", {
    templateId: z.string().optional(),
    name: z.string(),
    html: z.string(),
    text: z.string().optional(),
    editorType: z.enum(["CODE", "USER_DRAGGABLE"]).optional(),
  }, (a) => klaviyo.upsertTemplate(a));
  reg("klaviyo_list_profiles", "klaviyo", "List or look up Klaviyo profiles by email.", {
    email: z.string().optional(),
  }, ({ email }) => klaviyo.listProfiles(email), true);
  reg("klaviyo_upsert_profile", "klaviyo", "Create or update a Klaviyo profile and optionally add it to a list.", {
    email: z.string().optional(),
    phoneNumber: z.string().optional(),
    firstName: z.string().optional(),
    lastName: z.string().optional(),
    properties: z.record(z.string(), z.unknown()).optional(),
    listId: z.string().optional(),
  }, (a) => klaviyo.upsertProfile(a));
  reg("klaviyo_query_metric_aggregates", "klaviyo", "Query Klaviyo metric aggregates (opens, clicks, orders, revenue over time).", {
    metricId: z.string(),
    measurements: z.array(z.enum(["count", "sum_value", "unique"])).optional(),
    interval: z.enum(["hour", "day", "week", "month"]).optional(),
    filter: z.array(z.string()),
    by: z.array(z.string()).optional(),
    timezone: z.string().optional(),
  }, (a) => klaviyo.queryMetricAggregates(a), true);
  reg("klaviyo_campaign_report", "klaviyo", "Query Klaviyo campaign performance values report (opens, clicks, conversions, revenue).", {
    timeframeKey: z.enum(["last_7_days", "last_30_days", "last_90_days", "last_365_days"]).optional(),
    conversionMetricId: z.string(),
    statistics: z.array(z.string()).optional(),
    filter: z.string().optional(),
  }, (a) => klaviyo.queryCampaignReport(a), true);
  reg("klaviyo_track_event", "klaviyo", "Create/track a custom Klaviyo event on a profile.", {
    metricName: z.string(),
    email: z.string().optional(),
    phoneNumber: z.string().optional(),
    profileId: z.string().optional(),
    value: z.number().optional(),
    properties: z.record(z.string(), z.unknown()).optional(),
  }, (a) => klaviyo.trackEvent(a));
  reg("klaviyo_sync_summary", "klaviyo", "Fetch live Amare Klaviyo summary across lists, email/SMS campaigns, flows, and segments.", {}, () => klaviyo.syncSummary(), true);
  reg("klaviyo_api_request", "klaviyo", "Full-access Klaviyo REST API request (GET, POST, PATCH, DELETE) on Amare's Klaviyo account.", {
    method: z.enum(["GET", "POST", "PATCH", "DELETE"]),
    path: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    body: z.unknown().optional(),
  }, ({ method, path, params, body }) => klaviyo.api(path, { method, params, body }));

  // ===== GITHUB =====
  reg("github_amare_status", "github", "Check your connected GitHub PAT connectivity.", {}, () => gh.status(), true);
  reg("github_amare_list_repos", "github", "List repositories accessible to your connected GitHub account.", {
    perPage: z.number().int().min(1).max(100).optional(),
  }, ({ perPage }) => gh.listRepos(perPage), true);
  reg("github_amare_list_prs", "github", "List pull requests in a GitHub repository (owner/repo).", {
    repo: z.string(),
    state: z.enum(["open", "closed", "all"]).optional(),
  }, ({ repo, state }) => gh.listPrs(repo, state || "open"), true);
  reg("github_amare_api", "github", "Full-access GitHub REST API call using your connected GitHub PAT (issues, PRs, comments, actions, commits, files).", {
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    path: z.string(),
    params: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
    body: z.unknown().optional(),
  }, ({ method, path, params, body }) => gh.api(path, { method, params, body }));
}

