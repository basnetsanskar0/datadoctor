"use client";

import { useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { api, ApiError } from "@/lib/api/client";
import type { RunEventItem, RunItem, SessionInfo } from "@/lib/api/types";
import { formatBytes } from "@/lib/formatting/format";

interface UploadDropzoneProps {
  session?: SessionInfo;
  onSuccess: (datasetId: string) => void;
  autoFocus?: boolean;
}

const EVENT_LABELS: Record<string, string> = {
  RUN_QUEUED: "Staged raw bytes and queued ingest job",
  RUN_CLAIMED: "Checking rows and column names",
  INGEST_COMMITTED: "Parquet snapshot and column profile committed",
};

export function UploadDropzone({ session, onSuccess }: UploadDropzoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [sheet, setSheet] = useState(1);
  const [name, setName] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const [activeRun, setActiveRun] = useState<RunItem | null>(null);
  const [runEvents, setRunEvents] = useState<RunEventItem[]>([]);
  const [busy, setBusy] = useState(false);

  const disabled = session?.uploads_enabled === false;
  const maxBytes = session?.limits.max_upload_bytes || 10 * 1024 * 1024;
  const maxRows = session?.limits.max_rows || 100_000;
  const maxCols = session?.limits.max_columns || 100;

  function pickFile(candidate: File | null) {
    setSheet(1);
    setValidationError(null);
    setActiveRun(null);
    setRunEvents([]);
    setUploadPct(null);
    if (!candidate) {
      setFile(null);
      return;
    }
    if (!/\.(csv|xlsx)$/i.test(candidate.name) && candidate.type !== "text/csv") {
      setValidationError("Choose a UTF-8 CSV or an Excel workbook (.xlsx).");
      setFile(null);
      return;
    }
    if (candidate.size === 0) {
      setValidationError("This file is 0 bytes. Choose a file with at least a header row.");
      setFile(null);
      return;
    }
    if (candidate.size > maxBytes) {
      setValidationError(
        `File is ${formatBytes(candidate.size)}, which exceeds the ${formatBytes(maxBytes)} limit.`
      );
      setFile(null);
      return;
    }
    setFile(candidate);
    if (!name.trim() || name === file?.name.replace(/\.(csv|xlsx)$/i, "")) {
      setName(candidate.name.replace(/\.(csv|xlsx)$/i, ""));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!file || disabled || busy) return;

    setValidationError(null);
    setBusy(true);
    setUploadPct(0);
    setRunEvents([]);
    setActiveRun(null);

    try {
      const dsName = name.trim() || file.name.replace(/\.(csv|xlsx)$/i, "") || "Untitled dataset";
      const ds = await api.createDataset(dsName);
      const { run_id } = await api.uploadCsvWithProgress(ds.id, file, (pct) => setUploadPct(pct), sheet);

      // Poll real backend run state and real run_events
      const start = Date.now();
      let delay = 220;
      while (Date.now() - start < 45_000) {
        const res = await api.getRun(run_id);
        setActiveRun(res.run);
        setRunEvents(res.events);
        if (res.run.state === "succeeded") {
          onSuccess(ds.id);
          return;
        }
        if (["failed", "blocked", "cancelled"].includes(res.run.state)) {
          setValidationError(
            res.run.error_message || `Ingest failed (${res.run.error_code || res.run.state}).`
          );
          setBusy(false);
          return;
        }
        await new Promise((r) => setTimeout(r, delay));
        delay = Math.min(1000, Math.round(delay * 1.2));
      }
      setValidationError("Timed out waiting for background worker. Check Analysis History.");
      setBusy(false);
    } catch (err) {
      const msg = err instanceof ApiError ? `${err.code}: ${err.message}` : (err as Error).message;
      setValidationError(msg);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      {/* Drop target */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!disabled && !busy) setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (disabled || busy) return;
          const dropped = e.dataTransfer.files?.[0] || null;
          pickFile(dropped);
        }}
        onClick={() => !disabled && !busy && inputRef.current?.click()}
        role="button"
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === " ") && !disabled && !busy) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        aria-label="Upload CSV or Excel file"
        className={`group relative flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-6 text-center transition-all duration-150 ${
          disabled
            ? "cursor-not-allowed border-line bg-subtle opacity-60"
            : dragging
            ? "cursor-copy border-brand bg-brand-muted"
            : "cursor-pointer border-line-strong bg-canvas/50 hover:border-brand/70 hover:bg-elevated/40"
        }`}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.xlsx,text/csv"
          disabled={disabled || busy}
          onChange={(e) => pickFile(e.target.files?.[0] || null)}
          className="hidden"
        />
        <div
          className={`flex h-9 w-9 items-center justify-center rounded-lg border transition-colors ${
            dragging
              ? "border-brand bg-brand-muted text-brand"
              : "border-line-strong bg-elevated text-ink-secondary group-hover:text-brand"
          }`}
        >
          <Upload className="h-4 w-4" aria-hidden="true" />
        </div>
        <p className="mt-2.5 text-xs font-medium text-ink-primary">
          {disabled
            ? "Arbitrary uploads are disabled in sample mode"
            : dragging
            ? "Drop to select this file"
            : "Drop a CSV or Excel file here, or browse"}
        </p>
        <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
          Max {formatBytes(maxBytes)} · {maxRows.toLocaleString()} rows · {maxCols}{" "}
          cols
        </p>
      </div>

      {/* Selected file preview */}
      {file && (
        <div className="space-y-2.5 rounded-lg border border-line-strong bg-elevated/60 p-3 animate-fade-in">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <FileSpreadsheet className="h-4 w-4 shrink-0 text-brand" aria-hidden="true" />
              <div className="min-w-0">
                <p className="truncate font-mono text-xs font-medium text-ink-primary">{file.name}</p>
                <p className="text-[11px] text-ink-muted tabular-nums">{formatBytes(file.size)}</p>
              </div>
            </div>
            {!busy && (
              <button
                type="button"
                onClick={() => pickFile(null)}
                aria-label="Remove selected file"
                className="rounded p-1 text-ink-muted hover:bg-surface hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-ink-secondary">
              Dataset name
            </span>
            <input
              type="text"
              value={name}
              disabled={busy}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Monthly orders"
              className="w-full rounded-md border border-line-strong bg-canvas px-2.5 py-1.5 text-xs text-ink-primary placeholder:text-ink-muted focus:border-brand focus:outline-none disabled:opacity-50"
            />
          </label>

          {/\.xlsx$/i.test(file.name) && (
            <label className="block text-xs text-ink-secondary">
              Worksheet number (from left, including hidden sheets)
              <input type="number" min={1} max={2000} required disabled={busy}
                className="my-2 block w-full rounded-md border bg-canvas p-2"
                value={sheet || ""} onChange={e => setSheet(Number(e.target.value))} />
              Use row 1 for headers. Paste formulas as values before importing.
            </label>
          )}
          {/* Real byte upload progress */}
          {uploadPct !== null && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px] text-ink-secondary tabular-nums">
                <span>Uploading file</span>
                <span className="font-mono">{uploadPct}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-canvas">
                <div
                  className="h-full rounded-full bg-brand transition-all duration-150"
                  style={{ width: `${uploadPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Real backend run events */}
          {runEvents.length > 0 && (
            <div className="space-y-1.5 border-t border-line pt-2">
              {runEvents.map((ev) => (
                <div key={ev.event_no} className="flex items-center gap-2 text-[11px]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                  <span className="text-ink-secondary">
                    {EVENT_LABELS[ev.message_code] || ev.message_code}
                  </span>
                </div>
              ))}
              {activeRun && !["succeeded", "failed", "blocked"].includes(activeRun.state) && (
                <div className="flex items-center gap-2 text-[11px] text-sky-400">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>Stage: {activeRun.stage}</span>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-between pt-1">
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
              Text IDs keep leading zeros
            </span>
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-md bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink transition-colors hover:bg-brand-strong disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {busy ? "Importing..." : "Import & inspect"}
            </button>
          </div>
        </div>
      )}

      {validationError && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400"
        >
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{validationError}</span>
        </div>
      )}
    </form>
  );
}
