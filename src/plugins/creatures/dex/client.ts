// Reads a PokeAPI-v2-shaped API from any address. Every file is checked
// (format.ts) and cached; links (`{ name, url }`) are followed as given.
//
// Two ways an API can be served:
// - like pokeapi.co: `{base}pokemon/1/`, lists with `?limit=&offset=`;
// - as static files (`staticFiles`): `{base}pokemon/1/index.json`, and each
//   list whole in `{base}pokemon/index.json` (how PokeAPI's own api-data is laid out).
// `staticFiles: "auto"` finds out which on the first request (the game's address is set at build time).

import { DexFormatError, isKind, parseList, parseResource, type Kind, type NamedList, type Pokemon, type ResourceOf, type UnnamedList } from "./format.ts";
import { borrowMoves, needsBorrowing } from "./learnset.ts";

export type DexErrorKind = "not-found" | "network" | "format";

export class DexError extends Error {
  readonly kind: DexErrorKind;
  readonly address: string;
  constructor(kind: DexErrorKind, address: string, message: string) {
    super(message);
    this.name = "DexError";
    this.kind = kind;
    this.address = address;
  }
}

/** Gets one JSON file by its full address (throws a DexError). */
export type DexSource = (address: string) => Promise<unknown>;

export function httpSource(fetchFn: typeof fetch = (...a) => fetch(...a)): DexSource {
  return async (address) => {
    let res: Response;
    try {
      res = await fetchFn(address, { headers: { Accept: "application/json" } });
    } catch (e) {
      throw new DexError("network", address, `Couldn't reach ${address}: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (res.status === 404) throw new DexError("not-found", address, `Not found: ${address}`);
    if (!res.ok) throw new DexError("network", address, `${address} answered ${res.status}`);
    try {
      return await res.json();
    } catch {
      throw new DexError("format", address, `${address} isn't JSON`);
    }
  };
}

/** At most `n` requests at a time (a crawl of PokeAPI shouldn't hammer it). */
export function limitSource(source: DexSource, n: number): DexSource {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (address) => {
    if (running >= n) await new Promise<void>((go) => waiting.push(go));
    running++;
    try {
      return await source(address);
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

/**
 * Files held in memory, keyed by address (the built-in starter set; tests).
 * Answers lists like pokeapi.co: `?limit=&offset=` pages the whole list.
 */
export function memorySource(files: Map<string, unknown>): DexSource {
  return async (address) => {
    const [path, query = ""] = address.split("?");
    const key = path.replace(/index\.json$/, "");
    const file = files.get(key);
    if (file === undefined) throw new DexError("not-found", address, `Not found: ${address}`);
    const params = new URLSearchParams(query);
    const all = file as { count?: number; results?: unknown[] };
    if (!params.has("limit") && !params.has("offset")) return file;
    if (!Array.isArray(all.results)) return file;
    const limit = Math.max(0, Number(params.get("limit") ?? 20) || 0);
    const offset = Math.max(0, Number(params.get("offset") ?? 0) || 0);
    const page = (o: number) => `${key}?offset=${o}&limit=${limit}`;
    return {
      count: all.results.length,
      next: offset + limit < all.results.length ? page(offset + limit) : null,
      previous: offset > 0 ? page(Math.max(0, offset - limit)) : null,
      results: all.results.slice(offset, offset + limit),
    };
  };
}

/** `https://x/api/v2` → `https://x/api/v2/`. */
export const normalizeBase = (base: string) => {
  const b = base.trim();
  return b.endsWith("/") ? b : `${b}/`;
};

/** The resource kind an address is for: `…/api/v2/move/12/` → "move". */
export function kindOf(address: string): string | null {
  const path = address.split("?")[0].replace(/index\.json$/, "").replace(/\/+$/, "");
  const parts = path.split("/");
  return parts.length >= 2 ? parts[parts.length - 2] : null;
}

export interface DexOptions {
  /** Where the API lives, e.g. `https://pokeapi.co/api/v2/`. */
  base: string;
  /** Served as static files: add `index.json` to every address. "auto": ask `pokemon-species/1/` like pokeapi.co first, else static. */
  staticFiles?: boolean | "auto";
  source?: DexSource;
}

export interface Dex {
  readonly base: string;
  /** One resource by id (or by name, on servers that support that, like pokeapi.co). */
  get<K extends Kind>(kind: K, idOrName: number | string): Promise<ResourceOf<K>>;
  /** Follows a link to the resource it names, checking that it is that kind. */
  follow<K extends Kind>(kind: K, link: { url: string }): Promise<ResourceOf<K>>;
  /** One page of a list. Static files have the whole list on one page. */
  list(kind: Kind, page?: { limit?: number; offset?: number }): Promise<NamedList | UnnamedList>;
  /** Every entry of a list, following `next`. */
  all(kind: Kind): Promise<{ name?: string; url: string }[]>;
}

/** The big kinds (a crinkle is up to half a megabyte on PokeAPI): at most this many finished ones stay cached each. */
export const CACHE_CAP = 200;
const CAPPED: ReadonlySet<Kind> = new Set<Kind>(["pokemon", "pokemon-species"]);

export function createDex(options: DexOptions & { cap?: number }): Dex {
  const base = normalizeBase(options.base);
  const source = options.source ?? httpSource();
  const cache = new Map<string, Promise<unknown>>();
  // Finished entries of the capped kinds, least recently used first (a read moves one to the end).
  // Ones still loading aren't in it, so a request on its way is never dropped and asked twice.
  const cap = options.cap ?? CACHE_CAP;
  const finished = new Map<Kind, Set<string>>();
  const touch = (kind: Kind, address: string) => {
    let used = finished.get(kind);
    if (!used) finished.set(kind, (used = new Set()));
    used.delete(address);
    used.add(address);
    for (const oldest of used) {
      if (used.size <= cap) break;
      used.delete(oldest);
      cache.delete(oldest);
    }
  };
  const toFile = (address: string) => (address.split("?")[0].endsWith("/") ? address.replace(/\/(\?|$)/, "/index.json$1") : address);

  // Whether the files are static: known, or found out once (a network failure asks again next time).
  let mode: Promise<boolean> | null = options.staticFiles === "auto" ? null : Promise.resolve(options.staticFiles === true);
  const isStatic = (): Promise<boolean> => {
    if (mode) return mode;
    const probe = `${base}pokemon-species/1/`;
    const found = source(probe).then(
      (raw) => raw === null || typeof raw !== "object",
      (e: unknown) => {
        if (e instanceof DexError && e.kind !== "network") return true;
        mode = null;
        throw e;
      },
    );
    mode = found;
    return found;
  };

  const load = <T>(address: string, parse: (raw: unknown) => T, finish?: (value: T) => Promise<T>, capped?: Kind): Promise<T> => {
    const hit = cache.get(address);
    if (hit) {
      if (capped && finished.get(capped)?.has(address)) touch(capped, address);
      return hit as Promise<T>;
    }
    const parsed = isStatic().then((plain) => source(plain ? toFile(address) : address)).then((raw) => {
      try {
        return parse(raw);
      } catch (e) {
        if (e instanceof DexFormatError) throw new DexError("format", address, e.message);
        throw e;
      }
    });
    const p = finish ? parsed.then(finish) : parsed;
    cache.set(address, p);
    p.then(
      () => {
        if (capped && cache.get(address) === p) touch(capped, address);
      },
      () => cache.delete(address), // try again next time
    );
    return p;
  };

  const follow = <K extends Kind>(kind: K, link: { url: string }): Promise<ResourceOf<K>> => {
    const found = kindOf(link.url);
    if (found !== kind) {
      return Promise.reject(new DexError("format", link.url, `${link.url} should be a ${kind} address${found && isKind(found) ? `, but it's a ${found}` : ""}`));
    }
    const finish = kind === "pokemon" ? (p: ResourceOf<K>) => withMainGameMoves(p as Pokemon) as Promise<ResourceOf<K>> : undefined;
    return load(link.url, (raw) => parseResource(kind, raw, link.url), finish, CAPPED.has(kind) ? kind : undefined);
  };

  /**
   * A form whose moves are only in spin-offs (or that lists none) gets its species' default variety's
   * main-series moves (dex/learnset.ts). A broken link to those keeps it as it is; a network failure
   * fails the load (so it's tried again).
   */
  const withMainGameMoves = async (pokemon: Pokemon): Promise<Pokemon> => {
    if (!needsBorrowing(pokemon)) return pokemon;
    try {
      const species = await follow("pokemon-species", pokemon.species);
      const variety = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
      if (!variety || variety.pokemon.name === pokemon.name) return pokemon;
      return borrowMoves(pokemon, await follow("pokemon", variety.pokemon));
    } catch (e) {
      if (e instanceof DexError && e.kind !== "network") return pokemon;
      throw e;
    }
  };

  const list = async (kind: Kind, page: { limit?: number; offset?: number } = {}) => {
    const address = (await isStatic()) ? `${base}${kind}/` : `${base}${kind}/?offset=${page.offset ?? 0}&limit=${page.limit ?? 20}`;
    return load(address, (raw) => parseList(kind, raw, address));
  };

  return {
    base,
    get: (kind, idOrName) => follow(kind, { url: `${base}${kind}/${encodeURIComponent(String(idOrName))}/` }),
    follow,
    list,
    async all(kind) {
      const first = await list(kind, { limit: 100000, offset: 0 });
      const out: { name?: string; url: string }[] = [...first.results];
      let next = first.next;
      for (let guard = 0; next && guard < 1000; guard++) {
        const at = next;
        const pageOf = await load(at, (raw) => parseList(kind, raw, at));
        out.push(...pageOf.results);
        next = pageOf.next;
      }
      return out;
    },
  };
}
