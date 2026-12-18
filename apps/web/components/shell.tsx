"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Activity, Database, Stethoscope, Lock } from "lucide-react";
import { api } from "@/lib/api/client";
import type { ReactNode } from "react";

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { data: session } = useQuery({
    queryKey: ["session"],
    queryFn: api.getSession,
  });

  const navItems = [
    { href: "/", label: "Datasets", icon: Database, active: pathname === "/" || pathname.startsWith("/dataset") || pathname.startsWith("/version") },
    { href: "/runs", label: "Runs", icon: Activity, active: pathname.startsWith("/run") },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight text-slate-900">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-600 text-white">
                <Stethoscope className="h-4 w-4" aria-hidden="true" />
              </span>
              <span>DataDoctor</span>
            </Link>
            <nav aria-label="Primary" className="flex items-center gap-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                      item.active
                        ? "bg-slate-100 text-slate-900"
                        : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <div className="flex items-center gap-3 text-xs text-slate-600">
            {session && (
              <span
                className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium"
                title={`Workspace ID: ${session.workspace_id}`}
              >
                <Lock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                {session.mode === "public"
                  ? "Private session"
                  : session.mode === "demo"
                  ? "Sample workspace"
                  : session.mode === "local"
                  ? "Local workspace"
                  : session.workspace_name}
              </span>
            )}
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">{children}</main>
      <footer className="border-t border-slate-200 bg-white py-3 text-xs text-slate-500">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 sm:px-6">
          <span>Uploads are immutable. Previews never publish until explicitly approved.</span>
          <span className="tabular-nums">Engine v{session?.engine_version || "0.1.0"}</span>
        </div>
      </footer>
    </div>
  );
}
