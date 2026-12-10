import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** An error's text (Error, Tauri's plain string, anything else). */
export const errorText = (error: unknown, fallback = "Something went wrong.") =>
  error == null ? fallback : error instanceof Error ? error.message : typeof error === "string" ? error : String((error as { message?: unknown }).message ?? error);

/**
 * What a page shows when loading failed: the (already readable, lib/serviceError.ts) message and
 * a Retry button that fetches again (TanStack's `refetch`).
 */
export function LoadError({ error, onRetry, fallback, className, testId = "load-error" }: { error: unknown; onRetry?: () => unknown; fallback?: string; className?: string; testId?: string }) {
  const [busy, setBusy] = useState(false);
  const retry = async () => {
    setBusy(true);
    try {
      await onRetry?.();
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 text-sm", className)} data-testid={testId}>
      <p className="min-w-0 text-destructive">{errorText(error, fallback)}</p>
      {onRetry && (
        <Button size="sm" variant="outline" className="h-7" onClick={() => void retry()} disabled={busy} data-testid={`${testId}-retry`}>
          <RefreshCw className={cn("size-3.5", busy && "animate-spin")} /> Retry
        </Button>
      )}
    </div>
  );
}
