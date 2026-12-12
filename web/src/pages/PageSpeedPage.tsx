import { PageEvidence } from "@/components/PageEvidence";
import * as React from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import type { PageSpeedPageData } from "../../../src/auth/portalData";
import type { MigrationStage, SiteHealthSummary } from "../../../src/watchdog/types";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const STAGE_LABELS: Record<
  MigrationStage,
  { label: string; variant: "success" | "warning" | "destructive" | "secondary" | "outline" }
> = {
  cms_only: { label: "CMS only (not paired)", variant: "outline" },
  discovered: { label: "Discovered", variant: "secondary" },
  mapped: { label: "Needs review", variant: "secondary" },
  parity_failed: { label: "Check differences", variant: "destructive" },
  ready: { label: "Approved for review", variant: "warning" },
  cut_over: { label: "Switched live", variant: "success" },
  verified: { label: "Verified post-switch", variant: "success" },
};

export function PageSpeedPage({ data }: { data: PageSpeedPageData }) {
  const [health, setHealth] = React.useState<SiteHealthSummary | null>(data.siteHealth);
  const [query, setQuery] = React.useState("");
  const [stageFilter, setStageFilter] = React.useState<"all" | "paired" | "cms_only">("paired");
  const [refreshing, setRefreshing] = React.useState(false);

  const refresh = async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/site-health?force=1", { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { siteHealth?: SiteHealthSummary | null };
      if (!body.siteHealth) throw new Error("No fresh checks available");
      setHealth(body.siteHealth);
      toast.success("Refreshed speed and migration data");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not refresh");
    } finally {
      setRefreshing(false);
    }
  };

  const migration =
    new URLSearchParams(location.search).get("view") === "migration" || location.pathname === "/migration";
  const q = query.toLowerCase().trim();
  const pairs = health?.migrations.pairs ?? [];
  const matched = pairs.filter((p) => p.wpUrl);
  const perf = health?.performance;
  const delta = perf?.pairedDeltaPct;
  const comparison =
    delta == null
      ? "Waiting for matched checks"
      : delta === 0
        ? "Same mean time"
        : "CMS took " + Math.abs(delta) + (delta > 0 ? "% less time" : "% more time");
  const cards = migration
    ? [
        ["Paired pages", matched.length],
        ["Check differences", matched.filter((p) => p.stage === "parity_failed").length],
        ["Approved", health?.migrations.readyCount],
        ["Switched", health?.migrations.cutOver],
      ]
    : [
        ["Comparable pairs", (perf?.pairedComparableCount ?? 0) + " of " + matched.length],
        ["Mean CMS response", perf?.pairedCmsMeanMs != null ? perf.pairedCmsMeanMs + " ms" : "Waiting"],
        ["Mean WordPress response", perf?.pairedWpMeanMs != null ? perf.pairedWpMeanMs + " ms" : "Waiting"],
        ["Latest comparison", comparison],
      ];
  const visible = pairs.filter((p) => {
    if (stageFilter === "paired" && !p.wpUrl) return false;
    if (stageFilter === "cms_only" && p.wpUrl) return false;
    return [p.slug, p.wpUrl, p.cmsUrl, p.stage, STAGE_LABELS[p.stage]?.label, p.notes].some((t) =>
      t?.toLowerCase().includes(q),
    );
  });
  const wpOnly = (health?.targets || []).filter(
    (t) =>
      t.source === "wordpress" &&
      !matched.some((p) => p.slug === t.slug) &&
      (t.slug + " " + t.url + " " + t.title).toLowerCase().includes(q),
  );
  const ordered = migration
    ? visible
    : [...visible].sort((a, b) => Number(b.speedComparable) - Number(a.speedComparable));
  return (
    <>
      <AppHeader brand={data.brand} active="page-speed" user={data.user} mcpUrl={data.mcpUrl} />
      <main className="shell min-w-0" id="main">
        <section className="space-y-5 pt-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-2xl font-semibold">{migration ? "Migration review" : "Page speed"}</h1>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" asChild>
                <a href="/site-health">Website health</a>
              </Button>
              <Button size="sm" variant="outline" asChild>
                <a href={migration ? "/page-speed" : "/page-speed?view=migration"}>
                  {migration ? "Page speed" : "Migration review"}
                </a>
              </Button>
              <Button size="sm" disabled={refreshing} onClick={() => void refresh()}>
                <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>
          <p className="max-w-prose text-sm text-zinc-700">
            {migration
              ? "Check the page, purchase options and tracking before you approve a switch. Each decision needs a reviewer and a reference."
              : "These times measure how long the server takes to start responding. Lower is faster. Real visitor load times are unavailable."}
          </p>
          {!health ? (
            <p role="alert">No page checks available. Refresh to try again.</p>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {cards.map(([label, value]) => (
                  <div key={label} className="rounded-xl border bg-white p-3">
                    <p className="text-xs font-medium text-zinc-600">{label}</p>
                    <p className="mt-1 text-lg font-semibold tabular-nums">{value ?? "Waiting"}</p>
                  </div>
                ))}
              </div>
              <p className="text-xs text-zinc-700">
                {health.generatedAtPh} ·{" "}
                {migration
                  ? "Similar page names suggest a pair. Only a confirmed routing change counts as switched."
                  : "Only fresh, passing checks within 10 minutes, with the same cache status and no redirect, count toward the means."}
              </p>
              <div className="rounded-xl border bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b p-3">
                  <Input
                    type="search"
                    aria-label="Filter pages"
                    placeholder="Search pages"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="w-full sm:max-w-xs"
                  />
                  <div className="flex flex-wrap gap-1">
                    {(["paired", "cms_only", "all"] as const).map((f) => (
                      <Button
                        key={f}
                        size="sm"
                        variant={stageFilter === f ? "default" : "outline"}
                        aria-pressed={stageFilter === f}
                        onClick={() => setStageFilter(f)}
                      >
                        {f === "paired" ? "Paired" : f === "cms_only" ? "CMS only" : "All"}
                      </Button>
                    ))}
                  </div>
                </div>
                <ul className="divide-y">
                  {ordered.map((p) => (
                    <li key={p.pairId} className="min-w-0 space-y-2 p-4">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="break-all font-mono text-sm font-semibold">/{p.slug}/</h2>
                        {migration ? (
                          <Badge variant={STAGE_LABELS[p.stage].variant}>{STAGE_LABELS[p.stage].label}</Badge>
                        ) : (
                          <Badge variant={p.speedComparable ? "secondary" : "outline"}>
                            {p.speedComparable ? "Comparable" : p.wpUrl ? "Excluded from comparison" : "CMS only"}
                          </Badge>
                        )}
                        <div className="flex flex-wrap gap-3 text-sm sm:ml-auto">
                          <a
                            className="inline-flex min-h-8 items-center underline"
                            href={p.cmsUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            CMS
                            <ArrowUpRight className="size-4" />
                          </a>
                          {p.wpUrl && (
                            <a
                              className="inline-flex min-h-8 items-center underline"
                              href={p.wpUrl}
                              target="_blank"
                              rel="noreferrer"
                            >
                              WordPress
                              <ArrowUpRight className="size-4" />
                            </a>
                          )}
                        </div>
                      </div>
                      {migration ? (
                        <>
                          <p className="text-sm">
                            Checkout links found · CMS {p.cmsCheckoutLinks ?? "unknown"}{" "}
                            {p.wpUrl && " · WordPress " + (p.wpCheckoutLinks ?? "unknown")}
                          </p>
                          <p className="text-sm text-zinc-700">
                            {!p.wpUrl
                              ? "No WordPress page to compare."
                              : p.checkoutState === "match"
                                ? "The link sets match."
                                : p.checkoutState === "not_applicable"
                                  ? "No checkout links detected. Confirm whether this page needs a purchase button."
                                  : p.checkoutState === "mismatch"
                                    ? "Review checkout destinations and options."
                                    : "Checkout comparison pending."}
                            {p.wpUrl &&
                              (p.trackingState === "match"
                                ? " Tracking tags found on both pages. Confirm analytics delivery."
                                : " Tracking needs review.")}
                          </p>
                          {p.notes && <p className="break-words text-xs text-zinc-600">{p.notes}</p>}
                          {p.review && (
                            <p className="text-sm">
                              Last decision · {p.review.decision} · {p.review.reviewer} · {p.review.reviewedPh}
                            </p>
                          )}
                        </>
                      ) : (
                        <>
                          <p className="text-sm tabular-nums">
                            CMS {p.cmsTtfbMs ? p.cmsTtfbMs + " ms" : "pending"} {p.cmsCacheStatus}
                            {p.wpUrl &&
                              " · WordPress " + (p.wpTtfbMs ? p.wpTtfbMs + " ms" : "pending") + " " + p.wpCacheStatus}
                            {p.speedComparable && p.wpTtfbMs && p.cmsTtfbMs
                              ? " · CMS difference " + (p.cmsTtfbMs - p.wpTtfbMs) + " ms"
                              : ""}
                          </p>
                          {p.wpUrl && <p className="break-words text-xs text-zinc-600">{p.speedNote}</p>}
                        </>
                      )}
                      <PageEvidence
                        target={"cms:" + p.slug}
                        admin={data.user.role === "admin"}
                        pair={migration ? p : undefined}
                        reload={refresh}
                      />
                      {!migration && p.wpUrl && (
                        <details>
                          <summary className="cursor-pointer py-1 text-sm">WordPress history</summary>
                          <PageEvidence target={"wp:" + p.slug} admin={data.user.role === "admin"} />
                        </details>
                      )}
                    </li>
                  ))}
                  {stageFilter === "all" &&
                    wpOnly.map((t) => (
                      <li key={t.targetId} className="break-words p-4 text-sm">
                        <a href={t.url} className="underline">
                          {t.slug}
                        </a>{" "}
                        · WordPress only {migration ? "" : t.ttfbMs ? t.ttfbMs + " ms" : "pending"}
                        <PageEvidence target={t.targetId} admin={data.user.role === "admin"} />
                      </li>
                    ))}
                </ul>
                {!ordered.length && !(stageFilter === "all" && wpOnly.length) && (
                  <p className="p-5 text-sm">No matching pages in this view.</p>
                )}
              </div>
            </>
          )}
        </section>
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
