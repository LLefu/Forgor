import { Button } from "@/components/ui/button";
import { showError } from "@/components/Toasts";
import { protonSignOut, refreshProton } from "@/platform/passwords";
import { openProtonPanel, useProtonStatus } from "../browser/ProtonPanel";

/** The Proton Pass plugin's settings: signing in, the logins read. */
export function ProtonSettings() {
  const status = useProtonStatus();
  if (!status) return null;
  if (!status.installed) {
    return (
      <p className="text-xs text-muted-foreground" data-testid="proton-missing">
        Needs Proton Pass&apos;s command line, <code>pass-cli</code>. Install it with <code>brew install protonpass/tap/pass-cli</code>, then come back here to sign in.
      </p>
    );
  }
  if (!status.signedIn) {
    return (
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="text-[13px] font-medium">Not signed in</div>
          <p className="mt-0.5 text-xs text-muted-foreground">Sign in once in the browser&apos;s Proton panel (the key in its toolbar): it signs in both the panel and filling sign-in fields.</p>
        </div>
        <Button
          size="sm"
          data-testid="proton-sign-in"
          onClick={openProtonPanel}
        >
          Sign in
        </Button>
      </div>
    );
  }
  return (
    <div className="flex items-start justify-between gap-4" data-testid="proton-signed-in">
      <div>
        <div className="text-[13px] font-medium">Signed in{status.account ? ` as ${status.account}` : ""}</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {status.error ? status.error : status.loading ? "Reading your logins…" : `${status.logins} logins. Sign-in fields in browser tabs (and the Slack, Gmail, Calendar, Meet, HubSpot and Keeper tabs) offer the ones for their site.`}
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        <Button size="sm" variant="outline" onClick={() => void refreshProton().catch(showError)}>
          Reload
        </Button>
        <Button size="sm" variant="outline" onClick={() => void protonSignOut().catch(showError)}>
          Sign out
        </Button>
      </div>
    </div>
  );
}
