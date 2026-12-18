"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, EyeOff, Plus, RotateCcw } from "lucide-react";
import { api } from "@/lib/api/client";
import type { FindingItem, SuggestedStep } from "@/lib/api/types";
import { formatCellVisible } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";

export function FindingCard({
  finding,
  onAddSuggestion,
  onUpdated,
}: {
  finding: FindingItem;
  onAddSuggestion: (s: SuggestedStep) => void;
  onUpdated: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [cursor, setCursor] = useState(0);
  const [ignoring, setIgnoring] = useState(false);
  const [reason, setReason] = useState(finding.review_reason || "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const { data: evData, isLoading } = useQuery({
    queryKey: ["finding-records", finding.id, cursor],
    queryFn: () => api.getFindingRecords(finding.id, cursor, 20),
    enabled: expanded,
  });

  async function submitIgnore() {
    if (!reason.trim()) {
      setErr("Provide a short reason for ignoring this finding.");
      return;
    }
    setSaving(true);
    setErr(null);
    try {
      await api.updateFinding(finding.id, "ignored", reason.trim());
      setIgnoring(false);
      onUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to update finding");
    } finally {
      setSaving(false);
    }
  }

  async function reopen() {
    setSaving(true);
    try {
      await api.updateFinding(finding.id, "open");
      onUpdated();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className={`rounded-xl border bg-white p-4 shadow-sm ${
        finding.review_status === "ignored" ? "border-slate-200 opacity-75" : "border-slate-200"
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={finding.severity} />
            <StatusBadge status={finding.review_status} />
            <span className="font-mono text-xs text-slate-500">{finding.code}</span>
            {finding.column && (
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700">
                {finding.column}
              </span>
            )}
            <span className="text-xs font-medium text-slate-600 tabular-nums">
              {finding.affected_count} / {finding.eligible_count} affected
            </span>
          </div>
          <p className="text-sm font-medium text-slate-900">{finding.message}</p>
          <p className="text-xs text-slate-600">{finding.risk}</p>
          {finding.review_status === "ignored" && finding.review_reason && (
            <p className="text-xs text-slate-500 italic">
              Ignored reason: {finding.review_reason} (underlying score is unchanged)
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {finding.review_status === "open" ? (
            <button
              type="button"
              onClick={() => setIgnoring((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              Ignore
            </button>
          ) : (
            <button
              type="button"
              onClick={reopen}
              disabled={saving}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reopen
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Evidence
          </button>
        </div>
      </div>

      {finding.suggested_steps.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <span className="text-xs font-medium text-slate-500">Suggested fixes:</span>
          {finding.suggested_steps.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onAddSuggestion(s)}
              title={s.reason}
              className="inline-flex items-center gap-1 rounded-md border border-accent-200 bg-accent-50 px-2.5 py-1 text-xs font-medium text-accent-800 hover:bg-accent-100"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {s.label}
            </button>
          ))}
        </div>
      )}

      {ignoring && (
        <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
          <label className="block text-xs font-medium text-slate-700">
            Reason for ignoring (required; does not change quality measurements)
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Confirmed with source system owner"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
            />
          </label>
          {err && <p className="text-xs text-rose-700">{err}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={submitIgnore}
              disabled={saving}
              className="rounded-md bg-slate-800 px-3 py-1 text-xs font-medium text-white hover:bg-slate-900"
            >
              Save ignore status
            </button>
            <button
              type="button"
              onClick={() => setIgnoring(false)}
              className="rounded-md border border-slate-200 bg-white px-3 py-1 text-xs font-medium text-slate-600"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {expanded && (
        <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
          {isLoading ? (
            <div className="p-4 text-xs text-slate-500">Loading evidence records...</div>
          ) : (
            <>
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left font-medium text-slate-500">
                  <tr>
                    <th className="px-3 py-2">Record</th>
                    <th className="px-3 py-2">Original value</th>
                    <th className="px-3 py-2">Explanation</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(evData?.records || []).map((rec, i) => (
                    <tr key={`${rec.record_id}-${i}`}>
                      <td className="px-3 py-2 font-mono font-semibold tabular-nums text-slate-700">
                        #{rec.record_id}
                        {rec.first_record_id ? (
                          <span className="ml-1 font-normal text-slate-400">
                            (first #{rec.first_record_id})
                          </span>
                        ) : null}
                      </td>
                      <td className="px-3 py-2 font-mono text-slate-900">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5">
                          {formatCellVisible(rec.value)}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-slate-600">{rec.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {evData && evData.total > 20 && (
                <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                  <span className="text-slate-500 tabular-nums">
                    Showing {cursor + 1}–{Math.min(cursor + 20, evData.total)} of {evData.total}
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={cursor === 0}
                      onClick={() => setCursor(Math.max(0, cursor - 20))}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={evData.next_cursor === null}
                      onClick={() => evData.next_cursor !== null && setCursor(evData.next_cursor)}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
