"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Activity,
  Database,
  LayoutDashboard,
  Moon,
  Play,
  Search,
  Sparkles,
  Sun,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api/client";
import { useTheme } from "@/components/theme-provider";
import { Kbd } from "@/components/ui/primitives";

interface CommandItem {
  id: string;
  section: string;
  label: string;
  hint?: string;
  icon: typeof Search;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  onReplayIntro,
}: {
  open: boolean;
  onClose: () => void;
  onReplayIntro: () => void;
}) {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const { data: listData } = useQuery({
    queryKey: ["datasets"],
    queryFn: api.listDatasets,
    enabled: open,
  });

  const items: CommandItem[] = useMemo(() => {
    const base: CommandItem[] = [
      {
        id: "nav-home",
        section: "Navigation",
        label: "Dataset overview",
        hint: "/",
        icon: LayoutDashboard,
        onSelect: () => router.push("/"),
      },
      {
        id: "nav-runs",
        section: "Navigation",
        label: "Analysis History (Runs)",
        hint: "/runs",
        icon: Activity,
        onSelect: () => router.push("/runs"),
      },
      {
        id: "act-upload",
        section: "Actions",
        label: "Import CSV or Excel",
        hint: "Dropzone",
        icon: Upload,
        onSelect: () => router.push("/?action=upload"),
      },
      {
        id: "act-sample",
        section: "Actions",
        label: "Open sample orders",
        hint: "orders.csv",
        icon: Play,
        onSelect: () => router.push("/?action=sample"),
      },
      {
        id: "act-theme",
        section: "Preferences",
        label: theme === "dark" ? "Switch to light theme" : "Switch to dark theme",
        hint: "Theme",
        icon: theme === "dark" ? Sun : Moon,
        onSelect: () => toggleTheme(),
      },
      {
        id: "act-intro",
        section: "Preferences",
        label: "Replay chaos-to-clarity intro animation",
        hint: "Preview",
        icon: Sparkles,
        onSelect: () => onReplayIntro(),
      },
    ];

    const dsItems: CommandItem[] = (listData?.datasets || []).map((ds) => ({
      id: `ds-${ds.id}`,
      section: "Datasets",
      label: ds.is_sample ? `Sample orders · ${ds.id.slice(0, 6)}` : ds.name,
      hint: ds.latest_scan?.score != null ? `Score ${ds.latest_scan.score.toFixed(1)}` : "Not scanned",
      icon: Database,
      onSelect: () => router.push(`/dataset?id=${ds.id}`),
    }));

    return [...dsItems, ...base];
  }, [listData, router, theme, toggleTheme, onReplayIntro]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) =>
        i.label.toLowerCase().includes(q) ||
        i.section.toLowerCase().includes(q) ||
        (i.hint && i.hint.toLowerCase().includes(q))
    );
  }, [items, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setActiveIndex((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if (e.key === "Enter" && filtered[activeIndex]) {
        e.preventDefault();
        const chosen = filtered[activeIndex];
        onClose();
        chosen.onSelect();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  const grouped = filtered.reduce<Record<string, CommandItem[]>>((acc, item) => {
    (acc[item.section] ||= []).push(item);
    return acc;
  }, {});

  let flatIdx = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 px-4 pt-[14vh] backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
    >
      <div className="w-full max-w-lg overflow-hidden rounded-xl border border-line-strong bg-surface shadow-2xl">
        <div className="flex items-center gap-2.5 border-b border-line px-3.5 py-3">
          <Search className="h-4 w-4 text-ink-muted" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to a dataset, run an action, or toggle theme..."
            className="w-full bg-transparent text-sm text-ink-primary placeholder:text-ink-muted focus:outline-none"
          />
          <Kbd>ESC</Kbd>
        </div>
        <div className="max-h-80 overflow-y-auto p-1.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-ink-muted">No matching commands.</div>
          ) : (
            Object.entries(grouped).map(([section, secItems]) => (
              <div key={section} className="mb-1.5 last:mb-0">
                <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">
                  {section}
                </div>
                {secItems.map((item) => {
                  flatIdx += 1;
                  const idx = flatIdx;
                  const Icon = item.icon;
                  const active = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => {
                        onClose();
                        item.onSelect();
                      }}
                      className={`flex w-full items-center justify-between rounded-md px-2.5 py-2 text-left text-xs transition-colors ${
                        active
                          ? "bg-elevated text-ink-primary"
                          : "text-ink-secondary hover:bg-elevated/60 hover:text-ink-primary"
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${active ? "text-brand" : "text-ink-muted"}`}
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium">{item.label}</span>
                      </span>
                      {item.hint && (
                        <span className="ml-2 shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                          {item.hint}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>
        <div className="flex items-center justify-between border-t border-line bg-sidebar px-3 py-2 text-[11px] text-ink-muted">
          <span className="flex items-center gap-2">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> Navigate
            <Kbd>↵</Kbd> Select
          </span>
          <span className="font-mono">DataDoctor</span>
        </div>
      </div>
    </div>
  );
}
