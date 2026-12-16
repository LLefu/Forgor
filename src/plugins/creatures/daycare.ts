import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { addOwned, hatchOwned, listOwned, setEggLeft, updateOwned, type OwnedCreature, type PlacedCreature, type Placement } from "@/data/creatures";
import type { Dex } from "./dex/client";
import { type BreedParent, breedingRefusal, eggForm, eggIsDue, finishEgg, formParent, hatchPace, planEgg, roles, inheritMoves } from "./game/breeding";
import { formTarget, makeCreature } from "./game/create";
import type { ChainLink } from "./dex/format";
import { cryptoRng, movesAtLevel, startingFriendship } from "./game/rules";
import { PLUGIN, dexFor, loadCreatures, useCreatures } from "./state";
import { refreshSave } from "./shared";
import { checkOffer } from "./game/trade";

/**
 * The daycare (plugin storage `daycare`): two parents (save place 'daycare') and an egg timer on the
 * clock, also while Forgor is closed (the user's choice): once two that can breed are in, an egg is
 * due `DAYCARE_TIME` later and waits there until you take it, which starts the next timer. Eggs
 * hatch in the team over running time (`incubate`, from the encounter tick); the hatch screen
 * (Hatch.tsx) only plays while the Creatures page is open.
 */

interface Saved {
  /** When the current timer started (ISO); null = no timer (not two parents that can breed). */
  since: string | null;
  /** The egg waiting to be taken, already decided (so a parent taken out doesn't change it). */
  egg: OwnedCreature | null;
}

export const useDaycare = create<Saved & { loaded: boolean; refusal: string | null }>(() => ({ loaded: false, since: null, egg: null, refusal: null }));

let loading: Promise<void> | null = null;
export function loadDaycare() {
  loading ??= getPluginValue<Partial<Saved> | null>(PLUGIN, "daycare", null).then((s) => {
    const egg = s?.egg ? checkOffer({ creature: s.egg })?.creature ?? null : null;
    useDaycare.setState({
      loaded: true,
      since: typeof s?.since === "string" && !Number.isNaN(Date.parse(s.since)) ? s.since : null,
      egg: egg?.egg ? egg : null,
    });
  });
  return loading;
}

const save = () => {
  const { since, egg } = useDaycare.getState();
  return setPluginValue(PLUGIN, "daycare", { since, egg });
};

/** A creature as breeding reads it: its species and its variety's abilities from the API. */
async function asParent(dex: Dex, c: OwnedCreature): Promise<BreedParent> {
  const [species, pokemon] = await Promise.all([dex.get("pokemon-species", c.speciesId), dex.get("pokemon", c.pokemonId)]);
  return { creature: c, species, abilities: pokemon.abilities };
}

export const parentsOf = (owned: PlacedCreature[]) => owned.filter((c) => c.at.place === "daycare").sort((a, b) => a.at.slot - b.at.slot);

let queue: Promise<unknown> = Promise.resolve();
/** One at a time: the minute tick, a parent moved and taking the egg all change the same thing. */
const inTurn = <T>(fn: () => Promise<T>): Promise<T> => {
  const run = queue.then(fn);
  queue = run.catch(() => undefined);
  return run;
};

/**
 * Looks at the daycare now: starts the timer when two parents that can breed are in, stops it when
 * not, and lays the egg once it's due (unless one already waits). Run every minute, at start and
 * whenever a parent comes or goes.
 */
export function checkDaycare(now = new Date()) {
  return inTurn(async () => {
    await Promise.all([loadDaycare(), loadCreatures()]);
    const dex = dexFor(useCreatures.getState().api);
    const parents = parentsOf(await listOwned());
    const before = useDaycare.getState();
    let refusal: string | null = null;
    let pair: [BreedParent, BreedParent] | null = null;
    if (parents.length === 2) {
      pair = [await asParent(dex, parents[0]), await asParent(dex, parents[1])];
      refusal = breedingRefusal(...pair);
    }
    const breeding = !!pair && !refusal;
    let since = breeding ? (before.since ?? now.toISOString()) : null;
    let egg = before.egg;
    if (breeding && !egg && eggIsDue(since, now)) {
      egg = await makeEgg(dex, pair![0], pair![1]);
      // The timer stops while the egg waits; taking it starts the next one.
      since = before.since;
    }
    useDaycare.setState({ since, egg, refusal });
    if (since !== before.since || egg !== before.egg) await save();
  });
}

/** Lays an egg from these two (the games' rules: game/breeding.ts). */
export async function makeEgg(dex: Dex, a: BreedParent, b: BreedParent): Promise<OwnedCreature> {
  const { mother } = roles(a, b);
  const chainLink = (await dex.get("pokemon-species", mother.species.id)).evolution_chain;
  const chain = chainLink ? await dex.follow("evolution-chain", chainLink) : { chain: { is_baby: false, species: { name: mother.species.name, url: `${dex.base}pokemon-species/${mother.species.id}/` }, evolution_details: [], evolves_to: [] }, baby_trigger_item: null };
  const me = useCreatures.getState().trainer;
  const plan = planEgg(cryptoRng, a, b, chain, me?.id);
  const species = await dex.follow("pokemon-species", plan.species);
  // Its form: a regional one passes on (from an Everstone holder, else the mother).
  const form = await eggFormOf(dex, chain.chain, [formParent(a, b), mother], species.name);
  const target = form ? await formTarget(dex, species, form) : null;
  const base = await makeCreature(dex, species.id, 1, "bred", undefined, target ? { variety: target.pokemon, formId: target.formId } : {});
  const pokemon = await dex.get("pokemon", base.pokemonId);
  // PP for the moves it can get: what it knows at level 1 and what its parents know.
  const wanted = new Set([...movesAtLevel(pokemon, 1), ...inheritMoves(pokemon, roles(a, b).mother, roles(a, b).father)]);
  const pp = new Map<string, number | null>();
  await Promise.all(
    pokemon.moves
      .filter((m) => wanted.has(m.move.name))
      .map(async (m) => pp.set(m.move.name, (await dex.follow("move", m.move).catch(() => null))?.pp ?? null)),
  );
  const egg = finishEgg(base, plan, a, b, { species, pokemon }, (n) => pp.get(n));
  // Yours until it hatches (the hatcher becomes its trainer then, like the games).
  return { ...egg, trainer: me ?? null, caughtAt: new Date().toISOString() };
}

/** The first of these parents (by preference) whose form passes on to an egg of `eggSpecies`: its form's name, else null. */
async function eggFormOf(dex: Dex, chain: ChainLink, parents: BreedParent[], eggSpecies: string): Promise<string | null> {
  for (const p of parents) {
    if (p.creature.pokemonId == null) continue;
    const [species, pokemon] = await Promise.all([dex.get("pokemon-species", p.creature.speciesId), dex.get("pokemon", p.creature.pokemonId)]).catch(() => [null, null] as const);
    if (!species || !pokemon) continue;
    const plain = (species.varieties.find((v) => v.is_default) ?? species.varieties[0])?.pokemon.name;
    if (plain === pokemon.name) continue;
    const form = eggForm(chain, species.name, pokemon.name, false, eggSpecies);
    if (form) return form;
  }
  return null;
}

/** Takes the waiting egg: into the team if there's room, else the PC. The next timer starts. */
export function takeEgg(): Promise<Placement> {
  return inTurn(async () => {
    await loadDaycare();
    const { egg, refusal } = useDaycare.getState();
    if (!egg) throw new Error("There's no egg yet.");
    const at = await addOwned(egg);
    const parents = parentsOf(await listOwned());
    const breeding = parents.length === 2 && !refusal;
    useDaycare.setState({ egg: null, since: breeding ? new Date().toISOString() : null });
    await save();
    await refreshSave();
    return at;
  });
}

/**
 * Eggs in the team warm up over running time (the encounter tick: not while locked or asleep):
 * `elapsed` seconds take that many seconds off each one's time left, twice as fast with Flame Body
 * or the like in the team. Returns whether anything changed.
 */
export async function incubate(elapsed: number): Promise<boolean> {
  if (elapsed <= 0) return false;
  const team = (await listOwned()).filter((c) => c.at.place === "team");
  const pace = hatchPace(team);
  let changed = false;
  for (const c of team) {
    if (!c.egg || c.egg.left <= 0) continue;
    await setEggLeft(c.id, c.egg.left - (elapsed / 60) * pace);
    changed = true;
  }
  return changed;
}

/** The first egg in the team that's ready to hatch (none while it isn't). */
export const readyEgg = (owned: PlacedCreature[] | undefined) => owned?.find((c) => c.at.place === "team" && c.egg && c.egg.left <= 0) ?? null;

/** It hatches: the hatcher becomes its trainer, it starts with its species' friendship and full HP. */
export async function hatch(c: OwnedCreature) {
  await loadCreatures();
  const trainer = useCreatures.getState().trainer;
  if (!trainer) throw new Error("You need to be a trainer first.");
  const dex = dexFor(useCreatures.getState().api);
  const species = await dex.get("pokemon-species", c.speciesId);
  await hatchOwned(c.id, { trainer, friendship: startingFriendship(species), at: new Date().toISOString() });
  const { maxHpOf } = await import("./battleState");
  const hatched = (await listOwned()).find((x) => x.id === c.id);
  if (hatched) await updateOwned({ ...hatched, hp: await maxHpOf(dex, hatched), status: null });
  await refreshSave();
}
