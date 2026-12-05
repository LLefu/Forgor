import { useEffect, useRef, useState } from "react";
import { BellRing, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { showError } from "@/components/Toasts";
import { useWebviewPlacement } from "@/components/useWebviewPlacement";
import { isTauri } from "@/platform/env";
import { hideGmailView, openInGmail, placeGmailView } from "@/platform/gmail";
import { connectAccount, takeGmailOpen, useGmail, useGmailNav } from "./state";

/** Gmail's own web app, in a webview laid over this page's area. */
export function GmailPage() {
  const ref = useRef<HTMLDivElement>(null);
  useWebviewPlacement(ref, placeGmailView, hideGmailView, "gmail");

  // A notification or item was clicked (the page's routeParam): Gmail shows that thread.
  useEffect(() => {
    const hand = () => {
      const open = takeGmailOpen();
      if (open) void openInGmail(open.email, open.thread).catch(showError);
    };
    hand();
    return useGmailNav.subscribe(hand);
  }, []);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <ConnectBar />
      {isTauri() ? (
        <div ref={ref} className="min-h-0 flex-1" data-testid="gmail-page" />
      ) : (
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground" data-testid="gmail-page">
          Gmail Forgor shows Gmail in the desktop app.
        </div>
      )}
    </div>
  );
}

/**
 * Above Gmail: connecting an account for Forgor's notifications and items
 * (Gmail's page signs in on its own), and accounts that must sign in again.
 */
function ConnectBar() {
  const loaded = useGmail((s) => s.loaded);
  const none = useGmail((s) => s.accounts.length === 0);
  const problems = useGmail((s) => s.problems);
  const signedOut = Object.entries(problems).filter(([, p]) => p.signedOut).map(([email]) => email);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const connect = async (hint?: string) => {
    setBusy(true);
    try {
      await connectAccount(hint);
    } catch (e) {
      showError(e, "Couldn't connect Gmail");
    } finally {
      setBusy(false);
    }
  };
  if (!loaded || hidden || (!none && !signedOut.length)) return null;
  return (
    <div className="flex items-center gap-3 border-b bg-muted/40 px-4 py-2 text-sm" data-testid="gmail-connect-bar">
      <BellRing className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        {none ? "Connect your Google account for Forgor's notifications and items. It's a second sign-in: Gmail's page can't share its sign-in with Forgor." : `${signedOut.join(", ")} must sign in again for notifications.`}
      </span>
      <Button size="sm" disabled={busy} onClick={() => void connect(none ? undefined : signedOut[0])} data-testid="gmail-connect">
        {none ? "Connect" : "Sign in again"}
      </Button>
      <Button size="icon-sm" variant="ghost" aria-label="Hide" onClick={() => setHidden(true)}>
        <X />
      </Button>
    </div>
  );
}
