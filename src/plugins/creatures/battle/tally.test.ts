import { describe, expect, it } from "vitest";
import { countLines, newTallyState } from "./tally";

const names = {
  id: (ident: string) => (ident.includes("Pup") ? "pup" : ident.includes("Kit") ? "kit" : null),
  move: (_: string, shown: string) => (shown === "Struggle" ? null : shown.toLowerCase().replace(/ /g, "-")),
  foe: "wildling",
};

describe("counting a battle from Showdown's log", () => {
  it("moves, crits, damage (private split lines), recoil and the knock-out", () => {
    const s = newTallyState("pup", { pup: 40, kit: 30 });
    countLines(
      s,
      [
        "|move|p1a: Pup|Water Gun|p2a: Wild",
        "|-crit|p2a: Wild",
        "|move|p2a: Wild|Tackle|p1a: Pup",
        "|split|p1",
        "|-damage|p1a: Pup|33/40",
        "|-damage|p1a: Pup|83/100",
        "|move|p1a: Pup|Take Down|p2a: Wild",
        "|split|p1",
        "|-damage|p1a: Pup|30/40|[from] Recoil",
        "|-damage|p1a: Pup|75/100|[from] Recoil",
        "|move|p1a: Pup|Struggle|p2a: Wild",
        "|faint|p2a: Wild",
      ],
      names,
    );
    expect(s.byId.pup).toMatchObject({ crits: 1, damage: 7, recoil: 3, moves: { "water-gun": 1, "take-down": 1 }, defeated: ["wildling"], fainted: false });
  });

  it("follows switches and faints", () => {
    const s = newTallyState("pup", { pup: 40, kit: 30 });
    countLines(s, ["|switch|p1a: Kit|Kit, L5|30/30", "|split|p1", "|-damage|p1a: Kit|0 fnt", "|-damage|p1a: Kit|0 fnt", "|faint|p1a: Kit"], names);
    expect(s.active).toBe("kit");
    expect(s.byId.kit).toMatchObject({ damage: 30, fainted: true });
    expect(s.byId.pup).toBeUndefined();
  });
});
