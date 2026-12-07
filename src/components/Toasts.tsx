import { useEffect } from "react";
import { create } from "zustand";
import { AlertCircle, Bell, X } from "lucide-react";
import { pluginIdFromStack } from "@/plugins/faults";

/**
 * Minimal toasts. Errors: any unhandled promise rejection (e.g. a failed file
 * operation from a menu action) shows up here instead of failing silently.
 * Notices: a notification shown inside the app (app/notifications.ts, when the
 * system hides its banner because Forgor is in front).
 */
interface Toast {
  id: number;
  message: string;
  kind: "error" | "notice";
  title?: string;
  /** A notice with the same key replaces the earlier one (a download's "Downloading…" → "Downloaded"). */
  key?: string;
  action?: { label: string; run: () => unknown };
}

const useToasts = create<{ toasts: Toast[] }>(() => ({ toasts: [] }));
let nextId = 1;

export function showError(error: unknown, context?: string) {
  const raw = String((error as Error)?.message ?? error);
  const message = context ? `${context}: ${raw}` : raw;
  const id = nextId++;
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, kind: "error" }] }));
  setTimeout(() => dismiss(id), 8000);
  console.error(context ?? "Error", error);
}

/** A notification inside the app (title + one line), optionally with one button. */
export function showNotice(title: string, message: string, opts?: { key?: string; action?: Toast["action"]; duration?: number }) {
  const id = nextId++;
  const toast: Toast = { id, title, message, kind: "notice", key: opts?.key, action: opts?.action };
  useToasts.setState((s) => ({ toasts: [...s.toasts.filter((t) => !opts?.key || t.key !== opts.key).slice(-3), toast] }));
  setTimeout(() => dismiss(id), opts?.duration ?? 6000);
}

/** Takes away the notice shown with this key. */
export function dismissNotice(key: string) {
  useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.key !== key) }));
}

function dismiss(id: number) {
  useToasts.setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}

/** Mount once per window. */
export function ToastHost() {
  const toasts = useToasts((s) => s.toasts);

  useEffect(() => {
    // A plugin's own rejection is shown by plugins/listeners.ts, with its name.
    const onRejection = (e: PromiseRejectionEvent) => {
      if (!pluginIdFromStack((e.reason as Error | undefined)?.stack)) showError(e.reason, "Something went wrong");
    };
    window.addEventListener("unhandledrejection", onRejection);
    return () => window.removeEventListener("unhandledrejection", onRejection);
  }, []);

  if (!toasts.length) return null;
  return (
    <div className="fixed bottom-4 right-4 z-[60] flex w-[360px] flex-col gap-2" data-testid="toasts" data-toasts>
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.kind === "error" ? "alert" : "status"}
          className={`flex items-start gap-2 rounded border bg-popover p-3 text-sm shadow-lg ${t.kind === "error" ? "border-destructive/40" : "border-primary/30"}`}
          data-testid={t.kind === "notice" ? "notice" : undefined}
        >
          {t.kind === "error" ? <AlertCircle className="mt-0.5 size-4 shrink-0 text-destructive" /> : <Bell className="mt-0.5 size-4 shrink-0 text-primary" />}
          <div className="min-w-0 flex-1 break-words">
            {t.title && <p className="font-medium">{t.title}</p>}
            <p className={t.title ? "text-muted-foreground" : undefined}>{t.message}</p>
            {t.action && (
              <button
                onClick={() => {
                  dismiss(t.id);
                  void Promise.resolve().then(t.action!.run).catch((e) => showError(e));
                }}
                className="mt-1.5 rounded-md border px-2 py-0.5 text-xs font-medium hover:bg-foreground/[0.04]"
                data-testid="notice-action"
              >
                {t.action.label}
              </button>
            )}
          </div>
          <button onClick={() => dismiss(t.id)} className="rounded-sm p-0.5 text-muted-foreground hover:bg-muted" aria-label="Dismiss">
            <X className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
