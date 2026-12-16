import { BALL_PIXELS, ballRects } from "./Ball";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import type { BallChoice, BattleState, ItemChoice, MoveChoice, Side } from "./battle/engine";
import type { FoundItem } from "./battleState";
import { act, closeBattle, dropAnimPlayer, setAnimPlayer, skipAhead, throwBallFromBag, useBattle, itemInBattle, type AnimPlayer, type BallShown, type BattleStore } from "./battleState";
import { ItemIcon, useBagItems, useItemById } from "./BagParts";
import { useTimeOfDay } from "./TimeOfDay";
import { ArenaBackdrop, Platform, useGround } from "./BattleArena";
import type { TimeOfDay } from "./game/time";
import type { Ground } from "./RegionScenery";
import { useBag } from "./bag";
import { isBall, itemEffect, itemName, needsMove, usableInBattle, itemUseOf } from "./game/items";
import type { Item } from "./dex/format";
import { EntryHover, useEntryByName } from "./DexEntries";
import { levelProgress } from "./game/rules";
import { LearnMove, TextBox, YesNo } from "./LearnMove";
import { CommandButton, GenderMark, INK, InfoButton, MoreArrow, PIXEL_FONT, PixelBar, PixelStatus, pixelBox, typeColor } from "./PixelUi";
import { idOf, useCreatureSprites, usePokemonById, useResource, useSave, useSpeciesById } from "./shared";
import { showDexEntry, showOwned } from "./state";
import { FALLBACK_SPRITE } from "./dex/sprites";
import { Sprite, useSpriteBounds } from "./Sprite";
import { FieldGround, FieldSky, SideAround, SideGround, substituteSprite } from "./FieldEffects";
import { A_NAME, NAME } from "./name";

/* ---------- Small pieces the rest of the game uses too ---------- */

const STATUS_LABEL: Record<string, string> = { brn: "BRN", par: "PAR", slp: "SLP", frz: "FRZ", psn: "PSN", tox: "PSN" };
const STATUS_STYLE: Record<string, string> = {
  brn: "bg-orange-500/20 text-orange-700 dark:text-orange-300",
  par: "bg-yellow-500/25 text-yellow-700 dark:text-yellow-300",
  slp: "bg-slate-500/20 text-slate-700 dark:text-slate-300",
  frz: "bg-cyan-500/20 text-cyan-700 dark:text-cyan-300",
  psn: "bg-purple-500/20 text-purple-700 dark:text-purple-300",
  tox: "bg-purple-500/20 text-purple-700 dark:text-purple-300",
};

export function StatusChip({ status }: { status: string | null }) {
  if (!status || !STATUS_LABEL[status]) return null;
  return <span className={cn("rounded px-1 text-[10px] font-semibold", STATUS_STYLE[status])}>{STATUS_LABEL[status]}</span>;
}

/* ---------- The battle screen ---------- */

/**
 * What the screen shows and where its buttons go: the wild battle (battleState.ts) by default, or a
 * duel (duelState.ts: `duel` names the other player; no bag, Run is Forfeit, it may wait on them).
 */
export interface BattleDriver {
  store: BattleStore;
  move(slot: number): void;
  switchTo(id: string): void;
  throwBall(ball: BallChoice): void;
  useItem(item: ItemChoice, id: string, move?: number): void;
  run(): void;
  close(): void;
  duel?: { foe: string };
}

const wildDriver: BattleDriver = {
  store: useBattle,
  move: (slot) => void act((b) => b.move(slot)),
  switchTo: (id) => void act((b) => b.switchTo(id)),
  throwBall: (ball) => void throwBallFromBag(ball),
  useItem: (item, id, move) => void itemInBattle(item, id, move),
  run: () => void act((b) => b.run()),
  close: closeBattle,
};

export const BattleDriverContext = createContext<BattleDriver>(wildDriver);
const useDriver = () => useContext(BattleDriverContext);

/**
 * The battle, laid out like the handheld games: the field on top (the wild
 * creature on its patch of grass at the back right, yours from behind at the
 * front left, each with its info box), and below it the text box on the left
 * with the commands on the right: FIGHT, BAG, TEAM, RUN. FIGHT shows the four
 * moves with their PP and type, BAG the balls, TEAM your creatures. While a
 * turn plays the text box takes the whole width (click it to skip ahead).
 */
type Menu = "main" | "fight" | "bag" | "team" | "forfeit";


function InfoBox({ side, testId, mine, exp, onInfo }: { side: Side; testId: string; mine?: boolean; exp?: number; onInfo?: () => void }) {
  return (
    // As wide as the name needs (never cut off), at least the games' box width. Pixels, not %: the wild box's container has no width (the screen is a fixed 768 px).
    <div className={cn(pixelBox, "w-max min-w-[272px] max-w-[440px] px-3 pb-2 pt-1.5")} data-testid={testId}>
      <div className="flex items-center gap-1.5">
        {onInfo && <InfoButton label={mine ? "Show it in the side panel" : "Show its Dex entry"} onClick={onInfo} data-testid={`${testId}-info`} />}
        <span className="min-w-0 flex-1 break-words text-[17px] font-semibold leading-5" data-testid={`${testId}-name`}>
          {side.name}
          <GenderMark gender={side.gender} className="ml-1.5 align-[-1px]" />
        </span>
        <span className="shrink-0 pl-1 text-[15px]">Lv{side.level}</span>
      </div>
      <div className="mt-1 flex items-center gap-1.5">
        <span className="w-9 shrink-0">{side.fainted ? <PixelStatus status="fnt" /> : <PixelStatus status={side.status} />}</span>
        <span className="bg-[#283040] px-1 text-[11px] font-semibold leading-[13px] text-[#f8c030]">HP</span>
        <PixelBar value={side.maxHp ? side.hp / side.maxHp : 0} kind="hp" className="flex-1" />
      </div>
      {mine && (
        <>
          <div className="mt-0.5 text-right text-[15px] tabular-nums" data-testid={`${testId}-hp`}>
            {side.hp} / {side.maxHp}
          </div>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className="text-[11px] font-semibold">EXP</span>
            <PixelBar value={exp ?? 0} kind="exp" className="h-[7px] flex-1" />
          </div>
        </>
      )}
    </div>
  );
}

/** How much of a picture's height is empty below the creature (most sprites have room under their feet). */
const GUESS = 0.1;

export function useFootRoom(src: string | null | undefined) {
  const b = useSpriteBounds(src || FALLBACK_SPRITE);
  // undefined while reading; null = can't be read (no CORS): guess.
  return b ? Math.min(0.5, (b.nh - b.y - b.h) / b.nh) : GUESS;
}

/** A creature standing on its platform: its feet (the picture's lowest drawn row) on the platform's middle. */
function Fighter({
  side,
  mover,
  time,
  ground,
  platform,
  spot,
  src,
  alt,
  size,
  className,
  hidden,
  fainted,
  conditions,
  near,
}: {
  /** This side's screens, hazards, substitute (battle/field.ts). */
  conditions: Record<string, number>;
  /** Your side (seen from behind). */
  near: boolean;
  side: React.RefObject<HTMLDivElement | null>;
  spot: React.RefObject<HTMLDivElement | null>;
  /** What a move's animation moves (Showdown's lunges, shakes, fades): the picture, not its place. */
  mover: React.RefObject<HTMLDivElement | null>;
  src: string | null | undefined;
  alt: string;
  size: string;
  className: string;
  hidden?: boolean;
  fainted: boolean;
  time: TimeOfDay;
  ground: Ground;
  /** The platform's pixel grid (its box's shape, so the pixels stay about square). */
  platform: { w: number; h: number };
}) {
  const room = useFootRoom(src);
  return (
    <div ref={side} className={cn("absolute", className)}>
      <Platform className="inset-0 size-full" time={time} ground={ground} w={platform.w} h={platform.h} />
      <SideGround conditions={conditions} />
      <div ref={spot} className={cn("absolute bottom-1/2 left-1/2", size)} style={{ transform: `translate(-50%, ${room * 100}%)` }}>
        <div ref={mover} className="size-full" data-testid="battle-mover" data-substitute={conditions.substitute ? "" : undefined} data-transformed={conditions.transform ? "" : undefined}>
          <Sprite
            src={conditions.substitute ? substituteSprite(near) : src}
            alt={alt}
            className={cn("size-full origin-bottom transition-[opacity,transform] duration-300 [image-rendering:pixelated]", hidden && "scale-50 opacity-0", fainted && "translate-y-1/4 opacity-0")}
          />
        </div>
        {!fainted && !hidden && <SideAround conditions={conditions} near={near} />}
      </div>
    </div>
  );
}

function MoveButton({ move, disabled, onFocus }: { move: MoveChoice; disabled: boolean; onFocus: () => void }) {
  const driver = useDriver();
  const entry = useEntryByName("moves", move.name);
  const type = entry.data?.type.name;
  const button = (
    <button
      type="button"
      disabled={disabled || move.disabled || move.pp <= 0}
      onMouseEnter={onFocus}
      onFocus={onFocus}
      onClick={() => driver.move(move.slot)}
      className="flex min-w-0 flex-col items-start border-[3px] border-[#283040] px-3 py-1.5 text-left text-white [text-shadow:2px_2px_0_rgba(0,0,0,0.35)] hover:brightness-110 active:translate-y-[2px] disabled:opacity-50"
      style={{
        background: typeColor(type),
        boxShadow: "inset 0 3px 0 rgba(255,255,255,0.3), inset 0 -4px 0 rgba(0,0,0,0.2), 3px 3px 0 0 rgba(16,20,32,0.35)",
      }}
      data-testid="battle-move"
    >
      <span className="w-full truncate text-[18px] font-semibold">{move.label}</span>
      <span className="text-[13px] tabular-nums opacity-90">
        PP {move.pp}/{move.maxPp}
      </span>
    </button>
  );
  if (move.name === "struggle") return button;
  return (
    <EntryHover section="moves" name={move.name} side="top" pixel="device" brief>
      {button}
    </EntryHover>
  );
}

function MoveInfo({ move }: { move: MoveChoice | undefined }) {
  const d = useEntryByName("moves", move?.name ?? "").data;
  return (
    <div className={cn(pixelBox, "flex min-h-0 flex-1 flex-col justify-center gap-1 px-3 py-1 text-[17px]")} data-testid="battle-move-info">
      <div className="flex justify-between">
        <span>PP</span>
        <span className="tabular-nums">{move ? `${move.pp}/${move.maxPp}` : "–"}</span>
      </div>
      <div className="flex justify-between gap-2">
        <span>TYPE</span>
        <span className="truncate uppercase">{d ? d.type.name : "–"}</span>
      </div>
    </div>
  );
}

function BackButton({ onClick }: { onClick: () => void }) {
  return <CommandButton label="Back" color="#788090" onClick={onClick} className="py-1.5 text-[17px]" data-testid="battle-back" />;
}

function TeamMember({ member, disabled, onPick }: { member: BattleState["team"][number]; disabled: boolean; onPick: () => void }) {
  const save = useSave();
  const c = save.data?.find((x) => x.id === member.id);
  const pics = useCreatureSprites(c);
  const sprite = pics && ((c?.shiny && pics.front_shiny) || pics.front_default);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onPick}
      title={`${member.name} · Lv${member.level} · ${member.hp}/${member.maxHp} HP`}
      className={cn(pixelBox, "flex min-h-0 min-w-0 items-center gap-1.5 px-1.5 py-1 text-left hover:bg-white disabled:opacity-60", member.active && "bg-[#e8f0d8] disabled:opacity-100")}
      data-testid="battle-switch-to"
      data-active={member.active || undefined}
    >
      {/* Trimmed to its drawn part (smooth when shrunk; pixelated at this size dropped every other pixel). */}
      <Sprite src={sprite} alt={member.name} trim className="size-10 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-1">
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold leading-tight">{member.name}</span>
          <span className="shrink-0 text-[11px]">Lv{member.level}</span>
        </div>
        <PixelBar value={member.maxHp ? member.hp / member.maxHp : 0} kind="hp" className="mt-1 h-[7px]" />
        <div className="mt-0.5 flex items-center justify-between gap-1 text-[11px] tabular-nums leading-none">
          <span>{member.fainted ? <PixelStatus status="fnt" /> : <PixelStatus status={member.status} />}</span>
          <span>
            {member.hp}/{member.maxHp}
          </span>
        </div>
      </div>
    </button>
  );
}

/**
 * The battle's BAG: the balls and the medicine in your bag (with how many are left). A ball is thrown at
 * once; medicine asks which creature (and, for one-move PP items, which move), like the games.
 */
function BattleBag({ team, busy, onBack }: { team: BattleState["team"]; busy: boolean; onBack: () => void }) {
  const driver = useDriver();
  const bag = useBag();
  const save = useSave();
  const items = useBagItems(Object.values(bag.items).map((e) => e.id).sort((a, b) => a - b));
  const [focus, setFocus] = useState<Item | null>(null);
  const [using, setUsing] = useState<{ item: Item; creature?: string } | null>(null);
  const balls = items.list.filter((i) => i.pocket === "balls" || isBall(i.item));
  const medicine = items.list.filter((i) => !balls.includes(i) && usableInBattle(itemUseOf(i.item)));
  const shown = [...balls, ...medicine].filter((i) => (bag.items[i.item.name]?.count ?? 0) > 0);
  const choice = (item: Item): ItemChoice => ({ name: item.name, label: itemName(item), use: itemUseOf(item)! });

  if (using) {
    const use = itemUseOf(using.item);
    const picked = using.creature ? save.data?.find((c) => c.id === using.creature) : undefined;
    if (picked && needsMove(use)) {
      return (
        <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_minmax(8rem,11rem)] gap-2.5" data-testid="battle-item-move">
          <div className="grid grid-cols-2 grid-rows-2 gap-2">
            {picked.moves.map((m, i) => (
              <button
                key={m.name}
                type="button"
                disabled={busy}
                onClick={() => driver.useItem(choice(using.item), picked.id, i)}
                className={cn(pixelBox, "flex items-center justify-between px-3 text-left text-[17px] hover:bg-white disabled:opacity-60")}
                data-testid="battle-item-move-pick"
              >
                <span className="truncate">{m.name.replace(/-/g, " ").replace(/\b\w/g, (x) => x.toUpperCase())}</span>
                <span className="tabular-nums text-[14px]">
                  {m.pp}/{m.maxPp}
                </span>
              </button>
            ))}
          </div>
          <div className="flex flex-col gap-2">
            <div className={cn(pixelBox, "flex-1 px-3 py-1.5 text-[15px] leading-snug")}>Restore which move?</div>
            <BackButton onClick={() => setUsing({ item: using.item })} />
          </div>
        </div>
      );
    }
    const revive = use?.kind === "revive";
    return (
      <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_minmax(8rem,11rem)] gap-2.5" data-testid="battle-item-target">
        <div className="grid grid-cols-3 grid-rows-2 gap-2">
          {team.map((t) => (
            <TeamMember
              key={t.id}
              member={t}
              disabled={busy || (revive ? !t.fainted : t.fainted)}
              onPick={() => (needsMove(use) ? setUsing({ item: using.item, creature: t.id }) : driver.useItem(choice(using.item), t.id))}
            />
          ))}
        </div>
        <div className="flex flex-col gap-2">
          <div className={cn(pixelBox, "flex-1 px-3 py-1.5 text-[15px] leading-snug")}>Use the {itemName(using.item)} on which {NAME}?</div>
          <BackButton onClick={() => setUsing(null)} />
        </div>
      </div>
    );
  }

  const shownFocus = focus && shown.some((i) => i.item.name === focus.name) ? focus : (shown[0]?.item ?? null);
  return (
    <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_minmax(13rem,17rem)] gap-2.5">
      <div className={cn(pixelBox, "space-y-0.5 overflow-y-auto px-3 py-2")} data-testid="battle-bag-items">
        {shown.map(({ item }) => {
          const ball = balls.some((b) => b.item === item);
          return (
            <button
              key={item.name}
              type="button"
              disabled={busy}
              onMouseEnter={() => setFocus(item)}
              onFocus={() => setFocus(item)}
              onClick={() => (ball ? driver.throwBall({ name: item.name, label: itemName(item), game: item.game }) : setUsing({ item }))}
              className="group flex w-full items-center gap-2 px-1 py-0.5 text-left text-[18px] hover:bg-[#e8f0f8] disabled:opacity-60"
              data-testid={ball ? "battle-catch" : "battle-item"}
              data-item={item.name}
            >
              <ItemIcon item={item} className="size-6" />
              <span className="min-w-0 flex-1 truncate">{itemName(item)}</span>
              <span className="tabular-nums">×{bag.items[item.name]?.count ?? 0}</span>
            </button>
          );
        })}
        {!items.loading && shown.length === 0 && <p className="px-1 py-2 text-[15px] opacity-70" data-testid="battle-bag-empty">Nothing to use. Buy balls and medicine in the shop.</p>}
      </div>
      <div className="flex flex-col gap-2">
        <div className={cn(pixelBox, "min-h-0 flex-1 overflow-hidden px-3 py-1.5 text-[14px] leading-snug")}>{shownFocus ? itemEffect(shownFocus) || itemName(shownFocus) : ""}</div>
        <BackButton onClick={onBack} />
      </div>
    </div>
  );
}

function useExp(id: string | undefined) {
  const save = useSave();
  const c = save.data?.find((x) => x.id === id);
  const species = useSpeciesById(c?.speciesId);
  const growth = useResource("growth-rate", species.data?.growth_rate);
  return c && growth.data ? levelProgress(growth.data, c.xp) : 0;
}

export function BattleView() {
  const driver = useDriver();
  const useStore = driver.store;
  const { state, busy, after, finished } = useStore();
  const shown = useStore((s) => s.shown);
  const learning = useStore((s) => s.learning);
  const wildPic = useStore((s) => s.wild);
  const found = useStore((s) => s.found);
  const time = useTimeOfDay();
  const ground = useGround();
  const duel = driver.duel;
  const save = useSave();
  const [menu, setMenu] = useState<Menu>("main");
  const [focus, setFocus] = useState(0);
  const log = useRef<HTMLDivElement>(null);
  const arena = useRef<HTMLDivElement>(null);
  const wildSpot = useRef<HTMLDivElement>(null);
  const meSpot = useRef<HTMLDivElement>(null);
  const wildSide = useRef<HTMLDivElement>(null);
  const meSide = useRef<HTMLDivElement>(null);
  const wildMover = useRef<HTMLDivElement>(null);
  const meMover = useRef<HTMLDivElement>(null);
  const fxFront = useRef<HTMLDivElement>(null);
  const fxBack = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  // Showdown's move animations (battle/anims, loaded with the battle): this screen plays them.
  useEffect(() => {
    let gone = false;
    let mine: AnimPlayer | null = null;
    void import("./battle/anims/play")
      .then(({ playStep, preloadFx }) => {
        if (gone) return;
        preloadFx();
        mine = (step) => {
          const [a, front, back] = [arena.current, fxFront.current, fxBack.current];
          if (!a || !front || !back) return { done: Promise.resolve(), stop: () => {} };
          const part = (box: HTMLDivElement | null, mover: HTMLDivElement | null) => (box && mover ? { box, mover } : null);
          return playStep(step, { arena: a, front, back, backdrop: backdrop.current, near: part(meSpot.current, meMover.current), far: part(wildSpot.current, wildMover.current) });
        };
        setAnimPlayer(mine);
      })
      .catch(() => {});
    return () => {
      gone = true;
      if (mine) dropAnimPlayer(mine);
    };
  }, []);
  const shownLog = shown?.log ?? state?.log ?? [];
  const lines = [...shownLog, ...after];
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  });
  const meId = (shown?.me ?? state?.me)?.id;
  const mine = save.data?.find((c) => c.id === meId);
  const wildMon = usePokemonById(wildPic?.pokemonId);
  const mePics = useCreatureSprites(mine);
  const wildPics = useCreatureSprites(wildPic);
  const exp = useExp(meId);

  // Both sides slide in when the battle starts.
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    wildSide.current?.animate([{ transform: "translateX(70%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 600, easing: "steps(8, end)" });
    meSide.current?.animate([{ transform: "translateX(-70%)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 600, easing: "steps(8, end)" });
  }, []);
  // A finished turn goes back to the main commands.
  useEffect(() => {
    if (busy) setMenu("main");
  }, [busy]);

  if (!state) return null;
  const me = shown?.me ?? state.me;
  const wild = shown?.wild ?? state.wild;
  const ball = shown?.ball ?? null;
  const phase = busy && state.phase === "switch" ? "choose" : state.phase;
  const ended = phase === "won" || phase === "lost" || phase === "ran" || phase === "caught" || phase === "over";
  const field = shown?.field ?? state.field;
  const sides = field?.sides ?? { p1: {}, p2: {} };
  // Transformed: it looks like the creature it copied (the one it faces), shiny or not.
  const back = sides.p1.transform
    ? wildPics && ((wildPic?.shiny && wildPics.back_shiny) || wildPics.back_default)
    : mePics && ((mine?.shiny && mePics.back_shiny) || mePics.back_default);
  const front = sides.p2.transform
    ? mePics && ((mine?.shiny && mePics.front_shiny) || mePics.front_default)
    : wildPics && ((wildPic?.shiny && wildPics.front_shiny) || wildPics.front_default);
  const canSwitch = state.team.some((t) => !t.active && !t.fainted);
  const choosing = !busy && !ended && !learning && phase !== "wait";
  const shownMenu: Menu = phase === "switch" ? "team" : menu;
  const prompt = choosing
    ? phase === "switch"
      ? `Choose ${A_NAME} to send out.`
      : shownMenu === "main"
        ? `What will ${me.name} do?`
        : null
    : phase === "wait" && !busy && duel
      ? `Waiting for ${duel.foe}…`
      : null;

  const textBox = (
    <div
      ref={log}
      onClick={() => skipAhead(useStore)}
      className={cn(pixelBox, "relative h-full overflow-y-auto px-4 py-2 text-[18px] leading-[1.45] [scrollbar-width:none]", busy && "cursor-pointer")}
      data-testid="battle-log"
      aria-live="polite"
    >
      {lines.map((line, i) => (
        <div key={i}>{line}</div>
      ))}
      {prompt && <div className="font-semibold">{prompt}</div>}
      {(busy || (ended && finished)) && (
        <span className="sticky bottom-0 float-right">
          <MoreArrow />
        </span>
      )}
    </div>
  );

  return (
    // In the encounter's casing (EncounterCard), which it grows out of.
    <FitScreen>
    <section
      className="relative w-full overflow-hidden border-[3px] border-[#283040] bg-[#283040] shadow-[4px_4px_0_0_rgba(16,20,32,0.25)] [&_button]:cursor-pointer"
      style={{ ...PIXEL_FONT, color: INK }}
      data-testid="battle"
      data-phase={state.phase}
      data-busy={busy || undefined}
    >
      {/* Sizes from the field's height (--field-h, set by FitScreen), not container units: WebKit applies FitScreen's zoom to cqh a second time (huge sprites). */}
      <div ref={arena} className="relative h-(--field-h,432px) overflow-hidden">
        <div ref={backdrop} className="absolute inset-0">
          <ArenaBackdrop time={time} />
        </div>
        <FieldGround field={field} />
        {/* Move animations: flashes and weather pictures under the creatures, effects over them. */}
        <div ref={fxBack} className="pointer-events-none absolute inset-0" data-testid="battle-fx-back" />
        <Fighter
          time={time}
          ground={ground}
          platform={{ w: 64, h: 14 }}
          side={wildSide}
          spot={wildSpot}
          mover={wildMover}
          src={front}
          alt={wild.name}
          className="right-[6%] top-[50%] h-[15%] w-[min(38%,calc(var(--field-h,432px)*0.92))]"
          size="size-[calc(var(--field-h,432px)*0.5)]"
          hidden={ball?.phase === "shake" || ball?.phase === "caught"}
          fainted={wild.fainted}
          conditions={sides.p2}
          near={false}
        />
        <Fighter
          time={time}
          ground={ground}
          platform={{ w: 64, h: 17 }}
          side={meSide}
          spot={meSpot}
          mover={meMover}
          src={back}
          alt={me.name}
          className="bottom-[-8%] left-[2%] h-[22%] w-[min(46%,calc(var(--field-h,432px)*1.2))]"
          size="size-[calc(var(--field-h,432px)*0.68)]"
          fainted={me.fainted}
          conditions={sides.p1}
          near
        />
        <FieldSky field={field} />
        <div ref={fxFront} className="pointer-events-none absolute inset-0 overflow-hidden" data-testid="battle-fx" />
        <div className="absolute left-[4%] top-[7%]">
          <InfoBox
            side={wild}
            testId="battle-wild"
            onInfo={wildMon.data ? () => wildMon.data && showDexEntry({ url: wildMon.data.species.url, id: idOf(wildMon.data.species.url) }) : undefined}
          />
        </div>
        <div className="absolute bottom-[9%] right-[4%] flex w-full justify-end">
          <InfoBox side={me} testId="battle-me" mine exp={exp} onInfo={mine ? () => showOwned(mine.id) : undefined} />
        </div>
        {ball && <CaptureBall ball={ball} arena={arena} from={meSpot} to={wildSpot} ground={wildSide} />}
        {/* The wild creature's held item, found: a little fanfare as the end says so. */}
        {found && !learning && <FoundTada key={`${found.id}:${found.label}`} found={found} />}
      </div>

      {/* One height for every menu, so the screen never jumps. */}
      <div className="h-[148px] border-t-[3px] border-[#283040] bg-[#3c4860] p-2.5 [&>*]:h-full">
        {learning ? (
          <LearnMove key={`${learning.name}:${learning.move.name}`} prompt={learning} />
        ) : !choosing ? (
          <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_auto] gap-2.5">
            {textBox}
            {ended && (
              <CommandButton label="Continue" color="#3878e0" disabled={!finished} onClick={driver.close} className="w-40" data-testid="battle-done" />
            )}
          </div>
        ) : shownMenu === "fight" ? (
          <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_minmax(13rem,17rem)] gap-2.5">
            <div className="grid grid-cols-2 grid-rows-2 gap-2">
              {state.moves.map((m, i) => (
                <MoveButton key={m.slot} move={m} disabled={busy} onFocus={() => setFocus(i)} />
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <MoveInfo move={state.moves[focus] ?? state.moves[0]} />
              <BackButton onClick={() => setMenu("main")} />
            </div>
          </div>
        ) : shownMenu === "bag" ? (
          <BattleBag team={state.team} busy={busy} onBack={() => setMenu("main")} />
        ) : shownMenu === "forfeit" && duel ? (
          // Asked in the text box, like the games ask anything: Yes forfeits, No (or Esc) goes back.
          <TextBox menu={<YesNo testId="forfeit" onAnswer={(yes) => (yes ? driver.run() : setMenu("main"))} />}>
            Forfeit the duel? {duel.foe} wins.
          </TextBox>
        ) : shownMenu === "team" ? (
          // All six in the menu panel at once: three across, two down (a two-column list had to scroll).
          <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_minmax(8rem,11rem)] gap-2.5" data-testid="battle-team">
            <div className="grid grid-cols-3 grid-rows-2 gap-2">
              {state.team.map((t) => (
                <TeamMember key={t.id} member={t} disabled={busy || t.fainted || t.active} onPick={() => driver.switchTo(t.id)} />
              ))}
            </div>
            <div className="flex flex-col gap-2">
              <div className={cn(pixelBox, "flex-1 px-3 py-1.5 text-[15px] leading-snug")}>{phase === "switch" ? `Choose ${A_NAME} to send out.` : `Switch to which ${NAME}?`}</div>
              {phase !== "switch" && <BackButton onClick={() => setMenu("main")} />}
            </div>
          </div>
        ) : (
          <div className="grid grid-rows-1 grid-cols-[minmax(0,1fr)_minmax(13rem,20rem)] gap-2.5">
            {textBox}
            <div className="grid grid-cols-2 gap-2">
              <CommandButton label="Fight" color="#e04838" onClick={() => setMenu("fight")} data-testid="battle-fight" />
              <CommandButton label="Bag" color="#e8a020" disabled={!!duel} title={duel ? "No items in duels" : undefined} onClick={() => setMenu("bag")} data-testid="battle-bag" />
              <CommandButton label="Team" color="#38a848" disabled={!canSwitch} onClick={() => setMenu("team")} data-testid="battle-switch" />
              <CommandButton label={duel ? "Forfeit" : "Run"} color="#3878e0" onClick={duel ? () => setMenu("forfeit") : driver.run} data-testid="battle-run" />
            </div>
          </div>
        )}
      </div>
    </section>
    </FitScreen>
  );
}

/**
 * Found an item: its picture pops up in the middle of the field with pixel rays spinning behind it and
 * a label under it, then it all fades (a click hides it at once). Without motion (reduced motion, e2e's
 * fast mode) it just shows, and stays until clicked or the battle closes.
 */
const RAYS = 12;
function FoundTada({ found }: { found: FoundItem }) {
  const item = useItemById(found.id);
  const box = useRef<HTMLDivElement>(null);
  const pic = useRef<HTMLDivElement>(null);
  const rays = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches || localStorage.getItem("forgor.creatures.fast") === "1";
    if (quiet) return;
    pic.current?.animate(
      [
        { transform: "translateY(30%) scale(0)", offset: 0 },
        { transform: "translateY(-12%) scale(1.35)", offset: 0.35 },
        { transform: "translateY(0) scale(0.92)", offset: 0.55 },
        { transform: "translateY(0) scale(1)", offset: 0.7 },
        { transform: "translateY(0) scale(1)", offset: 1 },
      ],
      { duration: 700, easing: "steps(10, end)" },
    );
    rays.current?.animate([{ transform: "rotate(0deg)" }, { transform: "rotate(90deg)" }], { duration: 2400, easing: "steps(12, end)", iterations: Infinity });
    rays.current?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 1 }], { duration: 700, fill: "both" });
    const out = box.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, delay: 2600, easing: "steps(4, end)", fill: "forwards" });
    if (out) out.onfinish = () => setGone(true);
    return () => out?.cancel();
  }, []);
  if (gone) return null;
  return (
    <div
      ref={box}
      onClick={() => setGone(true)}
      className="absolute inset-0 z-20 flex cursor-pointer flex-col items-center justify-center gap-3 bg-[#283040]/25"
      data-testid="battle-found"
      data-item={item.data?.name}
    >
      <div className="relative grid size-[calc(var(--field-h,432px)*0.34)] place-items-center">
        <div ref={rays} className="absolute inset-[-40%]" aria-hidden>
          {Array.from({ length: RAYS }, (_, i) => (
            <span
              key={i}
              className="absolute left-1/2 top-1/2 h-[46%] w-[6%] origin-top -translate-x-1/2"
              style={{ transform: `rotate(${(360 / RAYS) * i}deg)`, background: i % 2 ? "#f8f8f0" : "#f8c030", clipPath: "polygon(30% 0, 70% 0, 100% 100%, 0 100%)", opacity: 0.85 }}
            />
          ))}
        </div>
        <div ref={pic} className={cn(pixelBox, "relative grid size-[70%] place-items-center")}>
          <ItemIcon item={item.data} className="size-[80%]" />
        </div>
      </div>
      <div className={cn(pixelBox, "px-4 py-1.5 text-[20px] font-semibold")}>Found {/^[aeiou]/i.test(found.label) ? "an" : "a"} {found.label}!</div>
    </div>
  );
}

/** The battle screen's own size (16:9 field + the menu panel), zoomed as one picture to fit the page. */
const SCREEN_W = 768;
/** The field's height at the screen's own size; it grows (to MAX_FIELD) when the window has height to spare. */
const FIELD_H = 432;
const MAX_FIELD = 640;
const SCREEN_H = 3 + FIELD_H + 148 + 3;
/** Below the screen: the casing's padding and border, and the page's own padding. */
const FIT_BOTTOM = 3 + 12 + 16 + 8;
/** Below this zoom (text too small) a narrow column gets a narrower screen instead, down to MIN_W. */
const MIN_ZOOM = 0.85;
const MIN_W = 560;

function FitScreen({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ zoom: 1, width: SCREEN_W, field: FIELD_H });
  useLayoutEffect(() => {
    const el = outer.current;
    if (!el) return;
    const measure = () => {
      // The whole screen (and the casing's bottom under it) stays in the window.
      const room = Math.max(260, (el.ownerDocument.defaultView ?? window).innerHeight - el.getBoundingClientRect().top - FIT_BOTTOM);
      const byHeight = room / SCREEN_H;
      const byWidth = el.clientWidth / SCREEN_W;
      let zoom: number;
      let width = SCREEN_W;
      if (byWidth >= MIN_ZOOM || byHeight <= byWidth) zoom = Math.max(0.4, Math.min(3, byWidth, byHeight));
      else {
        // A narrow column: lay the screen out narrower (down to MIN_W) rather than shrink its text below MIN_ZOOM.
        zoom = Math.min(byHeight, MIN_ZOOM);
        width = Math.max(MIN_W, Math.min(SCREEN_W, el.clientWidth / zoom));
        zoom = el.clientWidth / width;
      }
      // Height left over (the width set the zoom): the field grows taller to use it, up to MAX_FIELD.
      const field = Math.round(Math.min(MAX_FIELD, Math.max(FIELD_H, room / zoom - (SCREEN_H - FIELD_H))));
      setFit({ zoom, width, field });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const win = el.ownerDocument.defaultView ?? window;
    win.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      win.removeEventListener("resize", measure);
    };
  }, []);
  // CSS zoom, not a transform: the screen is laid out again at its size, so text and pictures stay
  // sharp (a scaled layer went blurry in WebKit until something in it changed).
  return (
    <div ref={outer} className="w-full">
      <div className="mx-auto" style={{ width: fit.width, zoom: fit.zoom, ["--field-h" as string]: `${fit.field}px` }}>
        {children}
      </div>
    </div>
  );
}


type Spot = React.RefObject<HTMLDivElement | null>;

// The thrown ball: the 16×16 sprite at 1.5× (24 px; 48 was too big next to the creatures).
const PX = 1.5;
const BALL = BALL_PIXELS.length * PX;

function BallSprite({ shut, svgRef }: { shut: boolean; svgRef: React.RefObject<SVGSVGElement | null> }) {
  return (
    <svg ref={svgRef} viewBox={`0 0 ${BALL_PIXELS.length} ${BALL_PIXELS.length}`} width={BALL} height={BALL} shapeRendering="crispEdges" className="relative block origin-[50%_85%]" aria-label="Ball">
      {ballRects({ shut })}
    </svg>
  );
}

/** Points along a throw: one smooth parabola from (dx, dy) to (0, 0), then two small bounces. */
function throwFrames(dx: number, dy: number): Keyframe[] {
  const frames: Keyframe[] = [];
  const height = 90 + Math.abs(dy) * 0.5;
  const ARC = 0.72; // share of the time in the air
  const N = 36;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const x = dx * (1 - t);
    const y = dy * (1 - t) - 4 * height * t * (1 - t);
    // Flying away from you: it shrinks a little towards the far side.
    const scale = 1.25 - 0.25 * t;
    frames.push({ transform: `translate(${x}px, ${y}px) scale(${scale})`, offset: t * ARC });
  }
  const bounces: [number, number, number][] = [
    [ARC, 0.88, 16],
    [0.88, 1, 5],
  ];
  for (const [from, to, h] of bounces)
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      frames.push({ transform: `translate(0px, ${-4 * h * t * (1 - t)}px) scale(1)`, offset: from + (to - from) * t });
    }
  return frames;
}

/**
 * The capture ball: thrown from your creature in one arc onto the wild one's
 * patch, spinning in steps like a sprite; it bounces, wiggles once per shake
 * and clicks shut when caught (or pops open).
 */
function CaptureBall({ ball, arena, from, to, ground }: { ball: BallShown; arena: Spot; from: Spot; to: Spot; ground: Spot }) {
  const ref = useRef<HTMLDivElement>(null);
  const svg = useRef<SVGSVGElement>(null);
  const [place, setPlace] = useState<{ x: number; y: number; dx: number; dy: number } | null>(null);
  useLayoutEffect(() => {
    const box = arena.current?.getBoundingClientRect();
    const a = from.current?.getBoundingClientRect();
    const b = to.current?.getBoundingClientRect();
    const g = ground.current?.getBoundingClientRect();
    if (!box || !a || !b || !g) return;
    // Resting on the wild creature's patch; thrown from your creature's middle.
    // The screen is scaled to fit: measure in its own (unscaled) pixels.
    const k = box.width / (arena.current?.offsetWidth || box.width) || 1;
    const x = (b.left - box.left + b.width / 2) / k - BALL / 2;
    const y = (g.top - box.top + g.height / 2) / k - BALL + 2;
    setPlace({ x, y, dx: (a.left - box.left + a.width / 2) / k - BALL / 2 - x, dy: (a.top - box.top + a.height / 2) / k - BALL / 2 - y });
  }, [arena, from, to, ground]);
  useEffect(() => {
    const el = ref.current;
    const ballEl = svg.current;
    if (!el || !ballEl || !place || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const anims: Animation[] = [];
    if (ball.phase === "throw") {
      anims.push(el.animate(throwFrames(place.dx, place.dy), { duration: 780, easing: "linear" }));
      // Two turns while it flies, in 45° steps like sprite frames, then still.
      anims.push(ballEl.animate([{ transform: "rotate(-720deg)" }, { transform: "rotate(0deg)", offset: 0.72 }, { transform: "rotate(0deg)" }], { duration: 780, easing: "steps(16, end)" }));
    } else if (ball.phase === "shake") {
      anims.push(
        ballEl.animate(
          [{ transform: "rotate(0)" }, { transform: "rotate(-22deg)", offset: 0.25 }, { transform: "rotate(0)", offset: 0.5 }, { transform: "rotate(22deg)", offset: 0.75 }, { transform: "rotate(0)" }],
          { duration: 600, easing: "steps(8, end)" },
        ),
      );
    } else if (ball.phase === "caught") anims.push(ballEl.animate([{ transform: "scale(1)" }, { transform: "scale(1.12)" }, { transform: "scale(1)" }], { duration: 300, easing: "steps(3, end)" }));
    else anims.push(ballEl.animate([{ transform: "scale(1)", opacity: 1 }, { transform: "scale(1.5)", opacity: 0 }], { duration: 300, fill: "forwards", easing: "steps(4, end)" }));
    return () => anims.forEach((a) => a.cancel());
  }, [ball.phase, ball.shakes, place]);
  const shut = ball.phase === "caught";
  return (
    <div
      ref={ref}
      className="pointer-events-none absolute left-0 top-0"
      style={{ width: BALL, height: BALL, translate: place ? `${place.x}px ${place.y}px` : undefined, visibility: place ? undefined : "hidden" }}
      data-testid="battle-ball"
      data-ball={ball.phase}
      data-shakes={ball.shakes}
    >
      <BallSprite shut={shut} svgRef={svg} />
      {shut && (
        <svg viewBox="0 0 5 5" width={20} height={20} shapeRendering="crispEdges" className="absolute -top-5 left-1/2 -translate-x-1/2" aria-hidden>
          <path d="M2 0h1v2h2v1H3v2H2V3H0V2h2z" fill="#f8d030" />
        </svg>
      )}
    </div>
  );
}
