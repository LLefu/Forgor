import keeperFavicon from "./favicon.png";
import { Vault } from "lucide-react";
import type { Plugin } from "../types";
import { closeKeeperViews } from "@/platform/browser";
import { KeeperSettings } from "./KeeperSettings";
import { loadKeeperAccounts } from "./accounts";

/**
 * Keeper (plugin id `keeper`): Keeper's own web vault in a panel under a button in the
 * Browser's toolbar (src-tauri/src/keeper_view.rs), several accounts side by side (clients use
 * Keeper; its own extension holds one). No autofill: the person's choice.
 */
export const keeperPlugin: Plugin = {
  id: "keeper",
  name: "Keeper",
  description: "Adds Keeper's web vault to the browser's toolbar, with several accounts side by side (your own and clients'), each staying signed in.",
  version: "1.0.0",
  author: "Forgor",
  icon: Vault,
  favicon: keeperFavicon,
  builtIn: true,
  requires: ["browser"],
  settings: KeeperSettings,
  start: () => {
    void loadKeeperAccounts();
    return () => void closeKeeperViews().catch(() => {});
  },
};
