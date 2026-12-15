import { useEffect } from "react";
import { useUI } from "@/app/store";
import { useNavCompact } from "@/components/NavItem";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { pluginView } from "../host";
import type { PlacedCreature } from "@/data/creatures";
import { shownName, spriteOf, useCreatureSprites, useSave, useSpeciesById } from "./shared";
import { PLUGIN, loadCreatures, useCreatures } from "./state";
import { Sprite } from "./Sprite";
import { Grass } from "./Grass";
import { loadEncounters, openEncounter, useEncounters } from "./encounterState";

/**
 * Your team at the bottom of the sidebar (`sidebarShelf`), only their
 * pictures in six equal cells across the sidebar (a team of four leaves two empty), with the grass under them while wild creatures
 * wait (it shakes when one arrives; a click opens it). A click opens the Team page with that
 * creature selected (its name and level are in the tooltip). Nothing before a starter is chosen.
 * Collapsed sidebar: only the first one.
 */
export function SidebarTeam() {
  useEffect(() => {
    void loadCreatures();
    void loadEncounters();
  }, []);
  const save = useSave();
  const compact = useNavCompact();
  const team = (save.data ?? []).filter((c) => c.at.place === "team");
  const waiting = useEncounters((s) => s.waiting + (s.current ? 1 : 0));
  const arrived = useEncounters((s) => s.arrived);
  if (!team.length) return null;
  const grass = waiting > 0 && <Grass count={waiting} shakeKey={arrived} onClick={() => void openEncounter()} compact={compact} />;
  if (compact)
    return (
      <>
        <Member creature={team[0]} className="size-9" />
        {grass}
      </>
    );
  return (
    <>
      <div
        className={cn("grid grid-cols-6 items-end gap-0.5 px-1 py-1", !grass && "mb-1")}
        data-testid="sidebar-team"
      >
        {team.map((c, i) => (
          <Member key={c.id} creature={c} className="aspect-square w-full" testId={i === 0 ? "sidebar-team-lead" : "sidebar-team-member"} />
        ))}
      </div>
      {grass && <div className="mb-1 px-1">{grass}</div>}
    </>
  );
}

const open = (c: PlacedCreature) => {
  useCreatures.setState({ mine: c.id, peek: null, dexOpen: false });
  useUI.getState().setView(pluginView(PLUGIN, "game"));
};

function Member({ creature: c, className, testId = "sidebar-team-member" }: { creature: PlacedCreature; className: string; testId?: string }) {
  const species = useSpeciesById(c.speciesId);
  const sprites = useCreatureSprites(c);
  const name = shownName(c, species.data);
  return (
    <Tooltip content={`${name} · Lv. ${c.level}`} side="right">
      <button onClick={() => open(c)} className={cn("grid shrink-0 place-items-center rounded-md hover:bg-foreground/[0.06]", className)} aria-label={name} data-testid={testId}>
        <Sprite src={spriteOf(c.shiny, sprites)} alt={name} trim className={cn("size-full", c.hp <= 0 && "opacity-40 grayscale")} />
      </button>
    </Tooltip>
  );
}
