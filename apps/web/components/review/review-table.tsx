"use client";

import { ArrowRight, MinusCircle, Pencil } from "lucide-react";
import type { PreviewChange } from "@/lib/api/types";
import { formatCellVisible } from "@/lib/formatting/format";

export function ReviewDiffTable({ changes }: { changes: PreviewChange[] }) {
  if (changes.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-sm text-slate-600">
        No cell edits or row removals proposed by this recipe.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wider text-slate-500">
          <tr>
            <th className="px-4 py-2.5">Record</th>
            <th className="px-4 py-2.5">Step</th>
            <th className="px-4 py-2.5">Action / Field</th>
            <th className="px-4 py-2.5">Before</th>
            <th className="px-4 py-2.5 text-center" aria-label="Direction"></th>
            <th className="px-4 py-2.5">After</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {changes.map((c, idx) => (
            <tr
              key={`${c.step}-${c.record}-${c.field || "row"}-${idx}`}
              className={c.removed ? "bg-rose-50/40" : "hover:bg-slate-50/60"}
            >
              <td className="px-4 py-2.5 font-mono text-xs font-semibold tabular-nums text-slate-700">
                #{c.record}
              </td>
              <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{c.step}</td>
              <td className="px-4 py-2.5">
                {c.removed ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
                    <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove exact duplicate
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                    <Pencil className="h-3.5 w-3.5 text-accent-600" aria-hidden="true" />
                    <span className="font-mono text-xs">{c.field}</span>
                  </span>
                )}
              </td>
              <td className="px-4 py-2.5 font-mono text-xs">
                {c.removed ? (
                  <span className="text-slate-600">Identical to record #{c.retained}</span>
                ) : (
                  <span className="rounded bg-rose-50 px-1.5 py-0.5 text-rose-800 line-through decoration-rose-400">
                    {formatCellVisible(c.before)}
                  </span>
                )}
              </td>
              <td className="px-2 py-2.5 text-center text-slate-400">
                <ArrowRight className="mx-auto h-3.5 w-3.5" aria-hidden="true" />
              </td>
              <td className="px-4 py-2.5 font-mono text-xs">
                {c.removed ? (
                  <span className="rounded bg-rose-100 px-1.5 py-0.5 font-medium text-rose-800">
                    Dropped (retain #{c.retained})
                  </span>
                ) : (
                  <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-medium text-emerald-800">
                    {formatCellVisible(c.after)}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
