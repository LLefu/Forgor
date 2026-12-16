import { Button } from "@/components/ui/button";
import { Setting } from "../ui";
import { spawnEncounter } from "./encounterState";
import { showError } from "@/components/Toasts";

/**
 * The game's settings. Where its data comes from isn't one: the address is set when Forgor is built
 * (name.ts), so every player has the same and duels/trades always match.
 */
export function CreaturesSettings() {
  return (
    <div className="space-y-4" data-testid="creatures-settings">
      <Setting label="Testing" hint="An encounter waits in the grass right away, as if a drop had arrived. Needs a team (a starter chosen).">
        <Button
          size="sm"
          variant="outline"
          className="h-8"
          onClick={() =>
            spawnEncounter()
              .catch((e: unknown) => showError(e, "Couldn't spawn an encounter"))
          }
          data-testid="creatures-spawn"
        >
          Spawn encounter
        </Button>
      </Setting>
    </div>
  );
}
