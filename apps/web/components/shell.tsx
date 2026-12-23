"use client";

import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  ChevronRight,
  Database,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sun,
  X,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useTheme } from "@/components/theme-provider";
import { DataDoctorLogo } from "@/components/ui/logo";
import { Kbd } from "@/components/ui/primitives";
import { CommandPalette } from "@/components/command-palette";
import { ChaosToClarityLoader } from "@/components/loading/chaos-to-clarity";

const INTRO_SEEN_KEY = "datadoctor-intro-seen";

function ShellInner({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { theme, toggleTheme } = useTheme();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [showLoader, setShowLoader] = useState(false);
  const [forceLoader, setForceLoader] = useState(false);

  const { data: session, isFetched: sessionFetched } = useQuery({
    queryKey: ["session"],
    queryFn: api.getSession,
  });

  const { data: listData } = useQuery({
    queryKey: ["datasets"],
    queryFn: api.listDatasets,
  });

  // Trigger signature loader once per browser session on mount
  useEffect(() => {
    try {
      const seen = window.sessionStorage.getItem(INTRO_SEEN_KEY);
      if (!seen) {
        setShowLoader(true);
      }
    } catch {
      // ignore
    }
  }, []);

  // Global Cmd+K / Ctrl+K command palette shortcut
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleLoaderDone = useCallback(() => {
    setShowLoader(false);
    setForceLoader(false);
    try {
      window.sessionStorage.setItem(INTRO_SEEN_KEY, "1");
    } catch {
      // ignore
    }
  }, []);

  const handleReplayIntro = useCallback(() => {
    setForceLoader(true);
    setShowLoader(true);
  }, []);

  const activeDatasetId = pathname.startsWith("/dataset")
    ? searchParams.get("id")
    : pathname.startsWith("/version")
    ? searchParams.get("datasetId")
    : null;
  const activeTab = searchParams.get("tab");

  const all = listData?.datasets || [];
  const datasets = all.filter(d => !d.is_sample);
  const samples = all.filter(d => d.is_sample);
  const activeDataset = all.find((d) => d.id === activeDatasetId);

  const workspaceLabel =
    session?.mode === "public"
      ? "Private session"
      : session?.mode === "demo"
      ? "Sample workspace"
      : session?.mode === "local"
      ? "Local workspace"
      : session?.workspace_name || "Workspace";

  // Build contextual breadcrumbs
  const breadcrumbs: { label: string; href?: string }[] = [
    { label: "Workspace", href: "/" },
  ];
  if (pathname.startsWith("/dataset") && activeDataset) {
    breadcrumbs.push({ label: activeDataset.name, href: `/dataset?id=${activeDataset.id}` });
    if (activeTab) {
      const tabNames: Record<string, string> = {
        overview: "Diagnostics",
        import: "Data & rules",
        issues: "Issues",
        review: "Review",
        dataflow: "DataFlow",
        versions: "Versions & export",
        runs: "Runs",
      };
      breadcrumbs.push({ label: tabNames[activeTab] || activeTab });
    }
  } else if (pathname.startsWith("/version")) {
    if (activeDataset) {
      breadcrumbs.push({
        label: activeDataset.name,
        href: `/dataset?id=${activeDataset.id}&tab=versions`,
      });
    }
    breadcrumbs.push({ label: "Version Lineage" });
  } else if (pathname.startsWith("/runs")) {
    breadcrumbs.push({ label: "Run history" });
  } else if (pathname.startsWith("/run")) {
    breadcrumbs.push({ label: "Run history", href: "/runs" });
    breadcrumbs.push({ label: "Run Detail" });
  } else {
    breadcrumbs.push({ label: "Overview" });
  }

  const sidebarContent = (isMobile = false) => {
    const compact = !isMobile && collapsed;
    return (
      <div className="flex h-full flex-col bg-sidebar text-ink-secondary">
        {/* Brand header */}
        <div className="flex h-13 shrink-0 items-center justify-between border-b border-line px-3.5 py-3">
          <Link
            href="/"
            onClick={() => setMobileOpen(false)}
            className="focus:outline-none"
            title="DataDoctor Overview"
          >
            <DataDoctorLogo size={24} compact={compact} />
          </Link>
          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="rounded-md p-1 text-ink-muted hover:bg-elevated hover:text-ink-primary"
            >
              <X className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setCollapsed((v) => !v)}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="rounded-md p-1 text-ink-muted transition-colors hover:bg-elevated hover:text-ink-primary"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          )}
        </div>

        {/* Primary nav */}
        <div className="flex-1 overflow-y-auto px-2 py-3 space-y-5">
          <nav aria-label="Primary" className="space-y-0.5">
            {!compact && (
              <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                Platform
              </div>
            )}
            {[
              {
                href: "/",
                label: "Overview",
                icon: LayoutDashboard,
                active: pathname === "/",
              },
              {
                href: "/runs",
                label: "Run history",
                icon: Activity,
                active: pathname.startsWith("/run"),
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={() => setMobileOpen(false)}
                  title={compact ? item.label : undefined}
                  className={`group relative flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] font-medium transition-colors ${
                    item.active
                      ? "bg-elevated text-ink-primary"
                      : "text-ink-secondary hover:bg-elevated/60 hover:text-ink-primary"
                  } ${compact ? "justify-center" : ""}`}
                >
                  {item.active && (
                    <span
                      className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-brand"
                      aria-hidden="true"
                    />
                  )}
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      item.active ? "text-brand" : "text-ink-muted group-hover:text-ink-secondary"
                    }`}
                    aria-hidden="true"
                  />
                  {!compact && <span className="truncate">{item.label}</span>}
                </Link>
              );
            })}
          </nav>

          <Link href="/?action=upload" onClick={() => setMobileOpen(false)}
            aria-label="Import dataset" className="mx-1 flex items-center justify-center gap-2 rounded-xl bg-brand p-3 text-sm font-semibold text-brand-ink">
            <Plus size={17} />{!compact && "Import dataset"}
          </Link>
          {/* Active datasets list */}
          <div className="space-y-1">
            {!compact ? (
              <div className="flex items-center justify-between px-2.5 pb-1">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  Your datasets ({datasets.length})
                </span>
                <Link
                  href="/?action=upload"
                  onClick={() => setMobileOpen(false)}
                  title="New dataset"
                  className="rounded p-0.5 text-ink-muted hover:bg-elevated hover:text-ink-primary"
                >
                  <Plus className="h-3.5 w-3.5" />
                </Link>
              </div>
            ) : (
              <div className="border-t border-line pt-2" />
            )}
            <div className="space-y-0.5">
              {datasets.slice(0, 12).map((ds) => {
                const isSelected = activeDatasetId === ds.id;
                const score = ds.latest_scan?.score;
                const dotColor = !ds.latest_scan
                  ? "bg-ink-muted"
                  : ds.latest_scan.needs_review
                  ? score != null && score < 80
                    ? "bg-rose-400"
                    : "bg-amber-400"
                  : "bg-emerald-400";
                return (
                  <Link
                    key={ds.id}
                    href={`/dataset?id=${ds.id}`}
                    onClick={() => setMobileOpen(false)}
                    title={
                      compact
                        ? `${ds.name}${score != null ? ` (${score.toFixed(1)})` : ""}`
                        : ds.name
                    }
                    className={`group relative flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs transition-colors ${
                      isSelected
                        ? "bg-elevated text-ink-primary font-medium"
                        : "text-ink-secondary hover:bg-elevated/60 hover:text-ink-primary"
                    } ${compact ? "justify-center" : ""}`}
                  >
                    {isSelected && (
                      <span
                        className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r bg-brand"
                        aria-hidden="true"
                      />
                    )}
                    <span className="flex items-center gap-2 min-w-0">
                      {compact ? (
                        <Database className={`h-3.5 w-3.5 ${isSelected ? "text-brand" : "text-ink-muted"}`} />
                      ) : (
                        <>
                          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColor}`} />
                          <span className="truncate">{ds.name}</span>
                        </>
                      )}
                    </span>
                    {!compact && score != null && (
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                        {score.toFixed(1)}
                      </span>
                    )}
                  </Link>
                );
              })}
              {!compact && datasets.length === 0 && (
                <p className="px-2.5 py-1 text-[11px] text-ink-muted">No datasets yet</p>
              )}
            </div>
          </div>
          {!compact && (
            <div className="border-t px-2 pt-4 text-xs">
              <Link href="/?action=sample" onClick={() => setMobileOpen(false)} className="flex items-center gap-2 rounded-lg bg-brand-muted p-3 font-semibold text-brand">
                <Database size={15}/> Sample orders
              </Link>
              {samples.length > 1 && <details className="mt-3">
                <summary className="cursor-pointer">Saved sample copies ({samples.length})</summary>
                {samples.map(d => <Link key={d.id} href={`/dataset?id=${d.id}`} onClick={() => setMobileOpen(false)}
                  className="block rounded-lg p-2 hover:bg-elevated">
                  {new Date(d.updated_at).toLocaleDateString()} · {d.id.slice(0,6)} · {d.version_count} versions
                </Link>)}
              </details>}
            </div>
          )}
        </div>

        {/* Footer metadata */}
        <div className="border-t border-line px-3 py-2.5">
          {!compact ? (
            <div className="flex items-center justify-between text-[11px] text-ink-muted">
              <span className="inline-flex items-center gap-1.5 truncate">
                <Lock className="h-3 w-3 shrink-0 text-brand" aria-hidden="true" />
                <span className="truncate">{workspaceLabel}</span>
              </span>
              <span className="font-mono tabular-nums">v{session?.engine_version || "0.3.0"}</span>
            </div>
          ) : (
            <div className="flex justify-center" title={`${workspaceLabel} · Engine v${session?.engine_version || "0.3.0"}`}>
              <Lock className="h-3.5 w-3.5 text-brand" />
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {showLoader && (
        <ChaosToClarityLoader
          ready={sessionFetched}
          forceShow={forceLoader}
          onComplete={handleLoaderDone}
        />
      )}

      <div className="flex min-h-screen bg-canvas text-ink-primary">
        {/* Desktop collapsible sidebar */}
        <aside
          className={`hidden md:block shrink-0 border-r border-line transition-[width] duration-200 ease-out sticky top-0 h-screen ${
            collapsed ? "w-[60px]" : "w-[244px]"
          }`}
        >
          {sidebarContent(false)}
        </aside>

        {/* Mobile drawer */}
        {mobileOpen && (
          <div
            className="fixed inset-0 z-40 flex md:hidden bg-black/60 backdrop-blur-xs"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) setMobileOpen(false);
            }}
          >
            <div className="h-full w-64 border-r border-line shadow-2xl">
              {sidebarContent(true)}
            </div>
          </div>
        )}

        {/* Main column */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Minimal contextual top bar */}
          <header className="sticky top-0 z-20 flex h-13 items-center justify-between gap-3 border-b border-line bg-canvas/85 px-4 py-2.5 backdrop-blur-md sm:px-6">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                aria-label="Open navigation"
                className="rounded-md p-1.5 text-ink-secondary hover:bg-elevated hover:text-ink-primary md:hidden"
              >
                <Menu className="h-4 w-4" />
              </button>
              <nav aria-label="Breadcrumb" className="flex min-w-0 items-center gap-1.5 text-xs">
                {breadcrumbs.map((bc, idx) => (
                  <span key={`${bc.label}-${idx}`} className="flex min-w-0 items-center gap-1.5">
                    {idx > 0 && (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
                    )}
                    {bc.href && idx < breadcrumbs.length - 1 ? (
                      <Link
                        href={bc.href}
                        className="truncate text-ink-secondary transition-colors hover:text-ink-primary"
                      >
                        {bc.label}
                      </Link>
                    ) : (
                      <span className="truncate font-medium text-ink-primary">{bc.label}</span>
                    )}
                  </span>
                ))}
              </nav>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => setCmdOpen(true)}
                className="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink-secondary transition-colors hover:border-line-strong hover:text-ink-primary"
              >
                <Search className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
                <span className="hidden sm:inline">Search or command</span>
                <Kbd>⌘K</Kbd>
              </button>
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
                title={theme === "dark" ? "Light mode" : "Dark mode"}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-line bg-surface text-ink-secondary transition-colors hover:border-line-strong hover:text-ink-primary"
              >
                {theme === "dark" ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
              </button>
            </div>
          </header>

          <main className="mx-auto w-full max-w-[1380px] flex-1 px-4 py-6 sm:px-6 animate-fade-in">
            {children}
          </main>

          <footer className="border-t border-line px-4 py-2.5 text-[11px] text-ink-muted sm:px-6">
            <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-2">
              <span>Original files stay intact. Review changes before publishing.</span>
              <span className="font-mono tabular-nums">
                {workspaceLabel} · Engine v{session?.engine_version || "0.3.0"}
              </span>
            </div>
          </footer>
        </div>
      </div>

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        onReplayIntro={handleReplayIntro}
      />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<div className="min-h-screen bg-canvas" />}>
      <ShellInner>{children}</ShellInner>
    </Suspense>
  );
}
