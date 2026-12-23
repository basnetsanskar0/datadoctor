"use client";

import { useEffect, useMemo, useState } from "react";

interface ChaosToClarityLoaderProps {
  ready: boolean;
  forceShow?: boolean;
  onComplete: () => void;
}

type Phase = "chaos" | "align" | "scan" | "resolve" | "converge" | "exit";

// 6 cols x 4 rows = 24 cells with deterministic scattered initial offsets
const CELLS = Array.from({ length: 24 }, (_, i) => {
  const col = i % 6;
  const row = Math.floor(i / 6);
  // Deterministic pseudo-random scatter without Math.random hydration drift
  const seed = ((i + 1) * 37) % 19;
  const dx = ((seed - 9) * 9) + (row % 2 === 0 ? -14 : 14);
  const dy = (((i * 23) % 13) - 6) * 8;
  const rot = ((seed % 7) - 3) * 6;
  const anomaly: "none" | "critical" | "warning" =
    i === 9 ? "critical" : i === 14 || i === 4 ? "warning" : "none";
  // Center 3x3 cross cells form the final DataDoctor mark
  const inCore = col >= 1 && col <= 3 && row >= 0 && row <= 2;
  const isCross = (col === 2 && row <= 2) || (row === 1 && col >= 1 && col <= 3);
  return { id: i, col, row, dx, dy, rot, anomaly, inCore, isCross };
});

export function ChaosToClarityLoader({
  ready,
  forceShow = false,
  onComplete,
}: ChaosToClarityLoaderProps) {
  const [phase, setPhase] = useState<Phase>("chaos");
  const [minElapsed, setMinElapsed] = useState(false);

  const reducedMotion = useMemo(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  }, []);

  useEffect(() => {
    if (reducedMotion && !forceShow) {
      setPhase("converge");
      const t = window.setTimeout(() => {
        setMinElapsed(true);
      }, 220);
      return () => window.clearTimeout(t);
    }

    const t1 = window.setTimeout(() => setPhase("align"), 90);
    const t2 = window.setTimeout(() => setPhase("scan"), 420);
    const t3 = window.setTimeout(() => setPhase("resolve"), 1020);
    const t4 = window.setTimeout(() => setPhase("converge"), 1340);
    const t5 = window.setTimeout(() => setMinElapsed(true), 1620);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
      window.clearTimeout(t5);
    };
  }, [reducedMotion, forceShow]);

  useEffect(() => {
    if (!minElapsed) return;
    if (ready) {
      setPhase("exit");
      const done = window.setTimeout(onComplete, reducedMotion ? 80 : 320);
      return () => window.clearTimeout(done);
    }
    // Safety fallback so a slow backend never traps the user
    const fallback = window.setTimeout(() => {
      setPhase("exit");
      window.setTimeout(onComplete, 260);
    }, 1200);
    return () => window.clearTimeout(fallback);
  }, [minElapsed, ready, onComplete, reducedMotion]);

  const statusText =
    phase === "chaos" || phase === "align"
      ? "Structuring tabular signals"
      : phase === "scan"
      ? "Scanning for anomalies"
      : phase === "resolve"
      ? "Resolving integrity checks"
      : "Workspace ready";

  return (
    <div
      role="status"
      aria-label="Loading DataDoctor"
      className={`fixed inset-0 z-[100] flex flex-col items-center justify-center bg-canvas transition-all duration-300 ease-out ${
        phase === "exit" ? "pointer-events-none opacity-0 scale-[1.015]" : "opacity-100 scale-100"
      }`}
    >
      {/* Subtle architectural dot backdrop */}
      <div className="pointer-events-none absolute inset-0 bg-tech-grid opacity-60" />
      <div
        className="pointer-events-none absolute h-72 w-72 rounded-full blur-3xl transition-opacity duration-500"
        style={{
          background:
            "radial-gradient(circle, rgba(45,212,191,0.14) 0%, rgba(45,212,191,0) 70%)",
          opacity: phase === "converge" || phase === "resolve" ? 1 : 0.45,
        }}
      />

      <div className="relative flex flex-col items-center">
        {/* Matrix stage */}
        <div className="relative h-32 w-56 flex items-center justify-center">
          <svg
            viewBox="0 0 220 124"
            className="h-32 w-56 overflow-visible"
            aria-hidden="true"
          >
            {/* Subtle outer frame appears once aligned */}
            <rect
              x="22"
              y="14"
              width="176"
              height="96"
              rx="10"
              fill="none"
              stroke="var(--border-strong)"
              strokeWidth="1"
              style={{
                opacity: phase === "chaos" ? 0 : phase === "converge" ? 0 : 0.75,
                transition: "opacity 320ms ease",
              }}
            />

            {/* Converged logo frame */}
            <rect
              x="84"
              y="36"
              width="52"
              height="52"
              rx="11"
              fill="var(--bg-surface)"
              stroke="var(--border-strong)"
              strokeWidth="1.2"
              style={{
                opacity: phase === "converge" || phase === "exit" ? 1 : 0,
                transform: phase === "converge" || phase === "exit" ? "scale(1)" : "scale(0.86)",
                transformOrigin: "110px 62px",
                transition: "opacity 320ms ease, transform 360ms cubic-bezier(0.16,1,0.3,1)",
              }}
            />

            {CELLS.map((cell) => {
              const gridX = 34 + cell.col * 26;
              const gridY = 26 + cell.row * 20;
              // Converged 3x3 coordinates centered inside the logo box (84..136, 36..88)
              const coreX = 94 + (cell.col - 1) * 12;
              const coreY = 46 + cell.row * 12;

              const isScattered = phase === "chaos";
              const isConverged = phase === "converge" || phase === "exit";

              const tx = isScattered ? cell.dx : isConverged && cell.inCore ? coreX - gridX : 0;
              const ty = isScattered ? cell.dy : isConverged && cell.inCore ? coreY - gridY : 0;
              const rot = isScattered ? cell.rot : 0;

              let fill = "var(--text-muted)";
              let opacity = isScattered ? 0.35 : 0.45;
              let w = 18;
              let h = 10;

              if (phase === "scan" && cell.anomaly === "critical") {
                fill = "var(--critical)";
                opacity = 0.95;
              } else if (phase === "scan" && cell.anomaly === "warning") {
                fill = "var(--warning)";
                opacity = 0.95;
              } else if (phase === "resolve") {
                fill = cell.anomaly !== "none" || cell.isCross ? "var(--accent)" : "var(--text-muted)";
                opacity = cell.anomaly !== "none" || cell.isCross ? 0.95 : 0.4;
              } else if (isConverged) {
                if (!cell.inCore) {
                  opacity = 0;
                } else {
                  w = 8;
                  h = 8;
                  fill = cell.isCross ? "var(--accent)" : "var(--text-muted)";
                  opacity = cell.isCross ? 1 : 0.5;
                }
              }

              return (
                <rect
                  key={cell.id}
                  x={gridX}
                  y={gridY}
                  width={w}
                  height={h}
                  rx={isConverged ? 2 : 2.5}
                  fill={fill}
                  style={{
                    opacity,
                    transform: `translate(${tx}px, ${ty}px) rotate(${rot}deg)`,
                    transformOrigin: `${gridX + 9}px ${gridY + 5}px`,
                    transition:
                      "transform 420ms cubic-bezier(0.16,1,0.3,1), opacity 280ms ease, fill 220ms ease, width 300ms ease, height 300ms ease",
                  }}
                />
              );
            })}
          </svg>

          {/* Scanning beam */}
          {phase === "scan" && (
            <div
              className="dd-scan-beam pointer-events-none absolute inset-x-5 top-3 h-7"
              style={{
                background:
                  "linear-gradient(180deg, rgba(45,212,191,0) 0%, rgba(45,212,191,0.22) 85%, rgba(45,212,191,0.9) 100%)",
                borderBottom: "1.5px solid var(--accent)",
              }}
            />
          )}
        </div>

        {/* Wordmark & subtle technical telemetry */}
        <div
          className="mt-3 flex flex-col items-center text-center transition-all duration-300"
          style={{
            opacity: phase === "chaos" ? 0.5 : 1,
            transform: phase === "converge" ? "translateY(0)" : "translateY(2px)",
          }}
        >
          <div className="text-lg font-semibold tracking-[-0.03em] text-ink-primary">
            DataDoctor
          </div>
          <div className="mt-1 flex items-center gap-2 font-mono text-[11px] text-ink-muted">
            <span
              className="inline-block h-1.5 w-1.5 rounded-full bg-brand"
              style={{ animation: "dd-pulse-soft 1.2s ease-in-out infinite" }}
            />
            <span>{statusText}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
