"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  EyeOff,
  HelpCircle,
  Plus,
  RotateCcw,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { api } from "@/lib/api/client";
import type { FindingItem, SuggestedStep } from "@/lib/api/types";
import { formatCellVisible } from "@/lib/formatting/format";
import { StatusBadge } from "@/components/status-badge";

const DETECTION_LOGIC: Record<string, string> = {
  missing:
    "Evaluated every cell in a confirmed required column; blank or whitespace-only strings fail completeness.",
  iso_date:
    "Parsed each nonblank cell against strict ISO calendar validation (YYYY-MM-DD, verifying real month/day bounds).",
  nonnegative_money:
    "Matched each nonblank cell against exact nonnegative decimal currency syntax with at most two fractional digits.",
  one_of:
    "Checked each nonblank cell using exact literal membership (case- and whitespace-sensitive) against your confirmed allowed list.",
  duplicate_row:
    "Compared complete key tuples and verified that every business column matches an earlier source record.",
  key_conflict:
    "Detected a repeated complete key whose other business columns differ from the earliest record. Exact deduplication will never drop conflicts.",
};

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

  const pct =
    finding.eligible_count > 0
      ? ((finding.affected_count / finding.eligible_count) * 100).toFixed(1)
      : "0.0";

  return (
    <div
      className={`rounded-xl border transition-colors bg-surface ${
        finding.review_status === "ignored"
          ? "border-line opacity-70"
          : expanded
          ? "border-line-strong"
          : "border-line hover:border-line-strong"
      }`}
    >
      {/* Header row */}
      <div className="p-4 flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={finding.severity} />
            {finding.review_status === "ignored" && <StatusBadge status="ignored" />}
            <span className="rounded bg-elevated px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
              {finding.code}
            </span>
            {finding.column && (
              <span className="rounded border border-line bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-brand">
                {finding.column}
              </span>
            )}
            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
              {finding.affected_count} / {finding.eligible_count} affected ({pct}%)
            </span>
          </div>
          <p className="text-sm font-medium text-ink-primary">{finding.message}</p>
          {finding.review_status === "ignored" && finding.review_reason && (
            <p className="text-xs text-ink-muted italic">
              Ignored: {finding.review_reason} (underlying score unchanged)
            </p>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {finding.review_status === "open" ? (
            <button
              type="button"
              onClick={() => setIgnoring((v) => !v)}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary transition-colors hover:border-line-strong hover:text-ink-primary"
            >
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              Ignore
            </button>
          ) : (
            <button
              type="button"
              onClick={reopen}
              disabled={saving}
              className="inline-flex items-center gap-1 rounded-md border border-line bg-canvas px-2.5 py-1 text-[11px] font-medium text-ink-secondary hover:text-ink-primary"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reopen
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-line-strong bg-elevated px-2.5 py-1 text-[11px] font-medium text-ink-primary transition-colors hover:border-brand/50"
          >
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 text-ink-muted" aria-hidden="true" />
            )}
            Inspect evidence
          </button>
        </div>
      </div>

      {/* Quick suggested actions strip */}
      {finding.suggested_steps.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-line bg-sidebar/60 px-4 py-2.5">
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted">
            <Wrench className="h-3 w-3 text-brand" aria-hidden="true" />
            Suggested fix:
          </span>
          {finding.suggested_steps.map((s, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => onAddSuggestion(s)}
              title={s.reason}
              className="inline-flex items-center gap-1 rounded-md border border-brand/35 bg-brand-muted px-2.5 py-1 text-[11px] font-medium text-brand transition-colors hover:bg-brand/20"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              {s.label}
            </button>
          ))}
        </div>
      )}

      {/* Ignore form */}
      {ignoring && (
        <div className="border-t border-line bg-canvas/60 p-4 space-y-2.5 animate-fade-in">
          <label className="block text-xs font-medium text-ink-secondary">
            Reason for ignoring (required — review status only, measurements stay unchanged)
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Verified with finance owner"
              className="mt-1.5 w-full rounded-md border border-line-strong bg-surface px-3 py-1.5 text-xs text-ink-primary placeholder:text-ink-muted focus:border-brand focus:outline-none"
            />
          </label>
          {err && <p className="text-xs text-rose-400">{err}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={submitIgnore}
              disabled={saving}
              className="rounded-md bg-brand px-3 py-1 text-xs font-semibold text-brand-ink hover:bg-brand-strong"
            >
              Save ignore status
            </button>
            <button
              type="button"
              onClick={() => setIgnoring(false)}
              className="rounded-md border border-line-strong bg-surface px-3 py-1 text-xs font-medium text-ink-secondary hover:text-ink-primary"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Investigative detail panel */}
      {expanded && (
        <div className="border-t border-line bg-canvas/40 p-4 space-y-4 animate-fade-in">
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-lg border border-line bg-surface p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                Why it matters
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">{finding.risk}</p>
            </div>
            <div className="rounded-lg border border-line bg-surface p-3 space-y-1">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-ink-muted">
                <HelpCircle className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                How it was detected
              </div>
              <p className="text-xs text-ink-secondary leading-relaxed">
                {DETECTION_LOGIC[finding.code] ||
                  `Evaluated deterministic rule "${finding.rule_id}" across all eligible records.`}
              </p>
            </div>
          </div>

          <div className="overflow-hidden rounded-lg border border-line bg-surface">
            {isLoading ? (
              <div className="p-4 text-xs text-ink-muted">Loading affected records...</div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="min-w-full divide-y divide-line text-xs">
                    <thead className="bg-sidebar text-left text-[11px] font-medium uppercase tracking-wider text-ink-muted">
                      <tr>
                        <th className="px-3 py-2">Source Record</th>
                        <th className="px-3 py-2">Exact Original Value</th>
                        <th className="px-3 py-2">Diagnostic Explanation</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {(evData?.records || []).map((rec, i) => (
                        <tr key={`${rec.record_id}-${i}`} className="hover:bg-elevated/40">
                          <td className="px-3 py-2 font-mono font-semibold tabular-nums text-ink-primary whitespace-nowrap">
                            #{rec.record_id}
                            {rec.first_record_id ? (
                              <span className="ml-1.5 font-normal text-ink-muted">
                                (first #{rec.first_record_id})
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 font-mono">
                            <span className="rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-rose-300">
                              {formatCellVisible(rec.value)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-ink-secondary">{rec.detail}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {evData && evData.total > 20 && (
                  <div className="flex items-center justify-between border-t border-line bg-sidebar px-3 py-2 text-xs">
                    <span className="text-ink-muted tabular-nums">
                      Showing {cursor + 1}–{Math.min(cursor + 20, evData.total)} of {evData.total}
                    </span>
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={cursor === 0}
                        onClick={() => setCursor(Math.max(0, cursor - 20))}
                        className="rounded border border-line-strong bg-surface px-2 py-0.5 text-ink-primary disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={evData.next_cursor === null}
                        onClick={() => evData.next_cursor !== null && setCursor(evData.next_cursor)}
                        className="rounded border border-line-strong bg-surface px-2 py-0.5 text-ink-primary disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
