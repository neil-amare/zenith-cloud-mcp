import * as React from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  Clock,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Sparkles,
  X,
} from "lucide-react";

import {
  MONITOR_CATEGORIES,
  type MonitorAskView,
  type MonitorCategory,
  type MonitorSnapshot,
} from "../../../src/auth/monitorData";
import type { MonitorData } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { Hidden, PostForm, SubmitButton } from "@/components/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { consumeQueryParams } from "@/lib/portal";
import { cn } from "@/lib/utils";

type CategoryFilter = "all" | MonitorCategory;

const SOURCE_ICON_MAP: Record<string, "pumble" | "amare_work_web" | "monday" | "zenith_cms" | "wordpress" | "checkout" | "klaviyo_amare" | "google_workspace"> = {
  pumble: "pumble",
  amare: "amare_work_web",
  monday: "monday",
  cms: "zenith_cms",
  wordpress: "wordpress",
  checkout: "checkout",
  klaviyo: "klaviyo_amare",
  gmail: "google_workspace",
  drive: "google_workspace",
};

const CATEGORY_LABEL: Record<MonitorCategory, string> = {
  campaigns: "Campaigns",
  landing_pages: "Landing Pages",
  checkout: "Checkout",
  email_klaviyo: "Email & Klaviyo",
  team_ops: "Team & Comms",
  engineering: "Engineering",
};

function StatusPill({ status }: { status: "complete" | "partial" | "blocked" | "error" | "missing" }) {
  if (status === "complete") {
    return (
      <Badge variant="success">
        <StatusDot tone="success" />
        Live
      </Badge>
    );
  }
  if (status === "partial") {
    return (
      <Badge variant="warning">
        <StatusDot tone="warning" />
        Partial
      </Badge>
    );
  }
  if (status === "missing") {
    return (
      <Badge variant="outline">
        <StatusDot tone="muted" />
        Optional
      </Badge>
    );
  }
  return (
    <Badge variant="destructive">
      <StatusDot tone="destructive" />
      {status === "blocked" ? "Needs sign-in" : "Error"}
    </Badge>
  );
}

function PhTooltip({ label, ph }: { label: string; ph: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className="cursor-default underline decoration-zinc-300 decoration-dotted underline-offset-[3px] outline-none">
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent>{ph}</TooltipContent>
    </Tooltip>
  );
}

function AskCard({ ask }: { ask: MonitorAskView }) {
  const iconId = SOURCE_ICON_MAP[ask.source] || "pumble";
  const isOpen = ask.status === "open";
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <BrandTile id={iconId} size={28} fallbackLabel={ask.source} className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
            <span className="font-medium text-zinc-900">{ask.owner}</span>
            <span aria-hidden="true" className="text-zinc-300">·</span>
            <span className="truncate">{ask.container}</span>
            <span aria-hidden="true" className="text-zinc-300">·</span>
            <PhTooltip label={ask.updatedLabel} ph={ask.updatedPh} />
            <Badge variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">
              {CATEGORY_LABEL[ask.category]}
            </Badge>
            {ask.isPrivate && (
              <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
                <Shield className="mr-0.5 size-3" />
                Private
              </Badge>
            )}
          </div>
          <p className="text-[13.5px] leading-5 text-zinc-800 break-words">{ask.text}</p>
          {ask.evidenceUrl && (
            <a
              href={ask.evidenceUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950"
            >
              Open link
              <ArrowUpRight className="size-3" />
            </a>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5 pl-10 sm:pl-0">
        <PostForm action="/monitor/asks/update">
          <Hidden name="askId" value={ask.id} />
          <Hidden name="status" value={isOpen ? "cleared" : "open"} />
          <SubmitButton size="sm" variant={isOpen ? "outline" : "ghost"}>
            {isOpen ? (
              <>
                <CheckCircle2 className="size-3.5" />
                Mark done
              </>
            ) : (
              <>
                <RotateCcw className="size-3.5" />
                Reopen
              </>
            )}
          </SubmitButton>
        </PostForm>
      </div>
    </li>
  );
}

export function MonitorPage({ data }: { data: MonitorData }) {
  const [snap, setSnap] = React.useState<MonitorSnapshot>(data.snapshot);
  const [windowHours, setWindowHours] = React.useState<number>(data.snapshot.windowHours);
  const [category, setCategory] = React.useState<CategoryFilter>("all");
  const [query, setQuery] = React.useState("");
  const [refreshing, setRefreshing] = React.useState(false);
  const [autoRefresh, setAutoRefresh] = React.useState(true);

  React.useEffect(() => {
    if (data.flash) toast.success(data.flash, { id: "monitor-flash" });
    if (data.error) toast.error(data.error, { id: "monitor-error" });
    consumeQueryParams(["flash", "error"]);
  }, [data.flash, data.error]);

  const fetchFresh = React.useCallback(async (hrs: number, silent = false) => {
    setRefreshing(true);
    try {
      const res = await fetch(`/api/monitor/snapshot?hours=${hrs}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = (await res.json()) as MonitorSnapshot;
      setSnap(next);
      if (!silent) toast.success("Updated from live sync store");
    } catch (e) {
      if (!silent) toast.error(e instanceof Error ? e.message : "Could not refresh snapshot");
    } finally {
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchFresh(windowHours, true);
    }, 60_000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchFresh, windowHours]);

  const q = query.trim().toLowerCase();
  const catOk = (c: MonitorCategory) => category === "all" || c === category;
  const textOk = (...parts: Array<string | null | undefined>) => !q || parts.some((p) => (p || "").toLowerCase().includes(q));

  const openAsks = snap.openAsks.filter((a) => catOk(a.category) && textOk(a.text, a.owner, a.container, a.source));
  const answeredAsks = snap.answeredAsks.filter((a) => catOk(a.category) && textOk(a.text, a.owner, a.container, a.source));
  const tasks = snap.tasks.filter((t) => catOk(t.category) && textOk(t.name, t.boardName, t.groupTitle, t.owner, t.status));
  const events = snap.events.filter((e) => catOk(e.category) && textOk(e.title, e.summary, e.container, e.actor, e.source));
  const actionAlerts = snap.alerts.filter((a) => a.level !== "info");

  return (
    <>
      <AppHeader brand={data.brand} active="monitor" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell">
        <section className="pt-10">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em] text-zinc-950">Live Team Monitor</h1>
                <Badge variant="success">
                  <StatusDot tone="success" />
                  {snap.counts.healthySources} of {snap.counts.totalSources} sources live
                </Badge>
              </div>
              <p className="mt-1 max-w-[70ch] text-sm leading-[22px] text-zinc-500">
                Real-time view across Pumble, Monday, Zenith CMS, WordPress, Checkout, Klaviyo, and your connected workspace accounts. Updated {snap.generatedAtPh}.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Time window" className="inline-flex h-8 items-center rounded-lg bg-zinc-100 p-[3px]">
                {[
                  { hrs: 24, label: "24h" },
                  { hrs: 72, label: "3d" },
                  { hrs: 168, label: "7d" },
                ].map((opt) => (
                  <button
                    key={opt.hrs}
                    type="button"
                    aria-pressed={windowHours === opt.hrs}
                    onClick={() => {
                      setWindowHours(opt.hrs);
                      void fetchFresh(opt.hrs, true);
                    }}
                    className={cn(
                      "inline-flex h-full cursor-pointer items-center rounded-md px-2.5 text-xs font-medium text-zinc-600 transition-colors outline-none hover:text-zinc-950",
                      windowHours === opt.hrs && "bg-white text-zinc-950 shadow-xs",
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setAutoRefresh((v) => !v)}
              >
                <Activity className={cn("size-3.5", autoRefresh ? "text-emerald-600" : "text-zinc-400")} />
                {autoRefresh ? "Auto 60s" : "Paused"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => void fetchFresh(windowHours, false)}
              >
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>

          {/* Top summary strip */}
          <div className="mt-6 grid grid-cols-2 divide-y divide-zinc-200 overflow-hidden rounded-xl border bg-white shadow-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {[
              { label: "Open asks", value: snap.counts.openAsks, sub: `${snap.counts.answeredAsks} recently answered` },
              { label: "Active Monday tasks", value: snap.counts.activeTasks, sub: `Showing latest ${snap.tasks.length}` },
              { label: `Events (${windowHours}h)`, value: snap.counts.eventsInWindow, sub: `Across all synced tools` },
              { label: "Live campaigns", value: snap.counts.activeCampaigns, sub: `${snap.stats.cmsPublished} published CMS pages` },
            ].map((m) => (
              <div key={m.label} className="px-4 py-3.5">
                <p className="text-xs font-medium text-zinc-500">{m.label}</p>
                <p className="mt-1 text-2xl font-semibold tracking-[-0.025em] text-zinc-950 tabular-nums">{m.value.toLocaleString()}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{m.sub}</p>
              </div>
            ))}
          </div>

          {/* Actionable alerts */}
          {actionAlerts.length > 0 && (
            <div className="mt-5 grid gap-2">
              {actionAlerts.map((al, i) => (
                <Alert key={`${al.source}-${i}`} variant={al.level === "error" ? "destructive" : "default"}>
                  {al.level === "error" ? <CircleAlert /> : <AlertTriangle />}
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong className="font-medium text-zinc-950">{al.title}.</strong> {al.detail}
                    </span>
                    <a href="/connections" className="text-xs font-medium underline underline-offset-4">
                      Check connections
                    </a>
                  </AlertDescription>
                </Alert>
              ))}
            </div>
          )}

          {/* Search + Category filter pills */}
          <div className="mt-6 flex flex-col gap-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-[320px]">
                <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-400" />
                <Input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search asks, tasks, campaigns, events"
                  aria-label="Filter monitor items"
                  className="h-8 pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery("")}
                    aria-label="Clear search"
                    className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900"
                  >
                    <X className="size-3.5" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCategory("all")}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors",
                    category === "all"
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-600 hover:text-zinc-950",
                  )}
                >
                  All categories
                </button>
                {MONITOR_CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setCategory(c.id)}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors",
                      category === c.id
                        ? "border-zinc-900 bg-zinc-900 text-white"
                        : "border-zinc-200 bg-white text-zinc-600 hover:text-zinc-950",
                    )}
                  >
                    {c.label}
                    <span className={cn("tabular-nums", category === c.id ? "text-zinc-300" : "text-zinc-400")}>
                      {snap.categoryCounts[c.id]}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Main tabs */}
          <Tabs defaultValue="asks" className="mt-6">
            <TabsList className="w-full justify-start overflow-x-auto sm:w-auto">
              <TabsTrigger value="asks">Open asks ({openAsks.length})</TabsTrigger>
              <TabsTrigger value="tasks">Team tasks ({tasks.length})</TabsTrigger>
              <TabsTrigger value="events">Live feed ({events.length})</TabsTrigger>
              <TabsTrigger value="campaigns">Campaigns &amp; splits ({snap.campaigns.length + snap.splits.length})</TabsTrigger>
              <TabsTrigger value="health">Sync health ({snap.counts.healthySources}/{snap.counts.totalSources})</TabsTrigger>
            </TabsList>

            <TabsContent value="asks" className="mt-4 space-y-6">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Needs attention</h2>
                    <p className="text-xs text-zinc-500">Open questions and action items caught across team channels.</p>
                  </div>
                  <Badge variant="outline" className="tabular-nums">{openAsks.length} open</Badge>
                </div>
                {openAsks.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {openAsks.map((a) => <AskCard key={a.id} ask={a} />)}
                  </ul>
                ) : (
                  <div className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
                    <Sparkles className="size-5 text-zinc-400" />
                    <p className="text-sm font-medium text-zinc-950">All clear here</p>
                    <p className="text-xs text-zinc-500">No open asks match this filter right now.</p>
                  </div>
                )}
              </div>

              {answeredAsks.length > 0 && (
                <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-950">Recently answered</h2>
                      <p className="text-xs text-zinc-500">Auto-detected replies. Reopen any item if it still needs follow-up.</p>
                    </div>
                    <Badge variant="secondary" className="tabular-nums">{answeredAsks.length}</Badge>
                  </div>
                  <ul className="divide-y divide-zinc-100">
                    {answeredAsks.slice(0, 15).map((a) => <AskCard key={a.id} ask={a} />)}
                  </ul>
                </div>
              )}
            </TabsContent>

            <TabsContent value="tasks" className="mt-4">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Latest Monday tasks</h2>
                    <p className="text-xs text-zinc-500">{snap.counts.activeTasks.toLocaleString()} active items tracked across all shared boards.</p>
                  </div>
                </div>
                {tasks.length > 0 ? (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-[13px]">
                      <thead>
                        <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                          <th className="px-4 py-2 font-medium">Task</th>
                          <th className="hidden px-4 py-2 font-medium md:table-cell">Board</th>
                          <th className="px-4 py-2 font-medium">Status</th>
                          <th className="hidden px-4 py-2 font-medium sm:table-cell">Owner</th>
                          <th className="hidden px-4 py-2 font-medium lg:table-cell">Due</th>
                          <th className="px-4 py-2 text-right font-medium">Updated</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-100">
                        {tasks.map((t) => (
                          <tr key={t.id}>
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-zinc-950">{t.name}</p>
                              <p className="text-xs text-zinc-500">{t.groupTitle} · {CATEGORY_LABEL[t.category]}</p>
                            </td>
                            <td className="hidden px-4 py-2.5 text-zinc-600 md:table-cell">{t.boardName}</td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <Badge variant={/publish|done|live|complete/i.test(t.status) ? "success" : /ready|review/i.test(t.status) ? "warning" : "secondary"}>
                                {t.status}
                              </Badge>
                            </td>
                            <td className="hidden px-4 py-2.5 text-zinc-600 sm:table-cell">{t.owner}</td>
                            <td className="hidden px-4 py-2.5 font-mono text-xs text-zinc-500 tabular-nums lg:table-cell">{t.dueDate || "None"}</td>
                            <td className="px-4 py-2.5 text-right whitespace-nowrap text-zinc-500">
                              <PhTooltip label={t.updatedLabel} ph={t.updatedPh} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">No tasks match this filter.</p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="events" className="mt-4">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Unified activity stream</h2>
                    <p className="text-xs text-zinc-500">Showing {events.length} of {snap.counts.eventsInWindow} events in the last {windowHours} hours.</p>
                  </div>
                </div>
                {events.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {events.map((ev) => (
                      <li key={ev.id} className="flex items-start gap-3 px-4 py-3">
                        <BrandTile id={SOURCE_ICON_MAP[ev.source] || "pumble"} size={26} fallbackLabel={ev.source} className="mt-0.5" />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                            <span className="font-medium text-zinc-900">{ev.actor || ev.source}</span>
                            <span aria-hidden="true" className="text-zinc-300">·</span>
                            <span className="truncate">{ev.container}</span>
                            <span aria-hidden="true" className="text-zinc-300">·</span>
                            <PhTooltip label={ev.atLabel} ph={ev.atPh} />
                            <Badge variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">
                              {CATEGORY_LABEL[ev.category]}
                            </Badge>
                          </div>
                          <p className="text-[13.5px] leading-5 text-zinc-800 break-words">{ev.summary}</p>
                          {ev.link && (
                            <a
                              href={ev.link}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-xs text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950"
                            >
                              View source
                              <ArrowUpRight className="size-3" />
                            </a>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">No events in this time window match your filter.</p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="campaigns" className="mt-4 grid gap-6 lg:grid-cols-2">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="border-b border-zinc-100 px-4 py-3">
                  <h2 className="text-sm font-semibold text-zinc-950">Zenith CMS campaigns</h2>
                  <p className="text-xs text-zinc-500">{snap.stats.cmsPages} landing pages ({snap.stats.cmsPublished} published, {snap.stats.cmsDrafts} drafts).</p>
                </div>
                {snap.campaigns.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {snap.campaigns.map((c) => (
                      <li key={c.slug} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-zinc-950">{c.slug}</p>
                          <p className="text-xs text-zinc-500">
                            {c.landingPage ? `Page: ${c.landingPage}` : "Campaign"}
                            {c.endsAt ? ` · Ends ${c.endsAt}` : ""}
                          </p>
                        </div>
                        <Badge variant={c.kind === "active" ? "success" : "warning"}>
                          {c.kind === "active" ? "Running" : "Draft in window"}
                        </Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">No active campaigns found.</p>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="border-b border-zinc-100 px-4 py-3">
                  <h2 className="text-sm font-semibold text-zinc-950">Checkout split tests &amp; Klaviyo</h2>
                  <p className="text-xs text-zinc-500">{snap.stats.klaviyoCampaigns} email campaigns, {snap.stats.klaviyoLiveFlows} live flows.</p>
                </div>
                {snap.splits.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {snap.splits.map((s) => (
                      <li key={s.name} className="flex items-center justify-between gap-3 px-4 py-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-zinc-950">{s.name}</p>
                          <p className="text-xs text-zinc-500">
                            Leader: {s.leader || "TBD"} · {s.visitors.toLocaleString()} visitors · {s.orders.toLocaleString()} orders
                          </p>
                        </div>
                        <Badge variant={/active|running/i.test(s.status) ? "success" : "secondary"}>{s.status}</Badge>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">No active split tests reported.</p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="health" className="mt-4">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Always-on sync health</h2>
                    <p className="text-xs text-zinc-500">Shared sources sync automatically for the whole team. Personal sources sync only for your account.</p>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <a href="/connections">Manage connections</a>
                  </Button>
                </div>
                <ul className="divide-y divide-zinc-100">
                  {snap.sources.map((s) => (
                    <li key={s.source} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <BrandTile id={SOURCE_ICON_MAP[s.source] || "pumble"} size={28} fallbackLabel={s.name} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-zinc-950">{s.name}</span>
                            <StatusPill status={s.status} />
                            <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
                              {s.perTeammate ? "Personal" : "Shared"}
                            </Badge>
                          </div>
                          <p className="text-xs text-zinc-500">
                            {s.lastSyncLabel && s.lastSyncPh ? (
                              <>
                                Synced <PhTooltip label={s.lastSyncLabel} ph={s.lastSyncPh} />
                                {s.fetched !== null && ` · ${s.fetched.toLocaleString()}${s.expected !== null ? ` / ${s.expected.toLocaleString()}` : ""} items`}
                              </>
                            ) : s.perTeammate ? (
                              "Not connected yet. Optional personal add-on."
                            ) : (
                              "Waiting for next scheduled sync."
                            )}
                          </p>
                          {s.lastError && <p className="mt-0.5 text-xs text-red-600">{s.lastError}</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 text-xs text-zinc-500">
                        <Clock className="size-3.5" />
                        {s.newestLabel && s.newestPh ? (
                          <PhTooltip label={`Latest ${s.newestLabel}`} ph={s.newestPh} />
                        ) : (
                          <span>No recent items</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </TabsContent>
          </Tabs>
        </section>
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
