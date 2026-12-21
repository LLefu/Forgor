import { useEffect } from "react";
import { useUI } from "@/app/store";
import { pluginView } from "../host";
import { PLUGIN } from "./host";

/** The Dex was a tab of its own up to Dec 2026: a saved one opens the game's page instead, and closes. */
export function DexMoved() {
  useEffect(() => {
    const ui = useUI.getState();
    const own = ui.tabs.find((t) => t.view.kind === "plugin" && t.view.plugin === PLUGIN && t.view.page === "dex");
    ui.setView(pluginView(PLUGIN, "game"));
    if (own) ui.closeTab(own.id, { force: true });
  }, []);
  return null;
}
