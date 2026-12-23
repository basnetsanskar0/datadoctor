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

const STYLES: Record<string, { cls: string; dot: string; label: string; icon: typeof CheckCircle2 }> = {
  queued: {
    cls: "bg-elevated text-ink-secondary border-line-strong",
    dot: "bg-ink-muted",
    label: "Queued",
    icon: Clock,
  },
  running: {
    cls: "bg-sky-500/10 text-sky-400 border-sky-500/25",
    dot: "bg-sky-400",
    label: "Running",
    icon: Loader2,
  },
  succeeded: {
    cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
    dot: "bg-emerald-400",
    label: "Succeeded",
    icon: CheckCircle2,
  },
  failed: {
    cls: "bg-rose-500/10 text-rose-400 border-rose-500/25",
    dot: "bg-rose-400",
    label: "Failed",
    icon: XCircle,
  },
  blocked: {
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/25",
    dot: "bg-amber-400",
    label: "Blocked",
    icon: ShieldAlert,
  },
  cancelled: {
    cls: "bg-elevated text-ink-muted border-line",
    dot: "bg-ink-muted",
    label: "Cancelled",
    icon: XCircle,
  },
  error: {
    cls: "bg-rose-500/10 text-rose-400 border-rose-500/25",
    dot: "bg-rose-400",
    label: "Critical",
    icon: XCircle,
  },
  warning: {
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/25",
    dot: "bg-amber-400",
    label: "Warning",
    icon: AlertTriangle,
  },
  info: {
    cls: "bg-sky-500/10 text-sky-400 border-sky-500/25",
    dot: "bg-sky-400",
    label: "Info",
    icon: Activity,
  },
  needs_review: {
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/25",
    dot: "bg-amber-400",
    label: "Needs review",
    icon: AlertTriangle,
  },
  clean: {
    cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
    dot: "bg-emerald-400",
    label: "Healthy",
    icon: CheckCircle2,
  },
  ready: {
    cls: "bg-sky-500/10 text-sky-400 border-sky-500/25",
    dot: "bg-sky-400",
    label: "Ready to review",
    icon: Clock,
  },
  published: {
    cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/25",
    dot: "bg-emerald-400",
    label: "Published",
    icon: CheckCircle2,
  },
  expired: {
    cls: "bg-elevated text-ink-muted border-line",
    dot: "bg-ink-muted",
    label: "Expired",
    icon: Clock,
  },
  stale: {
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/25",
    dot: "bg-amber-400",
    label: "Stale preview",
    icon: AlertTriangle,
  },
  ignored: {
    cls: "bg-elevated text-ink-secondary border-line",
    dot: "bg-ink-muted",
    label: "Ignored",
    icon: CheckCircle2,
  },
  open: {
    cls: "bg-amber-500/10 text-amber-400 border-amber-500/25",
    dot: "bg-amber-400",
    label: "Open",
    icon: AlertTriangle,
  },
};

export function StatusBadge({ status, label }: { status: Variant | string; label?: string }) {
  const cfg = STYLES[status] || {
    cls: "bg-elevated text-ink-secondary border-line",
    dot: "bg-ink-muted",
    label: status,
    icon: Activity,
  };
  const Icon = cfg.icon;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight ${cfg.cls}`}
    >
      {status === "running" ? (
        <Icon className="h-3 w-3 animate-spin" aria-hidden="true" />
      ) : (
        <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
      )}
      <span>{label || cfg.label}</span>
    </span>
  );
}
