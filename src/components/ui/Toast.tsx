"use client";

import React, { createContext, useContext, useState, useCallback, useEffect, useRef } from "react";

export type ToastType = "success" | "error" | "warning" | "info";

export interface ToastMessage {
  id: string;
  type: ToastType;
  title: string;
  description?: string;
}

interface ToastContextType {
  showToast: (type: ToastType, title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextType | null>(null);

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const showToast = useCallback((type: ToastType, title: string, description?: string) => {
    const id = JSON.stringify([type, title, description]);
    const previous = timers.current.get(id);
    if (previous) clearTimeout(previous);
    setToasts((prev) => [...prev.filter((toast) => toast.id !== id), { id, type, title, description }]);
    const ttl = type === "error" || type === "warning" ? 6000 : 4000;
    timers.current.set(id, setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
      timers.current.delete(id);
    }, ttl));
  }, []);

  useEffect(() => () => {
    timers.current.forEach(clearTimeout);
    timers.current.clear();
  }, []);

  // Keep native constraints, but present their feedback through the same toast UI.
  useEffect(() => {
    let reporting = false;
    const invalid = (event: Event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement || field instanceof HTMLSelectElement || field instanceof HTMLTextAreaElement)) return;
      event.preventDefault();
      if (reporting) return;
      reporting = true;
      queueMicrotask(() => { reporting = false; });
      const label = field.labels?.[0]?.textContent?.trim() || field.getAttribute("aria-label") || field.name;
      showToast("error", "Validation error", `${label ? `${label}: ` : ""}${field.validationMessage}`);
      field.focus();
    };
    document.addEventListener("invalid", invalid, true);
    return () => document.removeEventListener("invalid", invalid, true);
  }, [showToast]);

  const dismiss = (id: string) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const typeConfig: Record<ToastType, { bg: string; border: string; icon: string; iconColor: string }> = {
    success: {
      bg: "bg-[#ECFDF5]",
      border: "border-[#A7F3D0]",
      icon: "check_circle",
      iconColor: "text-[#10B981]",
    },
    error: {
      bg: "bg-[#FEF2F2]",
      border: "border-[#FECACA]",
      icon: "error",
      iconColor: "text-[#EF4444]",
    },
    warning: {
      bg: "bg-[#FFFBEB]",
      border: "border-[#FDE68A]",
      icon: "warning",
      iconColor: "text-[#F59E0B]",
    },
    info: {
      bg: "bg-surface-container",
      border: "border-outline-variant/60",
      icon: "info",
      iconColor: "text-primary",
    },
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      <div aria-label="Notifications" className="fixed bottom-4 right-4 z-[10000] flex max-h-[calc(100dvh-2rem)] flex-col gap-2 w-[calc(100%-2rem)] max-w-sm overflow-y-auto pointer-events-none print:hidden">
        {toasts.map((toast) => {
          const cfg = typeConfig[toast.type];
          return (
            <div
              key={toast.id}
              role={toast.type === "error" || toast.type === "warning" ? "alert" : "status"}
              aria-atomic="true"
              className={`pointer-events-auto p-3.5 rounded-xl border shadow-lg flex items-start gap-3 animate-in slide-in-from-bottom-2 duration-150 ${cfg.bg} ${cfg.border}`}
            >
              <span className={`material-symbols-outlined text-[20px] ${cfg.iconColor} mt-0.5`}>
                {cfg.icon}
              </span>
              <div className="flex-1 text-left">
                <h4 className="font-headline-sm text-xs font-semibold text-on-surface">
                  {toast.title}
                </h4>
                {toast.description && (
                  <p className="font-body-sm text-[11px] text-on-surface-variant mt-0.5">
                    {toast.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss notification"
                onClick={() => dismiss(toast.id)}
                className="text-outline hover:text-on-surface transition-colors p-1"
              >
                <span className="material-symbols-outlined text-[16px]">close</span>
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
};

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    return {
      showToast: (type: ToastType, title: string, description?: string) => {
        console.error(`[Toast ${type}]: ${title} - ${description}`);
      },
    };
  }
  return context;
}

/** Retains error state for retry/empty-state logic; each attempt emits feedback. */
export function useToastFeedback<T extends string | null>(initial: T, type: ToastType = "error") {
  const [value, setValue] = useState<T>(initial);
  const { showToast } = useToast();
  const update = useCallback((message: T) => {
    setValue(message);
    if (message) showToast(type, message);
  }, [showToast, type]);
  return [value, update] as const;
}

/** For feedback derived from props or a page state, without an inline banner. */
export function ToastFeedback({ type = "error", message, title }: { type?: ToastType; message?: string | null; title?: string }) {
  const { showToast } = useToast();
  useEffect(() => {
    if (message) showToast(type, title || message, title ? message : undefined);
  }, [message, showToast, title, type]);
  return null;
}

