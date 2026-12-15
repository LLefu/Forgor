// Reads every species (or a sample) and follows every link the game uses,
// reporting what's missing or broken. Tests only (the in-app "Check data" button
// was removed, Dec 2026, the user's choice): it checks the built-in starter set,
// and pointed at pokeapi.co it proves our reading of the format matches the
// original (the manual compat test).

import { DexError, type Dex } from "./client.ts";
import type { ChainLink, Kind, NamedRef, Pokemon } from "./format.ts";

export interface DexProblem {
  level: "error" | "warning";
  address: string;
  message: string;
}

export interface CheckOptions {
  /** Only these species (ids or names); default every species in the list. */
  species?: (number | string)[];
  /** Check at most this many moves per creature (a crawl of pokeapi.co would read hundreds). */
  movesPerCreature?: number;
  /** Also check that pictures exist: front, back and artwork. */
  imageExists?: (address: string) => Promise<boolean>;
  onProgress?: (done: number, total: number) => void;
}

export interface CheckResult {
  problems: DexProblem[];
  /** Resources read, by kind. */
  counts: Partial<Record<Kind | "image", number>>;
}

export async function checkDex(dex: Dex, options: CheckOptions = {}): Promise<CheckResult> {
  const problems: DexProblem[] = [];
  const counts: CheckResult["counts"] = {};
  const seen = new Map<string, Promise<unknown>>();

  const report = (e: unknown, address: string) => {
    const message = e instanceof Error ? e.message : String(e);
    problems.push({ level: "error", address: e instanceof DexError ? e.address : address, message });
  };

  /** Work started by `then`s; drained before returning. */
  const pending: Promise<unknown>[] = [];
  /** Resources whose links were followed already (read once, walk once). */
  const walked = new Set<string>();

  /**
   * Reads a linked resource once; `then` runs the first time it's read. The promise only
   * waits for the read: links point back (a species → its chain → that species), so waiting
   * for the walk below it too would wait on itself.
   */
  function visit(kind: Kind, link: { url: string }, then?: (resource: unknown) => Promise<unknown> | void): Promise<unknown> {
    const key = `${kind} ${link.url}`;
    let read = seen.get(key);
    if (!read) {
      read = dex.follow(kind, link).then(
        (r) => {
          counts[kind] = (counts[kind] ?? 0) + 1;
          return r;
        },
        (e) => {
          report(e, link.url);
          return undefined;
        },
      );
      seen.set(key, read);
    }
    if (then && !walked.has(key)) {
      walked.add(key);
      pending.push(read.then((r) => (r === undefined ? undefined : then(r))).catch((e) => report(e, link.url)));
    }
    return read;
  }
  const settle = async () => {
    while (pending.length) await Promise.all(pending.splice(0));
  };

  const images = async (owner: string, urls: (string | null | undefined)[]) => {
    if (!options.imageExists) return;
    for (const u of urls) {
      if (!u) continue;
      counts.image = (counts.image ?? 0) + 1;
      const ok = await options.imageExists(u).catch(() => false);
      if (!ok) problems.push({ level: "warning", address: u, message: `${owner}: picture not found (the fallback will show)` });
    }
  };

  const typeDeep = (t: NamedRef) =>
    visit("type", t, (type) => {
      const r = (type as { damage_relations: Record<string, NamedRef[]> }).damage_relations;
      return Promise.all(Object.values(r).flat().map((o) => visit("type", o))).then(() => undefined);
    });

  const pokemonDeep = (p: NamedRef) =>
    visit("pokemon", p, async (raw) => {
      const mon = raw as Pokemon;
      const moves = options.movesPerCreature === undefined ? mon.moves : mon.moves.slice(0, options.movesPerCreature);
      await Promise.all([
        visit("pokemon-species", mon.species),
        ...mon.types.map((t) => typeDeep(t.type)),
        ...mon.stats.map((s) => visit("stat", s.stat)),
        ...mon.abilities.flatMap((a) => (a.ability ? [visit("ability", a.ability)] : [])),
        ...moves.flatMap((m) => [
          visit("move", m.move, (mv) => {
            const move = mv as { type: NamedRef; damage_class: NamedRef; stat_changes: { stat: NamedRef }[] };
            return Promise.all([typeDeep(move.type), visit("move-damage-class", move.damage_class), ...move.stat_changes.map((s) => visit("stat", s.stat))]).then(() => undefined);
          }),
          ...m.version_group_details.map((d) => visit("move-learn-method", d.move_learn_method)),
        ]),
        images(`${mon.name}`, [mon.sprites.front_default, mon.sprites.back_default, mon.sprites.other?.["official-artwork"]?.front_default]),
      ]);
      if (!mon.sprites.front_default) problems.push({ level: "warning", address: p.url, message: `${mon.name}: no front_default picture (the fallback will show)` });
    });

  const chainDeep = (link: { url: string }) =>
    visit("evolution-chain", link, (raw) => {
      const walk = (l: ChainLink): Promise<unknown>[] => [
        visit("pokemon-species", l.species),
        ...l.evolution_details.flatMap((d) => [visit("evolution-trigger", d.trigger), ...(d.item ? [visit("item", d.item)] : [])]),
        ...l.evolves_to.flatMap(walk),
      ];
      return Promise.all(walk((raw as { chain: ChainLink }).chain)).then(() => undefined);
    });

  let targets: { url: string }[];
  try {
    targets = options.species ? options.species.map((s) => ({ url: `${dex.base}pokemon-species/${s}/` })) : await dex.all("pokemon-species");
  } catch (e) {
    report(e, `${dex.base}pokemon-species/`);
    return { problems, counts };
  }

  let done = 0;
  options.onProgress?.(0, targets.length);
  for (const target of targets) {
    await visit("pokemon-species", target, async (raw) => {
      const sp = raw as { name: string; generation: NamedRef; growth_rate: NamedRef; evolution_chain: { url: string } | null; varieties: { pokemon: NamedRef }[]; evolves_from_species: NamedRef | null };
      if (!sp.evolution_chain) problems.push({ level: "warning", address: target.url, message: `${sp.name} has no evolution chain` });
      await Promise.all([
        visit("generation", sp.generation),
        visit("growth-rate", sp.growth_rate),
        ...(sp.evolution_chain ? [chainDeep(sp.evolution_chain)] : []),
        ...(sp.evolves_from_species ? [visit("pokemon-species", sp.evolves_from_species)] : []),
        ...sp.varieties.map((v) => pokemonDeep(v.pokemon)),
      ]);
    });
    await settle();
    options.onProgress?.(++done, targets.length);
  }

  // Generations group the Dex: each must list existing species.
  try {
    const generations = await dex.all("generation");
    await Promise.all(generations.map((g) => visit("generation", g, (raw) => {
      const gen = raw as { pokemon_species: NamedRef[] };
      return Promise.all(gen.pokemon_species.map((sp) => visit("pokemon-species", sp))).then(() => undefined);
    })));
    await settle();
  } catch (e) {
    report(e, `${dex.base}generation/`);
  }

  // Natures are all read: the game picks one at random for every catch.
  try {
    const natures = await dex.all("nature");
    await Promise.all(natures.map((n) => visit("nature", n, (raw) => {
      const nat = raw as { increased_stat: NamedRef | null; decreased_stat: NamedRef | null };
      return Promise.all([nat.increased_stat, nat.decreased_stat].flatMap((s) => (s ? [visit("stat", s)] : []))).then(() => undefined);
    })));
    await settle();
  } catch (e) {
    report(e, `${dex.base}nature/`);
  }

  return { problems, counts };
}
