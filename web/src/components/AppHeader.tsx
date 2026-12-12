import { Activity, BarChart3, BookOpen, Copy, LogOut, Plug, Share2, Users } from "lucide-react";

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

function NavLink({ href, active, children, className }: { href: string; active?: boolean; children: React.ReactNode; className?: string }) {
  return (
    <a
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "inline-flex h-8 items-center rounded-md px-2.5 text-[13.5px] text-zinc-500 transition-colors outline-none hover:text-zinc-950",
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

export function AppHeader({ brand, active, user, mcpUrl }: { brand: string; active: "setup" | "monitor" | "benchmarks" | "connections"; user: PortalUser | null; mcpUrl: string }) {
  const isZenith = brand.toLowerCase() === "zenith";
  return (
    <header className="sticky top-0 z-40 border-b border-zinc-200/80 bg-white/90 backdrop-blur-md supports-[backdrop-filter]:bg-white/75">
      <div className="shell flex h-14 items-center justify-between gap-4">
        <a href="/setup" aria-label={`${brand} Cloud MCP`} className="inline-flex min-h-8 items-center rounded-md py-1 text-[13.5px] outline-none">
          {isZenith ? (
            <span className="inline-flex items-center gap-2.5">
              <ZenithWordmark height={20} />
              <span aria-hidden="true" className="hidden h-3.5 w-px bg-zinc-300 min-[480px]:inline-block" />
              <span className="hidden text-zinc-500 min-[480px]:inline">Cloud MCP</span>
            </span>
          ) : (
            <BrandLockup brand={brand} />
          )}
        </a>

        <nav aria-label="Primary" className="flex items-center gap-0.5">
          <NavLink href="/setup" active={active === "setup"} className="hidden sm:inline-flex">
            Overview
          </NavLink>
          {user && (
            <NavLink href="/monitor" active={active === "monitor"}>
              Monitor
            </NavLink>
          )}
          <NavLink href="/benchmarks" active={active === "benchmarks"} className={user ? "hidden sm:inline-flex" : undefined}>
            Benchmarks
          </NavLink>
          {user ? (
            <>
              <NavLink href="/connections" active={active === "connections"}>
                Connections
              </NavLink>
              <span aria-hidden="true" className="mx-2 hidden h-4 w-px bg-zinc-200 sm:inline-block" />
              <form id="logoutForm" method="POST" action="/logout" hidden />
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    aria-label={`Account menu for ${user.email}`}
                    className="ml-1 inline-flex cursor-pointer items-center rounded-full outline-none transition-shadow hover:ring-4 hover:ring-zinc-100 sm:ml-0"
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
                        <Badge variant={user.role === "admin" ? "warning" : "secondary"} className="px-1 py-0 text-[11px] leading-4">
                          {user.role === "admin" ? "Admin" : "Member"}
                        </Badge>
                      </span>
                      <span className="truncate font-mono text-[11.5px] font-normal text-zinc-500">{user.email}</span>
                    </span>
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuGroup>
                    <DropdownMenuItem asChild>
                      <a href="/monitor">
                        <Activity />
                        Live monitor
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <a href="/connections">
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
                    <DropdownMenuItem asChild>
                      <a href="/setup">
                        <BookOpen />
                        Setup guide
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild>
                      <a href="/benchmarks">
                        <BarChart3 />
                        Benchmarks
                      </a>
                    </DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => void copyText(mcpUrl, "MCP URL")}>
                      <Copy />
                      Copy MCP URL
                    </DropdownMenuItem>
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => submitFormById("logoutForm")}>
                    <LogOut />
                    Sign out
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          ) : (
            <>
              <NavLink href="/login" className="hidden sm:inline-flex">
                Sign in
              </NavLink>
              <Button asChild size="sm" className="ml-1.5">
                <a href="/signup">Create account</a>
              </Button>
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
