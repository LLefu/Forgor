import { useEffect, useState } from "react";
import { QueryClientProvider } from "@tanstack/react-query";
import { boot, chooseVault, type BootResult } from "./boot";
import { queryClient } from "./queries";
import { fakePresence } from "@/platform/presence";
import { useUI } from "./store";
import { useApplyTheme } from "./theme";
import { useZoom } from "./zoom";
import { Shell } from "./Shell";
import { VaultSetup } from "./VaultSetup";
import { loadSettings } from "@/data/settings";
import { installPlugin, loadCommunityPluginsOnce } from "@/plugins/community";
import { beginStartup } from "./startup";
import { AppBoundary } from "./AppBoundary";
import { usePluginsVersion } from "@/plugins/registry";
import { storeApi } from "@/platform/store";
import type { PluginFiles } from "@/platform/plugins";
import { zipPlugin } from "@/plugins/zip";
import { fakeJira } from "@/platform/jira";
import { fakeExact } from "@/platform/exact";
import { fakePlayers } from "@/platform/creaturePlayers";
import { fakeDuels } from "@/platform/creatureDuels";
import { fakeGmail } from "@/platform/gmail";
import { fakeCalendar } from "@/platform/calendar";
import { fakeSlack, fakeSlackLinks } from "@/platform/slackView";
import { fakeOpenedWindows } from "@/platform/os";
import { fakeHubspot } from "@/platform/hubspot";
import { fakeCode } from "@/platform/codeView";
import { fakeBrowser } from "@/platform/browser";
import { fakeAppLinks } from "@/platform/appLinks";
import { fakeMiddleClick } from "@/platform/middleClick";
import { fakeDefaultBrowser } from "@/platform/defaultBrowser";
import { fakeDownloads } from "@/platform/downloads";
import { fakeFavicon } from "@/platform/favicon";
import { fakeBitbucket } from "@/platform/bitbucket";
import { fakeOAuthState } from "@/platform/oauth";
import { playedSounds, sentNotifications } from "@/platform/notifications";
import { fakeLanguage } from "@/platform/language";
import { checkNotificationsNow } from "./notifications";

export default function App() {
  const [state, setState] = useState<BootResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const initSettings = useUI((s) => s.initSettings);
  // Installing or removing a plugin remounts the app (see usePluginsVersion).
  const pluginsVersion = usePluginsVersion((s) => s.version);
  useApplyTheme();
  useZoom();

  useEffect(() => {
    boot()
      .then(async (r) => {
        // Settings first: which plugins were switched off (after an error) decides which are loaded at all.
        initSettings(r.settings);
        await loadCommunityPluginsOnce({ safeMode: beginStartup() });
        // Browser/dev only: e2e tests install plugins without a folder dialog.
        if (r.platform.kind === "memory") Object.assign((window as unknown as { __wn: object }).__wn, {
            installPlugin,
            /** The UI store, for tests that put the app in a state it crashes on. */
            ui: useUI,
            store: storeApi(),
            /** Publish plugin files to the fake store as someone else would. */
            publishToStore: (files: PluginFiles, key: string | null) => storeApi().publish(zipPlugin(files), key),
            fakeJira,
            fakeBitbucket,
            fakeExact,
            fakePlayers,
            fakeDuels,
            fakeGmail,
            fakeCalendar,
            fakeSlackLinks,
            fakeSlack,
            fakeOpenedWindows,
            fakeHubspot,
            fakeCode,
            fakeBrowser,
            fakeAppLinks,
            fakeMiddleClick,
            fakeDefaultBrowser,
            fakeDownloads,
            fakeFavicon,
            fakeOAuth: fakeOAuthState,
            fakeLanguage,
            fakePresence,
            notifications: {
              sent: sentNotifications,
              played: playedSounds,
              /** Run the checks now, past the lists' one-minute cache. */
              check: async () => {
                await queryClient.invalidateQueries({ queryKey: ["jira"] });
                await queryClient.invalidateQueries({ queryKey: ["bitbucket"] });
                await checkNotificationsNow();
              },
            },
          });
        setState(r); // (settings are in the store already: loading the plugins may have changed them)
      })
      .catch((e) => {
        console.error(e);
        setError(String(e?.message ?? e));
      });
  }, [initSettings]);

  if (error) {
    return (
      <div className="p-8 text-sm">
        <h1 className="font-semibold text-destructive">Could not start</h1>
        <pre className="mt-2 whitespace-pre-wrap text-muted-foreground">{error}</pre>
      </div>
    );
  }
  if (!state) return <div className="h-full bg-background" />;

  if (state.needsVault) {
    return (
      <VaultSetup
        platform={state.platform}
        onChosen={async (path) => {
          await chooseVault(state.platform, path);
          const settings = await loadSettings(state.platform.sql);
          initSettings(settings);
          setState({ ...state, settings, needsVault: false });
        }}
      />
    );
  }

  return (
    <AppBoundary>
      <QueryClientProvider client={queryClient}>
        <Shell key={pluginsVersion} platform={state.platform} />
      </QueryClientProvider>
    </AppBoundary>
  );
}
