import * as React from "react";
import { ArrowRight, Check, ChevronDown, Cpu, Lock, Play, RotateCcw } from "lucide-react";

import {
  BURST,
  CLOUD_BRIEF_MS,
  COVERAGE,
  ENDPOINT_LATENCY,
  LEGACY_BRIEF_MS,
  MEASURED_AT_PH,
  QUOTA,
  TOKENS,
  VERIFY_PASSING,
  type CoverageRow,
} from "../../../src/auth/benchmarks";
import { BENCH, type BenchmarksData, type LiveSourceView } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { SectionHead } from "@/components/SectionHead";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const INK = "#09090b";
const LEGACY = "#d4d4d8";
const GRID = "#f4f4f5";
const AXIS_TEXT = "#a1a1aa";

const FOCUS = "focus-visible:ring-[3px] focus-visible:ring-zinc-400/40";
const CARD = "rounded-xl border bg-white shadow-xs";
const SCHEDULE = "Chat every 5 min, boards and pages every 30 min, Checkout every 4 hr, 9 AM to 2 AM PHT.";

/** Typical chat window, used to turn tokens per catch-up into "catch-ups before a chat gets slow". */
const CHAT_ROOM_TOKENS = 200_000;
const LEGACY_CATCH_UPS = Math.floor(CHAT_ROOM_TOKENS / TOKENS.legacyPerCatchUp);
const CLOUD_CATCH_UPS = Math.floor(CHAT_ROOM_TOKENS / TOKENS.compactBrief);
const LIGHTER = `${Math.round(TOKENS.legacyPerCatchUp / TOKENS.compactBrief)}x`;
const BUSIEST_QUOTA = Math.max(...QUOTA.map((q) => q.pct));

const num = new Intl.NumberFormat("en-US");

function ms(v: number): string {
  return `${v.toFixed(1)} ms`;
}

function coverage(name: string): CoverageRow {
  const row = COVERAGE.find((r) => r.name === name);
  if (!row) throw new Error(`Missing coverage row: ${name}`);
  return row;
}

function liveCount(sources: LiveSourceView[]): number {
  return sources.filter((s) => s.status === "complete").length;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return reduced;
}

function SrTable({ caption, head, rows }: { caption: string; head: string[]; rows: Array<Array<string | number>> }) {
  return (
    <table className="sr-only">
      <caption>{caption}</caption>
      <thead>
        <tr>
          {head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={String(r[0])}>
            {r.map((c, i) => (i === 0 ? <th key={i} scope="row">{c}</th> : <td key={i}>{c}</td>))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LegendSwatch({ kind, children }: { kind: "ink" | "legacy" | "hollow" | "range" | "empty"; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {kind === "ink" && <span className="size-2 rounded-[2px] bg-zinc-950" />}
      {kind === "legacy" && <span className="size-2 rounded-[2px] bg-zinc-400" />}
      {kind === "empty" && <span className="size-2 rounded-[2px] bg-zinc-100 ring-1 ring-zinc-200 ring-inset" />}
      {kind === "hollow" && <span className="size-2 rounded-full border-[1.5px] border-zinc-400 bg-white" />}
      {kind === "range" && <span className="h-0.5 w-3 rounded-full bg-zinc-300" />}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ Hero */

function Hero({ data }: { data: BenchmarksData }) {
  const live = liveCount(data.sources);
  const total = data.sources.length;
  const stats = [
    { value: "~90 sec to <0.1 sec", note: "Same question, data already waiting" },
    { value: `${BENCH.checkoutPages} pages, not 20`, note: "Old tools stopped at the first page" },
    { value: `${LIGHTER} lighter`, note: "Far more room in every chat" },
    { value: "$0 extra", note: "Runs on the plan Amare already pays for" },
  ];
  return (
    <section className="pt-12 sm:pt-[72px]">
      <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-[12.5px] leading-5 text-zinc-600 shadow-xs">
        <StatusDot tone={live === total ? "success" : live > 0 ? "warning" : "muted"} />
        <span className="min-w-0 tabular-nums">
          {live} of {total} live right now
        </span>
      </span>
      <h1 className="mt-5 max-w-[17em] text-[32px] leading-[1.1] font-semibold tracking-[-0.035em] text-balance text-zinc-950 sm:text-[44px] sm:leading-[1.05]">
        Same question. <span className="whitespace-nowrap">90 seconds</span> vs instant.
      </h1>
      <p className="mt-5 max-w-[38em] text-base leading-[26px] text-pretty text-zinc-500">
        The old local tools opened hidden browsers on your laptop every time you asked. {data.brand} Cloud keeps the answers ready in the cloud, for the whole team, all day.
      </p>
      <div className="mt-7 flex flex-wrap gap-2">
        <Button asChild size="lg" className={FOCUS}>
          <a href="/setup#connect">
            Connect ChatGPT or Claude
            <ArrowRight />
          </a>
        </Button>
        <Button asChild size="lg" variant="outline" className={FOCUS}>
          <a href="#calculator">Estimate your team's time</a>
        </Button>
      </div>
      <dl className="mt-12 grid grid-cols-2 border-y border-zinc-200 md:grid-cols-4">
        {stats.map((s, i) => (
          <div
            key={s.value}
            className={cn(
              "flex min-w-0 flex-col gap-1 py-4 pr-3",
              i % 2 === 1 && "border-l border-zinc-200 pl-4 sm:pl-5",
              i >= 2 && "border-t border-zinc-200 md:border-t-0",
              i === 2 && "md:border-l md:pl-5",
            )}
          >
            <dt className="order-2 text-[12.5px] leading-[18px] text-zinc-500">{s.note}</dt>
            <dd className="order-1 text-[17px] leading-6 font-semibold tracking-[-0.02em] text-balance text-zinc-950 tabular-nums">{s.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/* ------------------------------------------------------------ Speed race */

/** The race replays the 90 sec wait at 10x speed so it finishes in 9 sec. */
const RACE_SPEED = 10;

function useRace() {
  const reduced = usePrefersReducedMotion();
  const [elapsed, setElapsed] = React.useState(LEGACY_BRIEF_MS);
  const [running, setRunning] = React.useState(false);
  const frame = React.useRef<number | undefined>(undefined);

  React.useEffect(() => () => window.cancelAnimationFrame(frame.current ?? 0), []);

  const start = React.useCallback(() => {
    window.cancelAnimationFrame(frame.current ?? 0);
    if (reduced) {
      setElapsed(LEGACY_BRIEF_MS);
      return;
    }
    const t0 = performance.now();
    setRunning(true);
    setElapsed(0);
    const tick = (now: number) => {
      const sim = Math.min((now - t0) * RACE_SPEED, LEGACY_BRIEF_MS);
      setElapsed(sim);
      if (sim < LEGACY_BRIEF_MS) frame.current = window.requestAnimationFrame(tick);
      else setRunning(false);
    };
    frame.current = window.requestAnimationFrame(tick);
  }, [reduced]);

  return { elapsed, running, start };
}

function RaceLane({
  who,
  sub,
  pct,
  status,
  tone,
}: {
  who: string;
  sub: string;
  pct: number;
  status: React.ReactNode;
  tone: "old" | "cloud";
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5">
        <p className="text-[13.5px] leading-5 font-medium text-zinc-950">
          {who}
          <span className="ml-2 font-normal text-zinc-500">{sub}</span>
        </p>
        <span className={cn("font-mono text-[13px] tabular-nums", tone === "old" ? "text-zinc-500" : "text-zinc-950")}>{status}</span>
      </div>
      <div className="h-7 overflow-hidden rounded-md bg-zinc-100">
        <span
          className={cn("block h-full rounded-md", tone === "old" ? "bg-zinc-300" : "bg-zinc-950")}
          style={{ width: `${pct}%`, minWidth: pct > 0 ? 4 : 0 }}
        />
      </div>
    </div>
  );
}

function SpeedRaceSection({ brand }: { brand: string }) {
  const { elapsed, running, start } = useRace();
  const ref = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        start();
      },
      { threshold: 0.5 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [start]);
  const oldPct = (elapsed / LEGACY_BRIEF_MS) * 100;
  const cloudDone = elapsed >= CLOUD_BRIEF_MS;
  const secs = Math.floor(elapsed / 1000);
  return (
    <section ref={ref} id="speed" className="scroll-mt-20 pt-16">
      <SectionHead
        title="The speed race"
        aside={
          <Button type="button" size="sm" variant="outline" onClick={start} disabled={running} className={FOCUS}>
            {elapsed >= LEGACY_BRIEF_MS ? <RotateCcw /> : <Play />}
            {running ? "Racing" : "Race again"}
          </Button>
        }
      >
        Both bars use the same straight scale. The Cloud bar is a sliver because it really is that short.
      </SectionHead>
      <figure className={cn(CARD, "flex flex-col gap-6 p-4 sm:p-6")}>
        <RaceLane
          who="Old local tools"
          sub="waiting for hidden browsers"
          pct={oldPct}
          tone="old"
          status={running ? `Waiting ${secs} sec` : "~90 sec"}
        />
        <RaceLane
          who={`${brand} Cloud`}
          sub="data ready before you ask"
          pct={cloudDone ? (CLOUD_BRIEF_MS / LEGACY_BRIEF_MS) * 100 : 0}
          tone="cloud"
          status={
            <span className="inline-flex items-center gap-1.5">
              <Check className="size-3.5 text-emerald-600" aria-hidden="true" />
              {"<0.1 sec"}
            </span>
          }
        />
        <figcaption className="flex flex-wrap items-center justify-between gap-2 border-t border-zinc-100 pt-4 text-[12.5px] leading-[18px] text-zinc-500">
          <span>By the time the old tools finish one answer, Cloud could answer the same question over 2,000 times.</span>
          {running && <span className="tabular-nums">Replaying at {RACE_SPEED}x speed</span>}
        </figcaption>
        <span className="sr-only" aria-live="polite">
          {running ? "" : "Old local tools take about 90 seconds. Cloud has the data ready in under a tenth of a second."}
        </span>
      </figure>
    </section>
  );
}

/* -------------------------------------------------------- Coverage grid */

const TILE_COLS = "grid-cols-[repeat(24,minmax(0,1fr))]";

function TileGrid({ total, lit, tone, label }: { total: number; lit: number; tone: "old" | "cloud"; label: string }) {
  return (
    <div role="img" aria-label={label} className={cn("grid gap-[2px]", TILE_COLS)}>
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn(
            "aspect-square rounded-[2px]",
            i < lit ? (tone === "old" ? "bg-zinc-400" : "bg-zinc-950") : "bg-zinc-100",
          )}
        />
      ))}
    </div>
  );
}

function PairBar({ label, old, cloud, oldText, cloudText }: { label: string; old: number; cloud: number; oldText?: string; cloudText?: string }) {
  const max = Math.max(old, cloud, 1);
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[12.5px] leading-[18px] font-medium text-zinc-700">{label}</p>
      <div className="grid grid-cols-[48px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5">
        <span className="text-[11.5px] text-zinc-500">Old</span>
        <span className="h-2 overflow-hidden rounded-full bg-zinc-100">
          <span className="block h-full min-w-[3px] rounded-full bg-zinc-300" style={{ width: `${(old / max) * 100}%` }} />
        </span>
        <span className="font-mono text-[12px] text-zinc-500 tabular-nums">{oldText ?? num.format(old)}</span>
        <span className="text-[11.5px] text-zinc-950">Cloud</span>
        <span className="h-2 overflow-hidden rounded-full bg-zinc-100">
          <span className="block h-full min-w-[3px] rounded-full bg-zinc-950" style={{ width: `${(cloud / max) * 100}%` }} />
        </span>
        <span className="font-mono text-[12px] text-zinc-950 tabular-nums">{cloudText ?? num.format(cloud)}</span>
      </div>
    </div>
  );
}

function StoryCard({ icon, name, children, story }: { icon: React.ComponentProps<typeof BrandTile>["id"]; name: string; children: React.ReactNode; story: React.ReactNode }) {
  return (
    <li className={cn(CARD, "flex min-w-0 flex-col gap-4 p-4")}>
      <p className="flex items-center gap-2.5 text-[14px] leading-5 font-semibold text-zinc-950">
        <BrandTile id={icon} size={24} />
        {name}
      </p>
      <div className="flex flex-col gap-3">{children}</div>
      <p className="mt-auto border-t border-zinc-100 pt-3 text-[13px] leading-5 text-zinc-600">{story}</p>
    </li>
  );
}

function CoverageSection({ brand }: { brand: string }) {
  const pages = coverage("Checkout pages");
  const offers = coverage("Checkout offers");
  const cms = coverage("CMS landing pages");
  const kCampaigns = coverage("Klaviyo campaigns");
  const kSegments = coverage("Klaviyo segments");
  return (
    <section id="coverage" className="scroll-mt-20 pt-16">
      <SectionHead title="What the old tools missed">
        The old tools stopped at the first page of every list. Cloud reads to the end and checks the total. Each square is one checkout page.
      </SectionHead>
      <figure className={cn(CARD, "grid gap-6 p-4 sm:p-6 md:grid-cols-2 md:gap-8")}>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[13.5px] font-medium text-zinc-500">Old local tools</p>
            <p className="font-mono text-[13px] text-zinc-500 tabular-nums">
              {pages.legacy} of {pages.cloud}
            </p>
          </div>
          <TileGrid total={pages.cloud} lit={pages.legacy} tone="old" label={`Old local tools saw ${pages.legacy} of ${pages.cloud} checkout pages`} />
        </div>
        <div className="flex min-w-0 flex-col gap-3">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-[13.5px] font-medium text-zinc-950">{brand} Cloud</p>
            <p className="font-mono text-[13px] text-zinc-950 tabular-nums">
              {pages.cloud} of {pages.cloud}
            </p>
          </div>
          <TileGrid total={pages.cloud} lit={pages.cloud} tone="cloud" label={`${brand} Cloud sees all ${pages.cloud} checkout pages`} />
        </div>
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-zinc-500 md:col-span-2">
          <LegendSwatch kind="legacy">Seen by old tools</LegendSwatch>
          <LegendSwatch kind="ink">Seen by Cloud</LegendSwatch>
          <LegendSwatch kind="empty">Missed</LegendSwatch>
        </figcaption>
      </figure>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        <StoryCard icon="checkout" name="Checkout" story="Old tools read page 1 of the Checkout admin and stopped. Most live offers were invisible to your AI.">
          <PairBar label="Checkout pages" old={pages.legacy} cloud={pages.cloud} />
          <PairBar label="Offers" old={offers.legacy} cloud={offers.cloud} />
        </StoryCard>
        <StoryCard
          icon="zenith_cms"
          name="Zenith CMS"
          story={
            <>
              Old tools still marked the ended Christmas promo as active. Cloud shows exactly {BENCH.cmsActive} live campaigns.
            </>
          }
        >
          <PairBar label="Landing pages" old={cms.legacy} cloud={cms.cloud} />
        </StoryCard>
        <StoryCard icon="klaviyo_amare" name="Klaviyo" story={`Cloud also reads all ${BENCH.klaviyoFlows} flows and ${BENCH.klaviyoLists} lists.`}>
          <PairBar label="Email campaigns" old={kCampaigns.legacy} cloud={kCampaigns.cloud} />
          <PairBar label="Segments" old={kSegments.legacy} cloud={kSegments.cloud} />
        </StoryCard>
        <StoryCard icon="monday" name="Monday" story="Old tools came back with blank owner and due date columns, so nobody could tell who owned what.">
          <div className="grid grid-cols-2 gap-2">
            <div className="flex flex-col gap-1 rounded-lg border border-zinc-200 bg-zinc-50 p-3">
              <span className="text-[11.5px] text-zinc-500">Old</span>
              <span className="text-[13px] leading-5 text-zinc-500">Blank owners and due dates</span>
            </div>
            <div className="flex flex-col gap-1 rounded-lg border border-zinc-200 bg-white p-3">
              <span className="text-[11.5px] text-zinc-950">Cloud</span>
              <span className="text-[13px] leading-5 font-medium text-zinc-950">All {num.format(Number(BENCH.mondayItems))} tasks with real columns</span>
            </div>
          </div>
        </StoryCard>
      </ul>
      <SrTable
        caption="Records returned, old local tools versus cloud"
        head={["Dataset", "Old local", "Cloud", "Gain"]}
        rows={COVERAGE.map((r) => [r.name, r.legacy, r.cloud, r.multiplier])}
      />
    </section>
  );
}

/* --------------------------------------------------------- Fuel gauge */

function FuelRow({ who, count, tone }: { who: string; count: number; tone: "old" | "cloud" }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <p className={cn("text-[13.5px] font-medium", tone === "old" ? "text-zinc-500" : "text-zinc-950")}>{who}</p>
        <p className={cn("text-[13px] tabular-nums", tone === "old" ? "text-zinc-500" : "text-zinc-950")}>~{count} catch-ups</p>
      </div>
      <div
        aria-hidden="true"
        className="grid h-8 gap-[2px] overflow-hidden rounded-md border border-zinc-200 bg-zinc-50 p-[3px]"
        style={{ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: count }, (_, i) => (
          <span key={i} className={cn("rounded-[2px]", tone === "old" ? "bg-zinc-300" : "bg-zinc-950")} />
        ))}
      </div>
    </div>
  );
}

function FuelSection({ brand }: { brand: string }) {
  return (
    <section id="chat-space" className="scroll-mt-20 pt-16">
      <SectionHead title={`${LIGHTER} lighter on your chat`}>
        Every catch-up fills up chat space. When a chat runs out, the AI slows down and starts forgetting. Each block is one catch-up that fits in a single chat.
      </SectionHead>
      <figure className={cn(CARD, "flex flex-col gap-5 p-4 sm:p-6")}>
        <FuelRow who="Old local tools" count={LEGACY_CATCH_UPS} tone="old" />
        <FuelRow who={`${brand} Cloud`} count={CLOUD_CATCH_UPS} tone="cloud" />
        <figcaption className="border-t border-zinc-100 pt-4 text-[12.5px] leading-[18px] text-zinc-500">
          About {LEGACY_CATCH_UPS} catch-ups before a chat gets slow with the old tools, about {CLOUD_CATCH_UPS} with Cloud. Based on a typical {num.format(CHAT_ROOM_TOKENS / 1000)}k-token chat,{" "}
          {num.format(TOKENS.legacyPerCatchUp)} tokens per old catch-up and {num.format(TOKENS.compactBrief)} per Cloud brief.
        </figcaption>
      </figure>
    </section>
  );
}

/* --------------------------------------------------------- Calculator */

const ROLES = [
  { id: "copy", label: "Copywriter", perDay: 3, note: "page copy checks, chat recaps, offer lookups" },
  { id: "media", label: "Media buyer", perDay: 5, note: "checkout link checks, offer and price lookups" },
  { id: "campaign", label: "Campaign manager", perDay: 6, note: "sale status, task follow-ups, page checks" },
  { id: "lead", label: "Leadership", perDay: 2, note: "morning brief and quick status checks" },
] as const;
type RoleId = (typeof ROLES)[number]["id"];

const WORKDAYS_PER_WEEK = 5;
const WORKDAYS_PER_MONTH = 22;
const HOURS_PER_WORKDAY = 8;
const SAVED_SEC_PER_CATCH_UP = (LEGACY_BRIEF_MS - CLOUD_BRIEF_MS) / 1000;

function hours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  const v = h >= 10 ? Math.round(h) : Math.round(h * 10) / 10;
  return `${v} hrs`;
}

function RolePicker({ value, onChange }: { value: RoleId; onChange: (v: RoleId) => void }) {
  const id = React.useId();
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const idx = ROLES.findIndex((r) => r.id === value);
    const next = (idx + step + ROLES.length) % ROLES.length;
    onChange(ROLES[next].id);
    refs.current[next]?.focus();
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span id={id} className="text-[13px] font-medium text-zinc-950">
        Main role on the team
      </span>
      <div role="radiogroup" aria-labelledby={id} onKeyDown={onKeyDown} className="grid grid-cols-2 gap-[3px] rounded-lg bg-zinc-100 p-[3px] sm:grid-cols-4">
        {ROLES.map((r, i) => {
          const on = r.id === value;
          return (
            <button
              key={r.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(r.id)}
              className={cn(
                "h-8 cursor-pointer rounded-md px-2 text-[13px] font-medium whitespace-nowrap text-zinc-600 transition-[color,box-shadow] outline-none hover:text-zinc-950",
                FOCUS,
                on && "bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(0,0,0,0.05),0_1px_2px_rgba(0,0,0,0.06)]",
              )}
            >
              {r.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Stat({ label, value, note, className }: { label: string; value: string; note?: string; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5 p-4 sm:p-5", className)}>
      <dt className="order-1 text-[12.5px] font-medium text-zinc-500">{label}</dt>
      <dd className="order-2 text-[26px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">{value}</dd>
      {note && <dd className="order-3 text-[12px] leading-[18px] text-zinc-500">{note}</dd>}
    </div>
  );
}

function CalculatorSection() {
  const [team, setTeam] = React.useState(15);
  const [roleId, setRoleId] = React.useState<RoleId>("campaign");
  const [rate, setRate] = React.useState("");
  const role = ROLES.find((r) => r.id === roleId) ?? ROLES[0];
  const teamId = React.useId();
  const rateId = React.useId();

  const perDayHrs = (team * role.perDay * SAVED_SEC_PER_CATCH_UP) / 3600;
  const weekHrs = perDayHrs * WORKDAYS_PER_WEEK;
  const monthHrs = perDayHrs * WORKDAYS_PER_MONTH;
  const workdays = monthHrs / HOURS_PER_WORKDAY;
  const rateNum = Number(rate);
  const value = rate.trim() !== "" && Number.isFinite(rateNum) && rateNum > 0 ? Math.round(monthHrs * rateNum) : null;

  return (
    <section id="calculator" className="scroll-mt-20 pt-16">
      <SectionHead title="How much time does your team get back?">
        Pick your team size and role. The math uses the measured 90 sec wait per catch-up and nothing else.
      </SectionHead>
      <div className={cn(CARD, "overflow-hidden")}>
        <div className="grid gap-5 border-b border-zinc-100 p-4 sm:p-5 md:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] md:gap-8">
          <div className="flex min-w-0 flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3">
              <label htmlFor={teamId} className="text-[13px] font-medium text-zinc-950">
                Team size
              </label>
              <span className="font-mono text-[13px] text-zinc-950 tabular-nums">
                {team} {team === 1 ? "person" : "people"}
              </span>
            </div>
            <input
              id={teamId}
              type="range"
              min={1}
              max={40}
              step={1}
              value={team}
              onChange={(e) => setTeam(Number(e.target.value))}
              aria-valuetext={`${team} ${team === 1 ? "person" : "people"}`}
              className={cn("h-8 w-full cursor-pointer rounded-md accent-zinc-950 outline-none", FOCUS)}
            />
            <div className="flex justify-between font-mono text-[11px] text-zinc-400">
              <span>1</span>
              <span>40</span>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2">
            <RolePicker value={roleId} onChange={setRoleId} />
            <p className="text-[12.5px] leading-[18px] text-zinc-500">
              About {role.perDay} catch-ups a day each: {role.note}.
            </p>
          </div>
        </div>
        <dl className="grid grid-cols-2 md:grid-cols-4" aria-live="polite">
          {[
            { label: "Hours back per week", value: hours(weekHrs) },
            { label: "Hours back per month", value: hours(monthHrs) },
            { label: "Workdays back per month", value: `${Math.round(workdays * 10) / 10}`, note: `${HOURS_PER_WORKDAY}-hour days` },
            {
              label: "Value per month",
              value: value === null ? "Add a rate" : `₱${num.format(value)}`,
              note: value === null ? "Optional, below" : `At ₱${num.format(rateNum)} per hour`,
            },
          ].map((st, i) => (
            <Stat
              key={st.label}
              {...st}
              className={cn(i % 2 === 1 && "border-l border-zinc-100", i >= 2 && "border-t border-zinc-100 md:border-t-0", i === 2 && "md:border-l")}
            />
          ))}
        </dl>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-zinc-100 px-4 py-3 sm:px-5">
          <label htmlFor={rateId} className="text-[13px] text-zinc-600">
            Optional: average hourly cost in PHP
          </label>
          <div className="flex h-8 items-center rounded-md border border-zinc-200 bg-white shadow-xs focus-within:border-zinc-400">
            <span className="pl-2.5 text-[13px] text-zinc-400">₱</span>
            <input
              id={rateId}
              type="number"
              inputMode="decimal"
              min={0}
              placeholder="250"
              value={rate}
              onChange={(e) => setRate(e.target.value)}
              className="h-full w-24 bg-transparent px-1.5 text-[13px] text-zinc-950 tabular-nums outline-none placeholder:text-zinc-400"
            />
          </div>
        </div>
        <p className="border-t border-zinc-100 px-4 py-3 text-[12px] leading-[18px] text-zinc-500 sm:px-5">
          Assumes about 90 sec saved per catch-up, {WORKDAYS_PER_WEEK} workdays a week and {WORKDAYS_PER_MONTH} a month. Your rate stays in this browser.
        </p>
      </div>
    </section>
  );
}

/* --------------------------------------------------------- Live strip */

function liveLine(s: LiveSourceView): string {
  const when = s.lastSync ? `checked ${s.lastSync.label}` : "not synced yet";
  return s.perTeammate ? `${s.name}, private, ${when}` : `${s.name}, ${when}`;
}

const DOT: Record<LiveSourceView["status"], "success" | "warning" | "muted"> = {
  complete: "success",
  partial: "warning",
  missing: "muted",
};

function LiveSection({ data }: { data: BenchmarksData }) {
  const live = liveCount(data.sources);
  return (
    <section id="live" className="scroll-mt-20 pt-16">
      <SectionHead
        title="Live right now"
        aside={
          <Badge variant={live === data.sources.length ? "success" : "secondary"} className="tabular-nums">
            {live} of {data.sources.length} live
          </Badge>
        }
      >
        Checked when this page loaded{data.renderedPh ? `, ${data.renderedPh}` : ""}. {SCHEDULE}
      </SectionHead>
      <ul className="flex flex-wrap gap-2">
        {data.sources.map((s) => (
          <li key={s.source}>
            {s.lastSync ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span
                    tabIndex={0}
                    className={cn(
                      "inline-flex h-9 cursor-default items-center gap-2 rounded-full border border-zinc-200 bg-white pr-3.5 pl-1.5 text-[13px] text-zinc-700 shadow-xs outline-none",
                      FOCUS,
                    )}
                  >
                    <BrandTile id={s.icon} size={22} />
                    <StatusDot tone={DOT[s.status]} />
                    {s.perTeammate && <Lock className="size-3 text-zinc-400" aria-hidden="true" />}
                    <span className="tabular-nums">{liveLine(s)}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent side="top">Last checked {s.lastSync.ph}</TooltipContent>
              </Tooltip>
            ) : (
              <span className="inline-flex h-9 items-center gap-2 rounded-full border border-zinc-200 bg-white pr-3.5 pl-1.5 text-[13px] text-zinc-500 shadow-xs">
                <BrandTile id={s.icon} size={22} />
                <StatusDot tone={DOT[s.status]} />
                {liveLine(s)}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* --------------------------------------------------------- Leadership */

function LeadershipSection() {
  return (
    <section id="leadership" className="scroll-mt-20 pt-16">
      <div className={cn(CARD, "flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:gap-6 sm:p-6")}>
        <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50">
          <Cpu className="size-5 text-zinc-700" aria-hidden="true" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-[12.5px] font-medium text-zinc-500">For leadership</p>
          <p className="text-[17px] leading-6 font-semibold tracking-[-0.015em] text-zinc-950">$0 extra software spend.</p>
          <p className="text-sm leading-[22px] text-zinc-500">
            Runs on Amare's existing $5/month Cloudflare plan at under {Math.ceil(BUSIEST_QUOTA / 10) * 10}% usage. Background sync never calls an AI model, so it adds nothing to anyone's AI bill.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------- Technical proof */

const LAT_MAX = 500;
const LAT_TICKS = [0, 100, 200, 300, 400, 500];
const latX = (v: number) => `${(Math.min(v, LAT_MAX) / LAT_MAX) * 100}%`;

function TickLabels({ ticks, x, format }: { ticks: number[]; x: (v: number) => string; format: (v: number) => string }) {
  return (
    <svg width="100%" height="16" aria-hidden="true" className="overflow-visible">
      {ticks.map((t, i) => (
        <text
          key={t}
          x={x(t)}
          y="12"
          textAnchor={i === 0 ? "start" : i === ticks.length - 1 ? "end" : "middle"}
          fill={AXIS_TEXT}
          fontSize="11"
          fontFamily="var(--font-mono)"
        >
          {format(t)}
        </text>
      ))}
    </svg>
  );
}

const ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 rounded-md px-2 py-1.5 sm:grid-cols-[176px_minmax(0,1fr)_76px]";
const ROW_PLOT = "col-span-2 sm:col-span-1 sm:col-start-2 sm:row-start-1";
const ROW_VALUE = "col-start-2 row-start-1 text-right sm:col-start-3";

function LatencyChart() {
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 px-2 text-[12.5px] text-zinc-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full bg-zinc-950" />
          Warm p50
        </span>
        <LegendSwatch kind="hollow">Cold start (first call)</LegendSwatch>
        <LegendSwatch kind="range">Fastest run to cold start</LegendSwatch>
      </figcaption>
      <div className="flex flex-col">
        {ENDPOINT_LATENCY.map((e) => {
          const top = e.cold ?? e.p50;
          return (
            <Tooltip key={e.name}>
              <TooltipTrigger asChild>
                <div tabIndex={0} className={cn(ROW, "cursor-default outline-none hover:bg-zinc-50 focus-visible:bg-zinc-50")}>
                  <div className="min-w-0">
                    <p className="truncate font-mono text-[12.5px] leading-[18px] text-zinc-950">{e.name}</p>
                    <p className="truncate text-[11.5px] leading-4 text-zinc-400">{e.note}</p>
                  </div>
                  <svg width="100%" height="20" aria-hidden="true" className={cn(ROW_PLOT, "overflow-visible")}>
                    {LAT_TICKS.map((t) => (
                      <line key={t} x1={latX(t)} x2={latX(t)} y1="0" y2="20" stroke={GRID} />
                    ))}
                    <line x1={latX(e.min)} x2={latX(top)} y1="10" y2="10" stroke={LEGACY} strokeWidth="2" strokeLinecap="round" />
                    {e.cold !== null && <circle cx={latX(e.cold)} cy="10" r="3.5" fill="#fff" stroke={AXIS_TEXT} strokeWidth="1.5" />}
                    <circle cx={latX(e.p50)} cy="10" r="5" fill={INK} stroke="#fff" strokeWidth="2" />
                  </svg>
                  <span className={cn(ROW_VALUE, "font-mono text-[12.5px] text-zinc-950 tabular-nums")}>{ms(e.p50)}</span>
                </div>
              </TooltipTrigger>
              <TooltipContent side="top" className="font-mono text-[11.5px]">
                <span className="block font-medium">{e.name}</span>
                <span className="block text-zinc-300">
                  min {ms(e.min)}, p50 {ms(e.p50)}
                </span>
                <span className="block text-zinc-300">cold {e.cold === null ? "not captured" : ms(e.cold)}</span>
                {e.bytes !== undefined && <span className="block text-zinc-300">{e.bytes} bytes transferred</span>}
              </TooltipContent>
            </Tooltip>
          );
        })}
        <div className={ROW}>
          <span className="hidden text-[11.5px] text-zinc-400 sm:block">Milliseconds</span>
          <div className={ROW_PLOT}>
            <TickLabels ticks={LAT_TICKS} x={latX} format={(t) => String(t)} />
          </div>
        </div>
      </div>
      <SrTable
        caption="Live MCP endpoint latency, 5 runs each, milliseconds"
        head={["Endpoint", "Min", "p50", "Cold start"]}
        rows={ENDPOINT_LATENCY.map((e) => [e.name, e.min, e.p50, e.cold ?? "not captured"])}
      />
    </figure>
  );
}

const BURST_MAX = 800;
const burstX = (v: number) => `${(v / BURST_MAX) * 100}%`;

function BurstPanel() {
  return (
    <div className="flex min-w-0 flex-col gap-5 rounded-xl border bg-white p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-[13px] font-medium text-zinc-500">{BURST.agents} agents fire at once</p>
          <p className="text-[26px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">{ms(BURST.wallMs)}</p>
          <p className="text-[12.5px] text-zinc-500">Wall time for the whole burst</p>
        </div>
        <Badge variant="success" className="tabular-nums">
          <Check />
          {BURST.ok}/{BURST.agents} OK
        </Badge>
      </div>
      <ul className="grid grid-cols-5 gap-1.5" aria-label={`${BURST.ok} of ${BURST.agents} agent calls succeeded`}>
        {Array.from({ length: BURST.agents }, (_, i) => (
          <li key={i} className="flex h-7 items-center justify-center rounded-md border border-emerald-200/80 bg-emerald-50 font-mono text-[11px] text-emerald-700 tabular-nums">
            {String(i + 1).padStart(2, "0")}
          </li>
        ))}
      </ul>
      <figure className="flex flex-col gap-1">
        <svg width="100%" height="34" aria-hidden="true" className="overflow-visible">
          {[0, 200, 400, 600, 800].map((t) => (
            <line key={t} x1={burstX(t)} x2={burstX(t)} y1="0" y2="34" stroke={GRID} />
          ))}
          <rect x="0" y="13" height="8" width={burstX(BURST.wallMs)} rx="2" fill={LEGACY} />
          <rect x="0" y="13" height="8" width={burstX(BURST.p50Ms)} rx="2" fill={INK} />
          <line x1={burstX(BURST.p95Ms)} x2={burstX(BURST.p95Ms)} y1="8" y2="26" stroke={INK} strokeWidth="2" strokeLinecap="round" />
        </svg>
        <TickLabels ticks={[0, 200, 400, 600, 800]} x={burstX} format={(t) => `${t}`} />
        <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-zinc-500">
          <LegendSwatch kind="ink">p50 {ms(BURST.p50Ms)}</LegendSwatch>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-0.5 rounded-full bg-zinc-950" />
            p95 {ms(BURST.p95Ms)}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-[2px] bg-zinc-300" />
            Wall {ms(BURST.wallMs)}
          </span>
        </figcaption>
      </figure>
      <p className="border-t border-zinc-100 pt-4 text-[12.5px] leading-[18px] text-zinc-500">
        The old way: {BURST.agents} laptops each spin up headless Chrome at about {BURST.legacyRamMbPerLaptop} MB and wait 90+ sec each.
      </p>
    </div>
  );
}

function QuotaPanel() {
  return (
    <div className="flex min-w-0 flex-col gap-5 rounded-xl border bg-white p-4 sm:p-5">
      <div className="flex flex-col gap-0.5">
        <p className="text-[13px] font-medium text-zinc-500">Cloudflare Workers Paid headroom</p>
        <p className="text-[26px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">$0/mo extra</p>
        <p className="text-[12.5px] text-zinc-500">Monthly usage for a 15-person team on the $5 plan</p>
      </div>
      <ul className="flex flex-col gap-3.5">
        {QUOTA.map((q) => (
          <li key={q.name} className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between gap-3 text-[13px]">
              <span className="min-w-0 truncate text-zinc-950">{q.name}</span>
              <span className="shrink-0 font-mono text-[12px] text-zinc-500 tabular-nums">
                {q.detail && <span className="mr-2">{q.detail}</span>}
                <span className="text-zinc-950">{q.label}</span>
              </span>
            </div>
            <div
              role="meter"
              aria-label={q.name}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={q.pct}
              aria-valuetext={`${q.label} of the plan`}
              className="h-1.5 overflow-hidden rounded-full bg-zinc-100"
            >
              <span className="block h-full min-w-[3px] rounded-full bg-zinc-950" style={{ width: `${q.pct}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function TechnicalProof() {
  const [open, setOpen] = React.useState(false);
  return (
    <section id="proof" className="scroll-mt-20 pt-16">
      <Collapsible open={open} onOpenChange={setOpen} className={cn(CARD, "overflow-hidden")}>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className={cn("flex w-full cursor-pointer items-center justify-between gap-4 px-4 py-4 text-left outline-none hover:bg-zinc-50/70 sm:px-5", "focus-visible:bg-zinc-50")}
          >
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-[14px] leading-5 font-semibold text-zinc-950">Technical proof (for engineers)</span>
              <span className="text-[12.5px] leading-[18px] text-zinc-500">Endpoint timings, the {BURST.agents}-agent burst test, and Cloudflare usage meters.</span>
            </span>
            <ChevronDown className={cn("size-4 shrink-0 text-zinc-500 transition-transform duration-200", open && "rotate-180")} aria-hidden="true" />
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="flex flex-col gap-6 border-t border-zinc-100 p-3 sm:p-5">
            <div className="flex flex-col gap-2">
              <p className="px-2 text-[13.5px] font-medium text-zinc-950">Every endpoint answers in about 40 ms</p>
              <p className="px-2 text-[12.5px] leading-[18px] text-zinc-500">Ten live MCP calls, five runs each. Even a cold start stays under half a second.</p>
              <LatencyChart />
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <BurstPanel />
              <QuotaPanel />
            </div>
            <p className="px-2 text-[12px] leading-[18px] text-zinc-500">
              Measured live on production, {MEASURED_AT_PH}. {VERIFY_PASSING.passed} of {VERIFY_PASSING.total} sync checks passed at measurement time. Warm brief p50 {ms(CLOUD_BRIEF_MS)}.
            </p>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

/* ---------------------------------------------------------------- CTA */

function CtaStrip({ data }: { data: BenchmarksData }) {
  return (
    <section className="pt-16">
      <div className={cn(CARD, "flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6")}>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base leading-6 font-semibold tracking-[-0.011em] text-zinc-950">Switching takes about a minute</h2>
          <p className="max-w-[48ch] text-sm leading-[22px] text-zinc-500">Paste one link into ChatGPT or Claude and sign in. Team data works right away.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="lg" className={FOCUS}>
            <a href="/setup#connect">
              Connect your AI
              <ArrowRight />
            </a>
          </Button>
          <Button asChild size="lg" variant="outline" className={FOCUS}>
            <a href={data.user ? "/monitor" : "/login?next=/monitor"}>Open Live Monitor</a>
          </Button>
        </div>
      </div>
    </section>
  );
}

export function BenchmarksPage({ data }: { data: BenchmarksData }) {
  return (
    <>
      <AppHeader brand={data.brand} active="benchmarks" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell min-w-0">
        <Hero data={data} />
        <SpeedRaceSection brand={data.brand} />
        <CoverageSection brand={data.brand} />
        <FuelSection brand={data.brand} />
        <CalculatorSection />
        <LiveSection data={data} />
        <LeadershipSection />
        <CtaStrip data={data} />
        <TechnicalProof />
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
