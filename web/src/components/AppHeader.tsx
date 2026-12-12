import { Activity, BookOpen, Copy, Gauge, Globe, LogIn, LogOut, Menu, Plug, Share2, Sparkles, UserPlus, Users } from "lucide-react";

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

type ActivePage = "setup" | "monitor" | "site-health" | "page-speed" | "migration" | "benchmarks" | "connections";

const FOCUS = "focus-visible:ring-[3px] focus-visible:ring-zinc-400/40";

const NAV = [
  { href: "/setup", page: "setup", label: "Start", icon: BookOpen },
  { href: "/benchmarks", page: "benchmarks", label: "AI benchmarks", icon: Sparkles },
  { href: "/monitor", page: "monitor", label: "Team Monitor", icon: Activity },
  { href: "/site-health", page: "site-health", label: "Website Health", icon: Globe },
  { href: "/page-speed", page: "page-speed", label: "Page Speed", icon: Gauge },
  { href: "/page-speed?view=migration", page: "migration", label: "Migration", icon: Share2 },
] as const;

function NavLink({ href, active, children, className }: { href: string; active?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex min-h-[36px] shrink-0 items-center rounded-md px-2.5 text-[13.5px] whitespace-nowrap text-zinc-600 transition-colors outline-none hover:text-zinc-950 focus-visible:bg-zinc-100 focus-visible:text-zinc-950 focus-visible:ring-2 focus-visible:ring-zinc-900",
        active && "font-medium text-zinc-950",
        className,
      )}
    >
      {children}
    </a>
  );
}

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

function MenuLinks({ active }: { active: ActivePage }) {
  return (
    <>
      {NAV.map(({ href, page, label, icon: Icon }) => (
        <DropdownMenuItem key={page} asChild>
          <a href={href} aria-current={active === page ? "page" : undefined} className="min-h-[36px]">
            <Icon />
            {label}
          </a>
        </DropdownMenuItem>
      ))}
    </>
  );
}

function AccountMenu({ user, active, mcpUrl }: { user: PortalUser; active: ActivePage; mcpUrl: string }) {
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
          <MenuLinks active={active} />
          <DropdownMenuItem asChild>
            <a href="/my-work">
              <Activity />
              My work
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <a href="/connections" aria-current={active === "connections" ? "page" : undefined}>
              <Plug />
              My connections
            </a>
          </DropdownMenuItem>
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

function GuestMenu({ active }: { active: ActivePage }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Open menu" className={cn("ml-0.5 text-zinc-700 md:hidden", FOCUS)}>
          <Menu />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuGroup>
          <MenuLinks active={active} />
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <a href="/login">
            <LogIn />
            Sign in
          </a>
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <a href="/signup">
            <UserPlus />
            Create account
          </a>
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

        <nav aria-label="Primary" className="flex min-w-0 items-center gap-0.5">
          {NAV.map(({ href, page, label }) => (
            <NavLink key={page} href={href} active={effectiveActive === page} className="hidden lg:inline-flex">
              {label}
            </NavLink>
          ))}
          {user ? (
            <>
              <NavLink href="/monitor" active={active === "monitor"} className="lg:hidden">
                Monitor
              </NavLink>
              <NavLink href="/site-health" active={active === "site-health"} className="lg:hidden">
                Website
              </NavLink>
              <NavLink href="/page-speed" active={effectiveActive === "page-speed"} className="hidden sm:inline-flex lg:hidden">
                Speed
              </NavLink>
              <NavLink href="/page-speed?view=migration" active={effectiveActive === "migration"} className="hidden sm:inline-flex lg:hidden">
                Migration
              </NavLink>
              <NavLink href="/connections" active={active === "connections"} className="hidden md:inline-flex">
                Connected apps
              </NavLink>
              <span aria-hidden="true" className="mx-2 hidden h-4 w-px bg-zinc-200 md:inline-block" />
              <form id="logoutForm" method="POST" action="/logout" hidden />
              <AccountMenu user={user} active={effectiveActive} mcpUrl={mcpUrl} />
            </>
          ) : (
            <>
              <span aria-hidden="true" className="mx-2 hidden h-4 w-px bg-zinc-200 md:inline-block" />
              <NavLink href="/login" className="hidden md:inline-flex">
                Sign in
              </NavLink>
              <Button asChild size="sm" className={cn("ml-1.5", FOCUS)}>
                <a href="/signup">Create account</a>
              </Button>
              <GuestMenu active={effectiveActive} />
            </>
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
