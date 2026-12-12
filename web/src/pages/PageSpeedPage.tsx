import { ResponseBars } from "@/components/ResponseCharts";
import { pageCatalog, matchesCategory, speedGroup, orderPages } from "@/lib/pageCatalog";
import { PageEvidence } from "@/components/PageEvidence";
import * as React from "react";
import { ArrowUpRight, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import type { PageSpeedPageData } from "../../../src/auth/portalData";
import { useSiteHealth } from "@/lib/useSiteHealth";
import type { MigrationStage } from "../../../src/watchdog/types";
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
  ready: { label: "Approved", variant: "warning" },
  cut_over: { label: "Switched live", variant: "success" },
  verified: { label: "Verified post-switch", variant: "success" },
};

export function PageSpeedPage({ data }: { data: PageSpeedPageData }) {
  const { health, delayed, refreshing, reload } = useSiteHealth(data.siteHealth);
  const [query, setQuery] = React.useState(() => new URLSearchParams(location.search).get("q") || "");
  const [sweeping, setSweeping] = React.useState(false);

  const refresh = async () => {
    try {
      await reload(true);
      toast.success("Reloaded latest stored checks");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not refresh");
    }
  };

  const runLiveSweep = async () => {
    setSweeping(true);
    try {
      const res = await fetch("/monitor/site-health/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { result?: { checked?: number } };
      await reload(true);
      toast.success(`Probed ${body.result?.checked ?? 16} priority pages live`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not run live probe");
    } finally {
      setSweeping(false);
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
  const cards = [
    ["Paired pages", matched.length],
    ["Check differences", matched.filter((p) => p.stage === "parity_failed").length],
    ["Approved", health?.migrations.readyCount],
    ["Switched", health?.migrations.cutOver],
  ];
  const rows = React.useMemo(() => pageCatalog(health), [health]);
  const groups = [
    ["all", "All pages"],
    ["paired", "Paired pages"],
    ["cms_only", "CMS only"],
    ["wp_only", "WordPress only"],
    ["checkout", "Checkout pages"],
  ];
  const categories = [
    ["all", "All results"],
    ["campaign", "Campaign pages"],
    ["redirect", "Redirected in this view"],
    ...(migration
      ? [
          ["parity_failed", "Check differences"],
          ["mapped", "Needs review"],
          ["ready", "Approved"],
          ["cut_over", "Switched"],
          ["verified", "Verified"],
        ]
      : [
          ["comparable", "Comparable"],
          ["cms_faster", "CMS faster"],
          ["wp_faster", "WordPress faster"],
          ["equal", "Same time"],
          ["excluded", "Cannot compare"],
        ]),
  ];
  const sortOptions = [
    ["name", "Page name"],
    ...(migration
      ? []
      : [
          ["comparable", "Comparable first"],
          ["slowest", "Slowest reading first"],
          ["gap", "Largest gap first"],
        ]),
  ];
  const params = new URLSearchParams(location.search);
  function initial(options: string[][], key: string, fallback: string) {
    return options.find(([value]) => value === params.get(key))?.[0] ?? fallback;
  }
  const [group, setGroup] = React.useState(() => initial(groups, "group", "paired"));
  const [category, setCategory] = React.useState(() => initial(categories, "result", "all"));
  const [sort, setSort] = React.useState(() => initial(sortOptions, "sort", migration ? "name" : "comparable"));
  const [size, setSize] = React.useState(() =>
    [10, 25, 50].includes(Number(params.get("size"))) ? Number(params.get("size")) : 10,
  );
  const [page, setPage] = React.useState(() => Math.max(1, parseInt(params.get("page") || "1", 10) || 1));
  const startRef = React.useRef<HTMLHeadingElement>(null);
  const searched = rows.filter((row) => row.search.includes(q));
  const scoped = searched.filter((row) => matchesCategory(row, group));
  const filtered = orderPages(
    scoped.filter((row) => matchesCategory(row, category)),
    sort,
  );
  const totalPages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(totalPages, page);
  const first = (current - 1) * size;
  const slice = filtered.slice(first, first + size);
  const comparable = rows.filter((item) => matchesCategory(item, "comparable"));
  const scale = Math.max(0, ...comparable.map((item) => item.slowest));
  const wins = comparable.filter((item) => speedGroup(item) === "cms_faster").length;
  const losses = comparable.filter((item) => speedGroup(item) === "wp_faster").length;
  React.useEffect(() => {
    const url = new URL(location.href);
    for (const [key, value] of Object.entries({ group, result: category, sort, size, page: current, q: query })) {
      if (value) url.searchParams.set(key, String(value));
      else url.searchParams.delete(key);
    }
    history.replaceState(history.state, "", url);
    if (page !== current) setPage(current);
  }, [group, category, sort, size, current, page, query]);
  function goTo(next: number) {
    setPage(next);
    startRef.current?.focus({ preventScroll: true });
    startRef.current?.scrollIntoView({ block: "start" });
  }
  const pagination = (
    <nav aria-label="Page results" className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
      <Button variant="outline" size="sm" disabled={current === 1} onClick={() => goTo(current - 1)}>
        Previous
      </Button>
      <span className="tabular-nums">
        Page {current} of {totalPages}
      </span>
      <Button variant="outline" size="sm" disabled={current === totalPages} onClick={() => goTo(current + 1)}>
        Next
      </Button>
    </nav>
  );
  const field =
    "block mt-1 h-10 w-full min-w-0 rounded-md border border-zinc-300 bg-white px-2 text-sm font-normal text-zinc-900";
  return (
    <>
      <AppHeader brand={data.brand} active="page-speed" user={data.user} mcpUrl={data.mcpUrl} />
      <main className="shell min-w-0" id="main">
        <section className="min-w-0 space-y-5 pt-8">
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
              <Button size="sm" variant="outline" disabled={refreshing || sweeping} onClick={() => void refresh()}>
                <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
                Reload stored
              </Button>
              <Button size="sm" disabled={sweeping || refreshing} onClick={() => void runLiveSweep()}>
                <RefreshCw className={cn("size-4", sweeping && "animate-spin")} />
                Probe live now
              </Button>
            </div>
          </div>
          <p className="max-w-prose text-sm text-zinc-700">
            {migration
              ? "Check the page, purchase options and tracking before you approve a switch. Each decision needs a reviewer and a reference."
              : "Server first-byte response time measured from a Cloudflare Worker, not a real Philippines visitor browser. WordPress APO hits can complete inside the same datacenter in 5 to 20 ms while CMS Worker routes can run in a remote placement. Lower is faster."}
          </p>
          {!health || delayed ? (
            <p role="alert">Updates delayed. Waiting for fresh website checks. Retrying automatically.</p>
          ) : (
            <>
              {!migration ? (
                <section
                  aria-label="Overall speed comparison"
                  className="grid min-w-0 gap-5 rounded-xl border bg-white p-4 md:grid-cols-[3fr_2fr] md:p-6"
                >
                  <figure className="min-w-0 space-y-4">
                    <figcaption className="space-y-1">
                      <h2 className="text-lg font-semibold">Paired server TTFB across comparable pages</h2>
                      <p className="text-sm text-zinc-700">
                        {comparison} (pooled mean ratio across {comparable.length} pairs)
                        {perf?.pairedCmsMedianMs != null && perf?.pairedWpMedianMs != null
                          ? ` · Medians: CMS ${perf.pairedCmsMedianMs} ms, WordPress ${perf.pairedWpMedianMs} ms`
                          : ""}
                      </p>
                    </figcaption>
                    <ResponseBars cms={perf?.pairedCmsMeanMs} wp={perf?.pairedWpMeanMs} />
                    {(perf?.wpFastClusterCount ?? 0) > 0 && (perf?.wpSlowClusterCount ?? 0) > 0 && (
                      <p className="text-xs text-zinc-600">
                        WordPress readings split into two clusters: {perf?.wpFastClusterCount} fast in-colo edge hits (&le;50 ms) and {perf?.wpSlowClusterCount} slower checks (&gt;50 ms). Treat large ratios as datacenter path differences, not full browser load speed.
                      </p>
                    )}
                    {perf?.checkoutMedianApiTtfbMs != null && (
                      <p className="text-xs text-zinc-700">
                        Checkout median API hydration: {perf.checkoutMedianApiTtfbMs} ms
                        {perf.checkoutMedianShellTtfbMs != null ? ` (HTML shell ${perf.checkoutMedianShellTtfbMs} ms)` : ""}
                      </p>
                    )}
                  </figure>
                  <div className="min-w-0 space-y-2 md:border-l md:pl-5">
                    <p className="text-sm font-semibold">
                      {comparable.length} of {matched.length} pairs can be compared
                    </p>
                    <div className="flex h-3 overflow-hidden rounded-sm bg-zinc-100" aria-hidden="true">
                      <div className="bg-teal-700" style={{ width: (100 * wins) / (comparable.length || 1) + "%" }} />
                      <div
                        className="bg-indigo-600"
                        style={{ width: (100 * losses) / (comparable.length || 1) + "%" }}
                      />
                    </div>
                    <p className="text-xs text-zinc-700">
                      CMS faster on {wins} · WordPress faster on {losses} · Tied on {comparable.length - wins - losses}
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setGroup("paired");
                        setCategory("excluded");
                        setQuery("");
                        goTo(1);
                      }}
                    >
                      See {matched.length - comparable.length} excluded pairs
                    </Button>
                  </div>
                </section>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {cards.map(([label, value]) => (
                    <div key={label} className="rounded-xl border bg-white p-3">
                      <p className="text-xs font-medium text-zinc-600">{label}</p>
                      <p className="mt-1 text-lg font-semibold tabular-nums">{value ?? "Waiting"}</p>
                    </div>
                  ))}
                </div>
              )}
              <p className="text-xs text-zinc-700">
                {health.generatedAtPh} ·{" "}
                {migration
                  ? "Similar page names suggest a pair. Only a confirmed routing change counts as switched."
                  : `Paired checks count when both sides pass without redirecting, share the same cache label, are within their per-page freshness window (15 min to 4 hr), and were probed within 10 minutes of each other. Showing ${rows.length} rows across ${health.counts.totalTargets} monitored targets (${perf?.redirectedCount ?? 0} redirected across all targets).`}
              </p>
              <div className="rounded-xl border bg-white">
                <div className="space-y-3 border-b p-4">
                  <h2 ref={startRef} tabIndex={-1} className="scroll-mt-20 font-semibold focus:outline-none">
                    Browse pages
                  </h2>
                  <div className="grid min-w-0 grid-cols-1 gap-3 text-xs font-medium text-zinc-700 sm:grid-cols-2 lg:grid-cols-5">
                    <label className="min-w-0">
                      Search pages
                      <Input
                        type="search"
                        placeholder="Page or campaign"
                        value={query}
                        className={field}
                        onChange={(e) => {
                          setQuery(e.target.value);
                          setPage(1);
                        }}
                      />
                    </label>
                    <label className="min-w-0">
                      Website
                      <select
                        className={field}
                        value={group}
                        onChange={(e) => {
                          setGroup(e.target.value);
                          setCategory("all");
                          setPage(1);
                        }}
                      >
                        {groups.map(([v, label]) => (
                          <option key={v} value={v}>
                            {label} ({searched.filter((row) => matchesCategory(row, v)).length})
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="min-w-0">
                      Show
                      <select
                        className={field}
                        value={category}
                        onChange={(e) => {
                          setCategory(e.target.value);
                          setPage(1);
                        }}
                      >
                        {categories.map(([v, label]) => (
                          <option key={v} value={v}>
                            {label} ({scoped.filter((row) => matchesCategory(row, v)).length})
                          </option>
                        ))}
                      </select>
                    </label>
                    {!migration && (
                      <label className="min-w-0">
                        Sort by
                        <select
                          className={field}
                          value={sort}
                          onChange={(e) => {
                            setSort(e.target.value);
                            setPage(1);
                          }}
                        >
                          {sortOptions.map(([v, label]) => (
                            <option key={v} value={v}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <label className="min-w-0">
                      Rows per page
                      <select
                        className={field}
                        value={size}
                        onChange={(e) => {
                          setSize(Number(e.target.value));
                          setPage(1);
                        }}
                      >
                        {[10, 25, 50].map((n) => (
                          <option key={n}>{n}</option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p role="status" className="text-sm tabular-nums">
                      {filtered.length ? first + 1 : 0} to {first + slice.length} of {filtered.length} results
                    </p>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setQuery("");
                        setCategory("all");
                        setGroup("all");
                        setPage(1);
                      }}
                    >
                      Clear filters
                    </Button>
                  </div>
                </div>
                {totalPages > 1 && <div className="border-b">{pagination}</div>}
                <ul className="divide-y">
                  {slice.map((item) => {
                    if ("target" in item) {
                      const t = item.target;
                      const isCheckout = item.kind === "checkout";
                      return (
                        <li key={t.targetId} className="space-y-2 break-words p-4 text-sm">
                          <a href={t.url} className="inline-flex min-h-8 items-center font-semibold underline">
                            {t.slug}
                          </a>
                          {t.verdict !== "pass" && (
                            <Badge variant={t.verdict === "fail" ? "destructive" : "warning"} className="ml-2">
                              {t.verdict === "fail" ? `Failing (HTTP ${t.httpStatus || "err"})` : t.verdict}
                            </Badge>
                          )}
                          <p>
                            {isCheckout
                              ? `Checkout · API ${t.telemetry?.checkoutApiTtfbMs ? t.telemetry.checkoutApiTtfbMs + " ms" : "pending"} (HTTP ${(t.telemetry?.checkoutApiStatus ?? t.httpStatus) || "pending"}) · Shell ${t.ttfbMs ? t.ttfbMs + " ms" : "pending"}`
                              : `WordPress only${migration ? "" : t.ttfbMs ? " · " + t.ttfbMs + " ms" : " · Waiting"}`}
                            {t.redirected ? " · Redirected" : ""}
                            {t.stale ? " · Overdue" : ""}
                          </p>
                          <PageEvidence target={t.targetId} admin={data.user.role === "admin"} />
                        </li>
                      );
                    }
                    const p = item.pair;
                    const difference = (p.cmsTtfbMs ?? 0) - (p.wpTtfbMs ?? 0);
                    return (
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
                          {!migration && !p.wpUrl && p.cmsVerdict && p.cmsVerdict !== "pass" && (
                            <Badge variant={p.cmsVerdict === "fail" ? "destructive" : "warning"}>
                              {p.cmsVerdict === "fail" ? `Failing (HTTP ${p.cmsHttpStatus || "err"})` : p.cmsVerdict}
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
                            {p.speedComparable ? (
                              <>
                                <ResponseBars cms={p.cmsTtfbMs} wp={p.wpTtfbMs} maximum={scale} />
                                <p className="text-sm font-medium">
                                  {difference === 0
                                    ? "Same response time"
                                    : (difference < 0 ? "CMS" : "WordPress") +
                                      " responded " +
                                      Math.abs(difference) +
                                      " ms sooner"}
                                </p>
                              </>
                            ) : (
                              <p className="text-sm tabular-nums">
                                CMS {p.cmsTtfbMs ? p.cmsTtfbMs + " ms" : "pending"} {p.cmsCacheStatus}
                                {p.wpUrl &&
                                  " · WordPress " +
                                    (p.wpTtfbMs ? p.wpTtfbMs + " ms" : "pending") +
                                    " " +
                                    p.wpCacheStatus}
                              </p>
                            )}
                            {p.wpUrl && <p className="break-words text-xs text-zinc-600">{p.speedNote}</p>}
                            {(p.cmsPlacement || p.wpApoVia) && (
                              <p className="break-words text-xs text-zinc-500">
                                {[p.cmsPlacement ? `CMS placement: ${p.cmsPlacement}` : "", p.wpApoVia ? `WP edge: ${p.wpApoVia}` : ""]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            )}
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
                    );
                  })}
                </ul>
                {filtered.length === 0 && <p className="p-5 text-sm">No matching pages in this view.</p>}
                {totalPages > 1 && <div className="border-t">{pagination}</div>}
              </div>
            </>
          )}
        </section>
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
