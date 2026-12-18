"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDateTime, formatScore } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";

function VersionDetailInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("datasetId") || "";
  const versionId = searchParams.get("id") || "";

  const { data, isLoading } = useQuery({
    queryKey: ["version", versionId],
    queryFn: () => api.getVersion(versionId),
    enabled: Boolean(versionId),
  });

  if (!versionId) return <div className="p-6 text-sm text-rose-700">Missing version ID.</div>;
  if (isLoading) return <div className="p-6 text-sm text-slate-500">Loading version lineage...</div>;
  if (!data) return <div className="p-6 text-sm text-rose-700">Version not found.</div>;

  const { version, lineage, scans } = data;
  const datasetId = id || version.dataset_id;
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Link
          href={`/dataset?id=${datasetId}&tab=versions`}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to versions
        </Link>
        <h1 className="text-xl font-semibold text-slate-900 tabular-nums">
          Version v{version.sequence}{" "}
          <span className="text-sm font-normal text-slate-500">({version.kind})</span>
        </h1>
        <p className="font-mono text-xs text-slate-500">{version.id}</p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Lineage &amp; provenance</h2>
        <dl className="grid gap-3 sm:grid-cols-2 text-xs">
          <div>
            <dt className="text-slate-500">Row count</dt>
            <dd className="font-semibold tabular-nums mt-0.5">{version.row_count}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Created</dt>
            <dd className="mt-0.5">{formatDateTime(version.created_at)}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Original SHA-256</dt>
            <dd className="font-mono break-all mt-0.5">{lineage.original_sha256 || "—"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Parent version</dt>
            <dd className="font-mono mt-0.5">{lineage.parent_version_id || "Root upload"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Produced by run</dt>
            <dd className="font-mono mt-0.5">
              {lineage.produced_by_run_id ? (
                <Link href={`/run?id=${lineage.produced_by_run_id}`} className="text-accent-700 hover:underline">
                  {lineage.produced_by_run_id}
                </Link>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Approved preview</dt>
            <dd className="font-mono mt-0.5">{lineage.preview_id || "—"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Pipeline revision</dt>
            <dd className="font-mono mt-0.5">{lineage.pipeline_revision_id || "—"}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Approved by</dt>
            <dd className="mt-0.5">{lineage.approved_by || "—"}</dd>
          </div>
        </dl>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Scans on this version</h2>
        {scans.length === 0 ? (
          <p className="text-xs text-slate-500">No scans recorded for this version.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {scans.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2">
                <div className="flex items-center gap-3">
                  <span className="font-semibold tabular-nums">Score: {formatScore(s.score)}</span>
                  <StatusBadge status={s.needs_review ? "needs_review" : "clean"} />
                  <span className="text-slate-500 tabular-nums">{s.issue_count} issues</span>
                </div>
                <span className="text-slate-400">{formatDateTime(s.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export default function VersionDetailPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading version lineage...</div>}>
      <VersionDetailInner />
    </Suspense>
  );
}
