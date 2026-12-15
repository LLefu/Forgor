import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Tooltip as T } from "radix-ui";
import { LoadError } from "@/components/LoadError";
import { usePortalContainer } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { NamedRef, ResourceOf } from "./dex/format";
import { TypeChip, english, idOf, showInDex, title, useResource } from "./shared";
import { useCreatures, useDex, useDexKey, type DexSection } from "./state";

/**
 * The Dex's other lists: moves, abilities and natures (PokeAPI's `move`,
 * `ability` and `nature`), each with its own page, linked from creatures.
 */

export type EntrySection = Exclude<DexSection, "creatures">;
const KIND = { moves: "move", abilities: "ability", natures: "nature" } as const;
export const SECTION_NOUN: Record<EntrySection, string> = { moves: "move", abilities: "ability", natures: "nature" };
const PAGE = 60;

const STAT_LABEL: Record<string, string> = { hp: "HP", attack: "Attack", defense: "Defense", "special-attack": "Sp. Atk", "special-defense": "Sp. Def", speed: "Speed" };

/** The section's whole list (names only; each row reads its own entry). */
export function useEntryList(section: EntrySection) {
  const dex = useDex();
  const key = useDexKey();
  const loaded = useCreatures((s) => s.loaded);
  return useQuery({
    queryKey: [...key, `${KIND[section]}-list`],
    queryFn: async () => (await dex.all(KIND[section])).map((r) => ({ url: r.url, name: r.name ?? "", id: idOf(r.url) })),
    enabled: loaded,
    staleTime: Infinity,
    retry: false,
  });
}

export function EntryList({ section, search }: { section: EntrySection; search: string }) {
  const list = useEntryList(section);
  const entry = useCreatures((s) => s.entry);
  const [shown, setShown] = useState(PAGE);
  const q = search.trim().toLowerCase().replace(/\s+/g, "-");
  const rows = (list.data ?? []).filter((e) => !q || e.name.includes(q));
  // Opened on an entry further down: show the list down to it.
  const at = rows.findIndex((e) => e.name === entry);
  const count = Math.max(shown, at + 1);
  if (list.isPending) return <p className="px-3 py-2 text-xs text-muted-foreground">Loading the list…</p>;
  if (list.error) return <LoadError error={list.error} onRetry={() => list.refetch()} className="px-3 py-2" />;
  if (!rows.length) return <p className="px-3 py-2 text-xs text-muted-foreground">Nothing matches.</p>;
  return (
    <>
      {rows.slice(0, count).map((e) => (
        <EntryRow key={e.url} section={section} link={e} active={e.name === entry} />
      ))}
      {rows.length > count && (
        <button className="mx-2 mt-1 w-[calc(100%-16px)] rounded-md py-1.5 text-xs text-muted-foreground hover:bg-foreground/[0.04]" onClick={() => setShown(count + PAGE)}>
          Show more ({rows.length - count} left)
        </button>
      )}
    </>
  );
}

function EntryRow({ section, link, active }: { section: EntrySection; link: NamedRef & { id: number }; active: boolean }) {
  const data = useResource(KIND[section], link);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const d = data.data;
  return (
    <button
      ref={ref}
      onClick={() => showInDex({ section, name: link.name })}
      aria-current={active || undefined}
      className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px]", active ? "bg-foreground/[0.07]" : "hover:bg-foreground/[0.04]")}
      data-testid="dex-entry-row"
    >
      <span className="min-w-0 flex-1 truncate font-medium">{d ? (english(d.names)?.name ?? title(link.name)) : title(link.name)}</span>
      {d && "type" in d && <TypeChip name={d.type.name} small />}
      {d && "increased_stat" in d && d.increased_stat && d.decreased_stat && d.increased_stat.name !== d.decreased_stat.name && (
        <span className="text-[11px] text-muted-foreground">
          +{STAT_LABEL[d.increased_stat.name] ?? title(d.increased_stat.name)} −{STAT_LABEL[d.decreased_stat.name] ?? title(d.decreased_stat.name)}
        </span>
      )}
      {data.error && <span className="size-2 shrink-0 rounded-full bg-destructive" title={data.error.message} data-testid="dex-row-error" />}
    </button>
  );
}

// ── Detail ──────────────────────────────────────────────────────────────────

function Block({ title: heading, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border p-4">
      <h3 className="mb-3 text-xs font-medium text-muted-foreground">{heading}</h3>
      {children}
    </section>
  );
}

function Header({ kind, name, children }: { kind: string; name: string; children?: React.ReactNode }) {
  return (
    <header>
      <div className="text-sm text-muted-foreground">{kind}</div>
      <h2 className="text-2xl font-semibold tracking-tight" data-testid="dex-entry-name">
        {name}
      </h2>
      {children}
    </header>
  );
}

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-xs" data-testid="dex-entry-facts">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted-foreground">{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Raw({ address, data }: { address: string; data: unknown }) {
  return (
    <Block title="Raw data">
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">{address} as the API sent it</summary>
        <pre className="mt-2 max-h-96 overflow-auto rounded bg-foreground/[0.03] p-3 text-[11px]">{JSON.stringify(data, null, 2)}</pre>
      </details>
    </Block>
  );
}

function Generation({ link }: { link: NamedRef }) {
  const g = useResource("generation", link);
  return <>{g.data ? (english(g.data.names)?.name ?? title(g.data.name)) : title(link.name)}</>;
}

/** Creatures (PokeAPI `pokemon` links); a click opens the species in the Dex. */
function Creatures({ links, testId }: { links: { pokemon: NamedRef; note?: string }[]; testId: string }) {
  const dex = useDex();
  const [shown, setShown] = useState(PAGE);
  if (!links.length) return <p className="text-xs text-muted-foreground">None.</p>;
  const open = (link: NamedRef) =>
    void dex
      .follow("pokemon", link)
      .then((p) => showInDex({ species: idOf(p.species.url) }))
      .catch(() => undefined);
  return (
    <div className="flex flex-wrap gap-1" data-testid={testId}>
      {links.slice(0, shown).map(({ pokemon, note }) => (
        <button key={pokemon.url} onClick={() => open(pokemon)} className="rounded-md bg-foreground/[0.04] px-2 py-0.5 text-xs hover:bg-foreground/[0.08]">
          {title(pokemon.name)}
          {note && <span className="ml-1 text-[10px] text-muted-foreground">{note}</span>}
        </button>
      ))}
      {links.length > shown && (
        <button className="rounded-md px-2 py-0.5 text-xs text-muted-foreground hover:bg-foreground/[0.04]" onClick={() => setShown((n) => n + PAGE)}>
          {links.length - shown} more…
        </button>
      )}
    </div>
  );
}

export function EntryDetail({ section, name }: { section: EntrySection; name: string }) {
  const list = useEntryList(section);
  const link = list.data?.find((e) => e.name === name);
  const data = useResource(KIND[section], link);
  if (list.data && !link) return <p className="p-6 text-sm text-muted-foreground">The API has no {SECTION_NOUN[section]} named “{name}”.</p>;
  if (list.error) return <LoadError error={list.error} onRetry={() => list.refetch()} className="p-6" />;
  if (data.error) return <LoadError error={data.error} onRetry={() => data.refetch()} className="p-6" />;
  if (!data.data) return <p className="p-6 text-sm text-muted-foreground">Loading…</p>;
  const d = data.data;
  const shown = english(d.names)?.name ?? title(d.name);
  return (
    <div className="space-y-4 p-6" data-testid="dex-entry">
      {"type" in d ? (
        <>
          <Header kind="Move" name={shown}>
            <div className="mt-2 flex gap-1.5">
              <TypeChip name={d.type.name} />
            </div>
            <Effect entries={d.effect_entries} chance={d.effect_chance} />
          </Header>
          <Block title="Facts">
            <Facts
              rows={[
                ["Class", title(d.damage_class.name)],
                ["Power", d.power ?? "–"],
                ["Accuracy", d.accuracy ?? "–"],
                ["PP", d.pp ?? "–"],
                ["Priority", d.priority],
                ["Target", title(d.target.name)],
                ...(d.stat_changes.length
                  ? [["Changes", d.stat_changes.map((c) => `${STAT_LABEL[c.stat.name] ?? title(c.stat.name)} ${c.change > 0 ? "+" : ""}${c.change}`).join(", ")] as [string, React.ReactNode]]
                  : []),
                ["Generation", <Generation key="g" link={d.generation} />],
              ]}
            />
          </Block>
          <Block title={`Learned by (${d.learned_by_pokemon.length})`}>
            <Creatures links={d.learned_by_pokemon.map((pokemon) => ({ pokemon }))} testId="dex-entry-creatures" />
          </Block>
          <Raw address={`move/${d.id}`} data={d} />
        </>
      ) : "pokemon" in d ? (
        <>
          <Header kind="Ability" name={shown}>
            <Effect entries={d.effect_entries} long />
          </Header>
          <Block title="Facts">
            <Facts rows={[["Generation", <Generation key="g" link={d.generation} />]]} />
          </Block>
          <Block title={`Creatures with it (${d.pokemon.length})`}>
            <Creatures links={d.pokemon.map((p) => ({ pokemon: p.pokemon, note: p.is_hidden ? "hidden" : undefined }))} testId="dex-entry-creatures" />
          </Block>
          <Raw address={`ability/${d.id}`} data={d} />
        </>
      ) : (
        <>
          <Header kind="Nature" name={shown}>
            <p className="mt-3 max-w-prose text-sm">
              {d.increased_stat && d.decreased_stat && d.increased_stat.name !== d.decreased_stat.name
                ? `Raises ${STAT_LABEL[d.increased_stat.name] ?? title(d.increased_stat.name)} by 10% and lowers ${STAT_LABEL[d.decreased_stat.name] ?? title(d.decreased_stat.name)} by 10%.`
                : "Changes no stats."}
            </p>
          </Header>
          <Block title="Facts">
            <Facts
              rows={[
                ["Raises", d.increased_stat ? (STAT_LABEL[d.increased_stat.name] ?? title(d.increased_stat.name)) : "–"],
                ["Lowers", d.decreased_stat ? (STAT_LABEL[d.decreased_stat.name] ?? title(d.decreased_stat.name)) : "–"],
                ["Likes", d.likes_flavor ? title(d.likes_flavor.name) : "–"],
                ["Dislikes", d.hates_flavor ? title(d.hates_flavor.name) : "–"],
              ]}
            />
          </Block>
          <Raw address={`nature/${d.id}`} data={d} />
        </>
      )}
    </div>
  );
}

export function Effect({ entries, chance, long }: { entries: { effect: string; short_effect: string; language: NamedRef }[]; chance?: number | null; long?: boolean }) {
  const e = english(entries);
  if (!e) return null;
  const text = (long ? e.effect : e.short_effect).replace(/\$effect_chance/g, String(chance ?? ""));
  return <p className="mt-3 max-w-prose whitespace-pre-line text-sm" data-testid="dex-entry-effect">{text}</p>;
}

// ── Hover card ──────────────────────────────────────────────────────────────

/**
 * A move, ability or nature by name, through its list's link: an API on plain
 * files only has them by number (PokeAPI answers names too).
 */
export function useEntryByName<S extends EntrySection>(section: S, name: string): { data: ResourceOf<(typeof KIND)[S]> | undefined; error: Error | null } {
  const list = useEntryList(section);
  const link = list.data?.find((e) => e.name === name);
  const entry = useResource(KIND[section], link);
  const missing = !!list.data && !link;
  return { data: entry.data as ResourceOf<(typeof KIND)[S]> | undefined, error: list.error ?? entry.error ?? (missing ? new Error(`The API has no ${SECTION_NOUN[section]} named “${name}”.`) : null) };
}

/**
 * Everything about a move, ability or nature in a card shown on hover, so the
 * Dex needn't be opened. Read only once the card shows.
 */
export function EntryHover({ section, name, side = "left", children }: { section: EntrySection; name: string; side?: "left" | "right" | "top" | "bottom"; children: React.ReactNode }) {
  const container = usePortalContainer();
  const [open, setOpen] = useState(false);
  return (
    <T.Root delayDuration={250} open={open} onOpenChange={setOpen}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal container={container}>
        <T.Content side={side} align="start" sideOffset={8} collisionPadding={8} className="popup z-50 w-72 bg-popover p-3 text-xs text-popover-foreground" data-testid="dex-hover">
          <EntryCard section={section} name={name} />
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

function EntryCard({ section, name }: { section: EntrySection; name: string }) {
  const q = useEntryByName(section, name);
  if (q.error) return <p className="text-destructive">{q.error.message}</p>;
  if (!q.data) return <p className="text-muted-foreground">Loading…</p>;
  const d = q.data;
  const shown = english(d.names)?.name ?? title(d.name);
  const stat = (r: NamedRef | null) => (r ? (STAT_LABEL[r.name] ?? title(r.name)) : "–");
  const effect = "effect_entries" in d ? english(d.effect_entries) : undefined;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[13px] font-semibold">{shown}</span>
        {"type" in d && <TypeChip name={d.type.name} small />}
        <span className="text-[11px] text-muted-foreground">{"type" in d ? "Move" : "pokemon" in d ? "Ability" : "Nature"}</span>
      </div>
      {"type" in d && (
        <dl className="grid grid-cols-4 gap-1 text-center">
          {(
            [
              ["Class", title(d.damage_class.name)],
              ["Power", d.power ?? "–"],
              ["Acc.", d.accuracy ?? "–"],
              ["PP", d.pp ?? "–"],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-md bg-foreground/[0.04] py-1">
              <dt className="text-[10px] text-muted-foreground">{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {effect && <p className="leading-relaxed">{effect.short_effect.replace(/\$effect_chance/g, String(("effect_chance" in d && d.effect_chance) || ""))}</p>}
      {"type" in d && (d.priority !== 0 || d.stat_changes.length > 0) && (
        <p className="text-muted-foreground">
          {[
            d.priority !== 0 && `Priority ${d.priority > 0 ? "+" : ""}${d.priority}`,
            ...d.stat_changes.map((c) => `${stat(c.stat)} ${c.change > 0 ? "+" : ""}${c.change}`),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {"type" in d && <p className="text-muted-foreground">Target: {title(d.target.name)}</p>}
      {"increased_stat" in d && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          <dt className="text-muted-foreground">Raises</dt>
          <dd>{d.increased_stat && d.decreased_stat && d.increased_stat.name === d.decreased_stat.name ? "–" : stat(d.increased_stat)}</dd>
          <dt className="text-muted-foreground">Lowers</dt>
          <dd>{d.increased_stat && d.decreased_stat && d.increased_stat.name === d.decreased_stat.name ? "–" : stat(d.decreased_stat)}</dd>
          <dt className="text-muted-foreground">Likes</dt>
          <dd>{d.likes_flavor ? title(d.likes_flavor.name) : "–"}</dd>
          <dt className="text-muted-foreground">Dislikes</dt>
          <dd>{d.hates_flavor ? title(d.hates_flavor.name) : "–"}</dd>
        </dl>
      )}
      <p className="text-[10px] text-muted-foreground">Click for its Dex entry</p>
    </div>
  );
}
