import * as React from "react";
import { ArrowRight, ChevronDown, Clock, Lock, MessageSquare, Terminal } from "lucide-react";

import { BENCH, type IconId, type SetupData } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { CopyField, CopyIcon, useCopy } from "@/components/CopyField";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const FIRST_PROMPT = "Give me today's Zenith brief in Philippine time.";

function agentPrompt(brand: string, mcpUrl: string, issuer: string): string {
  return [
    `Set up ${brand} Cloud MCP for me using ${mcpUrl} (Portal: ${issuer}).`,
    `Important: Do NOT assume I have Bitwarden, 1Password CLI, or owner permissions on Monday or Pumble. Never ask me to paste passwords in chat. Guide me step by step using the hosted buttons at ${issuer}/connections.`,
    `First, if you have local access, scan my AI configs (Codex, Claude Code, Claude Desktop, Cursor, Devin, OpenCode, T3 Code) to check if I have any old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) or if this is a fresh setup. Do not edit files yet.`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins.`,
    `3) Whether to remove my old legacy local MCP servers and clean up old local profile folders.`,
    `Then automate every local config edit for me (back up files first, never print my token), walk me step by step through only the hosted portal buttons I picked, and finish by running zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");
}

function installCommands(issuer: string) {
  return {
    detectBash: `curl -fsSL ${issuer}/install.mjs -o /tmp/zenith-install.mjs && node /tmp/zenith-install.mjs --detect-only`,
    installBash: `curl -fsSL ${issuer}/install.mjs -o /tmp/zenith-install.mjs && ZENITH_MCP_TOKEN=zmcp_YOUR_TOKEN node /tmp/zenith-install.mjs`,
    detectPwsh: `irm ${issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; node "$env:TEMP\\zenith-install.mjs" --detect-only`,
    installPwsh: `irm ${issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; $env:ZENITH_MCP_TOKEN="zmcp_YOUR_TOKEN"; node "$env:TEMP\\zenith-install.mjs"`,
  };
}

function SectionHead({ title, children, aside }: { title: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-end justify-between gap-4">
      <div className="flex max-w-[64ch] flex-col gap-1">
        <h2 className="text-base leading-6 font-semibold tracking-[-0.011em] text-zinc-950">{title}</h2>
        <p className="text-sm leading-[22px] text-zinc-500">{children}</p>
      </div>
      {aside}
    </div>
  );
}

const METRICS = [
  { value: BENCH.briefWarmMs, label: "Warm brief read" },
  { value: BENCH.tokensPerBrief, label: "Tokens per catch-up" },
  { value: "9", label: "Live sources" },
  { value: "0", label: "AI tokens spent on sync" },
];

function Hero({ data }: { data: SetupData }) {
  const { copied, copy } = useCopy(data.mcpUrl, "MCP URL");
  return (
    <section className="pt-12 sm:pt-[72px]">
      <h1 className="max-w-[15em] text-[32px] leading-[1.1] font-semibold tracking-[-0.035em] text-balance text-zinc-950 sm:text-[40px]">
        Your AI already knows what is happening in {data.brand}.
      </h1>
      <p className="mt-4 max-w-[37em] text-base leading-[26px] text-zinc-500">
        Pumble, Monday, Zenith CMS, WordPress, Checkout, Klaviyo, Amare Work, Gmail, and Drive stay synced in the background, ready for ChatGPT, Claude, or your coding agent.
      </p>
      <div className="mt-7 flex flex-wrap gap-2">
        <Button asChild size="lg">
          {data.user ? <a href="/connections">Open connections</a> : <a href="/login">Sign in to connect</a>}
        </Button>
        <Button type="button" size="lg" variant="outline" onClick={copy}>
          <CopyIcon copied={copied} />
          Copy MCP URL
        </Button>
      </div>
      <dl className="mt-12 grid grid-cols-2 border-y border-zinc-200 sm:grid-cols-4">
        {METRICS.map((m, i) => (
          <div
            key={m.label}
            className={cn(
              "flex flex-col-reverse py-4 pr-4",
              i % 2 === 1 && "border-l border-zinc-200 pl-5",
              i >= 2 && "border-t border-zinc-200 sm:border-t-0",
              i === 2 && "sm:border-l sm:pl-5",
            )}
          >
            <dt className="text-[13px] leading-5 text-zinc-500">{m.label}</dt>
            <dd className="text-xl leading-7 font-semibold tracking-[-0.02em] text-zinc-950 tabular-nums">{m.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function ChatPane({ data }: { data: SetupData }) {
  const prompt = useCopy(FIRST_PROMPT, "Prompt");
  const steps = [
    { t: "Open connector settings", d: <>In Claude or ChatGPT, go to <span className="text-zinc-900">Settings › Connectors › Add custom connector</span>.</> },
    { t: "Paste the URL", d: <>Paste the URL above and save. It uses standard OAuth 2.1.</> },
    { t: "Sign in and approve", d: <>Use your @amaregroup.ph account, then click Approve.</> },
  ];
  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
          <label htmlFor="mcpUrlInput" className="text-[13px] font-medium text-zinc-950">
            MCP server URL
          </label>
          <span className="inline-flex items-center gap-2 text-[12.5px] text-zinc-500">
            <span className="inline-flex">
              <BrandTile id="chatgpt" size={18} />
              <BrandTile id="claude" size={18} className="-ml-1 shadow-[0_0_0_2px_#fff]" />
            </span>
            ChatGPT, Claude web, Claude Desktop
          </span>
        </div>
        <CopyField id="mcpUrlInput" value={data.mcpUrl} label="Copy URL" what="MCP URL" ariaLabel="Zenith Cloud MCP URL" primary />
      </div>
      <ol className="grid gap-5 sm:grid-cols-3 sm:gap-6">
        {steps.map((s, i) => (
          <li key={s.t} className="flex flex-col gap-1">
            <span className="font-mono text-xs text-zinc-400 tabular-nums">{String(i + 1).padStart(2, "0")}</span>
            <p className="text-sm font-medium text-zinc-950">{s.t}</p>
            <p className="text-[13px] leading-5 text-zinc-500">{s.d}</p>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 pt-5">
        <span className="text-[13px] text-zinc-500">Then try asking</span>
        <button
          type="button"
          onClick={prompt.copy}
          title="Copy prompt"
          className="group inline-flex min-h-8 cursor-pointer items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-left text-[13px] text-zinc-900 shadow-xs transition-colors outline-none hover:border-zinc-300 hover:bg-zinc-50 focus-visible:ring-[3px] focus-visible:ring-ring/35"
        >
          <MessageSquare className="size-3.5 shrink-0 text-zinc-400" />
          <span>{FIRST_PROMPT}</span>
          <CopyIcon copied={prompt.copied} className="size-3.5 shrink-0 text-zinc-400 group-hover:text-zinc-700" />
        </button>
      </div>
    </div>
  );
}

function CommandRow({ label, id, value, ariaLabel }: { label: string; id: string; value: string; ariaLabel: string }) {
  return (
    <div className="flex items-center gap-2 pl-3 [&+&]:border-t [&+&]:border-zinc-100">
      <span className="w-12 shrink-0 text-[12.5px] text-zinc-500">{label}</span>
      <CopyField id={id} value={value} what="Command" ariaLabel={ariaLabel} bare className="h-11 flex-1 rounded-r-lg" />
    </div>
  );
}

function CodePane({ data }: { data: SetupData }) {
  const promptText = React.useMemo(() => agentPrompt(data.brand, data.mcpUrl, data.issuer), [data.brand, data.mcpUrl, data.issuer]);
  const cmds = React.useMemo(() => installCommands(data.issuer), [data.issuer]);
  const prompt = useCopy(promptText, "Setup prompt");
  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <p className="max-w-[64ch] text-sm leading-[22px] text-zinc-500">
        Paste this prompt into your agent. It checks for old local MCPs, configures each installed client, and verifies the connection live.
      </p>
      <div className="overflow-hidden rounded-lg border bg-zinc-50">
        <div className="flex h-10 items-center gap-1 border-b border-zinc-100 bg-white pr-1.5 pl-3">
          <span className="mr-auto inline-flex items-center gap-2 text-[12.5px] font-medium text-zinc-600">
            <Terminal className="size-3.5 text-zinc-400" />
            Setup prompt
          </span>
          <Button asChild size="xs" variant="ghost" className="hidden sm:inline-flex">
            <a href="/connections">Mint personal token</a>
          </Button>
          <Button type="button" size="xs" variant="outline" onClick={prompt.copy}>
            <CopyIcon copied={prompt.copied} />
            {prompt.copied ? "Copied" : "Copy prompt"}
          </Button>
        </div>
        <textarea
          id="agentPromptBox"
          readOnly
          rows={6}
          spellCheck={false}
          aria-label="Agent setup prompt"
          value={promptText}
          className="block min-h-[132px] w-full resize-y bg-zinc-50 px-3.5 py-3 font-mono text-[12.5px] leading-5 text-zinc-700 outline-none focus-visible:shadow-[inset_0_0_0_1px_var(--ring)]"
        />
      </div>
      <Tabs defaultValue="bash" className="gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium text-zinc-950">Or run the installer</p>
          <TabsList className="h-8">
            <TabsTrigger value="bash" title="macOS, Linux, Git Bash" className="px-2.5 text-[12.5px]">
              macOS / Linux (bash)
            </TabsTrigger>
            <TabsTrigger value="pwsh" title="Windows PowerShell" className="px-2.5 text-[12.5px]">
              Windows (PowerShell)
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="bash">
          <div className="rounded-lg border bg-white shadow-xs">
            <CommandRow label="Scan" id="cmdDetect" value={cmds.detectBash} ariaLabel="Read-only scan command" />
            <CommandRow label="Install" id="cmdInstallBash" value={cmds.installBash} ariaLabel="Install and verify command" />
          </div>
        </TabsContent>
        <TabsContent value="pwsh">
          <div className="rounded-lg border bg-white shadow-xs">
            <CommandRow label="Scan" id="cmdDetectPwsh" value={cmds.detectPwsh} ariaLabel="Read-only scan command" />
            <CommandRow label="Install" id="cmdInstallPwsh" value={cmds.installPwsh} ariaLabel="Install and verify command" />
          </div>
        </TabsContent>
        <p className="text-[13px] text-zinc-500">Scan is read only. Install needs a personal token from Connections.</p>
      </Tabs>
    </div>
  );
}

function ConnectSection({ data }: { data: SetupData }) {
  return (
    <section id="connect" className="scroll-mt-20 pt-16">
      <SectionHead title="Connect your AI">
        Shared company reads work the moment you connect. No repo clone, no Bitwarden, no owner permissions on Monday or Pumble.
      </SectionHead>
      <Tabs defaultValue="chat" className="gap-0 overflow-hidden rounded-xl border bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 py-2.5 pr-4 pl-2.5">
          <TabsList>
            <TabsTrigger value="chat">ChatGPT &amp; Claude</TabsTrigger>
            <TabsTrigger value="code">
              Coding agents
              <span className="hidden font-normal text-zinc-400 md:inline">Codex, Claude Code, Cursor, T3 Code</span>
            </TabsTrigger>
          </TabsList>
          <span className="hidden items-center gap-1.5 text-[13px] text-zinc-500 sm:inline-flex">
            <Clock className="size-3.5" />
            About 2 minutes
          </span>
        </div>
        <TabsContent value="chat">
          <ChatPane data={data} />
        </TabsContent>
        <TabsContent value="code">
          <CodePane data={data} />
        </TabsContent>
      </Tabs>
    </section>
  );
}

interface SystemRow {
  icon: IconId;
  name: string;
  shared: string;
  personal: string;
  privateShared?: boolean;
}

function SystemsSection({ data }: { data: SetupData }) {
  const rows: SystemRow[] = [
    { icon: "zenith_cms", name: "Zenith CMS", shared: `All ${BENCH.cmsPages} pages and ${BENCH.cmsActive} live campaigns`, personal: "1-click Zenith Studio OAuth sign-in" },
    { icon: "monday", name: "Monday.com", shared: `All ${BENCH.mondayItems} items on public team boards`, personal: "Hosted browser sign-in or 1-click bookmark sync" },
    { icon: "pumble", name: "Pumble", shared: "Team channels (never personal 1:1 DMs)", personal: "1-click browser bookmark sync (no owner permissions)" },
    { icon: "wordpress", name: "WordPress", shared: `All ${BENCH.wpPages} published landing pages`, personal: "30-second WordPress Application Password" },
    { icon: "checkout", name: "Amare Checkout", shared: `All ${BENCH.checkoutPages} pages, ${BENCH.checkoutOffers} offers, ${BENCH.checkoutSplitTests} split tests`, personal: "Checkout Admin email and password" },
    { icon: "klaviyo_amare", name: "Klaviyo", shared: `All ${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments`, personal: "Private Klaviyo API key for writes" },
    { icon: "amare_work_web", name: "Amare Work", shared: "Private per teammate", personal: "Hosted SMS sign-in with automatic 30-day OAuth renewal", privateShared: true },
    {
      icon: "google_workspace",
      name: "Gmail & Google Drive",
      shared: "Private per teammate",
      personal: data.googleOAuthReady ? "1-click Sign in with Google" : "Direct Google OAuth (ready once an admin adds the Client ID)",
      privateShared: true,
    },
  ];
  return (
    <section className="pt-16">
      <SectionHead
        title="What works on day one"
        aside={
          <Button asChild size="sm" variant="outline">
            <a href="/connections">
              Open connections
              <ArrowRight />
            </a>
          </Button>
        }
      >
        Every teammate reads shared company systems automatically. Connect a personal login only for private DMs, inbox, or edits under your own name.
      </SectionHead>
      <div className="overflow-hidden rounded-xl border bg-white shadow-xs">
        <div className="hidden grid-cols-[200px_minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b border-zinc-200 px-4 py-2 text-xs font-medium text-zinc-500 sm:grid">
          <span>System</span>
          <span>Shared reads</span>
          <span>Personal login (optional)</span>
        </div>
        <ul className="divide-y divide-zinc-100">
          {rows.map((r) => (
            <li key={r.name} className="grid gap-x-4 gap-y-1.5 px-4 py-3 sm:grid-cols-[200px_minmax(0,1fr)_minmax(0,1fr)] sm:items-center">
              <span className="flex items-center gap-2.5 text-[13.5px] font-medium whitespace-nowrap text-zinc-950">
                <BrandTile id={r.icon} size={22} />
                {r.name}
              </span>
              <span className="flex items-start gap-2 text-[13.5px] leading-5 sm:items-center">
                {r.privateShared ? (
                  <>
                    <Lock className="mt-0.5 size-3.5 shrink-0 text-zinc-400 sm:mt-0" />
                    <span className="text-zinc-500">{r.shared}</span>
                  </>
                ) : (
                  <>
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 rounded-full bg-gold sm:mt-0" />
                    <span className="text-zinc-900">{r.shared}</span>
                  </>
                )}
              </span>
              <span className="pl-[22px] text-[13.5px] leading-5 text-zinc-500 sm:pl-0">
                <span className="sr-only">Personal login: </span>
                {r.personal}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

interface BenchRow {
  title: string;
  hint: string;
  old: string;
  oldPct: number;
  cloud: string;
  cloudPct: number;
  gain: string;
}

const BENCH_ROWS: BenchRow[] = [
  { title: "Agent catch-up", hint: "Lower is faster", old: BENCH.legacySeconds, oldPct: 100, cloud: `${BENCH.briefWarmMs} warm`, cloudPct: 2, gain: "700x+ faster" },
  { title: "AI tokens per catch-up", hint: "Lower is cheaper", old: BENCH.legacyTokens, oldPct: 100, cloud: BENCH.tokensPerBrief, cloudPct: 6, gain: "18x fewer" },
  { title: "Checkout pages synced", hint: "Higher is complete", old: "20", oldPct: 7.1, cloud: `${BENCH.checkoutPages} / ${BENCH.checkoutPages}`, cloudPct: 100, gain: "100% coverage" },
  { title: "CMS landing pages synced", hint: "Higher is complete", old: "30 stale", oldPct: 31.2, cloud: `${BENCH.cmsPages} / ${BENCH.cmsPages}`, cloudPct: 100, gain: "100% coverage" },
];

const FULL_COMPARISON: Array<[string, string, string, string]> = [
  ["Sync cadence (Manila work hours)", "Manual only", "Chat every 5m, CMS/Monday/WP/Klaviyo/Google every 30m, Checkout every 4h", "0 AI tokens"],
  ["Cross-source search (FTS5 v2)", "None", `${BENCH.searchWarmMs} warm across all 9 systems`, "All-in-one"],
  ["Klaviyo coverage", "100 campaigns, 10 lists, 10 segments", `${BENCH.klaviyoCampaigns} campaigns, ${BENCH.klaviyoFlows} flows, ${BENCH.klaviyoLists} lists, ${BENCH.klaviyoSegments} segments`, "2.3x to 4.5x"],
  ["Monday.com coverage", "Missing columns, corrupted updates", `${BENCH.mondayItems} items, all columns, 0 corrupted updates`, "100% clean"],
  ["WordPress coverage", "Local timestamps, no delete tracking", `${BENCH.wpPages} pages, UTC normalized, PHT display`, "Exact"],
  ["Hosting cost (15-person team)", "Local Chrome RAM per laptop", "$5/mo Cloudflare Workers Paid ($0 extra on Amare CF)", "Shared once"],
];

function Bar({ pct, tone }: { pct: number; tone: "old" | "new" }) {
  return (
    <div className="h-1.5 overflow-hidden rounded-full bg-zinc-100">
      <span className={cn("block h-full min-w-[3px] rounded-full", tone === "old" ? "bg-zinc-300" : "bg-zinc-950")} style={{ width: `${pct}%` }} />
    </div>
  );
}

function BenchmarksSection({ brand }: { brand: string }) {
  const [open, setOpen] = React.useState(false);
  return (
    <section id="benchmarks" className="scroll-mt-20 pt-16">
      <SectionHead
        title="Benchmarks"
        aside={
          <div className="flex flex-wrap items-center gap-4 text-[12.5px] text-zinc-500">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-[2px] bg-zinc-950" />
              {brand} Cloud MCP
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-[2px] bg-zinc-300" />
              Old local MCPs
            </span>
          </div>
        }
      >
        Production timings on Cloudflare Workers against the old local browser MCP scripts. Background sync runs on Cloudflare cron at zero AI token cost.
      </SectionHead>
      <div className="relative overflow-x-auto rounded-xl border bg-white shadow-xs">
        <table className="w-full border-collapse text-[13.5px]">
          <thead>
            <tr className="border-b border-zinc-200 text-left text-xs font-medium text-zinc-500">
              <th className="px-4 py-2 font-medium">Metric</th>
              <th className="hidden px-4 py-2 text-right font-medium sm:table-cell">Old local</th>
              <th className="px-4 py-2 text-right font-medium">{brand} Cloud</th>
              <th className="hidden w-[172px] px-4 py-2 sm:table-cell">
                <span className="sr-only">Comparison</span>
              </th>
              <th className="px-4 py-2 text-right font-medium">Change</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {BENCH_ROWS.map((r) => (
              <tr key={r.title}>
                <td className="px-3 py-3 sm:px-4">
                  <p className="leading-5 font-medium text-zinc-950">{r.title}</p>
                  <p className="text-[12.5px] leading-[18px] text-zinc-400">{r.hint}</p>
                </td>
                <td className="hidden px-4 py-3 text-right font-mono text-[12.5px] whitespace-nowrap text-zinc-400 tabular-nums sm:table-cell">{r.old}</td>
                <td className="px-3 py-3 text-right font-mono text-[12.5px] whitespace-nowrap text-zinc-950 tabular-nums sm:px-4">
                  {r.cloud}
                  <span className="block text-[11.5px] text-zinc-400 sm:hidden">was {r.old}</span>
                </td>
                <td className="hidden px-4 py-3 sm:table-cell" aria-hidden="true">
                  <div className="flex w-[140px] flex-col gap-1">
                    <Bar pct={r.oldPct} tone="old" />
                    <Bar pct={r.cloudPct} tone="new" />
                  </div>
                </td>
                <td className="px-3 py-3 text-right font-medium text-zinc-950 sm:px-4 sm:whitespace-nowrap">{r.gain}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Collapsible open={open} onOpenChange={setOpen} className="mt-4">
        <CollapsibleTrigger className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md py-1 text-[13px] font-medium text-zinc-500 outline-none hover:text-zinc-950 focus-visible:ring-[3px] focus-visible:ring-ring/35">
          Full 9-source comparison
          <ChevronDown className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")} />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="relative mt-3 overflow-x-auto rounded-xl border bg-white shadow-xs">
            <table className="w-full min-w-[640px] border-collapse text-[13.5px]">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                  <th className="px-4 py-2 font-medium">Area</th>
                  <th className="px-4 py-2 font-medium">Old local MCP setup</th>
                  <th className="px-4 py-2 font-medium">{brand} Cloud MCP</th>
                  <th className="px-4 py-2 text-right font-medium">Gain</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {FULL_COMPARISON.map(([area, old, cloud, gain]) => (
                  <tr key={area} className="align-top">
                    <td className="px-4 py-3 leading-5 font-medium text-zinc-950">{area}</td>
                    <td className="px-4 py-3 leading-5 text-zinc-400">{old}</td>
                    <td className="px-4 py-3 leading-5 text-zinc-700">{cloud}</td>
                    <td className="px-4 py-3 text-right leading-5 font-medium whitespace-nowrap text-zinc-950">{gain}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

export function SetupPage({ data }: { data: SetupData }) {
  return (
    <>
      <AppHeader brand={data.brand} active="setup" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell">
        <Hero data={data} />
        <ConnectSection data={data} />
        <SystemsSection data={data} />
        <BenchmarksSection brand={data.brand} />
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
