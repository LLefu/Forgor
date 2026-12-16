/**
 * Forgor's stand-in for Pokémon Showdown's battle scene, so Showdown's own animation tables
 * (showdown-moves.ts, showdown-other.ts) run unchanged. Showdown animates with jQuery queues;
 * here every element gets a timeline (`Track`: set, delay, animate with jQuery's easings) that is
 * recorded while an animation function runs, then sampled and played with the Web Animations
 * API on our own field.
 *
 * Showdown's places are a fake 3D space: z = 0 is your creature's side, z = 200 the foe's, x and
 * y offsets grow with the perspective scale (1.5 near, 1.0 far). `pos` maps that onto our field
 * from where our two creatures actually stand (`Layout`), so it fits every field size.
 */

/** A place in Showdown's scene space (its `ScenePos`). */
export interface ScenePos {
  /** − left, + right */
  x?: number;
  /** − down, + up */
  y?: number;
  /** − player, + opponent */
  z?: number;
  scale?: number;
  xscale?: number;
  yscale?: number;
  opacity?: number;
  time?: number;
  display?: string;
}

/** An effect picture (Showdown's `SpriteData`): its address and size in Showdown's pixels. */
export interface SpriteData {
  url?: string;
  w: number;
  h: number;
  y?: number;
  rawHTML?: string;
  pixelated?: boolean;
}

export interface AnimData {
  anim(scene: FxScene, args: FxSprite[]): void;
  prepareAnim?(scene: FxScene, args: FxSprite[]): void;
  residualAnim?(scene: FxScene, args: FxSprite[]): void;
}
export type AnimTable = { [k: string]: AnimData };

/** Where things are on our field, in px of the effect layer. */
export interface Layout {
  /** Your creature's picture: its centre and size. */
  near: { x: number; y: number; w: number; h: number };
  /** The foe's picture. */
  far: { x: number; y: number; w: number; h: number };
  /** Showdown px → our px at scale 1, for sizes (from how big our creatures are drawn). */
  k: number;
  /**
   * Showdown px → our px for x/y offsets (from how far apart our creatures stand). Our creatures
   * are drawn about 3× Showdown's size on a field not nearly that much bigger, so offsets scaled
   * like sizes overshot the field (Tackle's hop left the screen). Missing = `k`.
   */
  kPos?: number;
}

/** How far apart Showdown's two creatures stand (its `pos`: (210, 245) and (430, 135)). */
export const SHOWDOWN_GAP = Math.hypot(220, 110);

/** A box on our field: left/top/width/height in px, plus opacity. */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
  opacity: number;
}
type Prop = keyof Box;
const PROPS: Prop[] = ["left", "top", "width", "height", "opacity"];

export type Easing = "linear" | "swing" | "ballisticUp" | "ballisticDown" | "quadUp" | "quadDown";

/** jQuery's easings, plus Showdown's own four (battle-animations.ts). */
export const EASINGS: Record<Easing, (p: number) => number> = {
  linear: (p) => p,
  swing: (p) => 0.5 - Math.cos(p * Math.PI) / 2,
  ballisticUp: (x) => -3 * x * x + 4 * x,
  ballisticDown: (x) => {
    x = 1 - x;
    return 1 - (-3 * x * x + 4 * x);
  },
  quadUp: (x) => {
    x = 1 - x;
    return 1 - x * x;
  },
  quadDown: (x) => x * x,
};

type Target = Partial<Record<Prop, [number, Easing]>>;
interface Segment {
  t0: number;
  t1: number;
  from: Box;
  to: Box;
  ease: Partial<Record<Prop, Easing>>;
}

/** One element's timeline, as a jQuery queue would play it. */
export class Track {
  segments: Segment[] = [];
  cursor = 0;
  state: Box;
  initial: Box;
  constructor(box: Box) {
    this.state = { ...box };
    this.initial = { ...box };
  }
  /** jQuery `.css(box)` before anything is queued. */
  set(box: Partial<Box>) {
    this.state = { ...this.state, ...box };
    if (!this.segments.length && this.cursor === 0) this.initial = { ...this.state };
    else this.animate(Object.fromEntries(Object.entries(box).map(([k, v]) => [k, [v, "linear"]])) as Target, 0);
  }
  delay(ms: number) {
    this.cursor += Math.max(0, ms || 0);
  }
  animate(target: Target, ms: number) {
    const from = { ...this.state };
    const to = { ...this.state };
    const ease: Segment["ease"] = {};
    for (const p of PROPS) {
      const t = target[p];
      if (!t || !Number.isFinite(t[0])) continue;
      to[p] = t[0];
      ease[p] = t[1];
    }
    const d = Math.max(0, ms || 0);
    this.segments.push({ t0: this.cursor, t1: this.cursor + d, from, to, ease });
    this.cursor += d;
    this.state = to;
  }
  get end() {
    return this.cursor;
  }
  /** The box at `t` ms. */
  at(t: number): Box {
    let box = this.initial;
    for (const s of this.segments) {
      if (t < s.t0) return box;
      if (t >= s.t1) {
        box = s.to;
        continue;
      }
      const out = { ...s.from };
      for (const p of PROPS) {
        const e = s.ease[p];
        if (!e) continue;
        const k = EASINGS[e]((t - s.t0) / (s.t1 - s.t0));
        out[p] = s.from[p] + (s.to[p] - s.from[p]) * k;
      }
      return out;
    }
    return box;
  }
}

/** An effect on the field: its picture and timeline. */
export interface Effect {
  sp: SpriteData;
  track: Track;
}

/** A creature in an animation (Showdown's `PokemonSprite`): where it stands and its own timeline. */
export class FxSprite {
  x: number;
  y: number;
  z: number;
  /** The foe's side: we see its front. */
  isFrontSprite: boolean;
  /** Stands in for a target that was missed (nothing is drawn). */
  isMissedPokemon = false;
  sp: SpriteData;
  track: Track | null;
  constructor(
    readonly scene: FxScene,
    side: "near" | "far",
    sp: SpriteData,
    { missed = false }: { missed?: boolean } = {},
  ) {
    this.isFrontSprite = side === "far";
    this.z = side === "far" ? 200 : 0;
    this.x = 0;
    if (missed) this.x = this.leftof(-100);
    this.y = 0;
    this.sp = sp;
    this.isMissedPokemon = missed;
    this.track = missed ? null : new Track(scene.pos({ x: this.x, y: this.y, z: this.z }, sp));
    scene.sprites.push(this);
  }
  delay(time: number) {
    this.track?.delay(time);
    return this;
  }
  anim(end: ScenePos, transition?: string) {
    if (!this.track) return this;
    const to = { x: this.x, y: this.y, z: this.z, scale: 1, opacity: 1, time: 500, ...end };
    if (to.time === 0) {
      this.track.set(this.scene.pos(to, this.sp));
      return this;
    }
    this.track.animate(this.scene.posT(to, this.sp, transition, this), to.time);
    return this;
  }
  behindx(offset: number) {
    return this.x + (this.isFrontSprite ? 1 : -1) * offset;
  }
  behindy(offset: number) {
    return this.y + (this.isFrontSprite ? -1 : 1) * offset;
  }
  leftof(offset: number) {
    return this.x + (this.isFrontSprite ? 1 : -1) * offset;
  }
  behind(offset: number) {
    return this.z + (this.isFrontSprite ? 1 : -1) * offset;
  }
}

/** `scene.$bg` as the tables use it: a jQuery queue of `animate({ top, bottom }, ms)` and `delay(ms)`. */
class BgQueue {
  constructor(readonly track: Track) {}
  animate(css: { top?: number }, ms: number) {
    if (typeof css.top === "number") this.track.animate({ top: [css.top + 90, "swing"] }, ms);
    else this.track.delay(ms);
    return this;
  }
  delay(ms: number) {
    this.track.delay(ms);
    return this;
  }
}

/** Showdown's `BattleScene`, as far as the animation tables use it. Records; `play` draws. */
export class FxScene {
  effects: Effect[] = [];
  sprites: FxSprite[] = [];
  /** Screen-wide backgrounds (a flash, the weather picture): CSS background + timeline. */
  backgrounds: { bg: string; track: Track }[] = [];
  /** The backdrop's shake (Showdown's `scene.$bg`, Earthquake and co.): `top` = Showdown px from rest, − up. */
  bgShake = new Track({ left: 0, top: 0, width: 0, height: 0, opacity: 1 });
  /** Showdown moves its background picture with jQuery (rest `top: -90`); only `top` matters here. */
  $bg = new BgQueue(this.bgShake);
  timeOffset = 0;
  /** `scene.battle.mySide` (one move reads where your side stands). */
  battle = { mySide: { x: 0, y: 0, z: 0 } };
  constructor(
    readonly layout: Layout,
    readonly lookup: (name: string) => SpriteData | undefined,
  ) {}

  /** Showdown's `pos`: a scene place → a box on our field (perspective scale 1.5 near, 1.0 far). */
  pos(loc: ScenePos, obj: SpriteData): Box {
    const l = { x: 0, y: 0, z: 0, scale: 1, opacity: 1, ...loc };
    const xscale = l.xscale || l.xscale === 0 ? l.xscale : l.scale;
    const yscale = l.yscale || l.yscale === 0 ? l.yscale : l.scale;
    const { near, far, k } = this.layout;
    const kPos = this.layout.kPos ?? k;
    let scale = 1.5 - 0.5 * (l.z / 200);
    if (scale < 0.1) scale = 0.1;
    const f = l.z / 200;
    const cx = near.x + (far.x - near.x) * f + l.x * scale * kPos;
    const cy = near.y + (far.y - near.y) * f - l.y * scale * kPos;
    const width = obj.w * scale * xscale * k;
    const height = obj.h * scale * yscale * k;
    const hoffset = (obj.h - (obj.y || 0) * 2) * scale * yscale * k;
    return { left: cx - width / 2, top: cy - hoffset / 2, width, height, opacity: l.opacity };
  }

  /** Showdown's `posT`: the target box with its easings (`ballistic`: an arc up or down, …). */
  posT(loc: ScenePos, obj: SpriteData, transition?: string, oldLoc?: ScenePos): Target {
    const pos = this.pos(loc, obj);
    const old = oldLoc ? this.pos(oldLoc, obj) : null;
    const map: Record<Prop, Easing> = { left: "linear", top: "linear", width: "linear", height: "linear", opacity: "linear" };
    const up = old ? pos.top < old.top : false;
    if (transition === "ballistic") map.top = up ? "ballisticUp" : "ballisticDown";
    if (transition === "ballisticUnder") map.top = up ? "ballisticDown" : "ballisticUp";
    if (transition === "ballistic2") map.top = up ? "quadUp" : "quadDown";
    if (transition === "ballistic2Back") map.top = (loc.z ?? 0) > 0 ? "quadUp" : "quadDown";
    if (transition === "ballistic2Under") map.top = up ? "quadDown" : "quadUp";
    if (transition === "swing") map.left = map.top = map.width = map.height = "swing";
    if (transition === "accel") map.left = map.top = map.width = map.height = "quadDown";
    if (transition === "decel") map.left = map.top = map.width = map.height = "quadUp";
    return Object.fromEntries(PROPS.map((p) => [p, [pos[p], map[p]]])) as Target;
  }

  showEffect(effect: string | SpriteData, start: ScenePos, end: ScenePos, transition: string, after?: string) {
    const sp = typeof effect === "string" ? this.lookup(effect) : effect;
    const track = new Track({ left: 0, top: 0, width: 0, height: 0, opacity: 0 });
    const out: Effect = { sp: sp ?? { w: 0, h: 0 }, track };
    if (sp?.url) this.effects.push(out);
    return this.animateEffect(out, sp ?? { w: 0, h: 0 }, start, end, transition, after);
  }

  /** Showdown's `animateEffect` (also used to move an effect `showEffect` gave back again). */
  animateEffect(target: Effect, effect: string | SpriteData, start: ScenePos, end: ScenePos, transition: string, after?: string) {
    const sp = typeof effect === "string" ? (this.lookup(effect) ?? { w: 0, h: 0 }) : effect;
    const s = { ...start };
    let e = { ...end };
    if (!s.time) s.time = 0;
    if (!e.time) e.time = s.time + 500;
    s.time += this.timeOffset;
    e.time += this.timeOffset;
    if (!e.scale && e.scale !== 0 && s.scale) e.scale = s.scale;
    if (!e.xscale && e.xscale !== 0 && s.xscale) e.xscale = s.xscale;
    if (!e.yscale && e.yscale !== 0 && s.yscale) e.yscale = s.yscale;
    e = { ...s, ...e };
    const startpos = this.pos(s, sp);
    const endpos = this.posT(e, sp, transition, s);
    const track = target.track;
    const queued = track.segments.length > 0 || track.cursor > 0;
    if (s.time) {
      // jQuery: .css({...startpos, opacity: 0}).delay(start.time).animate({ opacity }, 1)
      track.set({ ...startpos, opacity: 0 });
      track.delay(s.time);
      track.animate({ opacity: [startpos.opacity, "linear"] }, 1);
    } else if (queued) {
      track.animate(Object.fromEntries(PROPS.map((p) => [p, [startpos[p], "linear"]])) as Target, 0);
    } else {
      track.set(startpos);
    }
    track.animate(endpos, (e.time ?? 0) - s.time);
    if (after === "fade") track.animate({ opacity: [0, "linear"] }, 100);
    if (after === "explode") {
      if (e.scale) e.scale *= 3;
      if (e.xscale) e.xscale *= 3;
      if (e.yscale) e.yscale *= 3;
      e.opacity = 0;
      const p = this.pos(e, sp);
      track.animate(Object.fromEntries(PROPS.map((k) => [k, [p[k], "linear"]])) as Target, 200);
    }
    return target;
  }

  backgroundEffect(bg: string, duration: number, opacity = 1, delay = 0) {
    const track = new Track({ left: 0, top: 0, width: 0, height: 0, opacity: 0 });
    track.delay(delay);
    track.animate({ opacity: [opacity, "swing"] }, 250);
    track.delay(duration - 250);
    track.animate({ opacity: [0, "swing"] }, 250);
    this.backgrounds.push({ bg, track });
  }

  wait(time: number) {
    this.timeOffset += time;
  }

  /** How long everything takes, in ms. */
  get duration() {
    const ends = [this.bgShake.end, ...this.effects.map((e) => e.track.end), ...this.backgrounds.map((b) => b.track.end), ...this.sprites.map((s) => s.track?.end ?? 0)];
    return Math.max(0, ...ends);
  }
}
