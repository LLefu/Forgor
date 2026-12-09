import { describe, expect, it } from "vitest";
import { NEW_BUNDLE, PULL, planBundleDrop, planTabDrop, type DropItem } from "./tabGroups";

// Two groups: browser tabs at 0–100, 100–200; Jira tabs at 220–320, 320–420.
const items: DropItem[] = [
  { bundle: "auto:browser", left: 0, right: 100, first: 0, last: 0 },
  { bundle: "auto:browser", left: 100, right: 200, first: 1, last: 1 },
  { bundle: "auto:jira", left: 220, right: 320, first: 2, last: 2 },
  { bundle: "auto:jira", left: 320, right: 420, first: 3, last: 3 },
];

describe("dropping a tab", () => {
  it("goes between tabs; the middle of the gap between groups makes a group of its own", () => {
    expect(planTabDrop(items, 120, null, false).plan).toMatchObject({ at: 1, bundle: "auto:browser" });
    expect(planTabDrop(items, 160, null, false).plan).toMatchObject({ at: 2, bundle: "auto:browser" });
    expect(planTabDrop(items, 210, null, false).plan).toMatchObject({ at: 2, bundle: NEW_BUNDLE });
    expect(planTabDrop(items, 260, null, false).plan).toMatchObject({ at: 2, bundle: "auto:jira" });
    expect(planTabDrop(items, 440, null, false).plan).toMatchObject({ at: 4, bundle: "auto:jira" });
    expect(planTabDrop(items, 480, null, false).plan).toMatchObject({ at: 4, bundle: NEW_BUNDLE });
  });

  it("on a folded group's icon joins it", () => {
    const folded: DropItem[] = [items[0], { bundle: "auto:jira", left: 110, right: 150, first: 1, last: 3, chip: true }];
    expect(planTabDrop(folded, 130, null, false).plan).toMatchObject({ at: 4, bundle: "auto:jira" });
  });

  it("pulled out of its own group, it's held at the edge until pulled far enough, then lets go", () => {
    const home = "auto:browser";
    const held = planTabDrop(items, 240, home, false);
    expect(held.escaped).toBe(false);
    expect(held.plan).toMatchObject({ at: 2, bundle: home, stretch: 40, side: 1 });
    expect(planTabDrop(items, 200 + PULL - 1, home, false).plan.bundle).toBe(home);
    const out = planTabDrop(items, 200 + PULL + 30, home, false);
    expect(out.escaped).toBe(true);
    expect(out.plan.bundle).toBe("auto:jira");
    // Once out, it goes where it's dropped, also back into its old group
    expect(planTabDrop(items, 260, home, true).plan.bundle).toBe("auto:jira");
    expect(planTabDrop(items, 120, home, true).plan.bundle).toBe(home);
  });

  it("the gap held open at its group's edge counts as the group's width", () => {
    const withGap = [...items.slice(0, 2), { bundle: "auto:browser", left: 200, right: 300, first: 2, last: 1, gap: true }, ...items.slice(2).map((it) => ({ ...it, left: it.left + 100, right: it.right + 100 }))];
    const held = planTabDrop(withGap, 310, "auto:browser", false);
    expect(held.escaped).toBe(false);
    expect(held.plan).toMatchObject({ bundle: "auto:browser", at: 2, stretch: 10 });
    // Over the gap itself: it stays where it is
    expect(planTabDrop(withGap, 280, "auto:browser", false).plan).toMatchObject({ bundle: "auto:browser", at: 2, stretch: 0 });
    expect(planTabDrop(withGap, 280, null, false).plan).toMatchObject({ bundle: "auto:browser", at: 2 });
  });

  it("before its gap shows, the place it was picked up from is part of its group", () => {
    // The first jira tab picked up at 120–220 (the rest moved up already, no gap yet): still in its group
    const rest = [items[0], items[1], { ...items[3], left: 220, right: 320, first: 2, last: 2 }];
    const slot = { left: 120, right: 220 };
    expect(planTabDrop(rest.map((it, i) => (i === 2 ? { ...it, left: 320, right: 420 } : it)), 130, "auto:jira", false, slot).escaped).toBe(false);
    expect(planTabDrop(rest.map((it, i) => (i === 2 ? { ...it, left: 320, right: 420 } : it)), 130, "auto:jira", false).escaped).toBe(true);
  });

  it("over the gap of a new group, it stays a new group", () => {
    const open = [items[0], items[1], { bundle: NEW_BUNDLE, left: 210, right: 310, first: 2, last: 1, gap: true }, ...items.slice(2).map((it) => ({ ...it, left: it.left + 100, right: it.right + 100 }))];
    expect(planTabDrop(open, 300, null, false).plan).toMatchObject({ at: 2, bundle: NEW_BUNDLE });
    expect(planTabDrop(open, 215, null, false).plan).toMatchObject({ at: 2, bundle: NEW_BUNDLE });
  });

  it("a tab alone in its group isn't held back", () => {
    const alone = planTabDrop(items, 210, "own:x", false);
    expect(alone.escaped).toBe(true);
    expect(alone.plan.bundle).toBe(NEW_BUNDLE);
  });
});

describe("dropping a whole group", () => {
  it("goes between groups", () => {
    expect(planBundleDrop(items, 50, "own:g").at).toBe(0);
    expect(planBundleDrop(items, 150, "own:g").at).toBe(2);
    expect(planBundleDrop(items, 400, "own:g").at).toBe(4);
    expect(planBundleDrop([], 10, "own:g").at).toBe(0);
  });
});
