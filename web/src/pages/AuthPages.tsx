import * as React from "react";
import { ArrowLeft, Check, CheckCircle2, ChevronDown, Clock, Lock, ShieldCheck } from "lucide-react";

import type { ConsentData, LoginData, ResetData, ResetExpiredData, SignupData } from "../../../src/auth/portalData";
import { Avatar } from "@/components/AppHeader";
import { BrandTile, ZenithMark, ZenithWordmark } from "@/components/BrandIcons";
import { Field, Hidden, PasswordInput, PostForm, SubmitButton } from "@/components/forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";

function AuthLayout({
  brand,
  title,
  sub,
  topRight,
  emblem,
  wide = false,
  after,
  children,
}: {
  brand: string;
  title: React.ReactNode;
  sub?: React.ReactNode;
  topRight?: React.ReactNode;
  emblem?: React.ReactNode;
  wide?: boolean;
  after?: React.ReactNode;
  children: React.ReactNode;
}) {
  const isZenith = brand.toLowerCase() === "zenith";
  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="flex items-center justify-between gap-3 px-5 py-4 text-[13px] sm:px-6">
        <a href="/setup" className="inline-flex min-h-8 items-center gap-1.5 rounded-md py-1 text-zinc-500 outline-none hover:text-zinc-950">
          <ArrowLeft className="size-3.5" />
          {brand} Cloud MCP
        </a>
        {topRight}
      </header>
      <main id="main" className={cn("mx-auto flex w-full flex-1 flex-col px-5 pt-[5vh] pb-12", wide ? "max-w-[460px]" : "max-w-[390px]")}>
        {emblem ?? (
          <a href="/setup" aria-label={`${brand} Cloud MCP home`} className="mx-auto mb-6 inline-flex rounded-md outline-none">
            {isZenith ? <ZenithWordmark height={26} /> : <ZenithMark size={40} />}
          </a>
        )}
        <h1 className="text-center text-[22px] leading-[30px] font-semibold tracking-[-0.025em] text-balance text-zinc-950">{title}</h1>
        {sub && <p className="mt-1.5 text-center text-sm leading-[21px] text-pretty text-zinc-500">{sub}</p>}
        <Card className="mt-6 gap-0 p-6 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.08)]">{children}</Card>
        {after}
      </main>
      <footer className="px-6 py-6 text-center text-xs text-zinc-400">All times shown in Philippine time (Asia/Manila, GMT+8)</footer>
    </div>
  );
}

function ErrorAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <Alert variant="destructive" className="mb-5">
      <AlertDescription className="col-start-1 col-span-2">{message}</AlertDescription>
    </Alert>
  );
}

function AltLink({ children }: { children: React.ReactNode }) {
  return <p className="mt-5 text-center text-[13px] text-zinc-500 [&_a]:inline-flex [&_a]:min-h-7 [&_a]:items-center [&_a]:font-medium [&_a]:text-zinc-950 [&_a]:underline-offset-4 hover:[&_a]:underline">{children}</p>;
}

export function LoginPage({ data }: { data: LoginData }) {
  const nextQ = encodeURIComponent(data.next);
  return (
    <AuthLayout
      brand={data.brand}
      title={`Sign in to ${data.brand} Cloud MCP`}
      sub={
        <>
          Use your <span className="font-mono text-[13px] text-zinc-950">@{data.firstDomain}</span> email. First time? Ask an admin for an invite link.
        </>
      }
      topRight={
        <a href={`/signup?next=${nextQ}`} className="inline-flex min-h-8 items-center rounded-md px-2 text-zinc-500 hover:text-zinc-950">
          Create account
        </a>
      }
      after={
        <>
          <AltLink>
            Have an invite? <a href={`/signup?next=${nextQ}`}>Create account</a>
          </AltLink>
          <p className="mt-1.5 text-center text-[13px] text-zinc-400">Forgot your password? Ask a Zenith admin on Pumble for a 1-time reset link.</p>
        </>
      }
    >
      <ErrorAlert message={data.error} />
      {data.info && (
        <Alert variant="success" className="mb-5">
          <CheckCircle2 />
          <AlertDescription>{data.info}</AlertDescription>
        </Alert>
      )}
      <PostForm action="/login" className="grid gap-4">
        <Hidden name="next" value={data.next} />
        <Field label="Work email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" required autoFocus defaultValue={data.email} placeholder={`you@${data.firstDomain}`} />
        </Field>
        <Field label="Password" htmlFor="password">
          <PasswordInput id="password" name="password" autoComplete="current-password" required />
        </Field>
        <SubmitButton size="lg" className="mt-1 w-full">
          Sign in
        </SubmitButton>
      </PostForm>
    </AuthLayout>
  );
}

export function SignupPage({ data }: { data: SignupData }) {
  const nextQ = encodeURIComponent(data.next);
  return (
    <AuthLayout
      brand={data.brand}
      title={`Create your ${data.brand} account`}
      sub={
        data.invitedMode ? (
          <>
            Your admin invited <span className="font-medium text-zinc-950">{data.email}</span>. Choose a password to finish setup.
          </>
        ) : (
          <>Company accounts use verified @{data.firstDomain} invites so your private inbox and DMs stay yours.</>
        )
      }
      topRight={
        <a href={`/login?next=${nextQ}`} className="inline-flex min-h-8 items-center rounded-md px-2 text-zinc-500 hover:text-zinc-950">
          Sign in
        </a>
      }
      after={
        <AltLink>
          Already have one? <a href={`/login?next=${nextQ}`}>Sign in</a>
        </AltLink>
      }
    >
      {data.invitedMode && (
        <Alert variant="success" className="mb-5">
          <ShieldCheck />
          <AlertDescription>
            <span className="font-medium">Invite verified.</span> Your email is locked to this invite.
          </AlertDescription>
        </Alert>
      )}
      <ErrorAlert message={data.error} />
      <PostForm action="/signup" className="grid gap-4">
        <Hidden name="next" value={data.next} />
        {data.inviteToken && <Hidden name="inviteToken" value={data.inviteToken} />}
        <Field label="Full name" htmlFor="name">
          <Input id="name" name="name" type="text" autoComplete="name" required autoFocus defaultValue={data.name} placeholder="Your name" />
        </Field>
        <Field label="Work email" htmlFor="email" hint={`Must end with @${data.firstDomain}.`}>
          <Input id="email" name="email" type="email" autoComplete="email" required defaultValue={data.email} readOnly={data.invitedMode} placeholder={`you@${data.firstDomain}`} />
        </Field>
        <Field label="Password" htmlFor="password" hint="Minimum 10 characters.">
          <PasswordInput id="password" name="password" autoComplete="new-password" minLength={10} required />
        </Field>
        {data.requireInvite && !data.invitedMode && (
          <Field label="Team invite code" htmlFor="inviteCode" hint="Ask a Zenith admin on Pumble for your personal invite link.">
            <Input id="inviteCode" name="inviteCode" type="text" placeholder="Paste your invite code" />
          </Field>
        )}
        <SubmitButton size="lg" className="mt-1 w-full">
          Create account
        </SubmitButton>
      </PostForm>
    </AuthLayout>
  );
}

export function ResetPasswordPage({ data }: { data: ResetData }) {
  return (
    <AuthLayout
      brand={data.brand}
      title="Set a new password"
      sub={
        <>
          Resetting <span className="font-mono text-[13px] text-zinc-950">{data.email}</span>
        </>
      }
    >
      {data.expiresPh && (
        <Alert className="mb-5">
          <Clock />
          <AlertDescription>Link valid until {data.expiresPh}.</AlertDescription>
        </Alert>
      )}
      <ErrorAlert message={data.error} />
      <PostForm action="/reset-password" className="grid gap-4">
        <Hidden name="token" value={data.token} />
        <Field label="New password" htmlFor="password" hint="Minimum 10 characters. Updating your password signs out older sessions and API tokens.">
          <PasswordInput id="password" name="password" autoComplete="new-password" minLength={10} required autoFocus />
        </Field>
        <div className="mt-1 grid gap-2">
          <SubmitButton size="lg" className="w-full">
            Update password
          </SubmitButton>
          <Button asChild variant="ghost" className="w-full">
            <a href="/login">Cancel</a>
          </Button>
        </div>
      </PostForm>
    </AuthLayout>
  );
}

export function ResetExpiredPage({ data }: { data: ResetExpiredData }) {
  return (
    <AuthLayout
      brand={data.brand}
      emblem={
        <div aria-hidden="true" className="mx-auto mb-5 flex size-11 items-center justify-center rounded-xl border bg-white text-zinc-500 shadow-xs">
          <Clock className="size-5" />
        </div>
      }
      title="This reset link expired"
      sub="Password reset links work once and expire after 30 minutes."
    >
      <div className="grid gap-3">
        <p className="text-center text-[13px] leading-5 text-zinc-500">
          Ask {data.adminContact} on Pumble for a fresh link, then open it within 30 minutes.
        </p>
        <Button asChild size="lg" className="w-full">
          <a href="/login">Back to sign in</a>
        </Button>
        <Button asChild variant="ghost" className="w-full">
          <a href="/setup">Open setup guide</a>
        </Button>
      </div>
    </AuthLayout>
  );
}

type AccessMode = "full" | "readonly" | "custom";

const SCOPE_LABELS: Record<string, string> = {
  "mcp:full": "Everything below",
  "mcp:read": "Read all team tools",
  "mcp:write": "Post and update in all team tools",
  "pumble:read": "Read Pumble channels",
  "pumble:write": "Post in Pumble as you",
  "monday:read": "Read Monday boards",
  "monday:write": "Update Monday items as you",
  "wordpress:read": "Read WordPress pages",
  "wordpress:write": "Edit WordPress pages as you",
  "checkout:read": "Read Checkout pages and offers",
  "checkout:write": "Edit Checkout offers as you",
  "amare:read": "Read Amare Work chats",
  "amare:write": "Send Amare Work messages as you",
  "cms:read": "Read Zenith CMS pages",
  "cms:write": "Edit Zenith CMS pages as you",
  "composio:full": "Use your other connected apps",
  "browser:full": "Use the cloud browser",
  "sync:run": "Start a data sync",
  offline_access: "Stay connected without signing in again",
};

function scopeLabel(scope: string): string {
  return SCOPE_LABELS[scope] || scope.replace(/[:_]/g, " ");
}

function ChoiceCard({ value, title, hint, children }: { value: AccessMode; title: string; hint?: React.ReactNode; children: React.ReactNode }) {
  const id = `access-${value}`;
  return (
    <label
      htmlFor={id}
      className="flex min-w-0 cursor-pointer items-start gap-3 rounded-lg border border-zinc-200 bg-white px-3.5 py-3 transition-colors hover:border-zinc-300 has-[[data-state=checked]]:border-zinc-900 has-[[data-state=checked]]:shadow-[0_0_0_1px_#18181b] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-zinc-900 has-[:focus-visible]:ring-offset-1"
    >
      <RadioGroupItem value={value} id={id} className="mt-0.5" />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm leading-5 font-medium text-zinc-950">
          {title}
          {hint}
        </span>
        <span className="text-[13px] leading-5 text-zinc-500">{children}</span>
      </span>
    </label>
  );
}

export function ConsentPage({ data }: { data: ConsentData }) {
  const [mode, setMode] = React.useState<AccessMode>("full");
  const [scopes, setScopes] = React.useState<Set<string>>(() => new Set(data.chosenScopes));
  const [advancedOpen, setAdvancedOpen] = React.useState(false);

  const toggleScope = (s: string, on: boolean) => {
    setScopes((prev) => {
      const next = new Set(prev);
      if (on) next.add(s);
      else next.delete(s);
      return next;
    });
    setMode("custom");
  };

  return (
    <AuthLayout
      brand={data.brand}
      wide
      emblem={
        <div aria-hidden="true" className="mb-6 flex items-center justify-center">
          <BrandTile id={data.clientIcon} size={44} fallbackLabel={data.clientName} className="shadow-xs" />
          <span className="relative mx-1.5 h-px w-16 bg-[repeating-linear-gradient(90deg,#d4d4d8_0_4px,transparent_4px_8px)]">
            <span className="absolute top-1/2 left-1/2 inline-flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-white text-emerald-600 shadow-xs">
              <Check className="size-3" strokeWidth={3} />
            </span>
          </span>
          <ZenithMark size={44} className="rounded-[10px] shadow-xs" />
        </div>
      }
      title={`Let ${data.clientName} use ${data.brand} Cloud?`}
      sub={`Pick how much ${data.clientName} can do. You can change this later.`}
    >
      <div className="flex min-w-0 items-center gap-3 rounded-lg border border-zinc-200 bg-zinc-50/70 px-3 py-2.5">
        <Avatar initials={data.user.initials} size={32} />
        <div className="min-w-0 flex-1">
          <p className="text-xs leading-4 text-zinc-500">Signed in as</p>
          <p className="text-[13.5px] font-medium [overflow-wrap:anywhere] text-zinc-950">{data.user.email}</p>
        </div>
        <Badge variant="success">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-emerald-500" />
          Verified
        </Badge>
      </div>

      <PostForm action="/authorize/decision" className="mt-5 grid min-w-0 gap-4">
        <Hidden name="handle" value={data.handle} />
        <Hidden name="accessMode" value={mode} />
        {[...scopes].map((s) => (
          <Hidden key={s} name="scope" value={s} />
        ))}

        <Label className="text-[13px]">What can {data.clientName} do?</Label>
        <RadioGroup value={mode} onValueChange={(v) => setMode(v as AccessMode)} aria-label="Access level" className="min-w-0 gap-2.5">
          <ChoiceCard value="full" title="Read and help" hint={<Badge variant="outline" className="font-normal">Recommended</Badge>}>
            Reads team tools and, when you ask, posts or updates items as you.
          </ChoiceCard>
          <ChoiceCard value="readonly" title="Look only">
            Reads information, never posts or changes anything.
          </ChoiceCard>

          <Collapsible open={advancedOpen || mode === "custom"} onOpenChange={setAdvancedOpen} className="min-w-0">
            <CollapsibleTrigger className="inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-md text-[13px] font-medium text-zinc-500 outline-none hover:text-zinc-950 focus-visible:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-1">
              Advanced (for developers)
              <ChevronDown className={cn("size-3.5 transition-transform duration-200", (advancedOpen || mode === "custom") && "rotate-180")} />
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="mt-2 min-w-0 rounded-lg border border-zinc-200 bg-zinc-50/70 p-3">
                <label htmlFor="access-custom" className="flex cursor-pointer items-center gap-2.5 text-[13px] font-medium text-zinc-950">
                  <RadioGroupItem value="custom" id="access-custom" />
                  Pick exact permissions
                </label>
                <p className="mt-1.5 text-xs leading-[18px] text-zinc-500">Leaving everything unchecked falls back to Look only.</p>
                <div className="mt-3 grid min-w-0 grid-cols-1 gap-1.5 min-[420px]:grid-cols-2">
                  {data.allScopes.map((s) => {
                    const id = `scope-${s.replace(/[^a-z0-9]+/gi, "-")}`;
                    return (
                      <label
                        key={s}
                        htmlFor={id}
                        className="flex min-w-0 cursor-pointer items-start gap-2 rounded-md border border-zinc-200 bg-white px-2 py-1.5 transition-colors hover:border-zinc-300 has-[[data-state=checked]]:border-zinc-300"
                      >
                        <Checkbox id={id} checked={scopes.has(s)} onCheckedChange={(c) => toggleScope(s, c === true)} className="mt-0.5" />
                        <span className="flex min-w-0 flex-col">
                          <span className="text-xs leading-4 text-zinc-900">{scopeLabel(s)}</span>
                          <span className="truncate font-mono text-[10.5px] leading-4 text-zinc-400">{s}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="mt-3 flex min-w-0 items-center gap-1.5 text-[11.5px] text-zinc-500">
                  <Lock className="size-3 shrink-0" />
                  <span className="min-w-0 truncate">
                    Sends you back to <span className="font-mono text-zinc-700">{data.redirectHost}</span>
                  </span>
                </p>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </RadioGroup>

        <div className="flex gap-2 pt-1">
          <SubmitButton name="decision" value="deny" variant="outline" size="lg" className="flex-1">
            Don't allow
          </SubmitButton>
          <SubmitButton name="decision" value="approve" size="lg" className="flex-[2]">
            Allow
          </SubmitButton>
        </div>
        <p className="text-center text-[12.5px] leading-5 text-pretty text-zinc-500">
          You'll go right back to {data.clientName}. You can remove access anytime on Connections.
        </p>
      </PostForm>
    </AuthLayout>
  );
}
