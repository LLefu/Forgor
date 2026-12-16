import type { AnimStep } from "../log";
import { BattleMoveAnims } from "./showdown-moves";
import { BattleEffects, BattleOtherAnims, BattleStatusAnims } from "./showdown-other";
import { FxScene, FxSprite, SHOWDOWN_GAP, type AnimData, type AnimTable, type Box, type Layout, type SpriteData } from "./scene";
import { allFx } from "./fx";
import { aliasTarget, ForgorEffects, ForgorMoveAnims, ForgorOtherAnims } from "./custom";

/**
 * Plays Showdown's animations on our battle field. The battle screen gives the elements
 * (`Stage`); a step's animation function runs on an `FxScene` (which only records), then every
 * effect, background and creature movement is sampled and played with the Web Animations API.
 */

/** What the battle screen hands over. Everything is inside `arena`, which may be zoomed (CSS zoom). */
export interface Stage {
  arena: HTMLElement;
  /** Above the creatures (effects). */
  front: HTMLElement;
  /** Over the backdrop, under the creatures (screen flashes, weather pictures). */
  back: HTMLElement;
  /** The backdrop (sky and ground), which Earthquake and co. shake. */
  backdrop?: HTMLElement | null;
  /** A creature's box (its size and place) and the element inside it that the animation moves. */
  near: { box: HTMLElement; mover: HTMLElement } | null;
  far: { box: HTMLElement; mover: HTMLElement } | null;
}

/** Longest an animation may take (a broken one never holds the battle up). */
const MAX_MS = 6000;
/** Sampling step of the timelines, ms (jQuery runs at about this rate). */
const STEP_MS = 16;
/** Showdown's creature pictures are 96 px; at scale 1.5 near and 1.0 far. */
const SPRITE_PX = 96;

const ID = /^[a-z0-9]{1,40}$/;
const own = (table: AnimTable, id: string): AnimData | undefined => (ID.test(id) && Object.hasOwn(table, id) ? table[id] : undefined);

/**
 * The animation function for a step, or null when there is none. Showdown's own first, then
 * Forgor's (custom.ts); a move without either plays Tackle's, like Showdown.
 */
export function animFor(step: AnimStep): ((scene: FxScene, args: FxSprite[]) => void) | null {
  const move = () => own(BattleMoveAnims, step.id) ?? own(ForgorMoveAnims, step.id) ?? (ID.test(step.id) ? aliasTarget(step.id) : undefined);
  if (step.kind === "move") return (move() ?? BattleMoveAnims.tackle).anim;
  if (step.kind === "prepare") return move()?.prepareAnim ?? null;
  if (step.kind === "residual") return move()?.residualAnim ?? null;
  if (step.kind === "other") return (own(BattleOtherAnims, step.id) ?? own(ForgorOtherAnims, step.id))?.anim ?? null;
  if (step.kind === "status") return own(BattleStatusAnims, step.id)?.anim ?? null;
  return null;
}

/** Where `el` is inside `arena`, in the arena's own (unzoomed) px. */
function boxIn(arena: HTMLElement, el: HTMLElement) {
  const a = arena.getBoundingClientRect();
  const b = el.getBoundingClientRect();
  const k = a.width / (arena.offsetWidth || a.width) || 1;
  return { x: (b.left - a.left) / k, y: (b.top - a.top) / k, w: b.width / k, h: b.height / k };
}

/** The field's layout for Showdown's scene space: each creature's centre and size. */
export function layoutOf(stage: Stage): Layout {
  const field = boxIn(stage.arena, stage.arena);
  const place = (part: Stage["near"], fallback: { x: number; y: number; w: number; h: number }) => {
    if (!part) return fallback;
    const b = boxIn(stage.arena, part.box);
    return { x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h };
  };
  const near = place(stage.near, { x: field.w * 0.27, y: field.h * 0.7, w: field.h * 0.68, h: field.h * 0.68 });
  const far = place(stage.far, { x: field.w * 0.73, y: field.h * 0.4, w: field.h * 0.5, h: field.h * 0.5 });
  const k = (near.h / (SPRITE_PX * 1.5) + far.h / SPRITE_PX) / 2;
  const kPos = Math.hypot(far.x - near.x, far.y - near.y) / SHOWDOWN_GAP || k;
  return { near, far, k, kPos };
}

/** A creature's picture as Showdown's sprite data (afterimages use it). */
function spriteData(part: Stage["near"]): SpriteData {
  const img = part?.mover.querySelector("img");
  return { url: img?.currentSrc || img?.src || "", w: img?.naturalWidth || SPRITE_PX, h: img?.naturalHeight || SPRITE_PX };
}

/** Runs a step's animation function on a fresh scene: the record of what to draw. */
export function record(step: AnimStep, layout: Layout, sprites: { near: SpriteData; far: SpriteData }): FxScene | null {
  const fn = animFor(step);
  if (!fn) return null;
  const scene = new FxScene(layout, (name) => (Object.hasOwn(BattleEffects, name) ? BattleEffects[name] : Object.hasOwn(ForgorEffects, name) ? ForgorEffects[name] : undefined));
  const sideOf = (s: "p1" | "p2") => (s === "p1" ? "near" : "far") as "near" | "far";
  const from = sideOf(step.from);
  const to = step.to ? sideOf(step.to) : from;
  // The same two creatures, whoever acts; a missed target is a stand-in beside it (nothing drawn).
  const near = new FxSprite(scene, "near", sprites.near);
  const far = new FxSprite(scene, "far", sprites.far);
  const byside = { near, far };
  const attacker = byside[from];
  const defender = step.miss && to !== from ? new FxSprite(scene, to, sprites[to], { missed: true }) : byside[to];
  fn(scene, [attacker, defender]);
  return scene;
}

/** A timeline sampled into keyframes (`toFrame` turns a box into CSS). */
function frames(track: { at(t: number): Box }, duration: number, toFrame: (b: Box) => Keyframe): Keyframe[] {
  const out: Keyframe[] = [];
  for (let t = 0; t < duration; t += STEP_MS) out.push({ ...toFrame(track.at(t)), offset: t / duration });
  out.push({ ...toFrame(track.at(duration)), offset: 1 });
  return out;
}

/** Plays a recorded scene on the stage. */
export function draw(scene: FxScene, stage: Stage): { done: Promise<void>; stop: () => void } {
  const duration = Math.min(MAX_MS, scene.duration);
  if (duration <= 0) return { done: Promise.resolve(), stop: () => {} };
  const doc = stage.front.ownerDocument;
  const made: HTMLElement[] = [];
  const anims: Animation[] = [];
  const k = scene.layout.k;
  for (const { sp, track } of scene.effects) {
    if (!sp.url) continue;
    const img = doc.createElement("img");
    img.src = sp.url;
    img.alt = "";
    img.draggable = false;
    const w0 = Math.max(1, sp.w * k);
    const h0 = Math.max(1, sp.h * k);
    img.style.cssText = `position:absolute;left:0;top:0;width:${w0}px;height:${h0}px;transform-origin:0 0;opacity:0;pointer-events:none;max-width:none;image-rendering:pixelated;`;
    stage.front.appendChild(img);
    made.push(img);
    anims.push(
      img.animate(
        frames(track, duration, (b) => ({ transform: `translate(${b.left}px,${b.top}px) scale(${b.width / w0},${b.height / h0})`, opacity: Math.max(0, Math.min(1, b.opacity)) })),
        { duration, easing: "linear", fill: "forwards" },
      ),
    );
  }
  for (const { bg, track } of scene.backgrounds) {
    const div = doc.createElement("div");
    div.style.cssText = "position:absolute;inset:0;opacity:0;pointer-events:none;background-size:cover;background-position:center";
    div.style.background = bg;
    div.style.backgroundSize = "cover";
    div.style.backgroundPosition = "center";
    div.style.imageRendering = "pixelated";
    stage.back.appendChild(div);
    made.push(div);
    anims.push(div.animate(frames(track, duration, (b) => ({ opacity: Math.max(0, Math.min(1, b.opacity)) })), { duration, easing: "linear", fill: "forwards" }));
  }
  const shake = scene.bgShake;
  if (stage.backdrop && shake.segments.length) {
    // Up and down by Showdown px; grown just enough that no edge shows while it's moved.
    const h = Math.max(1, stage.backdrop.offsetHeight);
    anims.push(
      stage.backdrop.animate(
        frames(shake, duration, (b) => {
          const dy = b.top * (scene.layout.kPos ?? k);
          return { transform: `translateY(${dy}px) scale(${1 + (2 * Math.abs(dy)) / h})` };
        }),
        { duration, easing: "linear" },
      ),
    );
  }
  for (const sprite of scene.sprites) {
    const track = sprite.track;
    const part = sprite.isFrontSprite ? stage.far : stage.near;
    if (!track || !track.segments.length || !part) continue;
    const rest = track.initial;
    const rx = rest.left + rest.width / 2;
    const ry = rest.top + rest.height / 2;
    anims.push(
      part.mover.animate(
        frames(track, duration, (b) => ({
          transform: `translate(${b.left + b.width / 2 - rx}px,${b.top + b.height / 2 - ry}px) scale(${rest.width ? b.width / rest.width : 1},${rest.height ? b.height / rest.height : 1})`,
          opacity: Math.max(0, Math.min(1, b.opacity)),
        })),
        { duration, easing: "linear" },
      ),
    );
  }
  let finish!: () => void;
  const done = new Promise<void>((r) => (finish = r));
  let over = false;
  const stop = () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    for (const a of anims) a.cancel();
    for (const el of made) el.remove();
    finish();
  };
  const timer = setTimeout(stop, duration + 30);
  return { done, stop };
}

/** Plays a step on the stage: records, then draws. Any error in an animation only skips it. */
export function playStep(step: AnimStep, stage: Stage): { done: Promise<void>; stop: () => void } {
  try {
    const scene = record(step, layoutOf(stage), { near: spriteData(stage.near), far: spriteData(stage.far) });
    if (scene) return draw(scene, stage);
  } catch (e) {
    console.warn("Creatures: animation failed", step, e);
  }
  return { done: Promise.resolve(), stop: () => {} };
}

let preloaded = false;
/** Fetches every effect picture once, so the first use doesn't flicker in. */
export function preloadFx() {
  if (preloaded || typeof Image === "undefined") return;
  preloaded = true;
  for (const url of allFx()) {
    const img = new Image();
    img.src = url;
  }
}
