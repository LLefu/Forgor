import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BallIcon } from "./Ball";
import { DIDNT_START, installGameUpdate, playOnForNow, useGame } from "./game";
import { Name } from "./name";

/**
 * Whether the page has to make way: for "Updating…" while the game is swapped, or for "You have to update" when it couldn't
 * update by itself (`asks`; since 28 Dec 2026 it does, autoUpdate.ts) and the running one isn't in a battle, duel or trade.
 * A game that can't tell (before `busy` was in the contract) is left alone: the pill above the team still offers the update.
 */
export function useMustUpdate(): boolean {
  const { game, update, updating, laterUntil } = useGame();
  const [free, setFree] = useState(false);
  // A re-check in between ("checking") keeps the version it found, so the popup doesn't blink.
  const waiting = !!update.asks && !!update.version && (update.status === "available" || update.status === "checking");
  useEffect(() => {
    if (!waiting) return setFree(false);
    const look = () => setFree(Date.now() >= laterUntil && game?.busy?.() === false);
    look();
    const timer = window.setInterval(look, 1000);
    return () => window.clearInterval(timer);
  }, [waiting, game, laterUntil]);
  return updating || (!!update.asks && update.status === "downloading") || (waiting && free);
}

/** Over the game's page only: the rest of Forgor stays usable (it's your work). */
export function MustUpdate() {
  const update = useGame((s) => s.update);
  const updating = useGame((s) => s.updating);
  const working = update.status === "downloading";
  const failed = update.status === "available" && !!update.error;
  if (updating)
    return (
      <div className="absolute inset-0 z-[60] grid place-items-center bg-black/40 p-6" role="status" data-testid="creatures-updating">
        <div className="panel-card flex w-full max-w-xs flex-col items-center gap-3 bg-background p-6 text-center">
          <BallIcon className="size-8" />
          <p className="flex items-center gap-2 text-base font-semibold">
            <Loader2 className="size-4 animate-spin" /> Updating…
          </p>
          <p className="text-sm text-muted-foreground">
            {Name} {update.version}. It only takes a moment.
          </p>
        </div>
      </div>
    );
  return (
    <div className="absolute inset-0 z-[60] grid place-items-center overflow-auto bg-black/40 p-6" role="alertdialog" aria-labelledby="creatures-must-update-title" data-testid="creatures-must-update">
      <div className="panel-card flex w-full max-w-sm flex-col items-center gap-3 bg-background p-6 text-center">
        <BallIcon className="size-8" />
        <h2 id="creatures-must-update-title" className="text-base font-semibold">
          You have to update
        </h2>
        <p className="text-sm text-muted-foreground">
          {Name} {update.version} is out. It only takes a moment, then everything is as you left it.
        </p>
        {failed && <p className="text-sm text-destructive">{update.error === DIDNT_START ? `${DIDNT_START}. You can try again, or play on with the one you have.` : "That didn't work. Check your internet connection and try again."}</p>}
        <Button disabled={update.status !== "available"} onClick={() => void installGameUpdate()} data-testid="creatures-must-update-go">
          {working && <Loader2 className="animate-spin" />} {working ? "Updating…" : failed ? "Try again" : "Update now"}
        </Button>
        {failed && (
          <Button size="sm" variant="ghost" onClick={playOnForNow} data-testid="creatures-must-update-later">
            Play on for now
          </Button>
        )}
      </div>
    </div>
  );
}
