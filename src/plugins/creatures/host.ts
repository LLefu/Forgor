import { HOST_API, type CrinkleHost } from "./host/contract";
import { ctx } from "@/data/context";
import { addPageHistory, pageHistoryChanged, useUI, type View } from "@/app/store";
import { notify } from "@/app/notifications";
import { dismissNotice, showError, showNotice } from "@/components/Toasts";
import { isTauri, liveInBrowser } from "@/platform/env";
import { presence } from "@/platform/presence";
import { secrets } from "@/platform/secrets";
import { pluginView } from "../host";
import { useGamePortalContainer } from "./gameCss";

/** The plugin's id: its tab, settings, notifications and storage keys (`plugin:creatures:…`). */
export const PLUGIN = "creatures";

const isGamePage = (v: View | null | undefined) => v?.kind === "plugin" && v.plugin === PLUGIN && v.page === "game";

/**
 * Forgor as the game's host (host/contract.ts, the crinkle repo's): the same things the game used
 * from Forgor before it moved out. The page is "in front" while it's the view (as before: duel
 * presence online vs away); notifications go through Forgor's own, per kind (the plugin's
 * `notifications`); the player key stays in the keychain under the name it always had.
 */
export function createHost(appVersion: string): CrinkleHost {
  return {
    hostApi: HOST_API,
    app: "forgor",
    appVersion,
    sql: ctx().sql,
    secrets: secrets(),
    presence,
    online: isTauri() || liveInBrowser(),
    notify: async (kind, n) => void (await notify(PLUGIN, kind, { title: n.title, body: n.body, open: { page: "game" } })),
    showError,
    showNotice,
    dismissNotice,
    gameInFront: () => isGamePage(useUI.getState().view),
    onGameInFront: (fn) => useUI.subscribe((s, before) => s.view !== before.view && fn()),
    showGame: () => useUI.getState().setView(pluginView(PLUGIN, "game")),
    addPageHistory: (h) => {
      const remove = addPageHistory({ matches: isGamePage, back: h.back, forward: h.forward, can: h.can });
      return { changed: pageHistoryChanged, remove };
    },
    usePortalContainer: useGamePortalContainer,
  };
}
