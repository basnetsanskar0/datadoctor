"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { api } from "@/lib/api/client";
import { formatDateTime, formatScore } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";
import { Panel, Skeleton } from "@/components/ui/primitives";

function VersionDetailInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("datasetId") || "";
  const versionId = searchParams.get("id") || "";

  const { data, isLoading } = useQuery({
    queryKey: ["version", versionId],
    queryFn: () => api.getVersion(versionId),
    enabled: Boolean(versionId),
  });

  if (!versionId) return <div className="p-6 text-xs text-rose-400">Missing version ID.</div>;
  if (isLoading) return <Skeleton className="h-48 w-full" />;
  if (!data) return <div className="p-6 text-xs text-rose-400">Version not found.</div>;

  const { version, lineage, scans } = data;
  const datasetId = id || version.dataset_id;
  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <Link
          href={`/dataset?id=${datasetId}&tab=versions`}
          className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary hover:text-ink-primary"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to versions
        </Link>
        <h1 className="text-xl font-semibold text-ink-primary tabular-nums">
          Version v{version.sequence}{" "}
          <span className="text-sm font-normal text-ink-muted">({version.kind})</span>
        </h1>
        <p className="font-mono text-xs text-ink-muted">{version.id}</p>
      </div>

      <Panel className="p-5 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Lineage &amp; provenance
        </h2>
        <dl className="grid gap-3.5 sm:grid-cols-2 text-xs">
          <div>
            <dt className="text-ink-muted">Row count</dt>
            <dd className="font-mono font-semibold tabular-nums mt-0.5 text-ink-primary">
              {version.row_count.toLocaleString()}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted">Created</dt>
            <dd className="mt-0.5 text-ink-secondary">{formatDateTime(version.created_at)}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Original SHA-256</dt>
            <dd className="font-mono break-all mt-0.5 text-ink-primary">
              {lineage.original_sha256 || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted">Parent version</dt>
            <dd className="font-mono mt-0.5 text-ink-secondary">
              {lineage.parent_version_id || "Root upload"}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted">Produced by run</dt>
            <dd className="font-mono mt-0.5">
              {lineage.produced_by_run_id ? (
                <Link href={`/run?id=${lineage.produced_by_run_id}`} className="text-brand hover:underline">
                  {lineage.produced_by_run_id}
                </Link>
              ) : (
                "—"
              )}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted">Approved preview</dt>
            <dd className="font-mono mt-0.5 text-ink-secondary">{lineage.preview_id || "—"}</dd>
          </div>
          <div>
            <dt className="text-ink-muted">Pipeline revision</dt>
            <dd className="font-mono mt-0.5 text-ink-secondary">
              {lineage.pipeline_revision_id || "—"}
            </dd>
          </div>
          <div>
            <dt className="text-ink-muted">Approved by</dt>
            <dd className="mt-0.5 text-ink-secondary">{lineage.approved_by || "—"}</dd>
          </div>
        </dl>
      </Panel>

      <Panel className="p-5 space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-muted">
          Scans on this version
        </h2>
        {scans.length === 0 ? (
          <p className="text-xs text-ink-muted">No scans recorded for this version.</p>
        ) : (
          <ul className="divide-y divide-line text-xs">
            {scans.map((s) => (
              <li key={s.id} className="flex items-center justify-between py-2.5">
                <div className="flex items-center gap-3">
                  <span className="font-mono font-semibold tabular-nums text-ink-primary">
                    Score: {formatScore(s.score)}
                  </span>
                  <StatusBadge status={s.needs_review ? "needs_review" : "clean"} />
                  <span className="text-ink-muted tabular-nums">{s.issue_count} issues</span>
                </div>
                <span className="text-ink-muted">{formatDateTime(s.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

export default function VersionDetailPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-ink-muted">Loading version lineage...</div>}>
      <VersionDetailInner />
    </Suspense>
  );
}
