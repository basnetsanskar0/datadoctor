"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RotateCw } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDateTime } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";
import type { SchemaDiff } from "@/lib/api/types";

function RunDetailInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") || "";
  const router = useRouter();
  const qc = useQueryClient();

  const { data, isLoading, error } = useQuery({
    queryKey: ["run", id],
    queryFn: () => api.getRun(id),
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const st = q.state.data?.run.state;
      return st && ["queued", "running"].includes(st) ? 1000 : false;
    },
  });

  if (!id) return <div className="p-6 text-sm text-rose-700">Missing run ID.</div>;
  if (isLoading) return <div className="p-6 text-sm text-slate-500">Loading run...</div>;
  if (error || !data) {
    return (
      <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-800">
        Run not found.
      </div>
    );
  }

  const { run, events } = data;
  const drift =
    run.error_code === "SCHEMA_DRIFT" && run.error_detail
      ? (run.error_detail as unknown as SchemaDiff)
      : null;

  async function handleRetry() {
    const res = await api.retryRun(run.id);
    await qc.invalidateQueries({ queryKey: ["runs"] });
    router.push(`/run?id=${res.run_id}`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={`/dataset?id=${run.dataset_id}&tab=runs`}
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to dataset
          </Link>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-slate-900 font-mono">{run.kind}</h1>
            <StatusBadge status={run.state} />
          </div>
          <p className="text-xs font-mono text-slate-500">{run.id}</p>
        </div>
        {["failed", "cancelled"].includes(run.state) && (
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1.5 rounded-lg bg-accent-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-accent-700"
          >
            <RotateCw className="h-4 w-4" aria-hidden="true" />
            Retry run
          </button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Stage</div>
          <div className="mt-1 font-mono text-sm font-semibold">{run.stage}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Attempt</div>
          <div className="mt-1 text-sm font-semibold tabular-nums">
            {run.attempt} / {run.max_attempts}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Started</div>
          <div className="mt-1 text-xs font-medium">{formatDateTime(run.started_at)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Finished</div>
          <div className="mt-1 text-xs font-medium">{formatDateTime(run.finished_at)}</div>
        </div>
      </div>

      {run.error_message && (
        <div
          className={`rounded-xl border p-4 text-sm space-y-2 ${
            run.state === "blocked"
              ? "border-amber-200 bg-amber-50 text-amber-900"
              : "border-rose-200 bg-rose-50 text-rose-900"
          }`}
        >
          <div className="font-mono text-xs font-semibold">{run.error_code}</div>
          <p>{run.error_message}</p>
          {drift && (
            <div className="mt-2 grid gap-3 sm:grid-cols-2 rounded-lg border border-amber-200 bg-white p-3 text-xs">
              <div>
                <div className="font-semibold text-rose-700">Missing expected columns</div>
                <div className="mt-1 font-mono">
                  {drift.missing_columns.length ? drift.missing_columns.join(", ") : "None"}
                </div>
              </div>
              <div>
                <div className="font-semibold text-amber-800">Unexpected new columns</div>
                <div className="mt-1 font-mono">
                  {drift.added_columns.length ? drift.added_columns.join(", ") : "None"}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Progress events (value-free)</h2>
        <ol className="divide-y divide-slate-100 text-xs">
          {events.map((ev) => (
            <li key={ev.event_no} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="flex items-center gap-3">
                <span className="font-mono text-slate-400 tabular-nums">#{ev.event_no}</span>
                <span className="font-mono font-semibold text-slate-800">{ev.message_code}</span>
                <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-slate-600">
                  {ev.stage}
                </span>
                {ev.counts && (
                  <span className="font-mono text-slate-500">{JSON.stringify(ev.counts)}</span>
                )}
              </div>
              <span className="text-slate-400">{formatDateTime(ev.created_at)}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export default function RunDetailPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading run...</div>}>
      <RunDetailInner />
    </Suspense>
  );
}
