import { useState } from "react";
import { AlertTriangle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { Setting } from "../ui";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { useUI } from "@/app/store";
import { isTauri } from "@/platform/env";
import { probeGmailTheme } from "@/platform/gmail";
import { connectAccount, disconnectAccount, useGmail } from "./state";

/** Gmail Forgor's settings: the accounts it reads new mail from, and the theme. */
export function GmailSettings() {
  return (
    <div className="space-y-5">
      <Accounts />
      <Setting label="New items" hint="Every new email in your Primary inbox becomes a notification and an item. Archive it, delete it or move it to another tab (in Gmail here, on your phone, anywhere) and both are gone. Reading it keeps them." />
      <MatchTheme />
    </div>
  );
}

function Accounts() {
  const accounts = useGmail((s) => s.accounts);
  const problems = useGmail((s) => s.problems);
  const [busy, setBusy] = useState<string | null>(null);
  const connect = async (hint?: string) => {
    setBusy(hint ?? "new");
    try {
      await connectAccount(hint);
    } catch (e) {
      showError(e, "Couldn't connect Gmail");
    } finally {
      setBusy(null);
    }
  };
  return (
    <Setting
      label={accounts.length > 1 ? "Accounts" : "Account"}
      hint={`Forgor reads new mail through Google (read-only) for its notifications and items; Gmail's page signs in on its own. Only your company's Google Workspace accounts can connect.${isTauri() ? "" : " (The browser build uses a demo mailbox.)"}`}
    >
      <div className="divide-y rounded border" data-testid="gmail-accounts">
        {accounts.map((a) => {
          const problem = problems[a.email];
          return (
            <div key={a.email} className="flex items-center gap-2 px-3 py-2" data-testid="gmail-account-row">
              {problem ? <AlertTriangle className="size-4 shrink-0 text-warning" /> : <CheckCircle2 className="size-4 shrink-0 text-success" />}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{a.email}</div>
                {problem && <div className="truncate text-xs text-muted-foreground">{problem.message}</div>}
              </div>
              {problem?.signedOut && (
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void connect(a.email)}>
                  {busy === a.email && <Loader2 className="animate-spin" />} Sign in again
                </Button>
              )}
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  const ok = await confirmDialog({
                    title: `Disconnect ${a.email}?`,
                    message: "Forgor forgets this account's sign-in, and its mail leaves your items and notifications. Gmail's page stays signed in.",
                    confirmLabel: "Disconnect",
                  });
                  if (ok) await disconnectAccount(a.email).catch((e) => showError(e, "Couldn't disconnect"));
                }}
                data-testid="gmail-disconnect"
              >
                Disconnect
              </Button>
            </div>
          );
        })}
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="flex-1 text-sm text-muted-foreground">{accounts.length ? "" : "Not connected"}</span>
          <Button size="sm" variant={accounts.length ? "outline" : "default"} disabled={!!busy} onClick={() => void connect()} data-testid="gmail-add-account">
            {busy === "new" ? <Loader2 className="animate-spin" /> : <KeyRound />} {accounts.length ? "Add account" : "Connect account"}
          </Button>
        </div>
      </div>
    </Setting>
  );
}

function MatchTheme() {
  const on = useUI((s) => s.settings.gmailMatchTheme);
  const update = useUI((s) => s.updateSetting);
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <div className="text-[13px] font-medium">Match Forgor&apos;s theme</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Gmail takes Forgor&apos;s colors and light or dark mode, and follows along when you change them. Only inside Forgor: your Gmail theme elsewhere stays as it is.
        </p>
        {import.meta.env.DEV && isTauri() && (
          <Button size="sm" variant="outline" className="mt-2" onClick={() => void probeGmailTheme().catch(showError)}>
            Theme probe (dev)
          </Button>
        )}
      </div>
      <Switch checked={on} onCheckedChange={(v) => void update("gmailMatchTheme", v)} aria-label="Match Forgor's theme" data-testid="gmail-match-theme" />
    </div>
  );
}
