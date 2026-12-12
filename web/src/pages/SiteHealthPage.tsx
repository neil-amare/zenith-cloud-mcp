import { PageEvidence, siteData } from "@/components/PageEvidence";
import type { WatchdogIncidentView } from "../../../src/watchdog/types";
import * as React from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  ExternalLink,
  Gauge,
  Globe,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";

import type { SiteHealthPageData } from "../../../src/auth/portalData";
import type { ProbeVerdict, SiteHealthSummary } from "../../../src/watchdog/types";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

const PAGE_SIZE = 10;

function VerdictBadge({ verdict }: { verdict: ProbeVerdict }) {
  if (verdict === "pass") {
    return (
      <Badge variant="success">
        <StatusDot tone="success" />
        Passing
      </Badge>
    );
  }
  if (verdict === "warn") {
    return (
      <Badge variant="warning">
        <StatusDot tone="warning" />
        Needs review
      </Badge>
    );
  }
  if (verdict === "fail" || verdict === "blocked") {
    return (
      <Badge variant="destructive">
        <StatusDot tone="destructive" />
        {verdict === "blocked" ? "Blocked" : "Failing"}
      </Badge>
    );
  }
  return (
    <Badge variant="outline">
      <StatusDot tone="muted" />
      Not checked yet
    </Badge>
  );
}

export function SiteHealthPage({ data }: { data: SiteHealthPageData }) {
  const [health, setHealth] = React.useState<SiteHealthSummary | null>(data.siteHealth);
  const [query, setQuery] = React.useState("");
  const [statusFilter, setStatusFilter] = React.useState<"all" | "issues" | "pass" | "redirected" | "overdue">("all");
  const [page, setPage] = React.useState(1);
  const [site, setSite] = React.useState("all");
  const listTitle = React.useRef<HTMLHeadingElement>(null);
  const [sweeping, setSweeping] = React.useState(false);
  const [recheckingId, setRecheckingId] = React.useState<string | null>(null);
  const [ackingId, setAckingId] = React.useState<string | null>(null);

  const [archive, setArchive] = React.useState(false);
  const [offset, setOffset] = React.useState(0);
  const [incidentRows, setIncidentRows] = React.useState<{incidents:WatchdogIncidentView[];total:number}>();
  const [incidentError, setIncidentError] = React.useState(false);
  const [revision, setRevision] = React.useState(0);
  React.useEffect(() => {
    let active = true;
    setIncidentRows(undefined);
    setIncidentError(false);
    siteData<{incidents:WatchdogIncidentView[];total:number}>("?incidents="+(archive?"resolved":"open")+"&offset="+offset)
      .then(page=>{if(active) setIncidentRows(page);})
      .catch(()=>{if(active) setIncidentError(true);});
    return () => { active=false; };
  }, [archive, offset, revision, health?.generatedAt]);
  const incidents = incidentRows?.incidents ?? (!archive && !offset ? health?.incidents ?? [] : []);
  async function incidentAction(id:string, action:"claim"|"escalate") {
    setAckingId(id);
    try {
      await siteData("",{action,id});
      setRevision(r=>r+1);
      toast.success(action==="claim"?"You own this incident":"Incident flagged for escalation");
    } catch { toast.error("Could not change this incident. Refresh the list."); }
    finally { setAckingId(null); }
  }

  const reload = React.useCallback(async (force = false) => {
    const res = await fetch(`/api/site-health${force ? "?force=1" : ""}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as { siteHealth?: SiteHealthSummary | null };
    if (!body.siteHealth) throw new Error("No current results");
    setHealth(body.siteHealth);
  }, []);

  const runSweep = async () => {
    setSweeping(true);
    try {
      const res = await fetch("/monitor/site-health/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { result?: { checked?: number; summary?: SiteHealthSummary } };
      if (body.result?.summary) setHealth(body.result.summary);
      else await reload(true);
      toast.success(`Checked ${body.result?.checked ?? 16} priority pages live`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not run live check");
    } finally {
      setSweeping(false);
    }
  };

  const recheckOne = async (targetId: string) => {
    setRecheckingId(targetId);
    try {
      const res = await fetch("/monitor/site-health/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ target: targetId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (!(await res.json() as {result?:{ok?:boolean}}).result?.ok) throw new Error("Page could not be checked");
      await reload(true);
      toast.success(`Rechecked ${targetId}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Recheck failed");
    } finally {
      setRecheckingId(null);
    }
  };

  const ackIncident = async (incidentId: string) => {
    setAckingId(incidentId);
    try {
      const res = await fetch("/monitor/incidents/ack", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ incidentId }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await reload(true);
      toast.success("Incident acknowledged");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not acknowledge");
    } finally {
      setAckingId(null);
    }
  };

  const q = query.trim().toLowerCase();
  const allTargets = health?.targets || [];
  const filteredTargets = React.useMemo(() => {
    return allTargets.filter((t) => {
      if (site === "campaign" && !t.campaignSlug) return false;
      if (site !== "campaign" && site !== "all" && site !== t.source) return false;
      if (statusFilter === "overdue" && !t.stale) return false;
      if (statusFilter === "issues" && t.verdict === "pass" && !t.stale) return false;
      if (statusFilter === "pass" && (t.verdict !== "pass" || t.stale)) return false;
      if (statusFilter === "redirected" && !t.redirected) return false;
      if (!q) return true;
      return (
        t.slug.toLowerCase().includes(q) ||
        t.title.toLowerCase().includes(q) ||
        t.url.toLowerCase().includes(q) ||
        t.source.toLowerCase().includes(q)
      );
    });
  }, [allTargets, q, statusFilter, site]);

  const pages = Math.max(1, Math.ceil(filteredTargets.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const start = (current - 1) * PAGE_SIZE;
  const shownTargets = filteredTargets.slice(start, start + PAGE_SIZE);
  function navigateTo(next: number) {
    setPage(next);
    listTitle.current?.focus({ preventScroll: true });
    listTitle.current?.scrollIntoView({ block: "start" });
  }
  const pager = pages > 1 && (
    <nav className="flex flex-wrap items-center justify-between gap-2 border-y p-3 text-sm" aria-label="Monitored pages">
      <Button size="sm" variant="outline" disabled={current === 1} onClick={() => navigateTo(current - 1)}>Previous</Button>
      <span role="status">Page {current} of {pages}</span>
      <Button size="sm" variant="outline" disabled={current === pages} onClick={() => navigateTo(current + 1)}>Next</Button>
    </nav>
  );
  const counts = health?.counts;
  const currentPass = allTargets.filter(t=>t.verdict==="pass" && !t.stale).length;

  return (
    <>
      <AppHeader brand={data.brand} active="site-health" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell min-w-0">
        <section className="pt-10">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em] text-zinc-950">Website health</h1>
                {counts && (
                  <Badge variant={counts.failing + counts.blocked > 0 ? "destructive" : counts.warning + counts.staleTargets + counts.unchecked > 0 ? "warning" : "success"}>
                    <StatusDot tone={counts.failing + counts.blocked > 0 ? "destructive" : counts.warning + counts.staleTargets + counts.unchecked > 0 ? "warning" : "success"} />
                    {currentPass} of {counts.totalTargets} current and passing
                  </Badge>
                )}
              </div>
              <p className="mt-1 max-w-[68ch] text-sm leading-6 text-zinc-600">
                These checks cover page responses, checkout links and tracking tags. Open a page history to check the purchase path.
                {health?.generatedAtPh ? ` Updated ${health.generatedAtPh}.` : ""}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm" variant="outline">
                <a href="/page-speed">
                  <Gauge className="size-3.5" />
                  Page speed
                </a>
              </Button>
              <Button type="button" size="sm" onClick={() => void runSweep()} disabled={sweeping}>
                <RefreshCw className={cn("size-3.5", sweeping && "animate-spin")} />
                {sweeping ? "Checking 16 priority pages..." : "Recheck 16 priority pages"}
              </Button>
            </div>
          </div>

          {!counts && <p role="alert" className="mt-4">Website checks are unavailable. Refresh the page to try again.</p>}
          {counts && (
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "Monitored targets", value: counts.totalTargets.toLocaleString(), sub: `${counts.checkedTargets} checked, ${counts.unchecked} waiting` },
                { label: "Passing checks", value: currentPass.toLocaleString(), sub: `${counts.warning} warnings, ${counts.failing} failing, ${counts.blocked} blocked` },
                { label: "Open incidents", value: counts.openIncidents.toLocaleString(), sub: `${counts.criticalIncidents} critical right now` },
                { label: "Overdue checks", value: counts.staleTargets, sub: `${health?.performance.redirectedCount ?? 0} redirects · ${counts.unchecked} waiting` },
              ].map((c) => (
                <div key={c.label} className="rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
                  <p className="text-xs font-medium text-zinc-600">{c.label}</p>
                  <p className="mt-1 text-2xl font-semibold tracking-[-0.025em] text-zinc-950 tabular-nums">{c.value}</p>
                  <p className="mt-0.5 text-xs text-zinc-600">{c.sub}</p>
                </div>
              ))}
            </div>
          )}

          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" variant={archive?"outline":"default"} onClick={()=>{setOffset(0);setArchive(false);}}>Open incidents</Button>
            <Button size="sm" variant={archive?"default":"outline"} onClick={()=>{setOffset(0);setArchive(true);}}>Recovery history</Button>
            {offset>0 && <Button size="sm" variant="outline" onClick={()=>setOffset(offset-50)}>Previous</Button>}
            {incidentRows && offset+incidents.length<incidentRows.total && <Button size="sm" variant="outline" onClick={()=>setOffset(offset+50)}>Next 50</Button>}
          </div>
          {incidentError && <p role="alert">Could not refresh incidents.</p>}
          {incidentRows && !incidents.length && <p className="mt-2 text-sm">{archive?"No recoveries recorded.":"No open website incidents."}</p>}
          {health && incidents.length > 0 && (
            <div className="mt-6 overflow-hidden rounded-xl border border-red-200 bg-white shadow-xs">
              <div className="flex items-center justify-between gap-2 border-b border-red-100 bg-red-50/70 px-4 py-3">
                <div className="flex items-center gap-2">
                  <CircleAlert className="size-4 text-red-700" />
                  <h2 className="text-sm font-semibold text-red-950">{archive?"Recovered":"Open incidents"} ({incidentRows?.total ?? counts?.openIncidents})</h2>
                </div>
              </div>
              <ul className="divide-y divide-zinc-100">
                {incidents.map((inc) => (
                  <li key={inc.incidentId} className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={inc.severity === "critical" ? "destructive" : "warning"}>{inc.severity}</Badge>
                        <span className="text-sm font-medium text-zinc-950">{inc.title}</span>
                        {inc.owner && <Badge variant="secondary">Owner {inc.owner}</Badge>}
                        {inc.escalatedPh && <Badge variant="warning">Escalated {inc.escalatedPh}</Badge>}
                        {inc.resolvedPh && <Badge variant="success">Recovered {inc.resolvedPh}</Badge>}
                        {inc.ackBy && <Badge variant="secondary">Acknowledged by {inc.ackBy}</Badge>}
                      </div>
                      <p className="text-xs leading-5 text-zinc-700">{inc.detail}</p>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-zinc-600">
                        <span>First seen {inc.openedPh}</span>
                        <span>Last seen {inc.lastSeenPh}</span>
                        {inc.url && (
                          <a href={inc.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-zinc-950">
                            Open page <ArrowUpRight className="size-3" />
                          </a>
                        )}
                      </div>
                    </div>
                    {!archive && <div className="flex flex-wrap gap-2">
                      {!inc.owner && <Button size="sm" variant="outline" disabled={!!ackingId} onClick={()=>void incidentAction(inc.incidentId,"claim")}>Take ownership</Button>}
                      {!inc.escalatedPh && <Button size="sm" variant="outline" disabled={!!ackingId} onClick={()=>void incidentAction(inc.incidentId,"escalate")}>Flag for escalation</Button>}
                    </div>}
                    {!archive && !inc.ackBy && (
                      <Button type="button" size="sm" variant="outline" disabled={ackingId === inc.incidentId} onClick={() => void ackIncident(inc.incidentId)}>
                        Acknowledge
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Full searchable monitored pages list */}
          <div className="mt-6 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-xs">
            <div className="flex flex-col gap-3 border-b border-zinc-100 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 tabIndex={-1} ref={listTitle} className="scroll-mt-20 text-sm font-semibold text-zinc-950">Monitored pages ({filteredTargets.length} of {allTargets.length})</h2>
                <p className="text-xs text-zinc-600">Search every monitored CMS and WordPress URL. Checking verifies live HTTP status, checkout buttons against Checkout inventory, and analytics script tags in page HTML.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select className="h-9 max-w-full rounded-md border px-2 text-sm" aria-label="Website" value={site} onChange={e => { setSite(e.target.value); setPage(1); }}>
                  <option value="all">All websites</option>
                  <option value="cms">Zenith CMS</option>
                  <option value="wordpress">WordPress</option>
                  <option value="campaign">Campaign pages</option>
                </select>
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-500" />
                  <Input
                    type="search"
                    value={query}
                    onChange={(e) => { setQuery(e.target.value); setPage(1); }}
                    placeholder="Search any slug or URL"
                    aria-label="Search monitored pages"
                    className="h-9 pr-8 pl-8"
                  />
                  {query && (
                    <button type="button" onClick={() => {setQuery(""); setPage(1);}} aria-label="Clear search" className="absolute grid size-7 place-items-center top-1/2 right-2 -translate-y-1/2 text-zinc-500 hover:text-zinc-950">
                      <X className="size-3.5" />
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-lg bg-zinc-100 p-1 text-xs">
                  {(["all", "issues", "pass", "redirected", "overdue"] as const).map((f) => (
                    <button
                      key={f}
                      aria-pressed={statusFilter === f}
                      type="button"
                      onClick={() => { setStatusFilter(f); setPage(1); }}
                      className={cn(
                        "min-h-8 cursor-pointer rounded-md px-2.5 font-medium capitalize text-zinc-700",
                        statusFilter === f && "bg-white text-zinc-950 shadow-xs",
                      )}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {shownTargets.length > 0 ? (
              <>
                {pager}
                <ul className="divide-y divide-zinc-100">
                  {shownTargets.map((t) => (
                    <li key={t.targetId} className="flex flex-col gap-2.5 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {t.stale ? <Badge variant="warning">Check overdue</Badge> : <VerdictBadge verdict={t.verdict} />}
                          <Badge variant="outline" className="text-[11px] uppercase">{t.source}</Badge>
                          <a href={t.url} target="_blank" rel="noreferrer" className="inline-flex min-h-8 min-w-0 items-center break-all text-sm font-medium text-zinc-950 hover:underline">
                            {t.title || t.slug}
                          </a>
                          {t.campaignSlug && <Badge variant="secondary">Campaign: {t.campaignSlug}</Badge>}
                          {t.redirected && <Badge variant="warning">Redirected</Badge>}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-zinc-600">
                          <span className="font-mono">HTTP {t.httpStatus || "pending"}</span>
                          <span className="tabular-nums">{t.ttfbMs ? `${t.ttfbMs} ms server response` : "Not timed yet"}</span>
                          {t.cacheStatus && <span>Cache: {t.cacheStatus}</span>}
                          <span>
                            {t.checkoutLinksCount > 0
                              ? `${t.checkoutLinksCount} checkout URLs · ${t.inventoryChecked ? "Paths in inventory" : "Review needed"}`
                              : "No checkout links in HTML"}
                          </span>
                          <span>
                            {!t.checkedPh ? "Waiting for check" : t.trackingEvidence === "not_applicable"
                              ? "Service endpoint"
                              : t.trackingOk
                                ? "Tracking markup present"
                                : "No tracking script found"}
                          </span>
                          {t.checkedLabel && <span title={t.checkedPh || ""}>Checked {t.checkedLabel}</span>}
                          {t.stale && t.duePh && <span>Scheduled for {t.duePh}</span>}
                        </div>
                        {t.kind==="landing_page" && t.checkedPh && <PageEvidence target={t.targetId} admin={data.user.role==="admin"}/>}
                        {t.redirected && t.finalUrl && (
                          <p className="text-xs text-amber-800 break-all">Final destination: {t.finalUrl}</p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <Button asChild size="sm" variant="ghost">
                          <a href={t.url} target="_blank" rel="noreferrer" aria-label={`Open ${t.slug}`}>
                            <ExternalLink className="size-3.5" />
                            Visit
                          </a>
                        </Button>
                        <Button type="button" size="sm" variant="outline" disabled={recheckingId === t.targetId} onClick={() => void recheckOne(t.targetId)}>
                          <RefreshCw className={cn("size-3.5", recheckingId === t.targetId && "animate-spin")} />
                          Recheck
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
                {pager}
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
                <Globe className="size-6 text-zinc-400" />
                <p className="text-sm font-medium text-zinc-950">{q ? `No monitored pages match "${query}"` : "No pages in this filter"}</p>
                <p className="text-xs text-zinc-600">Try clearing the filter or running a live check.</p>
              </div>
            )}
          </div>
        </section>
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
