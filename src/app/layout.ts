/**
 * Split views (like VS Code's editor groups): the main area is a tree of
 * splits whose leaves are groups, each with its own tabs. Pure functions over
 * that tree; the store (store.ts) keeps it, Workspace.tsx draws it.
 */

/** A split's children sit side by side ("row") or above each other ("column"). */
export type Layout = { kind: "group"; id: string } | { kind: "split"; id: string; dir: "row" | "column"; children: Layout[]; sizes: number[] };

/** Where a tab dropped on a group goes: into it, or into a new group on that side. */
export type DropSide = "center" | "left" | "right" | "top" | "bottom";

/** The groups' ids in reading order (left to right, top to bottom). */
export function groupIds(layout: Layout): string[] {
  return layout.kind === "group" ? [layout.id] : layout.children.flatMap(groupIds);
}

const evenSizes = (n: number) => Array.from({ length: n }, () => 1 / n);

/** Sizes that add up to 1 (missing or broken ones become even). */
function fixSizes(sizes: number[], n: number): number[] {
  if (sizes.length !== n || sizes.some((s) => !(s > 0))) return evenSizes(n);
  const total = sizes.reduce((a, b) => a + b, 0);
  return sizes.map((s) => s / total);
}

/**
 * The tree tidied up: only groups in `keep`, no empty splits, a split with one
 * child replaced by that child, a split inside a split of the same direction
 * merged into it, sizes adding up to 1. null when no group is left.
 */
export function normalize(layout: Layout, keep: (groupId: string) => boolean): Layout | null {
  if (layout.kind === "group") return keep(layout.id) ? layout : null;
  const children: Layout[] = [];
  const sizes: number[] = [];
  const own = fixSizes(layout.sizes, layout.children.length);
  layout.children.forEach((child, i) => {
    const c = normalize(child, keep);
    if (!c) return;
    if (c.kind === "split" && c.dir === layout.dir) {
      c.children.forEach((cc, j) => {
        children.push(cc);
        sizes.push(own[i] * c.sizes[j]);
      });
    } else {
      children.push(c);
      sizes.push(own[i]);
    }
  });
  if (!children.length) return null;
  if (children.length === 1) return children[0];
  return { ...layout, children, sizes: fixSizes(sizes, children.length) };
}

/** `layout` with a new group `newId` next to `targetId` on `side` (taking half of its space). */
export function insertBeside(layout: Layout, targetId: string, newId: string, side: Exclude<DropSide, "center">, splitId: () => string): Layout {
  const dir = side === "left" || side === "right" ? "row" : "column";
  const after = side === "right" || side === "bottom";
  const leaf: Layout = { kind: "group", id: newId };
  const visit = (node: Layout): Layout => {
    if (node.kind === "group") {
      if (node.id !== targetId) return node;
      return { kind: "split", id: splitId(), dir, children: after ? [node, leaf] : [leaf, node], sizes: [0.5, 0.5] };
    }
    const i = node.children.findIndex((c) => c.kind === "group" && c.id === targetId);
    if (i >= 0 && node.dir === dir) {
      // Same direction: becomes a sibling, sharing the target's space.
      const children = [...node.children];
      const sizes = [...node.sizes];
      const half = sizes[i] / 2;
      sizes[i] = half;
      children.splice(after ? i + 1 : i, 0, leaf);
      sizes.splice(after ? i + 1 : i, 0, half);
      return { ...node, children, sizes };
    }
    return { ...node, children: node.children.map(visit) };
  };
  return visit(layout);
}

/** `layout` with that split's sizes replaced. */
export function withSizes(layout: Layout, splitId: string, sizes: number[]): Layout {
  if (layout.kind === "group") return layout;
  if (layout.id === splitId) return { ...layout, sizes: fixSizes(sizes, layout.children.length) };
  return { ...layout, children: layout.children.map((c) => withSizes(c, splitId, sizes)) };
}

/** A saved layout, checked: null when it isn't one. */
export function parseLayout(v: unknown): Layout | null {
  if (!v || typeof v !== "object") return null;
  const node = v as Record<string, unknown>;
  if (node.kind === "group") return typeof node.id === "string" ? { kind: "group", id: node.id } : null;
  if (node.kind !== "split" || typeof node.id !== "string" || (node.dir !== "row" && node.dir !== "column") || !Array.isArray(node.children)) return null;
  const children = node.children.map(parseLayout);
  if (children.some((c) => !c)) return null;
  const sizes = Array.isArray(node.sizes) ? node.sizes.map(Number) : [];
  return { kind: "split", id: node.id, dir: node.dir, children: children as Layout[], sizes: fixSizes(sizes, children.length) };
}

/** Which part of a group a pointer at (x, y) is over: the outer quarter on each side splits, the middle moves into it. */
export function dropSide(rect: { left: number; top: number; width: number; height: number }, x: number, y: number): DropSide {
  const fx = (x - rect.left) / rect.width;
  const fy = (y - rect.top) / rect.height;
  const edges: [DropSide, number][] = [
    ["left", fx],
    ["right", 1 - fx],
    ["top", fy],
    ["bottom", 1 - fy],
  ];
  const [side, distance] = edges.reduce((a, b) => (b[1] < a[1] ? b : a));
  return distance < 0.25 ? side : "center";
}
