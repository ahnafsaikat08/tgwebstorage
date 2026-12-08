"use client";

import { AlertTriangle, CheckCircle2, Clock, Info, X } from "lucide-react";

export interface ToastMessage {
  id: string;
  type: "success" | "error" | "info";
  title: string;
  description?: string;
  code?: string;
  retryAfter?: number;
}

interface ToastAlertProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastAlert({ toasts, onDismiss }: ToastAlertProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="fixed right-4 bottom-4 z-50 flex w-full max-w-sm flex-col gap-2.5 px-4 sm:px-0">
      {toasts.map((toast) => {
        const isError = toast.type === "error";
        const isSuccess = toast.type === "success";

        return (
          <div
            key={toast.id}
            role="alert"
            className={`flex items-start gap-3 rounded-xl border p-3.5 shadow-xl backdrop-blur-md transition-all ${
              isError
                ? "border-rose-500/40 bg-rose-950/90 text-rose-100"
                : isSuccess
                  ? "border-emerald-500/40 bg-emerald-950/90 text-emerald-100"
                  : "border-sky-500/40 bg-slate-900/95 text-slate-100"
            }`}
          >
            <div className="mt-0.5 shrink-0">
              {isError ? (
                <AlertTriangle className="h-4 w-4 text-rose-400" />
              ) : isSuccess ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <Info className="h-4 w-4 text-sky-400" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <p className="text-sm font-medium leading-snug">{toast.title}</p>
                {toast.code && (
                  <span className="rounded bg-black/30 px-1.5 py-0.5 font-mono text-[10px] opacity-80">
                    {toast.code}
                  </span>
                )}
              </div>
              {toast.description && (
                <p className="mt-1 text-xs leading-relaxed opacity-85">
                  {toast.description}
                </p>
              )}
              {typeof toast.retryAfter === "number" && toast.retryAfter > 0 && (
                <p className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                  <Clock className="h-3 w-3" />
                  FloodWait: wait {toast.retryAfter}s before retrying
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="shrink-0 rounded-md p-1 opacity-70 transition hover:bg-white/10 hover:opacity-100"
              aria-label="Dismiss alert"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
