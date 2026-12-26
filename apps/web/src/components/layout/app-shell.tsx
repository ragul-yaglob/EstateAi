"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Building2,
  ChevronRight,
  LogOut,
  Menu,
  ShieldCheck,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CONSOLE_NAV_GROUPS } from "@/components/layout/navigation";
import { NotificationsMenu } from "@/components/layout/notifications-menu";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export interface ConsoleUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  companyId: string | null;
  companyName: string | null;
  companySlug: string | null;
}

interface AppShellProps {
  user: ConsoleUser;
  permissions: readonly string[];
  children: React.ReactNode;
}

export function AppShell({ user, permissions, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [loggingOut, setLoggingOut] = React.useState(false);

  const visibleGroups = CONSOLE_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) => !item.requiredPermission || permissions.includes(item.requiredPermission)
    ),
  })).filter((group) => group.items.length > 0);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/v1/auth/logout", { method: "POST" });
      router.push("/login");
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-200">
      <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
        <Link href="/console" className="flex items-center gap-2.5 focus-visible:outline-none">
          <div className="flex h-7 w-7 items-center justify-center rounded bg-blue-700 text-xs font-bold text-white">
            EA
          </div>
          <div className="leading-tight">
            <span className="block text-sm font-semibold tracking-tight text-white">
              EstateAI
            </span>
            <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Automation Console
            </span>
          </div>
        </Link>
        <button
          type="button"
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <Building2 className="h-3.5 w-3.5 shrink-0 text-slate-400" aria-hidden="true" />
          <span className="truncate font-medium text-white">
            {user.companyName ?? "Platform Scope"}
          </span>
        </div>
        {user.companySlug && (
          <p className="mt-0.5 truncate pl-5 font-mono text-[11px] text-slate-400">
            {user.companySlug}
          </p>
        )}
      </div>

      <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {visibleGroups.map((group) => (
          <div key={group.title}>
            <p className="px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              {group.title}
            </p>
            <ul className="mt-1.5 space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const isActive =
                  item.href === "/console"
                    ? pathname === "/console"
                    : pathname.startsWith(item.href);

                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={cn(
                        "flex items-center justify-between rounded px-2.5 py-2 text-xs font-medium transition-colors",
                        isActive
                          ? "bg-blue-700 text-white"
                          : "text-slate-300 hover:bg-slate-800 hover:text-white"
                      )}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                        {item.label}
                      </span>
                      {isActive && <ChevronRight className="h-3.5 w-3.5 opacity-80" />}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="border-t border-slate-800 p-3">
        <div className="rounded border border-slate-800 bg-slate-950/50 px-3 py-2.5">
          <div className="flex items-center gap-2 text-[11px] font-medium text-slate-300">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            <span>Stage 7: Unified Workflow Builder</span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Visual DAG automation, approval gates, dry-run & reconciliation.
          </p>
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-canvas">
      {/* Desktop Sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-slate-800 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
          />
          <aside className="relative z-10 w-64 max-w-[80vw]">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 lg:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="shrink-0 rounded border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
              aria-label="Open navigation"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="hidden min-w-0 items-center gap-2 text-xs text-slate-500 md:flex">
              <span className="truncate font-medium text-slate-700">
                {user.companyName ?? "EstateAI Platform"}
              </span>
              <span className="shrink-0">/</span>
              <span className="truncate font-mono text-[11px] text-slate-500">
                {pathname}
              </span>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            {permissions.includes("notifications:read") && <NotificationsMenu />}
            <div className="hidden text-right sm:block">
              <p className="text-xs font-medium text-slate-900">{user.fullName}</p>
              <p className="text-[11px] text-slate-500">{user.email}</p>
            </div>
            <Badge variant="info">{user.role}</Badge>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              loading={loggingOut}
              onClick={handleLogout}
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-4 py-6 lg:px-8">
          {children}
        </main>
      </div>
    </div>
  );
}
