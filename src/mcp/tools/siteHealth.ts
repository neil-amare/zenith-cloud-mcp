import { z } from "zod";
import type { SiteHealthSummary } from "../../watchdog/types.js";
import type { ToolRegistrar } from "./registrar.js";

export interface WatchdogRpc {
  getSiteHealth(opts?: { forceRebuild?: boolean }): Promise<SiteHealthSummary>;
  checkTargetNow(targetIdOrUrl: string): Promise<{ ok: boolean; target?: unknown; result?: unknown; error?: string }>;
  runPrioritySweep(limit?: number): Promise<{ inventory: { targetsUpserted: number; pairsUpserted: number }; checked: number; summary: SiteHealthSummary }>;
  acknowledgeIncident(incidentId: string, actorEmail: string): Promise<{ ok: boolean }>;
}

export function registerSiteHealthTools(
  reg: ToolRegistrar,
  watchdog: WatchdogRpc | undefined,
  actorEmail: string,
) {
  const requireWatchdog = (): WatchdogRpc => {
    if (!watchdog) throw new Error("Zenith Watchdog service binding is not configured on this worker.");
    return watchdog;
  };

  reg(
    "zenith_site_health",
    "watchdog",
    "Get instant cloud-monitored health across all live Zenith CMS and WordPress landing pages, checkout link integrity, tracking tags, and open production incidents (returns in <100ms, times in Philippine time).",
    {
      includeTargets: z.boolean().optional(),
      forceRebuild: z.boolean().optional(),
      query: z.string().optional(),
      offset: z.number().int().min(0).optional(),
      limit: z.number().int().min(1).max(200).optional(),
    },
    async ({ includeTargets, forceRebuild, query, offset, limit }) => {
      const sum = await requireWatchdog().getSiteHealth({ forceRebuild });
      const q = (query || "").trim().toLowerCase();
      const filtered = q
        ? sum.targets.filter((t) => t.slug.toLowerCase().includes(q) || t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q))
        : sum.targets;
      const start = offset ?? 0;
      const cap = limit ?? 60;
      return {
        generatedAtPH: sum.generatedAtPh,
        stale: sum.stale,
        counts: sum.counts,
        performance: sum.performance,
        openIncidents: sum.incidents,
        migrationsSummary: {
          totalPairs: sum.migrations.totalPairs,
          pairedCount: sum.migrations.pairedCount,
          cmsOnlyCount: sum.migrations.cmsOnlyCount,
          readyOrVerified: sum.migrations.readyOrVerified,
          cutOver: sum.migrations.cutOver,
        },
        ...(includeTargets !== false
          ? {
              targetsTotalMatched: filtered.length,
              targetsOffset: start,
              targets: filtered.slice(start, start + cap),
            }
          : {}),
      };
    },
    true,
  );

  reg(
    "zenith_check_page_live",
    "watchdog",
    "Immediately probe a specific Zenith landing page (by slug, URL, or targetId) for HTTP status, TTFB, edge cache status, checkout link integrity, and GTM/Meta/Plausible/Zenith tracking tags.",
    {
      target: z.string().min(1).describe("Slug like lp-1, targetId like cms:lp-1, or full URL"),
    },
    async ({ target }) => requireWatchdog().checkTargetNow(target),
    true,
  );

  reg(
    "zenith_sale_switch_verify",
    "watchdog",
    "Run an immediate priority sweep across active campaign landing pages, CMS health, and flagship pages to verify a sale switch or deploy cleanly without checking pages one by one.",
    {
      limit: z.number().int().min(1).max(24).optional(),
    },
    async ({ limit }) => {
      const res = await requireWatchdog().runPrioritySweep(limit ?? 16);
      return {
        checkedTargets: res.checked,
        inventory: res.inventory,
        generatedAtPH: res.summary.generatedAtPh,
        counts: res.summary.counts,
        performance: res.summary.performance,
        openIncidents: res.summary.incidents,
        activeCampaignTargets: res.summary.targets.filter((t) => Boolean(t.campaignSlug) || t.slug.startsWith("lp-1")),
      };
    },
  );

  reg(
    "zenith_migration_status",
    "watchdog",
    "Get live WordPress-to-Zenith CMS migration parity across paired landing pages, including TTFB speed comparison, tracking parity, checkout parity, and readiness stage.",
    {
      stage: z.enum(["discovered", "mapped", "parity_failed", "ready", "cut_over", "verified"]).optional(),
    },
    async ({ stage }) => {
      const sum = await requireWatchdog().getSiteHealth();
      const pairs = stage ? sum.migrations.pairs.filter((p) => p.stage === stage) : sum.migrations.pairs;
      return {
        generatedAtPH: sum.generatedAtPh,
        totalPairs: sum.migrations.totalPairs,
        readyOrVerified: sum.migrations.readyOrVerified,
        cutOver: sum.migrations.cutOver,
        performance: sum.performance,
        pairs,
      };
    },
    true,
  );

  reg(
    "zenith_incidents",
    "watchdog",
    "List active production site health incidents (broken pages, checkout link mismatches, missing tracking, slow TTFB) detected by Zenith Watchdog.",
    {
      severity: z.enum(["critical", "warning"]).optional(),
    },
    async ({ severity }) => {
      const sum = await requireWatchdog().getSiteHealth();
      const list = severity ? sum.incidents.filter((i) => i.severity === severity) : sum.incidents;
      const totalCount =
        severity === "critical"
          ? sum.counts.criticalIncidents
          : severity === "warning"
            ? Math.max(0, sum.counts.openIncidents - sum.counts.criticalIncidents)
            : sum.counts.openIncidents;
      return {
        generatedAtPH: sum.generatedAtPh,
        count: totalCount,
        shown: list.length,
        truncated: totalCount > list.length,
        incidents: list,
      };
    },
    true,
  );

  reg(
    "zenith_incident_acknowledge",
    "watchdog",
    "Acknowledge an open production site health incident under your email.",
    {
      incidentId: z.string().min(1),
    },
    async ({ incidentId }) => requireWatchdog().acknowledgeIncident(incidentId, actorEmail),
  );
}
