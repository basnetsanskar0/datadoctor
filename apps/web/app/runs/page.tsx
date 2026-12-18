"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDateTime } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";

export default function RunsPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["runs"],
    queryFn: () => api.listRuns(),
    refetchInterval: 4000,
  });

  const runs = data?.runs || [];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Execution runs</h1>
          <p className="text-xs text-slate-500">
            Ingest, scan, preview, publish, export, and deletion jobs in this workspace.
          </p>
        </div>
        <span className="text-xs text-slate-500 tabular-nums">{runs.length} recent</span>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Loading runs...
        </div>
      ) : runs.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          No runs recorded yet.
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-sm">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Kind</th>
                <th className="px-4 py-3">State</th>
                <th className="px-4 py-3">Stage</th>
                <th className="px-4 py-3 text-right">Attempt</th>
                <th className="px-4 py-3">Error</th>
                <th className="px-4 py-3">Created</th>
                <th className="px-4 py-3 text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {runs.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-2.5 font-mono text-xs font-medium text-slate-900">{r.kind}</td>
                  <td className="px-4 py-2.5">
                    <StatusBadge status={r.state} />
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-600">{r.stage}</td>
                  <td className="px-4 py-2.5 text-right text-xs tabular-nums text-slate-600">
                    {r.attempt}/{r.max_attempts}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-rose-700 font-mono">
                    {r.error_code || "—"}
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-500">{formatDateTime(r.created_at)}</td>
                  <td className="px-4 py-2.5 text-right">
                    <Link
                      href={`/run?id=${r.id}`}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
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
      )}
    </div>
  );
}
