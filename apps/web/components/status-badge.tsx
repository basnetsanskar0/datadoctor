"use client";

import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  ShieldAlert,
  XCircle,
} from "lucide-react";

type Variant =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "blocked"
  | "cancelled"
  | "error"
  | "warning"
  | "info"
  | "needs_review"
  | "clean"
  | "ready"
  | "published"
  | "expired"
  | "stale"
  | "ignored"
  | "open";

const STYLES: Record<string, { bg: string; label: string; icon: typeof CheckCircle2 }> = {
  queued: { bg: "bg-slate-100 text-slate-700 border-slate-200", label: "Queued", icon: Clock },
  running: { bg: "bg-sky-50 text-sky-700 border-sky-200", label: "Running", icon: Loader2 },
  succeeded: { bg: "bg-emerald-50 text-emerald-700 border-emerald-200", label: "Succeeded", icon: CheckCircle2 },
  failed: { bg: "bg-rose-50 text-rose-700 border-rose-200", label: "Failed", icon: XCircle },
  blocked: { bg: "bg-amber-50 text-amber-800 border-amber-200", label: "Blocked", icon: ShieldAlert },
  cancelled: { bg: "bg-slate-100 text-slate-600 border-slate-200", label: "Cancelled", icon: XCircle },
  error: { bg: "bg-rose-50 text-rose-700 border-rose-200", label: "Error", icon: XCircle },
  warning: { bg: "bg-amber-50 text-amber-800 border-amber-200", label: "Warning", icon: AlertTriangle },
  info: { bg: "bg-sky-50 text-sky-700 border-sky-200", label: "Info", icon: Activity },
  needs_review: { bg: "bg-amber-50 text-amber-800 border-amber-200", label: "Needs review", icon: AlertTriangle },
  clean: { bg: "bg-emerald-50 text-emerald-700 border-emerald-200", label: "No open issues", icon: CheckCircle2 },
  ready: { bg: "bg-sky-50 text-sky-700 border-sky-200", label: "Ready to review", icon: Clock },
  published: { bg: "bg-emerald-50 text-emerald-700 border-emerald-200", label: "Published", icon: CheckCircle2 },
  expired: { bg: "bg-slate-100 text-slate-600 border-slate-200", label: "Expired", icon: Clock },
  stale: { bg: "bg-amber-50 text-amber-800 border-amber-200", label: "Stale", icon: AlertTriangle },
  ignored: { bg: "bg-slate-100 text-slate-600 border-slate-200", label: "Ignored", icon: CheckCircle2 },
  open: { bg: "bg-amber-50 text-amber-800 border-amber-200", label: "Open", icon: AlertTriangle },
};

export function StatusBadge({ status, label }: { status: Variant | string; label?: string }) {
  const cfg = STYLES[status] || {
    bg: "bg-slate-100 text-slate-700 border-slate-200",
    label: status,
    icon: Activity,
  };
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${cfg.bg}`}
    >
      <Icon className={`h-3.5 w-3.5 ${status === "running" ? "animate-spin" : ""}`} aria-hidden="true" />
      <span>{label || cfg.label}</span>
    </span>
  );
}
