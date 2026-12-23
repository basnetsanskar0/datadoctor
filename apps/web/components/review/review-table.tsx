"use client";

import { ArrowRight, MinusCircle, Pencil } from "lucide-react";
import type { PreviewChange } from "@/lib/api/types";
import { formatCellVisible } from "@/lib/formatting/format";

export function ReviewDiffTable({ changes }: { changes: PreviewChange[] }) {
  if (changes.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line-strong bg-canvas/50 p-6 text-center text-xs text-ink-muted">
        No cell edits or row removals proposed by this recipe.
      </div>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-line bg-canvas/50">
      <table className="min-w-full divide-y divide-line text-xs">
        <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
          <tr>
            <th className="px-4 py-2.5">Record</th>
            <th className="px-4 py-2.5">Step</th>
            <th className="px-4 py-2.5">Action / Field</th>
            <th className="px-4 py-2.5">Before</th>
            <th className="px-2 py-2.5 text-center" aria-label="Direction"></th>
            <th className="px-4 py-2.5">After</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {changes.map((c, idx) => (
            <tr
              key={`${c.step}-${c.record}-${c.field || "row"}-${idx}`}
              className={c.removed ? "bg-rose-500/5" : "hover:bg-elevated/40"}
            >
              <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-ink-primary">
                #{c.record}
              </td>
              <td className="px-4 py-2.5 font-mono text-ink-muted">{c.step}</td>
              <td className="px-4 py-2.5">
                {c.removed ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-rose-400">
                    <MinusCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    Remove exact duplicate
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 font-medium text-ink-primary">
                    <Pencil className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
                    <span className="font-mono">{c.field}</span>
                  </span>
                )}
              </td>
              <td className="px-4 py-2.5 font-mono">
                {c.removed ? (
                  <span className="text-ink-secondary">Identical to record #{c.retained}</span>
                ) : (
                  <span className="rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-rose-300 line-through decoration-rose-400/70">
                    {formatCellVisible(c.before)}
                  </span>
                )}
              </td>
              <td className="px-2 py-2.5 text-center text-ink-muted">
                <ArrowRight className="mx-auto h-3.5 w-3.5" aria-hidden="true" />
              </td>
              <td className="px-4 py-2.5 font-mono">
                {c.removed ? (
                  <span className="inline-block whitespace-nowrap rounded border border-rose-500/30 bg-rose-500/15 px-1.5 py-0.5 font-medium text-rose-300">
                    Dropped (retain #{c.retained})
                  </span>
                ) : (
                  <span className="inline-block whitespace-nowrap rounded border border-emerald-500/25 bg-emerald-500/10 px-1.5 py-0.5 font-medium text-emerald-300">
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
