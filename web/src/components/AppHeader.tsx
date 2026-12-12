import { Activity, BookOpen, Check, ChevronDown, Copy, Gauge, Globe, LogIn, LogOut, UserRound, Plug, Share2, Sparkles, UserPlus, Users } from "lucide-react";

import type { PortalUser } from "../../../src/auth/portalData";
import { BrandLockup, ZenithWordmark } from "@/components/BrandIcons";
import { submitFormById } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { copyText } from "@/lib/copy";
import { cn } from "@/lib/utils";

type ActivePage = "my-work" | "setup" | "monitor" | "site-health" | "page-speed" | "migration" | "benchmarks" | "connections";

const FOCUS = "focus-visible:ring-[3px] focus-visible:ring-zinc-400/40";

const NAV = [
  { group: "Team", page: "monitor", label: "Team Monitor", href: "/monitor", icon: Activity },
  { group: "Team", page: "my-work", label: "My work", href: "/my-work", icon: UserRound },
  { group: "Websites", page: "site-health", label: "Website Health", href: "/site-health", icon: Globe },
  { group: "Websites", page: "page-speed", label: "Page Speed", href: "/page-speed", icon: Gauge },
  { group: "Websites", page: "migration", label: "Migration", href: "/page-speed?view=migration", icon: Share2 },
  { group: "Tools", page: "setup", label: "Start", href: "/setup", icon: BookOpen },
  { group: "Tools", page: "benchmarks", label: "AI benchmarks", href: "/benchmarks", icon: Sparkles },
  { group: "Tools", page: "connections", label: "Connected apps", href: "/connections", icon: Plug },
] as const;

export function Avatar({ initials, size = 28, className }: { initials: string; size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("inline-flex shrink-0 items-center justify-center rounded-full border border-zinc-200 bg-zinc-100 font-semibold tracking-[0.02em] text-zinc-700", className)}
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.37)) }}
    >
      {initials}
    </span>
  );
}

function PageMenu({ active, signedIn }: { active: ActivePage; signedIn: boolean }) {
  const current = NAV.find(item => item.page === active);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="group min-w-0 gap-2 px-2.5 sm:px-3" aria-label={`Go to page, currently ${current?.label}`}>
          {current && <current.icon className="hidden text-zinc-500 sm:block" />}
          <span className="truncate">{current?.label}</span>
          <ChevronDown className="text-zinc-500 transition-transform group-data-[state=open]:rotate-180" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={10} className="w-60 p-1.5">
        {["Team", "Websites", "Tools"].map(group => (
          <DropdownMenuGroup key={group} aria-label={group} className="border-b border-zinc-100 pb-1 last:border-0 last:pb-0">
            <DropdownMenuLabel className="pt-2 text-xs text-zinc-500">{group}</DropdownMenuLabel>
            {NAV.filter(item => item.group === group && (signedIn || item.page !== "my-work" && item.page !== "connections"))
              .map(({ href, page, label, icon: Icon }) => (
                <DropdownMenuItem key={page} asChild>
                  <a href={href} aria-current={active === page ? "page" : undefined} className="min-h-10 aria-[current=page]:bg-zinc-100 aria-[current=page]:font-medium">
                    <Icon />
                    {label}
                    {active === page && <Check className="ml-auto" />}
                  </a>
                </DropdownMenuItem>
              ))}
          </DropdownMenuGroup>
        ))}
        {!signedIn && (
          <>
            <DropdownMenuItem asChild><a href="/login"><LogIn />Sign in</a></DropdownMenuItem>
            <DropdownMenuItem asChild><a href="/signup"><UserPlus />Create account</a></DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function AccountMenu({ user, mcpUrl }: { user: PortalUser; mcpUrl: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Account menu for ${user.email}`}
          className={cn("ml-1 inline-flex shrink-0 cursor-pointer items-center rounded-full outline-none transition-shadow hover:ring-4 hover:ring-zinc-100", FOCUS)}
        >
          <Avatar initials={user.initials} size={30} />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="flex items-start gap-2.5 py-2">
          <Avatar initials={user.initials} size={32} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-medium text-zinc-950">{user.name || user.email.split("@")[0]}</span>
              <Badge variant="secondary" className="px-1 py-0 text-[11px] leading-4">
                {user.role === "admin" ? "Admin" : "Member"}
              </Badge>
            </span>
            <span className="truncate font-mono text-[11.5px] font-normal text-zinc-500">{user.email}</span>
          </span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          {user.role === "admin" && (
            <>
              <DropdownMenuItem asChild>
                <a href="/connections?scope=workspace">
                  <Share2 />
                  Shared workspace
                </a>
              </DropdownMenuItem>
              <DropdownMenuItem asChild>
                <a href="/connections?scope=team">
                  <Users />
                  Team
                </a>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={() => void copyText(mcpUrl, "Zenith link")}>
            <Copy />
            Copy connector link
          </DropdownMenuItem>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => submitFormById("logoutForm")}>
          <LogOut />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AppHeader({ brand, active, user, mcpUrl }: { brand: string; active: ActivePage; user: PortalUser | null; mcpUrl: string }) {
  const isZenith = brand.toLowerCase() === "zenith";
  const isMigrationView =
    active === "page-speed" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("view") === "migration";
  const effectiveActive: ActivePage | "migration" = isMigrationView ? "migration" : active;
  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/90 backdrop-blur-md supports-[backdrop-filter]:bg-white/75">
      <div className="shell flex h-14 min-w-0 items-center justify-between gap-3">
        <a href="/setup" aria-label={`${brand} Cloud MCP`} className={cn("inline-flex min-h-8 min-w-0 shrink items-center rounded-md py-1 text-[13.5px] outline-none", FOCUS)}>
          {isZenith ? (
            <span className="inline-flex min-w-0 items-center gap-2.5">
              <ZenithWordmark height={20} />
              <span aria-hidden="true" className="hidden h-3.5 w-px bg-zinc-300 lg:inline-block" />
              <span className="hidden whitespace-nowrap text-zinc-500 lg:inline">Cloud MCP</span>
            </span>
          ) : (
            <BrandLockup brand={brand} />
          )}
        </a>

        <nav aria-label="Primary" className="flex min-w-0 items-center gap-2 sm:gap-3">
          <PageMenu active={effectiveActive} signedIn={Boolean(user)} />
          {user ? (
            <>
              <form id="logoutForm" method="POST" action="/logout" hidden />
              <AccountMenu user={user} mcpUrl={mcpUrl} />
            </>
          ) : (
            <Button asChild size="sm" className="shrink-0">
              <a href="/login">Sign in</a>
            </Button>
          )}
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter({ brand }: { brand: string }) {
  return (
    <footer className="mt-20 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 pt-6 pb-10 text-[12.5px] text-zinc-500">
      <BrandLockup brand={brand} height={14} />
      <span>All times shown in Philippine time (Asia/Manila, GMT+8)</span>
    </footer>
  );
}
