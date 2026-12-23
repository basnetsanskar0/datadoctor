"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Activity, ArrowRight } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDateTime } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState, Panel, Skeleton } from "@/components/ui/primitives";

export default function RunsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["runs"],
    queryFn: () => api.listRuns(),
    refetchInterval: 4000,
  });

  const runs = data?.runs || [];

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="font-mono text-[11px] uppercase tracking-wider text-brand">
            Execution telemetry
          </div>
          <h1 className="mt-0.5 text-xl font-semibold tracking-[-0.025em] text-ink-primary">
            Analysis History
          </h1>
          <p className="text-xs text-ink-secondary">
            Ingest, scan, preview, publish, export, and deletion runs in this workspace.
          </p>
        </div>
        <span className="font-mono text-xs text-ink-muted tabular-nums">{runs.length} recent</span>
      </div>

      {isLoading ? (
        <Panel className="p-4 space-y-2.5">
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </Panel>
      ) : runs.length === 0 ? (
        <EmptyState
          icon={<Activity className="h-5 w-5" />}
          title="No runs recorded yet"
          description="Ingest a dataset or launch the synthetic sample orders from Command Center to begin."
        />
      ) : (
        <Panel className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-line text-xs">
              <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                <tr>
                  <th className="px-4 py-3">Kind</th>
                  <th className="px-3 py-3">State</th>
                  <th className="px-3 py-3">Stage</th>
                  <th className="px-3 py-3 text-right">Attempt</th>
                  <th className="px-3 py-3">Error</th>
                  <th className="px-3 py-3">Created</th>
                  <th className="px-4 py-3 text-right">Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {runs.map((r) => (
                  <tr key={r.id} className="hover:bg-elevated/40">
                    <td className="px-4 py-2.5 font-mono font-medium text-ink-primary">{r.kind}</td>
                    <td className="px-3 py-2.5">
                      <StatusBadge status={r.state} />
                    </td>
                    <td className="px-3 py-2.5 font-mono text-ink-secondary">{r.stage}</td>
                    <td className="px-3 py-2.5 text-right font-mono tabular-nums text-ink-secondary">
                      {r.attempt}/{r.max_attempts}
                    </td>
                    <td className="px-3 py-2.5 font-mono text-rose-400">{r.error_code || "—"}</td>
                    <td className="px-3 py-2.5 text-ink-muted">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-2.5 text-right">
                      <Link
                        href={`/run?id=${r.id}`}
                        className="inline-flex items-center gap-1 rounded-md border border-line-strong bg-elevated px-2.5 py-1 text-[11px] font-medium text-ink-primary hover:border-brand/50 hover:text-brand"
                      >
                        Details
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
