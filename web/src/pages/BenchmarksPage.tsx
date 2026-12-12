import * as React from "react";
import { ArrowRight, Check, Cpu, Lock } from "lucide-react";

import {
  BRIEF_SPEEDUP,
  BURST,
  CLOUD_BRIEF_MS,
  COVERAGE,
  ENDPOINT_LATENCY,
  LEGACY_BRIEF_MS,
  MEASURED_AT_PH,
  QUALITY_NOTES,
  QUOTA,
  SYNC_CADENCE,
  TOKENS,
  VERIFY_PASSING,
} from "../../../src/auth/benchmarks";
import type { BenchmarksData, LiveSourceView } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { SectionHead } from "@/components/SectionHead";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const INK = "#09090b";
const LEGACY = "#d4d4d8";
const GRID = "#f4f4f5";
const AXIS_TEXT = "#a1a1aa";

const num = new Intl.NumberFormat("en-US");

function ms(v: number): string {
  return `${v.toFixed(1)} ms`;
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

function LegendSwatch({ kind, children }: { kind: "ink" | "legacy" | "hollow" | "range"; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      {kind === "ink" && <span className="size-2 rounded-full bg-zinc-950" />}
      {kind === "legacy" && <span className="size-2 rounded-[2px] bg-zinc-300" />}
      {kind === "hollow" && <span className="size-2 rounded-full border-[1.5px] border-zinc-400 bg-white" />}
      {kind === "range" && <span className="h-0.5 w-3 rounded-full bg-zinc-300" />}
      {children}
    </span>
  );
}

function Hero() {
  const metrics = [
    { value: `${Math.round(CLOUD_BRIEF_MS)} ms`, label: "p50 live brief", note: `${BRIEF_SPEEDUP} faster than local sync` },
    { value: String(TOKENS.backgroundSyncAi), label: "AI tokens on background sync", note: "Cloudflare cron does the work" },
    { value: `${BURST.ok}/${BURST.agents}`, label: "agents at once, all OK", note: `Whole burst done in ${Math.round(BURST.wallMs)} ms` },
    { value: "$0/mo", label: "extra on Amare Cloudflare", note: "Inside the $5 Workers Paid plan" },
  ];
  return (
    <section className="pt-12 sm:pt-[72px]">
      <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-[12.5px] leading-5 text-zinc-600 shadow-xs">
        <StatusDot tone="success" />
        <span className="min-w-0">
          Verified live: {VERIFY_PASSING.passed}/{VERIFY_PASSING.total} passing · {MEASURED_AT_PH}
        </span>
      </span>
      <h1 className="mt-5 max-w-[15em] text-[32px] leading-[1.1] font-semibold tracking-[-0.035em] text-balance text-zinc-950 sm:text-[40px]">
        Measured in production. Built for the whole team.
      </h1>
      <p className="mt-4 max-w-[38em] text-base leading-[26px] text-zinc-500">
        Every number here comes from the live Cloudflare Workers deployment, not a lab run. This is what changes when the team stops running local MCPs and checking tabs by hand.
      </p>
      <dl className="mt-10 grid grid-cols-2 border-y border-zinc-200 md:grid-cols-4">
        {metrics.map((m, i) => (
          <div
            key={m.label}
            className={cn(
              "flex min-w-0 flex-col py-4 pr-3",
              i % 2 === 1 && "border-l border-zinc-200 pl-4 sm:pl-5",
              i >= 2 && "border-t border-zinc-200 md:border-t-0",
              i === 2 && "md:border-l md:pl-5",
            )}
          >
            <dt className="order-2 text-[13px] leading-5 font-medium text-zinc-950">{m.label}</dt>
            <dd className="order-1 text-2xl leading-8 font-semibold tracking-[-0.025em] text-zinc-950 tabular-nums sm:text-[28px] sm:leading-9">{m.value}</dd>
            <dd className="order-3 mt-0.5 text-[12.5px] leading-[18px] text-zinc-500">{m.note}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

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
        <LegendSwatch kind="ink">Warm p50</LegendSwatch>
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
                <span className="block text-zinc-300">min {ms(e.min)} · p50 {ms(e.p50)}</span>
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

const LOG_MIN = 10;
const LOG_MAX = 100_000;
const LOG_TICKS = [10, 100, 1_000, 10_000, 100_000];
const logX = (v: number) => `${(Math.log10(v / LOG_MIN) / Math.log10(LOG_MAX / LOG_MIN)) * 100}%`;
const logLabel = (v: number) => (v >= 1000 ? `${v / 1000} s` : `${v} ms`);

const BRIEF = ENDPOINT_LATENCY[0];

const LEGACY_ROWS = [
  { label: "Legacy local Chrome sync", sub: "Headless browser on each laptop", v: LEGACY_BRIEF_MS, value: "90+ sec", legacy: true },
  { label: "Cloud, 15 agents at once", sub: "Wall time for the whole burst", v: BURST.wallMs, value: ms(BURST.wallMs), legacy: false },
  { label: "Cloud brief, cold start", sub: "First call on a fresh isolate", v: BRIEF.cold ?? BRIEF.p50, value: `${BRIEF.cold} ms`, legacy: false },
  { label: "Cloud brief, warm p50", sub: "zenith_latest_brief, 5 runs", v: CLOUD_BRIEF_MS, value: ms(CLOUD_BRIEF_MS), legacy: false },
];

function LegacyChart() {
  const linearShare = (CLOUD_BRIEF_MS / LEGACY_BRIEF_MS) * 100;
  return (
    <figure className="flex flex-col gap-2">
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 px-2 text-[12.5px] text-zinc-500">
        <LegendSwatch kind="legacy">Old local MCPs</LegendSwatch>
        <LegendSwatch kind="ink">Cloud MCP</LegendSwatch>
        <span className="text-zinc-400">Log scale, each gridline is 10x</span>
      </figcaption>
      <div className="flex flex-col">
        {LEGACY_ROWS.map((r) => (
          <div key={r.label} className={ROW}>
            <div className="min-w-0">
              <p className="truncate text-[13px] leading-[18px] font-medium text-zinc-950">{r.label}</p>
              <p className="truncate text-[11.5px] leading-4 text-zinc-400">{r.sub}</p>
            </div>
            <svg width="100%" height="20" aria-hidden="true" className={cn(ROW_PLOT, "overflow-visible")}>
              {LOG_TICKS.map((t) => (
                <line key={t} x1={logX(t)} x2={logX(t)} y1="0" y2="20" stroke={GRID} />
              ))}
              <rect x="0" y="4" height="12" width={logX(r.v)} rx="3" fill={r.legacy ? LEGACY : INK} />
            </svg>
            <span className={cn(ROW_VALUE, "font-mono text-[12.5px] tabular-nums", r.legacy ? "text-zinc-500" : "text-zinc-950")}>{r.value}</span>
          </div>
        ))}
        <div className={ROW}>
          <span className="hidden text-[11.5px] text-zinc-400 sm:block">Time, log scale</span>
          <div className={ROW_PLOT}>
            <TickLabels ticks={LOG_TICKS} x={logX} format={logLabel} />
          </div>
        </div>
      </div>
      <div className="mx-2 mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t border-zinc-100 pt-4">
        <span className="text-[28px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">~{BRIEF_SPEEDUP}</span>
        <span className="max-w-[52ch] text-[13px] leading-5 text-zinc-500">
          faster per catch-up. On a linear axis the {ms(CLOUD_BRIEF_MS)} bar would be under {linearShare.toFixed(2)}% of the 90 sec bar, too thin to see, so this chart uses a log scale.
        </span>
      </div>
      <SrTable caption="Catch-up time, legacy versus cloud" head={["Run", "Time"]} rows={LEGACY_ROWS.map((r) => [r.label, r.value])} />
    </figure>
  );
}

function LatencySection() {
  return (
    <section id="latency" className="scroll-mt-20 pt-16">
      <SectionHead title="Every endpoint answers in about 40 ms">
        Ten live MCP calls against zenith-mcp.zeian.cc, five runs each. Warm calls sit between 33 and 46 ms. Even a cold start stays under half a second.
      </SectionHead>
      <Tabs defaultValue="warm" className="gap-0 overflow-hidden rounded-xl border bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 py-2.5 pr-4 pl-2.5">
          <TabsList className="max-w-full">
            <TabsTrigger value="warm" className="px-2.5 text-[12.5px]">
              Warm p50 vs cold start
            </TabsTrigger>
            <TabsTrigger value="legacy" className="px-2.5 text-[12.5px]">
              Local Chrome vs Cloud
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="warm" className="p-2 pt-4 sm:p-4">
          <LatencyChart />
        </TabsContent>
        <TabsContent value="legacy" className="p-2 pt-4 sm:p-4">
          <LegacyChart />
        </TabsContent>
      </Tabs>
    </section>
  );
}

const COV_ROW = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[176px_minmax(0,1fr)_64px_56px]";

function CoverageSection({ brand }: { brand: string }) {
  return (
    <section id="coverage" className="scroll-mt-20 pt-16">
      <SectionHead
        title="Complete data, not page 1"
        aside={
          <div className="flex flex-wrap items-center gap-4 text-[12.5px] text-zinc-500">
            <LegendSwatch kind="ink">{brand} Cloud MCP</LegendSwatch>
            <LegendSwatch kind="legacy">Old local MCPs</LegendSwatch>
          </div>
        }
      >
        The local MCPs stopped at the first page of each API. Cloud MCP paginates to the end and checks every count against the source total. Live zenith_sync_verify passes 9 of 9.
      </SectionHead>
      <figure className="overflow-hidden rounded-xl border bg-white shadow-xs">
        <div className="hidden grid-cols-[176px_minmax(0,1fr)_64px_56px] gap-4 border-b border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-500 sm:grid">
          <span>Dataset</span>
          <span>Share of the full dataset returned</span>
          <span className="text-right">Records</span>
          <span className="text-right">Gain</span>
        </div>
        <ul className="divide-y divide-zinc-100">
          {COVERAGE.map((r) => {
            const legacyPct = (r.legacy / r.cloud) * 100;
            return (
              <li key={r.name}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <div tabIndex={0} className={cn(COV_ROW, "cursor-default outline-none hover:bg-zinc-50/70 focus-visible:bg-zinc-50/70")}>
                      <span className="flex min-w-0 items-center gap-2.5 text-[13.5px] font-medium text-zinc-950">
                        <BrandTile id={r.icon} size={22} />
                        <span className="truncate">{r.name}</span>
                      </span>
                      <svg width="100%" height="22" aria-hidden="true" className="col-span-2 overflow-visible sm:col-span-1 sm:col-start-2 sm:row-start-1">
                        <rect x="0" y="1" height="8" width="100%" rx="2" fill={INK} />
                        <rect x="0" y="13" height="8" width={`${legacyPct}%`} rx="2" fill={LEGACY} />
                      </svg>
                      <span className="hidden flex-col items-end font-mono text-[12px] leading-[11px] tabular-nums sm:flex">
                        <span className="text-zinc-950">{num.format(r.cloud)}</span>
                        <span className="mt-[3px] text-zinc-400">{num.format(r.legacy)}</span>
                      </span>
                      <span className="col-start-2 row-start-1 flex items-center justify-end gap-2 sm:col-start-4">
                        <span className="font-mono text-[12px] text-zinc-400 tabular-nums sm:hidden">
                          {num.format(r.legacy)} to {num.format(r.cloud)}
                        </span>
                        <Badge variant="outline" className="font-mono text-zinc-950 tabular-nums">
                          {r.multiplier}
                        </Badge>
                      </span>
                    </div>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    <span className="block font-medium">{r.name}</span>
                    <span className="block text-zinc-300">Old: {num.format(r.legacy)}, {r.legacyNote.toLowerCase()}</span>
                    <span className="block text-zinc-300">Cloud: {r.cloudNote}</span>
                  </TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>
        <SrTable
          caption="Records returned, legacy versus cloud"
          head={["Dataset", "Old local", "Cloud", "Gain"]}
          rows={COVERAGE.map((r) => [r.name, r.legacy, r.cloud, r.multiplier])}
        />
      </figure>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2">
        {QUALITY_NOTES.map((q) => (
          <li key={q.name} className="flex gap-3 rounded-xl border bg-white p-4 shadow-xs">
            <BrandTile id={q.icon} size={24} />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-[13.5px] leading-5 font-medium text-zinc-950">{q.name}</p>
              <p className="text-[13px] leading-5 text-zinc-950">{q.cloud}</p>
              <p className="text-[12.5px] leading-[18px] text-zinc-400">
                <span className="sr-only">Old local: </span>
                Was: {q.legacy}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Segmented<T extends number>({
  label,
  options,
  value,
  onChange,
  format,
}: {
  label: string;
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  format: (v: T) => string;
}) {
  const id = React.useId();
  const refs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = (options.indexOf(value) + step + options.length) % options.length;
    onChange(options[next]);
    refs.current[next]?.focus();
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span id={id} className="text-[13px] font-medium text-zinc-950">
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={id} onKeyDown={onKeyDown} className="flex h-9 w-full rounded-lg bg-zinc-100 p-[3px]">
        {options.map((o, i) => {
          const on = o === value;
          return (
            <button
              key={o}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(o)}
              className={cn(
                "flex-1 cursor-pointer rounded-md px-2 text-[13px] font-medium whitespace-nowrap text-zinc-600 tabular-nums transition-[color,box-shadow] outline-none hover:text-zinc-950 focus-visible:text-zinc-950 focus-visible:underline focus-visible:underline-offset-4",
                on && "bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(0,0,0,0.05),0_1px_2px_rgba(0,0,0,0.06)]",
              )}
            >
              {format(o)}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const TEAM_SIZES = [5, 10, 15, 25] as const;
const CATCH_UPS = [2, 4, 6] as const;
const TOKEN_PRICES = [1, 3, 15] as const;
const WORKDAYS_PER_WEEK = 5;
const WORKDAYS_PER_MONTH = 22;

function hours(h: number): string {
  if (h < 1) return `${Math.round(h * 60)} min`;
  const v = h >= 10 ? Math.round(h) : Math.round(h * 10) / 10;
  return `${v} hrs`;
}

function seconds(s: number): string {
  return s < 60 ? `${Math.round(s)} sec` : `${Math.round((s / 60) * 10) / 10} min`;
}

function tokens(n: number): string {
  if (n >= 1e6) return `${Math.round(n / 1e5) / 10}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}k`;
  return num.format(n);
}

function PairedBars({ legacy, cloud, legacyLabel, cloudLabel }: { legacy: number; cloud: number; legacyLabel: string; cloudLabel: string }) {
  const max = Math.max(legacy, cloud, 1);
  const rows = [
    { name: "Old local", v: legacy, label: legacyLabel, tone: "bg-zinc-300", text: "text-zinc-500" },
    { name: "Cloud", v: cloud, label: cloudLabel, tone: "bg-zinc-950", text: "text-zinc-950" },
  ];
  return (
    <div className="flex flex-col gap-2" aria-hidden="true">
      {rows.map((r) => (
        <div key={r.name} className="grid grid-cols-[64px_minmax(0,1fr)_auto] items-center gap-2.5">
          <span className="text-[12px] text-zinc-500">{r.name}</span>
          <span className="h-2 overflow-hidden rounded-full bg-zinc-100">
            <span className={cn("block h-full min-w-[3px] rounded-full transition-[width] duration-300 ease-out", r.tone)} style={{ width: `${(r.v / max) * 100}%` }} />
          </span>
          <span className={cn("font-mono text-[12px] tabular-nums", r.text)}>{r.label}</span>
        </div>
      ))}
    </div>
  );
}

function RoiPanel({ title, value, caption, children, srText }: { title: string; value: string; caption: string; children: React.ReactNode; srText: string }) {
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4 sm:p-5">
      <div className="flex flex-col gap-0.5">
        <p className="text-[13px] font-medium text-zinc-500">{title}</p>
        <p className="text-[28px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">{value}</p>
        <p className="text-[12.5px] leading-[18px] text-zinc-500">{caption}</p>
      </div>
      {children}
      <span className="sr-only">{srText}</span>
    </div>
  );
}

function RoiSection() {
  const [team, setTeam] = React.useState<(typeof TEAM_SIZES)[number]>(15);
  const [perDay, setPerDay] = React.useState<(typeof CATCH_UPS)[number]>(4);
  const [price, setPrice] = React.useState<(typeof TOKEN_PRICES)[number]>(3);

  const weekly = team * perDay * WORKDAYS_PER_WEEK;
  const legacyHrs = (weekly * LEGACY_BRIEF_MS) / 3_600_000;
  const cloudSec = (weekly * CLOUD_BRIEF_MS) / 1000;

  const monthly = team * perDay * WORKDAYS_PER_MONTH;
  const legacyTok = monthly * TOKENS.legacyPerCatchUp;
  const cloudTok = monthly * TOKENS.compactBrief;
  const savedTok = legacyTok - cloudTok;
  const savedUsd = (savedTok / 1e6) * price;

  const ramGb = (team * BURST.legacyRamMbPerLaptop) / 1000;

  return (
    <section id="roi" className="scroll-mt-20 pt-16">
      <SectionHead title="What it saves your team">
        Pick a team size and how often each person asks their AI to catch up. The math uses only the measured numbers on this page.
      </SectionHead>
      <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
        <div className="grid gap-4 border-b border-zinc-100 p-4 sm:grid-cols-3 sm:p-5">
          <Segmented label="Team size" options={TEAM_SIZES} value={team} onChange={setTeam} format={(v) => `${v}`} />
          <Segmented label="Catch-ups per person per day" options={CATCH_UPS} value={perDay} onChange={setPerDay} format={(v) => `${v}`} />
          <Segmented label="Input price per 1M tokens" options={TOKEN_PRICES} value={price} onChange={setPrice} format={(v) => `$${v}`} />
        </div>
        <div className="grid divide-y divide-zinc-100 md:grid-cols-3 md:divide-x md:divide-y-0" aria-live="polite">
          <RoiPanel
            title="Team time back per week"
            value={hours(legacyHrs - cloudSec / 3600)}
            caption={`${num.format(weekly)} catch-ups a week. Cloud answers all of them in ${seconds(cloudSec)} total.`}
            srText={`Old local: ${hours(legacyHrs)}. Cloud: ${seconds(cloudSec)}.`}
          >
            <PairedBars legacy={legacyHrs * 3600} cloud={cloudSec} legacyLabel={hours(legacyHrs)} cloudLabel={seconds(cloudSec)} />
          </RoiPanel>
          <RoiPanel
            title="AI tokens saved per month"
            value={tokens(savedTok)}
            caption={`About $${num.format(Math.round(savedUsd))} a month at $${price} per 1M input tokens.`}
            srText={`Old local: ${tokens(legacyTok)} tokens. Cloud: ${tokens(cloudTok)} tokens.`}
          >
            <PairedBars legacy={legacyTok} cloud={cloudTok} legacyLabel={tokens(legacyTok)} cloudLabel={tokens(cloudTok)} />
          </RoiPanel>
          <RoiPanel
            title="Laptop RAM freed"
            value={`${Math.round(ramGb * 10) / 10} GB`}
            caption={`${team} local headless Chrome profiles at about ${BURST.legacyRamMbPerLaptop} MB each. Cloud runs none.`}
            srText={`Old local: ${team} Chrome profiles. Cloud: zero.`}
          >
            <PairedBars legacy={ramGb} cloud={0} legacyLabel={`${Math.round(ramGb * 10) / 10} GB`} cloudLabel="0 GB" />
          </RoiPanel>
        </div>
        <p className="border-t border-zinc-100 px-4 py-3 text-[12.5px] leading-[18px] text-zinc-500 sm:px-5">
          Assumes 90 sec per local catch-up vs a {ms(CLOUD_BRIEF_MS)} cloud brief, {WORKDAYS_PER_WEEK} workdays a week and {WORKDAYS_PER_MONTH} a month,{" "}
          {num.format(TOKENS.legacyPerCatchUp)} tokens per legacy catch-up vs the {num.format(TOKENS.compactBrief)}-token compact brief ({num.format(TOKENS.fullBrief)} for the full one). Spend uses the input price you pick and leaves out output tokens.
        </p>
      </div>
    </section>
  );
}

const BURST_MAX = 800;
const burstX = (v: number) => `${(v / BURST_MAX) * 100}%`;

function BurstPanel() {
  return (
    <div className="flex min-w-0 flex-col gap-5 rounded-xl border bg-white p-4 shadow-xs sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-[13px] font-medium text-zinc-500">15 agents fire at once</p>
          <p className="text-[28px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">{ms(BURST.wallMs)}</p>
          <p className="text-[12.5px] text-zinc-500">Wall time for the whole morning standup burst</p>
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
          <LegendSwatch kind="legacy">Wall {ms(BURST.wallMs)}</LegendSwatch>
        </figcaption>
      </figure>
      <p className="border-t border-zinc-100 pt-4 text-[12.5px] leading-[18px] text-zinc-500">
        The old way: 15 laptops each spin up headless Chrome at about {BURST.legacyRamMbPerLaptop} MB, roughly 9 GB of team RAM, and wait 90+ sec each.
      </p>
    </div>
  );
}

function QuotaPanel() {
  return (
    <div className="flex min-w-0 flex-col gap-5 rounded-xl border bg-white p-4 shadow-xs sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <p className="text-[13px] font-medium text-zinc-500">Cloudflare Workers Paid headroom</p>
          <p className="text-[28px] leading-9 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">$0/mo extra</p>
          <p className="text-[12.5px] text-zinc-500">Monthly usage for a 15-person team on the $5 plan</p>
        </div>
        <Cpu className="mt-1 size-4 shrink-0 text-zinc-400" aria-hidden="true" />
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
      <p className="border-t border-zinc-100 pt-4 text-[12.5px] leading-[18px] text-zinc-500">
        Busiest meter is Browser Run at 19%. Background sync never calls an AI model, so it adds nothing to anyone's AI bill.
      </p>
    </div>
  );
}

function LoadSection() {
  return (
    <section id="load" className="scroll-mt-20 pt-16">
      <SectionHead title="Built for the 9 AM rush">
        The whole team asking for the brief at the same minute is the worst case. It finishes in under a second and barely moves the Cloudflare meters.
      </SectionHead>
      <div className="grid gap-3 md:grid-cols-2">
        <BurstPanel />
        <QuotaPanel />
      </div>
    </section>
  );
}

const STATUS_COPY: Record<LiveSourceView["status"], { tone: "success" | "warning" | "muted"; label: string }> = {
  complete: { tone: "success", label: "Complete" },
  partial: { tone: "warning", label: "Partial" },
  missing: { tone: "muted", label: "No data" },
};

function countLine(s: LiveSourceView): React.ReactNode {
  if (s.perTeammate)
    return (
      <span className="inline-flex items-center gap-1">
        <Lock className="size-3" aria-hidden="true" />
        Private per teammate
      </span>
    );
  if (s.fetched !== null && s.expected !== null) return `${num.format(s.fetched)} / ${num.format(s.expected)} records`;
  if (s.fetched !== null) return `${num.format(s.fetched)} records`;
  return "Shared workspace";
}

function LiveSection({ data }: { data: BenchmarksData }) {
  const complete = data.sources.filter((s) => s.status === "complete").length;
  return (
    <section id="live" className="scroll-mt-20 pt-16">
      <SectionHead
        title="Live sync health, right now"
        aside={
          <Badge variant={complete === data.sources.length ? "success" : "warning"} className="tabular-nums">
            {complete}/{data.sources.length} complete
          </Badge>
        }
      >
        Read from production D1 when this page loaded{data.renderedPh ? `, ${data.renderedPh}` : ""}. Sync runs on Cloudflare cron. {SYNC_CADENCE}.
      </SectionHead>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {data.sources.map((s) => {
          const st = STATUS_COPY[s.status];
          return (
            <li key={s.source} className="flex items-center gap-3 rounded-xl border bg-white px-3.5 py-3 shadow-xs">
              <BrandTile id={s.icon} size={28} />
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <p className="truncate text-[13.5px] leading-5 font-medium text-zinc-950">{s.name}</p>
                <p className="truncate text-[12px] leading-4 text-zinc-500 tabular-nums">{countLine(s)}</p>
              </div>
              <div className="flex shrink-0 flex-col items-end gap-0.5">
                <span className="inline-flex items-center gap-1.5 text-[12px] leading-4 text-zinc-700">
                  <StatusDot tone={st.tone} />
                  {st.label}
                </span>
                {s.lastSync ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span tabIndex={0} className="cursor-default text-[12px] leading-4 text-zinc-400 tabular-nums outline-none hover:text-zinc-700 focus-visible:text-zinc-700">
                        {s.lastSync.label}
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="top">Last sync {s.lastSync.ph}</TooltipContent>
                  </Tooltip>
                ) : (
                  <span className="text-[12px] leading-4 text-zinc-400">Not synced yet</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function CtaStrip({ data }: { data: BenchmarksData }) {
  return (
    <section className="pt-16">
      <div className="flex flex-col gap-5 rounded-xl border bg-white p-5 shadow-xs sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base leading-6 font-semibold tracking-[-0.011em] text-zinc-950">Switching takes about 2 minutes</h2>
          <p className="max-w-[48ch] text-sm leading-[22px] text-zinc-500">Shared company reads work the moment you connect. No repo clone, no Bitwarden, no owner permissions.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild size="lg">
            <a href="/setup#connect">
              Connect your AI in 2 minutes
              <ArrowRight />
            </a>
          </Button>
          <Button asChild size="lg" variant="outline">
            <a href={data.user ? "/connections" : "/login?next=/connections"}>Open connections</a>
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
      <main id="main" className="shell">
        <Hero />
        <LatencySection />
        <CoverageSection brand={data.brand} />
        <RoiSection />
        <LoadSection />
        <LiveSection data={data} />
        <CtaStrip data={data} />
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
