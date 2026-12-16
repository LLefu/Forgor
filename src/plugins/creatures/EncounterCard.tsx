import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Tier } from "./game/encounters";
import { endEncounter, openEncounter, useEncounters } from "./encounterState";
import { fast, resumeBattle, startBattle, useBattle } from "./battleState";
import { BattleView } from "./BattleView";
import { idOf, shownName, spriteOf, useCreatureSprites, usePokemonById, useSave, useSpeciesById } from "./shared";
import { Sprite } from "./Sprite";
import { BANNER_HEIGHT, GrassBanner, GrassScene, popMark, reduced, rustle, shownTufts } from "./GrassBanner";
import { CommandButton, DeviceCase, GenderMark, InfoButton, PixelTag, pixelBox, typeColor } from "./PixelUi";
import { showDexEntry } from "./state";

const TIER_LABEL: Record<Tier, string> = { common: "Common", uncommon: "Uncommon", rare: "Rare", "super-rare": "Super rare", "ultra-rare": "Ultra rare" };
/** The tier tag's colour, like a rarity in the games' menus. */
const TIER_COLOR: Record<Tier, string> = { common: "#8890a0", uncommon: "#48a840", rare: "#3890e0", "super-rare": "#a050d0", "ultra-rare": "#e09018" };

/** The wild creature you opened from the grass, or how many still wait.  */
export function EncounterCard() {
  const { current, opening, waiting } = useEncounters();
  const battling = useBattle((s) => !!s.battle);
  const hasWild = !!current;
  useEffect(() => {
    if (hasWild) void resumeBattle();
  }, [hasWild]);
  const body = battling ? (
    <BattleIntro>
      <BattleView />
    </BattleIntro>
  ) : opening ? (
    <GrassBanner waiting={waiting} searching />
  ) : current ? (
    <Wild key={current.creature.id} />
  ) : waiting ? (
    <GrassBanner waiting={waiting} onOpen={() => void openEncounter()} />
  ) : null;
  if (!body) return null;
  // One casing for the banner, the wild creature and the battle: the same element throughout, so the battle grows out of the encounter, downwards.
  return (
    <DeviceCase lights data-encounter-case data-testid="encounter-case">
      {body}
    </DeviceCase>
  );
}

const CARD_HEIGHT = 212;

/** The wild creature, standing in the grass it came out of. */
function Wild() {
  const current = useEncounters((s) => s.current)!;
  const waiting = useEncounters((s) => s.waiting);
  const c = current.creature;
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const name = shownName(c, species.data);
  const starting = useBattle((s) => s.busy);
  const save = useSave();
  const canFight = !save.data || save.data.some((o) => o.at.place === "team" && !o.egg && o.hp > 0);
  const sprites = useCreatureSprites(c);
  const src = spriteOf(c.shiny, sprites);
  const scene = useRef<HTMLElement>(null);
  const overlay = useRef<HTMLDivElement>(null);
  const [going, setGoing] = useState(false);
  const fight = async () => {
    setGoing(true);
    try {
      const el = scene.current;
      if (el && !still()) {
        await flash(el).finished;
        intro = el.offsetHeight;
      }
      await startBattle();
    } finally {
      window.setTimeout(() => (intro = null), 1000);
      setGoing(false);
    }
  };
  const letGo = async () => {
    setGoing(true);
    try {
      if (scene.current && !still()) await leave(scene.current, creature.current, overlay.current, waiting > 0);
      await endEncounter("reset");
    } finally {
      setGoing(false);
    }
  };
  const creature = useRef<HTMLDivElement>(null);
  const text = useRef<HTMLDivElement>(null);
  const buttons = useRef<HTMLDivElement>(null);
  const left = useSpot(String(c.id), scene, text, buttons);
  useEffect(() => appear(scene.current, creature.current, text.current), []);
  // Load the battle engine (a big chunk) while you look, so FIGHT goes straight in after its flash.
  useEffect(() => void import("./battle/engine").catch(() => {}), []);
  return (
    <GrassScene
      sceneRef={scene}
      height={CARD_HEIGHT}
      data-testid="encounter"
      middle={
        // Feet a little into the front grass, so it stands in it.
        <div ref={creature} className="absolute bottom-[14px]" style={{ left, width: SPRITE, height: SPRITE_HEIGHT }}>
          <Sprite src={src} alt={name} trim anchor="bottom" scaleFor={wildScale} className="size-full" />
        </div>
      }
    >
      <div ref={overlay} className="relative z-10 flex h-full items-start gap-3 p-3">
        <div ref={text} className={`${pixelBox} min-w-0 max-w-[55%] space-y-1.5 px-3 py-2 text-[#283040]`}>
          <div className="text-[18px] leading-6">
            A wild{" "}
            {/* Button and name as one line-high box, both centred in it (aligned to the text's baseline, the button sat low). */}
            <span className="inline-flex h-6 items-center gap-1 align-top">
              {mon.data && (
                <InfoButton
                  label="Show its Dex entry"
                  onClick={() => mon.data && showDexEntry({ url: mon.data.species.url, id: idOf(mon.data.species.url) })}
                  data-testid="encounter-info"
                />
              )}
              <span className="font-semibold leading-6" data-testid="encounter-name">
                {name}
              </span>
              <GenderMark gender={c.gender} />
            </span>
            {c.shiny && (
              <span className="ml-1 text-[#e09018]" aria-label="Shiny" title="Shiny">
                ★
              </span>
            )}{" "}
            appeared!
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[14px]">
            <span className="mr-1 font-semibold">Lv. {c.level}</span>
            {mon.data?.types.map((t) => (
              <PixelTag key={t.type.name} color={typeColor(t.type.name)} testId="type-chip">
                {t.type.name}
              </PixelTag>
            ))}
            <PixelTag color={TIER_COLOR[current.tier]} testId="encounter-tier">
              {TIER_LABEL[current.tier]}
            </PixelTag>
          </div>
          {waiting > 0 && <div className="text-[13px] text-[#606878]">{waiting} more waiting in the grass.</div>}
        </div>
        <div className="flex-1" />
        <div ref={buttons} className="flex shrink-0 flex-col items-stretch gap-2">
          <CommandButton
            label="Fight"
            color="#e04838"
            className="px-4 py-1 text-center text-[17px]"
            disabled={starting || going || !canFight}
            title={canFight ? undefined : "Your whole team has fainted. It heals over time."}
            onClick={() => void fight()}
            data-testid="encounter-fight"
          />
          <CommandButton label="Let it go" color="#5880c8" className="px-4 py-1 text-center text-[15px]" disabled={starting || going} onClick={() => void letGo()} data-testid="encounter-leave" />
        </div>
      </div>
    </GrassScene>
  );
}


/** The wild creature's room in the grass (px). */
const SPRITE = 200;
const SPRITE_HEIGHT = 170;

/**
 * How big the wild creature shows: by its drawn part (a picture's empty border made small ones
 * tiny), at a whole 2–4× so the pixels stay sharp, as big as fits the room; a big one that doesn't
 * fit at 2× is shrunk to fit (smoothly).
 */
export function wildScale(b: { w: number; h: number }, box = { w: SPRITE, h: SPRITE_HEIGHT }) {
  const fits = Math.min(box.w / b.w, box.h / b.h);
  return fits >= 2 ? Math.min(4, Math.floor(fits)) : fits;
}

/**
 * Where in the grass this creature stands (px from the left): somewhere in the free room between
 * the text box and the buttons, a different place each encounter but the same one for a creature.
 */
function useSpot(id: string, scene: React.RefObject<HTMLElement | null>, text: React.RefObject<HTMLElement | null>, buttons: React.RefObject<HTMLElement | null>) {
  const [left, setLeft] = useState<number | null>(null);
  useLayoutEffect(() => {
    const el = scene.current;
    if (!el) return;
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) | 0;
    const f = (Math.abs(h) % 1000) / 999;
    const place = () => {
      const home = el.getBoundingClientRect().left;
      const lo = (text.current?.getBoundingClientRect().right ?? home) - home + 8;
      const hi = (buttons.current?.getBoundingClientRect().left ?? home + el.clientWidth) - home - 8 - SPRITE;
      setLeft(Math.round(hi > lo ? lo + f * (hi - lo) : Math.max(0, (lo + hi) / 2)));
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(el);
    return () => watch.disconnect();
  }, [id, scene, text, buttons]);
  return left ?? undefined;
}

/**
 * The scene grows from the banner's height to the card's, then a "!" pops up where the creature hides and it comes out of the grass: the tufts around it shake and throw leaves, it rises
 * out of them as a dark shape, flashes white and fills in with its colours, then the text box shows.
 */
function appear(scene: HTMLElement | null, creature: HTMLElement | null, text: HTMLElement | null) {
  if (!scene || !creature || reduced()) return;
  const grow = scene.animate([{ height: `${BANNER_HEIGHT}px` }, { height: `${CARD_HEIGHT}px` }], { duration: 380, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
  // Which tufts are around it is read when they shake: its place is only measured after the first paint.
  const near = () => {
    const spot = creature.getBoundingClientRect();
    return shownTufts(scene).filter((t) => {
      const r = t.getBoundingClientRect();
      return r.right > spot.left - 10 && r.left < spot.right + 10;
    });
  };
  // A "!" over the spot first, then the grass there shakes and it comes out.
  const mark = window.setTimeout(() => {
    const home = scene.getBoundingClientRect();
    const spot = creature.getBoundingClientRect();
    popMark(scene, spot.left - home.left + spot.width / 2, home.height - 58, 800);
  }, 380);
  const timers = [900, 1080, 1280].map((at, i) =>
    window.setTimeout(() => {
      for (const t of near().filter((_, j) => j % 3 === i)) rustle(t, scene, { leaves: 4 });
    }, at),
  );
  const rise = creature.animate(
    [
      { transform: "translateY(85%)", filter: "brightness(0)", opacity: 1 },
      { transform: "translateY(-8%)", filter: "brightness(0)", offset: 0.45 },
      { transform: "translateY(0)", filter: "brightness(0)", offset: 0.55 },
      { transform: "translateY(0)", filter: "brightness(0) invert(1)", offset: 0.7 },
      { transform: "translateY(0)", filter: "brightness(1.6)", offset: 0.82 },
      { transform: "translateY(0)", filter: "none" },
    ],
    { duration: 1100, delay: 980, easing: "steps(14, end)", fill: "backwards" },
  );
  const box = text?.animate(
    [
      { opacity: 0, transform: "translateY(6px)" },
      { opacity: 1, transform: "translateY(0)" },
    ],
    { duration: 240, delay: 1830, easing: "steps(4, end)", fill: "backwards" },
  );
  return () => {
    window.clearTimeout(mark);
    timers.forEach(window.clearTimeout);
    grow.cancel();
    rise.cancel();
    box?.cancel();
  };
}

/** No animations: reduced motion, or e2e's fast battles. */
const still = () => reduced() || fast();

/** The wild card's height when FIGHT was pressed: the battle grows from it. */
let intro: number | null = null;

/** The games' encounter flash: the screen blinks bright a few times before the battle. */
function flash(scene: HTMLElement) {
  const f = (b: number) => ({ filter: `brightness(${b})`, easing: "steps(1, end)" });
  return scene.animate([f(1), f(2.6), f(1), f(2.6), f(1), f(3.2), f(1)], { duration: 640 });
}

/** The battle screen opens out of the wild card: grows from its height while the white flash fades. */
function BattleIntro({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = box.current;
    const from = intro;
    if (!el || from === null || still()) return;
    // Held at the card's height until the screen has its size (FitScreen scales it after its first layout).
    el.style.height = `${from}px`;
    let grow: Animation | undefined;
    let light: Animation | undefined;
    const frame = requestAnimationFrame(() => {
      const to = (el.firstElementChild as HTMLElement | null)?.offsetHeight ?? from;
      el.style.height = "";
      grow = el.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 420, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
      light = el.animate([{ filter: "brightness(3.2)" }, { filter: "brightness(1)" }], { duration: 420, easing: "steps(6, end)" });
    });
    return () => {
      cancelAnimationFrame(frame);
      el.style.height = "";
      grow?.cancel();
      light?.cancel();
    };
  }, []);
  return (
    <div ref={box} className="overflow-hidden">
      {children}
    </div>
  );
}

/**
 * Letting it go: the text and buttons go, the creature ducks back into the grass, which shakes,
 * and the scene shrinks back to the banner's height (more waiting) or away.
 */
async function leave(scene: HTMLElement, creature: HTMLElement | null, overlay: HTMLElement | null, toBanner: boolean) {
  const keep = { fill: "forwards" } as const;
  overlay?.animate([{ opacity: 1 }, { opacity: 0 }], { ...keep, duration: 180, easing: "steps(3, end)" });
  if (creature) {
    const spot = creature.getBoundingClientRect();
    for (const t of shownTufts(scene)) {
      const r = t.getBoundingClientRect();
      if (r.right > spot.left - 10 && r.left < spot.right + 10 && Math.random() < 0.6) rustle(t, scene, { leaves: 3 });
    }
    await creature.animate([{ transform: "translateY(-6%)" }, { transform: "translateY(0)", offset: 0.25 }, { transform: "translateY(95%)" }], { ...keep, duration: 520, delay: 120, easing: "steps(10, end)" })
      .finished;
  }
  const from = `${scene.offsetHeight}px`;
  await (toBanner
    ? scene.animate([{ height: from }, { height: `${BANNER_HEIGHT}px` }], { ...keep, duration: 340, easing: "cubic-bezier(0.4, 0, 0.2, 1)" })
    : // Nothing waits: the card goes in its casing, and with it the gap under it.
      (scene.closest<HTMLElement>("[data-encounter-case]") ?? scene).animate(
        [
          { height: `${(scene.closest<HTMLElement>("[data-encounter-case]") ?? scene).offsetHeight}px`, marginBottom: "0px", opacity: 1, borderWidth: "3px", paddingTop: "12px", paddingBottom: "12px" },
          { height: "0px", marginBottom: "-24px", opacity: 0, borderWidth: "0px", paddingTop: "0px", paddingBottom: "0px" },
        ],
        { ...keep, duration: 340, easing: "cubic-bezier(0.4, 0, 0.2, 1)" },
      )
  ).finished;
}
