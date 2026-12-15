import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Search, Settings2, ShieldCheck, X } from "lucide-react";
import { useFold } from "@/app/folds";
import { PageHeader } from "@/features/todos/TodosPage";
import { LoadError } from "@/components/LoadError";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { TabBackButton } from "@/components/TabBack";
import { Segmented } from "@/features/themes/Segmented";
import { openPluginSettings, pluginView } from "../host";
import type { ChainLink, EvolutionDetail, Generation, NamedRef, Pokemon, Species } from "./dex/format";
import { TypeChip, defaultVariety, english, idOf, number, showInDex, speciesName, title, useResource, useSpecies } from "./shared";
import { EntryDetail, EntryHover, EntryList, SECTION_NOUN } from "./DexEntries";
import { checkDex, type CheckResult } from "./dex/check";
import { PLUGIN, imageExists, loadCreatures, useCreatures, useDex, useDexKey, type DexSection } from "./state";
import { Sprite } from "./Sprite";

const PAGE = 60;
// ── Page ────────────────────────────────────────────────────────────────────

type Entry = { url: string; name: string; id: number };
interface Group {
  key: string;
  title: string;
  entries: Entry[];
}
export const genTitle = (g: Generation) => english(g.names)?.name ?? title(g.name);

export function DexPage() {
  const dex = useDex();
  const key = useDexKey();
  const { loaded, api, selected, generation, section, entry } = useCreatures();
  const [search, setSearch] = useState("");
  // Each list starts unfiltered (a link from a creature to its move must find it).
  useEffect(() => setSearch(""), [section]);
  useEffect(() => void loadCreatures(), []);
  const list = useQuery({ queryKey: [...key, "species-list"], queryFn: () => dex.all("pokemon-species"), enabled: loaded, staleTime: Infinity, retry: false });
  // PokeAPI's grouping: each generation lists its species.
  const gens = useQuery({
    queryKey: [...key, "generations"],
    queryFn: async () => (await Promise.all((await dex.all("generation")).map((g) => dex.follow("generation", g)))).sort((a, b) => a.id - b.id),
    enabled: loaded,
    staleTime: Infinity,
    retry: false,
  });
  const entries = useMemo<Entry[]>(() => (list.data ?? []).map((r) => ({ url: r.url, name: r.name ?? "", id: idOf(r.url) })), [list.data]);
  const groups = useMemo<Group[]>(() => {
    if (!gens.data?.length) return [{ key: "all", title: "", entries }];
    const genOf = new Map<number, string>();
    for (const g of gens.data) for (const sp of g.pokemon_species) genOf.set(idOf(sp.url), String(g.id));
    const out: Group[] = gens.data.map((g) => ({ key: String(g.id), title: genTitle(g), entries: entries.filter((e) => genOf.get(e.id) === String(g.id)) }));
    const rest = entries.filter((e) => !genOf.has(e.id));
    if (rest.length) out.push({ key: "none", title: "No generation", entries: rest });
    return out.filter((g) => g.entries.length);
  }, [entries, gens.data]);
  const q = search.trim().toLowerCase().replace(/^#/, "");
  const matches = (e: Entry) => !q || e.name.includes(q) || String(e.id) === q.replace(/^0+/, "");
  const shownGroups = groups
    .filter((g) => generation === null || g.key === generation || groups.length === 1)
    .map((g) => ({ ...g, entries: g.entries.filter(matches) }))
    .filter((g) => g.entries.length);
  const total = shownGroups.reduce((n, g) => n + g.entries.length, 0);
  const select = (id: number | null) => useCreatures.setState({ selected: id });
  const current = entries.find((e) => e.id === selected) ?? null;

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="dex-page">
      <PageHeader title="Dex" icon={<TabBackButton view={pluginView(PLUGIN, "dex")} fallback={pluginView(PLUGIN, "game")} label="Back to Creatures" />} subtitle={`${list.data ? `${entries.length} creatures · ` : ""}${api.base ? api.base : "Built-in starter set"}`}>
        <div className="flex gap-2">
          <CheckButton />
          <Button size="sm" variant="outline" className="h-7" onClick={() => openPluginSettings(PLUGIN)} data-testid="dex-settings">
            <Settings2 className="size-3.5" /> API address
          </Button>
        </div>
      </PageHeader>
      <CheckResults />
      <div className="flex min-h-0 flex-1 border-t">
        <aside className="flex w-[300px] shrink-0 flex-col border-r max-md:w-[220px]">
          <div className="space-y-2 p-2">
            <Segmented<DexSection>
              label="Dex list"
              value={section}
              onChange={(v) => useCreatures.setState({ section: v })}
              options={[
                { value: "creatures", label: "Creatures" },
                { value: "moves", label: "Moves" },
                { value: "abilities", label: "Abilities" },
                { value: "natures", label: "Natures" },
              ]}
              itemClassName="flex-1 px-1.5 text-xs"
              testId="dex-sections"
            />
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={section === "creatures" ? "Name or number" : "Name"} className="h-8 pl-7 text-[13px]" data-testid="dex-search" />
            </div>
            {section === "creatures" && groups.length > 1 && (
              <div className="flex flex-wrap gap-1" data-testid="dex-generations">
                {[{ key: null, label: "All", hint: "Every generation" }, ...groups.map((g, i) => ({ key: g.key, label: g.key === "none" ? "–" : String(i + 1), hint: g.title }))].map((c) => (
                  <button
                    key={c.key ?? "all"}
                    title={c.hint}
                    onClick={() => useCreatures.setState({ generation: c.key })}
                    aria-pressed={generation === c.key}
                    className={cn("h-6 min-w-6 rounded-md px-1.5 text-xs", generation === c.key ? "bg-foreground/[0.09] font-medium" : "text-muted-foreground hover:bg-foreground/[0.04]")}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-1 pb-2" data-remember-scroll>
            {section !== "creatures" ? (
              <EntryList key={`${key[1]} ${section}`} section={section} search={search} />
            ) : (
              <>
            {list.isPending && loaded && <p className="px-3 py-2 text-xs text-muted-foreground">Loading the list…</p>}
            {list.error && <LoadError error={list.error} onRetry={() => list.refetch()} className="px-3 py-2" />}
            {gens.error && <p className="px-3 py-1 text-[11px] text-muted-foreground" title={gens.error.message}>No generations in this API: not grouped.</p>}
            {list.data && !total && <p className="px-3 py-2 text-xs text-muted-foreground">Nothing matches.</p>}
            {shownGroups.map((g) => (
              <GenerationSection key={`${key[1]} ${g.key}`} group={g} grouped={groups.length > 1} forceOpen={!!q} selected={selected} onSelect={select} />
            ))}
              </>
            )}
          </div>
        </aside>
        <section className="min-w-0 flex-1 overflow-y-auto" data-remember-scroll>
          {section !== "creatures" ? (
            entry ? (
              <EntryDetail key={`${section} ${entry}`} section={section} name={entry} />
            ) : (
              <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground">Pick a {SECTION_NOUN[section]} to see everything the API says about it.</div>
            )
          ) : current ? (
            <DexDetail key={current.url} link={current} onSelect={select} />
          ) : (
            <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground">Pick a creature to see everything the API says about it.</div>
          )}
        </section>
      </div>
    </div>
  );
}

/** One generation's creatures, folded away with its heading (remembered). */
function GenerationSection({ group, grouped, forceOpen, selected, onSelect }: { group: Group; grouped: boolean; forceOpen: boolean; selected: number | null; onSelect: (id: number) => void }) {
  const [folded, setFolded] = useFold("creatures-generation", group.key);
  const [shown, setShown] = useState(PAGE);
  const open = forceOpen || !grouped || !folded;
  return (
    <section className="mb-1" data-testid="dex-generation">
      {grouped && (
        <button
          className="sticky top-0 z-10 flex w-full items-center gap-1.5 rounded-md bg-background/95 px-2 py-1.5 text-left text-xs font-medium backdrop-blur"
          onClick={() => setFolded(!folded)}
          aria-expanded={open}
        >
          <ChevronDown className={cn("size-3.5 text-muted-foreground transition-transform", !open && "-rotate-90")} />
          <span className="truncate">{group.title}</span>
          <span className="font-normal text-muted-foreground">{group.entries.length}</span>
        </button>
      )}
      {open &&
        group.entries.slice(0, shown).map((e) => <DexRow key={e.url} link={e} active={e.id === selected} onClick={() => onSelect(e.id)} />)}
      {open && group.entries.length > shown && (
        <button className="mx-2 mt-1 w-[calc(100%-16px)] rounded-md py-1.5 text-xs text-muted-foreground hover:bg-foreground/[0.04]" onClick={() => setShown((n) => n + PAGE)}>
          Show more ({group.entries.length - shown} left)
        </button>
      )}
    </section>
  );
}

function DexRow({ link, active, onClick }: { link: { url: string; name: string; id: number }; active: boolean; onClick: () => void }) {
  const species = useSpecies(link);
  const mon = useResource("pokemon", defaultVariety(species.data));
  const error = species.error ?? mon.error;
  return (
    <button
      onClick={onClick}
      aria-current={active || undefined}
      className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1 text-left", active ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]")}
      data-testid="dex-row"
    >
      <Sprite src={mon.data?.sprites.front_default} alt={link.name} className="size-10" />
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5">
          <span className="text-[11px] tabular-nums text-muted-foreground">{number(link.id)}</span>
          <span className="truncate text-[13px] font-medium">{species.data ? speciesName(species.data) : title(link.name)}</span>
        </span>
        <span className="mt-0.5 flex gap-1">{mon.data?.types.map((t) => <TypeChip key={t.type.name} name={t.type.name} small />)}</span>
      </span>
      {error && <span className="size-2 shrink-0 rounded-full bg-destructive" title={error.message} data-testid="dex-row-error" />}
    </button>
  );
}

// ── Detail ──────────────────────────────────────────────────────────────────

function Block({ title: heading, children, className }: { title: string; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("rounded-lg border p-4", className)}>
      <h3 className="mb-3 text-xs font-medium text-muted-foreground">{heading}</h3>
      {children}
    </section>
  );
}

function DexDetail({ link, onSelect }: { link: { url: string; id: number }; onSelect: (id: number) => void }) {
  const species = useSpecies(link);
  const mon = useResource("pokemon", defaultVariety(species.data));
  if (species.error) return <LoadError error={species.error} onRetry={() => species.refetch()} className="p-6" />;
  if (mon.error) return <LoadError error={mon.error} onRetry={() => mon.refetch()} className="p-6" />;
  if (!species.data || !mon.data) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  const s = species.data;
  const p = mon.data;
  const art = p.sprites.other?.["official-artwork"]?.front_default ?? p.sprites.front_default;
  const flavor = english(s.flavor_text_entries)?.flavor_text.replace(/[\f\n\r]+/g, " ");
  return (
    <div className="space-y-4 p-6" data-testid="dex-detail">
      <header className="flex flex-wrap items-center gap-6">
        <Sprite src={art} alt={s.name} smooth className="size-40 rounded-xl bg-foreground/[0.03]" />
        <div className="min-w-0 flex-1">
          <div className="text-sm tabular-nums text-muted-foreground">{number(s.id)}</div>
          <h2 className="text-2xl font-semibold tracking-tight" data-testid="dex-name">{speciesName(s)}</h2>
          <div className="text-sm text-muted-foreground">{english(s.genera)?.genus}</div>
          <div className="mt-2 flex gap-1.5">{p.types.map((t) => <TypeChip key={t.type.name} name={t.type.name} />)}</div>
          {flavor && <p className="mt-3 max-w-prose text-sm">{flavor}</p>}
          <div className="mt-2 flex flex-wrap gap-1">
            {s.is_legendary && <span className="rounded bg-amber-500/15 px-1.5 text-xs text-amber-700 dark:text-amber-300">Legendary</span>}
            {s.is_mythical && <span className="rounded bg-violet-500/15 px-1.5 text-xs text-violet-700 dark:text-violet-300">Mythical</span>}
            {s.is_baby && <span className="rounded bg-sky-500/15 px-1.5 text-xs text-sky-700 dark:text-sky-300">Baby</span>}
          </div>
        </div>
      </header>

      <Block title="Pictures">
        <div className="flex flex-wrap gap-4">
          {(
            [
              ["Front", p.sprites.front_default],
              ["Back", p.sprites.back_default],
              ["Shiny", p.sprites.front_shiny],
              ["Shiny back", p.sprites.back_shiny],
              ["Artwork", p.sprites.other?.["official-artwork"]?.front_default],
            ] as const
          ).map(([label, src]) => (
            <figure key={label} className="text-center">
              <Sprite src={src} alt={`${s.name} ${label}`} smooth={label === "Artwork"} className="size-24" />
              <figcaption className="text-[11px] text-muted-foreground">{label}</figcaption>
            </figure>
          ))}
        </div>
      </Block>

      <div className="grid gap-4 lg:grid-cols-2">
        <Stats mon={p} />
        <Facts species={s} mon={p} />
      </div>
      <Abilities mon={p} />
      <Evolution species={s} onSelect={onSelect} />
      <Matchups mon={p} />
      <Moves mon={p} />
      <Block title="Raw data">
        <details>
          <summary className="cursor-pointer text-xs text-muted-foreground">pokemon-species/{s.id} and pokemon/{p.id} as the API sent them</summary>
          <pre className="mt-2 max-h-96 overflow-auto rounded bg-foreground/[0.03] p-3 text-[11px]">{JSON.stringify({ species: s, pokemon: p }, null, 2)}</pre>
        </details>
      </Block>
    </div>
  );
}

const STAT_LABEL: Record<string, string> = { hp: "HP", attack: "Attack", defense: "Defense", "special-attack": "Sp. Atk", "special-defense": "Sp. Def", speed: "Speed" };

function Stats({ mon }: { mon: Pokemon }) {
  const total = mon.stats.reduce((a, s) => a + s.base_stat, 0);
  const effort = mon.stats.filter((s) => s.effort > 0).map((s) => `${s.effort} ${STAT_LABEL[s.stat.name] ?? title(s.stat.name)}`);
  return (
    <Block title="Base stats">
      <div className="space-y-1.5" data-testid="dex-stats">
        {mon.stats.map((s) => (
          <div key={s.stat.name} className="grid grid-cols-[64px_32px_1fr] items-center gap-2 text-xs">
            <span className="text-muted-foreground">{STAT_LABEL[s.stat.name] ?? title(s.stat.name)}</span>
            <span className="text-right tabular-nums font-medium">{s.base_stat}</span>
            <span className="h-2 overflow-hidden rounded-full bg-foreground/[0.06]">
              <span className="block h-full rounded-full" style={{ width: `${Math.min(100, (s.base_stat / 180) * 100)}%`, background: `hsl(${Math.min(120, s.base_stat)} 60% 45%)` }} />
            </span>
          </div>
        ))}
        <div className="grid grid-cols-[64px_32px_1fr] gap-2 pt-1 text-xs">
          <span className="text-muted-foreground">Total</span>
          <span className="text-right font-semibold tabular-nums">{total}</span>
        </div>
        <p className="pt-1 text-xs text-muted-foreground">Effort values when beaten: {effort.join(", ") || "none"}</p>
      </div>
    </Block>
  );
}

function Facts({ species: s, mon }: { species: Species; mon: Pokemon }) {
  const growth = useResource("growth-rate", s.growth_rate);
  const gen = useResource("generation", s.generation);
  const gender = s.gender_rate < 0 ? "Genderless" : `${(s.gender_rate / 8) * 100}% female`;
  const rows: [string, React.ReactNode][] = [
    ["Generation", gen.data ? genTitle(gen.data) : gen.error ? <span className="text-destructive">{gen.error.message}</span> : title(s.generation.name)],
    ["Height", `${mon.height / 10} m`],
    ["Weight", `${mon.weight / 10} kg`],
    ["Base experience", mon.base_experience ?? "–"],
    ["Capture rate", `${s.capture_rate} / 255`],
    ["Base happiness", s.base_happiness ?? "–"],
    ["Growth rate", growth.data ? `${title(growth.data.name)} · ${growth.data.levels.at(-1)?.experience.toLocaleString()} XP to level ${growth.data.levels.at(-1)?.level}` : growth.error ? <span className="text-destructive">{growth.error.message}</span> : title(s.growth_rate.name)],
    ["Gender", gender],
    ["Egg groups", s.egg_groups.map((g) => title(g.name)).join(", ") || "–"],
    ["Hatch counter", s.hatch_counter ?? "–"],
  ];
  return (
    <Block title="Details">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-xs">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0">{v}</dd>
          </div>
        ))}
      </dl>
    </Block>
  );
}

function Abilities({ mon }: { mon: Pokemon }) {
  return (
    <Block title="Abilities">
      <ul className="space-y-2">
        {mon.abilities.map((a) => (a.ability ? <AbilityRow key={a.slot} link={a.ability} hidden={a.is_hidden} /> : null))}
      </ul>
    </Block>
  );
}
function AbilityRow({ link, hidden }: { link: NamedRef; hidden: boolean }) {
  const ability = useResource("ability", link);
  const text = ability.data && english(ability.data.effect_entries)?.short_effect;
  return (
    <li className="text-xs">
      <EntryHover section="abilities" name={link.name} side="right">
        <button className="font-medium hover:underline" onClick={() => showInDex({ section: "abilities", name: link.name })} data-testid="dex-ability-link">
          {ability.data ? english(ability.data.names)?.name ?? title(link.name) : title(link.name)}
        </button>
      </EntryHover>
      {hidden && <span className="ml-1.5 rounded bg-foreground/[0.06] px-1 text-[10px] text-muted-foreground">hidden</span>}
      {ability.error ? <p className="text-destructive">{ability.error.message}</p> : text && <p className="text-muted-foreground">{text}</p>}
    </li>
  );
}

function howItEvolves(d: EvolutionDetail) {
  const parts: string[] = [];
  if (d.min_level !== null) parts.push(`Level ${d.min_level}`);
  if (d.item) parts.push(`Use ${title(d.item.name)}`);
  if (d.held_item) parts.push(`Holding ${title(d.held_item.name)}`);
  if (d.min_happiness !== null) parts.push(`Happiness ${d.min_happiness}`);
  if (d.known_move) parts.push(`Knows ${title(d.known_move.name)}`);
  if (d.time_of_day) parts.push(`During the ${d.time_of_day}`);
  if (d.trigger.name === "trade") parts.push("Trade");
  return parts.join(", ") || title(d.trigger.name);
}

function Evolution({ species: s, onSelect }: { species: Species; onSelect: (id: number) => void }) {
  const chain = useResource("evolution-chain", s.evolution_chain);
  if (!s.evolution_chain) return <Block title="Evolution"><p className="text-xs text-muted-foreground">No evolution chain.</p></Block>;
  return (
    <Block title="Evolution">
      {chain.error && <LoadError error={chain.error} onRetry={() => chain.refetch()} />}
      {chain.data && (
        <div className="overflow-x-auto" data-testid="dex-evolution">
          <ChainNode link={chain.data.chain} current={s.name} onSelect={onSelect} />
        </div>
      )}
    </Block>
  );
}
function ChainNode({ link, current, onSelect }: { link: ChainLink; current: string; onSelect: (id: number) => void }) {
  const species = useSpecies(link.species);
  const mon = useResource("pokemon", defaultVariety(species.data));
  return (
    <div className="flex items-center gap-2">
      <button
        onClick={() => onSelect(idOf(link.species.url))}
        className={cn("flex w-24 shrink-0 flex-col items-center rounded-lg p-1.5 text-xs", link.species.name === current ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]")}
      >
        <Sprite src={mon.data?.sprites.front_default} alt={link.species.name} className="size-16" />
        <span className="truncate font-medium">{species.data ? speciesName(species.data) : title(link.species.name)}</span>
        {(species.error ?? mon.error) && <span className="text-[10px] text-destructive" title={(species.error ?? mon.error)?.message}>broken link</span>}
      </button>
      {link.evolves_to.length > 0 && (
        <div className="flex flex-col gap-2">
          {link.evolves_to.map((next) => (
            <div key={next.species.url} className="flex items-center gap-2">
              <div className="flex w-24 shrink-0 flex-col items-center text-center text-[11px] text-muted-foreground">
                <ChevronRight className="size-4" />
                {next.evolution_details.map(howItEvolves).join(" or ") || "–"}
              </div>
              <ChainNode link={next} current={current} onSelect={onSelect} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** How hard each attacking type hits this creature, from its types' `*_from` lists. */
function Matchups({ mon }: { mon: Pokemon }) {
  const first = useResource("type", mon.types[0]?.type);
  const second = useResource("type", mon.types[1]?.type);
  const types = [first.data, second.data].filter((t) => !!t);
  const error = first.error ?? second.error;
  const multipliers = new Map<string, number>();
  for (const t of types) {
    const r = t.damage_relations;
    const apply = (list: NamedRef[], f: number) => list.forEach((o) => multipliers.set(o.name, (multipliers.get(o.name) ?? 1) * f));
    apply(r.double_damage_from, 2);
    apply(r.half_damage_from, 0.5);
    apply(r.no_damage_from, 0);
  }
  const groups = [4, 2, 0.5, 0.25, 0].map((m) => [m, [...multipliers].filter(([, v]) => v === m).map(([n]) => n)] as const).filter(([, l]) => l.length);
  return (
    <Block title="Damage taken">
      {error && <LoadError error={error} />}
      {!error && !groups.length && <p className="text-xs text-muted-foreground">Every type hits it normally.</p>}
      <div className="space-y-2" data-testid="dex-matchups">
        {groups.map(([m, names]) => (
          <div key={m} className="flex items-center gap-3 text-xs">
            <span className="w-8 shrink-0 font-medium tabular-nums">{m === 0.5 ? "½" : m === 0.25 ? "¼" : m}×</span>
            <span className="flex flex-wrap gap-1">{names.map((n) => <TypeChip key={n} name={n} small />)}</span>
          </div>
        ))}
      </div>
    </Block>
  );
}

/** Moves learned by levelling up, in the newest version group the API lists. */
function Moves({ mon }: { mon: Pokemon }) {
  const groups = [...new Set(mon.moves.flatMap((m) => m.version_group_details.filter((d) => d.move_learn_method.name === "level-up").map((d) => d.version_group.name)))];
  const group = groups.at(-1);
  const rows = mon.moves
    .flatMap((m) => m.version_group_details.filter((d) => d.move_learn_method.name === "level-up" && d.version_group.name === group).map((d) => ({ move: m.move, level: d.level_learned_at })))
    .sort((a, b) => a.level - b.level || a.move.name.localeCompare(b.move.name));
  const other = mon.moves.length - new Set(rows.map((r) => r.move.name)).size;
  return (
    <Block title={`Moves learned by level${group && groups.length > 1 ? ` (${title(group)})` : ""}`}>
      <div className="overflow-x-auto">
        <table className="w-full text-xs" data-testid="dex-moves">
          <thead className="text-left text-muted-foreground">
            <tr>
              {["Lv.", "Move", "Type", "Class", "Power", "Acc.", "PP"].map((h) => (
                <th key={h} className="px-2 py-1 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <MoveRow key={`${r.level} ${r.move.name}`} link={r.move} level={r.level} />
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="text-xs text-muted-foreground">No level-up moves.</p>}
      {other > 0 && <p className="mt-2 text-xs text-muted-foreground">{other} more learned other ways.</p>}
    </Block>
  );
}
function MoveRow({ link, level }: { link: NamedRef; level: number }) {
  const move = useResource("move", link);
  const m = move.data;
  return (
    <tr className="border-t">
      <td className="px-2 py-1 tabular-nums">{level || "–"}</td>
      <td className="px-2 py-1 font-medium">
        <EntryHover section="moves" name={link.name} side="right">
          <button className="hover:underline" onClick={() => showInDex({ section: "moves", name: link.name })} data-testid="dex-move-link">
            {m ? english(m.names)?.name ?? title(link.name) : title(link.name)}
          </button>
        </EntryHover>
        {move.error && <span className="ml-1 text-destructive" title={move.error.message}>(broken)</span>}
      </td>
      <td className="px-2 py-1">{m && <TypeChip name={m.type.name} small />}</td>
      <td className="px-2 py-1">{m && title(m.damage_class.name)}</td>
      <td className="px-2 py-1 tabular-nums">{m?.power ?? "–"}</td>
      <td className="px-2 py-1 tabular-nums">{m?.accuracy ?? "–"}</td>
      <td className="px-2 py-1 tabular-nums">{m?.pp ?? "–"}</td>
    </tr>
  );
}

// ── Data check ──────────────────────────────────────────────────────────────

const useCheck = (() => {
  let state: { running: boolean; progress: [number, number]; result: CheckResult | null } = { running: false, progress: [0, 0], result: null };
  const listeners = new Set<() => void>();
  const set = (s: Partial<typeof state>) => {
    state = { ...state, ...s };
    listeners.forEach((l) => l());
  };
  return () => {
    const [, force] = useState(0);
    useEffect(() => {
      const l = () => force((n) => n + 1);
      listeners.add(l);
      return () => void listeners.delete(l);
    }, []);
    return { ...state, set };
  };
})();

function CheckButton() {
  const dex = useDex();
  const check = useCheck();
  const run = async () => {
    check.set({ running: true, result: null, progress: [0, 0] });
    try {
      const result = await checkDex(dex, { imageExists, onProgress: (d, t) => check.set({ progress: [d, t] }) });
      check.set({ result });
    } finally {
      check.set({ running: false });
    }
  };
  return (
    <Button size="sm" variant="outline" className="h-7" onClick={() => void run()} disabled={check.running} data-testid="dex-check">
      <ShieldCheck className="size-3.5" />
      {check.running ? `Checking ${check.progress[0]}/${check.progress[1]}…` : "Check data"}
    </Button>
  );
}

function CheckResults() {
  const { result, set } = useCheck();
  if (!result) return null;
  const errors = result.problems.filter((p) => p.level === "error");
  const warnings = result.problems.filter((p) => p.level === "warning");
  const counts = Object.entries(result.counts).map(([k, n]) => `${n} ${k}`).join(" · ");
  return (
    <div className={cn("mx-8 mb-3 rounded-lg border p-3 text-xs", errors.length ? "border-destructive/40 bg-destructive/5" : "border-emerald-500/40 bg-emerald-500/5")} data-testid="dex-check-result">
      <div className="flex items-start gap-2">
        <p className="flex-1 font-medium">
          {errors.length ? `${errors.length} problem${errors.length === 1 ? "" : "s"}` : "Everything the game reads is there and in PokeAPI's format."}
          {warnings.length > 0 && ` ${warnings.length} warning${warnings.length === 1 ? "" : "s"}.`}
        </p>
        <button className="text-muted-foreground hover:text-foreground" onClick={() => set({ result: null })} aria-label="Close">
          <X className="size-3.5" />
        </button>
      </div>
      <p className="mt-1 text-muted-foreground">Read: {counts || "nothing"}</p>
      {result.problems.length > 0 && (
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
          {[...errors, ...warnings].slice(0, 300).map((p, i) => (
            <li key={i} className={p.level === "error" ? "text-destructive" : "text-amber-700 dark:text-amber-300"}>
              {p.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
