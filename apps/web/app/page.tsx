"use client";

import { Suspense, useRef, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {

  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  CheckCircle2,
  Database,
  FileSpreadsheet, Plus, Layers, CircleGauge, ClipboardList,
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
import { Panel, Skeleton } from "@/components/ui/primitives";
import { UploadDropzone } from "@/components/upload/upload-dropzone";
import { useToast } from "@/components/toast-provider";

type SortKey = "updated" | "name" | "rows" | "score";

function HomeInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const qc = useQueryClient();
  const { notify } = useToast();

  const opening = useRef(false);
  const [showCopies, setShowCopies] = useState(false);
  const [filter, setFilter] = useState("all");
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
    if (opening.current) return;
    opening.current = true;
    setSampleBusy(true);
    try {
      const existing = (await api.listDatasets()).datasets.find(d => d.is_sample);
      if (existing) {
        router.push(`/dataset?id=${existing.id}&tab=${existing.latest_scan ? "overview" : "import"}`);
        return;
      }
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
      opening.current = false;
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

  useEffect(() => {
    if (searchParams.get("action") === "upload") {
      document.getElementById("import-file")?.focus();
      document.getElementById("import-file")?.scrollIntoView({ block: "center" });
      router.replace("/", { scroll: false });
    }
  }, [searchParams, router]);

  const all = listData?.datasets || [];
  const samples = all.filter(d => d.is_sample);
  const datasets = all.filter(d => !d.is_sample);
  const directory = showCopies ? samples : datasets;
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

    return {
      avgScore,
      scannedCount: scanned.length,
      totalRows,
      openIssues,
      needsReviewCount,
      healthyCount,
      unscannedCount,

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

    const recentBlocked = runs.find(r => r.state === "blocked" && datasets.some(d => d.id === r.dataset_id));
    if (recentBlocked) {
      const ds = datasets.find((d) => d.id === recentBlocked.dataset_id);
      recs.push({
        id: `blocked-${recentBlocked.id}`,
        severity: "error",
        title: `Check the blocked run for ${ds ? ds.name : "a recent run"}`,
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
          title: `Choose rules for ${ds.name}`,
          detail: `${ds.current_version.row_count.toLocaleString()} rows (v${ds.current_version.sequence}) ready to check.`,
          href: `/dataset?id=${ds.id}&tab=import`,
          cta: "Configure rules",
        });
      } else if (ds.latest_scan?.needs_review) {
        recs.push({
          id: `issues-${ds.id}`,
          severity: "warning",
          title: `Review ${ds.latest_scan.issue_count} issue${ds.latest_scan.issue_count === 1 ? "" : "s"} in ${ds.name}`,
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
    const list = directory.filter(d =>
      (!q || [d.name, d.current_version?.source_filename, d.id].some(value => value?.toLowerCase().includes(q))) &&
      (filter === "all" || (filter === "review" ? d.latest_scan?.needs_review : !d.latest_scan))
    );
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
  }, [directory, search, sortBy, sortAsc, filter]);

  function toggleSort(key: SortKey) {
    if (sortBy === key) setSortAsc((v) => !v);
    else {
      setSortBy(key);
      setSortAsc(key === "name");
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-tight">Dataset overview</h1>
        <button onClick={handleTrySample} disabled={sampleBusy} className="inline-flex items-center gap-2 rounded-full border bg-surface px-4 py-2 text-sm font-medium hover:text-brand">
          {sampleBusy ? <Loader2 size={16} className="animate-spin"/> : <Play size={15}/>}
          {samples.length ? "Resume sample" : "Try sample orders"}
        </button>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {[
          {label:"Average score",value:metrics.avgScore?.toFixed(1) ?? "—",hint:metrics.scannedCount ? `${metrics.scannedCount} scored ${metrics.scannedCount === 1 ? "dataset" : "datasets"}` : "Run a scan to see a score",icon:CircleGauge},
          {label:"Your datasets",value:datasets.length,hint:`${metrics.unscannedCount} awaiting a scan`,icon:Database},
          {label:"Total rows",value:metrics.totalRows.toLocaleString(),hint:"Across current versions",icon:Layers},
          {label:"Findings",value:metrics.openIssues,hint:`${metrics.needsReviewCount} ${metrics.needsReviewCount === 1 ? "dataset needs" : "datasets need"} review`,icon:ClipboardList},
        ].map(({label,value,hint,icon:Icon},i) => (
          <section key={label} className={`metric metric-${i}`}>
            <div className="flex items-center justify-between gap-2 text-sm font-medium">{label}<Icon size={19}/></div>
            <div className="my-2 text-3xl font-semibold tracking-tight tabular-nums">{loadingDatasets ? "…" : value}</div>
            <p className="text-xs">{hint}</p>
          </section>
        ))}
      </div>
      <div className="grid gap-5 lg:grid-cols-12">
        <section id="import-file" tabIndex={-1} className="lg:col-span-5 dd-panel rounded-xl border bg-surface p-5">
          <h2 className="mb-4 flex items-center gap-2 font-semibold"><FileSpreadsheet size={19} className="text-brand"/>Import a dataset</h2>
          <UploadDropzone session={session} onSuccess={async datasetId => {
            await Promise.all(["datasets","runs"].map(key => qc.invalidateQueries({queryKey: [key]})));
            router.push(`/dataset?id=${datasetId}&tab=import`);
          }}/>
        </section>
        {/* Right: Recommended Next Actions (7 cols) */}
        <Panel className="lg:col-span-7 p-5 flex flex-col">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-brand" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-ink-primary">Next steps</h2>
            </div>

          </div>

          {datasets.length > 0 && (
            <div className="mt-4 space-y-2 border-b pb-4">
              <div className="flex h-2 overflow-hidden rounded-full bg-elevated" aria-hidden="true">
                <span className="bg-emerald-500" style={{width:metrics.healthyCount / datasets.length * 100 + "%"}} />
                <span className="bg-amber-400" style={{width:metrics.needsReviewCount / datasets.length * 100 + "%"}} />
                <span className="bg-slate-400" style={{width:metrics.unscannedCount / datasets.length * 100 + "%"}} />
              </div>
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-ink-secondary">
                <span>{metrics.healthyCount} clear</span>
                <button className="hover:underline" onClick={() => {setShowCopies(false);setSearch("");setFilter("review");document.getElementById("directory")?.scrollIntoView({block:"center"})}}>{metrics.needsReviewCount} for review</button>
                <button className="hover:underline" onClick={() => {setShowCopies(false);setSearch("");setFilter("unscanned");document.getElementById("directory")?.scrollIntoView({block:"center"})}}>{metrics.unscannedCount} unscanned</button>
              </div>
            </div>
          )}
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
                    : "No pending reviews"}
                </p>
                <p className="text-xs text-ink-secondary">
                  {datasets.length === 0
                    ? "Import a file, choose rules, then review the flagged rows. You can also practice on eight sample orders."
                    : "Open any dataset to inspect its results or upload a new version."}
                </p>
              </div>
              {datasets.length === 0 && (
                <button
                  type="button"
                  onClick={handleTrySample}
                  disabled={sampleBusy}
                  className="ml-4 shrink-0 rounded-md border border-brand/40 bg-brand-muted px-3 py-1.5 text-xs font-medium text-brand hover:bg-brand/20"
                >
                  Open sample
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
                        <p className="break-words text-sm font-medium text-ink-primary">{rec.title}</p>
                        <p className="text-xs text-ink-secondary">{rec.detail}</p>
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

      <div id="directory" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="mr-auto text-lg font-semibold">{showCopies ? "Sample history" : "Your datasets"}</h2>
            {samples.length > 0 && <button className="text-sm font-medium text-brand" onClick={() => {
              setShowCopies(!showCopies); setFilter("all"); setSearch("");
            }}>{showCopies ? "Back to datasets" : `Sample history (${samples.length})`}</button>}
            <select aria-label="Filter by scan status" value={filter} onChange={e=>setFilter(e.target.value)} className="rounded-lg border bg-surface px-3 py-2 text-xs">
              <option value="all">All statuses</option><option value="review">Needs review</option><option value="unscanned">Unscanned</option>
            </select>
            <div className="relative w-full sm:w-56">
              <Search
                className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-ink-muted"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search names or files"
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
            <Panel className="flex flex-wrap items-center justify-between gap-4 p-6">
              <span className="text-sm text-ink-secondary">{search || filter !== "all" ? "No datasets match these filters." : "Imported files will appear here. Samples stay separate."}</span>
              {search || filter !== "all" ? <button className="text-sm text-brand" onClick={()=>{setFilter("all");setSearch("")}}>Clear filters</button> :
                <Link href="/?action=upload" className="flex items-center gap-1 text-sm font-semibold text-brand"><Plus size={16}/>Import file</Link>}
            </Panel>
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
                            {ds.is_sample ? `Sample orders · ${ds.id.slice(0,6)}` : ds.name}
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
                              onClick={() => handleDelete(ds.id, ds.is_sample ? `Sample orders · ${ds.id.slice(0,6)}` : ds.name)}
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

      {/* Recent Diagnostic Activity */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-ink-primary">Recent activity</h2>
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
            Imports, scans and exports will appear here.
          </Panel>
        ) : (
          <Panel className="divide-y divide-line">
            {runs.slice(0, 6).map((r) => {
              const ds = all.find((d) => d.id === r.dataset_id);
              return (
                <Link
                  key={r.id}
                  href={`/run?id=${r.id}`}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs transition-colors hover:bg-elevated/50"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <StatusBadge status={r.state} />
                    <span className="font-mono font-medium text-ink-primary">{r.kind}</span>
                    {ds && <span className="truncate text-ink-secondary">{ds.is_sample ? `Sample orders · ${ds.id.slice(0,6)}` : ds.name}</span>}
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
