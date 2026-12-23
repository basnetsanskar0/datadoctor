"use client";

import type { ReactNode } from "react";

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div className={`dd-skeleton rounded ${className}`} aria-hidden="true" />;
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex items-center rounded border border-line-strong bg-elevated px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink-secondary">
      {children}
    </kbd>
  );
}

export function Panel({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`dd-panel rounded-xl border border-line bg-surface ${className}`}>
      {children}
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-line-strong bg-surface/60 px-6 py-12 text-center">
      <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-elevated text-ink-secondary">
        {icon}
      </div>
      <h3 className="mt-3 text-sm font-medium text-ink-primary">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-ink-secondary leading-relaxed">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
