import type { ComponentType } from "react";
import { useNavCompact } from "@/components/NavItem";
import type { Plugin } from "../types";
import { BallIcon } from "./Ball";
import { DexMoved } from "./DexMoved";
import { GameSettings } from "./GameSettings";
import { startGame, useGame } from "./game";
import { PLUGIN } from "./host";
import { NAME, Name } from "./name";

/** The running game's page, swapped (remounted) when an update replaces the game. */
function GamePage() {
  const game = useGame((s) => s.game);
  const error = useGame((s) => s.error);
  if (!game) return error ? <div className="flex size-full items-center justify-center p-6 text-sm text-destructive">{Name} didn't load: {error}</div> : <div className="size-full" />;
  const Page = game.GamePage as ComponentType;
  return <Page key={game.version} />;
}

/** The sidebar shelf (the team as one button, or "Play …" before a starter), drawn by the game. */
function SidebarShelf() {
  const compact = useNavCompact();
  const game = useGame((s) => s.game);
  if (!game) return null;
  const Team = game.SidebarTeam;
  return <Team key={game.version} compact={compact} />;
}

/**
 * Crinkle (plugin id `creatures`): a collecting game next to your work. Since 21 Dec 2026 the game
 * itself is a signed bundle from its own repo (LLefu/crinkle), shared with the standalone Crinkle
 * app and updated without a Forgor release (game.ts); this file is only how Forgor shows it.
 */
export const creaturesPlugin: Plugin = {
  id: PLUGIN,
  name: Name,
  description: `A collecting game next to your work: wild ${NAME} arrive at 8:45, 12:00 and 16:30 on workdays. Choose a starter, battle and catch them, keep a team and a PC, trade and duel with other players, and browse the Dex.`,
  version: "0.2.0",
  author: "Forgor",
  icon: BallIcon,
  builtIn: true,
  // Out of the plugin list until Monday 21 December 2026, 8:30 local time, just before the first drop of the
  // week the region order starts (the user's choice, 17 Dec 2026).
  // TODO(after 21 Dec 2026): remove `listedFrom` here, in types.ts and PluginsPage.tsx (the user's ask).
  listedFrom: new Date(2026, 11, 21, 8, 30).getTime(),
  // No sidebar item: the shelf is the way in (the team as one button, or "Play crinkle").
  sidebarShelf: SidebarShelf,
  settings: GameSettings,
  start: startGame,
  notifications: [{ kind: "duel", label: "Duel challenges", hint: "Another player challenges you to a duel." }, { kind: "trade", label: "Trade requests", hint: "Another player wants to trade with you." }],
  pages: {
    game: { useTab: () => ({ label: Name, icon: BallIcon }), component: GamePage },
    // The Dex was its own tab until Dec 2026; it slides up on the Crinkle page now. A saved tab opens that page.
    dex: { useTab: () => ({ label: "Dex", icon: BallIcon }), component: () => <DexMoved /> },
  },
};
