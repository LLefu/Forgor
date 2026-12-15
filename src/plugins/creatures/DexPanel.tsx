import { ChevronDown, ChevronRight } from "lucide-react";
import { useFold } from "@/app/folds";
import { cn } from "@/lib/utils";
import type { ChainLink, NamedRef, Pokemon, Species } from "./dex/format";
import { defaultVariety, english, idOf, number, showInDex, speciesName, title, useResource, useSpecies, useSpeciesById } from "./shared";
import { EntryHover } from "./DexEntries";
import { STAT_LABEL, genTitle, howItEvolves, levelMoves, multiplierLabel, useDamageTaken } from "./dexInfo";
import { CommandButton, DEVICE, HEADING, PixelTag, SMALL_COMMAND, typeColor } from "./PixelUi";
import { Sprite } from "./Sprite";
import { UNKNOWN_NAME, useKnown } from "./collection";

/**
 * A species' Dex entry in the Creatures page's side panel (a wild creature's, from an info button):
 * the device's look, narrow, what matters in a battle first (types, damage taken, abilities, stats),
 * the rest folded (moves, details, pictures; folds remembered in `app/folds.ts`). The Dex page keeps
 * its own wide `DexDetail`.
 */
export function DexPanel({ link, onSelect, full = false }: { link: { url?: string; id: number }; onSelect: (id: number) => void; full?: boolean }) {
  // The Dex's pick in collection mode shows only what you know (like the games; an unseen one isn't
  // even fetched). `full`: a creature's info button, which always shows everything (the user's call).
  const known = useKnown(link.id, full);
  // A wild creature's comes with its species link; the Dex's pick is a number.
  const byLink = useSpecies(link.url && known !== "unseen" ? { url: link.url } : null);
  const byId = useSpeciesById(link.url || known === "unseen" ? undefined : link.id);
  const species = link.url ? byLink : byId;
  const mon = useResource("pokemon", defaultVariety(species.data));
  const error = species.error ?? mon.error;
  if (error)
    return (
      <div className="space-y-2 p-4 text-[13px] text-(--dev-text)">
        <p>Couldn't load this entry.</p>
        <p className="text-(--dev-muted)">{error.message}</p>
        <CommandButton label="Try again" color="#5880c8" className={SMALL_COMMAND} onClick={() => void (species.error ? species.refetch() : mon.refetch())} />
      </div>
    );
  if (known === "unseen") return <Unknown id={link.id} />;
  if (!species.data || !mon.data) return <p className="p-4 text-[13px] text-(--dev-muted)">Loading…</p>;
  const s = species.data;
  const p = mon.data;
  const caught = known === "caught";
  return (
    <div className="space-y-4 p-4 text-(--dev-text)" data-testid="dex-detail">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
        <div className="text-[13px] text-(--dev-muted)">
          {number(s.id)}
          {caught && english(s.genera)?.genus && ` · ${english(s.genera)?.genus}`}
        </div>
        <h2 className="text-[20px] font-semibold leading-tight" data-testid="dex-name">
          {speciesName(s)}
        </h2>
        <div className="flex flex-wrap gap-1">
          {p.types.map((t) => (
            <PixelTag key={t.type.name} color={typeColor(t.type.name)} testId="type-chip">
              {t.type.name}
            </PixelTag>
          ))}
          {caught && s.is_legendary && <PixelTag color="#c89020">Legendary</PixelTag>}
          {caught && s.is_mythical && <PixelTag color="#8858c0">Mythical</PixelTag>}
          {caught && s.is_baby && <PixelTag color="#4898c8">Baby</PixelTag>}
        </div>
        </div>
        {/* The artwork in the corner (the user's spot for it); the other pictures are folded below. */}
        <div className="grid shrink-0 place-items-center border-[3px] border-[#283040] p-1" style={{ background: DEVICE.screen, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
          <Sprite src={p.sprites.other?.["official-artwork"]?.front_default ?? p.sprites.front_default} alt={s.name} smooth className="size-[88px]" />
        </div>
      </header>

      {caught ? (
        <>
          <DamageTaken mon={p} />
          <QuickFacts species={s} />
          <Abilities mon={p} />
          <Stats mon={p} />
          <Evolution species={s} onSelect={onSelect} />
          <Moves mon={p} />
          <Details species={s} mon={p} />
          <Pictures species={s} mon={p} />
          <RawData address={`pokemon-species/${s.id} and pokemon/${p.id}`} data={{ species: s, pokemon: p }} />
        </>
      ) : (
        <Note testId="dex-seen-note">Seen, not caught yet. Catch one to fill in the rest of its entry.</Note>
      )}
    </div>
  );
}

/** A species you haven't met: its number and nothing else, like the games. */
function Unknown({ id }: { id: number }) {
  return (
    <div className="space-y-4 p-4 text-(--dev-text)" data-testid="dex-detail">
      <header className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="text-[13px] text-(--dev-muted)">{number(id)}</div>
          <h2 className="text-[20px] font-semibold leading-tight" data-testid="dex-name">
            {UNKNOWN_NAME}
          </h2>
        </div>
        <div className="grid size-[100px] shrink-0 place-items-center border-[3px] border-[#283040] text-[32px] font-semibold text-[#283040]/40" style={{ background: DEVICE.screen, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
          ?
        </div>
      </header>
      <Note testId="dex-unseen-note">Not seen yet.</Note>
    </div>
  );
}

function Note({ children, testId }: { children: React.ReactNode; testId: string }) {
  return (
    <p className="border-2 border-dashed border-(--dev-paper-line) px-2.5 py-2 text-[13px] text-(--dev-muted)" data-testid={testId}>
      {children}
    </p>
  );
}

export function PanelSection({ title: heading, aside, children }: { title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="space-y-1.5">
      <h3 className={cn(HEADING, "flex items-baseline justify-between gap-2")}>
        {heading}
        {aside && <span className="font-normal normal-case tracking-normal">{aside}</span>}
      </h3>
      {children}
    </section>
  );
}

/** A section that folds; folded by default, remembered per section. */
export function Fold({ id, title: heading, aside, children }: { id: string; title: string; aside?: React.ReactNode; children: React.ReactNode }) {
  const [folded, setFolded] = useFold("creatures-dex-panel", id, true);
  return (
    <section className="space-y-1.5 border-t-2 border-dashed border-(--dev-paper-line) pt-3">
      <button className={cn(HEADING, "flex w-full items-center gap-1 text-left hover:text-(--dev-text)")} onClick={() => setFolded()} aria-expanded={!folded} data-testid={`dex-fold-${id}`}>
        {folded ? <ChevronRight className="size-3.5" strokeWidth={3} /> : <ChevronDown className="size-3.5" strokeWidth={3} />}
        <span className="flex-1">{heading}</span>
        {aside && <span className="font-normal normal-case tracking-normal">{aside}</span>}
      </button>
      {!folded && children}
    </section>
  );
}

/** Weaknesses first (what to hit it with), then resistances and immunities. */
function DamageTaken({ mon }: { mon: Pokemon }) {
  const { groups, error, loading } = useDamageTaken(mon);
  return (
    <PanelSection title="Damage taken">
      {error && <p className="text-[13px] text-(--dev-muted)">{error.message}</p>}
      {loading && <p className="text-[13px] text-(--dev-muted)">…</p>}
      {!error && !loading && !groups.length && <p className="text-[13px] text-(--dev-muted)">Every type hits it normally.</p>}
      <div className="space-y-1.5" data-testid="dex-matchups">
        {groups.map(([m, names]) => (
          <div key={m} className="flex items-start gap-2">
            <span
              className="w-11 shrink-0 border-2 border-[#283040] text-center text-[12px] font-semibold leading-[16px] text-white"
              style={{ background: m > 1 ? "#d84838" : m === 0 ? "#606878" : "#48a848" }}
              title={m > 1 ? "Weak to" : m === 0 ? "Immune to" : "Resists"}
            >
              {multiplierLabel(m)}
            </span>
            <span className="flex flex-wrap gap-1">
              {names.map((n) => (
                <PixelTag key={n} color={typeColor(n)}>
                  {n}
                </PixelTag>
              ))}
            </span>
          </div>
        ))}
      </div>
    </PanelSection>
  );
}

/** What matters when you meet it: how easy it is to catch, and who it can be. */
function QuickFacts({ species: s }: { species: Species }) {
  const gender = s.gender_rate < 0 ? "Genderless" : s.gender_rate === 0 ? "Always male" : s.gender_rate === 8 ? "Always female" : `${(s.gender_rate / 8) * 100}% female`;
  return (
    <dl className="grid grid-cols-2 gap-2 text-[13px]">
      <div className="border-2 border-[#283040] bg-(--dev-field) px-2 py-1">
        <dt className="text-[11px] uppercase tracking-wider text-(--dev-muted)">Catch rate</dt>
        <dd className="font-semibold" title={`${s.capture_rate} of 255: higher is easier`}>
          {s.capture_rate} / 255
        </dd>
      </div>
      <div className="border-2 border-[#283040] bg-(--dev-field) px-2 py-1">
        <dt className="text-[11px] uppercase tracking-wider text-(--dev-muted)">Gender</dt>
        <dd className="font-semibold">{gender}</dd>
      </div>
    </dl>
  );
}

function Abilities({ mon }: { mon: Pokemon }) {
  return (
    <PanelSection title="Abilities">
      <ul className="space-y-1.5">{mon.abilities.map((a) => (a.ability ? <AbilityRow key={a.slot} link={a.ability} hidden={a.is_hidden} /> : null))}</ul>
    </PanelSection>
  );
}
function AbilityRow({ link, hidden }: { link: NamedRef; hidden: boolean }) {
  const ability = useResource("ability", link);
  const text = ability.data && english(ability.data.effect_entries)?.short_effect;
  return (
    <li className="text-[13px] leading-snug">
      <EntryHover section="abilities" name={link.name} side="left" pixel="device">
        <button className="font-semibold underline decoration-current/30 underline-offset-2 hover:decoration-current" onClick={() => showInDex({ section: "abilities", name: link.name })} data-testid="dex-ability-link">
          {ability.data ? (english(ability.data.names)?.name ?? title(link.name)) : title(link.name)}
        </button>
      </EntryHover>
      {hidden && <span className="ml-1.5 border border-(--dev-muted) px-1 text-[11px] text-(--dev-muted)">hidden</span>}
      {ability.error ? <p className="text-(--dev-muted)">{ability.error.message}</p> : text && <p className="text-(--dev-muted)">{text}</p>}
    </li>
  );
}

function Stats({ mon }: { mon: Pokemon }) {
  const total = mon.stats.reduce((a, s) => a + s.base_stat, 0);
  return (
    <PanelSection title="Base stats" aside={`Total ${total}`}>
      <div className="space-y-1" data-testid="dex-stats">
        {mon.stats.map((s) => (
          <div key={s.stat.name} className="grid grid-cols-[56px_28px_1fr] items-center gap-2 text-[13px]">
            <span className="text-(--dev-muted)">{STAT_LABEL[s.stat.name] ?? title(s.stat.name)}</span>
            <span className="text-right font-semibold tabular-nums">{s.base_stat}</span>
            <span className="h-[9px] border-2 border-[#283040] bg-[#505868]">
              <span className="block h-full" style={{ width: `${Math.min(100, (s.base_stat / 180) * 100)}%`, background: `hsl(${Math.min(120, s.base_stat)} 60% 50%)` }} />
            </span>
          </div>
        ))}
      </div>
    </PanelSection>
  );
}

/** The chain as a list, one stage per row (the Dex page draws it as a tree, too wide here). */
function Evolution({ species: s, onSelect }: { species: Species; onSelect: (id: number) => void }) {
  const chain = useResource("evolution-chain", s.evolution_chain);
  if (!s.evolution_chain) return null;
  const rows: { link: ChainLink; depth: number }[] = [];
  const walk = (link: ChainLink, depth: number) => {
    rows.push({ link, depth });
    link.evolves_to.forEach((next) => walk(next, depth + 1));
  };
  if (chain.data) walk(chain.data.chain, 0);
  if (chain.data && rows.length < 2) return null;
  return (
    <PanelSection title="Evolution">
      {chain.error && <p className="text-[13px] text-(--dev-muted)">{chain.error.message}</p>}
      <div className="space-y-1" data-testid="dex-evolution">
        {rows.map(({ link, depth }) => (
          <EvolutionRow key={link.species.url} link={link} depth={depth} current={link.species.name === s.name} onSelect={onSelect} />
        ))}
      </div>
    </PanelSection>
  );
}
function EvolutionRow({ link, depth, current, onSelect }: { link: ChainLink; depth: number; current: boolean; onSelect: (id: number) => void }) {
  const id = idOf(link.species.url);
  // Evolutions always show in full, also in collection mode (the user's call): what it becomes and when.
  const known = useKnown(id, true);
  const species = useSpecies(known === "unseen" ? null : link.species);
  const mon = useResource("pokemon", defaultVariety(species.data));
  if (known === "unseen")
    return (
      <div className="flex w-full items-center gap-2 border-2 border-transparent px-1.5 py-0.5 text-[13px] text-(--dev-muted)" style={{ paddingLeft: 6 + depth * 14 }} data-testid="dex-evolution-unknown">
        {depth > 0 && <ChevronRight className="size-3 shrink-0" strokeWidth={3} />}
        <span className="grid size-9 shrink-0 place-items-center font-semibold">?</span>
        <span className="font-semibold">{UNKNOWN_NAME}</span>
      </div>
    );
  return (
    <button
      onClick={() => onSelect(id)}
      className={cn("flex w-full items-center gap-2 border-2 px-1.5 py-0.5 text-left text-[13px]", current ? "border-[#283040] bg-(--dev-paper-active)" : "border-transparent hover:bg-(--dev-field-hover)")}
      style={{ paddingLeft: 6 + depth * 14 }}
    >
      {depth > 0 && <ChevronRight className="size-3 shrink-0 text-(--dev-muted)" strokeWidth={3} />}
      <Sprite src={mon.data?.sprites.front_default} alt={link.species.name} trim className="size-9 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{species.data ? speciesName(species.data) : title(link.species.name)}</span>
        {depth > 0 && <span className="block text-[12px] leading-tight text-(--dev-muted)">{link.evolution_details.map(howItEvolves).join(" or ") || "–"}</span>}
      </span>
    </button>
  );
}

function Moves({ mon }: { mon: Pokemon }) {
  const { rows, other, group } = levelMoves(mon);
  return (
    <Fold id="moves" title="Moves by level" aside={rows.length || undefined}>
      {group && <p className="text-[12px] text-(--dev-muted)">From {title(group)}.</p>}
      <div className="space-y-1" data-testid="dex-moves">
        {rows.map((r) => (
          <MoveRow key={`${r.level} ${r.move.name}`} link={r.move} level={r.level} />
        ))}
      </div>
      {!rows.length && <p className="text-[13px] text-(--dev-muted)">No level-up moves.</p>}
      {other > 0 && <p className="text-[12px] text-(--dev-muted)">{other} more learned other ways.</p>}
    </Fold>
  );
}
const CLASS: Record<string, string> = { physical: "Phys.", special: "Spec.", status: "Status" };

function MoveRow({ link, level }: { link: NamedRef; level: number }) {
  const move = useResource("move", link);
  const m = move.data;
  // Short enough for one line in the panel: "Phys. 40 · 100% · 35 PP" (power, accuracy, PP).
  const facts = m && [`${CLASS[m.damage_class.name] ?? title(m.damage_class.name)}${m.power !== null ? ` ${m.power}` : ""}`, m.accuracy !== null && `${m.accuracy}%`, `${m.pp} PP`].filter(Boolean).join(" · ");
  return (
    <div className="flex items-start gap-2 border-2 border-[#283040] bg-(--dev-field) px-2 py-1 text-[13px]">
      <span className="w-7 shrink-0 tabular-nums text-(--dev-muted)">{level ? `${level}` : "–"}</span>
      <span className="min-w-0 flex-1">
        <EntryHover section="moves" name={link.name} side="left" pixel="device">
          <button className="block max-w-full truncate text-left font-semibold hover:underline" onClick={() => showInDex({ section: "moves", name: link.name })} data-testid="dex-move-link">
            {m ? (english(m.names)?.name ?? title(link.name)) : title(link.name)}
          </button>
        </EntryHover>
        {facts && <span className="block text-[12px] leading-tight text-(--dev-muted)" title={m ? `${title(m.damage_class.name)}${m.power !== null ? `, power ${m.power}` : ""}` : undefined}>{facts}</span>}
        {move.error && <span className="block text-[12px] text-(--dev-muted)">{move.error.message}</span>}
      </span>
      {m && <PixelTag color={typeColor(m.type.name)}>{m.type.name}</PixelTag>}
    </div>
  );
}

function Details({ species: s, mon }: { species: Species; mon: Pokemon }) {
  const growth = useResource("growth-rate", s.growth_rate);
  const gen = useResource("generation", s.generation);
  const flavor = english(s.flavor_text_entries)?.flavor_text.replace(/[\f\n\r]+/g, " ");
  const effort = mon.stats.filter((x) => x.effort > 0).map((x) => `${x.effort} ${STAT_LABEL[x.stat.name] ?? title(x.stat.name)}`);
  const rows: [string, React.ReactNode][] = [
    ["Generation", gen.data ? genTitle(gen.data) : title(s.generation.name)],
    ["Height", `${mon.height / 10} m`],
    ["Weight", `${mon.weight / 10} kg`],
    ["Effort when beaten", effort.join(", ") || "none"],
    ["Base experience", mon.base_experience ?? "–"],
    ["Growth rate", growth.data ? title(growth.data.name) : title(s.growth_rate.name)],
    ["Base happiness", s.base_happiness ?? "–"],
    ["Egg groups", s.egg_groups.map((g) => title(g.name)).join(", ") || "–"],
    ["Hatch counter", s.hatch_counter ?? "–"],
  ];
  return (
    <Fold id="details" title="Details">
      {flavor && <p className="text-[13px] leading-snug">{flavor}</p>}
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[13px]">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-(--dev-muted)">{k}</dt>
            <dd className="min-w-0 text-right">{v}</dd>
          </div>
        ))}
      </dl>
    </Fold>
  );
}

function Pictures({ species: s, mon: p }: { species: Species; mon: Pokemon }) {
  const pictures = (
    [
      ["Front", p.sprites.front_default],
      ["Back", p.sprites.back_default],
      ["Shiny", p.sprites.front_shiny],
      ["Shiny back", p.sprites.back_shiny],
      ["Artwork", p.sprites.other?.["official-artwork"]?.front_default],
    ] as const
  ).filter(([, src]) => !!src);
  if (!pictures.length) return null;
  return (
    <Fold id="pictures" title="Pictures" aside={pictures.length}>
      <div className="grid grid-cols-3 gap-2" data-testid="dex-pictures">
        {pictures.map(([label, src]) => (
          <figure key={label} className="border-2 border-[#283040] bg-(--dev-screen) p-1 text-center">
            <Sprite src={src} alt={`${s.name} ${label}`} smooth={label === "Artwork"} className="mx-auto aspect-square w-full" />
            <figcaption className="text-[11px] text-(--dev-text)">{label}</figcaption>
          </figure>
        ))}
      </div>
    </Fold>
  );
}

/** What the API sent, for whoever builds the API (folded). */
export function RawData({ address, data }: { address: string; data: unknown }) {
  return (
    <Fold id="raw" title="Raw data">
      <p className="text-[12px] text-(--dev-muted)">{address} as the API sent {address.includes(" and ") ? "them" : "it"}</p>
      <pre className="max-h-80 overflow-auto border-2 border-[#283040] bg-(--dev-field) p-2 font-mono text-[11px]">{JSON.stringify(data, null, 2)}</pre>
    </Fold>
  );
}
