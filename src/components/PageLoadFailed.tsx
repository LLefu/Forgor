import type { ReactNode } from "react";
import { ShieldAlert, TriangleAlert, WifiOff } from "lucide-react";
import { cn } from "@/lib/utils";

/** Why a page in a child webview didn't load (Rust: browser_page.rs `PageError`, page_dialogs.rs `LoadError`). */
export interface PageLoadError {
  url: string;
  host: string;
  code: number;
  domain: string;
  message: string;
  /** The site's certificate isn't trusted (expired, self-signed, wrong name…). */
  certificate: boolean;
}

/** NSURLErrorNotConnectedToInternet, DataNotAllowed, NetworkConnectionLost. */
const OFFLINE = new Set([-1009, -1020, -1018]);

/**
 * The page shown instead of a webview whose page didn't load (the Browser's tabs, the HubSpot tab):
 * what went wrong, the address and code, then the caller's buttons (`children`).
 * `certificate` replaces WebKit's message for an untrusted certificate.
 */
export function PageLoadFailed({ error, address, testId, certificate, children }: { error: PageLoadError; address: string; testId: string; certificate?: ReactNode; children?: ReactNode }) {
  const cert = error.certificate;
  const offline = OFFLINE.has(error.code);
  const Icon = cert ? ShieldAlert : offline ? WifiOff : TriangleAlert;
  const title = cert ? "Your connection isn't private" : offline ? "You're not connected to the internet" : "This page couldn't be opened";
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center overflow-y-auto px-6 pt-[14vh]" data-testid={testId} data-certificate={cert || undefined}>
      <div className="flex w-full max-w-lg flex-col gap-3">
        <Icon className={cn("size-9", cert ? "text-destructive" : "text-muted-foreground")} />
        <h2 className="text-lg font-semibold">{title}</h2>
        <p className="text-[13px] text-muted-foreground">{cert && certificate ? certificate : error.message}</p>
        <p className="break-all font-mono text-xs text-muted-foreground" data-testid={`${testId}-code`}>
          {address} · {error.domain === "NSURLErrorDomain" ? "" : `${error.domain} `}
          {error.code}
        </p>
        {children}
      </div>
    </div>
  );
}
