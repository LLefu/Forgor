import { lazy, Suspense } from "react";
import { BallIcon } from "./Ball";
import type { Plugin } from "../types";
import { DexMoved } from "./DexMoved";
import { SidebarTeam } from "./SidebarTeam";
import { startEncounters } from "./encounterState";
import { startCollection } from "./collection";
import { startPlayers } from "./players";
import { startDuels } from "./duelState";
import { startPageHistory } from "./history";
import { PLUGIN } from "./state";
import { NAME, Name } from "./name";

// The page's UI (team, PC, Dex, bag, battles, trades…: ~800 KB) loads when the Crinkle page is first shown,
// not at every start. What runs without the page (the sidebar shelf, `start`: drops, healing, duel and trade
// requests) is imported above and stays in the app's own chunk.
const GamePage = lazy(() => import("./GamePage").then((m) => ({ default: m.GamePage })));

/**
 * Crinkle (plugin id `creatures`, working name): a crinkle-collecting game
 * driven by your work. Pages: Crinkle (starter choice, team of 6, PC
 * boxes) and the Dex (opened from it: every crinkle, move, ability and nature
 * the API has, with everything it says about them). The game reads any API in PokeAPI's v2
 * format (dex/format.ts); without one it uses the built-in starter set.
 */
export const creaturesPlugin: Plugin = {
  id: PLUGIN,
  name: Name,
  description: `A collecting game next to your work: wild ${NAME} arrive at 8:45, 12:00 and 16:30 on workdays. Choose a starter, battle and catch them, keep a team and a PC, trade and duel with other players, and browse the Dex.`,
  version: "0.1.0",
  author: "Forgor",
  icon: BallIcon,
  builtIn: true,
  // Out of the plugin list until Monday 21 December 2026, 8:30 local time, just before the first drop of the
  // week the region order starts (the user's choice, 17 Dec 2026).
  // TODO(after 21 Dec 2026): remove `listedFrom` here, in types.ts and PluginsPage.tsx (the user's ask).
  listedFrom: new Date(2026, 11, 21, 8, 30).getTime(),
  // No sidebar item: the shelf is the way in (the team as one button, or "Play crinkle").
  sidebarShelf: SidebarTeam,
  start: () => {
    const stops = [startEncounters(), startCollection(), startPlayers(), startDuels(), startPageHistory()];
    return () => stops.forEach((stop) => stop());
  },
  notifications: [{ kind: "duel", label: "Duel challenges", hint: "Another player challenges you to a duel." }, { kind: "trade", label: "Trade requests", hint: "Another player wants to trade with you." }],
  // The save refreshes itself (its writes never emitChange): a note's autosave mustn't read it again.
  remoteQueries: [PLUGIN, "creatures-save"],
  pages: {
    game: {
      useTab: () => ({ label: Name, icon: BallIcon }),
      component: () => (
        <Suspense fallback={<div className="size-full" />}>
          <GamePage />
        </Suspense>
      ),
    },
    // The Dex was its own tab until Dec 2026; it slides up on the Crinkle page now. A saved tab opens it there.
    dex: { useTab: () => ({ label: "Dex", icon: BallIcon }), component: () => <DexMoved /> },
  },
};
