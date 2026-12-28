import { useMemo } from "react";
import { Download, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { parseChangelog } from "@/lib/changelog";
import { Setting } from "../ui";
import { checkForGameUpdate, installGameUpdate, useGame, type GameUpdate } from "./game";
import { Name } from "./name";

const time = (at?: number) => (at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");

function status(u: GameUpdate): string {
  if (u.status === "checking") return "Checking…";
  if (u.status === "available") return u.error ? `${u.version} is out, but updating failed: ${u.error}` : `${u.version} is out.`;
  if (u.status === "downloading") return `Downloading ${u.version}…`;
  if (u.status === "ready") return `${u.version} is downloaded and starts by itself once you're not in the middle of something.`;
  if (u.status === "error") return `Couldn't check: ${u.error}`;
  return u.checkedAt ? `Up to date (checked ${time(u.checkedAt)}).` : "";
}

/** The plugin's settings: which game version runs, looking for and installing updates, what's new. */
export function GameSettings() {
  const { game, source, update } = useGame();
  const versions = useMemo(() => (game ? parseChangelog(game.changelog).slice(0, 5) : []), [game]);
  const busy = update.status === "checking" || update.status === "downloading";
  return (
    <>
      <Setting
        label={`${Name} version`}
        hint={`${game ? `${game.version}${source === "built-in" ? " (built into Forgor)" : ""}` : "…"}. ${status(update)} It looks for updates every 30 minutes and updates by itself, never in the middle of a battle, duel or trade.`}
      >
        {update.status === "available" || update.status === "ready" ? (
          <Button size="sm" onClick={() => void installGameUpdate()} data-testid="creatures-update">
            <Download /> Update to {update.version}
          </Button>
        ) : (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void checkForGameUpdate()} data-testid="creatures-check-update">
            {busy ? <Loader2 className="animate-spin" /> : <RefreshCw />} Check for updates
          </Button>
        )}
      </Setting>
      {versions.length > 0 && (
        <Setting label="What's new">
          <div className="max-h-60 space-y-3 overflow-auto text-xs">
            {versions.map((v) => (
              <div key={v.version}>
                <div className="font-medium">
                  {v.version}
                  {v.date && <span className="ml-1.5 font-normal text-muted-foreground">{v.date}</span>}
                </div>
                {v.groups.map((g, i) => (
                  <ul key={i} className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                    {g.items.map((item, j) => (
                      <li key={j}>{item}</li>
                    ))}
                  </ul>
                ))}
              </div>
            ))}
          </div>
        </Setting>
      )}
    </>
  );
}
