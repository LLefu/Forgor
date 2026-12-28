import type { ComponentType } from "react";
import { Loader2 } from "lucide-react";
import { useNavCompact } from "@/components/NavItem";
import { cn } from "@/lib/utils";
import type { Plugin } from "../types";
import { BallIcon } from "./Ball";
import { DexMoved } from "./DexMoved";
import { GameSettings } from "./GameSettings";
import { GAME_UI } from "./gameCss";
import { installGameUpdate, startGame, useGame } from "./game";
import { PLUGIN } from "./host";
import { MustUpdate, useMustUpdate } from "./MustUpdate";
import { NAME, Name } from "./name";

/** The running game's page, swapped (remounted) when an update replaces the game. */
function GamePage() {
  const game = useGame((s) => s.game);
  const error = useGame((s) => s.error);
  const mustUpdate = useMustUpdate();
  if (!game) return error ? <div className="flex size-full items-center justify-center p-6 text-sm text-destructive">{Name} didn't load: {error}</div> : <div className="size-full" />;
  const Page = game.GamePage as ComponentType;
  return (
    <div className="relative size-full">
      {/* Under the popup nothing of the game can be clicked or reached with the keyboard. */}
      <div className="contents" inert={mustUpdate} {...GAME_UI}>
        <Page key={game.version} />
      </div>
      {mustUpdate && <MustUpdate />}
    </div>
  );
}

/**
 * "Update <Name> to …" (with the ball, so it reads as the game's, not Forgor's) above the team while a newer game version waits (the user's ask, 21 Dec 2026: the notice
 * is easy to miss and Forgor has no top bar like the standalone app). Drawn by Forgor, not the game, so
 * it works whatever game version runs. Collapsed sidebar: just the icon.
 */
function UpdatePill({ compact }: { compact: boolean }) {
  const update = useGame((s) => s.update);
  const busy = update.status === "downloading";
  if (update.status !== "available" && update.status !== "ready" && !busy) return null;
  const label = busy ? `Updating ${Name}…` : `Update ${Name} to ${update.version}`;
  return (
    <button
      onClick={() => void installGameUpdate()}
      disabled={busy}
      title={busy ? `Downloading ${Name} ${update.version}` : `${Name} ${update.version} is out: update now (no restart), or it does so by itself in a quiet moment`}
      aria-label={label}
      className={cn(
        "mb-1.5 flex items-center justify-center gap-1.5 rounded-md bg-primary text-xs font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-80",
        compact ? "size-9" : "h-7 w-full px-2",
      )}
      data-testid="creatures-update-pill"
    >
      {busy ? <Loader2 className="size-3.5 animate-spin" /> : <BallIcon className="size-4" />}
      {!compact && label}
    </button>
  );
}

/** The sidebar shelf (the team as one button, or "Play …" before a starter), drawn by the game, with the update pill above it. */
function SidebarShelf() {
  const compact = useNavCompact();
  const game = useGame((s) => s.game);
  if (!game) return null;
  const Team = game.SidebarTeam;
  return (
    <>
      <UpdatePill compact={compact} />
      <div className="contents" {...GAME_UI}>
        <Team key={game.version} compact={compact} />
      </div>
    </>
  );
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
  version: "0.4.0",
  author: "Forgor",
  icon: BallIcon,
  builtIn: true,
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
