import { test, expect } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Battles play back with pauses like the games; the tests don't wait for them.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("forgor.creatures.fast", "1"));
});

test("Dex: lists the starter set and shows a creature's data, with the fallback picture and a clean data check", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  // The Dex has no sidebar item: it opens from the Creatures page.
  await expect(page.getByTestId("nav-dex")).toHaveCount(0);
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("open-dex").click();

  const rows = page.getByTestId("dex-row");
  await expect(rows).toHaveCount(6);
  await expect(rows.first()).toContainText("Emberkit");
  await expect(rows.first().getByTestId("type-chip")).toHaveText("Fire");
  // No pictures exist for the starter set: the fallback shows.
  await expect(rows.first().locator("img")).toHaveAttribute("data-fallback", "true");

  // Grouped by generation, like PokeAPI; the filter shows one.
  const sections = page.getByTestId("dex-generation");
  await expect(sections).toHaveCount(2);
  await expect(sections.nth(0)).toContainText("Generation I4");
  await expect(sections.nth(1)).toContainText("Generation II2");
  await page.getByTestId("dex-generations").getByRole("button", { name: "2" }).click();
  await expect(rows).toHaveCount(2);
  await expect(sections).toHaveCount(1);
  await page.getByTestId("dex-generations").getByRole("button", { name: "All" }).click();
  // Folding a generation hides its creatures.
  await sections.nth(0).locator("button").first().click();
  await expect(rows).toHaveCount(2);
  await sections.nth(0).locator("button").first().click();
  await expect(rows).toHaveCount(6);

  await page.getByTestId("dex-search").fill("sprout");
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  const detail = page.getByTestId("dex-detail");
  await expect(page.getByTestId("dex-name")).toHaveText("Sproutle");
  await expect(page.getByTestId("dex-stats")).toContainText("Total318");
  await expect(page.getByTestId("dex-evolution")).toContainText("Use Growth Seed");
  await expect(page.getByTestId("dex-evolution")).toContainText("Grovehorn");
  await expect(page.getByTestId("dex-matchups")).toContainText("2×Fire");
  await expect(page.getByTestId("dex-moves")).toContainText("Sleep Powder");
  await expect(detail).toContainText("Overgrow");
  await expect(detail).toContainText("GenerationGeneration II");

  // Clicking the next stage in the chain shows it.
  await page.getByTestId("dex-evolution").getByText("Grovehorn").click();
  await expect(page.getByTestId("dex-name")).toHaveText("Grovehorn");

  await page.getByTestId("dex-check").click();
  await expect(page.getByTestId("dex-check-result")).toContainText("Everything the game reads is there");
});

test("Team: choose a starter, then move creatures between the team and the PC", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();

  // The starter set has three of the starter numbers (1, 4, 7), in two generations.
  const cards = page.getByTestId("starter-card");
  await expect(cards).toHaveCount(3);
  await expect(page.getByTestId("starter-choice")).toContainText("Generation II");
  await cards.filter({ hasText: "Puddlepup" }).click();
  await page.getByRole("button", { name: "Choose Puddlepup" }).click();

  const team = page.getByTestId("team-card");
  await expect(team).toHaveCount(1);
  await expect(team.first()).toContainText("Puddlepup");
  await expect(team.first()).toContainText("Lv. 5");
  await expect(page.getByTestId("creature-detail-name")).toContainText("Puddlepup");
  await expect(page.getByTestId("creature-moves").getByTestId("creature-move")).not.toHaveCount(0);
  // The only team member can't go to the PC.
  await expect(page.getByTestId("creature-to-pc")).toBeDisabled();

  // Nickname.
  await page.getByTestId("creature-nickname").fill("Splash");
  await page.getByTestId("creature-nickname").press("Enter");
  await expect(team.first().getByTestId("creature-name")).toHaveText("Splash");

  // A second creature joins the team; then goes to the PC.
  await page.getByTestId("game-add-random").click();
  await expect(team).toHaveCount(2);
  // The sidebar shows the team's pictures; a click selects that one on the Team page.
  await expect(page.getByTestId("sidebar-team-lead")).toHaveAttribute("aria-label", "Splash");
  await expect(page.getByTestId("sidebar-team-member")).toHaveCount(1);
  await page.getByTestId("sidebar-team-member").click();
  await expect(page.getByTestId("creature-detail-name")).not.toContainText("Splash");
  await page.getByTestId("sidebar-team-lead").click();
  await expect(page.getByTestId("creature-detail-name")).toContainText("Splash");
  await team.nth(1).click();
  await page.getByTestId("creature-to-pc").click();
  await expect(team).toHaveCount(1);
  const boxed = page.getByTestId("pc-box").getByTestId("box-card");
  await expect(boxed).toHaveCount(1);

  // Dragging it onto the starter swaps the two.
  await boxed.first().dragTo(team.first());
  await expect(team).toHaveCount(1);
  await expect(team.first().getByTestId("creature-name")).not.toHaveText("Splash");
  await expect(boxed).toHaveCount(1);

  // And from the PC to an empty team slot adds it to the team.
  await boxed.first().dragTo(page.getByTestId("team-slot").nth(3));
  await expect(team).toHaveCount(2);
  await expect(team.nth(1).getByTestId("creature-name")).toHaveText("Splash");
  await expect(boxed).toHaveCount(0);

  // Open in Dex shows the species, and Back returns.
  await team.nth(1).click();
  await page.getByTestId("creature-open-dex").click();
  await expect(page.getByTestId("dex-name")).toHaveText("Puddlepup");
  await page.getByTestId("tab-back").click();

  // A move, ability or nature opens its own Dex entry.
  const move = page.getByTestId("creature-move").first();
  const moveName = (await move.locator("span").first().textContent())!;
  // Hovering shows everything about it first.
  await move.hover();
  await expect(page.getByTestId("dex-hover")).toContainText(moveName);
  await expect(page.getByTestId("dex-hover")).toContainText("Power");
  await page.getByTestId("creature-nature").hover();
  await expect(page.getByTestId("dex-hover")).toContainText("Raises");
  await move.hover();
  await move.click();
  await expect(page.getByTestId("dex-entry-name")).toHaveText(moveName);
  await expect(page.getByTestId("dex-entry")).toContainText("Learned by");
  await expect(page.getByTestId("dex-sections").getByRole("radio", { name: "Moves" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-testid="dex-entry-row"][aria-current="true"]')).toHaveText(new RegExp(moveName));
  // Its learners open as creatures.
  await page.getByTestId("dex-entry-creatures").getByRole("button", { name: "Puddlepup" }).click();
  await expect(page.getByTestId("dex-name")).toHaveText("Puddlepup");
  // From a creature's page to its ability.
  await page.getByTestId("dex-ability-link").first().click();
  await expect(page.getByTestId("dex-entry")).toContainText("Ability");
  await page.getByTestId("tab-back").click();
  await team.nth(1).click();
  const nature = (await page.getByTestId("creature-nature").textContent())!;
  await page.getByTestId("creature-nature").click();
  await expect(page.getByTestId("dex-entry-name")).toHaveText(nature);
  await expect(page.getByTestId("dex-entry")).toContainText("Nature");
});

test("Creatures: the PC's box size can be changed and keeps the order", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  const slots = page.getByTestId("pc-slot");
  await expect(slots).toHaveCount(60);
  for (let i = 0; i < 8; i++) await page.getByTestId("game-add-random").click();
  await expect(page.getByTestId("box-card")).toHaveCount(3);
  await page.getByTestId("pc-box-size").fill("2");
  await page.getByTestId("pc-box-size").press("Enter");
  // Below the minimum: 6.
  await expect(page.getByTestId("pc-box-size")).toHaveValue("6");
  await expect(slots).toHaveCount(6);
  await expect(page.getByTestId("box-card")).toHaveCount(3);
});

test("Creatures: an encounter waits in the grass after an hour of running time, not while locked", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  const run = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) await page.clock.fastForward(60_000);
  };
  const grass = page.getByTestId("creatures-grass");

  // Locked: nothing counts.
  await page.evaluate(() => Object.assign((window as unknown as { __wn: { fakePresence: object } }).__wn.fakePresence, { locked: true }));
  await run(70);
  await expect(grass).toHaveCount(0);
  await page.evaluate(() => Object.assign((window as unknown as { __wn: { fakePresence: object } }).__wn.fakePresence, { locked: false }));
  // A long jump is the computer sleeping: not counted either.
  await page.clock.fastForward(3 * 60 * 60_000);
  await run(58);
  await expect(grass).toHaveCount(0);
  await run(3);
  await expect(grass).toBeVisible();
  await expect(page.getByTestId("creatures-grass-count")).toHaveCount(0);
  await run(60);
  await expect(page.getByTestId("creatures-grass-count")).toHaveText("2");

  // Opening one shows the wild creature; the other keeps waiting.
  await grass.click();
  await expect(page.getByTestId("encounter-name")).toHaveText(/Emberkit|Puddlepup|Sproutle/);
  await expect(page.getByTestId("encounter-tier")).toHaveText("Rare");
  await page.getByTestId("encounter-leave").click();
  await expect(page.getByTestId("encounter-waiting")).toContainText("Something is moving");
  await page.getByTestId("encounter-open").click();
  await expect(page.getByTestId("encounter")).toBeVisible();
  await page.getByTestId("encounter-leave").click();
  await expect(grass).toHaveCount(0);
});

test("Creatures: the plugin's Spawn encounter button puts one in the grass", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  await page.getByTestId("open-dex").click();
  await page.getByTestId("dex-settings").click();
  await page.getByTestId("creatures-spawn").click();
  await expect(page.getByTestId("creatures-grass")).toBeVisible();
  await page.getByTestId("creatures-spawn").click();
  await expect(page.getByTestId("creatures-grass-count")).toHaveText("2");
  await page.getByTestId("creatures-grass").click();
  await expect(page.getByTestId("encounter")).toBeVisible();
});

test("Creatures: battling a wild creature with moves until one side faints", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  await page.getByTestId("open-dex").click();
  await page.getByTestId("dex-settings").click();
  await page.getByTestId("creatures-spawn").click();
  await page.getByTestId("creatures-grass").click();
  await page.getByTestId("encounter-fight").click();

  const battle = page.getByTestId("battle");
  await expect(battle).toHaveAttribute("data-phase", "choose");
  await expect(page.getByTestId("battle-me-hp")).toHaveText(/^\d+ \/ \d+$/);
  await page.getByTestId("battle-fight").click();
  await expect(page.getByTestId("battle-move").first()).toContainText(/\d+\/\d+/);
  await page.getByTestId("battle-back").click();
  const ended = /^(won|lost)$/;
  for (let i = 0; i < 60; i++) {
    const phase = await battle.getAttribute("data-phase");
    if (phase && ended.test(phase)) break;
    await page.getByTestId("battle-fight").click();
    await page.getByTestId("battle-move").and(page.locator(":enabled")).first().click();
    await expect(battle).not.toHaveAttribute("data-busy", "true");
  }
  await expect(battle).toHaveAttribute("data-phase", ended);
  const log = page.getByTestId("battle-log");
  await expect(log).toContainText("used");
  if ((await battle.getAttribute("data-phase")) === "won") await expect(log).toContainText("Exp. Points");
  else await expect(log).toContainText("Your team has fainted");
  await page.getByTestId("battle-done").click();
  await expect(battle).toHaveCount(0);
  await expect(page.getByTestId("encounter")).toHaveCount(0);
  await expect(page.getByTestId("creatures-grass")).toHaveCount(0);
});

test("Creatures: running away ends the battle; a failed try costs the turn", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  await page.getByTestId("open-dex").click();
  await page.getByTestId("dex-settings").click();
  await page.getByTestId("creatures-spawn").click();
  await page.getByTestId("creatures-grass").click();
  await page.getByTestId("encounter-fight").click();
  const battle = page.getByTestId("battle");
  for (let i = 0; i < 30; i++) {
    const phase = await battle.getAttribute("data-phase");
    if (phase !== "choose") break;
    await page.getByTestId("battle-run").click();
    await expect(battle).not.toHaveAttribute("data-busy", "true");
  }
  await expect(battle).toHaveAttribute("data-phase", /^(ran|lost)$/);
  if ((await battle.getAttribute("data-phase")) === "ran") await expect(page.getByTestId("battle-log")).toContainText("You got away safely!");
  await page.getByTestId("battle-done").click();
  await expect(page.getByTestId("encounter")).toHaveCount(0);
});

test("Creatures: throwing balls until the wild creature is caught; it joins the team", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  await page.getByTestId("open-dex").click();
  await page.getByTestId("dex-settings").click();
  // Several tries: a full-HP creature escapes the ball most of the time, and the team may faint first.
  for (let round = 0; round < 6; round++) {
    await page.getByTestId("creatures-spawn").click();
    await page.getByTestId("creatures-grass").click();
    if (!(await page.getByTestId("encounter-fight").isEnabled())) break;
    await page.getByTestId("encounter-fight").click();
    const battle = page.getByTestId("battle");
    for (let i = 0; i < 40; i++) {
      const phase = await battle.getAttribute("data-phase");
      if (phase !== "choose") break;
      await page.getByTestId("battle-bag").click();
      await page.getByTestId("battle-catch").click();
      await expect(battle).not.toHaveAttribute("data-busy", "true");
    }
    const phase = await battle.getAttribute("data-phase");
    await page.getByTestId("battle-done").click();
    if (phase === "caught") {
      await expect(page.getByTestId("team-card")).toHaveCount(2);
      return;
    }
    await page.getByTestId("open-dex").click();
    await page.getByTestId("dex-settings").click();
  }
  throw new Error("Never caught one in six encounters");
});

test("Creatures: a creature with four moves asks which one to forget, like the games", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await page.getByTestId("nav-creatures").click();
  await page.getByTestId("starter-card").first().click();
  await page.getByRole("button", { name: /^Choose / }).click();
  await page.getByTestId("open-dex").click();
  await page.getByTestId("dex-settings").click();
  await page.getByTestId("creatures-spawn").click();
  await page.getByTestId("creatures-grass").click();
  await page.getByTestId("encounter-fight").click();
  await expect(page.getByTestId("battle")).not.toHaveAttribute("data-busy", "true");
  // The prompt the battle's end gives (levelling up far enough would take many battles).
  await page.evaluate(async () => {
    const m = await import("/src/plugins/creatures/battleState.ts");
    const w = window as unknown as { answer?: string | null };
    m.useBattle.setState({
      learning: {
        name: "Emberkit",
        move: { name: "flamethrower", pp: 15, maxPp: 15 },
        moves: ["tackle", "growl", "ember", "fire-fang"].map((name) => ({ name, pp: 10, maxPp: 10 })),
        resolve: (x: string | null) => {
          w.answer = x;
          m.useBattle.setState({ learning: null });
        },
      },
    });
  });
  const learn = page.getByTestId("learn-move");
  await expect(page.getByTestId("learn-text")).toContainText("wants to learn the move Flamethrower");
  await page.getByTestId("learn-yes").click();
  await expect(learn).toHaveAttribute("data-step", "pick");
  await expect(page.getByTestId("learn-known-move")).toHaveCount(4);
  await page.getByTestId("learn-new-move").click();
  await expect(page.getByTestId("learn-text")).toContainText("Stop trying to teach Flamethrower?");
  await page.getByTestId("learn-no").click();
  await page.getByTestId("learn-known-move").nth(1).hover();
  await expect(page.getByTestId("learn-details")).toContainText("Growl");
  await page.getByTestId("learn-known-move").nth(1).click();
  await expect(learn).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { answer?: string }).answer)).toBe("growl");
});
