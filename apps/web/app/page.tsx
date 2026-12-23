"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Database,
  FileSpreadsheet,
  Loader2,
  Play,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
} from "lucide-react";
import { api, waitForRun } from "@/lib/api/client";
import { formatDateTime, formatScore } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState, Panel, Skeleton } from "@/components/ui/primitives";
import { UploadDropzone } from "@/components/upload/upload-dropzone";
import { useToast } from "@/components/toast-provider";

type SortKey = "updated" | "name" | "rows" | "score";

function HomeInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const qc = useQueryClient();
  const { notify } = useToast();

  const [sampleBusy, setSampleBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<SortKey>("updated");
  const [sortAsc, setSortAsc] = useState(false);

  const { data: session } = useQuery({ queryKey: ["session"], queryFn: api.getSession });
  const { data: listData, isLoading: loadingDatasets } = useQuery({
    queryKey: ["datasets"],
    queryFn: api.listDatasets,
  });
  const { data: runsData, isLoading: loadingRuns } = useQuery({
    queryKey: ["runs"],
    queryFn: () => api.listRuns(),
  });

  async function handleTrySample() {
    if (sampleBusy) return;
    setSampleBusy(true);
    try {
      const ds = await api.createDataset("Monthly orders (sample)");
      const { run_id } = await api.ingestSample(ds.id, "orders");
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded") {
        throw new Error(run.error_message || `Sample ingest ended in state ${run.state}`);
      }
      await qc.invalidateQueries({ queryKey: ["datasets"] });
      await qc.invalidateQueries({ queryKey: ["runs"] });
      notify("success", "Sample dataset ingested", "8 rows staged from orders.csv.");
      router.push(`/dataset?id=${ds.id}&tab=import`);
    } catch (err) {
      notify("error", "Sample ingest failed", err instanceof Error ? err.message : undefined);
      setSampleBusy(false);
    }
  }

  // Handle ?action=sample from command palette
  useEffect(() => {
    if (searchParams.get("action") === "sample" && !sampleBusy) {
      router.replace("/", { scroll: false });
      handleTrySample();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Delete "${name}" and remove all its versions and artifacts?`)) {
      return;
    }
    try {
      await api.deleteDataset(id);
      await qc.invalidateQueries({ queryKey: ["datasets"] });
      await qc.invalidateQueries({ queryKey: ["runs"] });
      notify("info", `Deleted "${name}"`, "Artifact cleanup queued.");
    } catch (err) {
      notify("error", "Delete failed", err instanceof Error ? err.message : undefined);
    }
  }

  const datasets = listData?.datasets || [];
  const runs = runsData?.runs || [];

  // Real aggregate metrics (never fabricated)
  const metrics = useMemo(() => {
    const scanned = datasets.filter((d) => d.latest_scan && d.latest_scan.score !== null);
    const avgScore =
      scanned.length > 0
        ? scanned.reduce((acc, d) => acc + (d.latest_scan!.score || 0), 0) / scanned.length
        : null;
    const totalRows = datasets.reduce((acc, d) => acc + (d.current_version?.row_count || 0), 0);
    const openIssues = datasets.reduce((acc, d) => acc + (d.latest_scan?.issue_count || 0), 0);
    const needsReviewCount = datasets.filter((d) => d.latest_scan?.needs_review).length;
    const healthyCount = datasets.filter((d) => d.latest_scan && !d.latest_scan.needs_review).length;
    const unscannedCount = datasets.filter((d) => !d.latest_scan).length;
    const blockedRuns = runs.filter((r) => r.state === "blocked").length;
    return {
      avgScore,
      scannedCount: scanned.length,
      totalRows,
      openIssues,
      needsReviewCount,
      healthyCount,
      unscannedCount,
      blockedRuns,
    };
  }, [datasets, runs]);

  // Real recommended next actions derived solely from live workspace state
  const recommendations = useMemo(() => {
    const recs: {
      id: string;
      severity: "warning" | "error" | "info";
      title: string;
      detail: string;
      href: string;
      cta: string;
    }[] = [];

    const recentBlocked = runs.find((r) => r.state === "blocked");
    if (recentBlocked) {
      const ds = datasets.find((d) => d.id === recentBlocked.dataset_id);
      recs.push({
        id: `blocked-${recentBlocked.id}`,
        severity: "error",
        title: `Schema drift blocked ${ds ? ds.name : "a recent run"}`,
        detail: recentBlocked.error_message || "Incoming columns did not match the pinned contract.",
        href: `/run?id=${recentBlocked.id}`,
        cta: "Inspect diff",
      });
    }

    for (const ds of datasets) {
      if (recs.length >= 3) break;
      if (!ds.latest_scan && ds.current_version) {
        recs.push({
          id: `unscanned-${ds.id}`,
          severity: "info",
          title: `Confirm policy & run scan on ${ds.name}`,
          detail: `${ds.current_version.row_count.toLocaleString()} rows ingested (v${ds.current_version.sequence}) awaiting rule confirmation.`,
          href: `/dataset?id=${ds.id}&tab=import`,
          cta: "Configure rules",
        });
      } else if (ds.latest_scan?.needs_review) {
        recs.push({
          id: `issues-${ds.id}`,
          severity: "warning",
          title: `Review ${ds.latest_scan.issue_count} open issue${ds.latest_scan.issue_count === 1 ? "" : "s"} in ${ds.name}`,
          detail: `Current health score is ${formatScore(ds.latest_scan.score)}. Inspect evidence and preview fixes.`,
          href: `/dataset?id=${ds.id}&tab=issues`,
          cta: "Explore issues",
        });
      }
    }

    return recs;
  }, [datasets, runs]);

  const filteredDatasets = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? datasets.filter((d) => d.name.toLowerCase().includes(q))
      : [...datasets];
    list.sort((a, b) => {
      let cmp = 0;
      if (sortBy === "name") cmp = a.name.localeCompare(b.name);
      else if (sortBy === "rows")
        cmp = (a.current_version?.row_count || 0) - (b.current_version?.row_count || 0);
      else if (sortBy === "score")
        cmp = (a.latest_scan?.score ?? -1) - (b.latest_scan?.score ?? -1);
      else cmp = new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime();
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [datasets, search, sortBy, sortAsc]);

  function toggleSort(key: SortKey) {
    if (sortBy === key) setSortAsc((v) => !v);
    else {
      setSortBy(key);
      setSortAsc(key === "name");
    }
  }

  return (
    <div className="space-y-6">
      {/* Command center header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-brand">
            <span className="h-1.5 w-1.5 rounded-full bg-brand" />
            Data Health Command Center
          </div>
          <h1 className="text-2xl font-semibold tracking-[-0.03em] text-ink-primary">
            Diagnose, verify, and replay clean data.
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleTrySample}
            disabled={sampleBusy}
            className="inline-flex items-center gap-2 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink transition-colors hover:bg-brand-strong disabled:opacity-50"
          >
            {sampleBusy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Try sample orders
          </button>
          <Link
            href="/runs"
            className="inline-flex items-center gap-1.5 rounded-md border border-line-strong bg-surface px-3 py-2 text-xs font-medium text-ink-primary transition-colors hover:bg-elevated"
          >
            <Activity className="h-3.5 w-3.5 text-ink-secondary" aria-hidden="true" />
            Analysis History
          </Link>
        </div>
      </div>

      {/* Asymmetrical Command Health Strip */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Left: Workspace Health Telemetry (5 cols) */}
        <Panel className="lg:col-span-5 p-5 flex flex-col justify-between bg-tech-grid">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                Mean Workspace Health
              </div>
              <div className="mt-1.5 flex items-baseline gap-2.5">
                <span className="text-4xl font-semibold tracking-[-0.04em] tabular-nums text-ink-primary">
                  {metrics.avgScore !== null ? metrics.avgScore.toFixed(1) : "—"}
                </span>
                <span className="font-mono text-xs text-ink-muted">
                  {metrics.scannedCount > 0
                    ? `across ${metrics.scannedCount} scanned`
                    : "No scans yet"}
                </span>
              </div>
            </div>
            {metrics.avgScore !== null && (
              <StatusBadge
                status={metrics.openIssues > 0 ? "needs_review" : "clean"}
                label={
                  metrics.openIssues > 0
                    ? `${metrics.openIssues} open issue${metrics.openIssues === 1 ? "" : "s"}`
                    : "All healthy"
                }
              />
            )}
          </div>

          <div className="mt-5 grid grid-cols-3 gap-2 border-t border-line pt-4">
            <div>
              <div className="text-[11px] text-ink-muted">Datasets</div>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink-primary">
                {datasets.length}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-ink-muted">Tracked rows</div>
              <div className="mt-0.5 text-lg font-semibold tabular-nums text-ink-primary">
                {metrics.totalRows.toLocaleString()}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-ink-muted">Drift blocks</div>
              <div
                className={`mt-0.5 text-lg font-semibold tabular-nums ${
                  metrics.blockedRuns > 0 ? "text-amber-400" : "text-ink-primary"
                }`}
              >
                {metrics.blockedRuns}
              </div>
            </div>
          </div>

          {datasets.length > 0 && (
            <div className="mt-4 space-y-1.5">
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-elevated">
                {metrics.healthyCount > 0 && (
                  <div
                    className="bg-emerald-400"
                    style={{ width: `${(metrics.healthyCount / datasets.length) * 100}%` }}
                  />
                )}
                {metrics.needsReviewCount > 0 && (
                  <div
                    className="bg-amber-400"
                    style={{ width: `${(metrics.needsReviewCount / datasets.length) * 100}%` }}
                  />
                )}
                {metrics.unscannedCount > 0 && (
                  <div
                    className="bg-ink-muted/40"
                    style={{ width: `${(metrics.unscannedCount / datasets.length) * 100}%` }}
                  />
                )}
              </div>
              <div className="flex items-center justify-between text-[11px] text-ink-muted tabular-nums">
                <span>{metrics.healthyCount} healthy</span>
                <span>{metrics.needsReviewCount} needs review</span>
                <span>{metrics.unscannedCount} unscanned</span>
              </div>
            </div>
          )}
        </Panel>

        {/* Right: Recommended Next Actions (7 cols) */}
        <Panel className="lg:col-span-7 p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-brand" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">Recommended next actions</h2>
            </div>
            <span className="font-mono text-[11px] text-ink-muted">Live diagnostics queue</span>
          </div>

          {loadingDatasets ? (
            <div className="mt-4 space-y-2.5">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : recommendations.length === 0 ? (
            <div className="mt-4 flex flex-1 items-center justify-between rounded-lg border border-line bg-canvas/50 p-4">
              <div className="space-y-1">
                <p className="text-xs font-medium text-ink-primary">
                  {datasets.length === 0
                    ? "Start your first diagnostic check"
                    : "All scanned datasets look healthy"}
                </p>
                <p className="text-xs text-ink-secondary">
                  {datasets.length === 0
                    ? "Load the 8-row synthetic orders fixture to explore scoring, evidence, before/after diffs, and DataFlow replay."
                    : "Upload the next monthly report to verify schema compatibility and replay saved recipes."}
                </p>
              </div>
              {datasets.length === 0 && (
                <button
                  type="button"
                  onClick={handleTrySample}
                  disabled={sampleBusy}
                  className="ml-4 shrink-0 rounded-md border border-brand/40 bg-brand-muted px-3 py-1.5 text-xs font-medium text-brand hover:bg-brand/20"
                >
                  Run sample
                </button>
              )}
            </div>
          ) : (
            <div className="mt-3 divide-y divide-line">
              {recommendations.map((rec) => {
                const Icon =
                  rec.severity === "error"
                    ? ShieldAlert
                    : rec.severity === "warning"
                    ? AlertTriangle
                    : CheckCircle2;
                const iconColor =
                  rec.severity === "error"
                    ? "text-rose-400"
                    : rec.severity === "warning"
                    ? "text-amber-400"
                    : "text-sky-400";
                return (
                  <div
                    key={rec.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-1 last:pb-0"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-ink-primary">{rec.title}</p>
                        <p className="truncate text-[11px] text-ink-secondary">{rec.detail}</p>
                      </div>
                    </div>
                    <Link
                      href={rec.href}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line-strong bg-elevated px-2.5 py-1 text-[11px] font-medium text-ink-primary transition-colors hover:border-brand/50 hover:text-brand"
                    >
                      {rec.cta}
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      </div>

      {/* Main Split: Datasets Directory + Upload Dropzone */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left: Datasets table (7 cols) */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-ink-primary">Datasets</h2>
            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-ink-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter datasets..."
                className="w-full rounded-md border border-line bg-surface pl-8 pr-3 py-1.5 text-xs text-ink-primary placeholder:text-ink-muted focus:border-brand focus:outline-none"
              />
            </div>
          </div>

          {loadingDatasets ? (
            <Panel className="p-4 space-y-3">
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
              <Skeleton className="h-9 w-full" />
            </Panel>
          ) : filteredDatasets.length === 0 ? (
            <EmptyState
              icon={<Database className="h-5 w-5" />}
              title={search ? "No matching datasets" : "No datasets in this workspace"}
              description={
                search
                  ? "Try clearing your filter query."
                  : "Drop a UTF-8 CSV in the ingest panel or launch the synthetic January orders sample."
              }
              action={
                !search && (
                  <button
                    type="button"
                    onClick={handleTrySample}
                    disabled={sampleBusy}
                    className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Try sample orders
                  </button>
                )
              }
            />
          ) : (
            <Panel className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-line text-xs">
                  <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                    <tr>
                      <th className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => toggleSort("name")}
                          className="inline-flex items-center gap-1 hover:text-ink-primary"
                        >
                          Dataset
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("rows")}
                          className="inline-flex items-center gap-1 hover:text-ink-primary"
                        >
                          Rows
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggleSort("score")}
                          className="inline-flex items-center gap-1 hover:text-ink-primary"
                        >
                          Health
                          <ArrowUpDown className="h-3 w-3" />
                        </button>
                      </th>
                      <th className="px-3 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {filteredDatasets.map((ds) => (
                      <tr
                        key={ds.id}
                        className="transition-colors hover:bg-elevated/50"
                      >
                        <td className="px-4 py-3">
                          <Link
                            href={`/dataset?id=${ds.id}`}
                            className="font-medium text-ink-primary hover:text-brand transition-colors"
                          >
                            {ds.name}
                          </Link>
                          <div className="mt-0.5 flex items-center gap-2 font-mono text-[11px] text-ink-muted tabular-nums">
                            <span>
                              {ds.current_version
                                ? `v${ds.current_version.sequence} (${ds.current_version.kind})`
                                : "No valid version"}
                            </span>
                            <span>·</span>
                            <span>{formatDateTime(ds.updated_at)}</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono tabular-nums text-ink-secondary">
                          {ds.current_version ? ds.current_version.row_count.toLocaleString() : "—"}
                        </td>
                        <td className="px-3 py-3 text-right font-mono font-semibold tabular-nums text-ink-primary">
                          {ds.latest_scan ? formatScore(ds.latest_scan.score) : "—"}
                        </td>
                        <td className="px-3 py-3">
                          {ds.latest_scan ? (
                            <StatusBadge
                              status={ds.latest_scan.needs_review ? "needs_review" : "clean"}
                              label={
                                ds.latest_scan.needs_review
                                  ? `${ds.latest_scan.issue_count} issue${ds.latest_scan.issue_count === 1 ? "" : "s"}`
                                  : "Healthy"
                              }
                            />
                          ) : (
                            <span className="text-[11px] text-ink-muted">Unscanned</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Link
                              href={`/dataset?id=${ds.id}`}
                              className="inline-flex items-center gap-1 rounded-md border border-line-strong bg-elevated px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-brand/50 hover:text-brand"
                            >
                              Open
                              <ArrowRight className="h-3 w-3" />
                            </Link>
                            <button
                              type="button"
                              onClick={() => handleDelete(ds.id, ds.name)}
                              aria-label={`Delete ${ds.name}`}
                              className="rounded-md p-1.5 text-ink-muted transition-colors hover:bg-rose-500/10 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </div>

        {/* Right: Upload & Sample Quick-Start (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <Panel className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink-primary">Ingest CSV dataset</h2>
              <span className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">
                Immutable staging
              </span>
            </div>
            <UploadDropzone
              session={session}
              onSuccess={async (datasetId) => {
                await qc.invalidateQueries({ queryKey: ["datasets"] });
                await qc.invalidateQueries({ queryKey: ["runs"] });
                notify("success", "Dataset ingested", "Parquet snapshot & profile ready.");
                router.push(`/dataset?id=${datasetId}&tab=import`);
              }}
            />
          </Panel>

          <Panel className="p-4 space-y-2.5">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 text-brand" aria-hidden="true" />
              <h3 className="text-xs font-semibold text-ink-primary">Bundled synthetic benchmark</h3>
            </div>
            <p className="text-xs text-ink-secondary leading-relaxed">
              Test the complete diagnostic workflow with <code className="font-mono text-ink-primary">orders.csv</code>{" "}
              (8 records with a status typo, padded whitespace, exact duplicate, missing amount, and
              impossible date <code className="font-mono">2025-02-30</code>). Replay against February
              key conflicts and March schema drift.
            </p>
            <button
              type="button"
              onClick={handleTrySample}
              disabled={sampleBusy}
              className="inline-flex items-center gap-1.5 rounded-md border border-brand/40 bg-brand-muted px-3 py-1.5 text-xs font-medium text-brand transition-colors hover:bg-brand/20 disabled:opacity-50"
            >
              {sampleBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Launch synthetic orders
            </button>
          </Panel>
        </div>
      </div>

      {/* Recent Diagnostic Activity */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink-primary">Recent diagnostic activity</h2>
          <Link href="/runs" className="text-xs font-medium text-brand hover:underline">
            View all runs
          </Link>
        </div>
        {loadingRuns ? (
          <Panel className="p-4">
            <Skeleton className="h-10 w-full" />
          </Panel>
        ) : runs.length === 0 ? (
          <Panel className="px-4 py-6 text-center text-xs text-ink-muted">
            No diagnostic runs recorded yet. Ingest a dataset to start tracking activity.
          </Panel>
        ) : (
          <Panel className="divide-y divide-line">
            {runs.slice(0, 6).map((r) => {
              const ds = datasets.find((d) => d.id === r.dataset_id);
              return (
                <Link
                  key={r.id}
                  href={`/run?id=${r.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-elevated/50"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <StatusBadge status={r.state} />
                    <span className="font-mono font-medium text-ink-primary">{r.kind}</span>
                    {ds && <span className="truncate text-ink-secondary">{ds.name}</span>}
                    {r.error_code && (
                      <span className="rounded bg-rose-500/10 px-1.5 py-0.5 font-mono text-[11px] text-rose-400">
                        {r.error_code}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 text-[11px] text-ink-muted">
                    <span className="font-mono">{r.stage}</span>
                    <span>{formatDateTime(r.created_at)}</span>
                  </div>
                </Link>
              );
            })}
          </Panel>
        )}
      </div>

      {/* Privacy / Retention note */}
      <div className="rounded-lg border border-line bg-sidebar px-4 py-3 text-[11px] text-ink-muted">
        <strong className="font-semibold text-ink-secondary">Retention &amp; isolation:</strong>{" "}
        {session?.mode === "public"
          ? "Each browser session gets its own isolated private workspace (24h TTL; previews/exports expire after 1h). Avoid uploading regulated or confidential data."
          : session?.mode === "demo"
          ? "Temporary sample workspaces expire automatically after 24 hours. Arbitrary uploads are disabled."
          : `Private local storage under DATA_ROOT. Temporary previews and exports expire after ${Math.round(
              (session?.limits.preview_ttl_seconds || 3600) / 60
            )} minutes. Original files stay untouched until deleted.`}
      </div>
    </div>
  );
}

export default function HomePage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-ink-muted">Loading workspace...</div>}>
      <HomeInner />
    </Suspense>
  );
}
