import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { showError } from "@/components/Toasts";
import { defaultBrowserStatus, makeDefaultBrowser, type DefaultBrowserStatus } from "@/platform/defaultBrowser";
import { Switch } from "@/components/ui/switch";
import { Setting } from "../ui";
import { ENGINES, type EngineId } from "./address";
import { setBrowserSetting, setSitePermission, useBrowser } from "./state";
import { AdblockSettings } from "./AdblockParts";
import { notifySites } from "./siteNotifications";

/** The Browser plugin's settings: default browser, the search engine, whether web links clicked in Forgor open in it, the ad blocker, and which sites may notify. */
export function BrowserSettings() {
  const settings = useBrowser((s) => s.settings);
  return (
    <div className="space-y-5">
      <DefaultBrowser />
      <Setting label="Search engine" hint="Where words typed in the address bar are searched.">
        <Select<EngineId> value={settings.engine} onChange={(v) => setBrowserSetting("engine", v)} options={ENGINES.map((e) => ({ value: e.id, label: e.name }))} aria-label="Search engine" />
      </Setting>
      <Setting
        label="Open web links in Forgor"
        hint="Links clicked in notes, todos and elsewhere in Forgor open in a browser tab here instead of your default browser. Slack and Gmail links still go to their own tabs. Needs Settings → General → Open links in Forgor."
      >
        <Switch checked={settings.openLinks} onCheckedChange={(v) => setBrowserSetting("openLinks", v)} aria-label="Open web links in Forgor" data-testid="browser-open-links" />
      </Setting>
      <AdblockSettings />
      <NotifySites />
    </div>
  );
}

/**
 * Forgor as the system's default browser: links clicked in other apps open in Forgor's tabs.
 * macOS confirms the change itself; changing it back is done in System Settings.
 */
function DefaultBrowser() {
  const [status, setStatus] = useState<DefaultBrowserStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => void defaultBrowserStatus().then(setStatus, () => setStatus(null)), []);
  useEffect(() => {
    refresh();
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);
  if (!status) return null;
  const elsewhere = status.previous ? ` Links Forgor has no tab for open in ${status.previous}.` : "";
  return (
    <Setting
      label="Default browser"
      hint={
        status.isDefault
          ? `Forgor is your default browser: links you click in other apps open in a browser tab here.${elsewhere} To change it, pick another browser in System Settings → Desktop & Dock → Default web browser.`
          : status.supported
            ? "Links you click in other apps (mail, chat, documents) open in a browser tab in Forgor. macOS asks you to confirm."
            : "Only the installed Forgor app on macOS 12 or newer can be the default browser."
      }
    >
      {status.isDefault ? (
        <span className="text-xs text-muted-foreground" data-testid="browser-default-yes">
          Forgor is the default
        </span>
      ) : (
        <Button
          size="sm"
          variant="outline"
          disabled={!status.supported || busy}
          onClick={() => {
            setBusy(true);
            void makeDefaultBrowser()
              .then(refresh, (e) => showError(e, "Couldn't make Forgor the default browser"))
              .finally(() => setBusy(false));
          }}
          data-testid="browser-make-default"
        >
          Make default
        </Button>
      )}
    </Setting>
  );
}

/**
 * Which sites may show notifications (the choice is made in the bar a site's
 * question shows, or under the lock in its address bar): × asks again next time.
 */
function NotifySites() {
  const permissions = useBrowser((s) => s.permissions);
  const sites = notifySites(permissions);
  const groups = [
    { title: "Allowed", sites: sites.filter((s) => s.choice === "allow") },
    { title: "Blocked", sites: sites.filter((s) => s.choice === "block") },
  ].filter((g) => g.sites.length);
  return (
    <Setting
      label="Site notifications"
      hint="A site asks before it may notify you. An allowed site's notifications show as Forgor's own, with Forgor's sound, while its tab is open (a few at a time per tab). Sites in private tabs never notify."
    >
      {groups.length === 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="browser-notify-none">
          No site has asked yet.
        </p>
      ) : (
        <div className="space-y-2 text-xs" data-testid="browser-notify-sites">
          {groups.map((g) => (
            <div key={g.title}>
              <div className="mb-1 font-medium text-muted-foreground">{g.title}</div>
              <div className="flex flex-wrap gap-1">
                {g.sites.map(({ site }) => (
                  <button
                    key={site}
                    type="button"
                    className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5 hover:bg-foreground/[0.09]"
                    onClick={() => setSitePermission(site, ["notifications"], null)}
                    title="Forget this choice: the site asks again"
                    data-testid="browser-notify-site"
                    data-choice={g.title.toLowerCase()}
                  >
                    {site} ×
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </Setting>
  );
}
