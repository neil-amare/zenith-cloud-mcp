import * as React from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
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
  type MonitorCalendarItem,
  type MonitorCategory,
  type MonitorDayActivity,
  type MonitorOwnerLoad,
  type MonitorSnapshot,
} from "../../../src/auth/monitorData";
import type { MonitorData } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { consumeQueryParams } from "@/lib/portal";
import { cn } from "@/lib/utils";

type CategoryFilter = "all" | MonitorCategory;
type MonitorTab = "asks" | "calendar" | "tasks" | "events" | "campaigns" | "health";

const VALID_TABS: readonly MonitorTab[] = ["asks", "calendar", "tasks", "events", "campaigns", "health"];
const VALID_CATS = new Set<string>(MONITOR_CATEGORIES.map((c) => c.id));
const LAST_SEEN_KEY = "zenith_monitor_last_seen_ms";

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

function formatRelativeUntil(iso: string | null): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const diffMin = Math.round((ms - Date.now()) / 60_000);
  if (diffMin <= 0) return "Ending now";
  if (diffMin < 60) return `Ends in ${diffMin}m`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 48) return `Ends in ${hrs}h`;
  return `Ends in ${Math.round(hrs / 24)}d`;
}

function formatRelativeSince(iso: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "just now";
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins} min ago`;
  return `${Math.round(mins / 60)} hr ago`;
}

function StatusPill({ status, perTeammate }: { status: "complete" | "partial" | "blocked" | "error" | "missing"; perTeammate?: boolean }) {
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
    return perTeammate ? (
      <Badge variant="outline">
        <StatusDot tone="muted" />
        Optional
      </Badge>
    ) : (
      <Badge variant="destructive">
        <StatusDot tone="destructive" />
        Not syncing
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
        <button
          type="button"
          aria-label={`${label} (${ph})`}
          className="inline cursor-default rounded-sm underline decoration-zinc-300 decoration-dotted underline-offset-[3px] focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1 focus-visible:outline-none"
        >
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{ph}</TooltipContent>
    </Tooltip>
  );
}

function AskCard({
  ask,
  busy,
  isNew,
  onToggle,
}: {
  ask: MonitorAskView;
  busy: boolean;
  isNew: boolean;
  onToggle: (ask: MonitorAskView, nextStatus: "cleared" | "open") => void;
}) {
  const iconId = SOURCE_ICON_MAP[ask.source] || "pumble";
  const isOpen = ask.status === "open";
  return (
    <li className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between">
      <div className="flex min-w-0 flex-1 items-start gap-3">
        <BrandTile id={iconId} size={28} fallbackLabel={ask.source} className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
            {isNew && <span aria-label="New since last visit" className="inline-block size-1.5 rounded-full bg-emerald-500" />}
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
        <Button
          type="button"
          size="sm"
          variant={isOpen ? "outline" : "ghost"}
          disabled={busy}
          onClick={() => onToggle(ask, isOpen ? "cleared" : "open")}
          className="focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1"
        >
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
        </Button>
      </div>
    </li>
  );
}

function ActivityChart({ days }: { days: MonitorDayActivity[] }) {
  const maxVal = Math.max(1, ...days.map((d) => d.count));
  const total = days.reduce((s, d) => s + d.count, 0);
  return (
    <div className="rounded-xl border bg-white p-4 shadow-xs">
      <div className="flex items-baseline justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950">7-day sync activity</h2>
          <p className="text-xs text-zinc-500">Captured events per Manila day across all synced tools.</p>
        </div>
        <span className="font-mono text-xs text-zinc-500 tabular-nums">{total.toLocaleString()} total</span>
      </div>
      <div className="mt-4 grid grid-cols-7 items-end gap-1.5 pt-2 sm:gap-2" style={{ height: 112 }}>
        {days.map((d) => {
          const pct = Math.max(d.count > 0 ? 10 : 3, Math.round((d.count / maxVal) * 100));
          const shortDay = d.label.split(" ").pop() || d.label;
          return (
            <div key={d.dateKey} className="flex h-full min-w-0 flex-col items-center justify-end gap-1.5">
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{d.count}</span>
              <div className="flex w-full flex-1 items-end">
                <div
                  title={`${d.label}: ${d.count} events`}
                  className={cn("w-full rounded-t-md transition-all", d.count > 0 ? "bg-zinc-900" : "bg-zinc-100")}
                  style={{ height: `${pct}%` }}
                />
              </div>
              <span className="truncate text-[11px] text-zinc-500 sm:hidden">{shortDay}</span>
              <span className="hidden truncate text-[11px] text-zinc-500 sm:inline">{d.label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WorkloadPanel({
  owners,
  categoryCounts,
  activeCategory,
  onPickCategory,
}: {
  owners: MonitorOwnerLoad[];
  categoryCounts: Record<MonitorCategory, number>;
  activeCategory: CategoryFilter;
  onPickCategory: (c: CategoryFilter) => void;
}) {
  const maxCat = Math.max(1, ...Object.values(categoryCounts));
  const maxOwner = Math.max(1, ...owners.map((o) => o.tasks));
  return (
    <div className="grid gap-4 rounded-xl border bg-white p-4 shadow-xs sm:grid-cols-2">
      <div>
        <h2 className="text-sm font-semibold text-zinc-950">By category</h2>
        <p className="text-xs text-zinc-500">Loaded items across asks, tasks, and feed. Click to filter.</p>
        <div className="mt-3 grid gap-2">
          {MONITOR_CATEGORIES.map((c) => {
            const n = categoryCounts[c.id] || 0;
            const w = Math.max(n > 0 ? 6 : 0, Math.round((n / maxCat) * 100));
            const selected = activeCategory === c.id;
            return (
              <button
                key={c.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onPickCategory(selected ? "all" : c.id)}
                className={cn(
                  "group flex w-full cursor-pointer flex-col gap-1 rounded-md p-1.5 text-left transition-colors hover:bg-zinc-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none",
                  selected && "bg-zinc-900/5 ring-1 ring-zinc-900/15",
                )}
              >
                <div className="flex items-center justify-between text-xs">
                  <span className={cn("font-medium", selected ? "text-zinc-950" : "text-zinc-700")}>{c.label}</span>
                  <span className="font-mono text-zinc-500 tabular-nums">{n}</span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                  <div
                    className={cn("h-full rounded-full transition-all", selected ? "bg-zinc-950" : "bg-zinc-600")}
                    style={{ width: `${w}%` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>
      <div className="border-t border-zinc-100 pt-4 sm:border-t-0 sm:border-l sm:pt-0 sm:pl-4">
        <h2 className="text-sm font-semibold text-zinc-950">Team workload</h2>
        <p className="text-xs text-zinc-500">Top owners across latest active Monday tasks.</p>
        {owners.length > 0 ? (
          <div className="mt-3 grid gap-2.5">
            {owners.map((o) => {
              const w = Math.max(8, Math.round((o.tasks / maxOwner) * 100));
              return (
                <div key={o.owner} className="grid gap-1">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-zinc-800">{o.owner}</span>
                    <span className="shrink-0 font-mono text-zinc-500 tabular-nums">
                      {o.tasks} ({o.ready} ready)
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                    <div className="h-full rounded-full bg-zinc-700" style={{ width: `${w}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="mt-4 text-xs text-zinc-500">No assigned Monday tasks yet.</p>
        )}
      </div>
    </div>
  );
}

function TeamCalendarView({ items, todayKey }: { items: MonitorCalendarItem[]; todayKey: string }) {
  const parseYmd = (dk: string) => {
    const p = dk.split("-").map(Number);
    return { y: p[0] || 2026, m: (p[1] || 12) - 1, d: p[2] || 1 };
  };
  const init = parseYmd(todayKey);
  const [year, setYear] = React.useState(init.y);
  const [monthIdx, setMonthIdx] = React.useState(init.m);
  const [selectedDay, setSelectedDay] = React.useState<string>(todayKey);
  const prevTodayRef = React.useRef(todayKey);

  React.useEffect(() => {
    if (prevTodayRef.current !== todayKey) {
      if (selectedDay === prevTodayRef.current) {
        setSelectedDay(todayKey);
        const p = parseYmd(todayKey);
        setYear(p.y);
        setMonthIdx(p.m);
      }
      prevTodayRef.current = todayKey;
    }
  }, [todayKey, selectedDay]);

  const byDay = React.useMemo(() => {
    const m = new Map<string, MonitorCalendarItem[]>();
    for (const it of items) {
      const list = m.get(it.dateKey) || [];
      list.push(it);
      m.set(it.dateKey, list);
    }
    return m;
  }, [items]);

  const firstOfMonth = new Date(Date.UTC(year, monthIdx, 1));
  const startWeekday = firstOfMonth.getUTCDay();
  const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
  const monthLabel = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(firstOfMonth);

  const cells: Array<{ dateKey: string | null; dayNum: number | null }> = [];
  for (let i = 0; i < startWeekday; i++) cells.push({ dateKey: null, dayNum: null });
  for (let d = 1; d <= daysInMonth; d++) {
    const dk = `${year}-${String(monthIdx + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    cells.push({ dateKey: dk, dayNum: d });
  }

  const jumpToMonth = (nextY: number, nextM: number) => {
    setYear(nextY);
    setMonthIdx(nextM);
    const maxDay = new Date(Date.UTC(nextY, nextM + 1, 0)).getUTCDate();
    const curDay = Math.min(parseYmd(selectedDay).d, maxDay);
    setSelectedDay(`${nextY}-${String(nextM + 1).padStart(2, "0")}-${String(curDay).padStart(2, "0")}`);
  };

  const prevMonth = () => {
    if (monthIdx === 0) jumpToMonth(year - 1, 11);
    else jumpToMonth(year, monthIdx - 1);
  };
  const nextMonth = () => {
    if (monthIdx === 11) jumpToMonth(year + 1, 0);
    else jumpToMonth(year, monthIdx + 1);
  };
  const goToday = () => {
    const p = parseYmd(todayKey);
    setYear(p.y);
    setMonthIdx(p.m);
    setSelectedDay(todayKey);
  };
  const selectDate = (dk: string) => {
    const p = parseYmd(dk);
    setYear(p.y);
    setMonthIdx(p.m);
    setSelectedDay(dk);
  };

  const dayItems = byDay.get(selectedDay) || [];
  const upcoming = items.filter((it) => it.dateKey >= todayKey).slice(0, 12);

  return (
    <div className="grid min-w-0 gap-6 lg:grid-cols-[1.4fr_1fr]">
      {/* On phones, show selected day schedule first so tapping a day does not require scrolling 500px */}
      <div className="order-2 min-w-0 overflow-hidden rounded-xl border bg-white shadow-xs lg:order-1">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
          <div className="flex items-center gap-2">
            <CalendarIcon className="size-4 text-zinc-500" />
            <h2 className="text-sm font-semibold text-zinc-950">{monthLabel}</h2>
          </div>
          <div className="flex items-center gap-1">
            <Button type="button" size="icon-sm" variant="ghost" onClick={prevMonth} aria-label="Previous month" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
              <ChevronLeft className="size-4" />
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={goToday} className="focus-visible:ring-2 focus-visible:ring-zinc-900">
              Today
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" onClick={nextMonth} aria-label="Next month" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
        <div role="row" className="grid grid-cols-7 border-b border-zinc-100 bg-zinc-50/70 text-center text-[11px] font-medium text-zinc-500">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((wd) => (
            <div key={wd} role="columnheader" className="py-2">{wd}</div>
          ))}
        </div>
        <div role="grid" aria-label={monthLabel} className="grid grid-cols-7 divide-x divide-y divide-zinc-100">
          {cells.map((cell, idx) => {
            if (!cell.dateKey) return <div key={`e-${idx}`} className="min-h-[54px] bg-zinc-50/30 sm:min-h-[72px]" />;
            const list = byDay.get(cell.dateKey) || [];
            const isToday = cell.dateKey === todayKey;
            const isSelected = cell.dateKey === selectedDay;
            return (
              <button
                key={cell.dateKey}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${cell.dateKey}, ${list.length} item${list.length === 1 ? "" : "s"}`}
                onClick={() => setSelectedDay(cell.dateKey!)}
                className={cn(
                  "flex min-h-[54px] cursor-pointer flex-col items-start gap-1 p-1.5 text-left transition-colors hover:bg-zinc-50 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none sm:min-h-[72px]",
                  isSelected && "bg-zinc-100/90",
                )}
              >
                <span
                  className={cn(
                    "inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums",
                    isToday ? "bg-zinc-950 font-semibold text-white" : "text-zinc-700",
                  )}
                >
                  {cell.dayNum}
                </span>
                {list.length > 0 && (
                  <>
                    {/* Compact dot+count on phones */}
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-zinc-600 sm:hidden">
                      <span className={cn("size-1.5 rounded-full", list.some((i) => i.kind.startsWith("campaign")) ? "bg-amber-500" : "bg-zinc-700")} />
                      {list.length}
                    </span>
                    {/* Full chips on tablet/desktop */}
                    <div className="hidden w-full flex-col gap-0.5 sm:flex">
                      {list.slice(0, 2).map((it) => (
                        <span
                          key={it.id}
                          className={cn(
                            "truncate rounded px-1 py-0.5 text-[10px] leading-3 font-medium",
                            it.kind === "campaign_end" || it.kind === "campaign_start"
                              ? "bg-amber-100 text-amber-900"
                              : it.kind === "ask"
                                ? "bg-red-100 text-red-900"
                                : "bg-zinc-200/80 text-zinc-800",
                          )}
                        >
                          {it.title}
                        </span>
                      ))}
                      {list.length > 2 && <span className="px-1 text-[10px] text-zinc-500">+{list.length - 2} more</span>}
                    </div>
                  </>
                )}
              </button>
            );
          })}
        </div>
      </div>

      <div className="order-1 min-w-0 space-y-4 lg:order-2">
        <div className="min-w-0 overflow-hidden rounded-xl border bg-white shadow-xs">
          <div className="border-b border-zinc-100 px-4 py-3">
            <h3 className="text-sm font-semibold text-zinc-950">Schedule for {selectedDay}</h3>
            <p className="text-xs text-zinc-500">{dayItems.length} item(s) scheduled in Manila time.</p>
          </div>
          {dayItems.length > 0 ? (
            <ul className="divide-y divide-zinc-100">
              {dayItems.map((it) => (
                <li key={it.id} className="space-y-1 px-4 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <Badge variant={it.kind === "campaign_end" ? "warning" : it.kind === "ask" ? "destructive" : "secondary"}>
                      {it.kind === "campaign_end" ? "Campaign end" : it.kind === "campaign_start" ? "Campaign start" : it.status}
                    </Badge>
                    <span className="text-xs text-zinc-500">{it.owner}</span>
                  </div>
                  <p className="text-[13px] font-medium text-zinc-950">{it.title}</p>
                  <p className="text-xs text-zinc-500">{it.subtitle}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-center text-xs text-zinc-500">No tasks or campaign dates on {selectedDay}.</p>
          )}
        </div>

        <div className="min-w-0 overflow-hidden rounded-xl border bg-white shadow-xs">
          <div className="border-b border-zinc-100 px-4 py-3">
            <h3 className="text-sm font-semibold text-zinc-950">Upcoming dates</h3>
            <p className="text-xs text-zinc-500">Next Monday deadlines and CMS campaign switches.</p>
          </div>
          {upcoming.length > 0 ? (
            <ul className="divide-y divide-zinc-100">
              {upcoming.map((it) => (
                <li key={`up-${it.id}`} className="flex min-w-0 items-start justify-between gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-zinc-900">{it.title}</p>
                    <p className="truncate text-zinc-500">{it.owner} · {it.status}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => selectDate(it.dateKey)}
                    className="shrink-0 cursor-pointer rounded font-mono text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
                  >
                    {it.dateKey}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-6 text-center text-xs text-zinc-500">No upcoming dated items found.</p>
          )}
        </div>
      </div>
    </div>
  );
}

export function MonitorPage({ data }: { data: MonitorData }) {
  const initParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const initTabRaw = initParams.get("tab") || "asks";
  const initTab: MonitorTab = (VALID_TABS as readonly string[]).includes(initTabRaw) ? (initTabRaw as MonitorTab) : "asks";
  const initCatRaw = initParams.get("cat") || "all";
  const initCat: CategoryFilter = initCatRaw !== "all" && VALID_CATS.has(initCatRaw) ? (initCatRaw as MonitorCategory) : "all";
  const initQ = initParams.get("q") || "";

  const [snap, setSnap] = React.useState<MonitorSnapshot>(data.snapshot);
  const [activeTab, setActiveTab] = React.useState<MonitorTab>(initTab);
  const [selectedHours, setSelectedHours] = React.useState<number>(data.snapshot.windowHours);
  const [category, setCategory] = React.useState<CategoryFilter>(initCat);
  const [query, setQuery] = React.useState(initQ);
  const [refreshing, setRefreshing] = React.useState(false);
  const [refreshError, setRefreshError] = React.useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = React.useState(true);
  const [alertsExpanded, setAlertsExpanded] = React.useState(false);
  const [showAllAnswered, setShowAllAnswered] = React.useState(false);
  const [busyAskIds, setBusyAskIds] = React.useState<Record<string, boolean>>({});
  const [lastSeenMs, setLastSeenMs] = React.useState<number>(() => {
    if (typeof window === "undefined") return Date.now();
    const stored = Number(window.localStorage.getItem(LAST_SEEN_KEY) || "0");
    return Number.isFinite(stored) && stored > 0 ? stored : Date.now();
  });

  const reqSeqRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    if (data.flash) toast.success(data.flash.slice(0, 160), { id: "monitor-flash" });
    if (data.error) toast.error(data.error.slice(0, 200), { id: "monitor-error" });
    consumeQueryParams(["flash", "error"]);
    const t = window.setTimeout(() => {
      const now = Date.now();
      try { window.localStorage.setItem(LAST_SEEN_KEY, String(now)); } catch {}
      setLastSeenMs(now);
    }, 8000);
    return () => window.clearTimeout(t);
  }, [data.flash, data.error]);

  // Sync shareable filter state into URL query params cleanly
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const u = new URL(window.location.href);
    if (activeTab === "asks") u.searchParams.delete("tab"); else u.searchParams.set("tab", activeTab);
    if (category === "all") u.searchParams.delete("cat"); else u.searchParams.set("cat", category);
    if (!query.trim()) u.searchParams.delete("q"); else u.searchParams.set("q", query.trim());
    if (snap.windowHours === 24) u.searchParams.delete("hours"); else u.searchParams.set("hours", String(snap.windowHours));
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  }, [activeTab, category, query, snap.windowHours]);

  const fetchFresh = React.useCallback(async (hrs: number, silent = false) => {
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRefreshing(true);
    try {
      const res = await fetch(`/api/monitor/snapshot?hours=${hrs}`, { cache: "no-store", signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = (await res.json()) as MonitorSnapshot;
      if (seq !== reqSeqRef.current) return;
      setSnap(next);
      setRefreshError(null);
      if (!silent) toast.success("Updated from live sync store");
    } catch (e) {
      if (ctrl.signal.aborted || seq !== reqSeqRef.current) return;
      const msg = e instanceof Error ? e.message : "Could not refresh snapshot";
      setRefreshError(msg);
      if (!silent) toast.error(msg);
    } finally {
      if (seq === reqSeqRef.current) setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    if (!autoRefresh) return;
    const tick = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void fetchFresh(selectedHours, true);
    };
    const id = window.setInterval(tick, 60_000);
    const onVis = () => {
      if (document.visibilityState === "visible") void fetchFresh(selectedHours, true);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [autoRefresh, fetchFresh, selectedHours]);

  const handleToggleAsk = React.useCallback(async (ask: MonitorAskView, nextStatus: "cleared" | "open") => {
    setBusyAskIds((prev) => ({ ...prev, [ask.id]: true }));
    try {
      const res = await fetch("/monitor/asks/update", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ askId: ask.id, status: nextStatus }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSnap((prev) => {
        if (nextStatus === "cleared") {
          const nextOpen = prev.openAsks.filter((a) => a.id !== ask.id);
          return { ...prev, openAsks: nextOpen, counts: { ...prev.counts, openAsks: Math.max(0, prev.counts.openAsks - 1) } };
        }
        const reopened: MonitorAskView = { ...ask, status: "open" };
        const nextAns = prev.answeredAsks.filter((a) => a.id !== ask.id);
        const alreadyOpen = prev.openAsks.some((a) => a.id === ask.id);
        return {
          ...prev,
          openAsks: alreadyOpen ? prev.openAsks : [reopened, ...prev.openAsks],
          answeredAsks: nextAns,
          counts: {
            ...prev.counts,
            openAsks: alreadyOpen ? prev.counts.openAsks : prev.counts.openAsks + 1,
            answeredAsks: Math.max(0, prev.counts.answeredAsks - (nextAns.length < prev.answeredAsks.length ? 1 : 0)),
          },
        };
      });
      if (nextStatus === "cleared") {
        toast.success("Marked ask as done", {
          action: {
            label: "Undo",
            onClick: () => void handleToggleAsk(ask, "open"),
          },
        });
      } else {
        toast.success("Reopened ask");
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update ask");
    } finally {
      setBusyAskIds((prev) => { const copy = { ...prev }; delete copy[ask.id]; return copy; });
    }
  }, []);

  const q = query.trim().toLowerCase();
  const hasFilter = Boolean(q) || category !== "all";
  const catOk = (c: MonitorCategory) => category === "all" || c === category;
  const textOk = (...parts: Array<string | null | undefined>) => !q || parts.some((p) => (p || "").toLowerCase().includes(q));

  const openAsks = snap.openAsks.filter((a) => catOk(a.category) && textOk(a.text, a.owner, a.container, a.source));
  const answeredAsks = snap.answeredAsks.filter((a) => catOk(a.category) && textOk(a.text, a.owner, a.container, a.source));
  const tasks = snap.tasks.filter((t) => catOk(t.category) && textOk(t.name, t.boardName, t.groupTitle, t.owner, t.status));
  const events = snap.events.filter((e) => catOk(e.category) && textOk(e.title, e.summary, e.container, e.actor, e.source));
  const calendarItems = (snap.calendarItems || []).filter((c) => catOk(c.category) && textOk(c.title, c.subtitle, c.owner, c.status));
  const campaigns = snap.campaigns.filter((c) => catOk("campaigns") && textOk(c.slug, c.landingPage, c.status, c.endsAt));
  const splits = snap.splits.filter((s) => catOk("checkout") && textOk(s.name, s.leader, s.status));
  const actionAlerts = snap.alerts.filter((a) => a.level !== "info");

  const sortedSources = React.useMemo(() => {
    const rank = (st: string, per: boolean) => {
      if (st === "error" || st === "blocked") return 0;
      if (st === "missing" && !per) return 1;
      if (st === "partial") return 2;
      if (st === "complete") return 3;
      return 4;
    };
    return [...snap.sources].sort((a, b) => rank(a.status, a.perTeammate) - rank(b.status, b.perTeammate));
  }, [snap.sources]);

  const sharedSources = snap.sources.filter((s) => !s.perTeammate);
  const healthyShared = sharedSources.filter((s) => s.status === "complete").length;
  const healthBadgeVariant = healthyShared === sharedSources.length ? "success" : healthyShared >= sharedSources.length - 1 ? "warning" : "destructive";
  const healthDotTone = healthBadgeVariant === "success" ? "success" : healthBadgeVariant === "warning" ? "warning" : "destructive";
  const visibleAnswered = showAllAnswered ? answeredAsks : answeredAsks.slice(0, 15);

  return (
    <>
      <AppHeader brand={data.brand} active="monitor" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell">
        <section className="pt-10">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em] text-zinc-950">Live Team Monitor</h1>
                <Badge variant={healthBadgeVariant}>
                  <StatusDot tone={healthDotTone} />
                  {snap.counts.healthySources} of {snap.counts.totalSources} sources live
                </Badge>
              </div>
              <p className="mt-1 max-w-[70ch] text-sm leading-[22px] text-zinc-500">
                Real-time view across Pumble, Monday, Zenith CMS, WordPress, Checkout, Klaviyo, and your connected accounts. Updated{" "}
                <PhTooltip label={formatRelativeSince(snap.generatedAt)} ph={snap.generatedAtPh} />.
                {refreshError && <span className="ml-2 text-red-600">Refresh failed ({refreshError}).</span>}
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
                    aria-pressed={selectedHours === opt.hrs}
                    onClick={() => {
                      setSelectedHours(opt.hrs);
                      void fetchFresh(opt.hrs, true);
                    }}
                    className={cn(
                      "inline-flex h-full cursor-pointer items-center rounded-md px-2.5 text-xs font-medium text-zinc-600 transition-colors hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none",
                      selectedHours === opt.hrs && "bg-white text-zinc-950 shadow-xs",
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
                className="focus-visible:ring-2 focus-visible:ring-zinc-900"
              >
                <Activity className={cn("size-3.5", refreshError ? "text-red-500" : autoRefresh ? "text-emerald-600" : "text-zinc-400")} />
                {refreshError ? "Retrying" : autoRefresh ? "Auto 60s" : "Paused"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="default"
                onClick={() => void fetchFresh(selectedHours, false)}
                className="focus-visible:ring-2 focus-visible:ring-zinc-900"
              >
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>

          {/* Top summary strip */}
          <div className="mt-6 grid grid-cols-2 divide-y divide-zinc-200 overflow-hidden rounded-xl border bg-white shadow-xs sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {[
              { label: "Open asks", value: hasFilter ? `${openAsks.length} / ${snap.counts.openAsks}` : snap.counts.openAsks.toLocaleString(), sub: `${snap.counts.answeredAsks} recently answered` },
              { label: "Active Monday tasks", value: snap.counts.activeTasks.toLocaleString(), sub: snap.counts.overdueItems > 0 ? `${snap.counts.overdueItems} overdue in latest ${snap.tasks.length}` : `Showing latest ${snap.tasks.length}` },
              { label: `Events (${snap.windowHours}h)`, value: hasFilter ? `${events.length} / ${snap.counts.eventsInWindow}` : snap.counts.eventsInWindow.toLocaleString(), sub: "Across all synced tools" },
              { label: "Live campaigns", value: snap.counts.activeCampaigns.toLocaleString(), sub: `${snap.stats.cmsPublished} published CMS pages` },
            ].map((m) => (
              <div key={m.label} className="px-4 py-3.5">
                <p className="text-xs font-medium text-zinc-500">{m.label}</p>
                <p className="mt-1 text-2xl font-semibold tracking-[-0.025em] text-zinc-950 tabular-nums">{m.value}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{m.sub}</p>
              </div>
            ))}
          </div>

          {/* Visual analytics strip: 7-day timeline + category & owner workload */}
          <div className="mt-5 grid min-w-0 gap-4 lg:grid-cols-[1fr_1.35fr]">
            <ActivityChart days={snap.activityByDay || []} />
            <WorkloadPanel
              owners={snap.ownerWorkload || []}
              categoryCounts={snap.categoryCounts}
              activeCategory={category}
              onPickCategory={setCategory}
            />
          </div>

          {/* Actionable alerts collapsed cleanly into one bar */}
          {actionAlerts.length > 0 && (
            <div className="mt-5 overflow-hidden rounded-xl border border-amber-200 bg-amber-50/60">
              <button
                type="button"
                aria-expanded={alertsExpanded}
                onClick={() => setAlertsExpanded((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-medium text-amber-950 hover:bg-amber-50 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none"
              >
                <span className="inline-flex items-center gap-2">
                  <AlertTriangle className="size-3.5 text-amber-700" />
                  {actionAlerts.length} item{actionAlerts.length === 1 ? "" : "s"} need attention ({actionAlerts.map((a) => a.source).join(", ")})
                </span>
                <ChevronDown className={cn("size-4 text-amber-700 transition-transform", alertsExpanded && "rotate-180")} />
              </button>
              {alertsExpanded && (
                <div className="grid gap-2 border-t border-amber-200/80 bg-white p-3">
                  {actionAlerts.map((al, i) => {
                    const isCmsDraft = al.title.toLowerCase().includes("draft campaign");
                    const ctaHref = isCmsDraft ? "https://zenith.zeian.cc/_emdash/admin" : "/connections";
                    const ctaLabel = isCmsDraft ? `Open Zenith Studio for ${al.source}` : `Check ${al.source} connection`;
                    return (
                      <Alert key={`${al.source}-${i}`} variant={al.level === "error" ? "destructive" : "default"}>
                        {al.level === "error" ? <CircleAlert /> : <AlertTriangle />}
                        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                          <span>
                            <strong className="font-medium text-zinc-950">{al.title}.</strong> {al.detail}
                          </span>
                          <a
                            href={ctaHref}
                            target={isCmsDraft ? "_blank" : undefined}
                            rel={isCmsDraft ? "noreferrer" : undefined}
                            className="text-xs font-medium underline underline-offset-4"
                          >
                            {ctaLabel}
                          </a>
                        </AlertDescription>
                      </Alert>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Search + Category filter */}
          <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-2 sm:flex-1 sm:max-w-[340px]">
              <div className="relative flex-1">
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
              {/* Compact select on phones instead of 4 wrapped lines of pills */}
              <select
                aria-label="Filter by category"
                value={category}
                onChange={(e) => setCategory(e.target.value as CategoryFilter)}
                className="h-8 rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-800 sm:hidden"
              >
                <option value="all">All categories</option>
                {MONITOR_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>{c.label} ({snap.categoryCounts[c.id]})</option>
                ))}
              </select>
            </div>
            <div className="hidden flex-wrap items-center gap-1.5 sm:flex">
              <button
                type="button"
                aria-pressed={category === "all"}
                onClick={() => setCategory("all")}
                className={cn(
                  "inline-flex h-7 cursor-pointer items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none",
                  category === "all"
                    ? "border-zinc-900 bg-zinc-900 text-white"
                    : "border-zinc-200 bg-white text-zinc-600 hover:text-zinc-950",
                )}
              >
                All
              </button>
              {MONITOR_CATEGORIES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={category === c.id}
                  onClick={() => setCategory(category === c.id ? "all" : c.id)}
                  className={cn(
                    "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium transition-colors focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none",
                    category === c.id
                      ? "border-zinc-900 bg-zinc-900 text-white"
                      : "border-zinc-200 bg-white text-zinc-600 hover:text-zinc-950",
                  )}
                >
                  {CATEGORY_LABEL[c.id]}
                  <span className={cn("tabular-nums", category === c.id ? "text-zinc-300" : "text-zinc-400")}>
                    {snap.categoryCounts[c.id]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          {/* Main tabs */}
          <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as MonitorTab)} className="mt-6">
            <TabsList className="h-auto w-full flex-wrap justify-start gap-1 p-1 sm:w-auto">
              <TabsTrigger value="asks" className="h-7 flex-none px-2.5">Open asks ({openAsks.length})</TabsTrigger>
              <TabsTrigger value="calendar" className="h-7 flex-none px-2.5">Calendar ({calendarItems.length})</TabsTrigger>
              <TabsTrigger value="tasks" className="h-7 flex-none px-2.5">Tasks ({tasks.length})</TabsTrigger>
              <TabsTrigger value="events" className="h-7 flex-none px-2.5">Feed ({events.length})</TabsTrigger>
              <TabsTrigger value="campaigns" className="h-7 flex-none px-2.5">Campaigns ({campaigns.length + splits.length})</TabsTrigger>
              <TabsTrigger value="health" className="h-7 flex-none px-2.5">Health ({snap.counts.healthySources}/{snap.counts.totalSources})</TabsTrigger>
            </TabsList>

            <TabsContent value="asks" className="mt-4 space-y-6">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Needs attention</h2>
                    <p className="text-xs text-zinc-500">Open questions and action items caught across team channels.</p>
                  </div>
                  <Badge variant="outline" className="tabular-nums">
                    {hasFilter ? `${openAsks.length} of ${snap.counts.openAsks}` : `${snap.counts.openAsks} open`}
                  </Badge>
                </div>
                {openAsks.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {openAsks.map((a) => (
                      <AskCard
                        key={a.id}
                        ask={a}
                        busy={Boolean(busyAskIds[a.id])}
                        isNew={Date.parse(a.updatedPh) > lastSeenMs}
                        onToggle={handleToggleAsk}
                      />
                    ))}
                  </ul>
                ) : (
                  <div className="flex flex-col items-center gap-1.5 px-6 py-10 text-center">
                    <Sparkles className="size-5 text-zinc-400" />
                    <p className="text-sm font-medium text-zinc-950">All clear here</p>
                    <p className="text-xs text-zinc-500">
                      {hasFilter ? "No open asks match your current search or category filter." : "No open asks waiting right now."}
                    </p>
                  </div>
                )}
              </div>

              {answeredAsks.length > 0 && (
                <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                  <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
                    <div>
                      <h2 className="text-sm font-semibold text-zinc-950">Recently answered</h2>
                      <p className="text-xs text-zinc-500">
                        Showing {visibleAnswered.length} of {answeredAsks.length} auto-detected replies. Reopen any item if it still needs follow-up.
                      </p>
                    </div>
                    <Badge variant="secondary" className="tabular-nums">{answeredAsks.length}</Badge>
                  </div>
                  <ul className="divide-y divide-zinc-100">
                    {visibleAnswered.map((a) => (
                      <AskCard
                        key={a.id}
                        ask={a}
                        busy={Boolean(busyAskIds[a.id])}
                        isNew={false}
                        onToggle={handleToggleAsk}
                      />
                    ))}
                  </ul>
                  {answeredAsks.length > 15 && (
                    <div className="border-t border-zinc-100 px-4 py-2.5 text-center">
                      <Button type="button" size="sm" variant="ghost" onClick={() => setShowAllAnswered((v) => !v)}>
                        {showAllAnswered ? "Show fewer" : `Show all ${answeredAsks.length} answered asks`}
                      </Button>
                    </div>
                  )}
                </div>
              )}
            </TabsContent>

            <TabsContent value="calendar" className="mt-4">
              <TeamCalendarView items={calendarItems} todayKey={snap.manilaDate} />
            </TabsContent>

            <TabsContent value="tasks" className="mt-4">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Latest Monday tasks</h2>
                    <p className="text-xs text-zinc-500">
                      Showing {tasks.length} of {snap.counts.activeTasks.toLocaleString()} active items across all shared boards.
                    </p>
                  </div>
                </div>
                {tasks.length > 0 ? (
                  <>
                    {/* Stacked mobile cards so Owner and Due Date stay visible on phones */}
                    <ul className="divide-y divide-zinc-100 sm:hidden">
                      {tasks.map((t) => (
                        <li key={`m-${t.id}`} className="space-y-1.5 px-4 py-3">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[13px] font-medium text-zinc-950">{t.name}</p>
                            <Badge variant={/publish|done|live|complete/i.test(t.status) ? "success" : /ready|review/i.test(t.status) ? "warning" : "secondary"} className="shrink-0">
                              {t.status}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                            <span>{t.owner}</span>
                            <span aria-hidden="true">·</span>
                            <span>{t.dueDate ? `Due ${t.dueDate}` : t.groupTitle}</span>
                            <span aria-hidden="true">·</span>
                            <PhTooltip label={t.updatedLabel} ph={t.updatedPh} />
                          </div>
                        </li>
                      ))}
                    </ul>
                    {/* Full desktop/tablet table */}
                    <div className="hidden overflow-x-auto sm:block">
                      <table className="w-full border-collapse text-[13px]">
                        <thead>
                          <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                            <th scope="col" className="px-4 py-2 font-medium">Task</th>
                            <th scope="col" className="hidden px-4 py-2 font-medium md:table-cell">Board</th>
                            <th scope="col" className="px-4 py-2 font-medium">Status</th>
                            <th scope="col" className="px-4 py-2 font-medium">Owner</th>
                            <th scope="col" className="hidden px-4 py-2 font-medium lg:table-cell">Due</th>
                            <th scope="col" className="px-4 py-2 text-right font-medium">Updated</th>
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
                              <td className="px-4 py-2.5 text-zinc-600">{t.owner}</td>
                              <td className="hidden px-4 py-2.5 font-mono text-xs text-zinc-500 tabular-nums lg:table-cell">{t.dueDate || "None"}</td>
                              <td className="px-4 py-2.5 text-right whitespace-nowrap text-zinc-500">
                                <PhTooltip label={t.updatedLabel} ph={t.updatedPh} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">
                    {hasFilter ? "No tasks match your current filter." : "No Monday tasks synced yet."}
                  </p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="events" className="mt-4">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-950">Unified activity stream</h2>
                    <p className="text-xs text-zinc-500">Showing {events.length} of {snap.counts.eventsInWindow} events in the last {snap.windowHours} hours.</p>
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
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">
                    {hasFilter ? "No events match your current filter." : `No events recorded in the last ${snap.windowHours} hours.`}
                  </p>
                )}
              </div>
            </TabsContent>

            <TabsContent value="campaigns" className="mt-4 grid gap-6 lg:grid-cols-2">
              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="border-b border-zinc-100 px-4 py-3">
                  <h2 className="text-sm font-semibold text-zinc-950">Zenith CMS campaigns</h2>
                  <p className="text-xs text-zinc-500">{snap.stats.cmsPages} landing pages ({snap.stats.cmsPublished} published, {snap.stats.cmsDrafts} drafts).</p>
                </div>
                {campaigns.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {campaigns.map((c) => {
                      const countdown = c.kind === "active" ? formatRelativeUntil(c.endAtIso) : null;
                      return (
                        <li key={c.slug} className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-zinc-950">{c.slug}</p>
                            <p className="text-xs text-zinc-500">
                              {c.landingPage ? `Page: ${c.landingPage}` : "Campaign"}
                              {c.endsAt ? ` · Ends ${c.endsAt}` : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {countdown && <Badge variant="outline" className="tabular-nums">{countdown}</Badge>}
                            <Badge variant={c.kind === "active" ? "success" : "warning"}>
                              {c.kind === "active" ? "Running" : "Draft in window"}
                            </Badge>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">
                    {hasFilter ? "No campaigns match your current filter." : "No active campaigns found."}
                  </p>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
                <div className="border-b border-zinc-100 px-4 py-3">
                  <h2 className="text-sm font-semibold text-zinc-950">Checkout split tests &amp; Klaviyo</h2>
                  <p className="text-xs text-zinc-500">{snap.stats.klaviyoCampaigns} email campaigns, {snap.stats.klaviyoLiveFlows} live flows.</p>
                </div>
                {splits.length > 0 ? (
                  <ul className="divide-y divide-zinc-100">
                    {splits.map((s) => {
                      const cr = s.visitors > 0 ? `${((s.orders / s.visitors) * 100).toFixed(2)}% CVR` : null;
                      return (
                        <li key={s.name} className="flex items-center justify-between gap-3 px-4 py-3">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-zinc-950">{s.name}</p>
                            <p className="text-xs text-zinc-500">
                              Leader: {s.leader || "TBD"} · {s.visitors.toLocaleString()} visitors · {s.orders.toLocaleString()} orders
                              {s.ordersDelta > 0 ? ` (+${s.ordersDelta})` : ""}
                              {cr ? ` · ${cr}` : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {s.leaderChanged && <Badge variant="warning">Leader changed</Badge>}
                            <Badge variant={/active|running/i.test(s.status) ? "success" : "secondary"}>{s.status}</Badge>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-4 py-8 text-center text-sm text-zinc-500">
                    {hasFilter ? "No split tests match your current filter." : "No active split tests reported."}
                  </p>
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
                  {sortedSources.map((s) => (
                    <li key={s.source} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <BrandTile id={SOURCE_ICON_MAP[s.source] || "pumble"} size={28} fallbackLabel={s.name} />
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-zinc-950">{s.name}</span>
                            <StatusPill status={s.status} perTeammate={s.perTeammate} />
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
