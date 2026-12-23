"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, RotateCw } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDateTime } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";
import { Panel, Skeleton } from "@/components/ui/primitives";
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

  if (!id) return <div className="p-6 text-xs text-rose-400">Missing run ID.</div>;
  if (isLoading) return <Skeleton className="h-40 w-full" />;
  if (error || !data) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-6 text-xs text-rose-300">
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <Link
            href={`/dataset?id=${run.dataset_id}&tab=runs`}
            className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary hover:text-ink-primary"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to dataset
          </Link>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold text-ink-primary font-mono">{run.kind}</h1>
            <StatusBadge status={run.state} />
          </div>
          <p className="text-xs font-mono text-ink-muted">{run.id}</p>
        </div>
        {["failed", "cancelled"].includes(run.state) && (
          <button
            type="button"
            onClick={handleRetry}
            className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry run
          </button>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-4">
        <Panel className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">Stage</div>
          <div className="mt-1 font-mono text-sm font-semibold text-ink-primary">{run.stage}</div>
        </Panel>
        <Panel className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">Attempt</div>
          <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-ink-primary">
            {run.attempt} / {run.max_attempts}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">Started</div>
          <div className="mt-1 text-xs font-medium text-ink-secondary">
            {formatDateTime(run.started_at)}
          </div>
        </Panel>
        <Panel className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-ink-muted">Finished</div>
          <div className="mt-1 text-xs font-medium text-ink-secondary">
            {formatDateTime(run.finished_at)}
          </div>
        </Panel>
      </div>

      {run.error_message && (
        <div
          className={`rounded-xl border p-4 text-xs space-y-2 ${
            run.state === "blocked"
              ? "border-amber-500/35 bg-amber-500/10 text-amber-200"
              : "border-rose-500/35 bg-rose-500/10 text-rose-200"
          }`}
        >
          <div className="font-mono font-semibold">{run.error_code}</div>
          <p>{run.error_message}</p>
          {drift && (
            <div className="mt-2 grid gap-3 sm:grid-cols-2 rounded-lg border border-line bg-surface p-3">
              <div>
                <div className="font-semibold text-rose-400">Missing expected columns</div>
                <div className="mt-1 font-mono text-ink-primary">
                  {drift.missing_columns.length ? drift.missing_columns.join(", ") : "None"}
                </div>
              </div>
              <div>
                <div className="font-semibold text-amber-300">Unexpected new columns</div>
                <div className="mt-1 font-mono text-ink-primary">
                  {drift.added_columns.length ? drift.added_columns.join(", ") : "None"}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      <Panel className="p-5 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Progress events (value-free)
        </h2>
        <ol className="divide-y divide-line text-xs">
          {events.map((ev) => (
            <li key={ev.event_no} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="flex items-center gap-3">
                <span className="font-mono text-ink-muted tabular-nums">#{ev.event_no}</span>
                <span className="font-mono font-semibold text-ink-primary">{ev.message_code}</span>
                <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-brand">
                  {ev.stage}
                </span>
                {ev.counts && (
                  <span className="font-mono text-ink-secondary">{JSON.stringify(ev.counts)}</span>
                )}
              </div>
              <span className="text-ink-muted">{formatDateTime(ev.created_at)}</span>
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}

export default function RunDetailPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-ink-muted">Loading run...</div>}>
      <RunDetailInner />
    </Suspense>
  );
}
