import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowDownToLine, ArrowUpToLine, BookOpen, ChevronLeft, ChevronRight, Plus, Sparkles } from "lucide-react";
import { PageHeader } from "@/features/todos/TodosPage";
import { LoadError } from "@/components/LoadError";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MAX_BOX_SIZE, MIN_BOX_SIZE, TEAM_SIZE, addOwned, listOwned, moveOwned, setNickname, type PlacedCreature, type Placement } from "@/data/creatures";
import { DexError } from "./dex/client";
import type { Species } from "./dex/format";
import { makeCreature } from "./game/create";
import { STAT_NAMES, cryptoRng, levelProgress, natureMultiplier, randomInt, statsOf, xpForLevel, MAX_LEVEL, pick } from "./game/rules";
import { STARTER_LEVEL, STARTER_SPECIES } from "./game/starters";
import { genTitle } from "./DexPage";
import { EntryHover, useEntryByName } from "./DexEntries";
import { TypeChip, english, number, refreshSave, openDex, shownName, speciesName, spriteOf, title, usePokemonById, useResource, useSave, useSpeciesById } from "./shared";
import { loadCreatures, setBoxSize, useCreatures, useDex, useDexKey } from "./state";
import { Sprite } from "./Sprite";
import { inBattle, useBattle } from "./battleState";
import { EncounterCard } from "./EncounterCard";
import { StatusChip } from "./BattleView";

/**
 * The Team page: your team (6) and the PC (boxes of 30). With nothing saved yet
 * it is the starter choice. Moving is HTML5 drag & drop between slots.
 */

const DRAG_TYPE = "application/x-forgor-creature";


export function GamePage() {
  const { loaded } = useCreatures();
  useEffect(() => void loadCreatures(), []);
  const save = useSave();

  if (save.error) return <LoadError error={save.error} onRetry={() => save.refetch()} className="p-8" />;
  if (!save.data || !loaded) return <div className="p-8 text-sm text-muted-foreground">Loading your save…</div>;
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="game-page">
      {save.data.length ? <TeamAndPc owned={save.data} /> : <StarterChoice />}
    </div>
  );
}

// ── Starter choice ──────────────────────────────────────────────────────────

function StarterChoice() {
  const dex = useDex();
  const key = useDexKey();
  const [choosing, setChoosing] = useState(false);
  // Numbers the API doesn't have are left out; anything else that fails shows.
  const starters = useQuery({
    queryKey: [...key, "starters"],
    queryFn: async () =>
      (
        await Promise.all(
          STARTER_SPECIES.map((id) =>
            dex.get("pokemon-species", id).catch((e: unknown) => {
              if (e instanceof DexError && e.kind === "not-found") return null;
              throw e;
            }),
          ),
        )
      ).filter((s): s is Species => !!s),
    staleTime: Infinity,
    retry: false,
  });
  const groups = useMemo(() => {
    const out = new Map<string, { generation: Species["generation"]; species: Species[] }>();
    for (const s of starters.data ?? []) {
      const g = out.get(s.generation.url) ?? { generation: s.generation, species: [] };
      g.species.push(s);
      out.set(s.generation.url, g);
    }
    return [...out.values()];
  }, [starters.data]);

  const choose = async (s: Species) => {
    const name = speciesName(s);
    if (!(await confirmDialog({ title: `Choose ${name}?`, message: `${name} joins your team at level ${STARTER_LEVEL}. You can't choose again.`, confirmLabel: `Choose ${name}` }))) return;
    setChoosing(true);
    try {
      const c = await makeCreature(dex, s.id, STARTER_LEVEL, "starter");
      if ((await listOwned()).length) return; // chosen meanwhile (another window)
      await addOwned(c, useCreatures.getState().boxSize);
      useCreatures.setState({ mine: c.id, box: 0 });
    } catch (e) {
      showError(e, "Couldn't choose that starter");
    } finally {
      setChoosing(false);
      void refreshSave();
    }
  };

  return (
    <>
      <PageHeader title="Choose your first creature" subtitle={`It joins your team at level ${STARTER_LEVEL}.`}>
        <DexButton />
      </PageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto border-t px-8 py-6" data-testid="starter-choice">
        {starters.isPending && <p className="text-sm text-muted-foreground">Loading the starters…</p>}
        {starters.error && <LoadError error={starters.error} onRetry={() => starters.refetch()} />}
        {starters.data && !starters.data.length && (
          <p className="text-sm text-muted-foreground">The API has none of the starter numbers ({STARTER_SPECIES.join(", ")}).</p>
        )}
        {/* Generations side by side as far as the width goes, their starters spread over each one's column. */}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,27rem),1fr))] gap-x-6 gap-y-6">
          {groups.map((g) => (
            <section key={g.generation.url}>
              {groups.length > 1 && <GenerationLabel link={g.generation} />}
              <div className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-3">
                {g.species.map((s) => (
                  <StarterCard key={s.id} species={s} disabled={choosing} onChoose={() => void choose(s)} />
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
    </>
  );
}

function GenerationLabel({ link }: { link: { url: string } }) {
  const g = useResource("generation", link);
  return <h3 className="mb-2 text-xs font-medium text-muted-foreground">{g.data ? genTitle(g.data) : " "}</h3>;
}

function StarterCard({ species, disabled, onChoose }: { species: Species; disabled: boolean; onChoose: () => void }) {
  const variety = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
  const mon = useResource("pokemon", variety?.pokemon);
  const art = mon.data && (mon.data.sprites.other?.["official-artwork"]?.front_default ?? mon.data.sprites.front_default);
  return (
    <button
      onClick={onChoose}
      disabled={disabled}
      className="flex min-w-0 flex-col items-center gap-2 rounded-xl p-3 shadow-raised transition-colors hover:bg-foreground/[0.04] disabled:opacity-60"
      data-testid="starter-card"
    >
      <Sprite src={art} alt={species.name} smooth className="aspect-square w-full max-w-36" />
      <div className="text-center">
        <div className="text-[11px] text-muted-foreground">{number(species.id)}</div>
        <div className="font-medium">{speciesName(species)}</div>
      </div>
      <div className="flex gap-1">{mon.data?.types.map((t) => <TypeChip key={t.type.name} name={t.type.name} small />)}</div>
    </button>
  );
}

// ── Team and PC ─────────────────────────────────────────────────────────────

function TeamAndPc({ owned }: { owned: PlacedCreature[] }) {
  const { mine, box, boxSize } = useCreatures();
  const team = owned.filter((c) => c.at.place === "team");
  const inBoxes = owned.filter((c) => c.at.place === "box");
  // Boxes up to the highest one in use, and one more once that one is full.
  const highest = Math.max(0, ...inBoxes.map((c) => (c.at.place === "box" ? c.at.box : 0)));
  const boxCount = highest + 1 + (inBoxes.filter((c) => c.at.place === "box" && c.at.box === highest).length >= boxSize ? 1 : 0);
  const shownBox = Math.min(box, boxCount - 1);
  const current = owned.find((c) => c.id === mine) ?? team[0] ?? null;
  const select = (id: string) => useCreatures.setState({ mine: id });
  // A battle takes the whole page, like the games' battle screen.
  const fighting = useBattle((s) => !!s.battle);

  const move = (id: string, to: Placement) =>
    (inBattle() ? Promise.resolve() : moveOwned(id, to, boxSize))
      .catch((e: unknown) => showError(e, "Couldn't move it"))
      .finally(() => void refreshSave());

  return (
    <>
      <PageHeader title="Creatures" subtitle={`${owned.length} ${owned.length === 1 ? "creature" : "creatures"}`}>
        <div className="flex gap-2">
          {import.meta.env.DEV && !fighting && <AddRandom />}
          <DexButton />
        </div>
      </PageHeader>
      <div className="flex min-h-0 flex-1 border-t">
        <div className="@container min-w-0 flex-1 space-y-6 overflow-y-auto px-6 py-4" data-remember-scroll>
          <EncounterCard />
          {/* Your team and PC can't be touched mid-battle: switching happens in the battle's own TEAM menu. */}
          {!fighting && (
          <>
          <section>
            <h3 className="mb-2 text-xs font-medium text-muted-foreground">
              Team · {team.length}/{TEAM_SIZE}
            </h3>
            <div className="grid grid-cols-2 gap-2 @lg:grid-cols-3 @4xl:grid-cols-6" data-testid="team">
              {Array.from({ length: TEAM_SIZE }, (_, slot) => {
                const c = team[slot];
                return (
                  <Slot key={slot} at={{ place: "team", slot }} onDrop={move} testId="team-slot" className="h-16">
                    {c && <TeamCard creature={c} active={c.id === current?.id} onClick={() => select(c.id)} />}
                  </Slot>
                );
              })}
            </div>
          </section>
          <section>
            <div className="mb-2 flex items-center gap-1">
              <h3 className="text-xs font-medium text-muted-foreground">PC</h3>
              <BoxSizeInput />
              <div className="ml-auto flex items-center gap-1" data-testid="pc-nav">
                <Button size="icon" variant="ghost" className="size-6" disabled={shownBox === 0} onClick={() => useCreatures.setState({ box: shownBox - 1 })} aria-label="Previous box">
                  <ChevronLeft className="size-3.5" />
                </Button>
                <span className="min-w-14 text-center text-xs" data-testid="pc-box-name">
                  Box {shownBox + 1}
                </span>
                <Button size="icon" variant="ghost" className="size-6" disabled={shownBox >= boxCount - 1} onClick={() => useCreatures.setState({ box: shownBox + 1 })} aria-label="Next box">
                  <ChevronRight className="size-3.5" />
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-6 gap-1.5 rounded-xl bg-foreground/[0.03] p-2 @4xl:grid-cols-10" data-testid="pc-box">
              {Array.from({ length: boxSize }, (_, slot) => {
                const c = inBoxes.find((x) => x.at.place === "box" && x.at.box === shownBox && x.at.slot === slot);
                return (
                  <Slot key={slot} at={{ place: "box", box: shownBox, slot }} onDrop={move} testId="pc-slot" className="aspect-square">
                    {c && <BoxCard creature={c} active={c.id === current?.id} onClick={() => select(c.id)} />}
                  </Slot>
                );
              })}
            </div>
          </section>
          </>
          )}
        </div>
        <aside className={cn("w-[360px] shrink-0 overflow-y-auto border-l max-lg:w-[300px]", fighting && "hidden")} data-remember-scroll>
          {current ? <CreatureDetail key={current.id} creature={current} owned={owned} onMove={move} /> : null}
        </aside>
      </div>
    </>
  );
}

/** A team or box slot: a drop target for creatures. */
function Slot({ at, onDrop, testId, className, children }: { at: Placement; onDrop: (id: string, to: Placement) => void; testId: string; className?: string; children?: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={cn("rounded-lg", !children && "bg-foreground/[0.03] ring-1 ring-inset ring-foreground/[0.06]", over && "ring-2 ring-primary/60", className)}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_TYPE);
        if (!id) return;
        e.preventDefault();
        onDrop(id, at);
      }}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

const dragProps = (c: PlacedCreature) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(DRAG_TYPE, c.id);
    e.dataTransfer.effectAllowed = "move";
  },
});

function TeamCard({ creature: c, active, onClick }: { creature: PlacedCreature; active: boolean; onClick: () => void }) {
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const maxHp = mon.data ? statsOf(mon.data, c).hp : null;
  return (
    <button
      {...dragProps(c)}
      onClick={onClick}
      className={cn("flex size-full items-center gap-2 rounded-lg px-2 text-left shadow-raised", active ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]")}
      data-testid="team-card"
      data-fainted={c.hp <= 0 || undefined}
    >
      <Sprite src={spriteOf(c.shiny, mon.data?.sprites)} alt={c.nickname ?? species.data?.name ?? ""} className={cn("size-12 shrink-0", c.hp <= 0 && "opacity-40 grayscale")} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1 truncate text-[13px] font-medium" data-testid="creature-name">
          {shownName(c, species.data)}
          {c.shiny && <Sparkles className="size-3 shrink-0 text-amber-500" aria-label="Shiny" />}
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          Lv. {c.level}
          {c.hp <= 0 ? <span className="rounded bg-red-500/15 px-1 text-[10px] font-semibold text-red-700 dark:text-red-300">FNT</span> : <StatusChip status={c.status} />}
        </div>
        {maxHp !== null && <Bar value={c.hp / maxHp} className="mt-1" tone="hp" />}
      </div>
    </button>
  );
}

function BoxCard({ creature: c, active, onClick }: { creature: PlacedCreature; active: boolean; onClick: () => void }) {
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const name = shownName(c, species.data);
  return (
    <button
      {...dragProps(c)}
      onClick={onClick}
      title={`${name} · Lv. ${c.level}`}
      className={cn("grid size-full place-items-center rounded-lg", active ? "bg-foreground/[0.09]" : "hover:bg-foreground/[0.05]")}
      data-testid="box-card"
    >
      <Sprite src={spriteOf(c.shiny, mon.data?.sprites)} alt={name} className="size-[80%]" />
    </button>
  );
}

function Bar({ value, tone, className }: { value: number; tone: "hp" | "xp"; className?: string }) {
  const v = Math.max(0, Math.min(1, value));
  const color = tone === "xp" ? "bg-sky-500" : v > 0.5 ? "bg-emerald-500" : v > 0.2 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className={cn("h-1.5 overflow-hidden rounded-full bg-foreground/[0.08]", className)}>
      <div className={cn("h-full rounded-full", color)} style={{ width: `${v * 100}%` }} />
    </div>
  );
}

// ── One creature ────────────────────────────────────────────────────────────

const STAT_LABEL: Record<(typeof STAT_NAMES)[number], string> = {
  hp: "HP",
  attack: "Attack",
  defense: "Defense",
  "special-attack": "Sp. Atk",
  "special-defense": "Sp. Def",
  speed: "Speed",
};

function CreatureDetail({ creature: c, owned, onMove }: { creature: PlacedCreature; owned: PlacedCreature[]; onMove: (id: string, to: Placement) => Promise<void> }) {
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const growth = useResource("growth-rate", species.data?.growth_rate);
  const nature = useEntryByName("natures", c.nature);
  const ability = useResource("ability", p_ability(mon.data, c.ability));
  const [nick, setNick] = useState(c.nickname ?? "");
  const p = mon.data;
  const stats = p ? statsOf(p, c, nature.data) : null;
  const team = owned.filter((x) => x.at.place === "team");

  const saveNick = () => {
    if ((nick.trim() || null) === c.nickname) return;
    setNickname(c.id, nick || null)
      .catch((e: unknown) => showError(e, "Couldn't rename it"))
      .finally(() => void refreshSave());
  };
  const toPc = () => {
    const boxSize = useCreatures.getState().boxSize;
    const taken = new Set(owned.flatMap((x) => (x.at.place === "box" ? [`${x.at.box}:${x.at.slot}`] : [])));
    for (let i = 0; ; i++) {
      const box = Math.floor(i / boxSize);
      const slot = i % boxSize;
      if (!taken.has(`${box}:${slot}`)) return void onMove(c.id, { place: "box", box, slot }).then(() => useCreatures.setState({ box }));
    }
  };

  const art = p && (c.shiny ? (p.sprites.front_shiny ?? p.sprites.front_default) : (p.sprites.other?.["official-artwork"]?.front_default ?? p.sprites.front_default));
  const toNext = growth.data && c.level < MAX_LEVEL ? xpForLevel(growth.data, c.level + 1) - c.xp : null;

  return (
    <div className="space-y-5 p-5" data-testid="creature-detail">
      <div className="flex flex-col items-center gap-2 text-center">
        <Sprite src={art} alt={species.data?.name ?? ""} smooth={!c.shiny} className="size-36" />
        <div>
          <div className="flex items-center justify-center gap-1.5 text-lg font-semibold" data-testid="creature-detail-name">
            {shownName(c, species.data)}
            {c.gender && <span className={c.gender === "female" ? "text-pink-500" : "text-sky-500"}>{c.gender === "female" ? "♀" : "♂"}</span>}
            {c.shiny && <Sparkles className="size-4 text-amber-500" aria-label="Shiny" />}
          </div>
          <div className="text-xs text-muted-foreground">
            {c.nickname && species.data ? `${speciesName(species.data)} · ` : ""}
            {number(c.speciesId)} · Lv. {c.level}
          </div>
        </div>
        <div className="flex gap-1">{p?.types.map((t) => <TypeChip key={t.type.name} name={t.type.name} />)}</div>
      </div>

      <div className="flex flex-wrap justify-center gap-2">
        {c.at.place === "team" ? (
          <Button size="sm" variant="outline" className="h-7" onClick={toPc} disabled={team.length <= 1} title={team.length <= 1 ? "Your team needs at least one creature" : undefined} data-testid="creature-to-pc">
            <ArrowDownToLine className="size-3.5" /> Move to PC
          </Button>
        ) : (
          <Button size="sm" variant="outline" className="h-7" onClick={() => void onMove(c.id, { place: "team", slot: TEAM_SIZE })} disabled={team.length >= TEAM_SIZE} title={team.length >= TEAM_SIZE ? "Your team is full" : undefined} data-testid="creature-to-team">
            <ArrowUpToLine className="size-3.5" /> Add to team
          </Button>
        )}
        <Button size="sm" variant="outline" className="h-7" onClick={() => openDex({ species: c.speciesId })} data-testid="creature-open-dex">
          <BookOpen className="size-3.5" /> Open in Dex
        </Button>
      </div>

      <label className="block space-y-1">
        <span className="text-xs font-medium text-muted-foreground">Nickname</span>
        <Input
          value={nick}
          maxLength={24}
          placeholder={species.data ? speciesName(species.data) : ""}
          onChange={(e) => setNick(e.target.value)}
          onBlur={saveNick}
          onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
          className="h-8 text-[13px]"
          data-testid="creature-nickname"
        />
      </label>

      <div className="space-y-2">
        <div>
          <div className="mb-1 flex justify-between text-xs">
            <span className="font-medium text-muted-foreground">HP</span>
            <span className="flex items-center gap-1.5" data-testid="creature-hp">
              <StatusChip status={c.status} />
              {stats ? `${c.hp} / ${stats.hp}` : c.hp}
            </span>
          </div>
          {stats && <Bar value={c.hp / stats.hp} tone="hp" />}
        </div>
        <div>
          <div className="mb-1 flex justify-between text-xs">
            <span className="font-medium text-muted-foreground">Experience</span>
            <span>{toNext !== null ? `${toNext} to Lv. ${c.level + 1}` : c.xp}</span>
          </div>
          {growth.data && <Bar value={levelProgress(growth.data, c.xp)} tone="xp" />}
        </div>
      </div>

      <section>
        <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Stats</h4>
        <table className="w-full text-xs tabular-nums" data-testid="creature-stats">
          <thead className="text-muted-foreground">
            <tr>
              <th className="py-0.5 text-left font-normal" />
              <th className="text-right font-normal">Base</th>
              <th className="text-right font-normal">IV</th>
              <th className="text-right font-normal">EV</th>
              <th className="text-right font-normal">Value</th>
            </tr>
          </thead>
          <tbody>
            {STAT_NAMES.map((s) => {
              const mult = natureMultiplier(nature.data, s);
              const base = p?.stats.find((x) => x.stat.name === s)?.base_stat;
              return (
                <tr key={s}>
                  <td className="py-0.5">
                    {STAT_LABEL[s]}
                    {mult > 1 && <span className="ml-1 text-emerald-600" title="Raised by its nature">▲</span>}
                    {mult < 1 && <span className="ml-1 text-red-500" title="Lowered by its nature">▼</span>}
                  </td>
                  <td className="text-right text-muted-foreground">{base ?? "–"}</td>
                  <td className="text-right">{c.ivs[s]}</td>
                  <td className="text-right">{c.evs[s]}</td>
                  <td className="text-right font-medium">{stats ? stats[s] : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      <section>
        <h4 className="mb-1.5 text-xs font-medium text-muted-foreground">Moves</h4>
        <div className="space-y-1" data-testid="creature-moves">
          {c.moves.length ? c.moves.map((m) => <MoveRow key={m.name} move={m} link={p?.moves.find((x) => x.move.name === m.name)?.move} />) : <p className="text-xs text-muted-foreground">No moves.</p>}
        </div>
      </section>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Ability</dt>
        <dd>
          <EntryHover section="abilities" name={c.ability}>
            <DexLink onClick={() => openDex({ section: "abilities", name: c.ability })} testId="creature-ability">
              {ability.data ? (english(ability.data.names)?.name ?? title(c.ability)) : title(c.ability)}
            </DexLink>
          </EntryHover>
        </dd>
        <dt className="text-muted-foreground">Nature</dt>
        <dd>
          <EntryHover section="natures" name={c.nature}>
            <DexLink onClick={() => openDex({ section: "natures", name: c.nature })} testId="creature-nature">
              {nature.data ? (english(nature.data.names)?.name ?? title(c.nature)) : title(c.nature)}
            </DexLink>
          </EntryHover>
        </dd>
        <dt className="text-muted-foreground">{c.origin === "starter" ? "Chosen" : "Caught"}</dt>
        <dd>{new Date(c.caughtAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</dd>
      </dl>
    </div>
  );
}

function MoveRow({ move, link }: { move: { name: string; pp: number; maxPp: number }; link: { url: string } | undefined }) {
  const m = useResource("move", link);
  const name = m.data ? (english(m.data.names)?.name ?? title(move.name)) : title(move.name);
  return (
    <EntryHover section="moves" name={move.name}>
      <button
        onClick={() => openDex({ section: "moves", name: move.name })}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs shadow-raised hover:bg-foreground/[0.04]"
        data-testid="creature-move"
      >
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        {m.data && <TypeChip name={m.data.type.name} small />}
        <span className="w-12 text-right tabular-nums text-muted-foreground">
          {move.pp}/{move.maxPp}
        </span>
      </button>
    </EntryHover>
  );
}

/** The ability's link on its creature (the API's own address for it). */
const p_ability = (p: { abilities: { ability: { name: string; url: string } | null }[] } | undefined, name: string) => p?.abilities.find((a) => a.ability?.name === name)?.ability;

function DexLink({ onClick, testId, children, ...rest }: { onClick: () => void; testId: string; children: React.ReactNode } & React.ComponentProps<"button">) {
  return (
    <button {...rest} onClick={onClick} className="text-left underline decoration-foreground/20 underline-offset-2 hover:decoration-foreground" data-testid={testId}>
      {children}
    </button>
  );
}

/** Slots per PC box (the PC keeps its order when it changes). */
function BoxSizeInput() {
  const boxSize = useCreatures((s) => s.boxSize);
  const [draft, setDraft] = useState(String(boxSize));
  useEffect(() => setDraft(String(boxSize)), [boxSize]);
  const save = () => {
    const n = Number(draft);
    if (!draft.trim() || !Number.isFinite(n)) return setDraft(String(boxSize));
    setBoxSize(n).catch((e: unknown) => showError(e, "Couldn't change the box size"));
    setDraft(String(Math.max(MIN_BOX_SIZE, Math.min(MAX_BOX_SIZE, Math.round(n)))));
  };
  return (
    <label className="ml-3 flex items-center gap-1.5 text-xs text-muted-foreground" title={`${MIN_BOX_SIZE}–${MAX_BOX_SIZE}`}>
      Slots per box
      <Input
        type="number"
        min={MIN_BOX_SIZE}
        max={MAX_BOX_SIZE}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-6 w-16 px-1.5 text-xs"
        data-testid="pc-box-size"
      />
    </label>
  );
}

function DexButton() {
  return (
    <Button size="sm" variant="outline" className="h-7" onClick={() => openDex()} data-testid="open-dex">
      <BookOpen className="size-3.5" /> Dex
    </Button>
  );
}

/** Dev builds only, until encounters exist: a random creature from the API, to fill the PC. */
function AddRandom() {
  const dex = useDex();
  const [busy, setBusy] = useState(false);
  const add = async () => {
    setBusy(true);
    try {
      const list = await dex.all("pokemon-species");
      if (!list.length) throw new Error("The API has no creatures.");
      const id = Number(pick(cryptoRng, list).url.replace(/\/(index\.json)?$/, "").split("/").pop());
      const c = await makeCreature(dex, id, randomInt(cryptoRng, 2, 30), "debug");
      await addOwned(c, useCreatures.getState().boxSize);
    } catch (e) {
      showError(e, "Couldn't add a creature");
    } finally {
      setBusy(false);
      void refreshSave();
    }
  };
  return (
    <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={() => void add()} data-testid="game-add-random">
      <Plus className="size-3.5" /> Add random creature
    </Button>
  );
}
