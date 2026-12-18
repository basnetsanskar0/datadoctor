"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowRight,
  Database,
  FileSpreadsheet,
  Loader2,
  Play,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { api, ApiError, waitForRun } from "@/lib/api/client";
import { formatBytes, formatDateTime, formatScore } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";

export default function HomePage() {
  const router = useRouter();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement | null>(null);

  const [datasetName, setDatasetName] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data: session } = useQuery({ queryKey: ["session"], queryFn: api.getSession });
  const { data: listData, isLoading } = useQuery({
    queryKey: ["datasets"],
    queryFn: api.listDatasets,
  });

  async function handleTrySample() {
    setError(null);
    setBusyMessage("Creating dataset and ingesting synthetic orders.csv...");
    try {
      const ds = await api.createDataset("Monthly orders (sample)");
      const { run_id } = await api.ingestSample(ds.id, "orders");
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded") {
        throw new Error(run.error_message || `Sample ingest ended in state ${run.state}`);
      }
      await qc.invalidateQueries({ queryKey: ["datasets"] });
      router.push(`/dataset?id=${ds.id}&tab=import`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to start sample");
      setBusyMessage(null);
    }
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedFile) {
      setError("Choose a UTF-8 CSV file to upload.");
      return;
    }
    setError(null);
    const name = datasetName.trim() || selectedFile.name.replace(/\.csv$/i, "") || "Untitled dataset";
    setBusyMessage(`Uploading ${selectedFile.name} and staging immutable copy...`);
    try {
      const ds = await api.createDataset(name);
      const { run_id } = await api.uploadCsv(ds.id, selectedFile);
      setBusyMessage("Worker is parsing CSV and generating Parquet snapshot...");
      const run = await waitForRun(run_id);
      if (run.state !== "succeeded") {
        setError(run.error_message || `Ingest failed (${run.error_code || "error"}).`);
        setBusyMessage(null);
        await qc.invalidateQueries({ queryKey: ["datasets"] });
        return;
      }
      await qc.invalidateQueries({ queryKey: ["datasets"] });
      router.push(`/dataset?id=${ds.id}&tab=import`);
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : (err as Error).message;
      setError(msg);
      setBusyMessage(null);
    }
  }

  async function handleDelete(id: string, name: string) {
    if (!window.confirm(`Delete "${name}" and schedule removal of all its versions and artifacts?`)) {
      return;
    }
    try {
      await api.deleteDataset(id);
      await qc.invalidateQueries({ queryKey: ["datasets"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  const datasets = listData?.datasets || [];

  return (
    <div className="space-y-8">
      <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 shadow-sm">
        <div className="max-w-3xl space-y-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-accent-700">
            Evidence-first data cleaning
          </p>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Find data issues, review every change, and replay trusted recipes.
          </h1>
          <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
            Uploads stay immutable and scans never modify your file. Preview exact before-and-after
            diffs, keep unresolved records visible for human decisions, and block future files when
            their schema drifts.
          </p>
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="flex flex-col justify-between rounded-lg border border-accent-200 bg-accent-50/50 p-5">
            <div className="space-y-2">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-accent-600 text-white">
                <FileSpreadsheet className="h-4 w-4" aria-hidden="true" />
              </div>
              <h2 className="text-base font-semibold text-slate-900">Try sample orders</h2>
              <p className="text-sm text-slate-600">
                Loads the bundled 8-row synthetic January report (<code className="text-xs">orders.csv</code>)
                through the real upload and worker pipeline. Includes a typo, extra spaces, an exact
                duplicate, a missing amount, and an impossible date.
              </p>
            </div>
            <div className="mt-4">
              <button
                type="button"
                onClick={handleTrySample}
                disabled={Boolean(busyMessage)}
                className="inline-flex items-center gap-2 rounded-lg bg-accent-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-accent-700 disabled:opacity-50"
              >
                {busyMessage ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4" aria-hidden="true" />
                )}
                Try sample orders
              </button>
            </div>
          </div>

          <form
            onSubmit={handleUpload}
            className="flex flex-col justify-between rounded-lg border border-slate-200 bg-slate-50/60 p-5"
          >
            <div className="space-y-3">
              <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-white">
                <Upload className="h-4 w-4" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-slate-900">Upload a UTF-8 CSV</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  {session?.uploads_enabled === false
                    ? "Arbitrary uploads are disabled in demo mode. Use the synthetic sample instead."
                    : `Up to ${formatBytes(session?.limits.max_upload_bytes || 10 * 1024 * 1024)}, ${(
                        session?.limits.max_rows || 100000
                      ).toLocaleString()} rows, ${session?.limits.max_columns || 100} columns.`}
                </p>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="block">
                  <span className="sr-only">Dataset name</span>
                  <input
                    type="text"
                    placeholder="Dataset name (optional)"
                    value={datasetName}
                    onChange={(e) => setDatasetName(e.target.value)}
                    disabled={session?.uploads_enabled === false || Boolean(busyMessage)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-accent-600 focus:outline-none disabled:bg-slate-100"
                  />
                </label>
                <label className="block">
                  <span className="sr-only">CSV file</span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    disabled={session?.uploads_enabled === false || Boolean(busyMessage)}
                    className="block w-full text-xs text-slate-600 file:mr-2 file:rounded-md file:border file:border-slate-300 file:bg-white file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-slate-700 hover:file:bg-slate-50"
                  />
                </label>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between gap-2">
              <button
                type="submit"
                disabled={session?.uploads_enabled === false || !selectedFile || Boolean(busyMessage)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
              >
                <Upload className="h-4 w-4" aria-hidden="true" />
                Upload and inspect
              </button>
              <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Stored as raw strings
              </span>
            </div>
          </form>
        </div>

        {busyMessage && (
          <div
            role="status"
            className="mt-4 flex items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-2.5 text-sm text-sky-800"
          >
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {busyMessage}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800"
          >
            {error}
          </div>
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Recent datasets</h2>
          <span className="text-xs text-slate-500 tabular-nums">{datasets.length} active</span>
        </div>

        {isLoading ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading datasets...
          </div>
        ) : datasets.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Database className="mx-auto h-8 w-8 text-slate-400" aria-hidden="true" />
            <p className="mt-2 text-sm font-medium text-slate-800">No datasets yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Start with &ldquo;Try sample orders&rdquo; above or upload your own CSV file.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-4 py-3">Dataset</th>
                  <th className="px-4 py-3">Current head</th>
                  <th className="px-4 py-3 text-right">Rows</th>
                  <th className="px-4 py-3 text-right">Score</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {datasets.map((ds) => (
                  <tr key={ds.id} className="hover:bg-slate-50/80">
                    <td className="px-4 py-3 font-medium text-slate-900">
                      <Link href={`/dataset?id=${ds.id}`} className="hover:text-accent-700 hover:underline">
                        {ds.name}
                      </Link>
                      <div className="text-xs font-normal text-slate-500 tabular-nums">
                        {ds.version_count} version{ds.version_count === 1 ? "" : "s"}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 tabular-nums">
                      {ds.current_version ? (
                        <span>
                          v{ds.current_version.sequence}{" "}
                          <span className="text-xs text-slate-400">({ds.current_version.kind})</span>
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">No valid version</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                      {ds.current_version ? ds.current_version.row_count.toLocaleString() : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums font-medium text-slate-900">
                      {ds.latest_scan ? formatScore(ds.latest_scan.score) : "—"}
                    </td>
                    <td className="px-4 py-3">
                      {ds.latest_scan ? (
                        <StatusBadge
                          status={ds.latest_scan.needs_review ? "needs_review" : "clean"}
                          label={
                            ds.latest_scan.needs_review
                              ? `${ds.latest_scan.issue_count} issue${ds.latest_scan.issue_count === 1 ? "" : "s"}`
                              : "No open issues"
                          }
                        />
                      ) : (
                        <span className="text-xs text-slate-400">Not scanned</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">{formatDateTime(ds.updated_at)}</td>
                    <td className="px-4 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          href={`/dataset?id=${ds.id}`}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                        >
                          Open
                          <ArrowRight className="h-3 w-3" aria-hidden="true" />
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDelete(ds.id, ds.name)}
                          aria-label={`Delete ${ds.name}`}
                          className="rounded-md p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-lg border border-slate-200 bg-white px-5 py-4 text-xs text-slate-600">
        <strong className="font-semibold text-slate-800">Retention &amp; privacy:</strong>{" "}
        {session?.mode === "public"
          ? "Each browser session gets its own isolated private workspace. Uploaded files and workspaces expire automatically after 24 hours (previews and exports after 1 hour) and may reset on server restart. Avoid uploading regulated or confidential data."
          : session?.mode === "demo"
          ? "Temporary sample workspaces expire automatically after 24 hours. Previews and exports expire after 1 hour. No arbitrary uploads are accepted."
          : `Private local storage under DATA_ROOT. Temporary previews and exports expire after ${Math.round(
              (session?.limits.preview_ttl_seconds || 3600) / 60
            )} minutes. Original files are preserved as raw bytes until you delete the dataset.`}
      </section>
    </div>
  );
}
