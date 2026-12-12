import * as React from "react";
import { Activity, ArrowRight, CalendarDays, Check, Info, Lock, MessageSquare, PenLine, ShieldCheck, Terminal, X } from "lucide-react";

import type { IconId, SetupData } from "../../../src/auth/portalData";
import { AppHeader, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { CopyField, CopyIcon, useCopy } from "@/components/CopyField";
import { SectionHead } from "@/components/SectionHead";
import { StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

const FOCUS = "focus-visible:ring-[3px] focus-visible:ring-zinc-400/40";
const CARD = "rounded-xl border bg-white shadow-xs";
const FIRST_PROMPT = "Give me today's Zenith brief in Philippine time.";
const num = new Intl.NumberFormat("en-US");

function countLabel(count: number | null, label: string) {
  return count === null ? label : `${num.format(count)} ${label}`;
}

function agentPrompt(brand: string, mcpUrl: string, issuer: string): string {
  return [
    `Set up ${brand} Cloud MCP for me using ${mcpUrl} (Portal: ${issuer}).`,
    `Important: Do NOT assume I have Bitwarden, 1Password CLI, or owner permissions on Monday or Pumble. Never ask me to paste passwords in chat. Guide me step by step using the hosted buttons at ${issuer}/connections.`,
    `First, if you have local access, scan my AI configs (Codex, Claude Code, Claude Desktop, Cursor, Devin, OpenCode, T3 Code) to check if I have any old legacy local MCP servers (pumble, monday, checkout, wordpress, amare-work) or if this is a fresh setup. Do not edit files yet.`,
    `Before changing any files, ask me in ONE short interactive batch of multiple-choice questions:`,
    `1) Which AI tools I use (Claude Desktop/web, ChatGPT web, Codex, Claude Code, Cursor, Devin, OpenCode, T3 Code).`,
    `2) Whether I only need shared Zenith reads (already active) or also want to connect my personal logins.`,
    `3) Whether to remove my old legacy local MCP servers and clean up old local profile folders.`,
    `Then configure the apps I picked. Use --clients for a subset and --keep-legacy unless I requested removal. Back up files first. Keep my token private. Walk me through the portal buttons I picked. Finish with zenith_onboarding_guide and zenith_latest_brief in Philippine time (Asia/Manila, GMT+8).`,
  ].join("\n");
}

function installCommands(issuer: string) {
  return {
    detectBash: `curl -fsSL ${issuer}/install.mjs -o /tmp/zenith-install.mjs && node /tmp/zenith-install.mjs --detect-only`,
    installBash: `curl -fsSL ${issuer}/install.mjs -o /tmp/zenith-install.mjs && node /tmp/zenith-install.mjs --keep-legacy`,
    detectPwsh: `irm ${issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; node "$env:TEMP\\zenith-install.mjs" --detect-only`,
    installPwsh: `irm ${issuer}/install.mjs -OutFile "$env:TEMP\\zenith-install.mjs"; node "$env:TEMP\\zenith-install.mjs" --keep-legacy`,
  };
}

function Hero({ data }: { data: SetupData }) {
  const lc = data.liveCounts;
  const stats = [
    { value: "Seconds, not 90 sec", note: "Cloud prepares the data ahead of time" },
    { value: lc.checkoutPages === null ? "Checkout count unavailable" : countLabel(lc.checkoutPages, "checkout pages"), note: "Every page, every offer, every split test" },
    { value: "18x lighter on your chat", note: "More questions before a chat gets slow" },
    { value: "Nothing to install", note: "Paste one link and sign in" },
  ];
  return (
    <section className="pt-12 sm:pt-[72px]">
      <span className="inline-flex max-w-full items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-[12.5px] leading-5 text-zinc-600 shadow-xs">
        <StatusDot tone={lc.healthySources === lc.totalSources ? "success" : "muted"} />
        <span className="min-w-0 tabular-nums">
          {lc.healthySources} of {lc.totalSources} sources up to date
        </span>
      </span>
      <h1 className="mt-5 max-w-[17em] text-[32px] leading-[1.1] font-semibold tracking-[-0.035em] text-balance text-zinc-950 sm:text-[44px] sm:leading-[1.05]">
        Ask your AI anything about {data.brand}. Get the whole answer in seconds.
      </h1>
      <p className="mt-5 max-w-[40em] text-base leading-[26px] text-pretty text-zinc-500">
        {data.brand} Cloud connects ChatGPT and Claude to Pumble, Monday, Zenith CMS, WordPress, Checkout, and Klaviyo. Nothing to install. Sign in once and your AI sees what the team
        sees, always up to date.
      </p>
      <div className="mt-7 flex flex-wrap gap-2">
        <Button asChild size="lg" className={FOCUS}>
          <a href="#connect">
            Connect ChatGPT or Claude
            <ArrowRight />
          </a>
        </Button>
        <Button asChild size="lg" variant="outline" className={FOCUS}>
          <a href="/monitor">
            <Activity />
            Open Live Monitor
          </a>
        </Button>
      </div>
      <p className="mt-4 flex items-start gap-2 text-[13px] leading-5 text-zinc-500">
        <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
        Works in ChatGPT, Claude, and coding agents. Your Gmail and DMs stay private.
      </p>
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
            <dd className="order-1 text-[15px] leading-[22px] font-semibold tracking-[-0.015em] text-balance text-zinc-950 tabular-nums">{s.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface RolePrompt {
  role: string;
  prompt: string;
  back: string;
}

function rolePrompts(data: SetupData): RolePrompt[] {
  const lc = data.liveCounts;
  return [
    {
      role: "Campaign",
      prompt: "What sales are live on our Zenith pages right now, and which one ends next?",
      back: `See ${countLabel(lc.cmsActive, "live campaigns")} with end dates in PHT.`,
    },
    {
      role: "Copy",
      prompt: "Pull the hero headline and main offer from every live Zenith landing page so I can compare them.",
      back: `Headline, offer, and button text across ${countLabel(lc.cmsPages, "CMS pages")}.`,
    },
    {
      role: "Media",
      prompt: "Are the checkout links in my ads still live, and what offer and price is each one showing?",
      back: "Status, offer, and price for each checkout link.",
    },
    {
      role: "Ops",
      prompt: "What did people ask for in Pumble today that nobody has answered yet?",
      back: "Open asks by channel, who asked, and how long ago.",
    },
    {
      role: "Checkout",
      prompt: "Which checkout pages have a split test running, and what does each version charge?",
      back: `Running tests across ${countLabel(lc.checkoutPages, "checkout pages")}.`,
    },
    {
      role: "Lead",
      prompt: "Give me today's Zenith brief in Philippine time: what shipped, what's stuck, and what's due on Monday.",
      back: `A team summary covering ${countLabel(lc.mondayItems, "Monday tasks")}.`,
    },
  ];
}

function PromptCard({ p }: { p: RolePrompt }) {
  const { copied, copy } = useCopy(p.prompt, "Prompt");
  return (
    <li className={cn(CARD, "flex min-w-0 flex-col gap-3 p-4")}>
      <div className="flex items-center justify-between gap-3">
        <span className="inline-flex h-6 items-center rounded-md border border-zinc-200 bg-zinc-50 px-2 text-[12px] font-medium text-zinc-700">{p.role}</span>
        <Button type="button" size="xs" variant="ghost" onClick={copy} aria-label={`Copy ${p.role} prompt`} className={cn("-mr-1.5", FOCUS)}>
          <CopyIcon copied={copied} />
          {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="text-[14px] leading-[21px] font-medium text-pretty text-zinc-950">{p.prompt}</p>
      <p className="mt-auto flex items-start gap-1.5 border-t border-zinc-100 pt-3 text-[12.5px] leading-[18px] text-zinc-500">
        <ArrowRight className="mt-[3px] size-3 shrink-0 text-zinc-400" aria-hidden="true" />
        <span>
          <span className="sr-only">What comes back: </span>
          {p.back}
        </span>
      </p>
    </li>
  );
}

function PromptsSection({ data }: { data: SetupData }) {
  return (
    <section id="prompts" className="scroll-mt-20 pt-16">
      <SectionHead title="Try asking your AI">Real questions from the team. Copy one, paste it in your chat, and get the answer from live data.</SectionHead>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {rolePrompts(data).map((p) => (
          <PromptCard key={p.role} p={p} />
        ))}
      </ul>
    </section>
  );
}

function compareRows(data: SetupData) {
  const lc = data.liveCounts;
  return [
    { topic: "Setup", old: "Clone a repo, install Node, and set up each tool on your laptop", cloud: "Paste one link and sign in once" },
    { topic: "Where it works", old: "Only coding agents on your own laptop", cloud: "ChatGPT, Claude, and coding agents, on any device" },
    { topic: "Wait time", old: "About 90 sec while hidden browsers load", cloud: "Seconds. The data is ready before you ask" },
    {
      topic: "What it sees",
      old: "First page only: 20 checkout pages, 30 CMS pages",
      cloud: `Search ${countLabel(lc.checkoutPages, "checkout pages")} and ${countLabel(lc.cmsPages, "CMS pages")}`,
    },
    { topic: "Freshness", old: "Only as fresh as your last run", cloud: "Chat every 5 min, boards and pages every 30 min, Checkout every 4 hr, 9 AM to 2 AM PHT" },
    { topic: "Chat space", old: "A chat gets slow after about 5 catch-ups", cloud: "About 90 catch-ups before a chat gets slow, 18x lighter" },
    { topic: "When a site changes", old: "Breaks on every laptop until each one is fixed", cloud: "Fixed once in the cloud, working for everyone" },
    { topic: "Privacy", old: "Logins saved in files on your laptop", cloud: "Your Gmail and DMs stay private to you" },
    { topic: "Maintenance", old: "Every laptop breaks and has to be updated manually", cloud: "Maintained once in Amare's cloud" },
  ];
}

function CompareSection({ data }: { data: SetupData }) {
  const rows = compareRows(data);
  return (
    <section id="compare" className="scroll-mt-20 pt-16">
      <SectionHead
        title="Before and after"
        aside={
          <Button asChild size="sm" variant="outline" className={FOCUS}>
            <a href="/benchmarks">
              See the proof
              <ArrowRight />
            </a>
          </Button>
        }
      >
        What changes when the team moves from the old local tools to {data.brand} Cloud.
      </SectionHead>
      <div className={cn(CARD, "overflow-hidden")}>
        <div className="hidden grid-cols-[160px_minmax(0,1fr)_minmax(0,1fr)] gap-6 border-b border-zinc-200 px-5 py-2.5 text-xs font-medium text-zinc-500 sm:grid">
          <span />
          <span>Old local MCP tools</span>
          <span className="text-zinc-950">{data.brand} Cloud MCP</span>
        </div>
        <ul className="divide-y divide-zinc-100">
          {rows.map((r) => (
            <li key={r.topic} className="grid gap-x-6 gap-y-1.5 px-4 py-3.5 sm:grid-cols-[160px_minmax(0,1fr)_minmax(0,1fr)] sm:px-5">
              <span className="text-[13px] leading-5 font-medium text-zinc-950">{r.topic}</span>
              <span className="flex items-start gap-2 text-[13px] leading-5 text-zinc-500">
                <X className="mt-[3px] size-3.5 shrink-0 text-zinc-300" aria-hidden="true" />
                <span>
                  <span className="sr-only">Old local tools: </span>
                  {r.old}
                </span>
              </span>
              <span className="flex items-start gap-2 text-[13px] leading-5 text-zinc-950">
                <Check className="mt-[3px] size-3.5 shrink-0 text-emerald-600" aria-hidden="true" />
                <span>
                  <span className="sr-only">{data.brand} Cloud: </span>
                  {r.cloud}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Steps({ app, items }: { app: string; items: Array<{ t: string; d: React.ReactNode }> }) {
  return (
    <ol className="grid gap-4 sm:grid-cols-2 sm:gap-6" aria-label={`${app} steps`}>
      {items.map((s, i) => (
        <li key={s.t} className="flex gap-3">
          <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-white font-mono text-[12px] text-zinc-600 tabular-nums">{i + 1}</span>
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-sm leading-6 font-medium text-zinc-950">{s.t}</p>
            <p className="text-[13px] leading-5 text-zinc-500">{s.d}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

function Callout({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2.5 rounded-lg border border-zinc-200 bg-zinc-50 px-3.5 py-2.5 text-[13px] leading-5 text-zinc-600">
      <Info className="mt-0.5 size-3.5 shrink-0 text-zinc-400" aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

const PATH = "text-zinc-900";

function ChatPane({ app }: { app: "ChatGPT" | "Claude" }) {
  const prompt = useCopy(FIRST_PROMPT, "Prompt");
  const where =
    app === "ChatGPT" ? (
      <>
        In ChatGPT, open <span className={PATH}>Settings › Connectors › Add custom connector</span>, then paste your link.
      </>
    ) : (
      <>
        In Claude, open <span className={PATH}>Settings › Connectors › Add custom connector</span>, then paste your link.
      </>
    );
  return (
    <div className="flex flex-col gap-5 p-4 sm:p-6">
      <Steps
        app={app}
        items={[
          { t: "Paste your link", d: where },
          { t: "Sign in and click Allow", d: <>A {app === "ChatGPT" ? "window" : "tab"} opens. Sign in with your work email and click Allow. That's it.</> },
        ]}
      />
      <Callout>Don't see Add custom connector? Your plan may need Pro/Plus or workspace admin approval. Ask Neil.</Callout>
      <div className="flex flex-wrap items-center gap-3 border-t border-zinc-100 pt-5">
        <span className="text-[13px] text-zinc-500">Then try asking</span>
        <button
          type="button"
          onClick={prompt.copy}
          title="Copy prompt"
          className={cn(
            "group inline-flex min-h-8 max-w-full cursor-pointer items-center gap-2 rounded-full border border-zinc-200 bg-white px-3 py-1 text-left text-[13px] text-zinc-900 shadow-xs transition-colors outline-none hover:border-zinc-300 hover:bg-zinc-50",
            FOCUS,
          )}
        >
          <MessageSquare className="size-3.5 shrink-0 text-zinc-400" />
          <span className="min-w-0">{FIRST_PROMPT}</span>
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
        For Codex, Claude Code, Cursor, and T3 Code. Paste this prompt into your agent. It checks for the old local tools, sets up each app you use, and tests the connection.
      </p>
      <div className="overflow-hidden rounded-lg border bg-zinc-50">
        <div className="flex h-10 items-center gap-1 border-b border-zinc-100 bg-white pr-1.5 pl-3">
          <span className="mr-auto inline-flex items-center gap-2 text-[12.5px] font-medium text-zinc-600">
            <Terminal className="size-3.5 text-zinc-400" />
            Setup prompt
          </span>
          <Button asChild size="xs" variant="ghost" className={cn("hidden sm:inline-flex", FOCUS)}>
            <a href="/connections">Get a personal token</a>
          </Button>
          <Button type="button" size="xs" variant="outline" onClick={prompt.copy} className={FOCUS}>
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
          className="block min-h-[132px] w-full resize-y bg-zinc-50 px-3.5 py-3 font-mono text-[12.5px] leading-5 text-zinc-700 outline-none focus-visible:bg-white"
        />
      </div>
      <Tabs defaultValue="bash" className="gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium text-zinc-950">Or run the installer</p>
          <TabsList className="h-8 max-w-full">
            <TabsTrigger value="bash" title="macOS, Linux, Git Bash" className={cn("px-2.5 text-[12.5px]", FOCUS)}>
              Mac or Linux
            </TabsTrigger>
            <TabsTrigger value="pwsh" title="Windows PowerShell" className={cn("px-2.5 text-[12.5px]", FOCUS)}>
              Windows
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
        <p className="text-[13px] text-zinc-500">Scan lists the apps it finds. Set ZENITH_MCP_TOKEN using your personal token from Connections. Install keeps old entries. Add --clients=codex,cursor to choose specific apps.</p>
      </Tabs>
    </div>
  );
}

function ConnectSection({ data }: { data: SetupData }) {
  return (
    <section id="connect" className="scroll-mt-20 pt-16">
      <SectionHead title="Set up in 60 seconds">Team data works the moment you sign in. No repo, no password manager, no owner access on Monday or Pumble.</SectionHead>
      <div className={cn(CARD, "overflow-hidden")}>
        <div className="flex flex-col gap-3 border-b border-zinc-100 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label htmlFor="mcpUrlInput" className="text-[13px] font-medium text-zinc-950">
              Your {data.brand} link
            </label>
            {!data.user && (
              <span className="text-[12.5px] text-zinc-500">
                Need an account? Ask Neil for an invite link.
              </span>
            )}
          </div>
          <CopyField id="mcpUrlInput" value={data.mcpUrl} label="Copy link" what="Zenith link" ariaLabel={`${data.brand} Cloud MCP link`} primary />
        </div>
        <Tabs defaultValue="chatgpt" className="gap-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-100 py-2.5 pr-4 pl-2.5">
            <TabsList className="max-w-full">
              <TabsTrigger value="chatgpt" className={FOCUS}>
                <BrandTile id="chatgpt" size={16} />
                ChatGPT
              </TabsTrigger>
              <TabsTrigger value="claude" className={FOCUS}>
                <BrandTile id="claude" size={16} />
                Claude
              </TabsTrigger>
              <TabsTrigger value="code" className={FOCUS}>
                <Terminal className="size-3.5" />
                Coding agents
              </TabsTrigger>
            </TabsList>
          </div>
          <TabsContent value="chatgpt">
            <ChatPane app="ChatGPT" />
          </TabsContent>
          <TabsContent value="claude">
            <ChatPane app="Claude" />
          </TabsContent>
          <TabsContent value="code">
            <CodePane data={data} />
          </TabsContent>
        </Tabs>
      </div>
    </section>
  );
}

interface ToolRow {
  icon: IconId | null;
  name: string;
  detail: string;
}

function ToolList({ title, note, rows, lockIcon }: { title: string; note: string; rows: ToolRow[]; lockIcon?: boolean }) {
  return (
    <div className={cn(CARD, "flex min-w-0 flex-col")}>
      <div className="flex flex-col gap-0.5 border-b border-zinc-100 px-4 py-3.5">
        <h3 className="flex items-center gap-2 text-[14px] leading-5 font-semibold text-zinc-950">
          {lockIcon ? <Lock className="size-3.5 text-zinc-400" aria-hidden="true" /> : <StatusDot tone="success" className="size-2" />}
          {title}
        </h3>
        <p className="text-[12.5px] leading-[18px] text-zinc-500">{note}</p>
      </div>
      <ul className="divide-y divide-zinc-100">
        {rows.map((r) => (
          <li key={r.name} className="flex items-center gap-3 px-4 py-2.5">
            {r.icon ? (
              <BrandTile id={r.icon} size={24} />
            ) : (
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-zinc-200 bg-zinc-50">
                <PenLine className="size-3.5 text-zinc-500" aria-hidden="true" />
              </span>
            )}
            <div className="flex min-w-0 flex-col">
              <span className="text-[13.5px] leading-5 font-medium text-zinc-950">{r.name}</span>
              <span className="text-[12.5px] leading-[18px] text-zinc-500">{r.detail}</span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConnectedSection({ data }: { data: SetupData }) {
  const lc = data.liveCounts;
  const team: ToolRow[] = [
    { icon: "pumble", name: "Pumble", detail: "Team channels and threads" },
    { icon: "monday", name: "Monday", detail: `${countLabel(lc.mondayItems, "Tasks")} with owners and due dates` },
    { icon: "zenith_cms", name: "Zenith CMS", detail: `${countLabel(lc.cmsPages, "Pages")}, ${countLabel(lc.cmsActive, "live campaigns")}` },
    { icon: "wordpress", name: "WordPress", detail: countLabel(lc.wpPages, "Published pages") },
    { icon: "checkout", name: "Checkout", detail: `${countLabel(lc.checkoutPages, "Pages")} and ${countLabel(lc.checkoutOffers, "offers")}` },
    { icon: "klaviyo_amare", name: "Klaviyo", detail: `${countLabel(lc.klaviyoCampaigns, "Email campaigns")}, flows and segments` },
  ];
  const personal: ToolRow[] = [
    { icon: "google_workspace", name: "Gmail and Google Drive", detail: "Your own inbox and files. Only you can see them." },
    { icon: "amare_work_web", name: "Amare Work", detail: "Your own messages, private to you" },
    { icon: "pumble", name: "Pumble DMs", detail: "Your direct messages, private to you" },
    { icon: null, name: "Publishing logins", detail: "Edit and publish under your own name in CMS, WordPress, Checkout, or Klaviyo" },
  ];
  return (
    <section id="connected" className="scroll-mt-20 pt-16">
      <SectionHead
        title="What's already connected"
        aside={
          <Button asChild size="sm" variant="outline" className={FOCUS}>
            <a href="/connections">
              Open connections
              <ArrowRight />
            </a>
          </Button>
        }
      >
        Counts appear after a recent successful sync. Open Connections to check a login.
      </SectionHead>
      <div className="grid gap-3 md:grid-cols-2">
        <ToolList title="Working for everyone the second you sign in" note="Shared team data, kept up to date for you" rows={team} />
        <ToolList title="Optional, just for you" note="Connect these on the Connections page whenever you're ready" rows={personal} lockIcon />
      </div>
    </section>
  );
}

function MonitorSection({ data }: { data: SetupData }) {
  const lc = data.liveCounts;
  const features = [
    { icon: Activity, t: "Team Monitor", d: "Open asks, stuck tasks, and live campaigns from every tool on one page." },
    { icon: CalendarDays, t: "Team Calendar", d: "Sale dates, launches, and deadlines in Philippine time." },
    { icon: ShieldCheck, t: "Watchdog", d: "Checks live pages and checkout links on its own and flags anything broken." },
  ];
  return (
    <section id="monitor" className="scroll-mt-20 pt-16">
      <div className={cn(CARD, "grid overflow-hidden md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]")}>
        <div className="flex flex-col gap-4 p-5 sm:p-6">
          <div className="flex flex-col gap-1">
            <p className="text-[12.5px] font-medium text-zinc-500">Don't even need to open a chat</p>
            <h2 className="text-[20px] leading-7 font-semibold tracking-[-0.02em] text-zinc-950">See the whole team on one live page</h2>
          </div>
          <p className="text-sm leading-[22px] text-zinc-500">The same live data your AI uses, laid out for a quick look every morning.</p>
          <div className="mt-auto flex flex-wrap items-center gap-3 pt-2">
            <Button asChild className={FOCUS}>
              <a href="/monitor">
                Open Live Monitor
                <ArrowRight />
              </a>
            </Button>
            <span className="inline-flex items-center gap-1.5 text-[12.5px] text-zinc-500 tabular-nums">
              <StatusDot tone={lc.healthySources === lc.totalSources ? "success" : "muted"} />
              {lc.healthySources} of {lc.totalSources} sources up to date
            </span>
          </div>
        </div>
        <ul className="flex flex-col divide-y divide-zinc-100 border-t border-zinc-100 bg-zinc-50/60 md:border-t-0 md:border-l">
          {features.map(({ icon: Icon, t, d }) => (
            <li key={t} className="flex gap-3 px-5 py-4">
              <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white shadow-xs">
                <Icon className="size-4 text-zinc-700" aria-hidden="true" />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="text-[13.5px] leading-5 font-medium text-zinc-950">{t}</p>
                <p className="text-[13px] leading-5 text-zinc-500">{d}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

const FAQ = [
  {
    q: "Do I need to uninstall the old tools?",
    a: "Not right away. They can run side by side. When you're ready, the Coding agents prompt removes the old ones for you.",
  },
  { q: "Is my Gmail private?", a: "Yes. Your Gmail, Drive, Amare Work, and Pumble DMs are only visible to you. Nobody else on the team can see them." },
  { q: "How fresh is the data?", a: "Chat every 5 min, boards and pages every 30 min, Checkout every 4 hr, from 9 AM to 2 AM PHT." },
  {
    q: "Does the free ChatGPT plan work?",
    a: "Custom connectors usually need ChatGPT Plus or Pro, or a workspace admin to turn them on. If you can't add one, ask Neil. Claude and coding agents work too.",
  },
];

function FaqSection() {
  return (
    <section id="faq" className="scroll-mt-20 pt-16">
      <SectionHead title="Quick answers">The things people ask before they switch.</SectionHead>
      <dl className={cn(CARD, "grid divide-y divide-zinc-100 overflow-hidden")}>
        {FAQ.map((f) => (
          <div key={f.q} className="grid gap-1 px-4 py-3.5 sm:grid-cols-[240px_minmax(0,1fr)] sm:gap-6 sm:px-5">
            <dt className="text-[13.5px] leading-5 font-medium text-zinc-950">{f.q}</dt>
            <dd className="text-[13.5px] leading-5 text-zinc-500">{f.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function SetupPage({ data }: { data: SetupData }) {
  return (
    <>
      <AppHeader brand={data.brand} active="setup" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell min-w-0">
        <Hero data={data} />
        <PromptsSection data={data} />
        <CompareSection data={data} />
        <ConnectSection data={data} />
        <ConnectedSection data={data} />
        <MonitorSection data={data} />
        <FaqSection />
        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}
