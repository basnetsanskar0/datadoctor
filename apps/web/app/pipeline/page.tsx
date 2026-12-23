"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";
import { Panel } from "@/components/ui/primitives";

function PipelineRedirectInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") || "";
  const { data } = useQuery({ queryKey: ["datasets"], queryFn: api.listDatasets });

  return (
    <Panel className="p-6 space-y-3">
      <h1 className="text-base font-semibold text-ink-primary">Pipeline {id}</h1>
      <p className="text-xs text-ink-secondary">
        Open your dataset and switch to the <strong>DataFlow</strong> tab to edit, save revisions,
        and replay this pipeline against any version.
      </p>
      <div className="flex flex-wrap gap-2">
        {(data?.datasets || []).map((ds) => (
          <Link
            key={ds.id}
            href={`/dataset?id=${ds.id}&tab=dataflow`}
            className="rounded-md border border-line-strong bg-elevated px-3 py-1.5 text-xs font-medium text-brand hover:border-brand/50"
          >
            Open {ds.name} → DataFlow
          </Link>
        ))}
      </div>
    </Panel>
  );
}

export default function PipelineRedirectPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-ink-muted">Loading pipeline...</div>}>
      <PipelineRedirectInner />
    </Suspense>
  );
}
