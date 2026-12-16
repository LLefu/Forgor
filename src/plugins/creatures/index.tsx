import { NavItem } from "@/components/NavItem";
import { BallIcon } from "./Ball";
import type { Plugin } from "../types";
import { pluginView } from "../host";
import { CreaturesSettings } from "./CreaturesSettings";
import { DexMoved } from "./Dex";
import { GamePage } from "./GamePage";
import { SidebarTeam } from "./SidebarTeam";
import { startEncounters } from "./encounterState";
import { startCollection } from "./collection";
import { startPlayers } from "./players";
import { startDuels } from "./duelState";
import { startPageHistory } from "./history";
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
  description: "A creature-collecting game next to your work: wild creatures arrive at 8:45, 12:00 and 16:30 on workdays. Choose a starter, battle and catch them, keep a team and a PC, and browse the Dex of the game's API (any API in PokeAPI's format, or the built-in starter set).",
  version: "0.1.0",
  author: "Forgor",
  icon: BallIcon,
  builtIn: true,
  sidebar: () => <NavItem icon={BallIcon} label="Creatures" target={pluginView(PLUGIN, "game")} testId="nav-creatures" />,
  sidebarShelf: SidebarTeam,
  start: () => {
    const stops = [startEncounters(), startCollection(), startPlayers(), startDuels(), startPageHistory()];
    return () => stops.forEach((stop) => stop());
  },
  notifications: [{ kind: "duel", label: "Duel challenges", hint: "Another player challenges you to a duel." }, { kind: "trade", label: "Trade requests", hint: "Another player wants to trade with you." }],
  settings: CreaturesSettings,
  remoteQueries: [PLUGIN],
  pages: {
    game: { useTab: () => ({ label: "Creatures", icon: BallIcon }), component: () => <GamePage /> },
    // The Dex was its own tab until Dec 2026; it slides up on the Creatures page now. A saved tab opens it there.
    dex: { useTab: () => ({ label: "Dex", icon: BallIcon }), component: () => <DexMoved /> },
  },
};
