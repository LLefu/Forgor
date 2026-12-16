#!/usr/bin/env node
// Draws the Creatures battle effect pictures (src/plugins/creatures/battle/anims/fx/*.png) as
// pixel art: our own drawings, made by code so they're easy to change and draw again.
//   node scripts/creatures-fx.mjs            all of them
//   node scripts/creatures-fx.mjs wisp moon  only these (file names without .png)
// Each picture is drawn at half of the size Showdown's animations show it (w/h in
// showdown-other.ts' BattleEffects), backgrounds at a quarter of 700 × 500; the battle draws
// them with hard pixels.

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../src/plugins/creatures/battle/anims/fx");

// ---------------------------------------------------------------- PNG

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(w, h, rgba) {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------------------------------------------------------------- picture

class Pic {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = new Array(w * h).fill(null);
  }
  inside(x, y) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }
  get(x, y) {
    return this.inside(x, y) ? this.px[y * this.w + x] : null;
  }
  set(x, y, c) {
    if (this.inside(x, y)) this.px[y * this.w + x] = c;
  }
  each(fn) {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) fn(x, y);
  }
  png() {
    const buf = Buffer.alloc(this.w * this.h * 4);
    this.px.forEach((c, i) => {
      if (!c) return;
      buf[i * 4] = parseInt(c.slice(1, 3), 16);
      buf[i * 4 + 1] = parseInt(c.slice(3, 5), 16);
      buf[i * 4 + 2] = parseInt(c.slice(5, 7), 16);
      buf[i * 4 + 3] = c.length > 7 ? parseInt(c.slice(7, 9), 16) : 255;
    });
    return encodePng(this.w, this.h, buf);
  }
  flipX() {
    const p = new Pic(this.w, this.h);
    this.each((x, y) => p.set(this.w - 1 - x, y, this.get(x, y)));
    return p;
  }
  flipY() {
    const p = new Pic(this.w, this.h);
    this.each((x, y) => p.set(x, this.h - 1 - y, this.get(x, y)));
    return p;
  }
  /** Draws `other` on top (its empty pixels leave this one's). */
  over(other, dx = 0, dy = 0) {
    other.each((x, y) => {
      const c = other.get(x, y);
      if (c) this.set(x + dx, y + dy, c);
    });
    return this;
  }
}

/** A mask from a shape test at pixel centres. */
function maskOf(w, h, test) {
  const m = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) m[y * w + x] = test(x + 0.5, y + 0.5) ? 1 : 0;
  return m;
}

// ---------------------------------------------------------------- shapes (continuous, true = inside)

const circle = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const ellipse = (cx, cy, rx, ry, rot = 0) => {
  const c = Math.cos(rot);
  const s = Math.sin(rot);
  return (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    const u = dx * c + dy * s;
    const v = -dx * s + dy * c;
    return (u / rx) ** 2 + (v / ry) ** 2 <= 1;
  };
};
const poly = (pts) => (x, y) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** A stroke from a to b, radius ra at a to rb at b. */
const taper = (ax, ay, bx, by, ra, rb = ra) => (x, y) => {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
  const px = ax + dx * t;
  const py = ay + dy * t;
  const r = ra + (rb - ra) * t;
  return (x - px) ** 2 + (y - py) ** 2 <= r * r;
};
const roundRect = (x0, y0, x1, y1, r) => (x, y) => {
  const cx = Math.max(x0 + r, Math.min(x1 - r, x));
  const cy = Math.max(y0 + r, Math.min(y1 - r, y));
  return x >= x0 && x <= x1 && y >= y0 && y <= y1 && (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const union = (...fs) => (x, y) => fs.some((f) => f(x, y));
const minus = (a, b) => (x, y) => a(x, y) && !b(x, y);
/** Moves a shape drawn around (0, 0): turned by `ang` (radians, clockwise), scaled, put at (cx, cy). */
const placed = (f, cx, cy, ang = 0, scale = 1) => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return (x, y) => {
    const dx = (x - cx) / scale;
    const dy = (y - cy) / scale;
    return f(dx * c + dy * s, -dx * s + dy * c);
  };
};
/** The same transform for a point in the shape's own frame. */
const place = (px, py, cx, cy, ang = 0, scale = 1) => {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  return [cx + (px * c - py * s) * scale, cy + (px * s + py * c) * scale];
};

// ---------------------------------------------------------------- noise, dither

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function valueNoise(seed, cell) {
  const r = rng(seed);
  const grid = new Map();
  const at = (i, j) => {
    const key = i * 7919 + j;
    if (!grid.has(key)) grid.set(key, r());
    return grid.get(key);
  };
  const smooth = (t) => t * t * (3 - 2 * t);
  return (x, y) => {
    const gx = x / cell;
    const gy = y / cell;
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const fx = smooth(gx - i);
    const fy = smooth(gy - j);
    const a = at(i, j) + (at(i + 1, j) - at(i, j)) * fx;
    const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx;
    return a + (b - a) * fy;
  };
}

const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);
const bayer = (x, y) => BAYER[(y & 3) * 4 + (x & 3)];
/** v in 0..1 → one of n levels, dithered only in a band of width `band` around each step. */
function level(v, n, x, y, band = 0.35) {
  const p = Math.max(0, Math.min(1, v)) * (n - 1);
  let i = Math.floor(p);
  const f = p - i;
  const g = band <= 0 ? (f >= 0.5 ? 1 : 0) : Math.max(0, Math.min(1, (f - 0.5) / band + 0.5));
  if (i < n - 1 && g > bayer(x, y)) i++;
  return i;
}

// ---------------------------------------------------------------- shading

/** Distance from each inside pixel to the nearest outside one (chamfer). */
function distanceIn(mask, w, h) {
  const d = new Float32Array(w * h);
  const BIG = 1e6;
  for (let i = 0; i < w * h; i++) d[i] = mask[i] ? BIG : 0;
  const at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : d[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x - 1, y) + 1, at(x, y - 1) + 1, at(x - 1, y - 1) + 1.414, at(x + 1, y - 1) + 1.414);
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], at(x + 1, y) + 1, at(x, y + 1) + 1, at(x + 1, y + 1) + 1.414, at(x - 1, y + 1) + 1.414);
    }
  return d;
}

const LIGHT = (() => {
  const v = [-0.55, -0.7, 0.45];
  const l = Math.hypot(...v);
  return v.map((c) => c / l);
})();

/**
 * Fills a mask with a ramp (dark → light), lit from the top left like a pillow: `dome` is how far
 * in from the edge the rise goes, `bumps` adds noise to the surface.
 */
function shade(pic, mask, ramp, opts = {}) {
  const { dome = 4, bumps = 0, seed = 1, cell = 3, gain = 1.1, bias = 0, band = 0.3, height } = opts;
  const { w, h } = pic;
  const d = distanceIn(mask, w, h);
  const noise = bumps ? valueNoise(seed, cell) : null;
  const hgt = new Float32Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      if (height) {
        hgt[i] = height(x + 0.5, y + 0.5, d[i]);
        continue;
      }
      const s = Math.min(d[i], dome) / dome;
      hgt[i] = Math.sqrt(1 - (1 - s) ** 2) * dome + (noise ? (noise(x, y) - 0.5) * bumps : 0);
    }
  const H = (x, y) => (x < 0 || y < 0 || x >= w || y >= h || !mask[y * w + x] ? 0 : hgt[y * w + x]);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      const gx = (H(x + 1, y) - H(x - 1, y)) / 2;
      const gy = (H(x, y + 1) - H(x, y - 1)) / 2;
      const n = [-gx, -gy, 1];
      const l = Math.hypot(...n);
      const lam = (n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2]) / l;
      const v = 0.5 + (lam - LIGHT[2]) * gain + bias;
      pic.set(x, y, ramp[level(v, ramp.length, x, y, band)]);
    }
}

/** One colour around everything drawn (4 neighbours; with `corners`, 8). */
function outline(pic, color, corners = false) {
  const add = [];
  pic.each((x, y) => {
    if (pic.get(x, y)) return;
    const n = [pic.get(x - 1, y), pic.get(x + 1, y), pic.get(x, y - 1), pic.get(x, y + 1)];
    if (corners) n.push(pic.get(x - 1, y - 1), pic.get(x + 1, y - 1), pic.get(x - 1, y + 1), pic.get(x + 1, y + 1));
    if (n.some(Boolean)) add.push([x, y]);
  });
  for (const [x, y] of add) pic.set(x, y, color);
  return pic;
}

/** Lines between parts: a pixel whose right or lower neighbour belongs to another part. */
function partLines(pic, label, color, pairs) {
  const { w, h } = pic;
  const ok = (a, b) => a !== b && a >= 0 && b >= 0 && (!pairs || pairs.some(([p, q]) => (p === a && q === b) || (p === b && q === a)));
  const set = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = label[y * w + x];
      if (a < 0) continue;
      const r = x + 1 < w ? label[y * w + x + 1] : -1;
      const b = y + 1 < h ? label[(y + 1) * w + x] : -1;
      if (ok(a, r) || ok(a, b)) set.push([x, y]);
    }
  for (const [x, y] of set) pic.set(x, y, color);
}

/** Labels each pixel by the first part (shape) holding it, -1 for none. */
function labelOf(w, h, parts) {
  const label = new Int8Array(w * h).fill(-1);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = parts.findIndex((f) => f(x + 0.5, y + 0.5));
      label[y * w + x] = i;
    }
  return label;
}

/** A filled shape, shaded and outlined. */
function solid(w, h, shape, ramp, line, opts) {
  const pic = new Pic(w, h);
  shade(pic, maskOf(w, h, shape), ramp, opts);
  if (line) outline(pic, line);
  return pic;
}

/** Draws a line between two points, one pixel wide (Bresenham). */
function line(pic, x0, y0, x1, y1, c) {
  x0 = Math.round(x0);
  y0 = Math.round(y0);
  x1 = Math.round(x1);
  y1 = Math.round(y1);
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    pic.set(x0, y0, c);
    if (x0 === x1 && y0 === y1) break;
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
}

/** A small picture written out as rows of characters, `key` maps each to a colour. */
function bitmap(rows, key) {
  const h = rows.length;
  const w = rows[0].length;
  const pic = new Pic(w, h);
  rows.forEach((row, y) => {
    if (row.length !== w) throw new Error(`row ${y} is ${row.length} wide, not ${w}: ${row}`);
    [...row].forEach((ch, x) => pic.set(x, y, key[ch] ?? null));
  });
  return pic;
}

// ---------------------------------------------------------------- glows and orbs

/** A soft glow as rings of colour (ramp[0] = outermost), dithered into nothing at the edge. */
function glow(w, h, ramp, { r = Math.min(w, h) / 2 - 1, cx = w / 2, cy = h / 2, curve = 1, wobble = 0, seed = 3, band = 0.45, cell = 4 } = {}) {
  const pic = new Pic(w, h);
  const noise = valueNoise(seed, cell);
  const levels = [null, ...ramp];
  pic.each((x, y) => {
    const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) / r;
    let v = (1 - d) ** curve;
    v += (noise(x, y) - 0.5) * wobble;
    if (v <= 0) return;
    pic.set(x, y, levels[level(v, levels.length, x, y, band)]);
  });
  return pic;
}

/**
 * An orb of energy: a halo dithered into nothing, a ball brighter towards the middle (or darker,
 * `hollow`), a highlight at the top left.
 */
function orb({ size = 50, body, halo, line, hollow = false, shine = "#ffffff", r = 16, R = 23.5, deco }) {
  const pic = new Pic(size, size);
  const c = size / 2;
  const haloLevels = [null, ...halo];
  pic.each((x, y) => {
    const dx = x + 0.5 - c;
    const dy = y + 0.5 - c;
    const d = Math.hypot(dx, dy);
    if (d <= r) {
      const rho = d / r;
      const z = Math.sqrt(Math.max(0, 1 - rho * rho));
      const lam = (dx / r) * LIGHT[0] + (dy / r) * LIGHT[1] + z * LIGHT[2];
      const glowT = hollow ? rho ** 1.6 : 1 - rho ** 1.4;
      const v = glowT * 0.75 + (lam * 0.5 + 0.5) * 0.35 - 0.05;
      pic.set(x, y, body[level(v, body.length, x, y, 0.4)]);
    } else if (d <= R) {
      const v = (R - d) / (R - r);
      pic.set(x, y, haloLevels[level(v * 0.999, haloLevels.length, x, y, 0.6)]);
    }
  });
  // A rim between ball and halo, then the highlight.
  if (line)
    pic.each((x, y) => {
      const d = Math.hypot(x + 0.5 - c, y + 0.5 - c);
      if (d > r - 1 && d <= r) pic.set(x, y, line);
    });
  const hl = ellipse(c - r * 0.42, c - r * 0.45, r * 0.26, r * 0.16, -0.7);
  pic.each((x, y) => {
    if (hl(x + 0.5, y + 0.5)) pic.set(x, y, shine);
  });
  deco?.(pic, c);
  return pic;
}

/** A four-point sparkle of `arm` pixels each way. */
function sparkle(pic, x, y, arm, core, edge) {
  pic.set(x, y, core);
  for (let i = 1; i <= arm; i++) {
    const c = i === arm ? edge : core;
    pic.set(x + i, y, c);
    pic.set(x - i, y, c);
    pic.set(x, y + i, c);
    pic.set(x, y - i, c);
  }
}

/** A zigzag from a to b in `steps` pieces, each turned up to `swing` pixels sideways. */
function zigzag(r, ax, ay, bx, by, steps, swing) {
  const pts = [[ax, ay]];
  const nx = -(by - ay);
  const ny = bx - ax;
  const nl = Math.hypot(nx, ny) || 1;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const s = (i % 2 ? 1 : -1) * swing * (0.5 + r() * 0.5);
    pts.push([ax + (bx - ax) * t + (nx / nl) * s, ay + (by - ay) * t + (ny / nl) * s]);
  }
  pts.push([bx, by]);
  return pts;
}

/** Distance from a point to a polyline. */
function distToPath(pts, x, y) {
  let best = Infinity;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x - ax - dx * t, y - ay - dy * t));
  }
  return best;
}

/** Strokes a polyline in rings: colors[0] in the middle, each next one a pixel further out. */
function bolt(pic, pts, colors, core = 0.7) {
  pic.each((x, y) => {
    const d = distToPath(pts, x + 0.5, y + 0.5);
    const i = d <= core ? 0 : Math.ceil(d - core);
    if (i < colors.length && colors[i] && !pic.get(x, y)) pic.set(x, y, colors[i]);
    else if (i < colors.length && colors[i] && i === 0) pic.set(x, y, colors[0]);
  });
}

// ---------------------------------------------------------------- palettes (dark → light)

const STEEL = ["#2b303c", "#565e70", "#8a93a6", "#c3cad7", "#f1f4f9"];
const GLOVE = ["#a2a9bb", "#d5dae5", "#f2f4f8", "#ffffff"];
const GLOVE_LINE = "#1a1b22";
const DARK = ["#2c2e36", "#454853", "#60636f", "#80848f"];
const WHITE_LINE = "#f3f4f8";

// ---------------------------------------------------------------- the pictures

const PICTURES = {};
const def = (name, fn) => (PICTURES[name] = fn);

// Wisps: soft clouds of colour, the most used picture of all. Drawn at full size (not half like
// the rest): animations blow them up the most, and half-size pixels got very blocky.
const wisp = (ramp, seed) => () => glow(100, 100, ramp, { r: 48, curve: 1.1, wobble: 0.12, seed, band: 0.3, cell: 8 });
def("wisp", wisp(["#8e9ab6", "#c4cde0", "#e8edf6", "#ffffff"], 11));
def("purplewisp", wisp(["#4a1f78", "#7a3cb8", "#a868e0", "#d3a6f7"], 12));
def("waterwisp", wisp(["#1a4f9e", "#2f86d8", "#5ec2f4", "#a8e6ff"], 13));
def("mudwisp", wisp(["#3e2614", "#674126", "#8d613a", "#b48a5c"], 14));
def("blackwisp", wisp(["#3a3a46", "#24242c", "#16161c", "#0b0b0f"], 15));

// Orbs.
def("shadowball", () =>
  orb({
    body: ["#120818", "#25102f", "#3d1a52", "#5d2a7e", "#8a4cb4"],
    halo: ["#3d1a52", "#6a3596"],
    hollow: true,
    shine: "#c79cf0",
    deco: (pic, c) => {
      // Two dark swirls across the ball.
      pic.each((x, y) => {
        const dx = x + 0.5 - c;
        const dy = y + 0.5 - c;
        const d = Math.hypot(dx, dy);
        if (d > 13) return;
        const a = Math.atan2(dy, dx);
        if (Math.abs(Math.sin(a * 2 + d * 0.45)) < 0.12 && d > 4) pic.set(x, y, "#0a0410");
      });
    },
  }),
);
def("energyball", () =>
  orb({
    body: ["#1d6b1f", "#2f9a2a", "#55c63b", "#94e86a", "#d8ffb8"],
    halo: ["#2f9a2a", "#6fd94e"],
    deco: (pic) => {
      for (const [x, y] of [[33, 16], [17, 33], [35, 30]]) sparkle(pic, x, y, 1, "#f0ffe0", "#94e86a");
    },
  }),
);
def("electroball", () =>
  orb({
    body: ["#8a6a00", "#c9a400", "#f2d21c", "#fff06a", "#fffbd8"],
    halo: ["#c9a400", "#ffe43b"],
    deco: (pic, c) => {
      const r = rng(21);
      for (const [a, b] of [[-0.6, 2.4], [1.3, 4.1], [2.6, 5.6]]) {
        const pts = zigzag(r, c + Math.cos(a) * 14, c + Math.sin(a) * 14, c + Math.cos(b) * 14, c + Math.sin(b) * 14, 5, 2.4);
        for (let i = 1; i < pts.length; i++) line(pic, ...pts[i - 1], ...pts[i], "#ffffff");
      }
      // Sparks in the halo.
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 + 0.3;
        const pts = zigzag(r, c + Math.cos(a) * 18, c + Math.sin(a) * 18, c + Math.cos(a) * 24, c + Math.sin(a) * 24, 2, 1.5);
        for (let j = 1; j < pts.length; j++) line(pic, ...pts[j - 1], ...pts[j], "#fff06a");
      }
    },
  }),
);
def("mistball", () =>
  orb({
    body: ["#9a2f78", "#c44f9e", "#e67cc0", "#f8b2dc", "#fff0f8"],
    halo: ["#b03f8a", "#ee8fcb"],
    deco: (pic, c) => {
      pic.each((x, y) => {
        const dx = x + 0.5 - c;
        const dy = y + 0.5 - c;
        const d = Math.hypot(dx, dy);
        if (d > 14 || d < 5) return;
        const a = Math.atan2(dy, dx);
        if (Math.sin(a * 3 - d * 0.5) > 0.82) pic.set(x, y, "#ffe0f2");
      });
    },
  }),
);
def("iceball", () =>
  orb({
    body: ["#3a86c4", "#6ab6e8", "#a4dcf8", "#d6f2ff", "#ffffff"],
    halo: ["#5aa8dc", "#a4dcf8"],
    deco: (pic) => {
      sparkle(pic, 31, 31, 3, "#ffffff", "#bfeaff");
      sparkle(pic, 19, 30, 1, "#ffffff", "#bfeaff");
      sparkle(pic, 34, 19, 2, "#ffffff", "#bfeaff");
    },
  }),
);
def("flareball", () => {
  const pic = new Pic(50, 50);
  const noise = valueNoise(31, 3);
  // Flame tongues around the ball.
  pic.each((x, y) => {
    const dx = x + 0.5 - 25;
    const dy = y + 0.5 - 25;
    const d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx);
    const reach = 18 + 6 * Math.max(0, Math.sin(a * 7 + 0.4)) * (0.6 + noise(x, y) * 0.8) - (dy > 0 ? 1.5 : -1.5);
    if (d < reach && d > 15) pic.set(x, y, d > reach - 2.2 ? "#c4291a" : "#f26a1b");
  });
  return pic.over(
    orb({
      body: ["#c4291a", "#f26a1b", "#ffa52e", "#ffd86a", "#fff6c8"],
      halo: [null],
      r: 16,
      R: 16,
    }),
  );
});

// The moon: craters, lit from the top left.
def("moon", () => {
  const W = 50;
  const disc = circle(25, 25, 22);
  const pic = solid(W, W, disc, ["#7b8090", "#a8adba", "#cfd2da", "#ecedf1", "#fbfbfd"], "#3e4250", { dome: 9, gain: 1.2 });
  const craters = [[17, 18, 4.5], [30, 14, 2.6], [31, 30, 5.5], [15, 32, 3], [36, 22, 2], [24, 38, 2.2], [22, 25, 1.6]];
  for (const [cx, cy, r] of craters) {
    pic.each((x, y) => {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (d > r || !disc(x + 0.5, y + 0.5)) return;
      // The crater's floor in shadow at the top left, lit at the bottom right.
      const lit = (x + 0.5 - cx) + (y + 0.5 - cy) > r * 0.55 && d > r - 1.2;
      pic.set(x, y, lit ? "#fbfbfd" : d > r - 1 ? "#8d92a0" : "#b4b8c3");
    });
  }
  return pic;
});

// Flames: a teardrop, tip up, in nested layers.
function flame(ramp, line) {
  const W = 32;
  const shape = (s, lean) => (x, y) => {
    const cx = 16;
    const cy = 21 + (1 - s) * 4.5;
    const r = 9 * s;
    const tip = cy - 19 * s;
    if (y >= cy) return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
    if (y < tip) return false;
    const t = (y - tip) / (cy - tip);
    const half = r * t ** 0.85;
    const bend = lean * Math.sin((1 - t) * Math.PI) * s;
    return Math.abs(x - cx - bend) <= half;
  };
  const layers = [shape(1, 1.8), shape(0.76, 1.2), shape(0.52, 0.6), shape(0.3, 0)];
  const pic = new Pic(W, W);
  pic.each((x, y) => {
    for (let i = layers.length - 1; i >= 0; i--)
      if (layers[i](x + 0.5, y + 0.5)) {
        pic.set(x, y, ramp[i]);
        return;
      }
  });
  // A loose ember by the tip.
  pic.set(20, 4, ramp[1]);
  pic.set(11, 8, ramp[0]);
  return outline(pic, line);
}
def("fireball", () => flame(["#d22b1c", "#f5711e", "#ffc23a", "#fff4bd"], "#5c0f0c"));
def("bluefireball", () => flame(["#2340b8", "#2f8af0", "#74d4ff", "#e8fbff"], "#0c1650"));

// Icicles: a crystal shard from the bottom left to its point at the top right.
function shard(ramp, line) {
  const W = 40;
  const H = 30;
  const [ax, ay] = [4, 25.5];
  const [bx, by] = [37, 3.5];
  const L = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / L;
  const uy = (by - ay) / L;
  const half = (u) => 5.4 * (u < 0.28 ? 0.4 + (0.6 * u) / 0.28 : (1 - u) / 0.72);
  const pic = new Pic(W, H);
  pic.each((x, y) => {
    const px = x + 0.5 - ax;
    const py = y + 0.5 - ay;
    const u = (px * ux + py * uy) / L;
    const v = -px * uy + py * ux; // < 0: the upper-left side
    if (u < 0 || u > 1 || Math.abs(v) > half(u)) return;
    const ridge = Math.abs(v + 0.4) < 0.75;
    const tone = ridge ? 4 : v < 0 ? (Math.abs(v) > half(u) - 1.2 ? 2 : 3) : Math.abs(v) > half(u) - 1.2 ? 0 : 1;
    pic.set(x, y, ramp[tone]);
  });
  outline(pic, line);
  sparkle(pic, 28, 10, 1, "#ffffff", ramp[3]);
  return pic;
}
def("icicle", () => shard(["#2f5fb8", "#5f98e2", "#a6d2fa", "#d6eeff", "#ffffff"], "#152f6a"));
def("icicle-pink", () => shard(["#a8357e", "#d763ad", "#f5a6d6", "#ffd8ef", "#ffffff"], "#561241"));

// Lightning: a zigzag bolt, white-hot in the middle.
def("lightning", () => {
  const pic = new Pic(20, 114);
  const r = rng(41);
  const pts = zigzag(r, 10, 0, 10, 113, 9, 5);
  const branch = zigzag(r, ...pts[4], pts[4][0] + 7, pts[4][1] + 16, 3, 2);
  for (const p of [pts, branch]) bolt(pic, p, ["#ffffff", "#ffe43b", "#f5a40c", "#7a4300"], p === pts ? 0.8 : 0.4);
  return pic;
});

// Rocks.
function boulder(w, h, seed, ramp, line, ragged = 0.18) {
  const r = rng(seed);
  const n = 11;
  const cx = w / 2;
  const cy = h / 2 + 0.5;
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + r() * 0.2;
    const k = 1 - r() * ragged;
    pts.push([cx + Math.cos(a) * (w / 2 - 1.5) * k, cy + Math.sin(a) * (h / 2 - 1.5) * k]);
  }
  const pic = solid(w, h, poly(pts), ramp, null, { dome: 6, bumps: 3, seed, cell: 4, gain: 1.3 });
  // Speckles and a couple of cracks.
  const rs = rng(seed + 9);
  pic.each((x, y) => {
    const c = pic.get(x, y);
    if (!c || rs() > 0.08) return;
    const i = ramp.indexOf(c);
    pic.set(x, y, ramp[Math.max(0, Math.min(ramp.length - 1, i + (rs() < 0.5 ? -1 : 1)))]);
  });
  for (let k = 0; k < 2; k++) {
    const sx = cx + (rs() - 0.5) * w * 0.4;
    const sy = cy + (rs() - 0.3) * h * 0.4;
    const path = zigzag(rs, sx, sy, sx + (rs() - 0.5) * 8, sy + 4 + rs() * 4, 3, 1.2);
    for (let i = 1; i < path.length; i++) line && lineIn(pic, path[i - 1], path[i], ramp[0]);
  }
  return outline(pic, line);
}
function lineIn(pic, [x0, y0], [x1, y1], c) {
  const probe = new Pic(pic.w, pic.h);
  line(probe, x0, y0, x1, y1, c);
  probe.each((x, y) => {
    if (probe.get(x, y) && pic.get(x, y)) pic.set(x, y, c);
  });
}
const GREY = ["#33353e", "#50545f", "#727784", "#9ba0ac", "#c7cbd4"];
def("rock1", () => boulder(32, 40, 51, GREY, "#18191e"));
def("rock2", () => boulder(33, 36, 52, ["#35332f", "#57534b", "#7d786d", "#a6a194", "#d0cbbe"], "#1a1916", 0.3));
def("rock3", () => boulder(33, 36, 53, ["#331f15", "#5a3826", "#80553a", "#a87a55", "#d0a47b"], "#1a0e08"));
def("rocks", () => {
  const pic = new Pic(50, 50);
  const r = rng(54);
  const pebbles = [[14, 20, 4], [27, 13, 3], [36, 24, 4.5], [22, 31, 3.5], [33, 37, 3], [12, 33, 2.5], [25, 22, 2.2]];
  for (const [x, y, s] of pebbles) {
    const w = Math.round(s * 2 + 3);
    const h = Math.round(s * 1.7 + 3);
    pic.over(boulder(w, h, 60 + Math.floor(r() * 100), ["#3d4636", "#5c6a52", "#80907a", "#aab8a0"], "#1e241a", 0.25), Math.round(x - w / 2), Math.round(y - h / 2));
  }
  return pic;
});

// Leaves.
function leaf(w, h, [bx, by], [tx, ty], width, ramp, edge) {
  const L = Math.hypot(tx - bx, ty - by);
  const ux = (tx - bx) / L;
  const uy = (ty - by) / L;
  const pic = new Pic(w, h);
  pic.each((x, y) => {
    const px = x + 0.5 - bx;
    const py = y + 0.5 - by;
    const u = (px * ux + py * uy) / L;
    const v = -px * uy + py * ux;
    if (u < 0.06 || u > 0.92) return;
    const half = width * Math.sin(Math.PI * Math.min(1, u * 1.08)) ** 0.75;
    if (Math.abs(v) > half) return;
    const rib = Math.abs(v) < 0.6 && u > 0.12 && u < 0.88;
    // Veins off the midrib, slanting to the tip.
    const vein = Math.abs(v) > 1 && Math.abs(v) < half - 1.5 && Math.abs(((u * L - Math.abs(v) * 0.9) % 6) - 3) < 0.5;
    pic.set(x, y, rib ? ramp[3] : vein ? (v < 0 ? ramp[3] : ramp[2]) : v < 0 ? (Math.abs(v) > half - 1.3 ? ramp[1] : ramp[2]) : Math.abs(v) > half - 1.3 ? ramp[0] : ramp[1]);
  });
  outline(pic, edge);
  // The stem.
  line(pic, bx - ux * 2.5, by - uy * 2.5, bx, by, edge);
  return pic;
}
// Leaves and petals at full size too: Razor Leaf and Petal Dance blow them up a lot.
def("leaf1", () => leaf(32, 26, [3, 22], [30.5, 3.5], 5.8, ["#2b6326", "#43913a", "#64b84e", "#a3e07a"], "#163b17"));
def("leaf2", () => leaf(40, 26, [3, 15], [38.5, 10], 8.6, ["#6f8c1c", "#9cbd30", "#c3df54", "#eaf8a0"], "#384510"));
def("petal", () => {
  // A cherry petal pointing right, notched at its root.
  const [ax, ay] = [6, 34];
  const [bx, by] = [56, 24];
  const L = Math.hypot(bx - ax, by - ay);
  const shape = (x, y) => {
    const px = x - ax;
    const py = y - ay;
    const u = (px * (bx - ax) + py * (by - ay)) / (L * L);
    const v = (-px * (by - ay) + py * (bx - ax)) / L;
    if (u < 0 || u > 1) return false;
    const half = 16 * (u < 0.35 ? Math.sqrt(1 - ((0.35 - u) / 0.35) ** 2) : ((1 - u) / 0.65) ** 0.9);
    return Math.abs(v) <= half && !(u < 0.13 && Math.abs(v) < 3.6 - u * 16);
  };
  return solid(60, 60, shape, ["#d84f72", "#f47a96", "#ffa4b6", "#ffd0da"], "#6e1a32", { dome: 4 });
});
def("feather", () => {
  const W = 50;
  const H = 19;
  const [ax, ay] = [3, 15.5];
  const [bx, by] = [48, 3.5];
  const L = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / L;
  const uy = (by - ay) / L;
  const pic = new Pic(W, H);
  pic.each((x, y) => {
    const px = x + 0.5 - ax;
    const py = y + 0.5 - ay;
    const u = (px * ux + py * uy) / L;
    const v = -px * uy + py * ux;
    if (u < 0.14 || u > 1) return;
    const half = 6.2 * Math.sin(Math.PI * ((u - 0.14) / 0.86)) ** 0.6 * (v < 0 ? 1 : 0.8);
    if (Math.abs(v) > half) return;
    // Notches between the barbs.
    const along = u * L + Math.abs(v) * 0.9;
    if (Math.abs(v) > half * 0.45 && along % 5.5 < 0.9) return;
    pic.set(x, y, Math.abs(v) < 0.6 ? "#a7afbf" : v < 0 ? (Math.abs(v) > half - 1.2 ? "#ffffff" : "#eef1f7") : "#cdd3df");
  });
  outline(pic, "#4a5164");
  // The bare quill.
  line(pic, ax, ay, ax + ux * L * 0.15, ay + uy * L * 0.15, "#7c8496");
  return pic;
});

// A bone, from the bottom left to the top right.
def("bone", () => {
  const W = 15;
  const shape = union(taper(4.5, 10.5, 10.5, 4.5, 1.5), circle(2.8, 10.2, 1.9), circle(4.8, 12.2, 1.9), circle(10.2, 2.8, 1.9), circle(12.2, 4.8, 1.9));
  return solid(W, W, shape, ["#b9b3a2", "#e3ddcd", "#f8f5ec", "#ffffff"], "#3d382e", { dome: 2 });
});

// Caltrops and metal stars: spikes split into a lit and a shaded face.
function star(w, h, cx, cy, spikes, ramp, line, bump = 0) {
  const pic = new Pic(w, h);
  pic.each((x, y) => {
    const px = x + 0.5 - cx;
    const py = y + 0.5 - cy;
    if (bump && px * px + py * py <= bump * bump) {
      const z = Math.sqrt(Math.max(0, 1 - (px * px + py * py) / (bump * bump)));
      const lam = (px / bump) * LIGHT[0] + (py / bump) * LIGHT[1] + z * LIGHT[2];
      pic.set(x, y, ramp[level(0.5 + (lam - LIGHT[2]) * 1.2, ramp.length, x, y, 0.3)]);
      return;
    }
    for (const { a, len, base } of spikes) {
      const ux = Math.cos(a);
      const uy = Math.sin(a);
      const u = px * ux + py * uy;
      const v = -px * uy + py * ux;
      if (u < 0 || u > len) continue;
      const half = base * (1 - u / len);
      if (Math.abs(v) > half) continue;
      // Which face looks to the light: the one whose side points at the top left.
      const side = v < 0 ? [uy, -ux] : [-uy, ux];
      const lit = side[0] * LIGHT[0] + side[1] * LIGHT[1] > 0;
      const edge = Math.abs(v) < 0.6;
      pic.set(x, y, edge ? ramp[4] : lit ? ramp[3] : ramp[1]);
      return;
    }
  });
  return outline(pic, line);
}
const deg = (d) => (d * Math.PI) / 180;
const caltrop = (ramp, line) => () =>
  star(40, 40, 20, 22, [-90, 150, 30].map((d) => ({ a: deg(d), len: 18, base: 6 })), ramp, line, 4.5);
def("caltrop", caltrop(STEEL, "#16181e"));
def("poisoncaltrop", caltrop(["#2c1038", "#62287f", "#9550bf", "#c88ae6", "#f0d4ff"], "#16061e"));
const GREEN_METAL = ["#0f4a33", "#1f7a52", "#34ad78", "#7ae6b4", "#d8fff0"];
def("greenmetal1", () => star(23, 23, 11.5, 11.5, [-70, 20, 110, 200].map((d) => ({ a: deg(d), len: 10.5, base: 3.6 })), GREEN_METAL, "#062a1c"));
def("greenmetal2", () => star(23, 23, 11.5, 11.5, [-25, 65, 155, 245].map((d) => ({ a: deg(d), len: 10.5, base: 3.6 })), GREEN_METAL, "#062a1c"));

// Fists and feet: dark, with a white edge so they show on any background.
function fistPic(toLocal, w, h) {
  const body = roundRect(4, 8, 24, 21.5, 4);
  const fingers = [0, 1, 2, 3].map((i) => roundRect(4.6 + i * 5, 4.5 - (i === 1 || i === 2 ? 0.8 : 0), 9.6 + i * 5, 15, 2.5));
  const thumb = taper(5.5, 17.6, 16.5, 16.8, 2.9, 2.6);
  const parts = [thumb, ...fingers, body];
  const f = (x, y) => parts.findIndex((p) => p(...toLocal(x, y)));
  const pic = new Pic(w, h);
  const mask = maskOf(w, h, (x, y) => f(x, y) >= 0);
  shade(pic, mask, DARK, { dome: 3, gain: 1.2 });
  const label = new Int8Array(w * h);
  pic.each((x, y) => (label[y * w + x] = f(x + 0.5, y + 0.5)));
  partLines(pic, label, "#121217", [[0, 5], [0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [2, 3], [3, 4]]);
  outline(pic, "#121217");
  return outline(pic, WHITE_LINE);
}
def("fist", () => fistPic((x, y) => [x, y], 28, 25));
// Turned a quarter clockwise: knuckles to the right.
def("fist1", () => fistPic((X, Y) => [Y, 25 - X], 25, 28));
def("foot", () => {
  const W = 25;
  const H = 38;
  const toes = [ellipse(6, 13, 3.3, 4.2, -0.35), ellipse(12.5, 9.5, 3.4, 4.4), ellipse(19, 13, 3.3, 4.2, 0.35)];
  const pad = ellipse(12.5, 27, 8.6, 8.8);
  const parts = [...toes, pad];
  const pic = new Pic(W, H);
  shade(pic, maskOf(W, H, union(...parts)), DARK, { dome: 3, gain: 1.2 });
  outline(pic, "#121217");
  // Claws above the toes.
  for (const [x, y] of [[5, 6], [12, 2], [19, 6]]) {
    pic.set(x, y, WHITE_LINE);
    pic.set(x + 1, y, WHITE_LINE);
    pic.set(x, y + 1, "#b8bcc8");
    pic.set(x + 1, y + 1, "#b8bcc8");
  }
  return outline(pic, WHITE_LINE);
});
def("leftclaw", () => {
  const W = 22;
  const H = 30;
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    pts.push([5 + 13 * t + Math.sin(t * Math.PI) * 2, 4 + 23 * t - Math.sin(t * Math.PI) * 1]);
  }
  const pic = new Pic(W, H);
  pic.each((x, y) => {
    let best = Infinity;
    let at = 0;
    for (let i = 1; i < pts.length; i++) {
      const d = distToPath([pts[i - 1], pts[i]], x + 0.5, y + 0.5);
      if (d < best) [best, at] = [d, (i - 0.5) / (pts.length - 1)];
    }
    const r = 3.6 * (1 - at) + 0.4;
    if (best <= r) pic.set(x, y, best < r - 1.2 && at < 0.8 ? "#3a3c46" : "#1c1d24");
  });
  outline(pic, WHITE_LINE);
  // A jagged white fringe on the outside of the curve.
  pic.each((x, y) => {
    if (pic.get(x, y) !== WHITE_LINE) return;
    if ((x + y) % 4 === 0 && !pic.get(x + 1, y - 1)) pic.set(x + 1, y - 1, WHITE_LINE);
  });
  return outline(pic, "#1c1d24");
});
def("rightclaw", () => PICTURES.leftclaw().flipX());
def("leftslash", () => {
  const pic = new Pic(28, 28);
  pic.each((x, y) => {
    const t = (x + 0.5 + (y + 0.5)) / 56;
    const along = x + 0.5 - (y + 0.5);
    const bend = Math.sin(t * Math.PI) * 3;
    const half = 1.6 * Math.sin(t * Math.PI) ** 0.8;
    const v = along + bend;
    if (t < 0.04 || t > 0.96 || Math.abs(v) > half + 0.3) return;
    pic.set(x, y, v > half - 0.9 ? "#e4e8f2" : "#1d1e26");
  });
  return pic;
});
def("rightslash", () => PICTURES.leftslash().flipX());

// Cartoon gloves: white with black lines.
function hand(w, h, parts, lines, cx, cy, ang, scale) {
  const shapes = parts.map((p) => placed(p, cx, cy, ang, scale));
  const pic = new Pic(w, h);
  shade(pic, maskOf(w, h, union(...shapes)), GLOVE, { dome: 3.5, gain: 1.1 });
  const label = new Int8Array(w * h);
  pic.each((x, y) => (label[y * w + x] = shapes.findIndex((s) => s(x + 0.5, y + 0.5))));
  partLines(pic, label, GLOVE_LINE, lines);
  return outline(pic, GLOVE_LINE);
}
def("leftchop", () => {
  // In its own frame: fingers up, thumb to the left; then turned so the fingers point up and right.
  const fingers = [
    taper(-7.2, -2, -7.2, -14, 2.6),
    taper(-2.4, -2, -2.4, -18, 2.6),
    taper(2.4, -2, 2.4, -17.5, 2.6),
    taper(7.2, -2, 7.2, -13, 2.5),
  ];
  const thumb = taper(-8, 8, -16, -2, 3, 2.7);
  const palm = roundRect(-9.8, -4, 9.8, 15, 5);
  const cuff = roundRect(-10.5, 14, 10.5, 21, 2);
  const parts = [...fingers, thumb, palm, cuff];
  return hand(50, 65, parts, [[0, 1], [1, 2], [2, 3], [4, 5], [5, 6], [4, 6], [0, 5], [1, 5], [2, 5], [3, 5]].map(([a, b]) => [a, b]).filter(([a, b]) => !(b === 5 && a < 4)), 25, 35, deg(28), 1.2);
});
def("rightchop", () => PICTURES.leftchop().flipX());
def("pointer", () => {
  const index = taper(-4.5, -2, -4.5, -19, 2.8);
  const curled = [circle(0.8, -0.5, 3.1), circle(5.4, 0.2, 3.1), circle(9, 2, 2.9)];
  const thumb = taper(-10, 5, -1, 9, 2.8, 2.6);
  const palm = roundRect(-9, -3, 11.5, 14, 5);
  const cuff = roundRect(-9.5, 13, 11.5, 20, 2);
  const parts = [index, thumb, ...curled, palm, cuff];
  return hand(50, 50, parts, [[0, 6], [1, 6], [1, 2], [2, 3], [3, 4], [2, 6], [3, 6], [4, 6], [6, 7], [0, 2], [1, 7]], 24, 27, deg(-8), 1.12);
});

// Jaws.
def("topbite", () => {
  const W = 54;
  const H = 32;
  // The jaw: a thick arch.
  const inner = ellipse(27, 31, 21, 20.5);
  const band = (x, y) => ellipse(27, 30, 26, 29)(x, y) && !inner(x, y);
  // Teeth hang from the arch's inside towards the middle of the mouth; two long fangs.
  const teeth = [];
  for (const [d, len, base] of [[-160, 7, 3], [-138, 12, 3.6], [-116, 8, 3.2], [-90, 8, 3.2], [-64, 8, 3.2], [-42, 12, 3.6], [-20, 7, 3]]) {
    const a = deg(d);
    const bx = 27 + Math.cos(a) * 20.5;
    const by = 31 + Math.sin(a) * 20;
    const dx = 27 - bx;
    const dy = 34 - by;
    const l = Math.hypot(dx, dy);
    const [ux, uy] = [dx / l, dy / l];
    teeth.push(poly([[bx - uy * base - ux * 2, by + ux * base - uy * 2], [bx + ux * len, by + uy * len], [bx + uy * base - ux * 2, by - ux * base - uy * 2]]));
  }
  const shape = (x, y) => y < 30 && (band(x, y) || teeth.some((t) => t(x, y)));
  return solid(W, H, shape, ["#a3aabb", "#d8dde7", "#f4f6fa", "#ffffff"], "#262833", { dome: 2.5 });
});
def("bottombite", () => PICTURES.topbite().flipY());

// A spider's web.
def("web", () => {
  const W = 60;
  const H = 61;
  const cx = 30;
  const cy = 30.5;
  const r = rng(71);
  const spokes = [];
  for (let i = 0; i < 9; i++) spokes.push(deg(i * 40 - 90 + (r() - 0.5) * 12));
  const pic = new Pic(W, H);
  const WEB = "#f2f4fa";
  for (const a of spokes) line(pic, cx, cy, cx + Math.cos(a) * 28, cy + Math.sin(a) * 28.5, WEB);
  for (const rad of [5.5, 11, 17, 23.5]) {
    for (let i = 0; i < spokes.length; i++) {
      const a = spokes[i];
      const b = spokes[(i + 1) % spokes.length];
      const p = [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
      const q = [cx + Math.cos(b) * rad, cy + Math.sin(b) * rad];
      const mid = (a + (b < a ? b + Math.PI * 2 : b)) / 2;
      const m = [cx + Math.cos(mid) * (rad - 1.6), cy + Math.sin(mid) * (rad - 1.6)];
      line(pic, ...p, ...m, WEB);
      line(pic, ...m, ...q, WEB);
    }
  }
  // A shadow to the bottom right, so it shows on light skies.
  const shadow = [];
  pic.each((x, y) => {
    if (pic.get(x, y) && !pic.get(x + 1, y + 1)) shadow.push([x + 1, y + 1]);
  });
  for (const [x, y] of shadow) pic.set(x, y, "#6d7590");
  return pic;
});

// A hit: an X with an empty middle.
def("hitmarker", () => {
  const pic = new Pic(50, 50);
  const arms = [[-1, -1], [1, -1], [-1, 1], [1, 1]].map(([sx, sy]) => taper(25 + sx * 7, 25 + sy * 7, 25 + sx * 21, 25 + sy * 21, 1.5, 1.1));
  pic.each((x, y) => {
    if (arms.some((a) => a(x + 0.5, y + 0.5))) pic.set(x, y, "#ffffff");
  });
  return outline(pic, "#1a1b22");
});

// Small symbols, pixel by pixel.
def("heart", () =>
  bitmap(
    [
      "...............",
      "..ooo.....ooo..",
      ".oLLLo...oMMMo.",
      "oLWLMMo.oMMMMDo",
      "oLWMMMMoMMMMMDo",
      "oLMMMMMMMMMMMDo",
      "oMMMMMMMMMMMDDo",
      ".oMMMMMMMMMMDo.",
      "..oMMMMMMMMDo..",
      "...oMMMMMMDo...",
      "....oMMMMDo....",
      ".....oMMDo.....",
      "......oDo......",
      ".......o.......",
      "...............",
    ],
    { o: "#5a0f33", M: "#f25ea8", L: "#ff9fd0", W: "#ffffff", D: "#c22f7a" },
  ),
);
// The anger mark: four arcs bowing towards the middle.
def("angry", () => {
  const W = 15;
  // Each arc is a quarter ring around a corner, on the side facing the middle.
  const arcs = [[1.6, 1.6, 1, 1], [13.4, 1.6, -1, 1], [1.6, 13.4, 1, -1], [13.4, 13.4, -1, -1]].map(([cx, cy, sx, sy]) => (x, y) => {
    const d = Math.hypot(x - cx, y - cy);
    return d >= 3 && d <= 5.2 && (x - cx) * sx >= -0.2 && (y - cy) * sy >= -0.2;
  });
  return solid(W, W, union(...arcs), ["#a8161f", "#e2323a", "#ff6a5e", "#ffb0a4"], "#4e070c", { dome: 1.2, gain: 1.4 });
});

// A sword, point up.
def("sword", () => {
  const pic = new Pic(24, 50);
  const blade = poly([[12, 1.5], [15.2, 7], [15.2, 33], [8.8, 33], [8.8, 7]]);
  pic.each((x, y) => {
    const px = x + 0.5;
    const py = y + 0.5;
    if (blade(px, py)) pic.set(x, y, Math.abs(px - 12) < 0.6 ? "#eef4ff" : px < 12 ? "#b8cbee" : "#7a90c2");
    else if (py >= 33 && py < 36.5 && px > 3 && px < 21) pic.set(x, y, py < 34.5 ? "#f0cd5a" : "#b8861f");
    else if (py >= 36.5 && py < 45 && px > 10 && px < 14) pic.set(x, y, Math.floor(py) % 3 === 0 ? "#3e2414" : "#7a4a28");
    else if ((px - 12) ** 2 + (py - 46.8) ** 2 <= 2.6 ** 2) pic.set(x, y, py < 46.5 ? "#f0cd5a" : "#b8861f");
  });
  return outline(pic, "#1b1e2c");
});

// An impact: a spiky dark ring.
def("impact", () => {
  const W = 64;
  const H = 60;
  const shape = (x, y) => {
    const dx = x - 32;
    const dy = (y - 30) * 1.07;
    const d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx);
    const saw = Math.abs(((a / (Math.PI * 2)) * 11 + 0.25) % 1 - 0.5) * 2; // 1 at a spike, 0 between
    return d < 19 + 9 * saw ** 1.5 && d > 12.5 + Math.sin(a * 5) * 0.8;
  };
  return solid(W, H, shape, ["#1e1e25", "#33343e", "#4b4c59", "#676978"], "#0c0c10", { dome: 3, gain: 1.4 });
});

// Two glaring eyes: sharp, slanted down towards the middle, a red slit in each.
def("stare", () => {
  const W = 50;
  const H = 18;
  const pic = new Pic(W, H);
  const eye = (x0, x1, outerY, innerY, depth, flip) => (x, y) => {
    let t = (x - x0) / (x1 - x0);
    if (t < 0 || t > 1) return null;
    if (flip) t = 1 - t; // t: 0 at the outer corner, 1 at the inner one
    const top = outerY + (innerY - outerY) * t;
    const bottom = top + depth * Math.sin(Math.PI * t) ** 0.8;
    if (y < top || y > bottom) return null;
    return { t, v: (y - top) / Math.max(0.01, bottom - top) };
  };
  for (const flip of [false, true]) {
    const shape = flip ? eye(28, 47, 3, 9, 7.5, true) : eye(3, 22, 3, 9, 7.5, false);
    // The iris, partly under the lids, with a slit pupil.
    const ix = flip ? 35.6 : 14.4;
    const iy = 10.4;
    pic.each((x, y) => {
      const at = shape(x + 0.5, y + 0.5);
      if (!at) return;
      const dx = x + 0.5 - ix;
      const dy = y + 0.5 - iy;
      const iris = dx * dx + dy * dy <= 3.9 ** 2;
      const slit = Math.abs(dx) < 1.1 * Math.max(0, 1 - (dy / 4.2) ** 2);
      const color = iris ? (slit ? "#3a0008" : dy < -1.5 ? "#ff7a5c" : "#e8202e") : at.v < 0.28 ? "#e1a6ff" : at.v > 0.78 ? "#6d1fb0" : "#a646ee";
      pic.set(x, y, color);
    });
  }
  outline(pic, "#22053a");
  // A glint in each.
  pic.set(12, 8, "#ffffff");
  pic.set(34, 8, "#ffffff");
  return pic;
});

// A sparkle.
def("shine", () => {
  const W = 64;
  const H = 60;
  const pic = new Pic(W, H);
  const at = (A, B, cx = 32, cy = 30) => (x, y) => Math.sqrt(Math.abs(x - cx) / A) + Math.sqrt(Math.abs(y - cy) / B) <= 1;
  const layers = [[at(22, 28), "#8fdcff"], [at(15, 20), "#d4f4ff"], [at(7, 9), "#ffffff"]];
  pic.each((x, y) => {
    for (let i = layers.length - 1; i >= 0; i--)
      if (layers[i][0](x + 0.5, y + 0.5)) {
        pic.set(x, y, layers[i][1]);
        return;
      }
  });
  outline(pic, "#3f9fd6");
  // Little diagonal glints.
  for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (let i = 4; i <= 7; i++) pic.set(32 + sx * i - (sx < 0 ? 1 : 0), 30 + sy * i - (sy < 0 ? 1 : 0), i === 7 ? "#8fdcff" : "#d4f4ff");
  return pic;
});

// A scallop shell, hinge at the bottom.
def("shell", () => {
  const W = 50;
  const H = 46;
  const hx = 25;
  const hy = 41;
  const pic = new Pic(W, H);
  const RIBS = 9;
  const ramp = ["#1d5fae", "#3a8fe0", "#6cbaf6", "#b4e2ff"];
  pic.each((x, y) => {
    const dx = x + 0.5 - hx;
    const dy = y + 0.5 - hy;
    const d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx); // −π (left) … 0 (right) above the hinge
    if (a > -0.2 || a < -Math.PI + 0.2) {
      // The two ears at the hinge.
      if (Math.abs(dx) < 9 && dy > -4 && dy < 3) pic.set(x, y, Math.abs(dx) < 1 ? ramp[0] : ramp[1]);
      return;
    }
    const t = (a + Math.PI - 0.2) / (Math.PI - 0.4); // 0 … 1 left to right
    const rib = t * RIBS;
    const f = rib - Math.floor(rib);
    const R = 35 + 2.2 * Math.sin(f * Math.PI);
    if (d > R) return;
    const groove = f < 0.14 || f > 0.86;
    const lit = 1 - t * 0.6 + (d / R) * 0.25;
    pic.set(x, y, groove ? ramp[0] : ramp[level(lit * 0.9, 4, x, y, 0.3) === 0 ? 1 : level(lit * 0.9, 4, x, y, 0.3)]);
  });
  return outline(pic, "#0b2550");
});

// A gear.
def("gear", () => {
  const shape = (x, y) => {
    const dx = x - 25;
    const dy = y - 25;
    const d = Math.hypot(dx, dy);
    const a = Math.atan2(dy, dx) + Math.PI;
    const tooth = (a / (Math.PI * 2)) * 8 % 1;
    const R = tooth > 0.25 && tooth < 0.75 ? 22 : 17;
    return d <= R && d > 6.5;
  };
  const pic = solid(50, 50, shape, ["#33363f", "#4e525e", "#6d7280", "#9095a3", "#b9bdc8"], "#15161b", { dome: 3, gain: 1.3 });
  // A groove around the hub.
  pic.each((x, y) => {
    const d = Math.hypot(x + 0.5 - 25, y + 0.5 - 25);
    if (d > 10.5 && d < 11.6) pic.set(x, y, "#2a2c34");
    if (d >= 11.6 && d < 12.6 && pic.get(x, y)) pic.set(x, y, "#9095a3");
  });
  return pic;
});

// Confetti of colour in a ring.
def("rainbow", () => {
  const pic = new Pic(64, 64);
  const COLORS = ["#ff4a4a", "#ff9a2e", "#ffe03a", "#5ee04a", "#3ab8ff", "#5a6cff", "#c35aff"];
  const r = rng(81);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2 + r() * 0.2;
    const r0 = 13 + r() * 6;
    const r1 = r0 + 5 + r() * 4;
    const color = COLORS[i % COLORS.length];
    const s = taper(32 + Math.cos(a) * r0, 32 + Math.sin(a) * r0, 32 + Math.cos(a) * r1, 32 + Math.sin(a) * r1, 1.4, 0.9);
    pic.each((x, y) => {
      if (s(x + 0.5, y + 0.5)) pic.set(x, y, color);
    });
  }
  // A light middle on each dash.
  const lights = [];
  pic.each((x, y) => {
    const c = pic.get(x, y);
    if (c && pic.get(x - 1, y) === c && pic.get(x + 1, y) === c && pic.get(x, y - 1) === c && pic.get(x, y + 1) === c) lights.push([x, y]);
  });
  for (const [x, y] of lights) pic.set(x, y, "#ffffff");
  return pic;
});

// ---------------------------------------------------------------- backgrounds (175 × 125)

const BW = 175;
const BH = 125;

/** A vertical gradient in steps, dithered between them. */
function sky(pic, colors, from = 0, to = pic.h) {
  for (let y = from; y < to; y++)
    for (let x = 0; x < pic.w; x++) pic.set(x, y, colors[level((y - from) / Math.max(1, to - from - 1), colors.length, x, y, 0.5)]);
}

def("bg-space", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#06081a", "#0b0f2a", "#141238", "#1c1446"]);
  const n1 = valueNoise(91, 22);
  const n2 = valueNoise(92, 9);
  pic.each((x, y) => {
    const v = n1(x, y) * 0.7 + n2(x, y) * 0.3;
    if (v > 0.62) pic.set(x, y, level((v - 0.62) / 0.3, 3, x, y, 0.6) === 0 ? "#2a1c5e" : level((v - 0.62) / 0.3, 3, x, y, 0.6) === 1 ? "#3e2a7e" : "#5a44a8");
  });
  const r = rng(93);
  for (let i = 0; i < 150; i++) pic.set(Math.floor(r() * BW), Math.floor(r() * BH), r() < 0.7 ? "#9aa6d8" : "#ffffff");
  for (let i = 0; i < 9; i++) sparkle(pic, 4 + Math.floor(r() * (BW - 8)), 4 + Math.floor(r() * (BH - 8)), 1 + Math.floor(r() * 2), "#ffffff", "#9aa6d8");
  return pic;
});

def("weather-sunnyday", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#ffe58a", "#ffd166", "#ffb84d", "#ff9c3c"]);
  // Rays from the sun at the top right.
  const sx = BW - 18;
  const sy = 12;
  pic.each((x, y) => {
    const a = Math.atan2(y + 0.5 - sy, x + 0.5 - sx);
    const ray = Math.sin(a * 14) > 0.35;
    const d = Math.hypot(x + 0.5 - sx, y + 0.5 - sy);
    if (ray && d > 22 && bayer(x, y) < Math.max(0, 0.6 - d / 260)) pic.set(x, y, "#fff3c0");
    if (d < 22) pic.set(x, y, d < 14 ? "#fffbe6" : level((22 - d) / 8, 3, x, y, 0.6) === 2 ? "#fff3c0" : level((22 - d) / 8, 3, x, y, 0.6) === 1 ? "#ffe58a" : pic.get(x, y));
  });
  return pic;
});

def("weather-raindance", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#4d6fa8", "#5b84c2", "#6c98d4", "#7dabe2"]);
  // Clouds along the top.
  const n = valueNoise(101, 10);
  pic.each((x, y) => {
    const v = n(x, 0) * 14 + 6;
    if (y < v) pic.set(x, y, y > v - 2 ? "#3b5786" : "#4a6699");
  });
  const r = rng(102);
  for (let i = 0; i < 140; i++) {
    const x = Math.floor(r() * BW);
    const y = Math.floor(r() * BH);
    line(pic, x, y, x - 2, y + 5, r() < 0.5 ? "#b8d8ff" : "#9cc4f4");
  }
  return pic;
});

def("weather-hail", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#bcdcf0", "#d2e9f7", "#e6f4fb", "#f4fbff"]);
  const n = valueNoise(111, 12);
  pic.each((x, y) => {
    const v = n(x, 0) * 16 + 8;
    if (y < v) pic.set(x, y, y > v - 2 ? "#a7c3d8" : "#f8fcff");
  });
  const r = rng(112);
  for (let i = 0; i < 90; i++) {
    const x = Math.floor(r() * BW);
    const y = 12 + Math.floor(r() * (BH - 12));
    line(pic, x + 3, y - 4, x + 1, y - 1, "#d9ecf8");
    pic.set(x, y, "#ffffff");
    pic.set(x + 1, y, "#e0f1fb");
    pic.set(x, y + 1, "#bcd8ec");
    pic.set(x + 1, y + 1, "#9fc2dc");
  }
  return pic;
});

def("weather-psychicterrain", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#a03fd6", "#c262dc", "#de8ae4", "#efb6ec", "#f8dcf4"]);
  const n = valueNoise(121, 14);
  pic.each((x, y) => {
    const band = Math.sin(y * 0.22 + n(x, y) * 4);
    if (band > 0.82 && bayer(x, y) < 0.6) pic.set(x, y, "#fbe8fa");
  });
  return pic;
});

def("weather-electricterrain", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#f7efb0", "#fbf3c2", "#fff8d6", "#f4e98e"]);
  const r = rng(131);
  for (let i = 0; i < 12; i++) {
    const x = 6 + r() * (BW - 12);
    const y = 40 + r() * (BH - 50);
    const pts = zigzag(r, x, y, x + (r() - 0.5) * 30, y + (r() - 0.5) * 8, 5, 2.5);
    for (let j = 1; j < pts.length; j++) line(pic, ...pts[j - 1], ...pts[j], "#f2c40c");
  }
  for (let i = 0; i < 60; i++) pic.set(Math.floor(r() * BW), 30 + Math.floor(r() * (BH - 30)), "#ffffff");
  return pic;
});

def("weather-trickroom", () => {
  const pic = new Pic(BW, BH);
  sky(pic, ["#f2d2ea", "#f8e2f2"]);
  const vx = BW / 2;
  const horizon = 38;
  const LINE = "#d77cc0";
  // The floor: lines to the vanishing point and rows closer together towards the horizon.
  for (let i = -12; i <= 12; i++) line(pic, vx + i * 3, horizon, vx + i * 22, BH + 4, LINE);
  for (let k = 0; k < 9; k++) {
    const y = Math.round(horizon + (BH - horizon) * (1 - 0.72 ** k) * 1.15);
    if (y < BH) line(pic, 0, y, BW - 1, y, LINE);
  }
  // The back wall.
  for (let x = 4; x < BW; x += 9) line(pic, x, 0, x, horizon, "#e3a0d2");
  for (let y = 4; y < horizon; y += 9) line(pic, 0, y, BW - 1, y, "#e3a0d2");
  line(pic, 0, horizon, BW - 1, horizon, LINE);
  return pic;
});

// ---------------------------------------------------------------- the field (Forgor's own)
// What lasts on the battle field (battle/field.ts, FieldEffects.tsx): weather and terrain tiles that
// repeat without a seam (drawn wrapped around), screens, the substitute doll, stat arrows.

/** Sets a pixel wrapped around the picture's edges (for tiles). */
const wrapSet = (pic, x, y, c) => pic.set(((Math.round(x) % pic.w) + pic.w) % pic.w, ((Math.round(y) % pic.h) + pic.h) % pic.h, c);
/** A line on a tile, wrapped around its edges. */
function wrapLine(pic, x0, y0, x1, y1, c) {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
  for (let i = 0; i <= n; i++) wrapSet(pic, x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n, typeof c === "function" ? c(i / n) : c);
}
/** Points spread evenly but loosely over a tile (a jittered grid), so nothing clumps. */
function scatter(seed, w, h, cols, rows) {
  const r = rng(seed);
  const out = [];
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) out.push([((i + 0.15 + r() * 0.7) * w) / cols, ((j + 0.15 + r() * 0.7) * h) / rows, r()]);
  return out;
}

// Rain: streaks falling 1 across for 3 down (the layer moves the same way).
def("field-rain", () => {
  const pic = new Pic(48, 48);
  for (const [x, y, v] of scatter(201, 48, 48, 4, 4)) {
    const len = 5 + Math.floor(v * 4);
    wrapLine(pic, x, y, x - len / 3, y + len, (t) => (t > 0.7 ? "#e6f2ffe0" : t > 0.35 ? "#b8d8ffb0" : "#9cc4f470"));
  }
  return pic;
});

// Snow: flakes of three sizes.
def("field-snow", () => {
  const pic = new Pic(64, 64);
  for (const [x, y, v] of scatter(202, 64, 64, 5, 5)) {
    if (v < 0.45) wrapSet(pic, x, y, "#ffffffd0");
    else if (v < 0.8) {
      wrapSet(pic, x, y, "#ffffff");
      wrapSet(pic, x + 1, y, "#eef4ffd0");
      wrapSet(pic, x, y + 1, "#eef4ffd0");
      wrapSet(pic, x + 1, y + 1, "#c8d8f0b0");
    } else {
      wrapSet(pic, x, y, "#ffffff");
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) wrapSet(pic, x + dx, y + dy, "#e8f0ffd0");
    }
  }
  return pic;
});

// Hail: shaded ice pellets with a short streak above.
def("field-hail", () => {
  const pic = new Pic(48, 48);
  for (const [x, y] of scatter(203, 48, 48, 3, 3)) {
    wrapLine(pic, x + 2, y - 6, x + 1, y - 2, "#e4f2ff70");
    wrapSet(pic, x, y, "#ffffff");
    wrapSet(pic, x + 1, y, "#e0f1fb");
    wrapSet(pic, x, y + 1, "#bcd8ec");
    wrapSet(pic, x + 1, y + 1, "#8fb6d6");
    wrapSet(pic, x - 1, y, "#cfe6f6c0");
    wrapSet(pic, x, y - 1, "#ffffffc0");
  }
  return pic;
});

// Sand: dashes and grains blown sideways.
def("field-sand", () => {
  const pic = new Pic(96, 48);
  for (const [x, y, v] of scatter(204, 96, 48, 8, 5)) {
    const len = 2 + Math.floor(v * 6);
    const c = v < 0.33 ? "#f0d8a8c0" : v < 0.66 ? "#d8b07ab0" : "#b8864ea0";
    wrapLine(pic, x, y, x + len, y + (v > 0.5 ? 1 : 0), c);
  }
  for (const [x, y, v] of scatter(205, 96, 48, 12, 6)) wrapSet(pic, x, y, v < 0.5 ? "#c89a5ce0" : "#a87a44e0");
  return pic;
});

// Wind: long thin streaks, faded at both ends (Tailwind, the mysterious strong winds).
def("field-wind", () => {
  const pic = new Pic(128, 48);
  for (const [x, y, v] of scatter(206, 128, 48, 2, 3)) {
    const len = 18 + Math.floor(v * 26);
    wrapLine(pic, x, y, x + len, y, (t) => (t < 0.15 || t > 0.85 ? "#ffffff38" : t < 0.3 || t > 0.7 ? "#ffffff70" : "#ffffffa8"));
  }
  return pic;
});

// Harsh sunlight: rays from the top right, dithered into nothing.
def("field-sunrays", () => {
  const W = 120;
  const H = 80;
  const pic = new Pic(W, H);
  const sx = W - 8;
  const sy = -6;
  pic.each((x, y) => {
    const a = Math.atan2(y + 0.5 - sy, x + 0.5 - sx);
    const d = Math.hypot(x + 0.5 - sx, y + 0.5 - sy);
    const ray = Math.sin(a * 26 + 0.6);
    if (ray < 0.35) return;
    const v = (1.15 - d / 170) * (ray - 0.35) * 1.8;
    if (v > bayer(x, y)) pic.set(x, y, v > 0.75 ? "#fff6c8a0" : "#ffe9a070");
  });
  return pic;
});

// Terrain tiles, on the ground.
def("terrain-electric", () => {
  const pic = new Pic(48, 24);
  const r = rng(211);
  for (const [x, y] of scatter(212, 48, 24, 3, 2)) {
    const pts = zigzag(r, x, y, x + 6 + r() * 5, y + (r() - 0.5) * 3, 4, 1.6);
    for (let i = 1; i < pts.length; i++) wrapLine(pic, pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1], "#fff27a");
    wrapSet(pic, pts[0][0], pts[0][1], "#ffffff");
  }
  for (const [x, y] of scatter(213, 48, 24, 6, 3)) wrapSet(pic, x, y, "#ffe14ad0");
  return pic;
});
def("terrain-grassy", () => {
  const pic = new Pic(48, 24);
  for (const [x, y, v] of scatter(221, 48, 24, 6, 3)) {
    if (v < 0.75) {
      // A tuft: three blades.
      for (const [dx, h, c] of [[-1, 2, "#3f9a3a"], [0, 3 + Math.round(v * 2), "#62c24a"], [1, 2, "#8ad85a"]]) wrapLine(pic, x + dx, y, x + dx + (dx || (v > 0.4 ? 1 : 0)) * 0.5, y - h, c);
    } else {
      // A little flower.
      const c = v < 0.88 ? "#ffd84a" : "#ff8fc8";
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) wrapSet(pic, x + dx, y + dy, c);
      wrapSet(pic, x, y, "#fff6d8");
    }
  }
  return pic;
});
def("terrain-misty", () => {
  const pic = new Pic(64, 24);
  for (const [x, y, v] of scatter(231, 64, 24, 3, 2)) {
    const rx = 11 + v * 6;
    const ry = 4 + v * 2;
    for (let dy = -ry; dy <= ry; dy++)
      for (let dx = -rx; dx <= rx; dx++) {
        const d = (dx / rx) ** 2 + (dy / ry) ** 2;
        if (d > 1) continue;
        const px = Math.round(x + dx);
        const py = Math.round(y + dy);
        const t = 1 - d;
        if (t * 1.3 > bayer(px & 3, py & 3) && !pic.get(((px % 64) + 64) % 64, ((py % 24) + 24) % 24)) wrapSet(pic, px, py, t > 0.55 ? "#ffd8f0c8" : "#ffa8dc90");
      }
  }
  return pic;
});
def("terrain-psychic", () => {
  const pic = new Pic(48, 24);
  for (const [x, y, v] of scatter(241, 48, 24, 3, 2)) {
    // A small ring and a dot in it.
    const r0 = 2 + Math.round(v * 2);
    for (let a = 0; a < 24; a++) wrapSet(pic, x + Math.cos((a / 24) * Math.PI * 2) * r0, y + Math.sin((a / 24) * Math.PI * 2) * r0 * 0.6, "#e6a8ffc0");
    wrapSet(pic, x, y, "#ffffff");
  }
  for (const [x, y] of scatter(242, 48, 24, 5, 2)) wrapSet(pic, x, y, "#c070f0d0");
  return pic;
});

/**
 * A screen (Reflect, Light Screen, Aurora Veil, Safeguard): a see-through pane with a diamond
 * lattice and a bright rim. `tint(t)` = its colour across (0 left → 1 right), as "#rrggbb".
 */
function screenPane(tint, { dome = false } = {}) {
  const W = 40;
  const H = 52;
  const pic = new Pic(W, H);
  const inside = dome ? (x, y) => ((x - W / 2) / (W / 2 - 0.5)) ** 2 + ((y - H) / (H - 1)) ** 2 <= 1 : roundRect(0.5, 0.5, W - 0.5, H - 0.5, 5);
  const rim = (x, y) => inside(x, y) && !(inside(x - 1.5, y) && inside(x + 1.5, y) && inside(x, y - 1.5) && inside(x, y + 1.5));
  pic.each((x, y) => {
    const cx = x + 0.5;
    const cy = y + 0.5;
    if (!inside(cx, cy)) return;
    const c = tint(x / (W - 1));
    const lattice = (x + y) % 8 === 0 || (x - y + 64) % 8 === 0;
    const shine = Math.abs(x - y * 0.55 - 4) < 2.5;
    if (rim(cx, cy)) pic.set(x, y, `${c}d8`);
    else if (shine) pic.set(x, y, "#ffffff58");
    else if (lattice) pic.set(x, y, `${c}68`);
    else pic.set(x, y, `${c}22`);
  });
  return pic;
}
const mix = (a, b, t) => {
  const p = (c, i) => parseInt(c.slice(1 + i * 2, 3 + i * 2), 16);
  return `#${[0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, "0")).join("")}`;
};
def("screen-reflect", () => screenPane((t) => mix("#ff7aa8", "#ffb08a", t)));
def("screen-lightscreen", () => screenPane((t) => mix("#ffd23c", "#fff08a", t)));
def("screen-auroraveil", () => screenPane((t) => (t < 0.5 ? mix("#58e6c8", "#7ab8ff", t * 2) : mix("#7ab8ff", "#c88aff", t * 2 - 1))));
def("screen-safeguard", () => screenPane((t) => mix("#b89aff", "#e0c8ff", t), { dome: true }));

/**
 * The substitute: Forgor's own stand-in, a burlap sack doll tied at the neck, with button eyes and
 * a stitched patch, standing at the bottom of a 96 px sprite box like a creature does.
 */
const BURLAP = ["#6e4a2a", "#9a6c40", "#c49862", "#e2c08a"];
const BURLAP_LINE = "#3a2614";
function sackDoll(back) {
  const pic = new Pic(96, 96);
  const body = ellipse(48, 78, 10.5, 10.5);
  const head = ellipse(48, 61, 9, 8.5);
  const armL = ellipse(37.5, 75, 3.2, 5, -0.5);
  const armR = ellipse(58.5, 75, 3.2, 5, 0.5);
  const footL = ellipse(43, 88.5, 4.5, 2.6);
  const footR = ellipse(53, 88.5, 4.5, 2.6);
  // The sack's corners, tied off at the top of its head.
  const knot = union(ellipse(48, 52.5, 2.5, 2), poly([[45.5, 51], [42.5, 46.5], [47, 50]]), poly([[50.5, 51], [53.5, 46.5], [49, 50]]));
  const parts = [head, knot, armL, armR, body, footL, footR];
  const label = labelOf(96, 96, parts);
  shade(pic, maskOf(96, 96, union(...parts)), BURLAP, { dome: 4, bumps: 1, seed: 251, cell: 2 });
  partLines(pic, label, BURLAP_LINE, [[0, 4], [2, 4], [3, 4], [5, 4], [6, 4], [1, 0]]);
  // The string round its neck.
  for (let x = 41; x <= 55; x++) pic.set(x, 69, "#d8d0c0");
  for (let x = 42; x <= 54; x++) pic.set(x, 70, "#8a8070");
  pic.set(47, 71, "#d8d0c0");
  if (!back) {
    // Button eyes, a stitched smile.
    for (const ex of [44, 51]) {
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) pic.set(ex + dx, 60 + dy, "#1c1c24");
      pic.set(ex, 60, "#6a6a7a");
    }
    for (const [x, y] of [[45, 64], [47, 65], [49, 65], [51, 64]]) pic.set(x, y, BURLAP_LINE);
  }
  // A patch sewn on (on the back from behind).
  const px = back ? 45 : 50;
  for (let y = 75; y <= 80; y++) for (let x = px; x <= px + 5; x++) pic.set(x, y, (x + y) % 2 ? "#7a96b8" : "#6a86a8");
  for (let i = 0; i <= 5; i += 2) {
    pic.set(px + i, 74, BURLAP_LINE);
    pic.set(px + i, 81, BURLAP_LINE);
    pic.set(px - 1, 75 + i, BURLAP_LINE);
    pic.set(px + 6, 75 + i, BURLAP_LINE);
  }
  outline(pic, BURLAP_LINE);
  return pic;
}
def("substitute", () => sackDoll(false));
def("substitute-back", () => sackDoll(true));

// Stat arrows: up in warm red, down in cool blue.
function arrow(ramp, lineColor) {
  const W = 14;
  const H = 18;
  const shape = union(poly([[7, 0.5], [13.5, 8], [9.5, 8], [9.5, 17.5], [4.5, 17.5], [4.5, 8], [0.5, 8]]));
  return solid(W, H, shape, ramp, lineColor, { dome: 2 });
}
def("statup", () => arrow(["#a82010", "#e04a20", "#ff8a3c", "#ffd08a"], "#5a1008"));
def("statdown", () => arrow(["#103c8a", "#2a6ad8", "#5aa6f4", "#b8e2ff"], "#081e48").flipY());

// ---------------------------------------------------------------- write

const only = process.argv.slice(2);
for (const [name, draw] of Object.entries(PICTURES)) {
  if (only.length && !only.includes(name)) continue;
  writeFileSync(join(OUT, `${name}.png`), draw().png());
}
console.log(`drew ${only.length ? only.join(", ") : `${Object.keys(PICTURES).length} pictures`}`);
