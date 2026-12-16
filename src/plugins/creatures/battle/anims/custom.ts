/**
 * Forgor's own animations, for what Showdown's tables have none of: moves it never drew (they'd
 * otherwise play Tackle's), stat changes (Showdown only shows a label), damage from the weather and
 * hazards, a substitute coming and going, Transform. Written in Showdown's animation language
 * (scene.ts) with Forgor's own pictures (fx/, scripts/creatures-fx.mjs).
 */

import type { AnimTable, FxScene, FxSprite, SpriteData } from "./scene";
import { BattleMoveAnims } from "./showdown-moves";
import { BattleOtherAnims } from "./showdown-other";
import { fx } from "./fx";

/** Forgor's own effect pictures, beside Showdown's `BattleEffects` (sizes in Showdown's px). */
export const ForgorEffects: Record<string, SpriteData> = {
  statup: { url: fx("statup.png"), w: 28, h: 36 },
  statdown: { url: fx("statdown.png"), w: 28, h: 36 },
};

/**
 * Moves Showdown never drew, played as one of its own like them. LGPE's partner moves and the
 * G-Max moves can't come up in Gen 9 battles, but an API may still list them.
 */
export const MOVE_ALIASES: Record<string, string> = {
  nihillight: "prismaticlaser",
  soulstealing7starstrike: "spectralthief",
  // LGPE
  baddybad: "darkpulse",
  bouncybubble: "bubblebeam",
  buzzybuzz: "thunderbolt",
  freezyfrost: "icebeam",
  glitzyglow: "psychic",
  sparklyswirl: "dazzlinggleam",
  splishysplash: "surf",
  floatyfall: "bounce",
  sappyseed: "leechseed",
  sizzlyslide: "flareblitz",
  pikapapow: "thunderbolt",
  veeveevolley: "doubleedge",
  zippyzap: "extremespeed",
  // G-Max
  gmaxchistrike: "closecombat",
  gmaxfoamburst: "hydropump",
  gmaxgoldrush: "payday",
  gmaxmeltdown: "flashcannon",
  gmaxstonesurge: "stoneedge",
  gmaxstunshock: "discharge",
  gmaxsweetness: "solarbeam",
  gmaxtartness: "solarbeam",
  gmaxterror: "shadowball",
  gmaxvolcalith: "stoneedge",
  gmaxvoltcrash: "thunder",
  gmaxwildfire: "fireblast",
  gmaxwindrage: "hurricane",
};

/** A creature shaken from side to side (`at` ms in), as a hit lands. */
function shake(target: FxSprite, at: number, times = 2, by = 8) {
  target.delay(at);
  for (let i = 0; i < times; i++) {
    target.anim({ x: target.x - by, time: 60 });
    target.anim({ x: target.x + by, time: 60 });
  }
  target.anim({ x: target.x, time: 60 });
}

/** A charge at the target and back (Showdown's contact attack); the target is hit `hit` ms after its own last move. */
function lunge(attacker: FxSprite, defender: FxSprite, start: number, hit = start + 380) {
  attacker.delay(start);
  attacker.anim({ x: defender.x, y: defender.y + 60, z: defender.behind(-30), time: 300 }, "ballistic");
  attacker.anim({ x: defender.x, y: defender.y + 5, z: defender.z, time: 90 });
  attacker.anim({ time: 380 }, "ballistic2Back");
  defender.delay(hit);
  defender.anim({ z: defender.behind(20), time: 90 }, "swing");
  defender.anim({ time: 260 }, "swing");
}

export const ForgorMoveAnims: AnimTable = {
  // Fairy sound: rings of sound, then hearts flying at the target, a pink burst.
  alluringvoice: {
    anim(scene, [attacker, defender]) {
      BattleOtherAnims.sound.anim(scene, [attacker, defender]);
      [-30, 0, 30].forEach((dx, i) => {
        scene.showEffect(
          "heart",
          { x: attacker.x, y: attacker.y + 10, z: attacker.z, scale: 0.6, opacity: 1, time: 150 + i * 110 },
          { x: defender.x + dx, y: defender.y + 15 - i * 10, z: defender.z, scale: 1, opacity: 0.8, time: 600 + i * 110 },
          "decel",
          "fade",
        );
      });
      scene.showEffect("mistball", { x: defender.x, y: defender.y, z: defender.z, scale: 0.2, opacity: 0.8, time: 650 }, { scale: 1.3, opacity: 0, time: 1000 }, "decel");
      shake(defender, 650);
    },
  },
  // A psychic shield around itself, then a charge with it.
  psyshieldbash: {
    anim(scene, [attacker, defender]) {
      scene.showEffect("purplewisp", { x: attacker.x, y: attacker.y, z: attacker.z, scale: 0.3, opacity: 0.2 }, { scale: 1.1, opacity: 0.7, time: 300 }, "decel", "fade");
      scene.showEffect("mistball", { x: attacker.x, y: attacker.y, z: attacker.z, scale: 0.5, opacity: 0.6, time: 100 }, { scale: 1, opacity: 0, time: 400 }, "decel");
      lunge(attacker, defender, 300);
      scene.showEffect("purplewisp", { x: defender.x, y: defender.y, z: defender.z, scale: 0.3, opacity: 0.8, time: 690 }, { scale: 1.4, opacity: 0, time: 1000 }, "decel");
      scene.showEffect("impact", { x: defender.x, y: defender.y, z: defender.z, scale: 0.5, opacity: 1, time: 690 }, { scale: 0.9, opacity: 0, time: 900 }, "linear");
    },
  },
  // A shell thrown in an arc, bursting into poison on the target.
  shellsidearm: {
    anim(scene, [attacker, defender]) {
      scene.showEffect("shell", { x: attacker.x, y: attacker.y, z: attacker.z, scale: 0.4, opacity: 1 }, { x: defender.x, y: defender.y, z: defender.z, scale: 0.6, opacity: 1, time: 450 }, "ballistic", "fade");
      scene.showEffect("purplewisp", { x: defender.x, y: defender.y, z: defender.z, scale: 0.3, opacity: 0.9, time: 450 }, { scale: 1.3, opacity: 0, time: 850 }, "decel");
      scene.showEffect("purplewisp", { x: defender.x + 25, y: defender.y + 15, z: defender.z, scale: 0.2, opacity: 0.7, time: 550 }, { x: defender.x + 45, y: defender.y + 40, scale: 0.8, opacity: 0, time: 950 }, "decel");
      scene.showEffect("purplewisp", { x: defender.x - 25, y: defender.y + 10, z: defender.z, scale: 0.2, opacity: 0.7, time: 600 }, { x: defender.x - 45, y: defender.y + 35, scale: 0.8, opacity: 0, time: 1000 }, "decel");
      shake(defender, 450);
    },
  },
  // A protecting web spun in front of itself.
  silktrap: {
    anim(scene, [attacker, defender]) {
      BattleOtherAnims.selfstatus.anim(scene, [attacker, defender]);
      scene.showEffect("web", { x: attacker.x, y: attacker.y, z: attacker.behind(-20), scale: 0.2, opacity: 0.9 }, { scale: 0.9, opacity: 0.9, time: 350 }, "decel");
      scene.showEffect("web", { x: attacker.x, y: attacker.y, z: attacker.behind(-20), scale: 0.9, opacity: 0.9, time: 650 }, { opacity: 0, time: 950 }, "linear");
    },
  },
  // Two metal strikes, one after the other.
  doubleironbash: {
    anim(scene, [attacker, defender]) {
      lunge(attacker, defender, 0);
      lunge(attacker, defender, 0, 430);
      for (const at of [390, 1160]) {
        scene.showEffect("gear", { x: defender.x, y: defender.y, z: defender.z, scale: 0.2, opacity: 1, time: at }, { scale: 0.7, opacity: 0, time: at + 300 }, "decel");
        scene.showEffect("fist", { x: defender.x, y: defender.y + 10, z: defender.behind(-15), scale: 0.6, opacity: 1, time: at }, { scale: 1, opacity: 0, time: at + 250 }, "linear");
        scene.showEffect("impact", { x: defender.x, y: defender.y, z: defender.z, scale: 0.4, opacity: 1, time: at }, { scale: 0.8, opacity: 0, time: at + 220 }, "linear");
      }
    },
  },
};

/** Arrows rising (up) or sinking (down) around a creature, and a coloured glow on it. */
function statChange(up: boolean) {
  return (scene: FxScene, [attacker]: FxSprite[]) => {
    const pic = up ? "statup" : "statdown";
    const glowPic = up ? "flareball" : "waterwisp";
    scene.showEffect(glowPic, { x: attacker.x, y: attacker.y, z: attacker.z, scale: 0.6, opacity: 0.25 }, { scale: 1.1, opacity: 0, time: 700 }, "decel");
    [-45, -15, 15, 45, -30, 30].forEach((dx, i) => {
      const t = i * 90;
      const y0 = up ? attacker.y - 50 + (i % 2) * 15 : attacker.y + 50 - (i % 2) * 15;
      scene.showEffect(pic, { x: attacker.x + dx, y: y0, z: attacker.z, scale: 0.9, opacity: 1, time: t }, { y: y0 + (up ? 70 : -70), opacity: 0, time: t + 550 }, up ? "decel" : "accel");
    });
  };
}

/** A puff of smoke where the creature stands (a substitute put in or gone). */
function puff(scene: FxScene, at: FxSprite) {
  for (const [dx, dy, t] of [[0, 0, 0], [-30, 10, 60], [30, 5, 90], [0, 30, 120]]) {
    scene.showEffect("wisp", { x: at.x + dx, y: at.y + dy - 20, z: at.z, scale: 0.2, opacity: 0.9, time: t }, { x: at.x + dx * 2, y: at.y + dy, scale: 1, opacity: 0, time: t + 450 }, "decel");
  }
}

export const ForgorOtherAnims: AnimTable = {
  statup: { anim: statChange(true) },
  statdown: { anim: statChange(false) },
  substitute: {
    anim(scene, [attacker]) {
      puff(scene, attacker);
      attacker.anim({ opacity: 0, time: 150 });
      attacker.delay(300);
      attacker.anim({ opacity: 1, time: 1 });
    },
  },
  subfade: {
    anim(scene, [attacker]) {
      puff(scene, attacker);
    },
  },
  // Squeezed thin and grown back as something else (the field step swaps the picture after).
  transform: {
    anim(scene, [attacker]) {
      scene.showEffect("shine", { x: attacker.x, y: attacker.y, z: attacker.z, scale: 0.2, opacity: 0.9 }, { scale: 1, opacity: 0, time: 600 }, "decel");
      attacker.anim({ xscale: 0.1, opacity: 0.6, time: 250 }, "swing");
      attacker.anim({ xscale: 1, opacity: 1, time: 250 }, "swing");
    },
  },
  // Sand blowing through the creature.
  sandhurt: {
    anim(scene, [, defender]) {
      for (let i = 0; i < 3; i++) {
        const t = i * 120;
        scene.showEffect("mudwisp", { x: defender.x - 90, y: defender.y + 20 - i * 20, z: defender.z, scale: 0.3, opacity: 0.8, time: t }, { x: defender.x + 90, y: defender.y + 10 - i * 20, scale: 0.6, opacity: 0, time: t + 450 }, "linear");
      }
      shake(defender, 150);
    },
  },
  // Hailstones coming down on it.
  hailhurt: {
    anim(scene, [, defender]) {
      [-35, 10, 40, -10].forEach((dx, i) => {
        const t = i * 110;
        scene.showEffect("iceball", { x: defender.x + dx + 20, y: defender.y + 110, z: defender.z, scale: 0.12, opacity: 1, time: t }, { x: defender.x + dx, y: defender.y - 10, scale: 0.15, opacity: 0.2, time: t + 300 }, "accel", "explode");
      });
      shake(defender, 300);
    },
  },
  // Pointed stones: rocks dropping onto it from where they floated.
  rockhurt: {
    anim(scene, [, defender]) {
      [[-30, "rock1"], [25, "rock2"], [0, "rock3"]].forEach(([dx, pic], i) => {
        const t = i * 90;
        scene.showEffect(pic as string, { x: defender.x + (dx as number), y: defender.y + 90, z: defender.z, scale: 0.25, opacity: 1, time: t }, { y: defender.y, scale: 0.3, opacity: 0.4, time: t + 280 }, "accel", "explode");
      });
      shake(defender, 300);
    },
  },
  // Spikes jabbing up from the ground: a hop.
  spikehurt: {
    anim(scene, [, defender]) {
      scene.showEffect("caltrop", { x: defender.x, y: defender.y - 60, z: defender.z, scale: 0.2, opacity: 1 }, { y: defender.y - 40, scale: 0.3, opacity: 0, time: 400 }, "decel");
      defender.anim({ y: defender.y + 25, time: 150 }, "decel");
      defender.anim({ y: defender.y, time: 200 }, "accel");
    },
  },
  // Caught in a sticky web.
  webhit: {
    anim(scene, [, defender]) {
      scene.showEffect("web", { x: defender.x, y: defender.y - 10, z: defender.z, scale: 0.3, opacity: 0.9 }, { scale: 0.8, opacity: 0, time: 600 }, "decel");
      shake(defender, 100, 3, 5);
    },
  },
};

/** Throws at load when an alias names an animation Showdown doesn't have (anims.test.ts checks). */
export function aliasTarget(id: string) {
  const to = MOVE_ALIASES[id];
  return to && Object.hasOwn(BattleMoveAnims, to) ? BattleMoveAnims[to] : undefined;
}
