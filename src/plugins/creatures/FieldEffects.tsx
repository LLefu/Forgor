import { useEffect, useRef, type CSSProperties } from "react";
import { cn } from "@/lib/utils";
import type { FieldState } from "./battle/field";
import { fx } from "./battle/anims/fx";
import { HORIZON_PCT } from "./BattleArena";

/**
 * What lasts on the battle field, drawn for as long as it lasts (battle/field.ts): the weather
 * over everything, a terrain on the ground, "rooms", and each side's screens and hazards. Our own
 * pixel art (scripts/creatures-fx.mjs), tiles moved with the Web Animations API (still with
 * reduced motion). Showdown's client draws these too, with its own pictures; these are Forgor's.
 */

/** Tiles are drawn at this many screen px per picture pixel, like the ground (BattleArena). */
const PX = 3;

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** A tile repeated over the layer, moving by (dx, dy) tile px every `ms` (a seamless loop). */
function Tile({ name, w, h, scale = PX, dx = 0, dy = 0, ms = 1000, className, style, testId }: { name: string; w: number; h: number; scale?: number; dx?: number; dy?: number; ms?: number; className?: string; style?: CSSProperties; testId?: string }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = el.current;
    if (!node || reducedMotion() || (!dx && !dy)) return;
    const anim = node.animate([{ backgroundPosition: "0px 0px" }, { backgroundPosition: `${dx * scale}px ${dy * scale}px` }], { duration: ms, iterations: Infinity });
    return () => anim.cancel();
  }, [dx, dy, ms, scale]);
  return (
    <div
      ref={el}
      className={cn("pointer-events-none absolute inset-0 [image-rendering:pixelated]", className)}
      style={{ backgroundImage: `url("${fx(`${name}.png`)}")`, backgroundSize: `${w * scale}px ${h * scale}px`, ...style }}
      data-testid={testId}
    />
  );
}

/** Something that pulses (a flicker for sparks, a slow breath for sunlight). */
function usePulse(ref: React.RefObject<HTMLElement | null>, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
  useEffect(() => {
    const node = ref.current;
    if (!node || reducedMotion()) return;
    const anim = node.animate(keyframes, { iterations: Infinity, ...options });
    return () => anim.cancel();
    // The keyframes are fixed per caller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref]);
}

const Tint = ({ background, className }: { background: string; className?: string }) => <div className={cn("pointer-events-none absolute inset-0", className)} style={{ background }} />;

function SunLight({ harsh }: { harsh: boolean }) {
  const rays = useRef<HTMLDivElement>(null);
  usePulse(rays, [{ opacity: 0.75 }, { opacity: 1 }, { opacity: 0.75 }], { duration: 3200, easing: "steps(6, end)" });
  return (
    <>
      <Tint background={harsh ? "linear-gradient(to bottom left, rgba(255,120,30,0.42), rgba(255,90,20,0.2))" : "linear-gradient(to bottom left, rgba(255,214,110,0.32), rgba(255,180,70,0.08))"} />
      <div ref={rays} className="pointer-events-none absolute right-0 top-0 h-[70%] w-[62%]">
        <div className="absolute inset-0 [image-rendering:pixelated]" style={{ backgroundImage: `url("${fx("field-sunrays.png")}")`, backgroundSize: "100% 100%" }} />
      </div>
    </>
  );
}

/** The weather, over everything on the field. */
function Weather({ weather }: { weather: string }) {
  switch (weather) {
    case "raindance":
      return (
        <>
          <Tint background="rgba(30,50,100,0.2)" />
          <Tile name="field-rain" w={48} h={48} scale={2} dx={-16} dy={48} ms={620} className="opacity-60" />
          <Tile name="field-rain" w={48} h={48} dx={-16} dy={48} ms={480} />
        </>
      );
    case "primordialsea":
      return (
        <>
          <Tint background="rgba(16,26,64,0.38)" />
          <Tile name="field-rain" w={48} h={48} scale={2} dx={-16} dy={48} ms={420} className="opacity-80" />
          <Tile name="field-rain" w={48} h={48} dx={-16} dy={48} ms={330} />
          <Tile name="field-rain" w={48} h={48} scale={4} dx={-16} dy={48} ms={380} className="opacity-70" style={{ backgroundPosition: "40px 20px" }} />
        </>
      );
    case "sunnyday":
      return <SunLight harsh={false} />;
    case "desolateland":
      return <SunLight harsh />;
    case "sandstorm":
      return (
        <>
          <Tint background="rgba(196,146,74,0.34)" />
          <Tile name="field-sand" w={96} h={48} scale={2} dx={-96} dy={12} ms={900} className="opacity-70" />
          <Tile name="field-sand" w={96} h={48} dx={-96} dy={12} ms={620} />
        </>
      );
    case "hail":
      return (
        <>
          <Tint background="rgba(200,228,255,0.18)" />
          <Tile name="field-hail" w={48} h={48} dx={-8} dy={48} ms={520} />
          <Tile name="field-hail" w={48} h={48} scale={2} dx={-8} dy={48} ms={700} className="opacity-70" />
        </>
      );
    case "snow":
      return (
        <>
          <Tint background="rgba(222,236,255,0.2)" />
          <Tile name="field-snow" w={64} h={64} scale={2} dx={8} dy={64} ms={5200} className="opacity-70" />
          <Tile name="field-snow" w={64} h={64} dx={-8} dy={64} ms={3600} />
        </>
      );
    case "deltastream":
      return (
        <>
          <Tint background="rgba(150,200,255,0.14)" />
          <Tile name="field-wind" w={128} h={48} scale={2} dx={-128} ms={900} className="opacity-70" />
          <Tile name="field-wind" w={128} h={48} dx={-128} ms={600} />
        </>
      );
  }
  return null;
}

const TERRAIN: Record<string, { tile: string; w: number; color: string; dx?: number; ms?: number; flicker?: boolean }> = {
  electricterrain: { tile: "terrain-electric", w: 48, color: "rgba(255,226,60,0.34)", flicker: true },
  grassyterrain: { tile: "terrain-grassy", w: 48, color: "rgba(90,200,80,0.3)" },
  mistyterrain: { tile: "terrain-misty", w: 64, color: "rgba(255,170,220,0.32)", dx: -64, ms: 9000 },
  psychicterrain: { tile: "terrain-psychic", w: 48, color: "rgba(190,100,240,0.3)", dx: 48, ms: 12000 },
};

/** A terrain over the ground (under the creatures). */
function Terrain({ terrain }: { terrain: string }) {
  const tiles = useRef<HTMLDivElement>(null);
  const t = TERRAIN[terrain];
  usePulse(tiles, t?.flicker ? [{ opacity: 1 }, { opacity: 0.35 }, { opacity: 0.9 }, { opacity: 0.55 }, { opacity: 1 }] : [{ opacity: 0.8 }, { opacity: 1 }, { opacity: 0.8 }], { duration: t?.flicker ? 900 : 4000, easing: "steps(4, end)" });
  if (!t) return null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${HORIZON_PCT}%` }} data-testid="battle-terrain" data-terrain={terrain}>
      <Tint background={`linear-gradient(to bottom, transparent, ${t.color} 35%, ${t.color})`} />
      <div ref={tiles} className="absolute inset-0 [mask-image:linear-gradient(to_bottom,transparent,black_30%)]">
        <Tile name={t.tile} w={t.w} h={24} dx={t.dx} ms={t.ms} />
      </div>
    </div>
  );
}

/** Rooms and the like: things that change the whole field. Mud/Water Sport tint the ground. */
function Room({ room }: { room: string }) {
  const trick = { backgroundImage: `url("${fx("weather-trickroom.png")}")`, backgroundSize: "100% 100%" };
  switch (room) {
    case "trickroom":
      return <div className="pointer-events-none absolute inset-0 opacity-25 [image-rendering:pixelated]" style={trick} />;
    case "magicroom":
      return <div className="pointer-events-none absolute inset-0 opacity-20 [image-rendering:pixelated] [filter:hue-rotate(200deg)]" style={trick} />;
    case "wonderroom":
      return <div className="pointer-events-none absolute inset-0 opacity-20 [image-rendering:pixelated] [filter:hue-rotate(110deg)]" style={trick} />;
    case "gravity":
      return <Tint background="linear-gradient(to bottom, rgba(24,12,48,0.42), rgba(24,12,48,0.08) 70%, transparent)" />;
    case "mudsport":
      return <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${HORIZON_PCT}%`, background: "linear-gradient(to bottom, transparent, rgba(120,80,40,0.3))" }} />;
    case "watersport":
      return <div className="pointer-events-none absolute inset-x-0 bottom-0" style={{ top: `${HORIZON_PCT}%`, background: "linear-gradient(to bottom, transparent, rgba(60,140,230,0.28))" }} />;
  }
  return null;
}

/** On the ground, under the creatures: the terrain and the sports. */
export function FieldGround({ field }: { field: FieldState | undefined }) {
  if (!field) return null;
  return (
    <>
      {field.terrain && <Terrain key={field.terrain} terrain={field.terrain} />}
      {field.rooms.filter((r) => r === "mudsport" || r === "watersport").map((r) => <Room key={r} room={r} />)}
    </>
  );
}

/** Over the creatures (under the move animations and the name boxes): the weather and rooms. */
export function FieldSky({ field }: { field: FieldState | undefined }) {
  if (!field) return null;
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden" data-testid="battle-weather" data-weather={field.weather ?? undefined} data-rooms={field.rooms.join(" ") || undefined}>
      {field.rooms.filter((r) => r !== "mudsport" && r !== "watersport").map((r) => <Room key={r} room={r} />)}
      {field.weather && <Weather key={field.weather} weather={field.weather} />}
    </div>
  );
}

/** Where spikes lie on a platform (% of its box) and how big (% of its width). */
const SPIKES = [
  [24, 30],
  [62, 22],
  [80, 46],
];
const TOXIC = [
  [42, 52],
  [14, 56],
];
/** Where the pointed stones float, around the creature (% of the creature's box). */
const STONES = [
  { name: "rock1.png", x: 8, y: 62, s: 11 },
  { name: "rock2.png", x: 84, y: 48, s: 10 },
  { name: "rock1.png", x: 22, y: 30, s: 8 },
  { name: "rock2.png", x: 72, y: 20, s: 8 },
];

/** A side's hazards, on its platform (the Fighter's own box). */
export function SideGround({ conditions }: { conditions: Record<string, number> }) {
  const spikes = conditions.spikes ?? 0;
  const toxic = conditions.toxicspikes ?? 0;
  return (
    <>
      {conditions.stickyweb ? (
        <img src={fx("web.png")} alt="" draggable={false} className="pointer-events-none absolute left-[18%] top-[-30%] h-[160%] w-[64%] [image-rendering:pixelated] opacity-70" style={{ transform: "scaleY(0.45)" }} data-testid="battle-stickyweb" />
      ) : null}
      {SPIKES.slice(0, spikes).map(([x, y], i) => (
        <img key={`s${i}`} src={fx("caltrop.png")} alt="" draggable={false} className="pointer-events-none absolute w-[13%] -translate-x-1/2 -translate-y-1/2 [image-rendering:pixelated]" style={{ left: `${x}%`, top: `${y}%` }} data-testid="battle-spikes" />
      ))}
      {TOXIC.slice(0, toxic).map(([x, y], i) => (
        <img key={`t${i}`} src={fx("poisoncaltrop.png")} alt="" draggable={false} className="pointer-events-none absolute w-[13%] -translate-x-1/2 -translate-y-1/2 [image-rendering:pixelated]" style={{ left: `${x}%`, top: `${y}%` }} data-testid="battle-toxicspikes" />
      ))}
    </>
  );
}

function FloatingStone({ name, x, y, s, i }: { name: string; x: number; y: number; s: number; i: number }) {
  const el = useRef<HTMLImageElement>(null);
  usePulse(el, [{ transform: "translate(-50%,-50%)" }, { transform: "translate(-50%,-62%)" }, { transform: "translate(-50%,-50%)" }], { duration: 2400 + i * 300, easing: "steps(6, end)", delay: -i * 500 });
  return <img ref={el} src={fx(name)} alt="" draggable={false} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 opacity-80 [image-rendering:pixelated]" style={{ left: `${x}%`, top: `${y}%`, width: `${s}%` }} />;
}

/**
 * Around the creature (inside its box, over its picture): screens, mist, Tailwind, the pointed
 * stones. `near`: your side (the wind blows towards the foe on the right).
 */
export function SideAround({ conditions, near }: { conditions: Record<string, number>; near: boolean }) {
  const screens = (["reflect", "lightscreen", "auroraveil"] as const).filter((s) => conditions[s]);
  return (
    <>
      {conditions.safeguard ? <img src={fx("screen-safeguard.png")} alt="" draggable={false} className="pointer-events-none absolute bottom-[4%] left-1/2 h-[78%] w-[66%] -translate-x-1/2 [image-rendering:pixelated]" data-testid="battle-safeguard" /> : null}
      {screens.map((s, i) => (
        <img
          key={s}
          src={fx(`screen-${s}.png`)}
          alt=""
          draggable={false}
          className="pointer-events-none absolute bottom-[8%] h-[66%] w-[46%] [image-rendering:pixelated]"
          style={{ left: `${(near ? 52 : 4) + (near ? -1 : 1) * i * 8}%`, transform: `skewY(${near ? -10 : 10}deg)` }}
          data-testid={`battle-${s}`}
        />
      ))}
      {conditions.mist ? (
        <div className="pointer-events-none absolute inset-x-[6%] bottom-0 h-[34%] overflow-hidden opacity-80 [mask-image:linear-gradient(to_top,black,transparent)]" data-testid="battle-mist">
          <Tile name="terrain-misty" w={64} h={24} scale={2} dx={near ? 64 : -64} ms={7000} />
        </div>
      ) : null}
      {conditions.tailwind ? (
        <div className="pointer-events-none absolute inset-x-[-20%] top-[20%] h-[60%] overflow-hidden [mask-image:linear-gradient(to_right,transparent,black_25%,black_75%,transparent)]" data-testid="battle-tailwind">
          <Tile name="field-wind" w={128} h={48} scale={2} dx={near ? 128 : -128} ms={700} />
        </div>
      ) : null}
      {conditions.stealthrock ? STONES.map((st, i) => <FloatingStone key={i} {...st} i={i} />) : null}
    </>
  );
}

/** The substitute's picture, from the front (the foe's) or behind (yours). */
export const substituteSprite = (near: boolean) => fx(near ? "substitute-back.png" : "substitute.png");
