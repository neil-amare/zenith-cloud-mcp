import * as React from "react";
import { toast } from "sonner";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  Clock,
  Crown,
  Gauge,
  Globe,
  HeartPulse,
  Inbox,
  ListChecks,
  Lock,
  Megaphone,
  RefreshCw,
  Rss,
  Search,
  ShieldAlert,
  Sparkles,
  Users,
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
import type {
  MigrationPairView,
  MigrationStage,
  ProbeVerdict,
  SiteHealthSummary,
  WatchdogIncidentView,
  WatchdogTargetHealthView,
} from "../../../src/watchdog/types";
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
type MonitorTab = "asks" | "site-health" | "calendar" | "tasks" | "events" | "campaigns" | "health";
type TaskFilter = "all" | "overdue" | "progress" | "ready" | "no_date" | "unassigned";
type ScopeMode = "shared" | "personal";

const VALID_TABS: readonly MonitorTab[] = ["asks", "calendar", "tasks", "events", "campaigns", "health"];
const VALID_CATS = new Set<string>(MONITOR_CATEGORIES.map((c) => c.id));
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

/** Plain-language version of a raw sync error. The raw text stays available under Details. */
function friendlySyncError(raw: string | null, status: MonitorSourceHealth["status"]): string {
  const r = raw || "";
  if (status === "blocked" || /\b(401|403)\b|unauthori|forbidden|expired|invalid[_ ]?(grant|token)|sign[ -]?in|log[ -]?in|re-?auth|credential|password|session/i.test(r)) {
    return "Needs someone to sign in again. Tell Neil.";
  }
  if (/\b429\b|rate.?limit|too many/i.test(r)) return "The service asked us to slow down. It retries on its own.";
  if (/time(d)? ?out|\b5\d\d\b|network|fetch failed|econn|unavailable/i.test(r)) return "The service did not answer. It retries on its own.";
  if (status === "partial") return "Some items did not finish syncing. The next pass usually fixes it.";
  return "Sync hit a problem. It retries on its own. If it stays red, tell Neil.";
}

async function postMonitorAction(url: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const res = await fetch(url, {
    method: "POST",
    credentials: "same-origin",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.status === 503) throw new Error("Site checks are not set up yet. Tell Neil.");
  if (res.status === 401) throw new Error("Your session ended. Refresh the page and sign in again.");
  if (!res.ok || json?.ok === false) throw new Error(String(json?.error || `Request failed (HTTP ${res.status})`));
  return json || { ok: true };
}

/* ---------- primitives ---------- */

function FriendlyError({ raw, status }: { raw: string | null; status: MonitorSourceHealth["status"] }) {
  const warn = status === "partial";
  return (
    <div className={cn("min-w-0 rounded-md px-2.5 py-2 text-[12px] leading-4", warn ? "bg-amber-50 text-amber-900" : "bg-red-50 text-red-800")}>
      <p className="font-medium break-words">{friendlySyncError(raw, status)}</p>
      {raw && (
        <details className="mt-1 min-w-0">
          <summary className={cn("w-fit cursor-pointer rounded-sm text-[11px] underline underline-offset-2 [&::-webkit-details-marker]:hidden", warn ? "text-amber-800/80 decoration-amber-300" : "text-red-700/80 decoration-red-300", RING)}>
            Details
          </summary>
          <p className={cn("mt-1 font-mono text-[10.5px] leading-4 break-words [overflow-wrap:anywhere]", warn ? "text-amber-800" : "text-red-700")}>{raw}</p>
        </details>
      )}
    </div>
  );
}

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
          className={cn("inline-block min-h-6 max-w-full cursor-default truncate rounded-sm text-left underline decoration-zinc-300 decoration-dotted underline-offset-[3px]", RING)}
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

function SplitBar({
  a,
  b,
  c = 0,
  aClass,
  bClass,
  cClass = "bg-amber-300",
  label,
}: {
  a: number;
  b: number;
  c?: number;
  aClass: string;
  bClass: string;
  cClass?: string;
  label: string;
}) {
  const total = a + b + c;
  const aPct = total > 0 ? (a / total) * 100 : 0;
  const bPct = total > 0 ? (b / total) * 100 : 0;
  const cPct = total > 0 ? Math.max(0, 100 - aPct - bPct) : 0;
  return (
    <div role="img" aria-label={label} className="flex h-1.5 w-full min-w-0 overflow-hidden rounded-full bg-zinc-100">
      {total > 0 && (
        <>
          <span className={cn("h-full", aClass)} style={{ width: `${aPct}%` }} />
          <span className={cn("h-full", bClass)} style={{ width: `${bPct}%` }} />
          {c > 0 && <span className={cn("h-full", cClass)} style={{ width: `${cPct}%` }} />}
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
            <div className="flex flex-wrap items-center gap-3 px-2 pb-1.5 text-[11px] text-zinc-600">
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-500" />Ready</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-400" />Active workflow</span>
              <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-amber-300" />Needs status review</span>
            </div>
            <ul className="grid min-w-0 gap-0.5">
              {owners.map((o) => {
                const unk = o.unknown ?? 0;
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
                        <SplitBar
                          a={o.ready}
                          b={o.inProgress}
                          c={unk}
                          aClass="bg-emerald-500"
                          bClass="bg-zinc-400"
                          cClass="bg-amber-300"
                          label={`${o.ready} ready, ${o.inProgress} active workflow, ${unk} needs status review`}
                        />
                      </span>
                      <span className="truncate text-[11px] text-zinc-600">
                        {o.ready} ready · {o.inProgress} active workflow{unk > 0 ? ` · ${unk} needs status review` : ""}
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
            const title = al.title.replace(/^Draft campaign in active window/i, "Scheduled, not published");
            return (
              <li key={`${al.source}-${i}`} className="flex min-w-0 flex-col gap-2 bg-white px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", al.level === "error" ? "bg-red-500" : "bg-amber-500")} aria-hidden="true" />
                  {al.level === "error" ? (
                    <div className="min-w-0 text-[13px] leading-5 break-words text-zinc-700">
                      <p>
                        <span className="font-medium text-zinc-950">{title}.</span> {friendlySyncError(al.detail, "error")}
                      </p>
                      <details className="mt-0.5 min-w-0">
                        <summary className={cn("w-fit cursor-pointer rounded-sm text-[11.5px] text-zinc-500 underline decoration-zinc-300 underline-offset-2 [&::-webkit-details-marker]:hidden", RING)}>Details</summary>
                        <p className="mt-1 font-mono text-[11px] leading-4 break-words text-zinc-500 [overflow-wrap:anywhere]">{al.detail}</p>
                      </details>
                    </div>
                  ) : (
                    <p className="min-w-0 text-[13px] leading-5 break-words text-zinc-700">
                      <span className="font-medium text-zinc-950">{title}.</span> {al.detail}
                    </p>
                  )}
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
                    Data status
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
  busy,
  onItemState,
  onAskStatus,
  onAskMeta,
}: {
  ask: MonitorAskView;
  isNew: boolean;
  todayKey: string;
  busy?: boolean;
  onItemState?: (ask: MonitorAskView, patch: { reviewed?: boolean; followed?: boolean; snoozedUntil?: string | null }) => void;
  onAskStatus?: (ask: MonitorAskView, nextStatus: "answered" | "open") => void;
  onAskMeta?: (ask: MonitorAskView, action: "take" | "assign" | "remind") => void;
}) {
  const isOpen = ask.status === "open";
  const severity = (ask as MonitorAskView & { severity?: string }).severity;
  const due = dateKeyOf(ask.dueDate);
  const overdue = Boolean(isOpen && due && due < todayKey);
  const isSnoozed = Boolean(ask.snoozedUntil && Date.parse(ask.snoozedUntil) > Date.now());
  return (
    <li className={cn("group/ask grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2.5 px-4 py-3.5 transition-colors hover:bg-zinc-50/60", (ask.reviewed || isSnoozed) && "opacity-75")}>
      <div className="relative mt-0.5">
        <BrandTile id={SOURCE_ICON_MAP[ask.source] || "pumble"} size={30} fallbackLabel={ask.source} />
        {isNew && !ask.reviewed && <span aria-label="Unreviewed" className="absolute -top-0.5 -right-0.5 size-2.5 rounded-full bg-emerald-500 ring-2 ring-white" />}
      </div>
      <div className="min-w-0 space-y-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-zinc-600">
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
          {ask.relation && ask.relation !== "team" && ask.relation !== "private" && (
            <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">
              {ask.relation === "assigned_to_me" ? "Assigned to you" : ask.relation === "mentioned" ? "Mentioned you" : ask.relation === "following" ? "Following" : "Asked by you"}
            </Badge>
          )}
          {ask.assigneeEmail && <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">Owner: {ask.assigneeEmail}</Badge>}
          {ask.backupEmail && <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">Backup: {ask.backupEmail}</Badge>}
          {ask.reminderAt && <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">Reminder set</Badge>}
          {ask.reviewed && <Badge variant="secondary" className="px-1.5 py-0 text-[11px] font-normal">Reviewed</Badge>}
          {isSnoozed && <Badge variant="outline" className="px-1.5 py-0 text-[11px] font-normal">Snoozed</Badge>}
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
              className={cn("inline-flex min-h-8 items-center gap-0.5 rounded-sm px-1 text-[11.5px] text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
            >
              Open source
              <ArrowUpRight className="size-3" />
            </a>
          )}
        </div>
        {ask.handoffNote && <p className="text-xs text-zinc-600">Handoff: {ask.handoffNote}</p>}
        {(onItemState || onAskStatus || onAskMeta) && (
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 pt-1">
            {onItemState && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onItemState(ask, { reviewed: !ask.reviewed })}
                  className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
                >
                  {ask.reviewed ? "Unmark reviewed" : "Mark reviewed"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onItemState(ask, { followed: !ask.followed })}
                  className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
                >
                  {ask.followed ? "Following" : "Follow"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onItemState(ask, { snoozedUntil: isSnoozed ? null : new Date(Date.now() + 24 * 3600_000).toISOString() })}
                  className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
                >
                  {isSnoozed ? "Unsnooze" : "Snooze 24h"}
                </button>
              </>
            )}
            {onAskStatus && (
              <button
                type="button"
                disabled={busy}
                onClick={() => onAskStatus(ask, isOpen ? "answered" : "open")}
                className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
              >
                {isOpen ? "Confirm answered" : "Still waiting"}
              </button>
            )}
            {onAskMeta && isOpen && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAskMeta(ask, "take")}
                  className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
                >
                  Take
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAskMeta(ask, "assign")}
                  className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
                >
                  Assign / Backup
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAskMeta(ask, "remind")}
                  className={cn("inline-flex h-7 cursor-pointer items-center rounded-md border border-zinc-200 bg-white px-2 text-[11.5px] font-medium text-zinc-700 hover:bg-zinc-50", RING)}
                >
                  Remind 2h
                </button>
              </>
            )}
          </div>
        )}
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

function TasksView({
  tasks,
  total,
  todayKey,
  hasFilter,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  tasks: MonitorTaskView[];
  total: number;
  todayKey: string;
  hasFilter: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}) {
  const [filter, setFilter] = React.useState<TaskFilter>("all");
  const overdueN = tasks.filter((t) => isTaskOverdue(t, todayKey)).length;
  const readyN = tasks.filter((t) => isReadyStatus(t.status)).length;
  const noDateN = tasks.filter((t) => !dateKeyOf(t.dueDate)).length;
  const unassignedN = tasks.filter((t) => !t.owner || /^unassigned$/i.test(t.owner)).length;
  const rows = tasks.filter((t) => {
    if (filter === "overdue") return isTaskOverdue(t, todayKey);
    if (filter === "ready") return isReadyStatus(t.status);
    if (filter === "progress") return !isReadyStatus(t.status);
    if (filter === "no_date") return !dateKeyOf(t.dueDate);
    if (filter === "unassigned") return !t.owner || /^unassigned$/i.test(t.owner);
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
              { value: "all", label: <>All <span className="text-zinc-500 tabular-nums">{tasks.length}</span></> },
              { value: "overdue", label: <>Overdue <span className={cn("tabular-nums", overdueN > 0 ? "text-red-600" : "text-zinc-500")}>{overdueN}</span></> },
              { value: "progress", label: "Active" },
              { value: "ready", label: <>Ready <span className="text-zinc-500 tabular-nums">{readyN}</span></> },
              { value: "no_date", label: <>No date <span className="text-zinc-500 tabular-nums">{noDateN}</span></> },
              { value: "unassigned", label: <>Unassigned <span className="text-zinc-500 tabular-nums">{unassignedN}</span></> },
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
                      <a href={t.url} target="_blank" rel="noreferrer" className={cn("block truncate font-medium text-zinc-950 hover:underline", RING)} title={t.name}>{t.name}</a>
                      <p className="truncate text-xs text-zinc-600">{t.boardName} · {t.groupTitle} · {CATEGORY_LABEL[t.category]}</p>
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
      {hasMore && onLoadMore && (
        <div className="border-t border-zinc-100 px-4 py-3 text-center">
          <Button type="button" size="xs" variant="outline" disabled={loadingMore} onClick={onLoadMore} className={RING}>
            {loadingMore ? "Loading more tasks..." : `Load more tasks (${tasks.length} of ${total.toLocaleString()})`}
          </Button>
        </div>
      )}
    </div>
  );
}

/* ---------- feed ---------- */

function FeedView({
  events,
  total,
  hours,
  hasFilter,
  hasMore,
  loadingMore,
  onLoadMore,
}: {
  events: MonitorEventView[];
  total: number;
  hours: number;
  hasFilter: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
}) {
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
      <PanelHeader title="What happened" description={`Showing ${events.length} of ${total.toLocaleString()} updates from the last ${windowLabel(hours)}, newest first.`} icon={<Rss />} />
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
                            className={cn("inline-flex min-h-8 items-center gap-0.5 rounded-sm px-1 text-[11.5px] text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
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
      {hasMore && onLoadMore && (
        <div className="border-t border-zinc-100 px-4 py-3 text-center">
          <Button type="button" size="xs" variant="outline" disabled={loadingMore} onClick={onLoadMore} className={RING}>
            {loadingMore ? "Loading more updates..." : `Load more updates (${events.length} of ${total.toLocaleString()})`}
          </Button>
        </div>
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
          {active ? "Running" : "Scheduled, not published"}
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
        <span className="text-zinc-500">Winning</span>
        <span className="truncate font-medium text-zinc-900">{s.leader || "Too early"}</span>
        {s.leaderChanged && (
          <Badge variant="warning" className="ml-auto shrink-0">
            <StatusDot tone="warning" />
            Winner changed
          </Badge>
        )}
      </div>
      <dl className="grid min-w-0 grid-cols-3 divide-x divide-zinc-100 rounded-md border border-zinc-100 bg-zinc-50/60 text-center">
        <div className="min-w-0 px-1.5 py-1.5">
          <dt className="truncate text-[10.5px] text-zinc-500">Conversion</dt>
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
      {(s.lastError || s.status === "blocked" || s.status === "error") && <FriendlyError raw={s.lastError} status={s.status} />}
    </li>
  );
}

/* ---------- site health (zenith-watchdog) ---------- */

type BadgeTone = "success" | "warning" | "destructive" | "secondary" | "outline" | "default";
type DotTone = "success" | "warning" | "destructive" | "muted";
type PageFilter = "all" | "problems";

const VERDICT_META: Record<ProbeVerdict, { label: string; badge: BadgeTone; dot: DotTone; rank: number }> = {
  fail: { label: "Fail", badge: "destructive", dot: "destructive", rank: 0 },
  warn: { label: "Warn", badge: "warning", dot: "warning", rank: 1 },
  blocked: { label: "Blocked", badge: "outline", dot: "muted", rank: 2 },
  unknown: { label: "Not checked", badge: "outline", dot: "muted", rank: 3 },
  pass: { label: "Pass", badge: "success", dot: "success", rank: 4 },
};

const STAGE_META: Record<MigrationStage, { label: string; badge: BadgeTone }> = {
  cms_only: { label: "CMS only", badge: "outline" },
  discovered: { label: "Found", badge: "outline" },
  mapped: { label: "Mapped", badge: "secondary" },
  parity_failed: { label: "Parity failed", badge: "destructive" },
  ready: { label: "Ready", badge: "success" },
  verified: { label: "Verified", badge: "success" },
  cut_over: { label: "Cut over", badge: "default" },
};

const PAGE_LIMIT = 40;

function urlPath(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname === "/" ? "" : u.pathname}`;
  } catch {
    return url;
  }
}

function sourceLabel(source: string): string {
  if (/^(cms|zenith)/i.test(source)) return "CMS";
  if (/^(wp|wordpress)/i.test(source)) return "WP";
  return source.toUpperCase().slice(0, 6);
}

function fmtMs(ms: number | null | undefined): string {
  return typeof ms === "number" && Number.isFinite(ms) && ms > 0 ? `${Math.round(ms).toLocaleString()} ms` : "n/a";
}

function SpeedBadge({ pct }: { pct: number | null }) {
  if (pct === null || !Number.isFinite(pct)) return <span className="text-xs text-zinc-400">n/a</span>;
  const r = Math.round(pct);
  if (r > 0) return <TruncBadge variant="success">{r}% faster</TruncBadge>;
  if (r < 0) return <TruncBadge variant="destructive">{Math.abs(r)}% slower</TruncBadge>;
  return <TruncBadge variant="outline">Same speed</TruncBadge>;
}

function ParityMark({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span className={cn("inline-flex min-w-0 items-center gap-1 text-xs font-medium", ok ? "text-emerald-700" : "text-red-700")}>
      {ok ? <Check className="size-3.5 shrink-0" /> : <X className="size-3.5 shrink-0" />}
      <span className="truncate">{ok ? "Match" : "Mismatch"}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function VerdictBadge({ verdict }: { verdict: ProbeVerdict }) {
  const m = VERDICT_META[verdict] || VERDICT_META.unknown;
  return (
    <Badge variant={m.badge === "default" ? "secondary" : m.badge}>
      <StatusDot tone={m.dot} />
      {m.label}
    </Badge>
  );
}

function SummaryTile({
  label,
  value,
  sub,
  dot,
  active,
  onClick,
}: {
  label: string;
  value: number;
  sub: string;
  dot: DotTone;
  active?: boolean;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "flex min-w-0 cursor-pointer flex-col gap-1 rounded-lg border bg-white px-3 py-2.5 text-left transition-colors hover:border-zinc-300 hover:bg-zinc-50/60",
        RING,
        active ? "border-zinc-900 shadow-[0_0_0_1px_#18181b]" : "border-zinc-200",
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-zinc-500">
        <StatusDot tone={dot} />
        <span className="truncate">{label}</span>
      </span>
      <span className="font-mono text-xl leading-7 font-semibold text-zinc-950 tabular-nums">{value.toLocaleString()}</span>
      <span className="truncate text-[11px] text-zinc-500">{sub}</span>
    </button>
  );
}

function SpeedCompare({ cms, wp }: { cms: number | null; wp: number | null }) {
  const max = Math.max(cms || 0, wp || 0, 1);
  const times = cms && wp && cms > 0 ? wp / cms : null;
  const rows = [
    { k: "Zenith CMS", v: cms, bar: "bg-zinc-900" },
    { k: "WordPress", v: wp, bar: "bg-zinc-300" },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3 py-3">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-zinc-500">
          <Gauge className="size-3.5 shrink-0" />
          <span className="truncate">How fast pages start loading</span>
        </span>
        {times !== null && times >= 1.05 && <TruncBadge variant="success">{times.toFixed(1)}x faster on CMS</TruncBadge>}
      </div>
      <dl className="grid min-w-0 gap-2">
        {rows.map((r) => (
          <div key={r.k} className="grid min-w-0 grid-cols-[84px_minmax(0,1fr)_64px] items-center gap-2 text-xs">
            <dt className="truncate text-zinc-600">{r.k}</dt>
            <span className="block h-1.5 min-w-0 overflow-hidden rounded-full bg-zinc-100">
              <span className={cn("block h-full rounded-full", r.bar)} style={{ width: r.v ? `${Math.max(4, (r.v / max) * 100)}%` : "0%" }} />
            </span>
            <dd className="truncate text-right font-mono text-zinc-900 tabular-nums">{fmtMs(r.v)}</dd>
          </div>
        ))}
      </dl>
      <p className="truncate text-[11px] text-zinc-500">Median time to first byte. Lower is better.</p>
    </div>
  );
}

function CacheTile({ pct }: { pct: number | null }) {
  const v = pct !== null && Number.isFinite(pct) ? Math.round(pct) : null;
  return (
    <div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-zinc-200 bg-white px-3 py-3">
      <span className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-zinc-500">
        <BarChart3 className="size-3.5 shrink-0" />
        <span className="truncate">Served from cache</span>
      </span>
      <span className="font-mono text-xl leading-7 font-semibold text-zinc-950 tabular-nums">{v === null ? "n/a" : `${v}%`}</span>
      <span role="img" aria-label={v === null ? "No cache data yet" : `${v}% cache hit rate`} className="block h-1.5 w-full min-w-0 overflow-hidden rounded-full bg-zinc-100">
        <span className="block h-full rounded-full bg-emerald-500" style={{ width: `${v ?? 0}%` }} />
      </span>
      <p className="truncate text-[11px] text-zinc-500">Higher means faster pages for visitors.</p>
    </div>
  );
}

function IncidentRow({ inc, acking, onAck }: { inc: WatchdogIncidentView; acking: boolean; onAck: (id: string) => void }) {
  const critical = inc.severity === "critical";
  const acked = inc.status === "acknowledged";
  return (
    <li className="grid min-w-0 grid-cols-[3px_minmax(0,1fr)] gap-3 px-4 py-3">
      <span aria-hidden="true" className={cn("rounded-full", critical ? "bg-red-500" : "bg-amber-400")} />
      <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Badge variant={critical ? "destructive" : "warning"}>
              <StatusDot tone={critical ? "destructive" : "warning"} />
              {critical ? "Critical" : "Warning"}
            </Badge>
            {acked && <TruncBadge variant="outline">Seen by {inc.ackBy || "a teammate"}</TruncBadge>}
          </div>
          <p className="text-[13px] leading-5 font-medium break-words text-zinc-950 [overflow-wrap:anywhere]">{inc.detail || inc.title}</p>
          <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-zinc-500">
            <a
              href={inc.url}
              target="_blank"
              rel="noreferrer"
              className={cn("inline-flex max-w-full min-w-0 items-center gap-0.5 rounded-sm font-mono text-[11.5px] text-zinc-600 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
            >
              <span className="truncate">{urlPath(inc.url)}</span>
              <ArrowUpRight className="size-3 shrink-0" />
            </a>
            <span aria-hidden="true" className="text-zinc-300">·</span>
            <span className="truncate">Since {inc.openedPh}</span>
          </p>
        </div>
        {!acked && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => onAck(inc.incidentId)}
            aria-disabled={acking || undefined}
            className="shrink-0 self-start focus-visible:ring-2 focus-visible:ring-zinc-900"
          >
            {acking ? <RefreshCw className="animate-spin" /> : <Check />}
            Acknowledge
          </Button>
        )}
      </div>
    </li>
  );
}

function MigrationTracker({ migrations }: { migrations: SiteHealthSummary["migrations"] }) {
  const pairs = migrations.pairs;
  const total = Math.max(migrations.totalPairs, pairs.length);
  const readyPct = total > 0 ? (migrations.readyOrVerified / total) * 100 : 0;
  const cutPct = total > 0 ? (migrations.cutOver / total) * 100 : 0;
  return (
    <div className={PANEL}>
      <PanelHeader
        title="WordPress to Zenith CMS migration"
        description={
          total > 0
            ? `${migrations.readyOrVerified} of ${total} pages ready or verified, ${migrations.cutOver} cut over. Each pair checks speed, tracking, and checkout links.`
            : "Page pairs show up here once a WordPress page is mapped to its CMS copy."
        }
        icon={<Gauge />}
      />
      {total > 0 && (
        <div className="min-w-0 space-y-1.5 border-b border-zinc-100 px-4 py-3">
          <div role="img" aria-label={`${migrations.cutOver} cut over, ${migrations.readyOrVerified} ready or verified, of ${total}`} className="flex h-2 w-full min-w-0 overflow-hidden rounded-full bg-zinc-100">
            <span className="h-full bg-zinc-900" style={{ width: `${cutPct}%` }} />
            <span className="h-full bg-emerald-500" style={{ width: `${Math.max(0, readyPct - cutPct)}%` }} />
          </div>
          <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-900" />Cut over</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-500" />Ready or verified</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-zinc-200" />Still in progress</span>
          </div>
        </div>
      )}
      {pairs.length > 0 ? (
        <>
          <ul className="divide-y divide-zinc-100 lg:hidden">
            {pairs.map((m) => (
              <MigrationCard key={`c-${m.pairId}`} m={m} />
            ))}
          </ul>
          <table className="hidden w-full table-fixed border-collapse text-[13px] lg:table">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50/60 text-left text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
                <th scope="col" className="px-4 py-2 font-medium">Page</th>
                <th scope="col" className="w-[92px] px-3 py-2 text-right font-medium">WordPress</th>
                <th scope="col" className="w-[92px] px-3 py-2 text-right font-medium">Zenith CMS</th>
                <th scope="col" className="w-[124px] px-3 py-2 font-medium">Speed</th>
                <th scope="col" className="w-[104px] px-3 py-2 font-medium">Tracking</th>
                <th scope="col" className="w-[104px] px-3 py-2 font-medium">Checkout</th>
                <th scope="col" className="w-[124px] px-4 py-2 font-medium">Stage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {pairs.map((m) => {
                const stage = STAGE_META[m.stage] || STAGE_META.discovered;
                return (
                  <tr key={m.pairId} className={cn("transition-colors hover:bg-zinc-50/70", m.stage === "parity_failed" && "bg-red-50/30")}>
                    <td className="min-w-0 px-4 py-2.5">
                      <p className="truncate font-mono text-[12.5px] font-medium text-zinc-950" title={m.slug}>{m.slug}</p>
                      <p className="flex min-w-0 items-center gap-2 text-xs text-zinc-500">
                        <PairLink href={m.wpUrl} label="WP" />
                        <PairLink href={m.cmsUrl} label="CMS" />
                        {m.notes && <span className="min-w-0 truncate" title={m.notes}>{m.notes}</span>}
                      </p>
                    </td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs text-zinc-600 tabular-nums">{fmtMs(m.wpTtfbMs)}</td>
                    <td className="px-3 py-2.5 text-right font-mono text-xs font-medium text-zinc-900 tabular-nums">{fmtMs(m.cmsTtfbMs)}</td>
                    <td className="px-3 py-2.5"><SpeedBadge pct={m.speedupPct} /></td>
                    <td className="px-3 py-2.5"><ParityMark ok={m.trackingParity} label="Tracking" /></td>
                    <td className="px-3 py-2.5"><ParityMark ok={m.checkoutParity} label="Checkout" /></td>
                    <td className="px-4 py-2.5"><TruncBadge variant={stage.badge === "default" ? "secondary" : stage.badge} className={stage.badge === "default" ? "border-transparent bg-zinc-900 text-white" : undefined}>{stage.label}</TruncBadge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      ) : (
        <EmptyState icon={<Globe />} title="No page pairs yet" body="Once a WordPress page and its Zenith CMS copy are paired, their speed and parity checks show here." />
      )}
    </div>
  );
}

function PairLink({ href, label }: { href: string; label: string }) {
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className={cn("inline-flex shrink-0 items-center gap-0.5 rounded-sm text-[11.5px] text-zinc-500 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
    >
      {label}
      <ArrowUpRight className="size-3" />
    </a>
  );
}

function MigrationCard({ m }: { m: MigrationPairView }) {
  const stage = STAGE_META[m.stage] || STAGE_META.discovered;
  return (
    <li className="min-w-0 space-y-2.5 px-4 py-3">
      <div className="flex min-w-0 items-start justify-between gap-2">
        <p className="min-w-0 truncate font-mono text-[12.5px] font-medium text-zinc-950" title={m.slug}>{m.slug}</p>
        <TruncBadge variant={stage.badge === "default" ? "secondary" : stage.badge} className={cn("max-w-[45%] shrink-0", stage.badge === "default" && "border-transparent bg-zinc-900 text-white")}>
          {stage.label}
        </TruncBadge>
      </div>
      <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-zinc-500">WordPress</dt>
          <dd className="truncate font-mono text-zinc-700 tabular-nums">{fmtMs(m.wpTtfbMs)}</dd>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-zinc-500">CMS</dt>
          <dd className="truncate font-mono font-medium text-zinc-950 tabular-nums">{fmtMs(m.cmsTtfbMs)}</dd>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-zinc-500">Tracking</dt>
          <dd className="min-w-0"><ParityMark ok={m.trackingParity} label="Tracking" /></dd>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <dt className="shrink-0 text-zinc-500">Checkout</dt>
          <dd className="min-w-0"><ParityMark ok={m.checkoutParity} label="Checkout" /></dd>
        </div>
      </dl>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <SpeedBadge pct={m.speedupPct} />
        <PairLink href={m.wpUrl} label="WP" />
        <PairLink href={m.cmsUrl} label="CMS" />
      </div>
      {m.notes && <p className="text-[11.5px] leading-4 break-words text-zinc-500">{m.notes}</p>}
    </li>
  );
}

function CheckoutCell({ t }: { t: WatchdogTargetHealthView }) {
  if (t.checkoutLinksCount <= 0) return <span className="text-zinc-400">None</span>;
  const ok = Math.max(0, t.checkoutLinksCount - t.brokenCheckoutCount);
  return (
    <span className={cn("font-mono tabular-nums", t.brokenCheckoutCount > 0 ? "font-medium text-red-600" : "text-zinc-700")}>
      {ok}/{t.checkoutLinksCount}
      <span className="ml-1 font-sans text-[11px] text-zinc-500">ok</span>
    </span>
  );
}

function TrackingCell({ t }: { t: WatchdogTargetHealthView }) {
  if (t.verdict === "unknown" || t.verdict === "blocked") return <span className="text-xs text-zinc-400">n/a</span>;
  return t.trackingOk ? (
    <Badge variant="success" className="px-1.5 py-0 text-[11px]">
      <Check />
      OK
    </Badge>
  ) : (
    <Badge variant="destructive" className="px-1.5 py-0 text-[11px]">
      <X />
      Missing
    </Badge>
  );
}

function CacheCell({ status }: { status: string }) {
  const v = (status || "").trim().toUpperCase();
  if (!v) return <span className="text-xs text-zinc-400">n/a</span>;
  return (
    <TruncBadge variant={v === "HIT" ? "success" : "secondary"} className="px-1.5 py-0 font-mono text-[10.5px]">
      {v}
    </TruncBadge>
  );
}

function RecheckButton({ t, busy, onRecheck }: { t: WatchdogTargetHealthView; busy: boolean; onRecheck: (id: string) => void }) {
  return (
    <Button
      type="button"
      size="xs"
      variant="outline"
      onClick={() => onRecheck(t.targetId)}
      aria-disabled={busy || undefined}
      aria-label={`Recheck ${t.title || t.slug}`}
      className="shrink-0 focus-visible:ring-2 focus-visible:ring-zinc-900"
    >
      <RefreshCw className={cn(busy && "animate-spin")} />
      Recheck
    </Button>
  );
}

function problemsOf(t: WatchdogTargetHealthView) {
  return (t.checks || []).filter((c) => c.verdict !== "pass");
}

function MonitoredPages({
  targets,
  recheckingId,
  onRecheck,
  filter,
  setFilter,
}: {
  targets: WatchdogTargetHealthView[];
  recheckingId: string | null;
  onRecheck: (id: string) => void;
  filter: PageFilter;
  setFilter: (f: PageFilter) => void;
}) {
  const [query, setQuery] = React.useState("");
  const [showAll, setShowAll] = React.useState(false);
  const q = query.trim().toLowerCase();
  const problemCount = targets.filter((t) => t.verdict !== "pass").length;
  const rows = React.useMemo(
    () =>
      targets
        .filter((t) => (filter === "problems" ? t.verdict !== "pass" : true))
        .filter((t) => !q || [t.title, t.slug, t.url, t.campaignSlug, t.source].some((p) => (p || "").toLowerCase().includes(q)))
        .sort((a, b) => (VERDICT_META[a.verdict]?.rank ?? 3) - (VERDICT_META[b.verdict]?.rank ?? 3) || a.slug.localeCompare(b.slug)),
    [targets, filter, q],
  );
  const visible = showAll ? rows : rows.slice(0, PAGE_LIMIT);

  return (
    <div className={PANEL}>
      <PanelHeader
        title="Live pages we watch"
        description={`${targets.length} CMS and WordPress pages, checked for errors, speed, checkout links, and tracking.`}
        icon={<Globe />}
        right={
          <Segmented
            label="Page filter"
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: <>All <span className="text-zinc-400 tabular-nums">{targets.length}</span></> },
              { value: "problems", label: <>Problems <span className={cn("tabular-nums", problemCount > 0 ? "text-red-500" : "text-zinc-400")}>{problemCount}</span></> },
            ]}
          />
        }
      />
      <div className="border-b border-zinc-100 px-4 py-2.5">
        <div className="relative min-w-0 sm:max-w-[320px]">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-400" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search pages or URLs"
            aria-label="Search monitored pages"
            className="h-8 bg-white pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear page search"
              className={cn("absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900", RING)}
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>
      {rows.length > 0 ? (
        <>
          <ul className="divide-y divide-zinc-100 lg:hidden">
            {visible.map((t) => {
              const problems = problemsOf(t);
              return (
                <li key={`c-${t.targetId}`} className="min-w-0 space-y-2 px-4 py-3">
                  <div className="flex min-w-0 items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 rounded border border-zinc-200 bg-zinc-50 px-1 font-mono text-[10px] leading-4 text-zinc-600">{sourceLabel(t.source)}</span>
                        <span className="truncate text-[13px] font-medium text-zinc-950" title={t.title || t.slug}>{t.title || t.slug}</span>
                      </p>
                      <a href={t.url} target="_blank" rel="noreferrer" className={cn("block max-w-full truncate rounded-sm font-mono text-[11.5px] text-zinc-500 hover:text-zinc-950", RING)}>
                        {urlPath(t.url)}
                      </a>
                    </div>
                    <VerdictBadge verdict={t.verdict} />
                  </div>
                  <dl className="grid min-w-0 grid-cols-2 gap-x-3 gap-y-1.5 text-xs min-[420px]:grid-cols-3">
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <dt className="shrink-0 text-zinc-500">HTTP</dt>
                      <dd className={cn("font-mono tabular-nums", t.httpStatus >= 400 ? "font-medium text-red-600" : "text-zinc-700")}>{t.httpStatus || "n/a"}</dd>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <dt className="shrink-0 text-zinc-500">Speed</dt>
                      <dd className={cn("truncate font-mono tabular-nums", t.ttfbMs > 800 ? "text-amber-700" : "text-zinc-700")}>{fmtMs(t.ttfbMs)}</dd>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <dt className="shrink-0 text-zinc-500">Cache</dt>
                      <dd className="min-w-0"><CacheCell status={t.cacheStatus} /></dd>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <dt className="shrink-0 text-zinc-500">Checkout</dt>
                      <dd className="min-w-0 text-xs"><CheckoutCell t={t} /></dd>
                    </div>
                    <div className="flex min-w-0 items-center justify-between gap-2">
                      <dt className="shrink-0 text-zinc-500">Tracking</dt>
                      <dd className="min-w-0"><TrackingCell t={t} /></dd>
                    </div>
                  </dl>
                  {problems.length > 0 && (
                    <ul className="min-w-0 space-y-1">
                      {problems.slice(0, 3).map((c) => (
                        <li key={c.code} className={cn("flex min-w-0 items-start gap-1.5 text-[11.5px] leading-4", c.verdict === "fail" ? "text-red-700" : "text-amber-800")}>
                          <span aria-hidden="true" className={cn("mt-1 size-1.5 shrink-0 rounded-full", c.verdict === "fail" ? "bg-red-500" : "bg-amber-500")} />
                          <span className="min-w-0 break-words">{c.message}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex min-w-0 items-center justify-between gap-2">
                    <span className="truncate text-[11px] text-zinc-500">{t.checkedLabel ? `Checked ${t.checkedLabel}` : "Not checked yet"}</span>
                    <RecheckButton t={t} busy={recheckingId === t.targetId} onRecheck={onRecheck} />
                  </div>
                </li>
              );
            })}
          </ul>
          <table className="hidden w-full table-fixed border-collapse text-[13px] lg:table">
            <thead>
              <tr className="border-b border-zinc-100 bg-zinc-50/60 text-left text-[11px] font-medium tracking-wide text-zinc-500 uppercase">
                <th scope="col" className="px-4 py-2 font-medium">Page</th>
                <th scope="col" className="w-[104px] px-3 py-2 font-medium">Status</th>
                <th scope="col" className="w-[60px] px-3 py-2 text-right font-medium">HTTP</th>
                <th scope="col" className="w-[84px] px-3 py-2 text-right font-medium">Speed</th>
                <th scope="col" className="w-[92px] px-3 py-2 font-medium">Cache</th>
                <th scope="col" className="w-[92px] px-3 py-2 font-medium">Checkout</th>
                <th scope="col" className="w-[96px] px-3 py-2 font-medium">Tracking</th>
                <th scope="col" className="w-[108px] px-4 py-2 text-right font-medium"><span className="sr-only">Recheck</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {visible.map((t) => {
                const problems = problemsOf(t);
                return (
                  <tr key={t.targetId} className={cn("align-top transition-colors hover:bg-zinc-50/70", t.verdict === "fail" && "bg-red-50/30")}>
                    <td className="min-w-0 px-4 py-2.5">
                      <p className="flex min-w-0 items-center gap-1.5">
                        <span className="shrink-0 rounded border border-zinc-200 bg-zinc-50 px-1 font-mono text-[10px] leading-4 text-zinc-600">{sourceLabel(t.source)}</span>
                        <span className="truncate font-medium text-zinc-950" title={t.title || t.slug}>{t.title || t.slug}</span>
                      </p>
                      <p className="flex min-w-0 items-center gap-1.5 text-xs text-zinc-500">
                        <a href={t.url} target="_blank" rel="noreferrer" className={cn("min-w-0 truncate rounded-sm font-mono text-[11.5px] hover:text-zinc-950", RING)}>
                          {urlPath(t.url)}
                        </a>
                        {t.checkedLabel && <span className="shrink-0 text-zinc-400">· {t.checkedLabel}</span>}
                      </p>
                      {problems.length > 0 && (
                        <p className={cn("mt-0.5 truncate text-[11.5px]", problems[0]!.verdict === "fail" ? "text-red-700" : "text-amber-800")} title={problems.map((c) => c.message).join("\n")}>
                          {problems[0]!.message}
                          {problems.length > 1 && <span className="text-zinc-500"> +{problems.length - 1} more</span>}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2.5"><VerdictBadge verdict={t.verdict} /></td>
                    <td className={cn("px-3 py-2.5 text-right font-mono text-xs tabular-nums", t.httpStatus >= 400 ? "font-medium text-red-600" : "text-zinc-600")}>{t.httpStatus || "n/a"}</td>
                    <td className={cn("px-3 py-2.5 text-right font-mono text-xs tabular-nums", t.ttfbMs > 800 ? "text-amber-700" : "text-zinc-700")}>{fmtMs(t.ttfbMs)}</td>
                    <td className="px-3 py-2.5"><CacheCell status={t.cacheStatus} /></td>
                    <td className="px-3 py-2.5 text-xs"><CheckoutCell t={t} /></td>
                    <td className="px-3 py-2.5"><TrackingCell t={t} /></td>
                    <td className="px-4 py-2 text-right"><RecheckButton t={t} busy={recheckingId === t.targetId} onRecheck={onRecheck} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length > PAGE_LIMIT && (
            <div className="border-t border-zinc-100 px-4 py-2.5 text-center">
              <Button type="button" size="xs" variant="ghost" onClick={() => setShowAll((v) => !v)} className="focus-visible:ring-2 focus-visible:ring-zinc-900">
                {showAll ? "Show fewer" : `Show all ${rows.length} pages`}
              </Button>
            </div>
          )}
        </>
      ) : (
        <EmptyState
          icon={<Globe />}
          title={filter === "problems" && !q ? "Every page passes" : "No pages match"}
          body={filter === "problems" && !q ? "No warnings or failures on the last check." : "Try another name or clear the filter."}
        />
      )}
    </div>
  );
}

function SiteHealthView({
  health,
  verifying,
  onVerifyAll,
  recheckingId,
  onRecheck,
  ackingId,
  onAck,
}: {
  health: SiteHealthSummary | null;
  verifying: boolean;
  onVerifyAll: () => void;
  recheckingId: string | null;
  onRecheck: (id: string) => void;
  ackingId: string | null;
  onAck: (id: string) => void;
}) {
  const [pageFilter, setPageFilter] = React.useState<PageFilter>("all");
  const pagesRef = React.useRef<HTMLDivElement | null>(null);

  const verifyButton = (
    <Button type="button" size="sm" onClick={onVerifyAll} aria-disabled={verifying || undefined} className="focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1">
      <RefreshCw className={cn("size-3.5", verifying && "animate-spin")} />
      {verifying ? "Checking pages" : "Verify live pages now"}
    </Button>
  );

  if (!health) {
    return (
      <div className={PANEL}>
        <PanelHeader title="Live site health" description="Checks every live campaign page for errors, speed, checkout links, and tracking." icon={<Globe />} right={verifyButton} />
        <EmptyState icon={<Globe />} title="Site checks are not reporting yet" body="The page watchdog has not sent results. Try Verify live pages now, or tell Neil if this stays empty." />
      </div>
    );
  }

  const c = health.counts;
  const openIncidents = health.incidents.filter((i) => i.status !== "resolved");
  const jumpToPages = (f: PageFilter) => {
    setPageFilter(f);
    window.requestAnimationFrame(() => pagesRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  return (
    <div className="min-w-0 space-y-3">
      <div className={PANEL}>
        <PanelHeader
          title="Live site health"
          description={
            <>
              Checked {c.checkedTargets} of {c.totalTargets} live pages. Last check <PhTooltip label={health.generatedAtPh.replace(/\s*PHT.*$/i, "")} ph={health.generatedAtPh} />.
            </>
          }
          icon={<Globe />}
          right={verifyButton}
        />
        {health.stale && (
          <p className="flex min-w-0 items-center gap-2 border-b border-amber-200/70 bg-amber-50/60 px-4 py-2 text-xs text-amber-900">
            <AlertTriangle className="size-3.5 shrink-0" />
            <span className="min-w-0">These results are older than usual. Press Verify live pages now for a fresh check.</span>
          </p>
        )}
        <div className="grid min-w-0 gap-3 p-3">
          <div className="grid min-w-0 grid-cols-2 gap-2 sm:grid-cols-4">
            <SummaryTile label="Passing" value={c.passing} sub="All checks green" dot="success" onClick={() => jumpToPages("all")} />
            <SummaryTile label="Warning" value={c.warning} sub="Worth a look" dot="warning" onClick={() => jumpToPages("problems")} />
            <SummaryTile label="Failing" value={c.failing} sub="Fix these first" dot="destructive" onClick={() => jumpToPages("problems")} />
            <SummaryTile label="Blocked" value={c.blocked} sub={c.unchecked > 0 ? `${c.unchecked} not checked yet` : "Could not load"} dot="muted" onClick={() => jumpToPages("problems")} />
          </div>
          <div className="grid min-w-0 gap-2 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
            <SpeedCompare cms={health.performance.cmsMedianTtfbMs} wp={health.performance.wpMedianTtfbMs} />
            <CacheTile pct={health.performance.cacheHitRatePct} />
          </div>
        </div>
      </div>

      {openIncidents.length > 0 && (
        <div className={cn(PANEL, c.criticalIncidents > 0 ? "border-red-200" : "border-amber-200")}>
          <PanelHeader
            title="Open production problems"
            description="Found by the page watchdog. Acknowledge one to tell the team you are on it."
            icon={<ShieldAlert />}
            right={
              <Badge variant={c.criticalIncidents > 0 ? "destructive" : "warning"} className="tabular-nums">
                {openIncidents.length} open
              </Badge>
            }
          />
          <ul className="divide-y divide-zinc-100">
            {openIncidents.map((inc) => (
              <IncidentRow key={inc.incidentId} inc={inc} acking={ackingId === inc.incidentId} onAck={onAck} />
            ))}
          </ul>
        </div>
      )}

      <MigrationTracker migrations={health.migrations} />

      <div ref={pagesRef} className="min-w-0 scroll-mt-20">
        <MonitoredPages targets={health.targets} recheckingId={recheckingId} onRecheck={onRecheck} filter={pageFilter} setFilter={setPageFilter} />
      </div>
    </div>
  );
}

/* ---------- team trends ---------- */

function TeamTrends({ userId, children }: { userId: string; children: React.ReactNode }) {
  const trendsKey = `zenith_monitor_trends_${userId}`;
  const [open, setOpen] = React.useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    try {
      const stored = window.localStorage.getItem(trendsKey);
      if (stored === "1" || stored === "0") return stored === "1";
    } catch {
      /* storage can be unavailable in private windows */
    }
    return Boolean(window.matchMedia?.("(min-width: 1024px)").matches);
  });
  const toggle = (next: boolean) => {
    setOpen(next);
    try {
      window.localStorage.setItem(trendsKey, next ? "1" : "0");
    } catch {
      /* storage can be unavailable in private windows */
    }
  };
  return (
    <Collapsible open={open} onOpenChange={toggle} className="mt-3 min-w-0">
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className={cn(
            "flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white px-4 py-2.5 text-left shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-colors hover:bg-zinc-50/70",
            RING,
          )}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50 text-zinc-600">
              <Users className="size-3.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold tracking-[-0.01em] text-zinc-950">Team trends</span>
              <span className="block truncate text-xs text-zinc-500">7-day activity, categories, and who is working on what.</span>
            </span>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-zinc-600">
            <span className="hidden sm:inline">{open ? "Hide" : "Show"}</span>
            <ChevronDown className={cn("size-4 transition-transform duration-200", open && "rotate-180")} />
          </span>
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-3 grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* ---------- today strip ---------- */

function TodayChip({
  count,
  label,
  tone,
  onClick,
}: {
  count: number | null;
  label: string;
  tone: DotTone;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex h-8 max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-full border bg-white px-3 text-xs text-zinc-700 shadow-xs transition-colors hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-950",
        RING,
        tone === "destructive" ? "border-red-200" : "border-zinc-200",
      )}
    >
      <StatusDot tone={tone} />
      {count !== null && <span className="font-semibold text-zinc-950 tabular-nums">{count.toLocaleString()}</span>}
      <span className="truncate">{label}</span>
    </button>
  );
}

/* ---------- page ---------- */

export function MonitorPage({ data }: { data: MonitorData }) {
  const initParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const initTabRaw = initParams.get("tab") || "asks";
  const initTab: MonitorTab = (VALID_TABS as readonly string[]).includes(initTabRaw) ? (initTabRaw as MonitorTab) : "asks";
  const initCatRaw = initParams.get("cat") || "all";
  const roleDefaultCat = (rv: string | undefined): CategoryFilter => {
    if (rv === "marketing") return "campaigns";
    if (rv === "design") return "landing_pages";
    if (rv === "engineering") return "engineering";
    return "all";
  };
  const initCat: CategoryFilter = initCatRaw !== "all" && VALID_CATS.has(initCatRaw) ? (initCatRaw as MonitorCategory) : roleDefaultCat(data.snapshot.prefs?.roleView);
  const initQ = data.snapshot.query || initParams.get("q") || "";

  const [snap, setSnap] = React.useState<MonitorSnapshot>(data.snapshot);
  const [activeTab, setActiveTab] = React.useState<MonitorTab>(initTab);
  const [selectedHours, setSelectedHours] = React.useState<number>(data.snapshot.windowHours);
  const [todayOnly, setTodayOnly] = React.useState<boolean>(Boolean(data.snapshot.todayPh));
  const [tasksLimit, setTasksLimit] = React.useState<number>(60);
  const [eventsLimit, setEventsLimit] = React.useState<number>(80);
  const [category, setCategory] = React.useState<CategoryFilter>(initCat);
  const [query, setQuery] = React.useState(initQ);
  const [scope, setScope] = React.useState<ScopeMode>(data.snapshot.scope);
  const [scopeSwitching, setScopeSwitching] = React.useState(false);
  const [refreshing, setRefreshing] = React.useState(false);
  const [refreshError, setRefreshError] = React.useState<string | null>(null);
  const [autoRefresh, setAutoRefresh] = React.useState(true);
  const [answeredOpen, setAnsweredOpen] = React.useState(false);
  const [showAllAnswered, setShowAllAnswered] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [recheckingId, setRecheckingId] = React.useState<string | null>(null);
  const [ackingId, setAckingId] = React.useState<string | null>(null);
  const [busyAskId, setBusyAskId] = React.useState<string | null>(null);
  const [savingView, setSavingView] = React.useState(false);
  const [extraTasks, setExtraTasks] = React.useState<MonitorTaskView[]>([]);
  const [extraEvents, setExtraEvents] = React.useState<MonitorEventView[]>([]);
  const [tasksHasMoreState, setTasksHasMoreState] = React.useState<boolean>(Boolean(data.snapshot.tasksHasMore));
  const [eventsHasMoreState, setEventsHasMoreState] = React.useState<boolean>(Boolean(data.snapshot.eventsHasMore));
  const [loadingMore, setLoadingMore] = React.useState<"tasks" | "events" | null>(null);
  const [recapOpen, setRecapOpen] = React.useState(false);
  const [prefsOpen, setPrefsOpen] = React.useState(false);
  const [savingPrefs, setSavingPrefs] = React.useState(false);
  const [roleView, setRoleView] = React.useState<"all" | "marketing" | "design" | "engineering" | "leadership">(data.snapshot.prefs?.roleView || "all");
  const [lang, setLang] = React.useState<"en" | "tl">(data.snapshot.prefs?.lang || "en");
  const [digestOptIn, setDigestOptIn] = React.useState<boolean>(Boolean(data.snapshot.prefs?.digestOptIn));
  const [quietStartPh, setQuietStartPh] = React.useState<string>(data.snapshot.prefs?.quietStartPh || "21:00");
  const [quietEndPh, setQuietEndPh] = React.useState<string>(data.snapshot.prefs?.quietEndPh || "08:00");
  const [lastCheckedMs, setLastCheckedMs] = React.useState<number>(() => Date.parse(data.snapshot.generatedAt));
  const nowMs = useNow(30_000);

  const reqSeqRef = React.useRef(0);
  const abortRef = React.useRef<AbortController | null>(null);
  const etagRef = React.useRef<{ hours: number; key: string; etag: string } | null>(null);
  const tabsRef = React.useRef<HTMLDivElement | null>(null);
  const searchDebounceRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (data.flash) toast.success(data.flash.slice(0, 160), { id: "monitor-flash" });
    if (data.error) toast.error(data.error.slice(0, 200), { id: "monitor-error" });
    consumeQueryParams(["flash", "error"]);
  }, [data.flash, data.error]);

  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const u = new URL(window.location.href);
    u.searchParams.delete("who");
    if (activeTab === "asks") u.searchParams.delete("tab");
    else u.searchParams.set("tab", activeTab);
    if (category === "all") u.searchParams.delete("cat");
    else u.searchParams.set("cat", category);
    // Keep private search terms out of shareable URLs
    if (scope === "personal" || !query.trim()) u.searchParams.delete("q");
    else u.searchParams.set("q", query.trim());
    if (selectedHours === 24) u.searchParams.delete("hours");
    else u.searchParams.set("hours", String(selectedHours));
    if (todayOnly) u.searchParams.set("today", "1");
    else u.searchParams.delete("today");
    if (scope === "shared") u.searchParams.delete("scope");
    else u.searchParams.set("scope", "personal");
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  }, [activeTab, category, query, selectedHours, todayOnly, scope]);

  const fetchFresh = React.useCallback(async (
    hrs: number,
    silent = false,
    overrides?: { scope?: "shared" | "personal"; today?: boolean; q?: string; tasksLimit?: number; eventsLimit?: number },
  ) => {
    const seq = ++reqSeqRef.current;
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRefreshing(true);
    try {
      const effScope = overrides?.scope ?? scope;
      const effToday = overrides?.today ?? todayOnly;
      const effQ = overrides?.q ?? query;
      const effTL = overrides?.tasksLimit ?? tasksLimit;
      const effEL = overrides?.eventsLimit ?? eventsLimit;
      const qs = new URLSearchParams({
        hours: String(hrs),
        scope: effScope,
        tasksLimit: String(effTL),
        eventsLimit: String(effEL),
      });
      if (effToday) qs.set("today", "1");
      if (effQ.trim()) qs.set("q", effQ.trim());
      const cacheKeyStr = qs.toString();
      const headers: Record<string, string> = { Accept: "application/json" };
      const known = etagRef.current;
      if (known && known.hours === hrs && known.key === cacheKeyStr) headers["If-None-Match"] = known.etag;
      const res = await fetch(`/api/monitor/snapshot?${qs.toString()}`, { cache: "no-store", credentials: "same-origin", headers, signal: ctrl.signal });
      if (seq !== reqSeqRef.current) return;
      if (res.status === 304) {
        setLastCheckedMs(Date.now());
        setRefreshError(null);
        if (!silent) toast.success("Already up to date");
        return;
      }
      if (!res.ok) throw new Error(res.status === 401 ? "Your session ended. Refresh the page." : `HTTP ${res.status}`);
      const next = (await res.json()) as MonitorSnapshot;
      if (seq !== reqSeqRef.current) return;
      const tag = res.headers.get("ETag");
      etagRef.current = tag ? { hours: hrs, key: cacheKeyStr, etag: tag } : null;
      setSnap(next);
      setScope(next.scope);
      setScopeSwitching(false);
      setExtraTasks([]);
      setExtraEvents([]);
      setTasksHasMoreState(Boolean(next.tasksHasMore));
      setEventsHasMoreState(Boolean(next.eventsHasMore));
      if (next.prefs && next.scope === "personal") {
        setRoleView(next.prefs.roleView);
        setLang(next.prefs.lang);
        setDigestOptIn(next.prefs.digestOptIn);
        setQuietStartPh(next.prefs.quietStartPh);
        setQuietEndPh(next.prefs.quietEndPh);
        if (category === "all" && next.prefs.roleView !== "all") {
          setCategory(roleDefaultCat(next.prefs.roleView));
        }
      }
      setLastCheckedMs(Date.now());
      setRefreshError(null);
      if (!silent) toast.success("Updated with the latest data");
    } catch (e) {
      if (ctrl.signal.aborted || seq !== reqSeqRef.current) return;
      const msg = e instanceof Error ? e.message : "Could not refresh";
      setRefreshError(msg);
      setScopeSwitching(false);
      if (!silent) toast.error(msg);
    } finally {
      if (seq === reqSeqRef.current) setRefreshing(false);
    }
  }, [eventsLimit, query, scope, tasksLimit, todayOnly]);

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

  const reloadAfterAction = React.useCallback(async () => {
    etagRef.current = null;
    await fetchFresh(selectedHours, true);
  }, [fetchFresh, selectedHours]);

  const handleSwitchScope = React.useCallback((nextScope: ScopeMode) => {
    if (nextScope === scope && !scopeSwitching) return;
    setScope(nextScope);
    setScopeSwitching(true);
    etagRef.current = null;
    void fetchFresh(selectedHours, false, { scope: nextScope });
  }, [fetchFresh, scope, scopeSwitching, selectedHours]);

  const handleQueryChange = React.useCallback((nextQ: string) => {
    setQuery(nextQ);
    if (searchDebounceRef.current) window.clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = window.setTimeout(() => {
      etagRef.current = null;
      void fetchFresh(selectedHours, true, { q: nextQ });
    }, 320);
  }, [fetchFresh, selectedHours]);

  const handleItemState = React.useCallback(async (
    ask: MonitorAskView,
    patch: { reviewed?: boolean; followed?: boolean; snoozedUntil?: string | null },
  ) => {
    setBusyAskId(ask.id);
    try {
      await postMonitorAction("/monitor/item-state", { itemKey: `ask:${ask.id}`, ...patch });
      await reloadAfterAction();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save item state");
    } finally {
      setBusyAskId(null);
    }
  }, [reloadAfterAction]);

  const handleAskStatus = React.useCallback(async (ask: MonitorAskView, nextStatus: "answered" | "open") => {
    setBusyAskId(ask.id);
    try {
      await postMonitorAction("/monitor/asks/update", { askId: ask.id, status: nextStatus });
      await reloadAfterAction();
      toast.success(nextStatus === "answered" ? "Marked answered" : "Marked still waiting", {
        action: {
          label: "Undo",
          onClick: () => {
            void postMonitorAction("/monitor/asks/update", { askId: ask.id, status: ask.status }).then(() => reloadAfterAction());
          },
        },
      });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update ask");
    } finally {
      setBusyAskId(null);
    }
  }, [reloadAfterAction]);

  const handleSaveCurrentView = React.useCallback(async () => {
    const label = window.prompt("Name this saved view (for your account only)");
    if (!label || !label.trim()) return;
    setSavingView(true);
    try {
      await postMonitorAction("/monitor/saved-views", {
        action: "save",
        label: label.trim().slice(0, 60),
        queryJson: JSON.stringify({ tab: activeTab, cat: category, q: query, hours: selectedHours, today: todayOnly }),
      });
      await reloadAfterAction();
      toast.success("Saved view");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save view");
    } finally {
      setSavingView(false);
    }
  }, [activeTab, category, query, reloadAfterAction, selectedHours, todayOnly]);

  const handleDeleteView = React.useCallback(async (id: string) => {
    try {
      await postMonitorAction("/monitor/saved-views", { action: "delete", id });
      await reloadAfterAction();
      toast.success("Removed saved view");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not remove view");
    }
  }, [reloadAfterAction]);

  const handleAskMeta = React.useCallback(async (ask: MonitorAskView, action: "take" | "assign" | "remind") => {
    setBusyAskId(ask.id);
    try {
      if (action === "take") {
        await postMonitorAction("/monitor/asks/meta", { askId: ask.id, assigneeEmail: data.user.email });
        toast.success("Assigned to you");
      } else if (action === "assign") {
        const assignee = window.prompt("Assignee email (leave blank to keep current)", ask.assigneeEmail || data.user.email);
        if (assignee === null) { setBusyAskId(null); return; }
        const backup = window.prompt("Backup owner email (optional)", ask.backupEmail || "");
        if (backup === null) { setBusyAskId(null); return; }
        const note = window.prompt("Handoff note (optional)", ask.handoffNote || "");
        if (note === null) { setBusyAskId(null); return; }
        await postMonitorAction("/monitor/asks/meta", { askId: ask.id, assigneeEmail: assignee, backupEmail: backup, handoffNote: note });
        toast.success("Saved owner and handoff details");
      } else {
        const reminderAt = new Date(Date.now() + 2 * 3600_000).toISOString();
        const escalateAt = new Date(Date.now() + 6 * 3600_000).toISOString();
        await postMonitorAction("/monitor/asks/meta", { askId: ask.id, reminderAt, escalateAt });
        toast.success("Reminder set for 2 hours, backup escalation at 6 hours");
      }
      await reloadAfterAction();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save ask owner");
    } finally {
      setBusyAskId(null);
    }
  }, [data.user.email, reloadAfterAction]);

  const handleSplitTopicItem = React.useCallback(async (itemKey: string, topicId: string) => {
    try {
      await postMonitorAction("/monitor/topics/override", { itemKey, topicId, split: true });
      await reloadAfterAction();
      toast.success("Removed item from topic group");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not update topic group");
    }
  }, [reloadAfterAction]);

  const handleSavePrefs = React.useCallback(async (next?: Partial<{ roleView: "all" | "marketing" | "design" | "engineering" | "leadership"; lang: "en" | "tl"; digestOptIn: boolean; quietStartPh: string; quietEndPh: string }>) => {
    const effRole = next?.roleView ?? roleView;
    const effLang = next?.lang ?? lang;
    const effDigest = next?.digestOptIn ?? digestOptIn;
    const effStart = next?.quietStartPh ?? quietStartPh;
    const effEnd = next?.quietEndPh ?? quietEndPh;
    setRoleView(effRole);
    setLang(effLang);
    setDigestOptIn(effDigest);
    setQuietStartPh(effStart);
    setQuietEndPh(effEnd);
    if (effRole === "marketing") setCategory("campaigns");
    else if (effRole === "design") setCategory("landing_pages");
    else if (effRole === "engineering") setCategory("engineering");
    else setCategory("all");
    setSavingPrefs(true);
    try {
      await postMonitorAction("/monitor/prefs", {
        roleView: effRole,
        lang: effLang,
        digestOptIn: effDigest,
        digestChannel: effDigest ? "portal_preview" : "none",
        quietStartPh: effStart,
        quietEndPh: effEnd,
      });
      await reloadAfterAction();
      toast.success("Saved preferences");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save preferences");
    } finally {
      setSavingPrefs(false);
    }
  }, [digestOptIn, lang, quietEndPh, quietStartPh, reloadAfterAction, roleView]);

  const handleLoadMoreTasks = React.useCallback(async () => {
    if (loadingMore) return;
    setLoadingMore("tasks");
    try {
      const offset = snap.tasks.length + extraTasks.length;
      const qs = new URLSearchParams({ hours: String(selectedHours), scope, tasksLimit: "100", tasksOffset: String(offset), eventsLimit: "20" });
      if (todayOnly) qs.set("today", "1");
      if (query.trim()) qs.set("q", query.trim());
      const res = await fetch(`/api/monitor/snapshot?${qs.toString()}`, { cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const page = (await res.json()) as MonitorSnapshot;
      setExtraTasks((prev) => {
        const seen = new Set([...snap.tasks.map((t) => t.id), ...prev.map((t) => t.id)]);
        return [...prev, ...page.tasks.filter((t) => !seen.has(t.id))];
      });
      setTasksHasMoreState(Boolean(page.tasksHasMore));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load more tasks");
    } finally {
      setLoadingMore(null);
    }
  }, [extraTasks.length, loadingMore, query, scope, selectedHours, snap.tasks, todayOnly]);

  const handleLoadMoreEvents = React.useCallback(async () => {
    if (loadingMore) return;
    setLoadingMore("events");
    try {
      const offset = snap.events.length + extraEvents.length;
      const qs = new URLSearchParams({ hours: String(selectedHours), scope, tasksLimit: "20", eventsLimit: "100", eventsOffset: String(offset) });
      if (todayOnly) qs.set("today", "1");
      if (query.trim()) qs.set("q", query.trim());
      const res = await fetch(`/api/monitor/snapshot?${qs.toString()}`, { cache: "no-store", credentials: "same-origin", headers: { Accept: "application/json" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const page = (await res.json()) as MonitorSnapshot;
      setExtraEvents((prev) => {
        const seen = new Set([...snap.events.map((e) => e.id), ...prev.map((e) => e.id)]);
        return [...prev, ...page.events.filter((e) => !seen.has(e.id))];
      });
      setEventsHasMoreState(Boolean(page.eventsHasMore));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load more updates");
    } finally {
      setLoadingMore(null);
    }
  }, [extraEvents.length, loadingMore, query, scope, selectedHours, snap.events, todayOnly]);

  const verifyAll = React.useCallback(async () => {
    if (verifying) return;
    setVerifying(true);
    const id = toast.loading("Checking live pages...");
    try {
      await postMonitorAction("/monitor/site-health/verify", {});
      await reloadAfterAction();
      toast.success("Live pages checked", { id });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not check pages", { id });
    } finally {
      setVerifying(false);
    }
  }, [verifying, reloadAfterAction]);

  const recheck = React.useCallback(
    async (targetId: string) => {
      if (recheckingId) return;
      setRecheckingId(targetId);
      try {
        await postMonitorAction("/monitor/site-health/verify", { target: targetId });
        await reloadAfterAction();
        toast.success("Page rechecked");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not recheck the page");
      } finally {
        setRecheckingId(null);
      }
    },
    [recheckingId, reloadAfterAction],
  );

  const acknowledge = React.useCallback(
    async (incidentId: string) => {
      if (ackingId) return;
      setAckingId(incidentId);
      try {
        await postMonitorAction("/monitor/incidents/ack", { incidentId });
        await reloadAfterAction();
        toast.success("Marked as seen. The team knows you are on it.");
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Could not acknowledge");
      } finally {
        setAckingId(null);
      }
    },
    [ackingId, reloadAfterAction],
  );

  // Single source of truth: server snapshot defines scope, never mix client guesses with mismatched payload
  const scopeMatchesPayload = !scopeSwitching && snap.scope === scope;
  const mine = snap.scope === "personal";
  const scopedOpenAsks = scopeMatchesPayload ? snap.openAsks : [];
  const scopedAnswered = scopeMatchesPayload ? snap.answeredAsks : [];
  const scopedTasks = scopeMatchesPayload ? [...snap.tasks, ...extraTasks] : [];
  const scopedCalendar = scopeMatchesPayload ? (snap.calendarItems || []) : [];

  const q = query.trim().toLowerCase();
  const hasFilter = Boolean(q) || category !== "all";
  const narrowed = hasFilter || mine;
  const catOk = (c: MonitorCategory) => category === "all" || c === category;
  const textOk = (...parts: Array<string | null | undefined>) => !q || parts.some((p) => (p || "").toLowerCase().includes(q));

  const openAsks = scopedOpenAsks.filter((a) => catOk(a.category) && textOk(a.text, a.owner, a.container, a.source));
  const answeredAsks = scopedAnswered.filter((a) => catOk(a.category) && textOk(a.text, a.owner, a.container, a.source));
  const tasks = scopedTasks.filter((t) => catOk(t.category) && textOk(t.name, t.boardName, t.groupTitle, t.owner, t.status));
  const events = (scopeMatchesPayload ? [...snap.events, ...extraEvents] : []).filter((e) => catOk(e.category) && textOk(e.title, e.summary, e.container, e.actor, e.source));
  const calendarItems = scopedCalendar.filter((c) => catOk(c.category) && textOk(c.title, c.subtitle, c.owner, c.status));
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
  const newAskCount = scopedOpenAsks.filter((a) => !a.reviewed).length;
  const readyTotal = snap.counts.readyTasks ?? (snap.ownerWorkload || []).reduce((s, o) => s + o.ready, 0);
  const progressTotal = snap.counts.inProgressTasks ?? (snap.ownerWorkload || []).reduce((s, o) => s + o.inProgress, 0);
  const unknownTotal = snap.counts.unknownStatusTasks ?? (snap.ownerWorkload || []).reduce((s, o) => s + (o.unknown ?? 0), 0);
  const lastUpdateMs = Math.max(Date.parse(snap.generatedAt) || 0, lastCheckedMs || 0);
  const liveTone = refreshError ? "bg-red-500" : autoRefresh ? "bg-emerald-500" : "bg-zinc-400";

  const site = snap.siteHealth;
  const criticalAsks = scopedOpenAsks.filter((a) => a.severity === "critical").length;
  const overdueCount = scopedCalendar.filter((c) => c.overdue).length;
  const siteProblems = site ? site.counts.failing + site.counts.warning : 0;
  const siteTone: DotTone = !site ? "muted" : site.counts.failing > 0 || site.counts.criticalIncidents > 0 ? "destructive" : site.counts.warning > 0 ? "warning" : "success";

  const openTab = (tab: MonitorTab) => {
    setActiveTab(tab);
    window.requestAnimationFrame(() => tabsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const tabDefs: Array<{ id: MonitorTab; label: string; count: number | string; alert?: boolean }> = [
    { id: "asks", label: "Needs a reply", count: openAsks.length },
    { id: "calendar", label: "Calendar", count: calendarItems.length },
    { id: "tasks", label: "Tasks", count: tasks.length },
    { id: "campaigns", label: "Campaigns", count: campaigns.length + splits.length },
    { id: "events", label: "What happened", count: events.length },
    { id: "health", label: "Data status", count: `${snap.counts.healthySources}/${snap.counts.totalSources}`, alert: statusMix.down > 0 },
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
                    <button type="button" onClick={() => openTab("health")} className={cn("inline-flex min-h-8 cursor-pointer items-center rounded-md", RING)}>
                      <Badge variant={healthTone}>
                        <StatusDot tone={healthTone} />
                        {snap.counts.healthySources} of {snap.counts.totalSources} sources live
                      </Badge>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>Open data status</TooltipContent>
                </Tooltip>
              </div>
              <h1 className="mt-2.5 text-[28px] leading-9 font-semibold tracking-[-0.035em] text-zinc-950">Live Team Monitor</h1>
              <p className="mt-1 max-w-[62ch] text-sm leading-[22px] text-zinc-500">
                Pumble, Monday, Zenith CMS, WordPress, Checkout, Klaviyo, and your own accounts in one view. Updated{" "}
                <PhTooltip label={formatRelativeSince(lastUpdateMs, nowMs)} ph={Number.isFinite(lastUpdateMs) && lastUpdateMs > 0 ? manilaStamp(lastUpdateMs) : snap.generatedAtPh} />.
                {refreshError && <span className="ml-1.5 text-red-600">Last refresh failed ({refreshError}).</span>}
              </p>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-2 md:shrink-0 md:justify-end">
              <Segmented
                label="Whose work to show"
                value={scope}
                onChange={handleSwitchScope}
                options={[
                  { value: "shared", label: "Team (shared)" },
                  { value: "personal", label: "My work" },
                ]}
              />
              <Segmented
                label="Time window"
                value={selectedHours}
                onChange={(hrs) => {
                  setSelectedHours(hrs);
                  setTodayOnly(false);
                  void fetchFresh(hrs, true, { today: false });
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
                Auto refresh
              </button>
              <Button type="button" size="sm" onClick={() => void fetchFresh(selectedHours, false)} aria-disabled={refreshing || undefined} className="focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1">
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                Refresh
              </Button>
            </div>
          </div>

          {/* Today jump strip */}
          <div className="mt-5 rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm font-semibold text-zinc-950">Today at Zenith</h2>
                  <Badge variant={snap.scope === "shared" ? "success" : "secondary"}>
                    {snap.scope === "shared" ? "Shared team view (meeting-safe)" : "My work (includes private)"}
                  </Badge>
                  {snap.todayPh && <Badge variant="outline">Since Manila midnight</Badge>}
                </div>
                <p className="text-[13.5px] leading-6 text-zinc-700">{snap.todaySummary}</p>
                {snap.scope === "personal" && snap.identityStatus?.note && (
                  <p className="text-xs text-amber-800">
                    {snap.identityStatus.note}{" "}
                    <a href="/connections" className={cn("inline-flex min-h-8 items-center underline hover:text-amber-950", RING)}>Open Connections</a>
                  </p>
                )}
                {snap.scope === "shared" && snap.counts.privateHiddenCount > 0 && (
                  <p className="text-xs text-zinc-600">
                    {snap.counts.privateHiddenCount} private item{snap.counts.privateHiddenCount === 1 ? "" : "s"} hidden from this shared view. Switch to My work to review them.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="xs" variant="outline" onClick={() => setRecapOpen((v) => !v)} className={RING}>
                  {recapOpen ? "Hide shift recap" : "Shift recap preview"}
                </Button>
                <Button type="button" size="xs" variant="outline" onClick={() => setPrefsOpen((v) => !v)} className={RING}>
                  {lang === "tl" ? "Taglish" : "English"} · Prefs
                </Button>
                <Button asChild size="xs" variant="outline">
                  <a href="/site-health">Website health</a>
                </Button>
                <Button asChild size="xs" variant="outline">
                  <a href="/page-speed">Page speed</a>
                </Button>
                <Button asChild size="xs" variant="outline">
                  <a href="/page-speed?view=migration">Migration</a>
                </Button>
              </div>
            </div>
            {recapOpen && snap.safeRecap && (
              <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-zinc-900">Meeting-safe shift recap ({snap.safeRecap.audience})</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard?.writeText(snap.safeRecap.text);
                      toast.success("Copied shared shift recap. Nothing was sent automatically.");
                    }}
                    className={RING}
                  >
                    Copy recap text
                  </Button>
                </div>
                <p className="mt-1 text-[11.5px] text-zinc-600">0 private messages or personal inbox items included. Review before pasting anywhere.</p>
                <pre className="mt-2 max-h-56 overflow-auto rounded-md border border-zinc-200 bg-white p-2.5 font-mono text-[11.5px] whitespace-pre-wrap text-zinc-800">{snap.safeRecap.text}</pre>
              </div>
            )}
            {prefsOpen && (
              <div className="mt-3 rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
                <div className="flex flex-wrap items-center gap-3">
                  <label className="flex items-center gap-1.5">
                    <span className="font-medium text-zinc-800">Role focus</span>
                    <select
                      value={roleView}
                      onChange={(e) => void handleSavePrefs({ roleView: e.target.value as "all" | "marketing" | "design" | "engineering" | "leadership" })}
                      className={cn("h-7 rounded border border-zinc-300 bg-white px-2 text-xs", RING)}
                    >
                      <option value="all">All team work</option>
                      <option value="marketing">Marketing (Campaigns)</option>
                      <option value="design">Design (Landing pages)</option>
                      <option value="engineering">Engineering</option>
                      <option value="leadership">Leadership</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1.5">
                    <span className="font-medium text-zinc-800">Wording</span>
                    <select
                      value={lang}
                      onChange={(e) => void handleSavePrefs({ lang: e.target.value === "tl" ? "tl" : "en" })}
                      className={cn("h-7 rounded border border-zinc-300 bg-white px-2 text-xs", RING)}
                    >
                      <option value="en">English</option>
                      <option value="tl">Filipino / Taglish</option>
                    </select>
                  </label>
                  <label className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={digestOptIn}
                      onChange={(e) => void handleSavePrefs({ digestOptIn: e.target.checked })}
                    />
                    <span>Opt-in daily digest preview (no auto-sending)</span>
                  </label>
                  <span className="inline-flex items-center gap-1 text-zinc-600">
                    Quiet hours PH:
                    <input type="time" value={quietStartPh} onChange={(e) => setQuietStartPh(e.target.value)} className="h-7 rounded border border-zinc-300 bg-white px-1.5 text-xs" />
                    to
                    <input type="time" value={quietEndPh} onChange={(e) => setQuietEndPh(e.target.value)} className="h-7 rounded border border-zinc-300 bg-white px-1.5 text-xs" />
                    <Button type="button" size="xs" variant="outline" disabled={savingPrefs} onClick={() => void handleSavePrefs()} className={RING}>Save</Button>
                  </span>
                </div>
                {snap.quietHoursActive && <p className="mt-1.5 text-[11.5px] text-zinc-600">Quiet hours are active right now in Philippine time.</p>}
              </div>
            )}
          </div>

          <nav aria-label="Today at a glance" className="mt-4 flex min-w-0 flex-wrap items-center gap-1.5">
            <span className="mr-1 text-xs font-medium text-zinc-500">{mine ? "Today, mine" : "Today"}</span>
            <TodayChip
              count={snap.counts.activeCampaigns}
              label={snap.counts.activeCampaigns === 1 ? "live campaign" : "live campaigns"}
              tone={snap.counts.activeCampaigns > 0 ? "success" : "muted"}
              onClick={() => openTab("campaigns")}
            />
            <TodayChip count={snap.counts.overdueItems} label="overdue across all boards" tone={snap.counts.overdueItems > 0 ? "destructive" : "muted"} onClick={() => openTab("calendar")} />
            <TodayChip
              count={criticalAsks}
              label={criticalAsks === 1 ? "critical ask" : "critical asks"}
              tone={criticalAsks > 0 ? "destructive" : "muted"}
              onClick={() => openTab("asks")}
            />
          </nav>

          {/* KPI bento */}
          <div className="mt-4 grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4">
            <KpiCard
              icon={<Inbox />}
              label={mine ? "My open asks" : "Open asks"}
              value={narrowed ? `${openAsks.length} / ${snap.counts.openAsks}` : snap.counts.openAsks.toLocaleString()}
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
              value={mine ? `${scopedTasks.length} mine` : snap.counts.activeTasks.toLocaleString()}
              pill={
                overdueCount > 0 ? (
                  <button type="button" onClick={() => openTab("calendar")} className={cn("inline-flex min-h-8 cursor-pointer items-center rounded-md", RING)}>
                    <Badge variant="destructive" className="px-1.5 py-0 text-[11px]">{overdueCount} overdue</Badge>
                  </button>
                ) : undefined
              }
              sub={`${readyTotal} ready · ${progressTotal} active workflow · ${unknownTotal} needs status review`}
            >
              <SplitBar
                a={readyTotal}
                b={progressTotal}
                c={unknownTotal}
                aClass="bg-emerald-500"
                bClass="bg-zinc-400"
                cClass="bg-amber-300"
                label={`${readyTotal} ready, ${progressTotal} active workflow, ${unknownTotal} needs status review`}
              />
            </KpiCard>
            <KpiCard
              icon={<Rss />}
              label={`Updates, last ${windowLabel(snap.windowHours)}`}
              value={hasFilter ? `${events.length} / ${snap.counts.eventsInWindow}` : snap.counts.eventsInWindow.toLocaleString()}
              sub={`Across ${snap.counts.totalSources} synced tools`}
            >
              <Sparkline values={(snap.activityByDay || []).map((d) => d.count)} />
            </KpiCard>
            <KpiCard
              icon={<Megaphone />}
              label="Live campaigns"
              value={snap.counts.activeCampaigns.toLocaleString()}
              pill={snap.counts.activeCampaigns > 0 ? <span aria-hidden="true" className="size-2 rounded-full bg-emerald-500 ring-4 ring-emerald-50" /> : undefined}
              sub={`${snap.stats.cmsPublished} of ${snap.stats.cmsPages} CMS pages published`}
            >
              <div role="img" aria-label={`${snap.stats.cmsPublished} of ${snap.stats.cmsPages} CMS pages published`} className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
                <div className="h-full rounded-full bg-zinc-900" style={{ width: `${snap.stats.cmsPages > 0 ? (snap.stats.cmsPublished / snap.stats.cmsPages) * 100 : 0}%` }} />
              </div>
            </KpiCard>
          </div>

          {scope === "personal" && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 text-xs">
              <span className="font-medium text-zinc-600">Saved views</span>
              {(snap.savedViews || []).map((v) => (
                <span key={v.id} className="inline-flex items-center rounded-full border border-zinc-200 bg-white pl-2.5 pr-1 py-0.5 text-zinc-700">
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        const parsed = JSON.parse(v.queryJson) as { tab?: MonitorTab; cat?: CategoryFilter; q?: string; hours?: number; today?: boolean };
                        if (parsed.tab && (VALID_TABS as readonly string[]).includes(parsed.tab)) setActiveTab(parsed.tab);
                        if (parsed.cat) setCategory(parsed.cat);
                        const nextQ = parsed.q || "";
                        const nextHrs = parsed.hours || selectedHours;
                        const nextToday = Boolean(parsed.today);
                        setQuery(nextQ);
                        setSelectedHours(nextHrs);
                        setTodayOnly(nextToday);
                        void fetchFresh(nextHrs, true, { q: nextQ, today: nextToday });
                      } catch {}
                    }}
                    className={cn("cursor-pointer pr-1.5 hover:text-zinc-950", RING)}
                  >
                    {v.label}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove saved view ${v.label}`}
                    onClick={() => void handleDeleteView(v.id)}
                    className={cn("inline-flex size-4 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900", RING)}
                  >
                    <X className="size-3" />
                  </button>
                </span>
              ))}
              <Button type="button" size="xs" variant="outline" disabled={savingView} onClick={() => void handleSaveCurrentView()} className={RING}>
                Save current view
              </Button>
            </div>
          )}

          {scope === "personal" && (snap.notifications || []).length > 0 && (
            <div className="mt-3 rounded-xl border border-zinc-200 bg-white p-4 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-zinc-900">In-portal digests &amp; reminders ({snap.notifications.filter((n) => !n.read).length} unread)</span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  onClick={() => void postMonitorAction("/monitor/notifications/read", { all: true }).then(() => reloadAfterAction())}
                  className={RING}
                >
                  Mark all read
                </Button>
              </div>
              <ul className="mt-2 divide-y divide-zinc-100">
                {snap.notifications.slice(0, 6).map((n) => (
                  <li key={n.id} className={cn("flex flex-wrap items-start justify-between gap-2 py-2 text-xs", n.read && "opacity-65")}>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={n.kind === "escalation" ? "warning" : n.kind === "recovery" ? "success" : "secondary"} className="text-[10.5px]">{n.kind.replace("_", " ")}</Badge>
                        <span className="font-medium text-zinc-900">{n.title}</span>
                        <span className="text-zinc-500">{n.createdPh}</span>
                      </div>
                      <p className="mt-0.5 text-zinc-600">{n.body}</p>
                    </div>
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => void postMonitorAction("/monitor/notifications/read", { id: n.id }).then(() => reloadAfterAction())}
                        className={cn("shrink-0 cursor-pointer rounded border border-zinc-200 px-2 py-0.5 text-[11px] text-zinc-700 hover:bg-zinc-50", RING)}
                      >
                        Mark read
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Team trends, tucked away so Today and Work stay in front */}
          <TeamTrends userId={data.user.id}>
            <ActivityChart days={snap.activityByDay || []} todayKey={snap.manilaDate} />
            <BreakdownPanel
              owners={snap.ownerWorkload || []}
              categoryCounts={snap.categoryCounts}
              activeCategory={category}
              onPickCategory={setCategory}
              onPickOwner={(owner) => {
                handleSwitchScope("shared");
                handleQueryChange(owner);
                openTab("tasks");
              }}
            />
          </TeamTrends>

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
                    {id !== "all" && <span className="text-current tabular-nums">{snap.categoryCounts[id]}</span>}
                  </button>
                );
              })}
            </div>
            {(hasFilter || mine) && (
              <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-zinc-500">
                <span>Showing</span>
                {mine && <Badge variant="outline">Mine: asks, tasks, calendar</Badge>}
                {category !== "all" && <Badge variant="outline">{CATEGORY_LABEL[category]}</Badge>}
                {q && <Badge variant="outline" className="max-w-[60%]"><span className="truncate">"{query.trim()}"</span></Badge>}
                {(snap.parsedQueryTokens || []).map((tok) => (
                  <Badge key={tok} variant="secondary" className="text-[11px]">{tok}</Badge>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setCategory("all");
                    handleQueryChange("");
                    handleSwitchScope("shared");
                  }}
                  className={cn("inline-flex min-h-8 cursor-pointer items-center rounded-sm px-1 font-medium text-zinc-700 underline decoration-zinc-300 underline-offset-4 hover:text-zinc-950", RING)}
                >
                  Show everything
                </button>
              </div>
            )}

            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as MonitorTab)} className="mt-3 min-w-0">
              <div className="flex min-w-0 flex-col-reverse gap-2 md:flex-row md:flex-wrap md:items-center md:justify-between">
                <TabsList className="grid h-auto w-full min-w-0 grid-cols-2 gap-1 p-1 sm:grid-cols-4 md:flex md:w-fit md:max-w-full md:flex-wrap">
                  {tabDefs.map((t, i) => (
                    <TabsTrigger
                      key={t.id}
                      value={t.id}
                      className={cn("group h-8 min-w-0 gap-1 px-1.5 md:flex-none md:gap-1.5 md:px-3", i === tabDefs.length - 1 && "col-span-2 sm:col-span-1", RING)}
                    >
                      <span className="truncate">{t.label}</span>
                      <span
                        className={cn(
                          "inline-flex h-[18px] shrink-0 items-center rounded-full px-1.5 text-[10.5px] font-medium tabular-nums transition-colors",
                          "bg-zinc-200/70 text-zinc-600 group-data-[state=active]:bg-zinc-900 group-data-[state=active]:text-white",
                          t.alert && "bg-red-100 text-red-700",
                        )}
                      >
                        {t.count}
                      </span>
                    </TabsTrigger>
                  ))}
                </TabsList>
                <div className="flex min-w-0 items-center gap-2 md:w-[280px] md:max-w-full md:flex-none">
                  <div className="relative min-w-0 flex-1">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-400" />
                    <Input
                      type="search"
                      value={query}
                      onChange={(e) => handleQueryChange(e.target.value)}
                      placeholder="Search everything"
                      aria-label="Filter monitor items"
                      className="h-8 bg-white pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => handleQueryChange("")}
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
                    title={mine ? "Waiting on you" : "Needs attention"}
                    description="Open questions and action items caught across team channels. They clear on their own once someone replies."
                    icon={<Inbox />}
                    right={<Badge variant="outline" className="tabular-nums">{narrowed ? `${openAsks.length} of ${snap.counts.openAsks}` : `${snap.counts.openAsks} open`}</Badge>}
                  />
                  {openAsks.length > 0 ? (
                    <ul className="divide-y divide-zinc-100">
                      {openAsks.map((a) => (
                        <AskCard
                          key={a.id}
                          ask={a}
                          isNew={!a.reviewed}
                          todayKey={snap.manilaDate}
                          busy={busyAskId === a.id}
                          onItemState={scope === "personal" ? (it, p) => void handleItemState(it, p) : undefined}
                          onAskStatus={(it, nextStatus) => void handleAskStatus(it, nextStatus)}
                          onAskMeta={(it, act) => void handleAskMeta(it, act)}
                        />
                      ))}
                    </ul>
                  ) : (
                    <EmptyState
                      icon={<Sparkles />}
                      title="All clear here"
                      body={
                        hasFilter
                          ? "No open asks match your current search or category filter."
                          : mine
                            ? "Nothing is waiting on you right now. Switch to Team to see everyone's asks."
                            : "No open asks waiting right now."
                      }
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
                            <span className="block truncate text-xs text-zinc-500">Cleared on their own once a real reply landed.</span>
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
                          <AskCard
                            key={a.id}
                            ask={a}
                            isNew={false}
                            todayKey={snap.manilaDate}
                            busy={busyAskId === a.id}
                            onAskStatus={(it, nextStatus) => void handleAskStatus(it, nextStatus)}
                          />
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

                {(snap.topicGroups || []).length > 0 && (
                  <div className={PANEL}>
                    <PanelHeader
                      title="Grouped topics across tools"
                      description="Related asks, tasks, campaigns, and updates matched by verified slug or campaign ID. Split any item that does not belong."
                      icon={<Sparkles />}
                      right={<Badge variant="outline" className="tabular-nums">{snap.topicGroups.length}</Badge>}
                    />
                    <ul className="divide-y divide-zinc-100">
                      {snap.topicGroups.map((tg) => (
                        <li key={tg.topicId} className="space-y-2 px-4 py-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-xs font-semibold text-zinc-950">{tg.title}</span>
                              <Badge variant="secondary" className="text-[11px]">{tg.sources.join(", ")}</Badge>
                              {tg.hasConflict && <Badge variant="warning" className="text-[11px]">Status conflict</Badge>}
                            </div>
                            <span className="text-xs text-zinc-600">{tg.items.length} linked items</span>
                          </div>
                          {tg.conflictNote && <p className="text-xs text-amber-800">{tg.conflictNote}</p>}
                          <ul className="space-y-1 pl-2">
                            {tg.items.map((it) => (
                              <li key={it.itemKey} className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-700">
                                <span className="min-w-0 flex-1 break-words">
                                  <span className="font-medium text-zinc-900">[{it.source}]</span> {it.title} ({it.status})
                                  {it.link && (
                                    <a href={it.link} target="_blank" rel="noreferrer" className={cn("ml-1.5 inline-flex min-h-8 items-center px-1 text-zinc-700 underline hover:text-zinc-950", RING)}>Source</a>
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void handleSplitTopicItem(it.itemKey, tg.topicId)}
                                  className={cn("inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded border border-zinc-200 px-2.5 text-xs text-zinc-700 hover:bg-zinc-50 hover:text-zinc-950", RING)}
                                >
                                  Split
                                </button>
                              </li>
                            ))}
                          </ul>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </TabsContent>

              <TabsContent value="site-health" className="mt-3 min-w-0">
                <SiteHealthView
                  health={site}
                  verifying={verifying}
                  onVerifyAll={() => void verifyAll()}
                  recheckingId={recheckingId}
                  onRecheck={(id) => void recheck(id)}
                  ackingId={ackingId}
                  onAck={(id) => void acknowledge(id)}
                />
              </TabsContent>

              <TabsContent value="calendar" className="mt-3 min-w-0">
                <TeamCalendarView items={calendarItems} todayKey={snap.manilaDate} />
              </TabsContent>

              <TabsContent value="tasks" className="mt-3 min-w-0">
                <TasksView
                  tasks={tasks}
                  total={snap.counts.activeTasks}
                  todayKey={snap.manilaDate}
                  hasFilter={narrowed}
                  hasMore={tasksHasMoreState}
                  loadingMore={loadingMore === "tasks"}
                  onLoadMore={() => void handleLoadMoreTasks()}
                />
              </TabsContent>

              <TabsContent value="events" className="mt-3 min-w-0">
                <FeedView
                  events={events}
                  total={snap.counts.eventsInWindow}
                  hours={snap.windowHours}
                  hasFilter={hasFilter}
                  hasMore={eventsHasMoreState}
                  loadingMore={loadingMore === "events"}
                  onLoadMore={() => void handleLoadMoreEvents()}
                />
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
                    description={`${snap.splits.length} test${snap.splits.length === 1 ? "" : "s"} from Amare Checkout. Winning means the most orders per visitor so far.`}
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
                    title="Data status"
                    description="Where this page gets its data. Shared tools sync for the whole team. Personal ones sync only for you."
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
                      {statusMix.partial > 0 && <span className="h-full bg-amber-400" style={{ width: `${(statusMix.partial / snap.sources.length) * 100}%` }} />}
                      {statusMix.live > 0 && <span className="h-full bg-emerald-500" style={{ width: `${(statusMix.live / snap.sources.length) * 100}%` }} />}
                    </div>
                    <div className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-emerald-500" />{statusMix.live} live</span>
                      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm bg-amber-400" />{statusMix.partial} partial</span>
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
