import { useEffect } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Tier } from "./game/encounters";
import { endEncounter, openEncounter, useEncounters } from "./encounterState";
import { resumeBattle, startBattle, useBattle } from "./battleState";
import { BattleView } from "./BattleView";
import { TypeChip, shownName, spriteOf, usePokemonById, useSave, useSpeciesById } from "./shared";
import { Sprite } from "./Sprite";

const TIER_LABEL: Record<Tier, string> = { common: "Common", uncommon: "Uncommon", rare: "Rare", "super-rare": "Super rare", "ultra-rare": "Ultra rare" };
const TIER_STYLE: Record<Tier, string> = {
  common: "bg-foreground/[0.06] text-muted-foreground",
  uncommon: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  rare: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
  "super-rare": "bg-violet-500/15 text-violet-700 dark:text-violet-300",
  "ultra-rare": "bg-amber-500/20 text-amber-700 dark:text-amber-300",
};

/** The wild creature you opened from the grass, or how many still wait.  */
export function EncounterCard() {
  const { current, opening, waiting } = useEncounters();
  const battling = useBattle((s) => !!s.battle);
  const hasWild = !!current;
  useEffect(() => {
    if (hasWild) void resumeBattle();
  }, [hasWild]);
  if (battling) return <BattleView />;
  if (opening) return <section className="rounded-xl bg-foreground/[0.03] p-4 text-sm text-muted-foreground">Looking in the grass…</section>;
  if (!current) {
    if (!waiting) return null;
    return (
      <section className="flex items-center gap-3 rounded-xl bg-emerald-500/[0.07] px-4 py-3 text-sm" data-testid="encounter-waiting">
        <span className="flex-1">{waiting === 1 ? "Something is moving in the grass." : `${waiting} wild creatures are waiting in the grass.`}</span>
        <Button size="sm" className="h-7" onClick={() => void openEncounter()} data-testid="encounter-open">
          Take a look
        </Button>
      </section>
    );
  }
  return <Wild key={current.creature.id} />;
}

function Wild() {
  const current = useEncounters((s) => s.current)!;
  const waiting = useEncounters((s) => s.waiting);
  const c = current.creature;
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const name = shownName(c, species.data);
  const starting = useBattle((s) => s.busy);
  const save = useSave();
  const canFight = !save.data || save.data.some((o) => o.at.place === "team" && o.hp > 0);
  return (
    <section className="flex flex-wrap items-center gap-4 rounded-xl bg-emerald-500/[0.07] p-4" data-testid="encounter">
      <Sprite src={spriteOf(c.shiny, mon.data?.sprites)} alt={name} className="size-24 shrink-0" />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="text-xs text-muted-foreground">A wild creature appeared!</div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-lg font-semibold" data-testid="encounter-name">
            {name}
          </span>
          {c.shiny && <Sparkles className="size-4 text-amber-500" aria-label="Shiny" />}
          <span className="text-sm text-muted-foreground">Lv. {c.level}</span>
          <span className={cn("rounded px-1.5 py-px text-[11px] font-medium", TIER_STYLE[current.tier])} data-testid="encounter-tier">
            {TIER_LABEL[current.tier]}
          </span>
        </div>
        <div className="flex gap-1">{mon.data?.types.map((t) => <TypeChip key={t.type.name} name={t.type.name} small />)}</div>
        {waiting > 0 && <p className="text-xs text-muted-foreground">{waiting} more waiting.</p>}
      </div>
      <div className="flex flex-col items-stretch gap-2">
        <Button size="sm" className="h-7" disabled={starting || !canFight} title={canFight ? undefined : "Your whole team has fainted. It heals over time."} onClick={() => void startBattle()} data-testid="encounter-fight">
          Fight
        </Button>
        <Button size="sm" variant="outline" className="h-7" disabled={starting} onClick={() => void endEncounter()} data-testid="encounter-leave">
          Let it go
        </Button>
      </div>
    </section>
  );
}
