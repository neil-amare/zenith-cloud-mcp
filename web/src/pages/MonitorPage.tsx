import * as React from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  Crown,
  HeartPulse,
  Inbox,
  ListChecks,
  Lock,
  Megaphone,
  RefreshCw,
  Rss,
  Search,
  Sparkles,
  X,
} from "lucide-react";

import {
  MONITOR_CATEGORIES,
  type MonitorAlertView,
  type MonitorAskView,
  type MonitorCalendarItem,
  type MonitorCampaignView,
  type MonitorCategory,
  type MonitorDayActivity,
  type MonitorEventView,
  type MonitorOwnerLoad,
  type MonitorSnapshot,
  type MonitorSourceHealth,
  type MonitorSplitView,
  type MonitorTaskView,
} from "../../../src/auth/monitorData";
import type { MonitorData } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { consumeQueryParams } from "@/lib/portal";
import { cn } from "@/lib/utils";

type CategoryFilter = "all" | MonitorCategory;
type MonitorTab = "asks" | "calendar" | "tasks" | "events" | "campaigns" | "health";
type TaskFilter = "all" | "overdue" | "progress" | "ready";

const VALID_TABS: readonly MonitorTab[] = ["asks", "calendar", "tasks", "events", "campaigns", "health"];
const VALID_CATS = new Set<string>(MONITOR_CATEGORIES.map((c) => c.id));
const LAST_SEEN_KEY = "zenith_monitor_last_seen_ms";
const WINDOW_OPTIONS = [
  { hrs: 24, label: "24h" },
  { hrs: 72, label: "3d" },
  { hrs: 168, label: "7d" },
] as const;
const STUDIO_ADMIN_URL = "https://zenith.zeian.cc/_emdash/admin";
const RING = "focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1 focus-visible:outline-none";
const PANEL = "min-w-0 overflow-hidden rounded-xl border border-zinc-200 bg-white shadow-[0_1px_2px_rgba(0,0,0,0.04)]";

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

const AVATAR_TONES = [
  "bg-zinc-900 text-white",
  "bg-zinc-200 text-zinc-800",
  "bg-stone-200 text-stone-800",
  "bg-slate-200 text-slate-800",
  "bg-neutral-700 text-white",
  "bg-zinc-100 text-zinc-700",
];

const DONE_RE = /^\s*(done|published|live|complete|completed)\b/i;
const NOT_READY_RE = /\b(not|un|pending|waiting)\s+(ready|published|live|done)\b/i;
const READY_RE = /\b(ready|published|done|live|complete|completed)\b/i;

const MANILA_STAMP = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
const MANILA_SHORT_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Manila", month: "short", day: "numeric" });
const UTC_SHORT_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const UTC_LONG_DAY = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "long", day: "numeric" });

/* ---------- small pure helpers ---------- */

function windowLabel(hrs: number): string {
  return WINDOW_OPTIONS.find((o) => o.hrs === hrs)?.label || `${hrs}h`;
}

function initialsOf(name: string): string {
  const clean = name.trim();
  if (!clean || /^unassigned$/i.test(clean)) return "?";
  const parts = clean.split(/[\s._-]+/).filter(Boolean);
  const first = parts[0]?.[0] || "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] || "" : parts[0]?.[1] || "";
  return (first + last).toUpperCase();
}

function toneOf(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return AVATAR_TONES[h % AVATAR_TONES.length]!;
}

/** "Dec 12, 2026 9:41 AM PHT (GMT+8)" to epoch ms. */
function parsePhMs(ph: string | null | undefined): number {
  if (!ph) return Number.NaN;
  const base = ph.replace(/\s*PHT.*$/i, "").replace(/\s*\(GMT\+8\)\s*$/i, "").trim();
  return Date.parse(`${base} GMT+0800`);
}

function phDayOf(ph: string): string {
  const m = /^([A-Z][a-z]{2} \d{1,2}, \d{4})/.exec(ph);
  return m ? m[1]! : "Earlier";
}

function dateKeyOf(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(raw.trim());
  return m ? m[1]! : null;
}

function shortDateKey(dk: string): string {
  const [y, m, d] = dk.split("-").map(Number);
  if (!y || !m || !d) return dk;
  return UTC_SHORT_DAY.format(new Date(Date.UTC(y, m - 1, d)));
}

function longDateKey(dk: string): string {
  const [y, m, d] = dk.split("-").map(Number);
  if (!y || !m || !d) return dk;
  return UTC_LONG_DAY.format(new Date(Date.UTC(y, m - 1, d)));
}

function isReadyStatus(status: string): boolean {
  return !NOT_READY_RE.test(status) && READY_RE.test(status);
}

function isTaskOverdue(t: MonitorTaskView, todayKey: string): boolean {
  const dk = dateKeyOf(t.dueDate);
  return Boolean(dk && dk < todayKey && !DONE_RE.test(t.status));
}

function statusVariant(status: string): "success" | "warning" | "destructive" | "secondary" {
  if (/stuck|blocked|fail|error/i.test(status)) return "destructive";
  if (DONE_RE.test(status) || /\b(publish|live|complete)/i.test(status)) return "success";
  if (/ready|review|approval/i.test(status)) return "warning";
  return "secondary";
}

function formatRelativeUntil(iso: string | null, nowMs: number): string | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return null;
  const diffMin = Math.round((ms - nowMs) / 60_000);
  if (diffMin <= 0) return "Ending now";
  if (diffMin < 60) return `Ends in ${diffMin}m`;
  const hrs = Math.round(diffMin / 60);
  if (hrs < 48) return `Ends in ${hrs}h`;
  return `Ends in ${Math.round(hrs / 24)}d`;
}

function formatRelativeSince(ms: number, nowMs: number): string {
  if (!Number.isFinite(ms)) return "just now";
  const diffSec = Math.max(0, Math.round((nowMs - ms) / 1000));
  if (diffSec < 45) return "just now";
  const mins = Math.round(diffSec / 60);
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 48) return `${hrs} hr ago`;
  return `${Math.round(hrs / 24)}d ago`;
}

function manilaStamp(ms: number): string {
  return `${MANILA_STAMP.format(new Date(ms))} PHT (GMT+8)`;
}

function niceCeil(n: number): number {
  const raw = Math.max(4, n * 1.15);
  const mag = 10 ** Math.floor(Math.log10(raw));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * mag >= raw) return step * mag;
  }
  return 10 * mag;
}

function useNow(intervalMs: number): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/* ---------- primitives ---------- */

function PanelHeader({ title, description, icon, right }: { title: string; description?: React.ReactNode; icon?: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-zinc-100 px-4 py-3">
      <div className="flex min-w-0 flex-[1_1_220px] items-start gap-2.5">
        {icon && <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-600 [&>svg]:size-3.5">{icon}</span>}
        <div className="min-w-0">
          <h2 className="text-sm font-semibold tracking-[-0.01em] text-zinc-950">{title}</h2>
          {description && <p className="mt-0.5 text-xs leading-[18px] text-zinc-500">{description}</p>}
        </div>
      </div>
      {right && <div className="flex max-w-full min-w-0 shrink-0 flex-wrap items-center gap-1.5">{right}</div>}
    </div>
  );
}

function EmptyState({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5 px-6 py-12 text-center">
      <span className="mb-1 inline-flex size-9 items-center justify-center rounded-full border border-zinc-200 bg-zinc-50 text-zinc-400 [&>svg]:size-4">{icon}</span>
      <p className="text-sm font-medium text-zinc-950">{title}</p>
      <p className="max-w-[46ch] text-xs leading-[18px] text-zinc-500">{body}</p>
    </div>
  );
}

function TruncBadge({ variant, children, className }: { variant: "success" | "warning" | "destructive" | "secondary" | "outline"; children: React.ReactNode; className?: string }) {
  return (
    <Badge variant={variant} className={cn("max-w-full min-w-0", className)}>
      <span className="truncate">{children}</span>
    </Badge>
  );
}

function OwnerAvatar({ name, size = 24 }: { name: string; size?: number }) {
  const label = name.trim() || "Unassigned";
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full font-semibold tracking-[0.02em] ring-2 ring-white", toneOf(label))}
      style={{ width: size, height: size, fontSize: Math.max(9, Math.round(size * 0.38)) }}
    >
      {initialsOf(label)}
    </span>
  );
}

function PhTooltip({ label, ph }: { label: string; ph: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={`${label} (${ph})`}
          className={cn("inline max-w-full cursor-default truncate rounded-sm text-left underline decoration-zinc-300 decoration-dotted underline-offset-[3px]", RING)}
        >
          {label}
        </button>
      </TooltipTrigger>
      <TooltipContent>{ph}</TooltipContent>
    </Tooltip>
  );
}

function SourceStatusPill({ status, perTeammate }: { status: MonitorSourceHealth["status"]; perTeammate: boolean }) {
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

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  className,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: React.ReactNode }>;
  onChange: (v: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex h-8 min-w-0 items-center rounded-lg bg-zinc-100 p-[3px]", className)}>
      {options.map((opt) => (
        <button
          key={String(opt.value)}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={cn(
            "inline-flex h-full min-w-0 cursor-pointer items-center justify-center gap-1 rounded-md px-2.5 text-xs font-medium whitespace-nowrap text-zinc-600 transition-colors hover:text-zinc-950",
            RING,
            value === opt.value && "bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(0,0,0,0.05),0_1px_2px_rgba(0,0,0,0.06)]",
          )}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );
}

function Sparkline({ values }: { values: number[] }) {
  const id = React.useId().replace(/[^a-zA-Z0-9_-]/g, "");
  if (values.length < 2) return <div className="h-8" />;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 28 - (v / max) * 24] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
  const area = `${line} L100,30 L0,30 Z`;
  const last = pts[pts.length - 1]!;
  return (
    <div className="relative h-8 w-full min-w-0">
      <svg viewBox="0 0 100 30" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id={`spark-${id}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#18181b" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#18181b" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#spark-${id})`} />
        <path d={line} fill="none" stroke="#18181b" strokeWidth="1.5" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <span
        aria-hidden="true"
        className="absolute size-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-900 ring-2 ring-white"
        style={{ left: `calc(${last[0]}% - 3px)`, top: `${(last[1] / 30) * 100}%` }}
      />
    </div>
  );
}

function SplitBar({ a, b, aClass, bClass, label }: { a: number; b: number; aClass: string; bClass: string; label: string }) {
  const total = a + b;
  const aPct = total > 0 ? (a / total) * 100 : 0;
  return (
    <div role="img" aria-label={label} className="flex h-1.5 w-full min-w-0 overflow-hidden rounded-full bg-zinc-100">
      {total > 0 && (
        <>
          <span className={cn("h-full", aClass)} style={{ width: `${aPct}%` }} />
          <span className={cn("h-full", bClass)} style={{ width: `${100 - aPct}%` }} />
        </>
      )}
    </div>
  );
}

/* ---------- KPI bento ---------- */

function KpiCard({
  icon,
  label,
  value,
  pill,
  sub,
  children,
}: {
  icon: React.ReactNode;
  label: React.ReactNode;
  value: string;
  pill?: React.ReactNode;
  sub: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className={cn(PANEL, "flex flex-col gap-3 p-4")}>
      <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-zinc-500 [&>svg]:size-3.5 [&>svg]:shrink-0">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-[26px] leading-8 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">{value}</p>
        {pill && <span className="flex shrink-0 items-center">{pill}</span>}
      </div>
      <div className="min-w-0">{children}</div>
      <p className="truncate text-xs text-zinc-500">{sub}</p>
    </div>
  );
}

/* ---------- analytics duo ---------- */

function ActivityChart({ days, todayKey }: { days: MonitorDayActivity[]; todayKey: string }) {
  const [hoverKey, setHoverKey] = React.useState<string | null>(null);
  const counts = days.map((d) => d.count);
  const rawMax = Math.max(0, ...counts);
  const scaleMax = niceCeil(rawMax);
  const total = counts.reduce((s, n) => s + n, 0);
  const avg = days.length ? Math.round(total / days.length) : 0;
  const peak = rawMax > 0 ? days.find((d) => d.count === rawMax) : undefined;
  const focus = days.find((d) => d.dateKey === hoverKey) || days.find((d) => d.dateKey === todayKey) || days[days.length - 1];
  const delta = focus && avg > 0 ? Math.round(((focus.count - avg) / avg) * 100) : 0;

  return (
    <div className={cn(PANEL, "flex flex-col")}>
      <PanelHeader
        title="Team activity"
        description="Captured events per Manila day, last 7 days."
        icon={<Activity />}
        right={
          focus ? (
            <div aria-live="polite" className="text-right">
              <p className="font-mono text-lg leading-6 font-semibold text-zinc-950 tabular-nums">{focus.count.toLocaleString()}</p>
              <p className="text-[11px] text-zinc-500">
                {focus.dateKey === todayKey ? "Today" : focus.label}
                {avg > 0 && (
                  <span className={cn("ml-1 font-medium", delta >= 0 ? "text-emerald-600" : "text-zinc-500")}>
                    {delta >= 0 ? "+" : ""}
                    {delta}% vs avg
                  </span>
                )}
              </p>
            </div>
          ) : null
        }
      />
      <div className="flex min-w-0 flex-1 flex-col px-4 pt-4 pb-3">
        <div className="grid min-w-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(144px,1fr)_auto] gap-x-2.5 gap-y-2">
          <div aria-hidden="true" className="flex h-full flex-col justify-between text-right font-mono text-[10px] leading-none text-zinc-400 tabular-nums">
            <span className="-translate-y-1/2">{scaleMax.toLocaleString()}</span>
            <span>{(scaleMax / 2).toLocaleString()}</span>
            <span className="translate-y-1/2">0</span>
          </div>
          <div className="relative h-full min-h-36 min-w-0" onMouseLeave={() => setHoverKey(null)}>
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 flex flex-col justify-between">
              <span className="border-t border-dashed border-zinc-200" />
              <span className="border-t border-dashed border-zinc-200" />
              <span className="border-t border-zinc-200" />
            </div>
            {avg > 0 && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 border-t border-zinc-400/60"
                style={{ bottom: `${(avg / scaleMax) * 100}%` }}
              />
            )}
            <div className="absolute inset-0 grid grid-cols-7 gap-1.5 sm:gap-2.5">
              {days.map((d) => {
                const pct = (d.count / scaleMax) * 100;
                const isFocus = focus?.dateKey === d.dateKey;
                const isPeak = peak?.dateKey === d.dateKey;
                return (
                  <button
                    key={d.dateKey}
                    type="button"
                    aria-label={`${d.label}: ${d.count} events${isPeak ? ", peak day" : ""}`}
                    onMouseEnter={() => setHoverKey(d.dateKey)}
                    onFocus={() => setHoverKey(d.dateKey)}
                    onBlur={() => setHoverKey(null)}
                    className={cn("group relative flex h-full min-w-0 cursor-pointer items-end rounded-t-md", RING)}
                  >
                    <span
                      className={cn(
                        "block w-full rounded-t-[5px] transition-colors duration-150",
                        isFocus ? "bg-gradient-to-b from-zinc-700 to-zinc-950" : "bg-zinc-200 group-hover:bg-zinc-300",
                      )}
                      style={{ height: d.count > 0 ? `${Math.max(pct, 2)}%` : "2px" }}
                    />
                    {isPeak && (
                      <span
                        aria-hidden="true"
                        className="absolute left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-gold ring-2 ring-white"
                        style={{ bottom: `calc(${pct}% + 5px)` }}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <span aria-hidden="true" />
          <div className="grid min-w-0 grid-cols-7 gap-1.5 sm:gap-2.5">
            {days.map((d) => {
              const isToday = d.dateKey === todayKey;
              return (
                <span
                  key={`l-${d.dateKey}`}
                  className={cn("truncate text-center text-[10.5px] tabular-nums", isToday ? "font-semibold text-zinc-950" : "text-zinc-500")}
                >
                  <span className="sm:hidden">{d.label.split(" ").pop()}</span>
                  <span className="hidden sm:inline">{isToday ? "Today" : d.label}</span>
                </span>
              );
            })}
          </div>
        </div>
        <dl className="mt-4 grid min-w-0 grid-cols-3 divide-x divide-zinc-100 rounded-lg border border-zinc-100 bg-zinc-50/60 text-center">
          {[
            { k: "7-day total", v: total.toLocaleString() },
            { k: "Daily avg", v: avg.toLocaleString() },
            { k: "Peak day", v: peak ? peak.label : "None" },
          ].map((s) => (
            <div key={s.k} className="min-w-0 px-2 py-2">
              <dt className="truncate text-[10.5px] text-zinc-500">{s.k}</dt>
              <dd className="truncate font-mono text-[13px] font-medium text-zinc-900 tabular-nums">{s.v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

function BreakdownPanel({
  owners,
  categoryCounts,
  activeCategory,
  onPickCategory,
  onPickOwner,
}: {
  owners: MonitorOwnerLoad[];
  categoryCounts: Record<MonitorCategory, number>;
  activeCategory: CategoryFilter;
  onPickCategory: (c: CategoryFilter) => void;
  onPickOwner: (owner: string) => void;
}) {
  const [view, setView] = React.useState<"categories" | "team">("categories");
  const totalCat = Object.values(categoryCounts).reduce((s, n) => s + n, 0);
  const maxCat = Math.max(1, ...Object.values(categoryCounts));
  const maxOwner = Math.max(1, ...owners.map((o) => o.tasks));

  return (
    <div className={cn(PANEL, "flex flex-col")}>
      <PanelHeader
        title={view === "categories" ? "By category" : "Team workload"}
        description={view === "categories" ? "Asks, tasks, and feed items. Click a row to filter." : "Top owners across active Monday tasks."}
        icon={view === "categories" ? <ListChecks /> : <Crown />}
        right={
          <Segmented
            label="Breakdown view"
            value={view}
            onChange={setView}
            options={[
              { value: "categories", label: "Categories" },
              { value: "team", label: "Team" },
            ]}
          />
        }
      />
      <div className="min-w-0 flex-1 p-2.5">
        {view === "categories" ? (
          <ul className="grid min-w-0 gap-0.5">
            {MONITOR_CATEGORIES.map((c) => {
              const n = categoryCounts[c.id] || 0;
              const w = n > 0 ? Math.max(4, (n / maxCat) * 100) : 0;
              const share = totalCat > 0 ? Math.round((n / totalCat) * 100) : 0;
              const selected = activeCategory === c.id;
              return (
                <li key={c.id} className="min-w-0">
                  <button
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onPickCategory(selected ? "all" : c.id)}
                    className={cn(
                      "grid w-full min-w-0 cursor-pointer gap-1.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-zinc-50",
                      RING,
                      selected && "bg-zinc-100/80 hover:bg-zinc-100",
                    )}
                  >
                    <span className="flex min-w-0 items-center justify-between gap-2 text-xs">
                      <span className={cn("inline-flex min-w-0 items-center gap-1.5", selected ? "font-semibold text-zinc-950" : "font-medium text-zinc-700")}>
                        {c.id === "campaigns" && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-gold" />}
                        <span className="truncate">{c.label}</span>
                      </span>
                      <span className="shrink-0 font-mono text-zinc-500 tabular-nums">
                        {n}
                        <span className="ml-1.5 text-zinc-400">{share}%</span>
                      </span>
                    </span>
                    <span className="block h-1.5 w-full min-w-0 overflow-hidden rounded-full bg-zinc-100">
                      <span
                        className={cn("block h-full rounded-full transition-[width] duration-300", selected ? "bg-zinc-950" : "bg-zinc-400")}
                        style={{ width: `${w}%` }}
                      />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : owners.length > 0 ? (
          <>
            <div className="flex items-center gap-3 px-2 pb-1.5 text-[11px] text-zinc-500">
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-500" />Ready</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-300" />In progress</span>
            </div>
            <ul className="grid min-w-0 gap-0.5">
              {owners.map((o) => {
                const w = Math.max(10, (o.tasks / maxOwner) * 100);
                const clickable = o.owner !== "Unassigned";
                const body = (
                  <>
                    <OwnerAvatar name={o.owner} size={26} />
                    <span className="grid min-w-0 flex-1 gap-1">
                      <span className="flex min-w-0 items-center justify-between gap-2 text-xs">
                        <span className="truncate font-medium text-zinc-900">{o.owner}</span>
                        <span className="shrink-0 font-mono text-zinc-500 tabular-nums">{o.tasks}</span>
                      </span>
                      <span className="block min-w-0" style={{ width: `${w}%` }}>
                        <SplitBar a={o.ready} b={o.inProgress} aClass="bg-emerald-500" bClass="bg-zinc-300" label={`${o.ready} ready, ${o.inProgress} in progress`} />
                      </span>
                      <span className="truncate text-[11px] text-zinc-500">
                        {o.ready} ready · {o.inProgress} in progress
                      </span>
                    </span>
                  </>
                );
                return (
                  <li key={o.owner} className="min-w-0">
                    {clickable ? (
                      <button
                        type="button"
                        onClick={() => onPickOwner(o.owner)}
                        title={`Show tasks for ${o.owner}`}
                        className={cn("flex w-full min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-zinc-50", RING)}
                      >
                        {body}
                      </button>
                    ) : (
                      <div className="flex w-full min-w-0 items-center gap-2.5 px-2 py-1.5">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        ) : (
          <EmptyState icon={<Crown />} title="No assigned tasks yet" body="Owner workload appears once Monday tasks sync with assignees." />
        )}
      </div>
    </div>
  );
}

/* ---------- attention bar ---------- */

function AttentionBar({ alerts, onOpenHealth }: { alerts: MonitorAlertView[]; onOpenHealth: () => void }) {
  const [open, setOpen] = React.useState(false);
  const errors = alerts.filter((a) => a.level === "error").length;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className={cn("min-w-0 overflow-hidden rounded-xl border", errors > 0 ? "border-red-200 bg-red-50/40" : "border-amber-200 bg-amber-50/50")}>
      <CollapsibleTrigger asChild>
        <button type="button" className={cn("flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 px-4 py-2.5 text-left", RING)}>
          <span className="flex min-w-0 items-center gap-2.5">
            <span className={cn("inline-flex size-6 shrink-0 items-center justify-center rounded-md", errors > 0 ? "bg-red-100 text-red-700" : "bg-amber-100 text-amber-800")}>
              {errors > 0 ? <CircleAlert className="size-3.5" /> : <AlertTriangle className="size-3.5" />}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-medium text-zinc-950">
                {alerts.length} item{alerts.length === 1 ? "" : "s"} need attention
              </span>
              <span className="block truncate text-xs text-zinc-500">{[...new Set(alerts.map((a) => a.source))].join(", ")}</span>
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-zinc-600">
            <span className="hidden sm:inline">{open ? "Hide" : "Review"}</span>
            <ChevronDown className={cn("size-4 transition-transform duration-200", open && "rotate-180")} />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="grid min-w-0 gap-px border-t border-zinc-200/70 bg-zinc-200/70">
          {alerts.map((al, i) => {
            const isCmsDraft = /draft campaign/i.test(al.title);
            const isCms = isCmsDraft || /cms|zenith/i.test(al.source);
            return (
              <li key={`${al.source}-${i}`} className="flex min-w-0 flex-col gap-2 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", al.level === "error" ? "bg-red-500" : "bg-gold")} aria-hidden="true" />
                  <p className="min-w-0 text-[13px] leading-5 break-words text-zinc-700">
                    <span className="font-medium text-zinc-950">{al.title}.</span> {al.detail}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 pl-4 sm:pl-0">
                  {isCms ? (
                    <Button asChild size="xs" variant="outline" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                      <a href={STUDIO_ADMIN_URL} target="_blank" rel="noreferrer">
                        Open Zenith Studio
                        <ArrowUpRight />
                      </a>
                    </Button>
                  ) : (
                    <Button asChild size="xs" variant="outline" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                      <a href="/connections">Check {al.source}</a>
                    </Button>
                  )}
                  <Button type="button" size="xs" variant="ghost" onClick={onOpenHealth} className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                    Sync health
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* ---------- asks ---------- */

function AskCard({
  ask,
  isNew,
  todayKey,
}: {
  ask: MonitorAskView;
  isNew: boolean;
  todayKey: string;
}) {
  const isOpen = ask.status === "open";
  const severity = (ask as MonitorAskView & { severity?: string }).severity;
  const due = dateKeyOf(ask.dueDate);
  const overdue = Boolean(isOpen && due && due < todayKey);
  return (
    <li className="group/ask grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2.5 px-4 py-3.5 transition-colors hover:bg-zinc-50/60">
      <div className="relative mt-0.5">
        <BrandTile id={SOURCE_ICON_MAP[ask.source] || "pumble"} size={30} fallbackLabel={ask.source} />
        {isNew && <span aria-label="New since last visit" className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />}
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-500">
          <span className="max-w-full truncate font-medium text-zinc-900">{ask.owner}</span>
          <span aria-hidden="true" className="text-zinc-300">·</span>
          <span className="max-w-[18ch] truncate">{ask.container}</span>
          <span aria-hidden="true" className="text-zinc-300">·</span>
          <PhTooltip label={ask.updatedLabel} ph={ask.updatedPh} />
        </div>
        <p className={cn("text-[13.5px] leading-5 break-words [overflow-wrap:anywhere]", isOpen ? "text-zinc-800" : "text-zinc-500")}>{ask.text}</p>
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          {isOpen && (severity === "critical" || severity === "high") && (
            <Badge variant={severity === "critical" ? "destructive" : "warning"} className="px-1.5 py-0 text-[11px]">
              <StatusDot tone={severity === "critical" ? "destructive" : "warning"} />
              {severity === "critical" ? "Critical" : "High"}
            </Badge>
          )}
          <Badge variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">
            {ask.category === "campaigns" && <span aria-hidden="true" className="size-1.5 rounded-full bg-gold" />}
            {CATEGORY_LABEL[ask.category]}
          </Badge>
          {due && (
            <Badge variant={overdue ? "destructive" : "outline"} className="px-1.5 py-0 text-[11px] font-normal">
              <CalendarDays />
              {overdue ? `Overdue ${shortDateKey(due)}` : due === todayKey ? "Due today" : `Due ${shortDateKey(due)}`}
            </Badge>
          )}
          {ask.isPrivate && (
            <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
              <Lock />
              Private
            </Badge>
          )}
          {!isOpen && (
            <Badge variant="success" className="px-1.5 py-0 text-[11px] font-normal">
              {ask.status === "cleared" ? "Cleared" : ask.status === "likely_cleared" ? "Likely answered" : "Answered"}
            </Badge>
          )}
          {ask.evidenceUrl && (
            <a
              href={ask.evidenceUrl}
              target="_blank"
              rel="noreferrer"
              className={cn("inline-flex items-center gap-0.5 rounded-sm text-[11.5px] text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
            >
              Open source
              <ArrowUpRight className="size-3" />
            </a>
          )}
        </div>
      </div>
    </li>
  );
}

/* ---------- calendar ---------- */

function chipLabel(it: MonitorCalendarItem): string {
  if (it.kind === "campaign_end") return it.title.replace(/^Campaign ends:\s*/i, "Ends ");
  if (it.kind === "campaign_start") return it.title.replace(/^Campaign starts:\s*/i, "Starts ");
  return it.title;
}

function chipClass(it: MonitorCalendarItem): string {
  if (it.overdue) return "bg-red-50 text-red-800 ring-1 ring-red-200/80";
  if (it.kind === "campaign_end" || it.kind === "campaign_start") return "bg-amber-50 text-amber-900 ring-1 ring-amber-200/80";
  if (it.kind === "ask") return "bg-white text-zinc-800 ring-1 ring-zinc-300";
  return "bg-zinc-100 text-zinc-800";
}

function kindLabel(it: MonitorCalendarItem): string {
  if (it.kind === "campaign_end") return "Campaign end";
  if (it.kind === "campaign_start") return "Campaign start";
  if (it.kind === "ask") return "Open ask";
  return "Task";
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
  const agendaRef = React.useRef<HTMLDivElement | null>(null);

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
  const monthPrefix = `${year}-${String(monthIdx + 1).padStart(2, "0")}-`;
  const monthCount = items.filter((it) => it.dateKey.startsWith(monthPrefix)).length;
  const monthOverdue = items.filter((it) => it.dateKey.startsWith(monthPrefix) && it.overdue).length;

  const cells: Array<{ dateKey: string | null; dayNum: number | null }> = [];
  for (let i = 0; i < startWeekday; i++) cells.push({ dateKey: null, dayNum: null });
  for (let d = 1; d <= daysInMonth; d++) cells.push({ dateKey: `${monthPrefix}${String(d).padStart(2, "0")}`, dayNum: d });
  while (cells.length % 7 !== 0) cells.push({ dateKey: null, dayNum: null });

  const jumpToMonth = (nextY: number, nextM: number) => {
    setYear(nextY);
    setMonthIdx(nextM);
    const maxDay = new Date(Date.UTC(nextY, nextM + 1, 0)).getUTCDate();
    const curDay = Math.min(parseYmd(selectedDay).d, maxDay);
    setSelectedDay(`${nextY}-${String(nextM + 1).padStart(2, "0")}-${String(curDay).padStart(2, "0")}`);
  };
  const prevMonth = () => (monthIdx === 0 ? jumpToMonth(year - 1, 11) : jumpToMonth(year, monthIdx - 1));
  const nextMonth = () => (monthIdx === 11 ? jumpToMonth(year + 1, 0) : jumpToMonth(year, monthIdx + 1));
  const selectDate = (dk: string, scroll = false) => {
    const p = parseYmd(dk);
    setYear(p.y);
    setMonthIdx(p.m);
    setSelectedDay(dk);
    if (scroll && agendaRef.current) {
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      agendaRef.current.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "nearest" });
    }
  };

  const dayItems = byDay.get(selectedDay) || [];
  const upcoming = items.filter((it) => it.dateKey >= todayKey || it.overdue).slice(0, 12);

  return (
    <div className="flex min-w-0 flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)] lg:items-start">
      <div className={cn(PANEL, "order-2 lg:order-none")}>
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-100 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold tracking-[-0.01em] text-zinc-950">{monthLabel}</h2>
            <p className="text-xs text-zinc-500">
              {monthCount} dated item{monthCount === 1 ? "" : "s"}
              {monthOverdue > 0 && <span className="ml-1 font-medium text-red-600">· {monthOverdue} overdue</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button type="button" size="icon-sm" variant="ghost" onClick={prevMonth} aria-label="Previous month" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
              <ChevronLeft className="size-4" />
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={() => selectDate(todayKey)} className="focus-visible:ring-2 focus-visible:ring-zinc-900">
              Today
            </Button>
            <Button type="button" size="icon-sm" variant="ghost" onClick={nextMonth} aria-label="Next month" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
              <ChevronRight className="size-4" />
            </Button>
          </div>
        </div>
        <div aria-hidden="true" className="grid grid-cols-7 border-b border-zinc-100 bg-zinc-50/70 text-center text-[10.5px] font-medium tracking-wide text-zinc-500 uppercase">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((wd) => (
            <div key={wd} className="min-w-0 py-2">
              <span className="sm:hidden">{wd[0]}</span>
              <span className="hidden sm:inline">{wd}</span>
            </div>
          ))}
        </div>
        <div
          key={monthPrefix}
          role="group"
          aria-label={monthLabel}
          className="grid animate-[z-fade-in_180ms_ease-out] grid-cols-7 gap-px bg-zinc-100 motion-reduce:animate-none"
        >
          {cells.map((cell, idx) => {
            if (!cell.dateKey) return <div key={`e-${idx}`} className="min-h-[52px] min-w-0 bg-zinc-50/60 sm:min-h-[88px]" />;
            const dk = cell.dateKey;
            const list = byDay.get(dk) || [];
            const overdueCount = list.filter((i) => i.overdue).length;
            const hasCampaign = list.some((i) => i.kind.startsWith("campaign"));
            const isToday = dk === todayKey;
            const isSelected = dk === selectedDay;
            const isPast = dk < todayKey;
            return (
              <button
                key={dk}
                type="button"
                aria-pressed={isSelected}
                aria-label={`${longDateKey(dk)}, ${list.length} item${list.length === 1 ? "" : "s"}${overdueCount ? `, ${overdueCount} overdue` : ""}`}
                onClick={() => selectDate(dk)}
                className={cn(
                  "relative flex min-h-[52px] min-w-0 cursor-pointer flex-col items-stretch gap-1 overflow-hidden bg-white p-1 text-left transition-colors hover:bg-zinc-50 focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:outline-none sm:min-h-[88px] sm:p-1.5",
                  isSelected && "bg-zinc-50 shadow-[inset_0_0_0_1.5px_#18181b] hover:bg-zinc-50",
                )}
              >
                <span className="flex min-w-0 items-center justify-between gap-1">
                  <span
                    className={cn(
                      "inline-flex size-6 shrink-0 items-center justify-center rounded-full text-xs tabular-nums",
                      isToday ? "bg-zinc-950 font-semibold text-white" : isPast ? "text-zinc-400" : "text-zinc-700",
                    )}
                  >
                    {cell.dayNum}
                  </span>
                  {overdueCount > 0 && (
                    <span className="hidden h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-red-500 px-1 text-[9.5px] font-semibold text-white tabular-nums sm:inline-flex">
                      {overdueCount}
                    </span>
                  )}
                </span>
                {list.length > 0 && (
                  <>
                    <span className="inline-flex items-center gap-1 pl-1 text-[10px] font-medium text-zinc-600 tabular-nums sm:hidden">
                      <span className={cn("size-1.5 rounded-full", overdueCount > 0 ? "bg-red-500" : hasCampaign ? "bg-gold" : "bg-zinc-700")} />
                      {list.length}
                    </span>
                    <span className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                      {list.slice(0, 2).map((it) => (
                        <span key={it.id} title={it.title} className={cn("block min-w-0 truncate rounded-[4px] px-1 py-0.5 text-[10px] leading-3 font-medium", chipClass(it))}>
                          {chipLabel(it)}
                        </span>
                      ))}
                      {list.length > 2 && <span className="truncate px-1 text-[10px] text-zinc-500">+{list.length - 2} more</span>}
                    </span>
                  </>
                )}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-zinc-100 px-4 py-2.5 text-[11px] text-zinc-500">
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-200" />Task</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-amber-200" />Campaign</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-white ring-1 ring-zinc-300" />Open ask</span>
          <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-red-400" />Overdue</span>
        </div>
      </div>

      <div className="contents lg:flex lg:min-w-0 lg:flex-col lg:gap-4">
        <div ref={agendaRef} className={cn(PANEL, "order-1 scroll-mt-20 lg:order-none")}>
          <PanelHeader
            title={selectedDay === todayKey ? "Today" : longDateKey(selectedDay)}
            description={`${dayItems.length} item${dayItems.length === 1 ? "" : "s"} in Manila time${selectedDay === todayKey ? `, ${longDateKey(selectedDay)}` : ""}.`}
            icon={<CalendarDays />}
          />
          {dayItems.length > 0 ? (
            <ul className="divide-y divide-zinc-100">
              {dayItems.map((it) => (
                <li key={it.id} className="grid min-w-0 grid-cols-[3px_minmax(0,1fr)] gap-3 px-4 py-3">
                  <span
                    aria-hidden="true"
                    className={cn("rounded-full", it.overdue ? "bg-red-500" : it.kind.startsWith("campaign") ? "bg-gold" : it.kind === "ask" ? "bg-zinc-400" : "bg-zinc-900")}
                  />
                  <div className="min-w-0 space-y-1">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <TruncBadge variant={it.overdue ? "destructive" : it.kind.startsWith("campaign") ? "warning" : "secondary"}>
                        {it.overdue ? "Overdue" : kindLabel(it)}
                      </TruncBadge>
                      {it.kind === "task" && <TruncBadge variant="outline">{it.status}</TruncBadge>}
                    </div>
                    <p className="text-[13px] leading-5 font-medium break-words text-zinc-950 [overflow-wrap:anywhere]">{it.title}</p>
                    <p className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-500">
                      <OwnerAvatar name={it.owner} size={16} />
                      <span className="truncate">{it.owner || "Unassigned"} · {it.subtitle}</span>
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-zinc-500">Nothing scheduled. Pick a day with a dot to see its agenda.</p>
          )}
        </div>

        <div className={cn(PANEL, "order-3 lg:order-none")}>
          <PanelHeader title="Upcoming deadlines" description="Overdue work, Monday due dates, and CMS campaign switches." icon={<Clock />} />
          {upcoming.length > 0 ? (
            <ul className="divide-y divide-zinc-100">
              {upcoming.map((it) => (
                <li key={`up-${it.id}`} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => selectDate(it.dateKey, true)}
                    className={cn("grid w-full min-w-0 cursor-pointer grid-cols-[44px_minmax(0,1fr)] items-center gap-3 px-4 py-2.5 text-left transition-colors hover:bg-zinc-50", RING)}
                  >
                    <span
                      className={cn(
                        "flex flex-col items-center rounded-md border py-1 leading-none",
                        it.overdue ? "border-red-200 bg-red-50 text-red-700" : it.dateKey === todayKey ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-700",
                      )}
                    >
                      <span className="text-[9px] font-medium tracking-wide uppercase">{shortDateKey(it.dateKey).split(" ")[0]}</span>
                      <span className="mt-0.5 text-sm font-semibold tabular-nums">{shortDateKey(it.dateKey).split(" ")[1]}</span>
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium text-zinc-900">{chipLabel(it)}</span>
                      <span className="block truncate text-xs text-zinc-500">
                        {it.overdue && <span className="font-medium text-red-600">Overdue · </span>}
                        {it.owner || "Unassigned"} · {it.status}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="px-4 py-8 text-center text-xs text-zinc-500">No upcoming dated items found.</p>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- tasks ---------- */

function TasksView({ tasks, total, todayKey, hasFilter }: { tasks: MonitorTaskView[]; total: number; todayKey: string; hasFilter: boolean }) {
  const [filter, setFilter] = React.useState<TaskFilter>("all");
  const overdueN = tasks.filter((t) => isTaskOverdue(t, todayKey)).length;
  const readyN = tasks.filter((t) => isReadyStatus(t.status)).length;
  const rows = tasks.filter((t) => {
    if (filter === "overdue") return isTaskOverdue(t, todayKey);
    if (filter === "ready") return isReadyStatus(t.status);
    if (filter === "progress") return !isReadyStatus(t.status);
    return true;
  });

  const dueCell = (t: MonitorTaskView) => {
    const dk = dateKeyOf(t.dueDate);
    if (!dk) return <span className="text-zinc-400">No date</span>;
    const overdue = isTaskOverdue(t, todayKey);
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-1.5 tabular-nums", overdue ? "font-medium text-red-600" : dk === todayKey ? "font-medium text-zinc-950" : "text-zinc-600")}>
        {overdue && <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-red-500" />}
        <span className="truncate">{dk === todayKey ? "Today" : shortDateKey(dk)}</span>
        {overdue && <span className="sr-only">(overdue)</span>}
      </span>
    );
  };

  return (
    <div className={PANEL}>
      <PanelHeader
        title="Monday tasks"
        description={`Showing ${rows.length} of ${total.toLocaleString()} active items across shared boards.`}
        icon={<ListChecks />}
        right={
          <Segmented
            label="Task status filter"
            value={filter}
            onChange={setFilter}
            className="max-w-full overflow-x-auto"
            options={[
              { value: "all", label: <>All <span className="text-zinc-400 tabular-nums">{tasks.length}</span></> },
              { value: "overdue", label: <>Overdue <span className={cn("tabular-nums", overdueN > 0 ? "text-red-500" : "text-zinc-400")}>{overdueN}</span></> },
              { value: "progress", label: "Active" },
              { value: "ready", label: <>Ready <span className="text-zinc-400 tabular-nums">{readyN}</span></> },
            ]}
          />
        }
      />
      {rows.length > 0 ? (
        <>
          <ul className="divide-y divide-zinc-100 md:hidden">
            {rows.map((t) => (
              <li key={`m-${t.id}`} className="min-w-0 space-y-2 px-4 py-3">
                <div className="flex min-w-0 items-start justify-between gap-2">
                  <p className="min-w-0 text-[13px] leading-5 font-medium break-words text-zinc-950 [overflow-wrap:anywhere]">{t.name}</p>
                  <TruncBadge variant={statusVariant(t.status)} className="max-w-[45%] shrink-0">{t.status}</TruncBadge>
                </div>
                <div className="flex min-w-0 items-center justify-between gap-2 text-xs text-zinc-500">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <OwnerAvatar name={t.owner} size={18} />
                    <span className="truncate">{t.owner || "Unassigned"}</span>
                  </span>
                  <span className="shrink-0">{dueCell(t)}</span>
                </div>
                <p className="truncate text-[11.5px] text-zinc-400">{t.boardName} · {t.groupTitle}</p>
              </li>
            ))}
          </ul>
          <table className="hidden w-full table-fixed border-collapse text-[13px] md:table">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50/60 text-left text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
                <th scope="col" className="px-4 py-2 font-medium">Task</th>
                <th scope="col" className="w-[150px] px-3 py-2 font-medium">Status</th>
                <th scope="col" className="w-[168px] px-3 py-2 font-medium">Owner</th>
                <th scope="col" className="w-[96px] px-3 py-2 font-medium">Due</th>
                <th scope="col" className="hidden w-[104px] px-4 py-2 text-right font-medium lg:table-cell">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {rows.map((t) => {
                const overdue = isTaskOverdue(t, todayKey);
                return (
                  <tr key={t.id} className={cn("transition-colors hover:bg-zinc-50/70", overdue && "bg-red-50/30")}>
                    <td className="min-w-0 px-4 py-2.5">
                      <p className="truncate font-medium text-zinc-950" title={t.name}>{t.name}</p>
                      <p className="truncate text-xs text-zinc-500">{t.boardName} · {t.groupTitle} · {CATEGORY_LABEL[t.category]}</p>
                    </td>
                    <td className="px-3 py-2.5">
                      <TruncBadge variant={statusVariant(t.status)}>{t.status}</TruncBadge>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="flex min-w-0 items-center gap-2 text-zinc-700">
                        <OwnerAvatar name={t.owner} size={22} />
                        <span className="truncate" title={t.owner}>{t.owner || "Unassigned"}</span>
                      </span>
                    </td>
                    <td className="px-3 py-2.5 text-xs">{dueCell(t)}</td>
                    <td className="hidden px-4 py-2.5 text-right text-xs whitespace-nowrap text-zinc-500 lg:table-cell">
                      <PhTooltip label={t.updatedLabel} ph={t.updatedPh} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : (
        <EmptyState
          icon={<ListChecks />}
          title={filter === "overdue" ? "Nothing overdue" : "No tasks here"}
          body={hasFilter || filter !== "all" ? "No tasks match your current filters." : "No Monday tasks synced yet."}
        />
      )}
    </div>
  );
}

/* ---------- feed ---------- */

function FeedView({ events, total, hours, hasFilter }: { events: MonitorEventView[]; total: number; hours: number; hasFilter: boolean }) {
  const groups = React.useMemo(() => {
    const out: Array<{ day: string; items: MonitorEventView[] }> = [];
    for (const ev of events) {
      const day = phDayOf(ev.atPh);
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(ev);
      else out.push({ day, items: [ev] });
    }
    return out;
  }, [events]);

  return (
    <div className={PANEL}>
      <PanelHeader title="Unified activity stream" description={`Showing ${events.length} of ${total.toLocaleString()} events in the last ${windowLabel(hours)}.`} icon={<Rss />} />
      {events.length > 0 ? (
        <div className="px-4 pt-3 pb-1">
          {groups.map((g) => (
            <section key={g.day} className="min-w-0">
              <h3 className="mb-2 flex items-center gap-2 text-[11px] font-medium tracking-wide text-zinc-500 uppercase after:h-px after:flex-1 after:bg-zinc-100">{g.day}</h3>
              <ol className="min-w-0">
                {g.items.map((ev, i) => (
                  <li key={ev.id} className="relative grid min-w-0 grid-cols-[28px_minmax(0,1fr)] gap-3 pb-4">
                    {i < g.items.length - 1 && <span aria-hidden="true" className="absolute top-8 bottom-0 left-[13.5px] w-px bg-zinc-200" />}
                    <BrandTile id={SOURCE_ICON_MAP[ev.source] || "pumble"} size={28} fallbackLabel={ev.source} className="relative" />
                    <div className="min-w-0 space-y-1 pt-0.5">
                      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-500">
                        <span className="max-w-full truncate font-medium text-zinc-900">{ev.actor || ev.source}</span>
                        <span aria-hidden="true" className="text-zinc-300">·</span>
                        <span className="max-w-[20ch] truncate">{ev.container}</span>
                        <span aria-hidden="true" className="text-zinc-300">·</span>
                        <PhTooltip label={ev.atLabel} ph={ev.atPh} />
                      </div>
                      <p className="text-[13.5px] leading-5 break-words text-zinc-800 [overflow-wrap:anywhere]">{ev.summary}</p>
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <Badge variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">
                          {ev.category === "campaigns" && <span aria-hidden="true" className="size-1.5 rounded-full bg-gold" />}
                          {CATEGORY_LABEL[ev.category]}
                        </Badge>
                        {ev.isPrivate && (
                          <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
                            <Lock />
                            Private
                          </Badge>
                        )}
                        {ev.link && (
                          <a
                            href={ev.link}
                            target="_blank"
                            rel="noreferrer"
                            className={cn("inline-flex items-center gap-0.5 rounded-sm text-[11.5px] text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
                          >
                            View source
                            <ArrowUpRight className="size-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      ) : (
        <EmptyState icon={<Rss />} title="Quiet window" body={hasFilter ? "No events match your current filter." : `No events recorded in the last ${windowLabel(hours)}.`} />
      )}
    </div>
  );
}

/* ---------- campaigns ---------- */

function CampaignCard({ c, nowMs }: { c: MonitorCampaignView; nowMs: number }) {
  const active = c.kind === "active";
  const countdown = active ? formatRelativeUntil(c.endAtIso, nowMs) : null;
  const start = c.startAtIso ? Date.parse(c.startAtIso) : Number.NaN;
  const end = c.endAtIso ? Date.parse(c.endAtIso) : Number.NaN;
  const hasWindow = Number.isFinite(start) && Number.isFinite(end) && end > start;
  const elapsed = hasWindow ? Math.min(100, Math.max(0, ((nowMs - start) / (end - start)) * 100)) : 0;
  const endingSoon = active && Number.isFinite(end) && end - nowMs < 48 * 3600_000;
  return (
    <li className={cn("flex min-w-0 flex-col gap-3 rounded-lg border bg-white p-3.5", endingSoon ? "border-amber-200 shadow-[0_0_0_3px_rgba(197,147,14,0.06)]" : "border-zinc-200")}>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <Badge variant={active ? "success" : "warning"}>
          <StatusDot tone={active ? "success" : "warning"} />
          {active ? "Running" : "Draft in window"}
        </Badge>
        {countdown && (
          <Badge variant={endingSoon ? "warning" : "outline"} className="tabular-nums">
            <Clock />
            {countdown}
          </Badge>
        )}
      </div>
      <div className="min-w-0">
        <p className="truncate font-mono text-[13px] font-medium text-zinc-950" title={c.slug}>{c.slug}</p>
        <p className="truncate text-xs text-zinc-500">{c.landingPage ? `Landing page ${c.landingPage}` : "No landing page linked"}</p>
      </div>
      {hasWindow ? (
        <div className="min-w-0 space-y-1.5">
          <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100">
            <div className="h-full rounded-full bg-gold" style={{ width: `${elapsed}%` }} />
          </div>
          <div className="flex min-w-0 justify-between gap-2 text-[11px] text-zinc-500 tabular-nums">
            <span className="truncate">{MANILA_SHORT_DAY.format(new Date(start))}</span>
            <span className="truncate">{c.endsAt || MANILA_SHORT_DAY.format(new Date(end))}</span>
          </div>
        </div>
      ) : (
        c.endsAt && <p className="text-[11px] text-zinc-500">Ends {c.endsAt}</p>
      )}
    </li>
  );
}

function SplitCard({ s }: { s: MonitorSplitView }) {
  const cvr = s.visitors > 0 ? (s.orders / s.visitors) * 100 : null;
  const running = /active|running/i.test(s.status);
  return (
    <li className={cn("flex min-w-0 flex-col gap-3 rounded-lg border bg-white p-3.5", s.leaderChanged ? "border-amber-300 shadow-[0_0_0_3px_rgba(197,147,14,0.08)]" : "border-zinc-200")}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <p className="line-clamp-2 min-w-0 text-[13px] leading-5 font-medium break-words text-zinc-950 [overflow-wrap:anywhere]">{s.name}</p>
        <TruncBadge variant={running ? "success" : "secondary"} className="max-w-[40%] shrink-0">{s.status}</TruncBadge>
      </div>
      <div className="flex min-w-0 items-center gap-1.5 text-xs">
        <Crown className={cn("size-3.5 shrink-0", s.leader ? "text-gold" : "text-zinc-300")} />
        <span className="text-zinc-500">Leader</span>
        <span className="truncate font-medium text-zinc-900">{s.leader || "Too early"}</span>
        {s.leaderChanged && (
          <Badge variant="warning" className="ml-auto shrink-0">
            <StatusDot tone="warning" />
            Leader changed
          </Badge>
        )}
      </div>
      <dl className="grid min-w-0 grid-cols-3 divide-x divide-zinc-100 rounded-md border border-zinc-100 bg-zinc-50/60 text-center">
        <div className="min-w-0 px-1.5 py-1.5">
          <dt className="truncate text-[10.5px] text-zinc-500">CVR</dt>
          <dd className="truncate font-mono text-[13px] font-medium text-zinc-900 tabular-nums">{cvr !== null ? `${cvr.toFixed(2)}%` : "n/a"}</dd>
        </div>
        <div className="min-w-0 px-1.5 py-1.5">
          <dt className="truncate text-[10.5px] text-zinc-500">Orders</dt>
          <dd className="truncate font-mono text-[13px] font-medium text-zinc-900 tabular-nums">
            {s.orders.toLocaleString()}
            {s.ordersDelta !== 0 && <span className={cn("ml-1 text-[11px]", s.ordersDelta > 0 ? "text-emerald-600" : "text-red-600")}>{s.ordersDelta > 0 ? "+" : ""}{s.ordersDelta}</span>}
          </dd>
        </div>
        <div className="min-w-0 px-1.5 py-1.5">
          <dt className="truncate text-[10.5px] text-zinc-500">Visitors</dt>
          <dd className="truncate font-mono text-[13px] font-medium text-zinc-900 tabular-nums">{s.visitors.toLocaleString()}</dd>
        </div>
      </dl>
    </li>
  );
}

/* ---------- health ---------- */

function HealthCard({ s }: { s: MonitorSourceHealth }) {
  const bad = s.status === "error" || s.status === "blocked" || (s.status === "missing" && !s.perTeammate);
  const pct = s.fetched !== null && s.expected ? Math.min(100, (s.fetched / s.expected) * 100) : null;
  return (
    <li className={cn("flex min-w-0 flex-col gap-3 rounded-lg border bg-white p-3.5", bad ? "border-red-200" : s.status === "partial" ? "border-amber-200" : "border-zinc-200")}>
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <BrandTile id={SOURCE_ICON_MAP[s.source] || "pumble"} size={30} fallbackLabel={s.name} />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium text-zinc-950" title={s.name}>{s.name}</p>
            <p className="text-[11px] text-zinc-500">{s.perTeammate ? "Personal" : "Shared"}</p>
          </div>
        </div>
        <SourceStatusPill status={s.status} perTeammate={s.perTeammate} />
      </div>
      <dl className="grid min-w-0 gap-1.5 text-xs">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-zinc-500">Last sync</dt>
          <dd className="min-w-0 truncate text-right text-zinc-800">
            {s.lastSyncLabel && s.lastSyncPh ? <PhTooltip label={s.lastSyncLabel} ph={s.lastSyncPh} /> : s.perTeammate ? "Not connected" : "Waiting"}
          </dd>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-zinc-500">Newest item</dt>
          <dd className="min-w-0 truncate text-right text-zinc-800">
            {s.newestLabel && s.newestPh ? <PhTooltip label={s.newestLabel} ph={s.newestPh} /> : "None yet"}
          </dd>
        </div>
        {s.fetched !== null && (
          <div className="flex min-w-0 items-center justify-between gap-2">
            <dt className="shrink-0 text-zinc-500">Items</dt>
            <dd className="min-w-0 truncate text-right font-mono text-zinc-800 tabular-nums">
              {s.fetched.toLocaleString()}
              {s.expected !== null && s.expected !== s.fetched && <span className="text-zinc-400"> / {s.expected.toLocaleString()}</span>}
            </dd>
          </div>
        )}
      </dl>
      {pct !== null && (
        <div className="h-1 w-full overflow-hidden rounded-full bg-zinc-100">
          <div className={cn("h-full rounded-full", bad ? "bg-red-400" : s.status === "partial" ? "bg-gold" : "bg-emerald-500")} style={{ width: `${pct}%` }} />
        </div>
      )}
      {s.lastError && <p className="line-clamp-3 rounded-md bg-red-50 px-2.5 py-1.5 text-[11.5px] leading-4 break-words text-red-700 [overflow-wrap:anywhere]">{s.lastError}</p>}
    </li>
  );
}

/* ---------- page ---------- */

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
  const [answeredOpen, setAnsweredOpen] = React.useState(false);
  const [showAllAnswered, setShowAllAnswered] = React.useState(false);
  const [lastCheckedMs, setLastCheckedMs] = React.useState<number>(() => Date.parse(data.snapshot.generatedAt));
  const [lastSeenMs, setLastSeenMs] = React.useState<number>(() => {
    if (typeof window === "undefined") return Date.now();
    const stored = Number(window.localStorage.getItem(LAST_SEEN_KEY) || "0");
    return Number.isFinite(stored) && stored > 0 ? stored : Date.now();
  });
  const nowMs = useNow(30_000);

  const reqSeqRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  const etagRef = React.useRef<{ hours: number; etag: string } | null>(null);
  const tabsRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (data.flash) toast.success(data.flash.slice(0, 160), { id: "monitor-flash" });
    if (data.error) toast.error(data.error.slice(0, 200), { id: "monitor-error" });
    consumeQueryParams(["flash", "error"]);
    const t = window.setTimeout(() => {
      const now = Date.now();
      try {
        window.localStorage.setItem(LAST_SEEN_KEY, String(now));
      } catch {
        /* storage can be unavailable in private windows */
      }
      setLastSeenMs(now);
    }, 8000);
    return () => window.clearTimeout(t);
  }, [data.flash, data.error]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const u = new URL(window.location.href);
    if (activeTab === "asks") u.searchParams.delete("tab");
    else u.searchParams.set("tab", activeTab);
    if (category === "all") u.searchParams.delete("cat");
    else u.searchParams.set("cat", category);
    if (!query.trim()) u.searchParams.delete("q");
    else u.searchParams.set("q", query.trim());
    if (selectedHours === 24) u.searchParams.delete("hours");
    else u.searchParams.set("hours", String(selectedHours));
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  }, [activeTab, category, query, selectedHours]);

  const fetchFresh = React.useCallback(async (hrs: number, silent = false) => {
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRefreshing(true);
    try {
      const headers: Record<string, string> = { Accept: "application/json" };
      const known = etagRef.current;
      if (known && known.hours === hrs) headers["If-None-Match"] = known.etag;
      const res = await fetch(`/api/monitor/snapshot?hours=${hrs}`, { cache: "no-store", credentials: "same-origin", headers, signal: ctrl.signal });
      if (seq !== reqSeqRef.current) return;
      if (res.status === 304) {
        setLastCheckedMs(Date.now());
        setRefreshError(null);
        if (!silent) toast.success("Already up to date");
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const next = (await res.json()) as MonitorSnapshot;
      if (seq !== reqSeqRef.current) return;
      const tag = res.headers.get("ETag");
      etagRef.current = tag ? { hours: hrs, etag: tag } : null;
      setSnap(next);
      setLastCheckedMs(Date.now());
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
  const healthTone: "success" | "warning" | "destructive" =
    healthyShared === sharedSources.length ? "success" : healthyShared >= sharedSources.length - 1 ? "warning" : "destructive";
  const statusMix = {
    live: snap.sources.filter((s) => s.status === "complete").length,
    partial: snap.sources.filter((s) => s.status === "partial").length,
    down: snap.sources.filter((s) => s.status === "error" || s.status === "blocked" || (s.status === "missing" && !s.perTeammate)).length,
    optional: snap.sources.filter((s) => s.status === "missing" && s.perTeammate).length,
  };
  const visibleAnswered = showAllAnswered ? answeredAsks : answeredAsks.slice(0, 15);
  const newAskCount = snap.openAsks.filter((a) => parsePhMs(a.updatedPh) > lastSeenMs).length;
  const readyTotal = (snap.ownerWorkload || []).reduce((s, o) => s + o.ready, 0);
  const progressTotal = (snap.ownerWorkload || []).reduce((s, o) => s + o.inProgress, 0);
  const lastUpdateMs = Math.max(Date.parse(snap.generatedAt) || 0, lastCheckedMs || 0);
  const liveTone = refreshError ? "bg-red-500" : autoRefresh ? "bg-emerald-500" : "bg-zinc-400";

  const openTab = (tab: MonitorTab) => {
    setActiveTab(tab);
    window.requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const tabDefs: Array<{ id: MonitorTab; label: string; count: number | string; alert?: boolean }> = [
    { id: "asks", label: "Open asks", count: openAsks.length, alert: openAsks.length > 0 },
    { id: "calendar", label: "Calendar", count: calendarItems.length },
    { id: "tasks", label: "Tasks", count: tasks.length },
    { id: "events", label: "Feed", count: events.length },
    { id: "campaigns", label: "Campaigns", count: campaigns.length + splits.length },
    { id: "health", label: "Health", count: `${snap.counts.healthySources}/${snap.counts.totalSources}`, alert: statusMix.down > 0 },
  ];

  return (
    <>
      <AppHeader brand={data.brand} active="monitor" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell min-w-0">
        <section className="min-w-0 pt-8 sm:pt-10">
          {/* Hero command strip */}
          <div className="flex min-w-0 flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div className="min-w-0">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-white px-2 py-0.5 text-[11px] font-medium text-zinc-600 shadow-xs">
                  <span className="relative inline-flex size-1.5">
                    {autoRefresh && !refreshError && <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-400 opacity-60 motion-reduce:animate-none" />}
                    <span className={cn("relative inline-flex size-1.5 rounded-full", liveTone)} />
                  </span>
                  {refreshError ? "Reconnecting" : autoRefresh ? "Live" : "Paused"}
                </span>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button type="button" onClick={() => openTab("health")} className={cn("cursor-pointer rounded-md", RING)}>
                      <Badge variant={healthTone}>
                        <StatusDot tone={healthTone} />
                        {snap.counts.healthySources} of {snap.counts.totalSources} sources live
                      </Badge>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Open sync health</TooltipContent>
                </Tooltip>
              </div>
              <h1 className="mt-2.5 text-[28px] leading-9 font-semibold tracking-[-0.035em] text-zinc-950">Live Team Monitor</h1>
              <p className="mt-1 max-w-[62ch] text-sm leading-[22px] text-zinc-500">
                Pumble, Monday, Zenith CMS, WordPress, Checkout, Klaviyo, and your own accounts in one view. Updated{" "}
                <PhTooltip label={formatRelativeSince(lastUpdateMs, nowMs)} ph={Number.isFinite(lastUpdateMs) && lastUpdateMs > 0 ? manilaStamp(lastUpdateMs) : snap.generatedAtPh} />.
                {refreshError && <span className="ml-1.5 text-red-600">Last refresh failed ({refreshError}).</span>}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 md:shrink-0 md:flex-nowrap">
              <Segmented
                label="Time window"
                value={selectedHours}
                onChange={(hrs) => {
                  setSelectedHours(hrs);
                  void fetchFresh(hrs, true);
                }}
                options={WINDOW_OPTIONS.map((o) => ({ value: o.hrs as number, label: o.label }))}
              />
              <button
                type="button"
                role="switch"
                aria-checked={autoRefresh}
                onClick={() => setAutoRefresh((v) => !v)}
                className={cn(
                  "inline-flex h-8 cursor-pointer items-center gap-2 rounded-md border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 shadow-xs transition-colors hover:bg-zinc-50",
                  RING,
                )}
              >
                <span className={cn("relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors", autoRefresh ? "bg-zinc-900" : "bg-zinc-200")}>
                  <span className={cn("absolute size-3 rounded-full bg-white shadow-sm transition-transform", autoRefresh ? "translate-x-3.5" : "translate-x-0.5")} />
                </span>
                Auto 60s
              </button>
              <Button type="button" size="sm" onClick={() => void fetchFresh(selectedHours, false)} disabled={refreshing} className="focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1">
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>

          {/* KPI bento */}
          <div className="mt-6 grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              icon={<Inbox />}
              label="Open asks"
              value={hasFilter ? `${openAsks.length} / ${snap.counts.openAsks}` : snap.counts.openAsks.toLocaleString()}
              pill={newAskCount > 0 ? <Badge variant="success" className="px-1.5 py-0 text-[11px]">{newAskCount} new</Badge> : undefined}
              sub={`${snap.counts.answeredAsks} recently answered`}
            >
              <SplitBar
                a={snap.counts.answeredAsks}
                b={snap.counts.openAsks}
                aClass="bg-emerald-500"
                bClass="bg-zinc-300"
                label={`${snap.counts.answeredAsks} answered, ${snap.counts.openAsks} open`}
              />
            </KpiCard>
            <KpiCard
              icon={<ListChecks />}
              label={<><span className="sm:hidden">Monday tasks</span><span className="hidden sm:inline">Active Monday tasks</span></>}
              value={snap.counts.activeTasks.toLocaleString()}
              pill={
                snap.counts.overdueItems > 0 ? (
                  <button type="button" onClick={() => openTab("calendar")} className={cn("cursor-pointer rounded-md", RING)}>
                    <Badge variant="destructive" className="px-1.5 py-0 text-[11px]">{snap.counts.overdueItems} overdue</Badge>
                  </button>
                ) : undefined
              }
              sub={`${readyTotal} ready · ${progressTotal} in progress`}
            >
              <SplitBar a={readyTotal} b={progressTotal} aClass="bg-emerald-500" bClass="bg-zinc-300" label={`${readyTotal} ready, ${progressTotal} in progress`} />
            </KpiCard>
            <KpiCard
              icon={<Rss />}
              label={`Events, last ${windowLabel(snap.windowHours)}`}
              value={hasFilter ? `${events.length} / ${snap.counts.eventsInWindow}` : snap.counts.eventsInWindow.toLocaleString()}
              sub={`Across ${snap.counts.totalSources} synced tools`}
            >
              <Sparkline values={(snap.activityByDay || []).map((d) => d.count)} />
            </KpiCard>
            <KpiCard
              icon={<Megaphone />}
              label="Live campaigns"
              value={snap.counts.activeCampaigns.toLocaleString()}
              pill={snap.counts.activeCampaigns > 0 ? <span aria-hidden="true" className="size-2 rounded-full bg-gold ring-4 ring-amber-50" /> : undefined}
              sub={`${snap.stats.cmsPublished} of ${snap.stats.cmsPages} CMS pages published`}
            >
              <div role="img" aria-label={`${snap.stats.cmsPublished} of ${snap.stats.cmsPages} CMS pages published`} className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                <div className="h-full rounded-full bg-gold" style={{ width: `${snap.stats.cmsPages > 0 ? (snap.stats.cmsPublished / snap.stats.cmsPages) * 100 : 0}%` }} />
              </div>
            </KpiCard>
          </div>

          {/* Analytics duo */}
          <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <ActivityChart days={snap.activityByDay || []} todayKey={snap.manilaDate} />
            <BreakdownPanel
              owners={snap.ownerWorkload || []}
              categoryCounts={snap.categoryCounts}
              activeCategory={category}
              onPickCategory={setCategory}
              onPickOwner={(owner) => {
                setQuery(owner);
                openTab("tasks");
              }}
            />
          </div>

          {actionAlerts.length > 0 && (
            <div className="mt-3 min-w-0">
              <AttentionBar alerts={actionAlerts} onOpenHealth={() => openTab("health")} />
            </div>
          )}

          {/* Workspace */}
          <div ref={tabsRef} className="mt-8 min-w-0 scroll-mt-16">
            <div role="group" aria-label="Filter by category" className="hidden min-w-0 flex-wrap items-center gap-1 md:flex">
              {(["all", ...MONITOR_CATEGORIES.map((c) => c.id)] as CategoryFilter[]).map((id) => {
                const selected = category === id;
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setCategory(selected && id !== "all" ? "all" : id)}
                    className={cn(
                      "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium whitespace-nowrap transition-colors",
                      RING,
                      selected ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-200 bg-white text-zinc-600 hover:border-zinc-300 hover:text-zinc-950",
                    )}
                  >
                    {id === "all" ? "All" : CATEGORY_LABEL[id]}
                    {id !== "all" && <span className={cn("tabular-nums", selected ? "text-zinc-400" : "text-zinc-400")}>{snap.categoryCounts[id]}</span>}
                  </button>
                );
              })}
            </div>
            {hasFilter && (
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                <span>Filtered by</span>
                {category !== "all" && <Badge variant="outline">{CATEGORY_LABEL[category]}</Badge>}
                {q && <Badge variant="outline" className="max-w-[60%]"><span className="truncate">"{query.trim()}"</span></Badge>}
                <button
                  type="button"
                  onClick={() => {
                    setCategory("all");
                    setQuery("");
                  }}
                  className={cn("cursor-pointer rounded-sm font-medium text-zinc-700 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
                >
                  Clear
                </button>
              </div>
            )}

            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as MonitorTab)} className="mt-3 min-w-0">
              <div className="flex min-w-0 flex-col-reverse gap-2 lg:flex-row lg:items-center lg:justify-between">
                <TabsList className="grid h-auto w-full min-w-0 grid-cols-3 gap-1 p-1 md:flex md:w-fit md:flex-wrap lg:shrink-0">
                  {tabDefs.map((t) => (
                    <TabsTrigger key={t.id} value={t.id} className={cn("group h-8 min-w-0 gap-1 px-1.5 md:flex-none md:gap-1.5 md:px-3", RING)}>
                      <span className="truncate">{t.label}</span>
                      <span
                        className={cn(
                          "inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10.5px] font-medium tabular-nums transition-colors",
                          "bg-zinc-200/70 text-zinc-600 group-data-[state=active]:bg-zinc-900 group-data-[state=active]:text-white",
                          t.alert && t.id === "health" && "bg-red-100 text-red-700",
                        )}
                      >
                        {t.count}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
                <div className="flex min-w-0 items-center gap-2 lg:max-w-[300px] lg:min-w-[200px] lg:flex-1">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-400" />
                    <Input
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="Search everything"
                      aria-label="Filter monitor items"
                      className="h-8 bg-white pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setQuery("")}
                        aria-label="Clear search"
                        className={cn("absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900", RING)}
                      >
                        <X className="size-3.5" />
                      </button>
                    )}
                  </div>
                  <select
                    aria-label="Filter by category"
                    value={category}
                    onChange={(e) => setCategory(e.target.value as CategoryFilter)}
                    className={cn("h-8 max-w-[44%] min-w-0 shrink-0 cursor-pointer rounded-md border border-zinc-200 bg-white px-2 text-xs font-medium text-zinc-800 md:hidden", RING)}
                  >
                    <option value="all">All categories</option>
                    {MONITOR_CATEGORIES.map((c) => (
                      <option key={c.id} value={c.id}>
                        {CATEGORY_LABEL[c.id]} ({snap.categoryCounts[c.id]})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <TabsContent value="asks" className="mt-3 min-w-0 space-y-3">
                <div className={PANEL}>
                  <PanelHeader
                    title="Needs attention"
                    description="Open questions and action items caught across team channels."
                    icon={<Inbox />}
                    right={<Badge variant="outline" className="tabular-nums">{hasFilter ? `${openAsks.length} of ${snap.counts.openAsks}` : `${snap.counts.openAsks} open`}</Badge>}
                  />
                  {openAsks.length > 0 ? (
                    <ul className="divide-y divide-zinc-100">
                      {openAsks.map((a) => (
                        <AskCard
                          key={a.id}
                          ask={a}
                          isNew={parsePhMs(a.updatedPh) > lastSeenMs}
                          todayKey={snap.manilaDate}
                        />
                      ))}
                    </ul>
                  ) : (
                    <EmptyState
                      icon={<Sparkles />}
                      title="All clear here"
                      body={hasFilter ? "No open asks match your current search or category filter." : "No open asks waiting right now."}
                    />
                  )}
                </div>

                {answeredAsks.length > 0 && (
                  <Collapsible open={answeredOpen} onOpenChange={setAnsweredOpen} className={PANEL}>
                    <CollapsibleTrigger asChild>
                      <button type="button" className={cn("flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-zinc-50/70", RING)}>
                        <span className="flex min-w-0 items-center gap-2.5">
                          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-600">
                            <CircleCheck className="size-3.5" />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold tracking-[-0.01em] text-zinc-950">Recently answered</span>
                            <span className="block truncate text-xs text-zinc-500">Automatically cleared by the sync worker once a real reply landed.</span>
                          </span>
                        </span>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <Badge variant="secondary" className="tabular-nums">{answeredAsks.length}</Badge>
                          <ChevronDown className={cn("size-4 text-zinc-500 transition-transform duration-200", answeredOpen && "rotate-180")} />
                        </span>
                      </button>
                    </CollapsibleTrigger>
                    <CollapsibleContent>
                      <ul className="divide-y divide-zinc-100 border-t border-zinc-100">
                        {visibleAnswered.map((a) => (
                          <AskCard key={a.id} ask={a} isNew={false} todayKey={snap.manilaDate} />
                        ))}
                      </ul>
                      {answeredAsks.length > 15 && (
                        <div className="border-t border-zinc-100 px-4 py-2.5 text-center">
                          <Button type="button" size="xs" variant="ghost" onClick={() => setShowAllAnswered((v) => !v)} className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                            {showAllAnswered ? "Show fewer" : `Show all ${answeredAsks.length} answered asks`}
                          </Button>
                        </div>
                      )}
                    </CollapsibleContent>
                  </Collapsible>
                )}
              </TabsContent>

              <TabsContent value="calendar" className="mt-3 min-w-0">
                <TeamCalendarView items={calendarItems} todayKey={snap.manilaDate} />
              </TabsContent>

              <TabsContent value="tasks" className="mt-3 min-w-0">
                <TasksView tasks={tasks} total={snap.counts.activeTasks} todayKey={snap.manilaDate} hasFilter={hasFilter} />
              </TabsContent>

              <TabsContent value="events" className="mt-3 min-w-0">
                <FeedView events={events} total={snap.counts.eventsInWindow} hours={snap.windowHours} hasFilter={hasFilter} />
              </TabsContent>

              <TabsContent value="campaigns" className="mt-3 min-w-0 space-y-3">
                <div className={PANEL}>
                  <PanelHeader
                    title="Zenith CMS campaigns"
                    description={`${snap.stats.cmsPages} landing pages: ${snap.stats.cmsPublished} published, ${snap.stats.cmsDrafts} drafts.`}
                    icon={<Megaphone />}
                    right={
                      <Button asChild size="xs" variant="outline" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                        <a href={STUDIO_ADMIN_URL} target="_blank" rel="noreferrer">
                          Open Studio
                          <ArrowUpRight />
                        </a>
                      </Button>
                    }
                  />
                  {campaigns.length > 0 ? (
                    <ul className="grid min-w-0 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
                      {campaigns.map((c) => (
                        <CampaignCard key={c.slug} c={c} nowMs={nowMs} />
                      ))}
                    </ul>
                  ) : (
                    <EmptyState icon={<Megaphone />} title="No live campaigns" body={hasFilter ? "No campaigns match your current filter." : "No active campaigns found in the CMS."} />
                  )}
                </div>
                <div className={PANEL}>
                  <PanelHeader
                    title="Checkout split tests"
                    description={`Klaviyo: ${snap.stats.klaviyoCampaigns} email campaigns, ${snap.stats.klaviyoLiveFlows} live flows.`}
                    icon={<Crown />}
                  />
                  {splits.length > 0 ? (
                    <ul className="grid min-w-0 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
                      {splits.map((s) => (
                        <SplitCard key={s.name} s={s} />
                      ))}
                    </ul>
                  ) : (
                    <EmptyState icon={<Crown />} title="No split tests" body={hasFilter ? "No split tests match your current filter." : "No active split tests reported."} />
                  )}
                </div>
              </TabsContent>

              <TabsContent value="health" className="mt-3 min-w-0">
                <div className={PANEL}>
                  <PanelHeader
                    title="Always-on sync health"
                    description="Shared sources sync for the whole team. Personal sources sync only for your account."
                    icon={<HeartPulse />}
                    right={
                      <Button asChild size="xs" variant="outline" className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                        <a href="/connections">Manage connections</a>
                      </Button>
                    }
                  />
                  <div className="min-w-0 space-y-2 border-b border-zinc-100 px-4 py-3">
                    <div className="flex h-2 w-full min-w-0 overflow-hidden rounded-full bg-zinc-100">
                      {statusMix.down > 0 && <span className="h-full bg-red-500" style={{ width: `${(statusMix.down / snap.sources.length) * 100}%` }} />}
                      {statusMix.partial > 0 && <span className="h-full bg-gold" style={{ width: `${(statusMix.partial / snap.sources.length) * 100}%` }} />}
                      {statusMix.live > 0 && <span className="h-full bg-emerald-500" style={{ width: `${(statusMix.live / snap.sources.length) * 100}%` }} />}
                    </div>
                    <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-500" />{statusMix.live} live</span>
                      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-gold" />{statusMix.partial} partial</span>
                      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-red-500" />{statusMix.down} need action</span>
                      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-200" />{statusMix.optional} optional</span>
                    </div>
                  </div>
                  <ul className="grid min-w-0 gap-3 p-3 sm:grid-cols-2 lg:grid-cols-3">
                    {sortedSources.map((s) => (
                      <HealthCard key={s.source} s={s} />
                    ))}
                  </ul>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        </section>
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
