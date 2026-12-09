/**
 * Where a tab (or a whole tab group) dragged over a tab bar lands. Pure: the
 * bar passes what's on screen (`DropItem`s, in bar order, without the dragged
 * tabs) and the pointer's x.
 *
 * A tab dragged out of its own group doesn't let go at once: it stays at the
 * group's edge (the group's rail stretches after it) until it's pulled
 * `PULL` px past the edge, then it snaps out (`escaped` for the rest of the
 * drag). Between two groups the middle of the gap makes a group of its own.
 */

/** A tab, or a folded group's icon, as the bar shows it. */
export interface DropItem {
  bundle: string;
  left: number;
  right: number;
  /** Index (among the bar's tabs without the dragged ones) of its first and last tab: equal for a tab. */
  first: number;
  last: number;
  /** A folded group: dropping on it joins the group. */
  chip?: boolean;
  /**
   * The gap shown where the tab would land: a slot like a tab (first = its
   * index, last = first - 1), so a pointer over it keeps it where it is; it
   * counts as part of its group's width.
   */
  gap?: boolean;
}

/** A group of its own, made where the tab is let go. */
export const NEW_BUNDLE = "~new";

export interface DropPlan {
  /** Index among the bar's tabs without the dragged ones. */
  at: number;
  /** The tab group it joins, or NEW_BUNDLE. */
  bundle: string;
  /** How far past its own group's edge the tab is pulled (0 = not held back). */
  stretch: number;
  /** Which edge it's pulled past: -1 left, 1 right. */
  side: -1 | 0 | 1;
}

/** How far past its group's edge a tab must be pulled before it lets go. */
export const PULL = 110;

const mid = (it: DropItem) => (it.left + it.right) / 2;

/** Where a single tab dragged to `x` lands; `home` is its own group (null: it has no other tabs here, or came from elsewhere). */
/** `slot`: where the dragged tab itself was (left/right), part of its group until the gap held open for it shows. */
export function planTabDrop(all: DropItem[], x: number, home: string | null, escaped: boolean, slot?: { left: number; right: number }): { plan: DropPlan; escaped: boolean } {
  const plan = rawPlan(all, x);
  if (!home || escaped) return { plan, escaped };
  const own = all.filter((it) => it.bundle === home && !it.gap);
  if (!own.length) return { plan, escaped: true };
  // The group's width includes the gap held open in it (else the gap itself would count as pulling).
  const span = all.filter((it) => it.bundle === home);
  const edges = slot && !span.some((it) => it.gap) ? [...span, slot] : span;
  const lo = Math.min(...edges.map((it) => it.left));
  const hi = Math.max(...edges.map((it) => it.right));
  const d = x > hi ? x - hi : x < lo ? lo - x : 0;
  if (plan.bundle === home) return { plan: { ...plan, stretch: d, side: d ? (x > hi ? 1 : -1) : 0 }, escaped };
  if (d >= PULL) return { plan, escaped: true };
  // Held at its group's edge, the rail stretching after it.
  const right = x > hi || (d === 0 && x > (lo + hi) / 2);
  const edge = right ? { at: own[own.length - 1].last + 1, side: 1 as const } : { at: own[0].first, side: -1 as const };
  return { plan: { at: edge.at, bundle: home, stretch: d, side: edge.side }, escaped };
}

function rawPlan(items: DropItem[], x: number): DropPlan {
  const plan = (at: number, bundle: string): DropPlan => ({ at, bundle, stretch: 0, side: 0 });
  if (!items.length) return plan(0, NEW_BUNDLE);
  // On a folded group: into it.
  const chip = items.find((it) => it.chip && x >= it.left && x <= it.right);
  if (chip) return plan(chip.last + 1, chip.bundle);
  // Over the gap already open: it stays there (a gap of its own is NEW_BUNDLE).
  const gap = items.find((it) => it.gap && x >= it.left && x <= it.right);
  if (gap) return plan(gap.first, gap.bundle);
  let g = items.findIndex((it) => x < mid(it));
  if (g < 0) g = items.length;
  const left = items[g - 1];
  const right = items[g];
  if (left && right && left.bundle === right.bundle) return plan(right.first, left.bundle);
  if (left && right) {
    // Between two groups: the end of the left one, a group of its own, or the start of the right one.
    const t = (x - mid(left)) / (mid(right) - mid(left));
    return t < 0.35 ? plan(left.last + 1, left.bundle) : t > 0.65 ? plan(right.first, right.bundle) : plan(left.last + 1, NEW_BUNDLE);
  }
  if (right) return x < right.left + 6 ? plan(0, NEW_BUNDLE) : plan(right.first, right.bundle);
  return x > left.right + 28 ? plan(left.last + 1, NEW_BUNDLE) : plan(left.last + 1, left.bundle);
}

/** Where a whole tab group dragged to `x` lands: between groups, before the first whose middle is right of it. */
export function planBundleDrop(items: DropItem[], x: number, bundle: string): DropPlan {
  const units: DropItem[] = [];
  for (const it of items.filter((i) => !i.gap)) {
    const unit = units[units.length - 1];
    if (unit && unit.bundle === it.bundle) Object.assign(unit, { right: it.right, last: it.last });
    else units.push({ ...it });
  }
  const next = units.find((u) => x < mid(u));
  const at = next ? next.first : units.length ? units[units.length - 1].last + 1 : 0;
  return { at, bundle, stretch: 0, side: 0 };
}

export const samePlan = (a: DropPlan | null, b: DropPlan | null) =>
  a === b || (!!a && !!b && a.at === b.at && a.bundle === b.bundle && a.side === b.side && Math.round(a.stretch / 2) === Math.round(b.stretch / 2));
