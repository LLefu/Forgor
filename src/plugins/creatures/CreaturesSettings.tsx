import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Button } from "@/components/ui/button";
import { Setting } from "../ui";
import { loadCreatures, setApi, useCreatures } from "./state";
import { spawnEncounter } from "./encounterState";
import { showError } from "@/components/Toasts";

/** Where the creatures come from: the built-in starter set, or any API in PokeAPI's v2 format. */
export function CreaturesSettings() {
  const { loaded, api } = useCreatures();
  const [draft, setDraft] = useState(api.base);
  useEffect(() => void loadCreatures(), []);
  useEffect(() => setDraft(api.base), [api.base]);
  if (!loaded) return null;
  const save = () => {
    if (draft.trim() !== api.base) void setApi({ base: draft.trim() });
  };
  return (
    <div className="space-y-4" data-testid="creatures-settings">
      <Setting label="API address" hint="Any API in PokeAPI's v2 format, e.g. https://example.com/api/v2/. Empty = the built-in starter set.">
        <div className="flex gap-2">
          <Input
            value={draft}
            placeholder="Built-in starter set"
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
            className="h-8 text-[13px]"
            data-testid="creatures-api"
          />
          {api.base && (
            <Button size="sm" variant="outline" className="h-8 shrink-0" onClick={() => void setApi({ base: "" })}>
              Use starter set
            </Button>
          )}
        </div>
      </Setting>
      <Setting label="Plain files" hint="For an API hosted as static files (GitHub Pages, a storage bucket): asks for …/pokemon/1/index.json and reads each list whole from …/pokemon/index.json.">
        <Switch checked={api.staticFiles} onCheckedChange={(staticFiles) => void setApi({ staticFiles })} data-testid="creatures-static" />
      </Setting>
      <p className="text-xs text-muted-foreground">
        Pictures are read from the addresses in the data (PokeAPI's <code>sprites</code> fields). Where one is missing or doesn't load, a placeholder egg shows.
      </p>
      <Setting label="Testing" hint="An encounter waits in the grass right away, as if an hour had passed. Needs a team (a starter chosen).">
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
