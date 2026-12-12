import * as React from "react";
import { ArrowUpRight, CheckCircle2, Gauge, Globe, RefreshCw, Search, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import type { PageSpeedPageData } from "../../../src/auth/portalData";
import type { MigrationStage, SiteHealthSummary } from "../../../src/watchdog/types";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const STAGE_LABELS: Record<MigrationStage, { label: string; variant: "success" | "warning" | "destructive" | "secondary" | "outline" }> = {
  cms_only: { label: "CMS only (not paired)", variant: "outline" },
  discovered: { label: "Discovered", variant: "secondary" },
  mapped: { label: "Paired, reviewing", variant: "secondary" },
  parity_failed: { label: "Parity issue", variant: "destructive" },
  ready: { label: "Ready to switch", variant: "warning" },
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
      if (body.siteHealth) setHealth(body.siteHealth);
      toast.success("Refreshed speed and migration data");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not refresh");
    } finally {
      setRefreshing(false);
    }
  };

  const pairs = health?.migrations.pairs || [];
  const pairedOnly = pairs.filter((p) => p.stage !== "cms_only");
  const q = query.trim().toLowerCase();
  const visiblePairs = pairs.filter((p) => {
    if (stageFilter === "paired" && p.stage === "cms_only") return false;
    if (stageFilter === "cms_only" && p.stage !== "cms_only") return false;
    if (!q) return true;
    return p.slug.toLowerCase().includes(q) || p.stage.toLowerCase().includes(q);
  });

  const perf = health?.performance;
  const comparableCount = perf?.pairedComparableCount ?? 0;
  const avgWp = perf?.pairedWpMeanMs ?? null;
  const avgCms = perf?.pairedCmsMeanMs ?? null;
  const pairedDelta = perf?.pairedDeltaPct ?? null;

  return (
    <>
      <AppHeader brand={data.brand} active="page-speed" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell min-w-0">
        <section className="pt-10">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em] text-zinc-950">Page speed &amp; migration</h1>
                <Badge variant="outline">Synthetic server response (TTFB)</Badge>
              </div>
              <p className="mt-1 max-w-[70ch] text-sm leading-6 text-zinc-600">
                Compares paired WordPress and Zenith CMS pages side by side. Server response time is measured from Cloudflare edge probes and is separate from real visitor page load (LCP).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm" variant="outline">
                <a href="/site-health">
                  <Globe className="size-3.5" />
                  Website health
                </a>
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={refreshing} onClick={() => void refresh()}>
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>

          {/* Comparable pair metrics */}
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              { label: "Paired WP vs CMS pages", value: String(pairedOnly.length), sub: `${health?.migrations.cmsOnlyCount ?? 0} CMS-only pages kept separate` },
              { label: "Comparable CMS mean", value: avgCms !== null ? `${avgCms} ms` : "Unverified", sub: `${comparableCount} comparable pair(s) (same cache, <=10m apart, no redirect)` },
              { label: "Comparable WP mean", value: avgWp !== null ? `${avgWp} ms` : "Unverified", sub: pairedDelta !== null ? (pairedDelta >= 0 ? `CMS ${pairedDelta}% faster (unrounded totals)` : `CMS ${Math.abs(pairedDelta)}% slower (unrounded totals)`) : "No comparable pair yet" },
              { label: "Switched live vs ready", value: `${health?.migrations.cutOver ?? 0} switched`, sub: `${health?.migrations.readyCount ?? 0} ready for switch review` },
            ].map((c) => (
              <div key={c.label} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                <p className="text-xs font-medium text-zinc-600">{c.label}</p>
                <p className="mt-1 text-2xl font-semibold tracking-[-0.025em] text-zinc-950 tabular-nums">{c.value}</p>
                <p className="mt-0.5 text-xs text-zinc-600">{c.sub}</p>
              </div>
            ))}
          </div>

          <div className="mt-6 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs">
            <div className="flex flex-col gap-3 border-b border-zinc-100 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold text-zinc-950">WordPress to Zenith CMS readiness ({visiblePairs.length})</h2>
                <p className="text-xs text-zinc-600">Unpaired CMS-only pages never count as switched. A switch requires confirmed routing, checkout verification, and post-switch checks.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-56">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-500" />
                  <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by slug" aria-label="Filter migration pairs" className="h-9 pl-8" />
                </div>
                <div className="inline-flex h-9 items-center rounded-lg bg-zinc-100 p-1 text-xs">
                  {(["paired", "cms_only", "all"] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStageFilter(f)}
                      className={cn("h-full cursor-pointer rounded-md px-2.5 font-medium text-zinc-700", stageFilter === f && "bg-white text-zinc-950 shadow-xs")}
                    >
                      {f === "cms_only" ? "CMS only" : f === "paired" ? "Paired" : "All"}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {visiblePairs.length > 0 ? (
              <ul className="divide-y divide-zinc-100">
                {visiblePairs.map((p) => {
                  const st = STAGE_LABELS[p.stage] || { label: p.stage, variant: "secondary" as const };
                  return (
                    <li key={p.pairId} className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-sm font-medium text-zinc-950">/{p.slug}/</span>
                          <Badge variant={st.variant}>{st.label}</Badge>
                          {p.speedComparable && p.speedupPct !== null ? (
                            <Badge variant={p.speedupPct >= 0 ? "success" : "warning"}>
                              {p.speedupPct >= 0 ? `${p.speedupPct}% faster TTFB` : `${Math.abs(p.speedupPct)}% slower TTFB`}
                            </Badge>
                          ) : (
                            <Badge variant="outline">Speed unverified</Badge>
                          )}
                          {p.cmsRedirected && <Badge variant="destructive">CMS redirected</Badge>}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-zinc-600">
                          <span>CMS: {p.cmsTtfbMs ? `${p.cmsTtfbMs} ms${p.cmsCacheStatus ? ` (${p.cmsCacheStatus})` : ""}` : "unchecked"}</span>
                          {p.wpUrl && <span>WordPress: {p.wpTtfbMs ? `${p.wpTtfbMs} ms${p.wpCacheStatus ? ` (${p.wpCacheStatus})` : ""}` : "unchecked"}</span>}
                          <span className="inline-flex items-center gap-1">
                            {p.checkoutState === "match" ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : <ShieldAlert className="size-3.5 text-amber-600" />}
                            {p.checkoutState === "match"
                              ? `Checkout matched (${p.cmsCheckoutLinks ?? 0} links)`
                              : p.checkoutState === "not_applicable"
                                ? "Checkout N/A (0 links on both)"
                                : p.checkoutState === "mismatch"
                                  ? `Checkout mismatch (WP ${p.wpCheckoutLinks ?? "?"} vs CMS ${p.cmsCheckoutLinks ?? "?"})`
                                  : "Checkout unverified"}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            {p.trackingState === "match" ? <CheckCircle2 className="size-3.5 text-emerald-600" /> : <ShieldAlert className="size-3.5 text-amber-600" />}
                            {p.trackingState === "match" ? "Markup tags on both (receipts unverified)" : p.trackingState === "mismatch" ? "Tracking markup mismatch" : "Tracking unverified"}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500">
                          {p.speedNote}
                          {p.notes ? ` · ${p.notes}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 text-xs">
                        {p.cmsUrl && (
                          <a href={p.cmsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1.5 font-medium text-zinc-800 hover:bg-zinc-50">
                            CMS <ArrowUpRight className="size-3" />
                          </a>
                        )}
                        {p.wpUrl && (
                          <a href={p.wpUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-md border border-zinc-200 px-2.5 py-1.5 font-medium text-zinc-800 hover:bg-zinc-50">
                            WordPress <ArrowUpRight className="size-3" />
                          </a>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <Gauge className="size-6 text-zinc-400" />
                <p className="text-sm font-medium text-zinc-950">No migration pairs match this filter</p>
              </div>
            )}
          </div>
        </section>
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
