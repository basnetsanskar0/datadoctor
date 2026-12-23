"use client";

export function DataDoctorLogo({
  size = 24,
  showWordmark = true,
  compact = false,
}: {
  size?: number;
  showWordmark?: boolean;
  compact?: boolean;
}) {
  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        width={size}
        height={size}
        viewBox="0 0 28 28"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="1"
          y="1"
          width="26"
          height="26"
          rx="6"
          fill="var(--bg-elevated)"
          stroke="var(--border-strong)"
          strokeWidth="1.2"
        />
        {/* 3x3 precision diagnostic matrix */}
        <rect x="6" y="6" width="4" height="4" rx="1" fill="var(--text-muted)" opacity="0.55" />
        <rect x="12" y="6" width="4" height="4" rx="1" fill="var(--accent)" />
        <rect x="18" y="6" width="4" height="4" rx="1" fill="var(--text-muted)" opacity="0.55" />

        <rect x="6" y="12" width="4" height="4" rx="1" fill="var(--accent)" />
        <rect x="12" y="12" width="4" height="4" rx="1" fill="var(--accent)" />
        <rect x="18" y="12" width="4" height="4" rx="1" fill="var(--accent)" />

        <rect x="6" y="18" width="4" height="4" rx="1" fill="var(--text-muted)" opacity="0.55" />
        <rect x="12" y="18" width="4" height="4" rx="1" fill="var(--accent)" />
        <rect x="18" y="18" width="4" height="4" rx="1" fill="var(--text-primary)" opacity="0.85" />
      </svg>
      {showWordmark && !compact && (
        <span className="flex items-baseline gap-1.5">
          <span className="text-[15px] font-semibold tracking-[-0.025em] text-ink-primary">
            DataDoctor
          </span>
        </span>
      )}
    </span>
  );
}
