import { useEffect } from "react";
import { useUI } from "@/app/store";
import { pluginView } from "../host";
import { NO_LAYER, PLUGIN, useCreatures } from "./state";

/**
 * The Dex was a tab of its own up to Dec 2026: a saved one opens the Crinkle page with the Dex up, and closes.
 * Its own file so the plugin's index doesn't import the Dex (the page's UI loads only when it's shown).
 */
export function DexMoved() {
  useEffect(() => {
    const ui = useUI.getState();
    const own = ui.tabs.find((t) => t.view.kind === "plugin" && t.view.plugin === PLUGIN && t.view.page === "dex");
    useCreatures.setState({ ...NO_LAYER, dexOpen: true });
    ui.setView(pluginView(PLUGIN, "game"));
    if (own) ui.closeTab(own.id, { force: true });
  }, []);
  return null;
}
