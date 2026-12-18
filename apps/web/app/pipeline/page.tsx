"use client";

import { Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api/client";

function PipelineRedirectInner() {
  const searchParams = useSearchParams();
  const id = searchParams.get("id") || "";
  const { data } = useQuery({ queryKey: ["datasets"], queryFn: api.listDatasets });

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
      <h1 className="text-lg font-semibold text-slate-900">Pipeline {id}</h1>
      <p className="text-sm text-slate-600">
        Open your dataset and switch to the <strong>DataFlow</strong> tab to edit, save revisions,
        and replay this pipeline against any version.
      </p>
      <div className="flex flex-wrap gap-2">
        {(data?.datasets || []).map((ds) => (
          <Link
            key={ds.id}
            href={`/dataset?id=${ds.id}&tab=dataflow`}
            className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-accent-700 hover:bg-slate-50"
          >
            Open {ds.name} → DataFlow
          </Link>
        ))}
      </div>
    </div>
  );
}

export default function PipelineRedirectPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-500">Loading pipeline...</div>}>
      <PipelineRedirectInner />
    </Suspense>
  );
}
