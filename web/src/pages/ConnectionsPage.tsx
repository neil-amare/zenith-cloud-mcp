import * as React from "react";
import { toast } from "sonner";
import {
  ArrowUpRight,
  Bot,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Clock,
  Ellipsis,
  GripVertical,
  KeyRound,
  Link2,
  Mail,
  Search,
  Shield,
  ShieldOff,
  SquareTerminal,
  Trash2,
  UserCheck,
  UserX,
  X,
} from "lucide-react";

import type { ConnectedAppView, ConnectionsData, ServiceView, TeamAdoptionView, TeamMemberView, TokenView } from "../../../src/auth/portalData";
import { AppHeader, Avatar, SiteFooter } from "@/components/AppHeader";
import { BrandTile } from "@/components/BrandIcons";
import { CopyField, CopyIcon, useCopy } from "@/components/CopyField";
import { Field, Hidden, PasswordInput, PostForm, SubmitButton, submitFormById } from "@/components/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge, StatusDot } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { consumeQueryParams } from "@/lib/portal";
import { cn } from "@/lib/utils";

type Filter = "all" | "connected" | "available";

const PAGE_LOADED_AT = Date.now();
const IMPORT_CODE_TTL_SEC = 600;

/** Seconds left on the 10-minute bookmark import codes minted with this page. */
function useImportCountdown(): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return Math.max(0, IMPORT_CODE_TTL_SEC - Math.floor((now - PAGE_LOADED_AT) / 1000));
}

function ScopeInput({ data }: { data: ConnectionsData }) {
  return <Hidden name="vaultScope" value={data.editingScope} />;
}

/* ------------------------------------------------------------------ */
/* Small pieces                                                        */
/* ------------------------------------------------------------------ */

function StatusBadge({ state }: { state: ServiceView["state"] }) {
  if (state === "connected")
    return (
      <Badge variant="success">
        <StatusDot tone="success" />
        Login saved
      </Badge>
    );
  if (state === "shared")
    return (
      <Badge variant="success">
        <StatusDot tone="success" />
        Team access
      </Badge>
    );
  return (
    <Badge variant="outline">
      <StatusDot tone="muted" />
      Not connected
    </Badge>
  );
}

function PhTime({ label, ph, className }: { label: string; ph: string; className?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span tabIndex={0} className={cn("cursor-default rounded-sm underline decoration-zinc-300 decoration-dotted underline-offset-[3px] outline-none", className)}>
          {label}
        </span>
      </TooltipTrigger>
      <TooltipContent>{ph}</TooltipContent>
    </Tooltip>
  );
}

function Dot() {
  return (
    <span aria-hidden="true" className="mx-1.5 text-zinc-300">
      ·
    </span>
  );
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex min-h-8 items-center gap-1 rounded-sm py-1 text-[13px] text-zinc-500 underline decoration-zinc-300 underline-offset-4 outline-none hover:text-zinc-950 hover:decoration-zinc-950"
    >
      {children}
      <ArrowUpRight className="size-3.5" />
    </a>
  );
}

function FoldOut({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      <CollapsibleTrigger className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md py-1 text-[13px] font-medium text-zinc-500 outline-none hover:text-zinc-950">
        {title}
        <ChevronDown className={cn("size-3.5 transition-transform duration-200", open && "rotate-180")} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-3">{children}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function FormSection({ title, description, children }: { title?: string; description?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-3">
      {(title || description) && (
        <div className="grid gap-0.5">
          {title && <p className="text-sm font-medium text-zinc-950">{title}</p>}
          {description && <p className="text-[13px] leading-5 text-zinc-500">{description}</p>}
        </div>
      )}
      {children}
    </div>
  );
}

function TwoCol({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
}

/* ------------------------------------------------------------------ */
/* Bookmarklet guide                                                   */
/* ------------------------------------------------------------------ */

function BookmarkletGuide({ service, appUrl, snippet }: { service: string; appUrl: string; snippet: string }) {
  const secs = useImportCountdown();
  const [hint, setHint] = React.useState(false);
  // React blocks javascript: URLs in props, so the href is set on the element directly.
  const linkRef = React.useCallback(
    (el: HTMLAnchorElement | null) => {
      if (el && snippet) el.setAttribute("href", snippet);
    },
    [snippet],
  );
  const mm = Math.floor(secs / 60);
  const ss = String(secs % 60).padStart(2, "0");
  const expired = secs <= 0;
  return (
    <div className="grid min-w-0 gap-2">
    <p className="text-[12.5px] leading-5 text-zinc-500">Desktop Chrome/Edge only. Bookmark buttons don't work on phones.</p>
    <ol className="grid min-w-0 overflow-hidden rounded-lg border bg-white sm:grid-cols-3">
      <li className="flex flex-col items-start gap-2 p-3.5">
        <StepTitle n={1}>Show bookmarks bar</StepTitle>
        <p className="text-[12.5px] leading-5 text-zinc-500">
          Press <kbd className="kbd">Ctrl</kbd> <kbd className="kbd">Shift</kbd> <kbd className="kbd">B</kbd> on Windows or <kbd className="kbd">Cmd</kbd>{" "}
          <kbd className="kbd">Shift</kbd> <kbd className="kbd">B</kbd> on Mac.
        </p>
      </li>
      <li className="flex flex-col items-start gap-2 border-t border-zinc-100 p-3.5 sm:border-t-0 sm:border-l">
        <StepTitle n={2}>Drag to bookmarks bar</StepTitle>
        <a
          ref={linkRef}
          draggable
          title="Drag me to your bookmarks bar"
          aria-disabled={!snippet || expired || undefined}
          onClick={(e) => {
            e.preventDefault();
            setHint(true);
            toast.info("Drag it instead", { description: `Drag Sync ${service} up to your bookmarks bar, then click it on ${service}.` });
          }}
          className="inline-flex h-8 cursor-grab items-center gap-1.5 rounded-md border border-zinc-300 bg-white pr-2.5 pl-1.5 text-[13px] font-medium text-zinc-950 shadow-[0_1px_2px_rgba(0,0,0,0.06)] transition-colors outline-none select-none hover:border-zinc-400 active:cursor-grabbing aria-disabled:pointer-events-none aria-disabled:opacity-50"
        >
          <GripVertical className="size-3.5 text-zinc-400" />
          Sync {service}
        </a>
        {hint && <p className="text-[12.5px] leading-5 text-zinc-500">Drag this up to your bookmarks bar instead of clicking it here.</p>}
      </li>
      <li className="flex flex-col items-start gap-2 border-t border-zinc-100 p-3.5 sm:border-t-0 sm:border-l">
        <StepTitle n={3}>Open {service}, click it</StepTitle>
        <Button asChild size="xs" variant="outline">
          <a href={appUrl} target="_blank" rel="noreferrer">
            Open {service}
            <ArrowUpRight />
          </a>
        </Button>
        <span className={cn("inline-flex items-center gap-1.5 text-[12.5px] tabular-nums", expired ? "text-red-600" : "text-zinc-500")} aria-live="off">
          <Clock className="size-3.5" />
          {expired ? "Code expired. Refresh the page for a fresh one." : `Code expires in ${mm}:${ss}`}
        </span>
      </li>
    </ol>
    </div>
  );
}

function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <p className="flex items-center gap-2 text-[13px] font-medium text-zinc-950">
      <span className="inline-flex size-5 items-center justify-center rounded-full bg-zinc-100 font-mono text-[11px] text-zinc-600 tabular-nums">{n}</span>
      {children}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Per-service manage bodies                                           */
/* ------------------------------------------------------------------ */

function SaveForm({ data, service, children, submitLabel, aside }: { data: ConnectionsData; service: string; children: React.ReactNode; submitLabel: string; aside?: React.ReactNode }) {
  return (
    <PostForm action="/connections/save" className="grid gap-4">
      <ScopeInput data={data} />
      <Hidden name="service" value={service} />
      {children}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SubmitButton size="sm" variant="outline">
          {submitLabel}
        </SubmitButton>
        {aside}
      </div>
    </PostForm>
  );
}

function AmareWorkBody({ data, svc }: { data: ConnectionsData; svc: ServiceView }) {
  const step = data.smsPending ? 2 : 1;
  return (
    <div className="grid gap-5">
      <p className="text-[13px] leading-5 text-zinc-500">
        Signs in at <span className="font-mono text-[12.5px] text-zinc-800">{data.awUrl}</span>, then confirms with a 6-digit SMS code.
      </p>
      <div className="flex items-center gap-2 text-[12.5px]">
        {["Send code", "Verify"].map((label, i) => (
          <React.Fragment key={label}>
            {i > 0 && <span aria-hidden="true" className="h-px w-6 bg-zinc-200" />}
            <span className={cn("inline-flex items-center gap-1.5", step === i + 1 ? "font-medium text-zinc-950" : "text-zinc-400")}>
              <span
                className={cn(
                  "inline-flex size-5 items-center justify-center rounded-full font-mono text-[11px] tabular-nums",
                  step === i + 1 ? "bg-zinc-950 text-white" : "bg-zinc-100 text-zinc-500",
                )}
              >
                {i + 1}
              </span>
              {label}
            </span>
          </React.Fragment>
        ))}
      </div>
      <PostForm action="/connect/amare-work/sms-start" className="grid gap-4">
        <ScopeInput data={data} />
        <TwoCol>
          <Field label="Email" htmlFor="aw-email">
            <Input id="aw-email" type="email" name="email" defaultValue={data.user.email} required />
          </Field>
          <Field label="Password" htmlFor="aw-password">
            <PasswordInput id="aw-password" name="password" placeholder="Leave blank if already saved" autoComplete="current-password" />
          </Field>
        </TwoCol>
        <div className="flex flex-wrap items-center gap-2">
          <SubmitButton size="sm" variant={svc.ownScope || data.smsPending ? "outline" : "default"}>
            {data.smsPending ? "Resend SMS code" : "Send SMS code"}
          </SubmitButton>
          <Button asChild size="sm" variant="ghost">
            <a href={`/connect/amare-work/start?scope=${encodeURIComponent(data.editingScope)}`}>Use OAuth sign-in instead</a>
          </Button>
        </div>
      </PostForm>
      {data.smsPending ? (
        <PostForm action="/connect/amare-work/sms-verify" className="grid gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 p-4">
          <ScopeInput data={data} />
          <label htmlFor="aw-code" className="text-sm font-medium text-zinc-950">
            Enter the 6-digit code we sent by SMS
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id="aw-code"
              type="text"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="000000"
              required
              autoFocus
              aria-label="6-digit SMS code"
              className="h-10 max-w-[200px] text-center font-mono text-lg tracking-[0.4em] sm:text-lg"
            />
            <SubmitButton>Verify code</SubmitButton>
          </div>
        </PostForm>
      ) : (
        <FoldOut title="Already have a 6-digit SMS code?">
          <PostForm action="/connect/amare-work/sms-verify" className="flex flex-wrap items-center gap-2">
            <ScopeInput data={data} />
            <Input
              type="text"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              placeholder="6-digit SMS code"
              required
              aria-label="6-digit SMS code"
              className="max-w-[200px] font-mono"
            />
            <SubmitButton size="sm" variant="outline">
              Verify code
            </SubmitButton>
          </PostForm>
        </FoldOut>
      )}
    </div>
  );
}

function ManageBody({ data, svc }: { data: ConnectionsData; svc: ServiceView }) {
  const scopeQ = encodeURIComponent(data.editingScope);
  switch (svc.id) {
    case "zenith_cms":
      return (
        <div className="grid gap-5">
          <FormSection
            title="Sign in with Zenith Studio"
            description="Enter your normal Zenith Studio email and password. We sign in for you and set up your personal access automatically."
          >
            <PostForm action="/connect/zenith-cms/login" className="grid gap-4">
              <ScopeInput data={data} />
              <TwoCol>
                <Field label="Zenith Studio email" htmlFor="cms-email">
                  <Input id="cms-email" type="email" name="email" defaultValue={svc.prefill.email || data.user.email} required autoComplete="username" />
                </Field>
                <Field label="Password" htmlFor="cms-password">
                  <PasswordInput id="cms-password" name="password" placeholder="Your Zenith Studio password" required autoComplete="current-password" />
                </Field>
              </TwoCol>
              <div>
                <SubmitButton size="sm" variant={svc.ownScope ? "outline" : "default"}>
                  {svc.ownScope ? "Reconnect Zenith Studio" : "Sign in to Zenith Studio"}
                </SubmitButton>
              </div>
            </PostForm>
          </FormSection>
          <FoldOut title="Advanced: paste an access token instead">
            <SaveForm data={data} service="zenith_cms" submitLabel="Save token">
              <Field label="Zenith Studio token" htmlFor="cms-token">
                <PasswordInput id="cms-token" name="accessToken" placeholder="ec_pat_..." required autoComplete="off" />
              </Field>
            </SaveForm>
          </FoldOut>
        </div>
      );
    case "amare_work_web":
      return <AmareWorkBody data={data} svc={svc} />;
    case "monday":
      return (
        <div className="grid gap-5">
          <PostForm action="/connect/monday/login" className="grid gap-4">
            <ScopeInput data={data} />
            <TwoCol>
              <Field label="Monday email" htmlFor="mon-email">
                <Input id="mon-email" type="email" name="email" defaultValue={data.user.email} required />
              </Field>
              <Field label="Monday password" htmlFor="mon-password">
                <PasswordInput id="mon-password" name="password" placeholder="Your Monday password" required autoComplete="current-password" />
              </Field>
            </TwoCol>
            <div>
              <SubmitButton size="sm" variant={svc.ownScope ? "outline" : "default"}>
                Sign in to Monday
              </SubmitButton>
            </div>
          </PostForm>
          <Separator />
          <FormSection title="Sign in to Monday with Google? Use the sync bookmark.">
            <BookmarkletGuide service="Monday" appUrl="https://tryzenith.monday.com" snippet={data.bookmarklets.monday} />
          </FormSection>
          <FoldOut title="Advanced: paste a Monday API token">
            <SaveForm data={data} service="monday" submitLabel="Save token">
              <Field label="Monday API token" htmlFor="mon-token">
                <PasswordInput id="mon-token" name="apiToken" placeholder="eyJhbGci..." required autoComplete="off" />
              </Field>
            </SaveForm>
          </FoldOut>
        </div>
      );
    case "pumble":
      return (
        <div className="grid gap-5">
          <BookmarkletGuide service="Pumble" appUrl="https://app.pumble.com" snippet={data.bookmarklets.pumble} />
          <FoldOut title="Advanced: paste a Pumble API key">
            <SaveForm data={data} service="pumble" submitLabel="Save API key">
              <TwoCol>
                <Field label="Workspace ID" htmlFor="pum-ws">
                  <Input id="pum-ws" type="text" name="workspaceId" defaultValue={data.pumbleWorkspaceId} required className="font-mono text-[13px] sm:text-[13px]" />
                </Field>
                <Field label="API key" htmlFor="pum-key">
                  <PasswordInput id="pum-key" name="apiKey" placeholder="Pumble API key" autoComplete="off" />
                </Field>
              </TwoCol>
            </SaveForm>
          </FoldOut>
        </div>
      );
    case "google_workspace":
      if (data.googleOAuthReady)
        return (
          <FormSection
            title="Sign in with your Amare Google account"
            description={
              <>
                Connect Gmail and Google Drive for <span className="font-mono text-[12.5px] text-zinc-800">{data.user.email}</span> in one click. Only you can read your inbox and files.
              </>
            }
          >
            <PostForm action="/connect/google/start">
              <SubmitButton size="sm" variant={svc.state !== "missing" ? "outline" : "default"}>
                {svc.state !== "missing" ? "Reconnect Google" : "Sign in with Google"}
              </SubmitButton>
            </PostForm>
          </FormSection>
        );
      return (
        <Alert>
          <CircleAlert />
          <AlertDescription>Google sign-in is being enabled by your team admin. Check back in a moment.</AlertDescription>
        </Alert>
      );
    case "wordpress":
      return (
        <div className="grid gap-5">
          <FormSection
            title="1-click WordPress approval"
            description="Opens lp.tryzenith.ph so you can click 'Yes, I approve'. WordPress sends your connection back here automatically."
          >
            <div>
              <Button asChild size="sm" variant={svc.ownScope ? "outline" : "default"}>
                <a href={`/connect/wordpress/start?scope=${scopeQ}`}>{svc.ownScope ? "Reconnect WordPress" : "Approve on WordPress"}</a>
              </Button>
            </div>
          </FormSection>
          <FoldOut title="Advanced: enter username and Application Password manually">
            <SaveForm
              data={data}
              service="wordpress"
              submitLabel="Save WordPress login"
              aside={<ExternalLink href={`${data.wpUrl}/wp-admin/profile.php#application-passwords-section`}>Open WordPress profile</ExternalLink>}
            >
              <TwoCol>
                <Field label="WordPress username" htmlFor="wp-user">
                  <Input id="wp-user" type="text" name="username" defaultValue={svc.prefill.username || ""} placeholder="your-wp-username" required autoComplete="username" />
                </Field>
                <Field label="Application Password" htmlFor="wp-pass">
                  <PasswordInput id="wp-pass" name="password" placeholder="xxxx xxxx xxxx xxxx xxxx xxxx" required autoComplete="off" />
                </Field>
              </TwoCol>
            </SaveForm>
          </FoldOut>
        </div>
      );
    case "checkout":
      return (
        <SaveForm data={data} service="checkout" submitLabel="Save Checkout login">
          <TwoCol>
            <Field label="Checkout email" htmlFor="chk-email">
              <Input id="chk-email" type="email" name="email" defaultValue={svc.prefill.email || data.user.email} required />
            </Field>
            <Field label="Checkout password" htmlFor="chk-pass">
              <PasswordInput id="chk-pass" name="password" required autoComplete="current-password" />
            </Field>
          </TwoCol>
        </SaveForm>
      );
    case "klaviyo_amare":
      return (
        <div className="grid gap-4">
          {svc.state === "shared" && (
            <Alert variant="success">
              <CircleCheck />
              <AlertDescription>
                Klaviyo already works through team logins. Your AI can read campaigns, flows, lists, and segments right now without adding a key.
              </AlertDescription>
            </Alert>
          )}
          <FoldOut title={svc.state === "shared" ? "Advanced: connect your own Klaviyo key" : "Enter Klaviyo API key"} defaultOpen={svc.state !== "shared"}>
            <SaveForm
              data={data}
              service="klaviyo_amare"
              submitLabel="Save Klaviyo key"
              aside={<ExternalLink href="https://www.klaviyo.com/settings/account/api-keys">Open Klaviyo API keys</ExternalLink>}
            >
              <Field label="Private API Key" htmlFor="kl-key">
                <PasswordInput id="kl-key" name="apiKey" placeholder="pk_..." required autoComplete="off" />
              </Field>
            </SaveForm>
          </FoldOut>
        </div>
      );
    case "github_amare":
      return (
        <div className="grid gap-4">
          <p className="text-[13px] leading-5 text-zinc-500">
            Optional developer tool for pull requests and repos. Most marketing teammates can skip this.
          </p>
          <SaveForm
            data={data}
            service="github_amare"
            submitLabel="Save GitHub token"
            aside={<ExternalLink href="https://github.com/settings/personal-access-tokens/new">Create GitHub token</ExternalLink>}
          >
            <TwoCol>
              <Field label="GitHub username" htmlFor="gh-user">
                <Input id="gh-user" type="text" name="username" defaultValue={svc.prefill.username || ""} placeholder="your-github-handle" autoComplete="username" />
              </Field>
              <Field label="Personal Access Token" htmlFor="gh-token">
                <PasswordInput id="gh-token" name="token" placeholder="github_pat_..." required autoComplete="off" />
              </Field>
            </TwoCol>
          </SaveForm>
        </div>
      );
    default:
      return null;
  }
}

/* ------------------------------------------------------------------ */
/* Service rows                                                        */
/* ------------------------------------------------------------------ */

function vaultName(data: ConnectionsData) {
  return data.editingScope === "workspace" ? "team logins" : "your account";
}

function DisconnectDialog({ data, svc, open, onOpenChange }: { data: ConnectionsData; svc: ServiceView; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <div className="mb-2 inline-flex size-10 items-center justify-center rounded-full bg-red-50 text-red-600">
            <Trash2 className="size-[18px]" />
          </div>
          <DialogTitle>Disconnect {svc.name}?</DialogTitle>
          <DialogDescription>
            This removes the saved {svc.name} credentials from {vaultName(data)}. Agents lose this access until you connect again.
          </DialogDescription>
        </DialogHeader>
        <PostForm action="/connections/disconnect">
          <ScopeInput data={data} />
          <Hidden name="service" value={svc.id} />
          <DialogFooter className="mt-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <SubmitButton variant="destructive">Disconnect</SubmitButton>
          </DialogFooter>
        </PostForm>
      </DialogContent>
    </Dialog>
  );
}

function ServiceSubline({ svc }: { svc: ServiceView }) {
  const parts: React.ReactNode[] = [];
  if (svc.identity) parts.push(<span key="id" className="truncate">{svc.identity}</span>);
  if (svc.expiry) parts.push(<PhTime key="exp" label={svc.expiry.label} ph={svc.expiry.ph} className={svc.expiry.warn ? "text-red-600" : undefined} />);
  if (svc.sync) {
    parts.push(
      <span key="sync" className="inline-flex items-center">
        <span className="mr-1">{svc.sync.prefix}</span>
        <PhTime label={svc.sync.label} ph={svc.sync.ph} />
      </span>,
    );
    if (svc.sync.failedStatus) parts.push(<span key="fail" className="text-red-600">Sync {svc.sync.failedStatus}</span>);
  }
  if (parts.length === 0) return <p className="line-clamp-2 text-[13px] leading-5 text-zinc-500 sm:line-clamp-1">{svc.blurb}</p>;
  return (
    <p className="flex flex-wrap items-center text-[13px] leading-5 text-zinc-500">
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          {i > 0 && <Dot />}
          {p}
        </React.Fragment>
      ))}
    </p>
  );
}

const UNLOCKS: Partial<Record<ServiceView["id"], string>> = {
  google_workspace: "Lets your AI search your own Gmail and Drive. Only you can see them.",
  amare_work_web: "Lets your AI read and reply in your own Amare Work chats.",
  pumble: "Adds your own Pumble DMs on top of the shared team channels.",
  monday: "Lets your AI update Monday items as you.",
  zenith_cms: "Lets your AI publish Zenith CMS edits as you.",
  wordpress: "Lets your AI publish WordPress edits as you.",
  checkout: "Lets your AI edit Checkout offers and prices as you.",
  klaviyo_amare: "Lets your AI edit Klaviyo templates and flows as you.",
  github_amare: "Lets coding agents open pull requests and read repos.",
};

function ServiceRow({ data, svc, unlock }: { data: ConnectionsData; svc: ServiceView; unlock?: string }) {
  const [manageOpen, setManageOpen] = React.useState(() => svc.id === "amare_work_web" && data.smsPending);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const isConnected = svc.state === "connected";
  const hasData = svc.state !== "missing";

  return (
    <li id={`svc-${svc.id}`} className="scroll-mt-20">
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2.5 px-4 py-3.5 sm:min-h-[68px] sm:flex-nowrap">
        <BrandTile id={svc.id} size={32} fallbackLabel={svc.name} />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-sm leading-5 font-medium whitespace-nowrap text-zinc-950">{svc.name}</h3>
            <StatusBadge state={svc.state} />
          </div>
          {unlock ? (
            <p className="text-[13px] leading-5 break-words text-zinc-500">
              <span className="font-medium text-zinc-700">What this unlocks: </span>
              {unlock}
            </p>
          ) : (
            <ServiceSubline svc={svc} />
          )}
        </div>
        <div className="flex w-full min-w-0 shrink-0 flex-wrap items-center gap-1.5 pl-11 sm:w-auto sm:flex-nowrap sm:pl-0">
          {hasData && (
            <PostForm action="/connections/test">
              <ScopeInput data={data} />
              <Hidden name="service" value={svc.id} />
              <SubmitButton size="sm" variant="ghost">
                {svc.id === "checkout" ? "Check settings" : "Test login"}
              </SubmitButton>
            </PostForm>
          )}
          {svc.id === "google_workspace" && !hasData && data.googleOAuthReady ? (
            <PostForm action="/connect/google/start">
              <SubmitButton size="sm">Sign in with Google</SubmitButton>
            </PostForm>
          ) : (
            <Button type="button" size="sm" variant="outline" onClick={() => setManageOpen(true)} aria-haspopup="dialog">
              {isConnected ? "Manage" : svc.state === "shared" ? "Use my login" : "Connect"}
            </Button>
          )}
        </div>
      </div>

      <Dialog open={manageOpen} onOpenChange={setManageOpen}>
        <DialogContent className="gap-0 p-0 sm:max-w-[620px]">
          <DialogHeader className="flex-row items-start gap-3 border-b border-zinc-100 px-5 py-4 sm:px-6">
            <BrandTile id={svc.id} size={40} fallbackLabel={svc.name} />
            <div className="grid min-w-0 gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle>
                  {isConnected ? "Manage" : "Connect"} {svc.name}
                </DialogTitle>
                <StatusBadge state={svc.state} />
              </div>
              <DialogDescription>{svc.blurb}</DialogDescription>
              {data.editingScope === "workspace" && <p className="text-xs text-amber-700">Editing team logins. Changes apply to every teammate.</p>}
            </div>
          </DialogHeader>
          <div className="px-5 py-5 sm:px-6">
            <ManageBody data={data} svc={svc} />
          </div>
          {svc.canDisconnect && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 bg-zinc-50/60 px-5 py-4 sm:px-6">
              <div>
                <p className="text-sm font-medium text-zinc-950">Disconnect {svc.name}</p>
                <p className="text-[13px] text-zinc-500">Removes the saved login from {vaultName(data)}.</p>
              </div>
              <Button type="button" size="sm" variant="outline" className="border-red-200 text-red-600 hover:border-red-300 hover:bg-red-50 hover:text-red-700" onClick={() => setConfirmOpen(true)}>
                Disconnect
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>
      {svc.canDisconnect && <DisconnectDialog data={data} svc={svc} open={confirmOpen} onOpenChange={setConfirmOpen} />}
    </li>
  );
}

function GroupHeading({ title, count, hint }: { title: string; count: number; hint: string }) {
  return (
    <div className="mb-2.5 flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
      <h2 className="inline-flex items-baseline gap-2 text-sm leading-5 font-semibold text-zinc-950">
        {title}
        <span className="font-normal text-zinc-400 tabular-nums">{count}</span>
      </h2>
      <span className="min-w-0 text-[13px] text-zinc-500">{hint}</span>
    </div>
  );
}

function ServiceList({ services, data, showUnlocks }: { services: ServiceView[]; data: ConnectionsData; showUnlocks?: boolean }) {
  return (
    <ul className="min-w-0 divide-y divide-zinc-100 overflow-hidden rounded-xl border bg-white shadow-xs">
      {services.map((s) => (
        <ServiceRow key={s.id} data={data} svc={s} unlock={showUnlocks ? UNLOCKS[s.id] : undefined} />
      ))}
    </ul>
  );
}

function ServiceGroup({ title, hint, services, data, showUnlocks }: { title: string; hint: string; services: ServiceView[]; data: ConnectionsData; showUnlocks?: boolean }) {
  if (services.length === 0) return null;
  return (
    <section className="mt-8 min-w-0">
      <GroupHeading title={title} count={services.length} hint={hint} />
      <ServiceList services={services} data={data} showUnlocks={showUnlocks} />
    </section>
  );
}

function DeveloperGroup({ services, data }: { services: ServiceView[]; data: ConnectionsData }) {
  const [open, setOpen] = React.useState(false);
  if (services.length === 0) return null;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="mt-8 min-w-0">
      <CollapsibleTrigger className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 rounded-xl border border-dashed border-zinc-300 bg-white/60 px-4 py-3 text-left outline-none hover:border-zinc-400 hover:bg-white focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1">
        <span className="min-w-0">
          <span className="inline-flex items-baseline gap-2 text-sm leading-5 font-semibold text-zinc-950">
            Developer tools
            <span className="font-normal text-zinc-400 tabular-nums">{services.length}</span>
          </span>
          <span className="block text-[13px] text-zinc-500">Optional. Only needed if you work with code repos.</span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-zinc-500 transition-transform duration-200", open && "rotate-180")} />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="pt-2.5">
          <ServiceList services={services} data={data} showUnlocks />
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/* ------------------------------------------------------------------ */
/* Toolbar                                                             */
/* ------------------------------------------------------------------ */

function Toolbar({
  query,
  setQuery,
  filter,
  setFilter,
  counts,
}: {
  query: string;
  setQuery: (q: string) => void;
  filter: Filter;
  setFilter: (f: Filter) => void;
  counts: Record<Filter, number>;
}) {
  const opts: Array<{ id: Filter; label: string }> = [
    { id: "all", label: "All" },
    { id: "connected", label: "Saved" },
    { id: "available", label: "Available" },
  ];
  return (
    <div className="mt-6 flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <div className="relative w-full sm:max-w-[280px]">
        <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-zinc-400" />
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter services"
          aria-label="Filter services by name"
          className="h-8 pr-8 pl-8 [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear filter"
            className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 cursor-pointer items-center justify-center rounded text-zinc-400 hover:bg-zinc-100 hover:text-zinc-900"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <div role="group" aria-label="Filter by status" className="inline-flex h-8 w-fit items-center rounded-lg bg-zinc-100 p-[3px]">
        {opts.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={filter === o.id}
            onClick={() => setFilter(o.id)}
            className={cn(
              "inline-flex h-full cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-zinc-600 transition-[color,box-shadow] outline-none hover:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900",
              filter === o.id && "bg-white text-zinc-950 shadow-[0_0_0_1px_rgba(0,0,0,0.05),0_1px_2px_rgba(0,0,0,0.06)]",
            )}
          >
            {o.label}
            <span className="text-zinc-400 tabular-nums">{counts[o.id]}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Reveal, tokens, team                                                */
/* ------------------------------------------------------------------ */

const REVEAL_HINTS: Record<NonNullable<ConnectionsData["reveal"]>["kind"], string> = {
  token: "Paste it into your coding agent config. It is never shown again.",
  invite_link: "Send it on Pumble. Single use, locked to the invited email, expires in 7 days.",
  reset_link: "Send it on Pumble. Works once and expires in 30 minutes.",
};

function RevealCard({ reveal }: { reveal: NonNullable<ConnectionsData["reveal"]> }) {
  const Icon = reveal.kind === "token" ? KeyRound : Link2;
  return (
    <div role="status" className="mt-5 grid min-w-0 gap-3 rounded-xl border border-zinc-300 bg-white p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.10)]">
      <div className="flex items-start gap-3">
        <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-gold">
          <Icon className="size-4" />
        </span>
        <div className="grid min-w-0 gap-0.5">
          <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-zinc-950">
            {reveal.label}
            <Badge variant="warning">Shown once</Badge>
          </p>
          <p className="text-[13px] leading-5 text-zinc-500">{REVEAL_HINTS[reveal.kind]}</p>
        </div>
      </div>
      <CopyField id="revealVal" value={reveal.value} label="Copy" what={reveal.label} ariaLabel={reveal.label} primary />
      {reveal.kind === "token" && (
        <CopyField id="revealEnvLine" value={`ZENITH_MCP_TOKEN=${reveal.value}`} label="Copy env var" what="Env var line" ariaLabel="Environment variable line" />
      )}
    </div>
  );
}

function RevokeDialog({ token, open, onOpenChange }: { token: TokenView; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <div className="mb-2 inline-flex size-10 items-center justify-center rounded-full bg-red-50 text-red-600">
            <KeyRound className="size-[18px]" />
          </div>
          <DialogTitle>Revoke token "{token.label}"?</DialogTitle>
          <DialogDescription>Any agent using it stops working right away. You can create a new token at any time.</DialogDescription>
        </DialogHeader>
        <PostForm action="/tokens/revoke">
          <Hidden name="tokenId" value={token.id} />
          <DialogFooter className="mt-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <SubmitButton variant="destructive">Revoke token</SubmitButton>
          </DialogFooter>
        </PostForm>
      </DialogContent>
    </Dialog>
  );
}

function TokenRow({ token }: { token: TokenView }) {
  const [open, setOpen] = React.useState(false);
  return (
    <tr>
      <td className="px-3 py-2.5 sm:px-4">
        <span className="flex min-w-0 items-center gap-2.5 font-medium text-zinc-950">
          <BrandTile id="terminal" size={22} />
          <span className="min-w-0 [overflow-wrap:anywhere]">{token.label}</span>
        </span>
      </td>
      <td className="hidden px-3 py-2.5 sm:px-4 min-[480px]:table-cell">
        <code className="code-inline whitespace-nowrap">{token.prefix}...</code>
      </td>
      <td className="hidden px-3 py-2.5 sm:px-4 font-mono text-[12.5px] text-zinc-500 tabular-nums sm:table-cell">{token.createdDate}</td>
      <td className="px-3 py-2.5 sm:px-4 whitespace-nowrap text-zinc-500">{token.lastUsed ? <PhTime label={token.lastUsed.label} ph={token.lastUsed.ph} /> : "Never"}</td>
      <td className="px-3 py-2.5 text-right">
        <Button type="button" size="sm" variant="ghost-destructive" onClick={() => setOpen(true)}>
          Revoke
        </Button>
        <RevokeDialog token={token} open={open} onOpenChange={setOpen} />
      </td>
    </tr>
  );
}

function TokensBlock({ data }: { data: ConnectionsData }) {
  return (
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
        <p className="inline-flex items-baseline gap-2 text-[13px] font-medium text-zinc-950">
          Personal API tokens
          {data.tokens.length > 0 && <span className="font-normal text-zinc-400 tabular-nums">{data.tokens.length}</span>}
        </p>
        <span className="text-[12.5px] text-zinc-500">ChatGPT and Claude on the web sign in without a token.</span>
      </div>
      <div className="min-w-0 overflow-hidden rounded-lg border bg-white">
        <PostForm action="/tokens/create" className="flex min-w-0 flex-wrap items-center gap-2 border-b border-zinc-100 px-3 py-2.5 sm:px-4">
          <KeyRound className="hidden size-4 text-zinc-400 sm:block" />
          <Input name="label" type="text" placeholder="Device label, e.g. macbook-codex" required aria-label="Token label" className="h-8 min-w-0 flex-1 basis-48" />
          <SubmitButton size="sm">Create token</SubmitButton>
        </PostForm>
        {data.tokens.length > 0 ? (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-[13.5px]">
              <thead>
                <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                  <th className="px-3 py-2 font-medium sm:px-4">Label</th>
                  <th className="hidden px-3 py-2 font-medium min-[480px]:table-cell sm:px-4">Prefix</th>
                  <th className="hidden px-3 py-2 font-medium sm:table-cell sm:px-4">Created</th>
                  <th className="px-3 py-2 font-medium sm:px-4">Last used</th>
                  <th className="px-3 py-2 sm:px-4">
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.tokens.map((t) => (
                  <TokenRow key={t.id} token={t} />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-3.5 text-[13px] text-zinc-500">No personal tokens yet. Create one above for Codex, Claude Code, or Cursor.</p>
        )}
      </div>
    </div>
  );
}

/** Raw endpoint URL and API tokens, folded away so marketers never see them. Content stays mounted so #connMcpUrl always exists. */
function CodingAgentsCard({ data }: { data: ConnectionsData }) {
  const [open, setOpen] = React.useState(() => data.reveal?.kind === "token");
  const panelId = React.useId();
  return (
    <section className="mt-8 min-w-0 overflow-hidden rounded-xl border bg-white shadow-xs">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full min-w-0 cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left outline-none hover:bg-zinc-50/70 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-inset"
      >
        <span className="flex min-w-0 items-center gap-3">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-600">
            <SquareTerminal className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm leading-5 font-semibold text-zinc-950">For coding agents</span>
            <span className="block text-[13px] leading-5 text-zinc-500">Server address and tokens for Codex, Claude Code, or Cursor. Most teammates can skip this.</span>
          </span>
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-zinc-500 transition-transform duration-200", open && "rotate-180")} />
      </button>
      <div id={panelId} hidden={!open} className="grid min-w-0 gap-5 border-t border-zinc-100 px-4 py-4">
        <div className="grid min-w-0 gap-2">
          <p className="text-[13px] font-medium text-zinc-950">Server address</p>
          <EndpointChip mcpUrl={data.mcpUrl} />
        </div>
        <TokensBlock data={data} />
      </div>
    </section>
  );
}

const ACCESS_LABEL: Record<ConnectedAppView["accessMode"], string> = {
  full: "Read & help",
  readonly: "Look only",
  custom: "Custom access",
};

function RemoveAppDialog({ app, open, onOpenChange }: { app: ConnectedAppView; open: boolean; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <div className="mb-2 inline-flex size-10 items-center justify-center rounded-full bg-red-50 text-red-600">
            <Trash2 className="size-[18px]" />
          </div>
          <DialogTitle>Remove {app.name}?</DialogTitle>
          <DialogDescription>{app.name} loses access to your team tools right away. You can connect it again any time.</DialogDescription>
        </DialogHeader>
        <PostForm action="/connections/apps/revoke">
          <Hidden name="grantId" value={app.grantId} />
          <DialogFooter className="mt-2">
            <DialogClose asChild>
              <Button type="button" variant="outline">
                Cancel
              </Button>
            </DialogClose>
            <SubmitButton variant="destructive">Remove</SubmitButton>
          </DialogFooter>
        </PostForm>
      </DialogContent>
    </Dialog>
  );
}

function ConnectedAppRow({ app }: { app: ConnectedAppView }) {
  const [open, setOpen] = React.useState(false);
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <BrandTile id={app.icon} size={32} fallbackLabel={app.name} />
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="truncate text-sm leading-5 font-medium text-zinc-950">{app.name}</p>
          <Badge variant={app.accessMode === "readonly" ? "secondary" : "success"}>
            {app.accessMode !== "readonly" && <StatusDot tone="success" />}
            {ACCESS_LABEL[app.accessMode]}
          </Badge>
        </div>
        <p className="truncate text-[13px] leading-5 text-zinc-500">Connected {app.createdDate}</p>
      </div>
      <Button type="button" size="sm" variant="ghost-destructive" onClick={() => setOpen(true)} className="ml-auto shrink-0 focus-visible:ring-2 focus-visible:ring-red-500/40">
        Remove
      </Button>
      <RemoveAppDialog app={app} open={open} onOpenChange={setOpen} />
    </li>
  );
}

function ConnectedAppsSection({ apps }: { apps: ConnectedAppView[] }) {
  return (
    <section className="mt-8 min-w-0">
      <GroupHeading title="Connected AI apps" count={apps.length} hint="Apps you allowed to use your account. Remove any you don't use." />
      {apps.length > 0 ? (
        <ul className="min-w-0 divide-y divide-zinc-100 overflow-hidden rounded-xl border bg-white shadow-xs">
          {apps.map((a) => (
            <ConnectedAppRow key={a.grantId} app={a} />
          ))}
        </ul>
      ) : (
        <div className="flex min-w-0 items-center gap-3 rounded-xl border border-dashed border-zinc-300 bg-white/60 px-4 py-3.5">
          <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-500">
            <Bot className="size-4" />
          </span>
          <p className="min-w-0 text-[13px] leading-5 text-zinc-500">
            No AI apps connected yet. Follow the <a href="/setup" className="font-medium text-zinc-950 underline decoration-zinc-300 underline-offset-4 outline-none hover:decoration-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900">setup guide</a> to add ChatGPT or Claude.
          </p>
        </div>
      )}
    </section>
  );
}

function MemberActions({ member }: { member: TeamMemberView }) {
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  const base = `member-${member.id.replace(/[^a-z0-9_-]/gi, "")}`;
  const isAdmin = member.role === "admin";
  const isActive = member.status === "active";
  return (
    <>
      <form id={`${base}-reset`} method="POST" action="/admin/users/reset-link" hidden>
        <Hidden name="targetUserId" value={member.id} />
      </form>
      <form id={`${base}-role`} method="POST" action="/admin/users/update" hidden>
        <Hidden name="targetUserId" value={member.id} />
        <Hidden name="role" value={isAdmin ? "member" : "admin"} />
      </form>
      <form id={`${base}-enable`} method="POST" action="/admin/users/update" hidden>
        <Hidden name="targetUserId" value={member.id} />
        <Hidden name="status" value="active" />
      </form>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Actions for ${member.email}`}>
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="truncate text-xs font-normal text-zinc-500">{member.email}</DropdownMenuLabel>
          <DropdownMenuItem
            onSelect={() => {
              toast.loading("Generating reset link...");
              submitFormById(`${base}-reset`);
            }}
          >
            <KeyRound />
            Generate 30-min reset link
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              toast.loading(isAdmin ? "Demoting to member..." : "Making admin...");
              submitFormById(`${base}-role`);
            }}
          >
            {isAdmin ? <ShieldOff /> : <Shield />}
            {isAdmin ? "Demote to member" : "Make admin"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {isActive ? (
            <DropdownMenuItem variant="destructive" onSelect={() => setConfirmOpen(true)}>
              <UserX />
              Disable access
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem
              onSelect={() => {
                toast.loading("Re-enabling access...");
                submitFormById(`${base}-enable`);
              }}
            >
              <UserCheck />
              Re-enable access
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent className="sm:max-w-[440px]">
          <DialogHeader>
            <div className="mb-2 inline-flex size-10 items-center justify-center rounded-full bg-red-50 text-red-600">
              <UserX className="size-[18px]" />
            </div>
            <DialogTitle>Disable {member.name || member.email}?</DialogTitle>
            <DialogDescription>
              <span className="font-mono text-[12.5px] text-zinc-700">{member.email}</span> loses access right away. All their sessions, API tokens, and OAuth grants are revoked. You can
              re-enable them later.
            </DialogDescription>
          </DialogHeader>
          <PostForm action="/admin/users/update">
            <Hidden name="targetUserId" value={member.id} />
            <Hidden name="status" value="disabled" />
            <DialogFooter className="mt-2">
              <DialogClose asChild>
                <Button type="button" variant="outline">
                  Cancel
                </Button>
              </DialogClose>
              <SubmitButton variant="destructive">Disable access</SubmitButton>
            </DialogFooter>
          </PostForm>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AdoptionSummary({ adoption }: { adoption: TeamAdoptionView }) {
  const pct = adoption.totalActiveMembers > 0 ? Math.round((adoption.activeThisWeek / adoption.totalActiveMembers) * 100) : 0;
  return (
    <div className="mt-6 grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div className="min-w-0 overflow-hidden rounded-xl border bg-white p-4 shadow-xs">
        <p className="text-xs font-medium text-zinc-500">Active in 7 days</p>
        <p className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">
          {adoption.activeThisWeek}
          <span className="ml-1 text-base font-medium text-zinc-400">of {adoption.totalActiveMembers}</span>
        </p>
        <div role="img" aria-label={`${pct}% of teammates active in 7 days`} className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-100">
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
        </div>
      </div>
      <div className="min-w-0 overflow-hidden rounded-xl border bg-white p-4 shadow-xs">
        <p className="text-xs font-medium text-zinc-500">Connected a personal tool</p>
        <p className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">
          {adoption.connectedMembers}
          <span className="ml-1 text-base font-medium text-zinc-400">of {adoption.totalActiveMembers}</span>
        </p>
        <p className="mt-3 text-[12.5px] text-zinc-500">First personal connection milestone.</p>
      </div>
      <div className="min-w-0 overflow-hidden rounded-xl border bg-white p-4 shadow-xs">
        <p className="text-xs font-medium text-zinc-500">Ran first AI brief</p>
        <p className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">
          {adoption.firstBriefMembers}
          <span className="ml-1 text-base font-medium text-zinc-400">of {adoption.totalActiveMembers}</span>
        </p>
        <p className="mt-3 text-[12.5px] text-zinc-500">Tracked separately from sign-ins and raw calls.</p>
      </div>
      <div className="min-w-0 overflow-hidden rounded-xl border bg-white p-4 shadow-xs">
        <p className="text-xs font-medium text-zinc-500">Successful actions in 7 days</p>
        <p className="mt-1 text-[26px] leading-8 font-semibold tracking-[-0.03em] text-zinc-950 tabular-nums">{adoption.weeklyToolCalls.toLocaleString()}</p>
        <p className="mt-3 text-[12.5px] text-zinc-500">Includes sign-ins, account changes and AI tool calls.</p>
      </div>
    </div>
  );
}

function TeamSection({ team, adoption }: { team: TeamMemberView[]; adoption: TeamAdoptionView | null }) {
  const [role, setRole] = React.useState<"member" | "admin">("member");
  return (
    <>
      {adoption && <AdoptionSummary adoption={adoption} />}
      <section className="mt-8 min-w-0">
        <div className="mb-2.5 flex min-w-0 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
          <h2 className="inline-flex items-baseline gap-2 text-sm leading-5 font-semibold text-zinc-950">
            Members
            <span className="font-normal text-zinc-400 tabular-nums">{team.length}</span>
          </h2>
          <span className="min-w-0 text-[13px] text-zinc-500">Disabling a teammate signs them out and removes their tokens and AI apps.</span>
        </div>
        <div className="min-w-0 overflow-hidden rounded-xl border bg-white shadow-xs">
          <PostForm action="/admin/users/invite-link" className="flex min-w-0 flex-wrap items-center gap-2 border-b border-zinc-100 px-4 py-3">
            <Mail className="hidden size-4 text-zinc-400 sm:block" />
            <Input type="email" name="email" placeholder="teammate@amaregroup.ph" required aria-label="Teammate email" className="h-8 min-w-0 flex-1 basis-52" />
            <Hidden name="role" value={role} />
            <Select value={role} onValueChange={(v) => setRole(v as "member" | "admin")}>
              <SelectTrigger size="sm" aria-label="Role" className="w-[112px]">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="end">
                <SelectItem value="member">Member</SelectItem>
                <SelectItem value="admin">Admin</SelectItem>
              </SelectContent>
            </Select>
            <SubmitButton size="sm">Generate invite link</SubmitButton>
          </PostForm>
          <ul className="divide-y divide-zinc-100 md:hidden">
            {team.map((u) => (
              <li key={`m-${u.id}`} className="flex min-w-0 items-start gap-2.5 px-4 py-3">
                <Avatar initials={u.initials} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate text-[13.5px] leading-[18px] font-medium text-zinc-950">{u.name || u.email.split("@")[0]}</span>
                    <RoleBadge role={u.role} />
                    <MemberStatusBadge status={u.status} />
                  </div>
                  <div className="truncate font-mono text-xs text-zinc-500">{u.email}</div>
                  <div className="mt-1 flex min-w-0 flex-wrap gap-x-3 text-xs text-zinc-500">
                    <span className="truncate">Last active {u.lastActiveLabel || "never"}</span>
                    <span className="tabular-nums">{(u.weeklyCalls ?? 0).toLocaleString()} actions in 7 days</span>
                  </div>
                </div>
                <div className="shrink-0">{u.isSelf ? <span className="pr-1 text-[13px] text-zinc-400">You</span> : <MemberActions member={u} />}</div>
              </li>
            ))}
          </ul>
          <table className="hidden w-full table-fixed border-collapse text-[13.5px] md:table">
            <thead>
              <tr className="border-b border-zinc-200 text-left text-xs text-zinc-500">
                <th className="px-4 py-2 font-medium">Member</th>
                <th className="w-[96px] px-3 py-2 font-medium">Role</th>
                <th className="w-[104px] px-3 py-2 font-medium">Status</th>
                <th className="w-[128px] px-3 py-2 font-medium">Last active</th>
                <th className="w-[96px] px-3 py-2 text-right font-medium">Actions in 7 days</th>
                <th className="w-[64px] px-3 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {team.map((u) => (
                <tr key={u.id}>
                  <td className="px-4 py-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <Avatar initials={u.initials} size={32} />
                      <div className="min-w-0">
                        <div className="truncate leading-[18px] font-medium text-zinc-950">{u.name || u.email.split("@")[0]}</div>
                        <div className="truncate font-mono text-xs text-zinc-500">{u.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">
                    <RoleBadge role={u.role} />
                  </td>
                  <td className="px-3 py-2.5">
                    <MemberStatusBadge status={u.status} />
                  </td>
                  <td className="px-3 py-2.5 text-[13px] text-zinc-600">
                    {u.lastActiveLabel && u.lastActivePh ? (
                      <PhTime label={u.lastActiveLabel} ph={u.lastActivePh} className="block truncate" />
                    ) : (
                      <span className="block truncate text-zinc-400">{u.lastActiveLabel || "Never"}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right font-mono text-[13px] text-zinc-700 tabular-nums">{(u.weeklyCalls ?? 0).toLocaleString()}</td>
                  <td className="px-3 py-2.5 text-right">{u.isSelf ? <span className="pr-1 text-[13px] text-zinc-400">You</span> : <MemberActions member={u} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2.5 text-[13px] text-zinc-500">Invite links work once, only for the @amaregroup.ph email you typed, and expire after 7 days. Send them on Pumble.</p>
      </section>
    </>
  );
}

function RoleBadge({ role }: { role: TeamMemberView["role"] }) {
  return role === "admin" ? (
    <Badge variant="outline">
      <Shield className="text-zinc-700" />
      Admin
    </Badge>
  ) : (
    <Badge variant="secondary">Member</Badge>
  );
}

function MemberStatusBadge({ status }: { status: TeamMemberView["status"] }) {
  return status === "active" ? (
    <Badge variant="success">
      <StatusDot tone="success" />
      Active
    </Badge>
  ) : (
    <Badge variant="destructive">
      <StatusDot tone="destructive" />
      Disabled
    </Badge>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function EndpointChip({ mcpUrl }: { mcpUrl: string }) {
  const { copied, copy } = useCopy(mcpUrl, "MCP URL");
  return (
    <div title="MCP endpoint" className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md border bg-white pr-0.5 pl-2.5 shadow-xs">
      <StatusDot tone="success" />
      <input
        id="connMcpUrl"
        type="text"
        readOnly
        spellCheck={false}
        value={mcpUrl}
        aria-label="MCP Endpoint URL"
        onFocus={(e) => e.currentTarget.select()}
        style={{ width: `${Math.min(Math.max(mcpUrl.length, 12), 48)}ch` }}
        className="h-6 max-w-full min-w-0 flex-1 bg-transparent font-mono text-xs text-zinc-600 outline-none focus:text-zinc-950"
      />
      <Button type="button" size="icon-sm" variant="ghost" onClick={copy} aria-label="Copy MCP URL">
        <CopyIcon copied={copied} />
      </Button>
    </div>
  );
}

function ScopeTabs({ data }: { data: ConnectionsData }) {
  if (data.user.role !== "admin") return <div className="mt-5 border-b border-zinc-200" />;
  const tabs = [
    { id: "personal", href: "/connections?scope=personal", label: "My connections" },
    { id: "workspace", href: "/connections?scope=workspace", label: "Team logins" },
    { id: "team", href: "/connections?scope=team", label: "Team", count: data.team?.length },
  ] as const;
  return (
    <nav aria-label="Connection scope" className="mt-5 flex min-w-0 gap-6 overflow-x-auto border-b border-zinc-200">
      {tabs.map((t) => {
        const active = data.activeTab === t.id;
        return (
          <a
            key={t.id}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "-mb-px inline-flex items-center gap-1.5 rounded-t-sm border-b-2 border-transparent py-2.5 text-[13.5px] whitespace-nowrap text-zinc-500 transition-colors outline-none hover:text-zinc-950 focus-visible:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-inset",
              active && "border-zinc-950 font-medium text-zinc-950",
            )}
          >
            {t.label}
            {"count" in t && t.count !== undefined && <span className="text-xs font-normal text-zinc-400 tabular-nums">{t.count}</span>}
          </a>
        );
      })}
    </nav>
  );
}

export function ConnectionsPage({ data }: { data: ConnectionsData }) {
  const [query, setQuery] = React.useState("");
  const [filter, setFilter] = React.useState<Filter>("all");

  React.useEffect(() => {
    if (data.flash) toast.success(data.flash, { id: "portal-flash" });
    consumeQueryParams(["flash", "error", "reveal"]);
  }, [data.flash, data.error]);

  const saved = data.services.filter((s) => s.state !== "missing");
  const needsCheck = (s: ServiceView) => Boolean(s.sync?.failedStatus || s.expiry?.expired);
  const attention = saved.filter(needsCheck);
  const working = saved.filter((s) => !needsCheck(s));
  const optional = data.services.filter((s) => s.state === "missing" && s.id !== "github_amare");
  const developerTools = data.services.filter((s) => s.state === "missing" && s.id === "github_amare");
  const q = query.trim().toLowerCase();
  const matches = (s: ServiceView) => !q || s.name.toLowerCase().includes(q) || s.id.replace(/_/g, " ").includes(q);
  const shownAttention = filter === "available" ? [] : attention.filter(matches);
  const shownWorking = filter === "available" ? [] : working.filter(matches);
  const shownOptional = filter === "connected" ? [] : optional.filter(matches);
  const shownDev = filter === "connected" ? [] : developerTools.filter(matches);
  const isTeam = data.activeTab === "team";
  const isPersonal = data.activeTab === "personal";

  const sub =
    data.activeTab === "workspace"
      ? `These logins update shared data for ${data.brand}. Changes here apply to everyone.`
      : isTeam
        ? "Invite teammates, send 1-time reset links, and see recent activity."
        : saved.length > 0
          ? "Team access lets you read shared information. Use your own login for private work and edits."
          : "Connect a tool to get started. All logins stay encrypted.";

  return (
    <>
      <AppHeader brand={data.brand} active="connections" user={data.user} mcpUrl={data.mcpUrl} />
      <main id="main" className="shell min-w-0">
        <section className="min-w-0 pt-10">
          <h1 className="text-2xl leading-8 font-semibold tracking-[-0.025em] text-zinc-950">{isTeam ? "Team" : isPersonal ? "Connections" : "Team logins"}</h1>
          <p className="mt-1 max-w-[70ch] text-sm leading-[22px] text-zinc-500">{sub}</p>
          <ScopeTabs data={data} />
          {data.error && (
            <Alert variant="destructive" className="mt-5">
              <CircleAlert />
              <AlertDescription>{data.error}</AlertDescription>
            </Alert>
          )}
          {data.reveal && <RevealCard reveal={data.reveal} />}
        </section>

        {isTeam ? (
          data.team ? (
            <TeamSection team={data.team} adoption={data.teamAdoption} />
          ) : null
        ) : (
          <>
            <Toolbar
              query={query}
              setQuery={setQuery}
              filter={filter}
              setFilter={setFilter}
              counts={{ all: data.services.length, connected: saved.length, available: optional.length + developerTools.length }}
            />
            <ServiceGroup
              title="Needs a check"
              hint="Test the login. If the sync still fails, contact your admin."
              services={shownAttention}
              data={data}
            />
            <ServiceGroup
              title={isPersonal ? "Your access" : "Saved team logins"}
              hint="The sync time shows when Zenith last checked for updates."
              services={shownWorking}
              data={data}
            />
            <ServiceGroup
              title={isPersonal ? "Optional logins" : "Add a team login"}
              hint={isPersonal ? "Connect the tools you want to use." : "Use an account approved for team use."}
              services={shownOptional}
              data={data}
              showUnlocks={isPersonal}
            />
            <DeveloperGroup services={shownDev} data={data} />
            {shownAttention.length === 0 && shownWorking.length === 0 && shownOptional.length === 0 && shownDev.length === 0 && (
              <div className="mt-8 flex flex-col items-center gap-2 rounded-xl border border-dashed border-zinc-300 px-6 py-10 text-center">
                <p className="text-sm font-medium text-zinc-950">{q ? `No services match "${query.trim()}"` : "Nothing here yet"}</p>
                <p className="text-[13px] text-zinc-500">Try another name or filter.</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="mt-2"
                  onClick={() => {
                    setQuery("");
                    setFilter("all");
                  }}
                >
                  Show all services
                </Button>
              </div>
            )}
            {isPersonal && <ConnectedAppsSection apps={data.connectedApps || []} />}
            {isPersonal && data.googleAvailability && (
              <section className="mt-8 min-w-0 rounded-xl border bg-white p-5 shadow-xs">
                <h2 className="text-sm font-semibold text-zinc-950">Google Gmail &amp; Drive availability</h2>
                <p className="mt-1 text-xs text-zinc-600">Gmail and Google Drive are tracked separately for your account. Disconnected accounts keep older records labeled as history only.</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {([["Gmail", data.googleAvailability.gmail], ["Google Drive", data.googleAvailability.drive]] as const).map(([label, slot]) => (
                    <div key={label} className="rounded-lg border border-zinc-200 bg-zinc-50/70 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-zinc-900">{label}</span>
                        <Badge variant={slot.status === "complete" ? "success" : slot.historicalOnly ? "warning" : "secondary"}>
                          {slot.status === "complete" ? "Live" : slot.historicalOnly ? "Older records only" : slot.status === "not_connected" ? "Not connected" : slot.status}
                        </Badge>
                      </div>
                      <p className="mt-1 text-zinc-600">
                        {slot.label ? `Last sync ${slot.label}${slot.ph ? ` (${slot.ph})` : ""}` : slot.historicalOnly ? "Disconnected. Older indexed records remain visible only to you." : "No personal sync recorded yet."}
                      </p>
                    </div>
                  ))}
                </div>
              </section>
            )}
            {isPersonal && (
              <section className="mt-6 min-w-0 rounded-xl border bg-white p-5 shadow-xs">
                <h2 className="text-sm font-semibold text-zinc-950">Personal data retention</h2>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-xs leading-5 text-zinc-600">
                  <li>Disconnecting a personal tool immediately deletes its encrypted login and verified account link and stops future syncing.</li>
                  <li>Previously synced personal items stay private to your account (never shown in Team shared views) and are not irreversibly wiped on disconnect.</li>
                  <li>System activity logs are pruned automatically after 30 days, change feed events after 60 days, and daily digest JSON snapshots after 14 days.</li>
                </ul>
              </section>
            )}
            {data.activeTab === "workspace" && data.user.role === "admin" && (
              <AdminSyncSupportSection history={data.syncHistory || []} />
            )}
          </>
        )}

        {isPersonal && <CodingAgentsCard data={data} />}

        <SiteFooter brand={data.brand} />
      </main>
    </>
  );
}

function AdminSyncSupportSection({ history }: { history: NonNullable<ConnectionsData["syncHistory"]> }) {
  const [checkingTools, setCheckingTools] = React.useState(false);
  type ToolCheckResult = {
    ok: boolean;
    checkedPh: string;
    toolsList: { ok: boolean; count: number };
    pageEvidence: { ok: boolean; target: string; historyCount: number; checksCount: number; generatedAtPh: string | null };
    incidentsResolved: { ok: boolean; count: number; shown: number; generatedAtPh: string | null };
    error?: string;
  };
  const [toolCheck, setToolCheck] = React.useState<ToolCheckResult | null>(null);
  const [toolErr, setToolErr] = React.useState<string | null>(null);
  const runToolsCheck = async () => {
    setCheckingTools(true);
    setToolErr(null);
    try {
      const res = await fetch("/admin/sync/check-tools", {
        method: "POST",
        credentials: "same-origin",
        headers: { Accept: "application/json" },
      });
      const json = (await res.json().catch(() => null)) as ToolCheckResult | null;
      if (!res.ok || !json) throw new Error(json?.error || `HTTP ${res.status}`);
      setToolCheck(json);
    } catch (e) {
      setToolErr(e instanceof Error ? e.message : "Check failed");
    } finally {
      setCheckingTools(false);
    }
  };
  const retrySources = ["pumble", "monday", "wordpress", "cms", "checkout", "klaviyo"] as const;
  return (
    <section className="mt-8 min-w-0 space-y-4 rounded-xl border bg-white p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-zinc-950">Sync support, safe retry &amp; AI tool check</h2>
          <p className="mt-1 text-xs text-zinc-600">Retry one shared source through the leased scheduler without affecting other sources, or run a read-only AI gateway smoke check.</p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={checkingTools} onClick={() => void runToolsCheck()}>
          {checkingTools ? "Checking AI tools..." : "Check AI tools"}
        </Button>
      </div>
      {toolErr && <p className="text-xs text-red-700">AI tool check error: {toolErr}</p>}
      {toolCheck && (
        <div className="rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-xs text-zinc-700">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={toolCheck.ok ? "success" : "destructive"}>{toolCheck.ok ? "All checks passed" : "Check failed"}</Badge>
            <span>Checked {toolCheck.checkedPh}</span>
          </div>
          <ul className="mt-2 space-y-1">
            <li>tools/list: {toolCheck.toolsList.ok ? "PASS" : "FAIL"} ({toolCheck.toolsList.count} tools)</li>
            <li>zenith_page_evidence ({toolCheck.pageEvidence.target}): {toolCheck.pageEvidence.ok ? "PASS" : "FAIL"} ({toolCheck.pageEvidence.historyCount} history rows, {toolCheck.pageEvidence.checksCount} browser checks)</li>
            <li>zenith_incidents (resolved): {toolCheck.incidentsResolved.ok ? "PASS" : "FAIL"} ({toolCheck.incidentsResolved.count} total, {toolCheck.incidentsResolved.shown} shown)</li>
          </ul>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="mr-1 text-xs font-medium text-zinc-600">Retry shared source:</span>
        {retrySources.map((src) => (
          <PostForm key={src} action="/admin/sync/retry">
            <Hidden name="source" value={src} />
            <SubmitButton size="xs" variant="outline">Retry {src}</SubmitButton>
          </PostForm>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-200 text-zinc-500">
              <th className="py-2 pr-3 font-medium">Source</th>
              <th className="py-2 pr-3 font-medium">Status</th>
              <th className="py-2 pr-3 font-medium">Trigger</th>
              <th className="py-2 pr-3 font-medium">Coverage</th>
              <th className="py-2 pr-3 font-medium">Finished (PH)</th>
              <th className="py-2 font-medium">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {history.length === 0 ? (
              <tr><td colSpan={6} className="py-4 text-center text-zinc-500">No sync history recorded yet. Runs appear automatically on the next scheduled tick or retry.</td></tr>
            ) : (
              history.map((h) => (
                <tr key={h.id}>
                  <td className="py-2 pr-3 font-medium text-zinc-900">{h.source}</td>
                  <td className="py-2 pr-3"><Badge variant={h.status === "complete" ? "success" : h.status === "error" ? "destructive" : "warning"}>{h.status}</Badge></td>
                  <td className="py-2 pr-3 text-zinc-600">{h.triggerKind}</td>
                  <td className="py-2 pr-3 tabular-nums text-zinc-600">{h.fetchedCount !== null ? `${h.fetchedCount}${h.expectedCount !== null ? ` / ${h.expectedCount}` : ""}` : "-"}</td>
                  <td className="py-2 pr-3 text-zinc-600" title={h.finishedPh}>{h.finishedLabel}</td>
                  <td className="max-w-[260px] truncate py-2 text-zinc-600" title={h.errorText || ""}>{h.errorText || `+${h.feedInserted} feed`}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
