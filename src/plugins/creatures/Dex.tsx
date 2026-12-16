import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Eye, Search, X } from "lucide-react";
import { useUI } from "@/app/store";
import { cn } from "@/lib/utils";
import { pluginView } from "../host";
import { genTitle } from "./dexInfo";
import { EntryList } from "./DexEntries";
import { closeDex, defaultVariety, idOf, number, speciesName, title, useResource, useSpecies } from "./shared";
import { NO_LAYER, PLUGIN, useCreatures, useDex, useDexKey, type DexSection } from "./state";
import { DEVICE, DeviceCase, PixelTag, Plate, SquareButton, typeColor } from "./PixelUi";
import { Sprite } from "./Sprite";
import { BallIcon } from "./Ball";
import { UNKNOWN_NAME, loadCollection, setDexMode, useCollection, useKnown } from "./collection";
import { fast } from "./battleState";
import { Name } from "./name";

/**
 * The Dex, slid up over the team and PC (the user's design): the device's look, the lists on a
 * dark screen like the PC's; what's picked shows in the side panel (DexPanel / EntryPanel).
 * Every creature, move, ability and nature the game's API has.
 */

const PAGE = 60;
type Entry = { url: string; name: string; id: number };
interface Group {
  key: string;
  /** Every species of the generation (`entries` may be cut down by the search): the counts. */
  all?: Entry[];
  title: string;
  entries: Entry[];
}

const SECTIONS: { value: DexSection; label: string }[] = [
  { value: "creatures", label: Name },
  { value: "moves", label: "Moves" },
  { value: "abilities", label: "Abilities" },
  { value: "natures", label: "Natures" },
];

const still = () => fast() || matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Keeps the Dex drawn while it slides away: closing flips `dexOpen` at once (the side panel goes
 * back to what it showed at the click), the Dex itself stays until its slide-out is done.
 */
export function useDexLayer() {
  const open = useCreatures((s) => s.dexOpen);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return { open, mounted: mounted || open, gone: () => setMounted(false) };
}

/**
 * In from the bottom edge: the Dex moves inside a box that cuts it off at the area's bottom, so it
 * rises out of it. Only `transform` animates (on the GPU); animating clip-path ran on the main thread
 * and stuttered.
 */
const HIDDEN = { transform: "translateY(100%)" };
const SHOWN = { transform: "translateY(0)" };

/**
 * Scrolls the Dex's screen (only) so `el` shows. `scrollIntoView` also scrolled the page around it,
 * and the moving Dex with it, which made reopening it (with an entry picked) jump about.
 */
export function scrollIntoScreen(el: HTMLElement | null) {
  const screen = el?.closest<HTMLElement>("[data-dex-screen]");
  if (!el || !screen) return;
  const r = el.getBoundingClientRect();
  const box = screen.getBoundingClientRect();
  if (r.top < box.top) screen.scrollTop += r.top - box.top - 8;
  else if (r.bottom > box.bottom) screen.scrollTop += r.bottom - box.bottom + 8;
}

/**
 * `cover`: lying over the team and PC (absolute, their size); else a block of its own (mid-battle,
 * where the team and PC aren't shown).
 */
export function Dex({ cover, leaving = false, onGone }: { cover: boolean; leaving?: boolean; onGone?: () => void }) {
  return (
    <SlideLayer cover={cover} leaving={leaving} onGone={onGone} onEscape={closeDex} testId={leaving ? "dex-leaving" : "dex-page"}>
      <DexBody />
    </SlideLayer>
  );
}

/**
 * A screen that slides up over the team and PC (the Dex, the player list). `cover`: lying over them
 * (absolute, their size); else a block of its own (mid-battle, where they aren't shown). Esc on the
 * Creatures page runs `onEscape`.
 */
export function SlideLayer({
  cover,
  leaving = false,
  onGone,
  onEscape,
  testId,
  children,
}: {
  cover: boolean;
  leaving?: boolean;
  onGone?: () => void;
  onEscape: () => void;
  testId: string;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const gone = useRef(onGone);
  gone.current = onGone;
  const escape = useRef(onEscape);
  escape.current = onEscape;

  // In on mount, out when it closes, back in when it opens again mid-slide (from where it is).
  useLayoutEffect(() => {
    const el = ref.current;
    const wasFirst = first.current;
    first.current = false;
    if (!el || still()) {
      if (leaving) gone.current?.();
      return;
    }
    if (wasFirst && leaving) return gone.current?.();
    const from = wasFirst ? HIDDEN : { transform: getComputedStyle(el).transform };
    for (const a of el.getAnimations()) a.cancel();
    if (!leaving) {
      el.animate([from, SHOWN], { duration: 340, easing: "cubic-bezier(0.2, 0.85, 0.25, 1)" });
      return;
    }
    el.animate([from, HIDDEN], { duration: 240, easing: "cubic-bezier(0.5, 0, 0.75, 0.2)", fill: "forwards" })
      .finished.then(() => gone.current?.(), () => {}); // cancelled = opened again
  }, [leaving]);

  useEffect(() => {
    if (leaving) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc closes it, unless something on top (a dialog, a menu) takes it first.
      if (e.key !== "Escape" || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      const view = useUI.getState().view;
      if (view?.kind !== "plugin" || view.plugin !== PLUGIN || view.page !== "game") return;
      e.preventDefault();
      escape.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [leaving]);

  return (
    // The outer box cuts it off at the bottom while it slides (the device under it has the same drop shadow).
    <div className={cn("overflow-hidden", cover ? "absolute inset-0 z-20" : "relative h-[640px]", leaving && "pointer-events-none")} data-testid={testId} inert={leaving}>
      <div ref={ref} className="h-full will-change-transform">
        <DeviceCase lights className="flex h-full flex-col">
          {children}
        </DeviceCase>
      </div>
    </div>
  );
}

function DexBody() {
  const dex = useDex();
  const key = useDexKey();
  const { loaded, api, selected, generation, section } = useCreatures();
  const col = useCollection();
  useEffect(() => void loadCollection(), []);
  const collection = col.mode === "collection";
  const [search, setSearch] = useState("");
  // Each list starts unfiltered (a link from a creature to its move must find it).
  useEffect(() => setSearch(""), [section]);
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
  // In collection mode a name you haven't seen finds nothing (its number still does).
  const matches = (e: Entry) => !q || ((!collection || col.seen.has(e.id)) && e.name.includes(q)) || String(e.id) === q.replace(/^0+/, "");
  const seenHere = entries.filter((e) => col.seen.has(e.id)).length;
  const caughtHere = entries.filter((e) => col.caught.has(e.id)).length;
  const shownGroups = groups
    .filter((g) => generation === null || g.key === generation || groups.length === 1)
    .map((g) => ({ ...g, all: g.entries, entries: g.entries.filter(matches) }))
    .filter((g) => g.entries.length);
  const total = shownGroups.reduce((n, g) => n + g.entries.length, 0);
  const select = (id: number) => useCreatures.setState({ selected: id, asideOpen: true });

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Plate title={api.base || "Built-in starter set"}>
          {collection && list.data ? (
            <span data-testid="dex-counts">
              Seen {seenHere} · Caught {caughtHere}
            </span>
          ) : (
            <>Dex{list.data ? ` · ${entries.length}` : ""}</>
          )}
        </Plate>
        <SectionTabs />
        <LcdSwitch
          label="Dex mode"
          value={col.mode}
          options={[
            { value: "collection", label: "Collection", hint: "Your collection: only what you've seen and caught, like the games" },
            { value: "all", label: "All", hint: "Everything the game's API has" },
          ]}
          onChange={setDexMode}
          testId="dex-mode"
        />
        <div className="ml-auto flex items-center gap-1.5">
          <SquareButton title="Close the Dex (Esc)" aria-label="Close the Dex" onClick={closeDex} data-testid="dex-close">
            <X className="size-3.5" />
          </SquareButton>
        </div>
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <label className="relative min-w-40 flex-1">
          <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-(--dev-muted)" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={section === "creatures" ? "Name or number" : "Name"}
            className="h-[26px] w-full border-2 border-[#283040] bg-(--dev-field) pl-7 pr-2 text-[14px] text-(--dev-text) outline-none placeholder:text-(--dev-muted) focus:border-[#5880c8]"
            data-testid="dex-search"
          />
        </label>
        {section === "creatures" && groups.length > 1 && (
          <div className="flex flex-wrap gap-1" data-testid="dex-generations">
            {[{ key: null, label: "All", hint: "Every generation" }, ...groups.map((g, i) => ({ key: g.key, label: g.key === "none" ? "–" : String(i + 1), hint: g.title }))].map((c) => (
              <button
                key={c.key ?? "all"}
                title={c.hint}
                onClick={() => useCreatures.setState({ generation: c.key })}
                aria-pressed={generation === c.key}
                className={cn(
                  "h-[24px] min-w-[24px] border-2 border-[#283040] px-1.5 text-[13px] active:translate-y-px",
                  generation === c.key ? "bg-[#f8c030] text-[#283040]" : "bg-(--dev-paper) text-(--dev-text) hover:bg-(--dev-paper-hover)",
                )}
                style={{ boxShadow: "inset 0 -2px 0 rgba(0,0,0,0.15), 2px 2px 0 0 rgba(16,20,32,0.3)" }}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>
      {/* A dark screen like the PC's. */}
      <div
        className="min-h-0 flex-1 overflow-y-auto border-[3px] border-[#283040] p-2 text-[#e6eaf2]"
        style={{ background: DEVICE.screenDark, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}
        data-remember-scroll
        data-dex-screen
      >
        {section !== "creatures" ? (
          <EntryList key={`${key[1]} ${section}`} section={section} search={search} />
        ) : (
          <>
            {list.isPending && loaded && <ScreenNote>Loading the list…</ScreenNote>}
            {list.error && (
              <ScreenNote>
                {list.error.message}{" "}
                <button className="underline" onClick={() => void list.refetch()}>
                  Try again
                </button>
              </ScreenNote>
            )}
            {gens.error && <ScreenNote title={gens.error.message}>No generations in this API: not grouped.</ScreenNote>}
            {list.data && !total && <ScreenNote>Nothing matches.</ScreenNote>}
            {shownGroups.map((g) => (
              <GenerationSection
                key={`${key[1]} ${g.key}`}
                group={g}
                first={g.key === groups[0]?.key}
                grouped={groups.length > 1}
                forceOpen={!!q || generation !== null}
                selected={selected}
                onSelect={select}
              />
            ))}
          </>
        )}
      </div>
    </>
  );
}

export function ScreenNote({ children, title: hint }: { children: React.ReactNode; title?: string }) {
  return (
    <p className="px-1 py-1 text-[13px] text-[#a8b0c4]" title={hint}>
      {children}
    </p>
  );
}

/** Creatures | Moves | Abilities | Natures. */
function SectionTabs() {
  const section = useCreatures((s) => s.section);
  return <LcdSwitch label="Dex list" value={section} options={SECTIONS} onChange={(v) => useCreatures.setState({ section: v })} testId="dex-sections" />;
}

/** An LCD strip with the picked option lit. */
export function LcdSwitch<T extends string>({ label, value, options, onChange, testId }: { label: string; value: T; options: { value: T; label: string; hint?: string }[]; onChange: (v: T) => void; testId: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex border-2 border-[#283040]" style={{ background: DEVICE.screenDark }} data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          title={o.hint}
          onClick={() => onChange(o.value)}
          className={cn("px-2 text-[13px] uppercase leading-[20px] tracking-wide", value === o.value ? "bg-[#f8c030] text-[#283040]" : "text-[#a8f0ff] hover:bg-white/10")}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A generation's tally: caught and seen (collection mode), and how many there are. */
function GroupCounts({ entries }: { entries: Entry[] }) {
  const collection = useCollection((s) => s.mode === "collection");
  const seen = useCollection((s) => s.seen);
  const caught = useCollection((s) => s.caught);
  if (!collection) return <span className="text-[#6c7896]">{entries.length}</span>;
  const nCaught = entries.filter((e) => caught.has(e.id)).length;
  const nSeen = entries.filter((e) => seen.has(e.id)).length;
  return (
    <span className="ml-auto flex shrink-0 items-center gap-2.5 normal-case tracking-normal" data-testid="dex-generation-counts">
      <span className="flex items-center gap-1" title={`Caught ${nCaught} of ${entries.length}`}>
        <BallIcon className="block size-4" />
        <span className={nCaught ? "text-[#e6eaf2]" : "text-[#6c7896]"}>{nCaught}</span>
      </span>
      <span className="flex items-center gap-1" title={`Seen ${nSeen} of ${entries.length}`}>
        <Eye className="size-3.5 text-[#a8b0c4]" strokeWidth={2.5} />
        <span className={nSeen ? "text-[#e6eaf2]" : "text-[#6c7896]"}>{nSeen}</span>
      </span>
      <span className="text-[#6c7896]" title={`${entries.length} in this generation`}>
        / {entries.length}
      </span>
    </span>
  );
}

/** A "Show more" key under a long list. */
export function MoreButton({ left, onClick }: { left: number; onClick: () => void }) {
  return (
    <button className="mt-2 w-full border-2 border-[#34487a] py-1 text-[13px] text-[#a8f0ff] hover:bg-white/5" onClick={onClick}>
      Show more ({left} left)
    </button>
  );
}

/**
 * One generation's creatures, folded away with its heading (not remembered). Only the first starts open:
 * every row loads its creature, so the others load when opened, filtered on or searched.
 */
function GenerationSection({ group, first, grouped, forceOpen, selected, onSelect }: { group: Group; first: boolean; grouped: boolean; forceOpen: boolean; selected: number | null; onSelect: (id: number) => void }) {
  // Not remembered (the user's rule): every time the Dex opens only the first generation is open, plus a picked creature's.
  const [folded, setFolded] = useState(!first);
  const [shown, setShown] = useState(PAGE);
  const open = forceOpen || !grouped || !folded;
  // A creature picked from elsewhere (a link, an evolution) opens its generation and shows its row.
  useEffect(() => {
    const at = selected === null ? -1 : group.entries.findIndex((e) => e.id === selected);
    if (at < 0) return;
    if (folded) setFolded(false);
    if (at >= shown) setShown(Math.ceil((at + 1) / PAGE) * PAGE);
    // Only when the pick changes: folding it again afterwards stays folded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);
  return (
    <section className="mb-2" data-testid="dex-generation">
      {grouped && (
        <button
          className="sticky top-[-8px] z-10 -mx-2 -mt-2 mb-2 flex w-[calc(100%+16px)] items-center gap-1.5 px-3 py-1.5 text-left text-[13px] uppercase tracking-wide text-[#a8f0ff]"
          style={{ background: DEVICE.screenDark }}
          onClick={() => setFolded(!folded)}
          aria-expanded={open}
        >
          {open ? <ChevronDown className="size-3.5" strokeWidth={3} /> : <ChevronRight className="size-3.5" strokeWidth={3} />}
          <span className="truncate">{group.title}</span>
          <GroupCounts entries={group.all ?? group.entries} />
        </button>
      )}
      {open && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-2">
          {group.entries.slice(0, shown).map((e) => (
            <DexRow key={e.url} link={e} active={e.id === selected} onClick={() => onSelect(e.id)} />
          ))}
        </div>
      )}
      {open && group.entries.length > shown && <MoreButton left={group.entries.length - shown} onClick={() => setShown((n) => n + PAGE)} />}
    </section>
  );
}

/** A creature as a key on the screen, like the PC's: lit when picked. */
function DexRow({ link, active, onClick }: { link: Entry; active: boolean; onClick: () => void }) {
  // Collection mode, like the games: unseen = its number only (and not fetched), seen = name and
  // picture, caught = types too and a ball.
  const known = useKnown(link.id);
  const collection = useCollection((s) => s.mode === "collection");
  const unseen = known === "unseen";
  const species = useSpecies(unseen ? null : link);
  const mon = useResource("pokemon", defaultVariety(species.data));
  const error = species.error ?? mon.error;
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) scrollIntoScreen(ref.current);
  }, [active]);
  // Three looks you tell apart at a glance: caught = a lit key with a ball, seen = an unlit grey key
  // (its picture faded), unseen = an empty slot in the screen.
  const look = !collection || known === "caught" ? "caught" : known;
  const keyStyle: React.CSSProperties = active
    ? { background: "var(--dev-key-active)", boxShadow: "inset 0 0 0 3px #f8c030, inset 0 6px 0 rgba(0,0,0,0.18)" }
    : look === "caught"
      ? { background: DEVICE.key, boxShadow: "inset 0 3px 0 rgba(255,255,255,0.35), inset 0 -4px 0 rgba(0,0,0,0.2)" }
      : look === "seen"
        ? { background: "var(--dev-key-seen, #8ea2ae)", boxShadow: "inset 0 3px 0 rgba(255,255,255,0.18), inset 0 -4px 0 rgba(0,0,0,0.2)" }
        : { background: "rgba(255,255,255,0.03)" };
  return (
    <button
      ref={ref}
      onClick={onClick}
      disabled={unseen}
      data-known={known}
      aria-current={active || undefined}
      className={cn(
        "relative flex min-w-0 items-center gap-2 border-2 p-1.5 text-left after:pointer-events-none after:absolute after:inset-0 after:bg-white/0 hover:after:bg-white/15 disabled:cursor-default disabled:hover:after:bg-white/0",
        look === "unseen" ? "border-dashed border-[#34487a] text-[#6c7896]" : "border-[#283040] text-[#283040]",
      )}
      style={keyStyle}
      data-testid="dex-row"
    >
      {unseen ? (
        <span className="grid size-12 shrink-0 place-items-center text-[20px] font-semibold">?</span>
      ) : (
        <Sprite src={mon.data?.sprites.front_default} alt={link.name} trim className={cn("size-12 shrink-0", look === "seen" && !active && "opacity-60")} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] leading-tight opacity-70">{number(link.id)}</span>
        <span className="block truncate text-[14px] font-semibold leading-tight">{unseen ? UNKNOWN_NAME : species.data ? speciesName(species.data) : title(link.name)}</span>
        <span className="mt-1 flex flex-wrap gap-1">
          {known === "caught" && mon.data?.types.map((t) => (
            <PixelTag key={t.type.name} color={typeColor(t.type.name)} testId="type-chip">
              {t.type.name}
            </PixelTag>
          ))}
        </span>
      </span>
      {/* At its own 16 px: smaller, the pixel ball blurred. */}
      {collection && known === "caught" && (
        <span className="absolute right-1 top-1 size-4" title="Caught" data-testid="dex-row-caught">
          <BallIcon className="block size-4" />
        </span>
      )}
      {error && <span className="size-2.5 shrink-0 border-2 border-[#283040] bg-[#f05048]" title={error.message} data-testid="dex-row-error" />}
    </button>
  );
}

/** The Dex was a tab of its own up to Dec 2026: a saved one opens the Creatures page with the Dex up, and closes. */
export function DexMoved() {
  useEffect(() => {
    const ui = useUI.getState();
    const own = ui.tabs.find((t) => t.view.kind === "plugin" && t.view.plugin === PLUGIN && t.view.page === "dex");
    useCreatures.setState({ ...NO_LAYER, dexOpen: true });
    ui.setView(pluginView(PLUGIN, "game"));
    if (own) ui.closeTab(own.id, { force: true });
  }, []);
  return null;
}
