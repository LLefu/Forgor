import { Egg, PawPrint } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import type { Plugin } from "../types";
import { pluginView } from "../host";
import { CreaturesSettings } from "./CreaturesSettings";
import { DexPage } from "./DexPage";
import { GamePage } from "./GamePage";
import { SidebarTeam } from "./SidebarTeam";
import { startEncounters } from "./encounterState";
import { PLUGIN } from "./state";

/**
 * Creatures (plugin id `creatures`, working name): a creature-collecting game
 * driven by your work. Pages: Creatures (starter choice, team of 6, PC
 * boxes) and the Dex (opened from it: every creature, move, ability and nature
 * the API has, with everything it says about them). The game reads any API in PokeAPI's v2
 * format (dex/format.ts); without one it uses the built-in starter set.
 */
export const creaturesPlugin: Plugin = {
  id: PLUGIN,
  name: "Creatures",
  description: "A creature-collecting game driven by your work. For now: choose a starter, your team and PC, and the Dex listing every creature from the game's API (any API in PokeAPI's format, or the built-in starter set).",
  version: "0.1.0",
  author: "Forgor",
  icon: Egg,
  builtIn: true,
  sidebar: () => <NavItem icon={PawPrint} label="Creatures" target={pluginView(PLUGIN, "game")} testId="nav-creatures" />,
  sidebarShelf: SidebarTeam,
  start: startEncounters,
  settings: CreaturesSettings,
  remoteQueries: [PLUGIN],
  pages: {
    game: { useTab: () => ({ label: "Creatures", icon: PawPrint }), component: () => <GamePage /> },
    dex: { useTab: () => ({ label: "Dex", icon: Egg }), component: () => <DexPage /> },
  },
};
