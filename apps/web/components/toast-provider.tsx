"use client";

import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";

type ToastKind = "success" | "error" | "warning" | "info";

interface ToastItem {
  id: string;
  kind: ToastKind;
  title: string;
  detail?: string;
}

interface ToastContextValue {
  notify: (kind: ToastKind, title: string, detail?: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
  notify: () => {},
});

const STYLES: Record<ToastKind, { border: string; iconColor: string; Icon: typeof CheckCircle2 }> = {
  success: { border: "border-emerald-500/30", iconColor: "text-emerald-400", Icon: CheckCircle2 },
  error: { border: "border-rose-500/30", iconColor: "text-rose-400", Icon: XCircle },
  warning: { border: "border-amber-500/30", iconColor: "text-amber-400", Icon: AlertTriangle },
  info: { border: "border-sky-500/30", iconColor: "text-sky-400", Icon: Info },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setItems((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback((kind: ToastKind, title: string, detail?: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setItems((prev) => [...prev.slice(-3), { id, kind, title, detail }]);
    window.setTimeout(() => {
      setItems((prev) => prev.filter((t) => t.id !== id));
    }, 4800);
  }, []);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed bottom-4 right-4 z-50 flex w-full max-w-sm flex-col gap-2 px-4 sm:px-0"
      >
        {items.map((item) => {
          const { border, iconColor, Icon } = STYLES[item.kind];
          return (
            <div
              key={item.id}
              role="status"
              className={`pointer-events-auto animate-fade-in flex items-start gap-2.5 rounded-lg border ${border} bg-elevated px-3.5 py-2.5 shadow-xl`}
            >
              <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-ink-primary">{item.title}</p>
                {item.detail && (
                  <p className="mt-0.5 text-[11px] text-ink-secondary break-words">{item.detail}</p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 text-ink-muted hover:text-ink-primary"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
