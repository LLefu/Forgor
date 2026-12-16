import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Tooltip as T } from "radix-ui";
import { usePortalContainer } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import type { NamedRef, ResourceOf } from "./dex/format";
import { DEVICE, PIXEL_FONT, PixelTag, typeColor } from "./PixelUi";
import { MoreButton, ScreenNote, scrollIntoScreen } from "./Dex";
import { PanelSection, RawData } from "./DexPanel";
import { STAT_LABEL } from "./dexInfo";
import { useSeenOnly } from "./collection";
import { english, idOf, showInDex, title, useResource } from "./shared";
import { useCreatures, useDex, useDexKey, type DexSection } from "./state";
import { Name } from "./name";

/**
 * The Dex's other lists: moves, abilities and natures (PokeAPI's `move`,
 * `ability` and `nature`), each with its own page, linked from creatures.
 */

export type EntrySection = Exclude<DexSection, "creatures">;
const KIND = { moves: "move", abilities: "ability", natures: "nature" } as const;
export const SECTION_NOUN: Record<EntrySection, string> = { moves: "move", abilities: "ability", natures: "nature" };
const PAGE = 60;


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
  if (list.isPending) return <ScreenNote>Loading the list…</ScreenNote>;
  if (list.error)
    return (
      <ScreenNote>
        {list.error.message}{" "}
        <button className="underline" onClick={() => void list.refetch()}>
          Try again
        </button>
      </ScreenNote>
    );
  if (!rows.length) return <ScreenNote>Nothing matches.</ScreenNote>;
  return (
    <>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2">
        {rows.slice(0, count).map((e) => (
          <EntryRow key={e.url} section={section} link={e} active={e.name === entry} />
        ))}
      </div>
      {rows.length > count && <MoreButton left={rows.length - count} onClick={() => setShown(count + PAGE)} />}
    </>
  );
}

/** A move, ability or nature as a key on the Dex's screen, lit when picked. */
function EntryRow({ section, link, active }: { section: EntrySection; link: NamedRef & { id: number }; active: boolean }) {
  const data = useResource(KIND[section], link);
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) scrollIntoScreen(ref.current);
  }, [active]);
  const d = data.data;
  return (
    <button
      ref={ref}
      onClick={() => showInDex({ section, name: link.name })}
      aria-current={active || undefined}
      className="flex min-w-0 items-center gap-2 border-2 border-[#283040] px-2 py-1.5 text-left text-[14px] text-[#283040] relative after:pointer-events-none after:absolute after:inset-0 after:bg-white/0 hover:after:bg-white/15"
      style={
        active
          ? { background: "var(--dev-key-active)", boxShadow: "inset 0 0 0 3px #f8c030, inset 0 5px 0 rgba(0,0,0,0.18)" }
          : { background: DEVICE.key, boxShadow: "inset 0 3px 0 rgba(255,255,255,0.35), inset 0 -4px 0 rgba(0,0,0,0.2)" }
      }
      data-testid="dex-entry-row"
    >
      <span className="min-w-0 flex-1 truncate font-semibold">{d ? (english(d.names)?.name ?? title(link.name)) : title(link.name)}</span>
      {d && "type" in d && <PixelTag color={typeColor(d.type.name)}>{d.type.name}</PixelTag>}
      {d && "increased_stat" in d && d.increased_stat && d.decreased_stat && d.increased_stat.name !== d.decreased_stat.name && (
        <span className="shrink-0 text-[12px] opacity-75">
          +{STAT_LABEL[d.increased_stat.name] ?? title(d.increased_stat.name)} −{STAT_LABEL[d.decreased_stat.name] ?? title(d.decreased_stat.name)}
        </span>
      )}
      {data.error && <span className="size-2.5 shrink-0 border-2 border-[#283040] bg-[#f05048]" title={data.error.message} data-testid="dex-row-error" />}
    </button>
  );
}

// ── Detail (the side panel) ─────────────────────────────────────────────────

function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]" data-testid="dex-entry-facts">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-(--dev-muted)">{k}</dt>
          <dd className="min-w-0 text-right">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

function Generation({ link }: { link: NamedRef }) {
  const g = useResource("generation", link);
  return <>{g.data ? (english(g.data.names)?.name ?? title(g.data.name)) : title(link.name)}</>;
}

/** Creatures (PokeAPI `pokemon` links); a click shows the species in the Dex. */
function CreatureList({ title: heading, links }: { title: string; links: { pokemon: NamedRef; note?: string }[] }) {
  return (
    <PanelSection title={`${heading} (${links.length})`}>
      <Creatures links={links} testId="dex-entry-creatures" />
    </PanelSection>
  );
}

function Creatures({ links, testId }: { links: { pokemon: NamedRef; note?: string }[]; testId: string }) {
  const dex = useDex();
  const [shown, setShown] = useState(PAGE);
  if (!links.length) return <p className="text-[13px] text-(--dev-muted)">None.</p>;
  const open = (link: NamedRef) =>
    void dex
      .follow("pokemon", link)
      .then((p) => showInDex({ species: idOf(p.species.url) }))
      .catch(() => undefined);
  return (
    <div className="flex flex-wrap gap-1.5" data-testid={testId}>
      {links.slice(0, shown).map(({ pokemon, note }) => (
        <button
          key={pokemon.url}
          onClick={() => open(pokemon)}
          className="border-2 border-[#283040] bg-(--dev-field) px-1.5 text-[13px] leading-[20px] hover:bg-(--dev-field-hover) active:translate-y-px"
          style={{ boxShadow: "2px 2px 0 0 rgba(16,20,32,0.25)" }}
        >
          {title(pokemon.name)}
          {note && <span className="ml-1 text-[11px] text-(--dev-muted)">{note}</span>}
        </button>
      ))}
      {links.length > shown && (
        <button className="px-1.5 text-[13px] text-(--dev-muted) underline" onClick={() => setShown((n) => n + PAGE)}>
          {links.length - shown} more…
        </button>
      )}
    </div>
  );
}

/** A move, ability or nature in the Creatures page's side panel, in the device's look. */
export function EntryPanel({ section, name }: { section: EntrySection; name: string }) {
  const list = useEntryList(section);
  const seenOnly = useSeenOnly();
  const link = list.data?.find((e) => e.name === name);
  const data = useResource(KIND[section], link);
  const error = list.error ?? data.error ?? (list.data && !link ? new Error(`The API has no ${SECTION_NOUN[section]} named “${name}”.`) : null);
  if (error) return <p className="p-4 text-[13px] text-(--dev-muted)">{error.message}</p>;
  if (!data.data) return <p className="p-4 text-[13px] text-(--dev-muted)">Loading…</p>;
  const d = data.data;
  const shown = english(d.names)?.name ?? title(d.name);
  const kind = "type" in d ? "Move" : "pokemon" in d ? "Ability" : "Nature";
  return (
    <div className="space-y-4 p-4 text-(--dev-text)" data-testid="dex-entry">
      <header className="space-y-1.5">
        <div className="text-[13px] text-(--dev-muted)">{kind}</div>
        <h2 className="text-[20px] font-semibold leading-tight" data-testid="dex-entry-name">
          {shown}
        </h2>
        {"type" in d && (
          <div className="flex gap-1">
            <PixelTag color={typeColor(d.type.name)}>{d.type.name}</PixelTag>
          </div>
        )}
      </header>
      {"type" in d ? (
        <>
          <dl className="grid grid-cols-4 gap-1.5 text-center text-[13px]">
            {(
              [
                ["Class", title(d.damage_class.name)],
                ["Power", d.power ?? "–"],
                ["Acc.", d.accuracy ?? "–"],
                ["PP", d.pp ?? "–"],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="border-2 border-[#283040] bg-(--dev-field) py-0.5">
                <dt className="text-[11px] uppercase tracking-wider text-(--dev-muted)">{k}</dt>
                <dd className="font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <Effect entries={d.effect_entries} chance={d.effect_chance} />
          <PanelSection title="Facts">
            <Facts
              rows={[
                ["Priority", d.priority],
                ["Target", title(d.target.name.replace(/pokemon/g, "creature"))],
                ...(d.stat_changes.length
                  ? [["Changes", d.stat_changes.map((c) => `${STAT_LABEL[c.stat.name] ?? title(c.stat.name)} ${c.change > 0 ? "+" : ""}${c.change}`).join(", ")] as [string, React.ReactNode]]
                  : []),
                ["Generation", <Generation key="g" link={d.generation} />],
              ]}
            />
          </PanelSection>
          <CreatureList title="Learned by" links={seenOnly(d.learned_by_pokemon.map((pokemon) => ({ pokemon })))} />
          <RawData address={`move/${d.id}`} data={d} />
        </>
      ) : "pokemon" in d ? (
        <>
          <Effect entries={d.effect_entries} long />
          <PanelSection title="Facts">
            <Facts rows={[["Generation", <Generation key="g" link={d.generation} />]]} />
          </PanelSection>
          <CreatureList title={`${Name} with it`} links={seenOnly(d.pokemon.map((p) => ({ pokemon: p.pokemon, note: p.is_hidden ? "hidden" : undefined })))} />
          <RawData address={`ability/${d.id}`} data={d} />
        </>
      ) : (
        <>
          <p className="text-[13px] leading-snug">
            {d.increased_stat && d.decreased_stat && d.increased_stat.name !== d.decreased_stat.name
              ? `Raises ${STAT_LABEL[d.increased_stat.name] ?? title(d.increased_stat.name)} by 10% and lowers ${STAT_LABEL[d.decreased_stat.name] ?? title(d.decreased_stat.name)} by 10%.`
              : "Changes no stats."}
          </p>
          <PanelSection title="Facts">
            <Facts
              rows={[
                ["Raises", d.increased_stat ? (STAT_LABEL[d.increased_stat.name] ?? title(d.increased_stat.name)) : "–"],
                ["Lowers", d.decreased_stat ? (STAT_LABEL[d.decreased_stat.name] ?? title(d.decreased_stat.name)) : "–"],
                ["Likes", d.likes_flavor ? title(d.likes_flavor.name) : "–"],
                ["Dislikes", d.hates_flavor ? title(d.hates_flavor.name) : "–"],
              ]}
            />
          </PanelSection>
          <RawData address={`nature/${d.id}`} data={d} />
        </>
      )}
    </div>
  );
}

export function Effect({ entries, chance, long }: { entries: { effect: string; short_effect: string; language: NamedRef }[]; chance?: number | null; long?: boolean }) {
  const e = english(entries);
  if (!e) return null;
  const text = (long ? e.effect : e.short_effect).replace(/\$effect_chance/g, String(chance ?? ""));
  return (
    <p className="whitespace-pre-line text-[13px] leading-snug" data-testid="dex-entry-effect">
      {text}
    </p>
  );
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
export function EntryHover({
  section,
  name,
  side = "left",
  pixel,
  brief,
  children,
}: {
  section: EntrySection;
  name: string;
  side?: "left" | "right" | "top" | "bottom";
  /** A move in a battle: bigger text, only what matters for picking it. */
  brief?: boolean;
  /** "device" follows the Creatures page's device (dimmed in dark mode), "battle" the battle screen's fixed colours. */
  pixel: "device" | "battle";
  children: React.ReactNode;
}) {
  const container = usePortalContainer();
  const [open, setOpen] = useState(false);
  return (
    <T.Root delayDuration={250} open={open} onOpenChange={setOpen}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal container={container}>
        <T.Content
          side={side}
          align="start"
          sideOffset={8}
          collisionPadding={8}
          className={cn("z-50 p-3", brief ? "w-80 text-[16px]" : "w-72 text-[13px]", PIXEL_CARD, pixel === "device" && "pixel-device")}
          style={PIXEL_FONT}
          data-testid="dex-hover"
        >
          {brief && section === "moves" ? <BattleMoveCard name={name} /> : <EntryCard section={section} name={name} />}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

/**
 * The hover card in the game's pixel look: the device's paper, with the device's colours where it sits
 * in the device (`.pixel-device` on the card: it's portalled out of the page), else the light ones.
 */
export const PIXEL_CARD =
  "border-[3px] border-[#283040] bg-(--dev-paper,#f8f8f0) text-(--dev-text,#283040) shadow-[inset_0_0_0_3px_var(--dev-paper-line,#c8d0e0),4px_4px_0_0_rgba(16,20,32,0.35)]";

/** A move's hover card in a battle: type, class, power, accuracy and its effect in one line. */
function BattleMoveCard({ name }: { name: string }) {
  const q = useEntryByName("moves", name);
  const muted = "text-(--dev-muted,#606878)";
  if (q.error) return <p className={muted}>{q.error.message}</p>;
  if (!q.data) return <p className={muted}>Loading…</p>;
  const d = q.data;
  const effect = english(d.effect_entries)?.short_effect.replace(/\$effect_chance/g, String(d.effect_chance ?? ""));
  return (
    <div className="space-y-2.5">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[19px] font-semibold">{english(d.names)?.name ?? title(d.name)}</span>
        <PixelTag color={typeColor(d.type.name)}>{d.type.name}</PixelTag>
      </div>
      <dl className="grid grid-cols-3 gap-1.5 text-center">
        {(
          [
            ["Class", title(d.damage_class.name)],
            ["Power", d.power ?? "–"],
            ["Accuracy", d.accuracy == null ? "–" : `${d.accuracy}%`],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="border-2 border-[#283040] bg-(--dev-field,#fff) py-1">
            <dt className={cn("text-[12px]", muted)}>{k}</dt>
            <dd className="font-medium">{v}</dd>
          </div>
        ))}
      </dl>
      {effect && <p className="leading-snug">{effect}</p>}
      {d.priority !== 0 && <p className={muted}>{d.priority > 0 ? "Goes first" : "Goes last"}</p>}
    </div>
  );
}

function EntryCard({ section, name }: { section: EntrySection; name: string }) {
  const q = useEntryByName(section, name);
  const muted = "text-(--dev-muted,#606878)";
  if (q.error) return <p className={muted}>{q.error.message}</p>;
  if (!q.data) return <p className={muted}>Loading…</p>;
  const d = q.data;
  const shown = english(d.names)?.name ?? title(d.name);
  const stat = (r: NamedRef | null) => (r ? (STAT_LABEL[r.name] ?? title(r.name)) : "–");
  const effect = "effect_entries" in d ? english(d.effect_entries) : undefined;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{shown}</span>
        {"type" in d && <PixelTag color={typeColor(d.type.name)}>{d.type.name}</PixelTag>}
        <span className={cn("text-[11px]", muted)}>{"type" in d ? "Move" : "pokemon" in d ? "Ability" : "Nature"}</span>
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
            <div key={k} className="border-2 border-[#283040] bg-(--dev-field,#fff) py-0.5">
              <dt className={cn("text-[10px]", muted)}>{k}</dt>
              <dd className="font-medium">{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {effect && <p className="leading-snug">{effect.short_effect.replace(/\$effect_chance/g, String(("effect_chance" in d && d.effect_chance) || ""))}</p>}
      {"type" in d && (d.priority !== 0 || d.stat_changes.length > 0) && (
        <p className={muted}>
          {[
            d.priority !== 0 && `Priority ${d.priority > 0 ? "+" : ""}${d.priority}`,
            ...d.stat_changes.map((c) => `${stat(c.stat)} ${c.change > 0 ? "+" : ""}${c.change}`),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {"type" in d && <p className={muted}>Target: {title(d.target.name.replace(/pokemon/g, "creature"))}</p>}
      {"increased_stat" in d && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
          <dt className={muted}>Raises</dt>
          <dd>{d.increased_stat && d.decreased_stat && d.increased_stat.name === d.decreased_stat.name ? "–" : stat(d.increased_stat)}</dd>
          <dt className={muted}>Lowers</dt>
          <dd>{d.increased_stat && d.decreased_stat && d.increased_stat.name === d.decreased_stat.name ? "–" : stat(d.decreased_stat)}</dd>
          <dt className={muted}>Likes</dt>
          <dd>{d.likes_flavor ? title(d.likes_flavor.name) : "–"}</dd>
          <dt className={muted}>Dislikes</dt>
          <dd>{d.hates_flavor ? title(d.hates_flavor.name) : "–"}</dd>
        </dl>
      )}
      <p className={cn("text-[10px]", muted)}>Click for its Dex entry</p>
    </div>
  );
}
