import { test, expect, type Page } from "@playwright/test";
import { A_NAME, NAME } from "../src/plugins/creatures/name";

// Battles play back with pauses like the games; the tests don't wait for them.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("forgor.creatures.fast", "1"));
});

/** Adds random crinkle straight into the save (the game has no button for that). */
const addCreatures = (page: Page, count: number) =>
  page.evaluate(async (count) => {
    const { makeCreature } = await import("/src/plugins/creatures/game/create.ts");
    const { addOwned } = await import("/src/data/creatures.ts");
    const { dexFor, useCreatures } = await import("/src/plugins/creatures/state.ts");
    const { refreshSave } = await import("/src/plugins/creatures/shared.tsx");
    const dex = dexFor(useCreatures.getState().api);
    const ids = (await dex.all("pokemon-species")).map((r) => Number(r.url.replace(/\/$/, "").split("/").pop()));
    for (let i = 0; i < count; i++) await addOwned(await makeCreature(dex, ids[Math.floor(Math.random() * ids.length)], 2 + Math.floor(Math.random() * 28), "debug"));
    await refreshSave();
  }, count);

/** The sidebar's way into the game: "Play crinkle" before a starter, then the team button (no sidebar item). */
/** Switches the game on through the settings (the plugins page leaves it out until its start, `listedFrom`). */
const enableCrinkle = async (page: Page) => {
  // The app is up (its storage too) once the sidebar is there.
  await page.getByTestId("nav-plugins").waitFor();
  await page.evaluate(async () => {
    const { useUI } = await import("/src/app/store.ts");
    const { settings, updateSetting } = useUI.getState();
    await updateSetting("plugins", { ...settings.plugins, creatures: true });
  });
};

const openCreatures = (page: Page) => page.getByTestId("creatures-play").or(page.getByTestId("sidebar-team")).click();

/** The sidebar's team button opens the Crinkle page; its banner's Take a look opens what waits in the grass. */
const lookInGrass = async (page: Page) => {
  await page.getByTestId("sidebar-team").click();
  await page.getByTestId("encounter-open").click();
};

/** An encounter waits in the grass right away, as if a drop had arrived (the game has no button for it). */
const spawnEncounter = (page: Page) =>
  page.evaluate(async () => {
    const { loadEncounters, useEncounters } = await import("/src/plugins/creatures/encounterState.ts");
    const { setPluginValue } = await import("/src/data/pluginStorage.ts");
    await loadEncounters();
    useEncounters.setState((s) => ({ waiting: s.waiting + 1, arrived: s.arrived + 1 }));
    const { checkedTo, waiting, current, streak, healDue } = useEncounters.getState();
    await setPluginValue("creatures", "encounters", { checkedTo, waiting, current, streak, healDue });
  });

test("Crinkle: the plugins page lists the game only from Monday 21 December 2026, 8:30", async ({ page }) => {
  await page.clock.setSystemTime(new Date(2026, 11, 21, 8, 29));
  await page.goto("/");
  await page.getByTestId("nav-plugins").click();
  await expect(page.getByTestId("plugins-disabled").getByTestId("plugin-card-writing")).toBeVisible();
  await expect(page.getByTestId("plugin-card-creatures")).toHaveCount(0);
  await page.clock.setSystemTime(new Date(2026, 11, 21, 8, 31));
  await page.reload();
  await page.getByTestId("nav-plugins").click();
  await expect(page.getByTestId("plugins-disabled").getByTestId("plugin-card-creatures")).toBeVisible();
});

test("Dex: lists the starter set and shows a crinkle's data, with the fallback picture", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  // The Dex has no sidebar item: it opens from the Crinkle page.
  await expect(page.getByTestId("nav-dex")).toHaveCount(0);
  await openCreatures(page);
  await page.getByTestId("open-dex").click();
  // It slides up over the team and PC, in the Crinkle tab (no tab of its own).
  await expect(page.getByTestId("dex-page")).toBeVisible();
  await expect(page.getByTestId("creatures-aside")).toContainText("Pick an entry");
  // It starts as your collection (nothing seen yet); All shows everything the API has.
  await expect(page.getByTestId("dex-counts")).toHaveText("Seen 0 · Caught 0");
  await page.getByTestId("dex-mode").getByRole("radio", { name: "All" }).click();

  // Only the first generation starts open (every row loads its crinkle); the rest load when opened.
  const rows = page.getByTestId("dex-row");
  await expect(rows).toHaveCount(4);
  await expect(rows.first()).toContainText("Emberkit");
  await expect(rows.first().getByTestId("type-chip")).toHaveText(/^fire$/i);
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
  await expect(rows).toHaveCount(4);
  // Opening a generation shows its crinkle, folding one hides them.
  await sections.nth(1).locator("button").first().click();
  await expect(rows).toHaveCount(6);
  await sections.nth(0).locator("button").first().click();
  await expect(rows).toHaveCount(2);
  await sections.nth(0).locator("button").first().click();
  await expect(rows).toHaveCount(6);

  await page.getByTestId("dex-search").fill("sprout");
  await expect(rows).toHaveCount(1);
  await rows.first().click();
  const detail = page.getByTestId("dex-detail");
  await expect(page.getByTestId("dex-name")).toHaveText("Sproutle");
  await expect(page.getByTestId("dex-stats")).toBeVisible();
  await expect(detail).toContainText("Total 318");
  await expect(page.getByTestId("dex-evolution")).toContainText("Use Leaf Stone");
  await expect(page.getByTestId("dex-evolution")).toContainText("Grovehorn");
  await expect(page.getByTestId("dex-matchups")).toContainText(/2×fire/i);
  await expect(detail).toContainText("Overgrow");
  // Moves and details are folded until opened.
  await page.getByTestId("dex-fold-moves").click();
  await expect(page.getByTestId("dex-moves")).toContainText("Sleep Powder");
  await page.getByTestId("dex-fold-details").click();
  await expect(detail).toContainText("GenerationGeneration II");

  // Clicking the next stage in the chain shows it.
  await page.getByTestId("dex-evolution").getByText("Grovehorn").click();
  await expect(page.getByTestId("dex-name")).toHaveText("Grovehorn");

  // Esc slides it away; the Dex button brings it back and closes it again.
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dex-page")).toHaveCount(0);
  await page.getByTestId("open-dex").click();
  await expect(page.getByTestId("dex-page")).toBeVisible();
  await page.getByTestId("open-dex").click();
  await expect(page.getByTestId("dex-page")).toHaveCount(0);

  // A Dex tab saved before it moved opens the Crinkle page with the Dex up, and goes away.
  await page.evaluate(async () => (await import("/src/app/store.ts")).useUI.getState().setView({ kind: "plugin", plugin: "creatures", page: "dex" }));
  await expect(page.getByTestId("dex-page")).toBeVisible();
  await expect.poll(() => page.evaluate(async () => (await import("/src/app/store.ts")).useUI.getState().tabs.filter((t) => t.view.kind === "plugin" && t.view.page === "dex").length)).toBe(0);
});

test("Dex: collection mode shows only what you've seen and caught, like the games", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  const starter = (await page.getByTestId("team-card").first().getByTestId("creature-name").textContent())!.trim();
  await page.getByTestId("open-dex").click();
  await expect(page.getByTestId("dex-counts")).toHaveText("Seen 1 · Caught 1");
  // Each generation's heading tallies caught, seen and the total.
  await expect(page.getByTestId("dex-generation-counts").first()).toHaveText(/^1\s*1\s*\/ 4$/);

  // Your starter: caught, with a ball and its whole entry.
  const rows = page.getByTestId("dex-row");
  const mine = rows.filter({ hasText: starter });
  await expect(mine.getByTestId("dex-row-caught")).toBeVisible();
  await expect(mine.getByTestId("type-chip").first()).toBeVisible();
  await mine.click();
  await expect(page.getByTestId("dex-stats")).toBeVisible();

  // The rest: a number and "-----", no name, picture or types, and they can't be opened.
  const unseen = rows.and(page.locator('[data-known="unseen"]'));
  await expect(unseen).toHaveCount(3);
  await expect(unseen.first()).toContainText("-----");
  await expect(unseen.first()).toBeDisabled();
  await expect(unseen.first().getByTestId("type-chip")).toHaveCount(0);
  // Names you haven't seen find nothing; numbers still do.
  await page.getByTestId("dex-search").fill("sprout");
  await expect(rows).toHaveCount(0);
  await page.getByTestId("dex-search").fill("");

  // A wild crinkle that shows itself is seen. Its info button shows its whole entry all the same.
  await spawnEncounter(page);
  await lookInGrass(page);
  await expect(page.getByTestId("encounter-fight")).toBeVisible();
  await page.getByTestId("encounter-info").click();
  await expect(page.getByTestId("dex-stats")).toBeVisible();
  // Random: the wild one may be your starter's species (caught already).
  const wild = await page.evaluate(async () => {
    const { useEncounters } = await import("/src/plugins/creatures/encounterState.ts");
    const { useCollection } = await import("/src/plugins/creatures/collection.ts");
    const id = useEncounters.getState().current!.creature.speciesId;
    return { id, isNew: !useCollection.getState().caught.has(id) };
  });
  await page.getByTestId("open-dex").click();
  if (wild.isNew) {
    // In the Dex it's seen: a grey key, and its entry only has its name, picture and types.
    await expect(page.getByTestId("dex-counts")).toHaveText("Seen 2 · Caught 1");
    // By its number (its generation may be folded).
    await page.getByTestId("dex-search").fill(String(wild.id));
    await page.locator('[data-testid="dex-row"][data-known="seen"]').click();
    await expect(page.getByTestId("dex-seen-note")).toBeVisible();
    await expect(page.getByTestId("dex-stats")).toHaveCount(0);
  }

  // All shows everything again; the choice is kept.
  await page.getByTestId("dex-search").fill("");
  await page.getByTestId("dex-mode").getByRole("radio", { name: "All" }).click();
  await expect(page.locator('[data-testid="dex-row"][data-known="unseen"]')).toHaveCount(0);
});

test("Team: choose a starter, then move crinkle between the team and the PC", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);

  // The starter set has three of the starter numbers (1, 4, 7), in two generations.
  const cards = page.getByTestId("starter-card");
  await expect(cards).toHaveCount(3);
  await expect(page.getByTestId("starter-choice")).toContainText("Generation II");
  await cards.filter({ hasText: "Puddlepup" }).click();
  // Your trainer name comes with your starter: no choosing without one.
  await expect(page.getByRole("button", { name: "Choose Puddlepup" })).toBeDisabled();
  await page.getByTestId("trainer-name").fill("  Ash  ");
  await page.getByRole("button", { name: "Choose Puddlepup" }).click();
  await expect(page.getByTestId("creature-trainer")).toHaveText(/^Ash · ID \d{6}$/);

  const team = page.getByTestId("team-card");
  await expect(team).toHaveCount(1);
  await expect(team.first()).toContainText("Puddlepup");
  await expect(team.first()).toContainText("Lv. 5");
  await expect(page.getByTestId("creature-detail-name")).toContainText("Puddlepup");
  await expect(page.getByTestId("creature-moves").getByTestId("creature-move")).not.toHaveCount(0);
  // Nickname.
  await page.getByTestId("creature-rename").click();
  await page.getByTestId("creature-nickname").fill("Splash");
  await page.getByTestId("creature-nickname").press("Enter");
  await expect(team.first().getByTestId("creature-name")).toHaveText("Splash");

  // A second crinkle joins the team; then goes to the PC.
  await addCreatures(page, 1);
  await expect(team).toHaveCount(2);
  // The sidebar shows the team's pictures in one button that opens the Crinkle page.
  await expect(page.getByTestId("sidebar-team-lead")).toHaveAttribute("aria-label", "Splash");
  await expect(page.getByTestId("sidebar-team-member")).toHaveCount(1);
  await page.getByTestId("nav-overview").click();
  await expect(team).toHaveCount(0);
  await page.getByTestId("sidebar-team").click();
  await expect(team).toHaveCount(2);
  await team.nth(1).dragTo(page.getByTestId("pc-slot").first());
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

  // Your own crinkle's Open in Dex shows its species; closing the Dex returns. (Splash is still selected: pick it fresh.)
  await team.nth(0).click();
  await team.nth(1).click();
  await page.getByTestId("creature-open-dex").click();
  await expect(page.getByTestId("dex-name")).toHaveText("Puddlepup");
  await page.getByTestId("dex-close").click();
  await expect(page.getByTestId("dex-page")).toHaveCount(0);

  // A move, ability or nature opens its own Dex entry.
  const move = page.getByTestId("creature-move").first();
  const moveName = (await move.locator("span").first().textContent())!;
  // Hovering shows everything about it first.
  await move.hover();
  await expect(page.getByTestId("dex-hover")).toContainText(moveName);
  await expect(page.getByTestId("dex-hover")).toContainText("Power");
  await page.getByTestId("creature-nature").hover();
  await expect(page.getByTestId("dex-hover")).toContainText("Raises");
  // A click opens the moves it could swap in, with the move's Dex entry.
  await move.click();
  await expect(page.getByTestId("creature-move-swap")).toBeVisible();
  await page.getByTestId("creature-move-dex").click();
  await expect(page.getByTestId("dex-entry-name")).toHaveText(moveName);
  await expect(page.getByTestId("dex-entry")).toContainText("Learned by");
  await expect(page.getByTestId("dex-sections").getByRole("radio", { name: "Moves" })).toHaveAttribute("aria-checked", "true");
  await expect(page.locator('[data-testid="dex-entry-row"][aria-current="true"]')).toHaveText(new RegExp(moveName));
  // Its learners open as crinkle.
  await page.getByTestId("dex-entry-creatures").getByRole("button", { name: "Puddlepup" }).click();
  await expect(page.getByTestId("dex-name")).toHaveText("Puddlepup");
  // From a crinkle's page to its ability.
  await page.getByTestId("dex-ability-link").first().click();
  await expect(page.getByTestId("dex-entry")).toContainText("Ability");
  await page.getByTestId("dex-close").click();
  // Still picked after the Dex (clicking it again would unselect it).
  await expect(page.getByTestId("creature-detail")).toBeVisible();
  const nature = (await page.getByTestId("creature-nature").textContent())!;
  await page.getByTestId("creature-nature").click();
  await expect(page.getByTestId("dex-entry-name")).toHaveText(nature);
  await expect(page.getByTestId("dex-entry")).toContainText("Nature");
});

test("Crinkle: the PC has named boxes of 60 that fill the screen; + adds one", async ({ page }) => {
  // Wide enough for the team column next to the PC, with the plugin panel open.
  await page.setViewportSize({ width: 1900, height: 880 });
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await addCreatures(page, 7);
  const slots = page.getByTestId("pc-slot");
  const boxed = page.getByTestId("box-card");
  const select = page.getByTestId("pc-box-select");
  // Always 60 slots, filling the PC's screen to its edges.
  await expect(slots).toHaveCount(60);
  await expect(boxed).toHaveCount(2);
  await expect(select.locator("option")).toHaveText(["Main box · 2/60"]);
  const height = async () => (await page.getByTestId("pc").boundingBox())!.height;
  await expect.poll(height).toBeLessThanOrEqual(page.viewportSize()!.height);
  const fill = async () => {
    const screen = (await page.getByTestId("pc-box").boundingBox())!;
    const last = (await slots.last().boundingBox())!;
    return { right: screen.x + screen.width - (last.x + last.width), bottom: screen.y + screen.height - (last.y + last.height) };
  };
  await expect.poll(async () => (await fill()).right).toBeLessThan(12);
  await expect.poll(async () => (await fill()).bottom).toBeLessThan(12);

  // + asks for a name ("Box #2" unless you type one), adds the box and shows it.
  await page.getByTestId("pc-new-box").click();
  await expect(page.getByTestId("pc-box-name")).toHaveValue("Box #2");
  await page.getByTestId("pc-box-name").fill("Water types");
  await page.getByTestId("pc-box-create").click();
  await expect(page.getByTestId("pc-new-box-dialog")).toHaveCount(0);
  await expect(select.locator("option")).toHaveText(["Main box · 2/60", "Water types · 0/60"]);
  await expect(select).toHaveValue("1");
  await expect(boxed).toHaveCount(0);
  // Back to the Main box with the select; dragging a crinkle turns the select into the boxes: drop on one to move it there.
  await select.selectOption("0");
  await expect(boxed).toHaveCount(2);
  const card = (await boxed.first().boundingBox())!;
  await page.mouse.move(card.x + card.width / 2, card.y + card.height / 2);
  await page.mouse.down();
  await page.mouse.move(card.x + card.width / 2 + 20, card.y + card.height / 2 + 20, { steps: 4 });
  const drops = page.getByTestId("pc-box-drop");
  await expect(drops).toHaveText(["Main box2/60", "Water types0/60"]);
  const target = (await drops.nth(1).boundingBox())!;
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
  await page.mouse.up();
  await expect(page.getByTestId("pc-box-drops")).toHaveCount(0);
  await expect(select.locator("option")).toHaveText(["Main box · 1/60", "Water types · 1/60"]);
  // Holding a dragged crinkle over a box opens it, to drop it in the slot you want.
  {
    const c = (await boxed.first().boundingBox())!;
    await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width / 2 + 20, c.y + c.height / 2 + 20, { steps: 4 });
    const t = (await page.getByTestId("pc-box-drop").nth(1).boundingBox())!;
    await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 4 });
    await page.mouse.move(t.x + t.width / 2 + 2, t.y + t.height / 2, { steps: 2 });
    await page.waitForTimeout(700);
    await page.mouse.move(t.x + t.width / 2 + 4, t.y + t.height / 2, { steps: 2 });
    const slot = (await slots.nth(12).boundingBox())!;
    await page.mouse.move(slot.x + slot.width / 2, slot.y + slot.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(slots.nth(12).getByTestId("box-card")).toHaveCount(1);
    await expect(select).toHaveValue("1");
  }
  await expect(boxed).toHaveCount(2);
  // Dragging within a box.
  await boxed.first().dragTo(slots.nth(29));
  await expect(slots.nth(29).getByTestId("box-card")).toHaveCount(1);
  await expect(select.locator("option")).toHaveText(["Main box · 0/60", "Water types · 2/60"]);
  // The names are saved (plugin storage).
  expect(await page.evaluate(async () => (await import("/src/data/pluginStorage.ts")).getPluginValue("creatures", "boxes", null))).toEqual(["Main box", "Water types"]);

  // A shorter window: still all 60, still filling the screen.
  await page.setViewportSize({ width: 1900, height: 620 });
  await expect.poll(height).toBeLessThanOrEqual(620);
  await expect(slots).toHaveCount(60);
  await expect.poll(async () => (await fill()).bottom).toBeLessThan(12);
});

test("Crinkle: wild crinkle arrive in drops of five at 8:45, 12:00 and 16:30 on workdays, fifteen at most", async ({ page }) => {
  // Monday 14 Dec 2026, 8:00 local time.
  await page.clock.install({ time: new Date(2026, 11, 14, 8, 0) });
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  // The banner is always there: calm with nothing waiting, the week's region in its corner.
  await expect(page.getByTestId("encounter-calm")).toBeVisible();
  await expect(page.getByTestId("region-label")).toHaveText(/Harbor|Highlands/);
  await expect(page.getByTestId("region-scenery")).toHaveCount(1);
  await expect(page.getByTestId("encounter-open")).toHaveCount(0);
  const run = async (minutes: number) => {
    for (let i = 0; i < minutes; i++) await page.clock.fastForward(60_000);
  };
  const grass = page.getByTestId("sidebar-wild");
  const count = page.getByTestId("sidebar-wild-count");

  await run(44);
  await expect(grass).toHaveCount(0);
  // 8:45: the first drop. Locked or not doesn't matter.
  await page.evaluate(() => Object.assign((window as unknown as { __wn: { fakePresence: object } }).__wn.fakePresence, { locked: true }));
  await run(2);
  await expect(count).toHaveText("5");
  await expect(page.getByTestId("encounter-waiting")).toBeVisible();
  await expect(page.getByTestId("encounter-open")).toBeVisible();
  await page.evaluate(() => Object.assign((window as unknown as { __wn: { fakePresence: object } }).__wn.fakePresence, { locked: false }));
  // Away until Tuesday 13:00 (a long jump, like a closed Mac): the drops in between stack up to fifteen.
  await page.clock.fastForward(29 * 60 * 60_000);
  await run(1);
  await expect(count).toHaveText("15");

  // Opening one shows a wild crinkle; the others keep waiting.
  await lookInGrass(page);
  await expect(page.getByTestId("encounter-name")).toHaveText(/Emberkit|Puddlepup|Sproutle/);
  await page.getByTestId("encounter-leave").click();
  await expect(page.getByTestId("encounter-waiting")).toContainText(`14 wild ${NAME}`);
  // Letting it go started the streak over (it isn't shown anywhere: the user's call).
  expect((await page.evaluate(async () => (await import("/src/plugins/creatures/encounterState.ts")).useEncounters.getState().streak))).toBe(0);
});

test("Crinkle: the lead grows friendlier over running time", async ({ page }) => {
  await page.clock.install({ time: new Date(2026, 11, 19, 10, 0) }); // a Saturday: no drops
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  for (let i = 0; i < 120; i++) await page.clock.fastForward(60_000);
  await expect(page.getByTestId("sidebar-wild")).toHaveCount(0);
  // A point per 5 minutes on average; two hours from 50.
  const friendship = await page.evaluate(async () => (await (await import("/src/data/creatures.ts")).listOwned())[0].friendship);
  expect(friendship).toBeGreaterThan(55);
});

test("Crinkle: an encounter that arrives waits in the grass", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  await spawnEncounter(page);
  await expect(page.getByTestId("sidebar-wild")).toBeVisible();
  await spawnEncounter(page);
  await expect(page.getByTestId("sidebar-wild-count")).toHaveText("2");
  // Waiting in the grass doesn't lock anything; out in the open it does (no lining up a counter after a look).
  await expect(page.getByTestId("team-locked")).toHaveCount(0);
  await lookInGrass(page);
  await expect(page.getByTestId("encounter")).toBeVisible();
  await expect(page.getByTestId("team-locked")).toBeVisible();
  await expect(page.getByTestId("team-card").first()).toHaveAttribute("draggable", "false");
  await expect(page.getByTestId("creature-size")).toContainText(" m · ");
  // Friendship starts at the species' value (50 in the starter set); every crinkle is in PokeAPI's Poké Ball for now.
  await expect(page.getByTestId("creature-friendship")).toHaveText("Getting used to you");
  await expect(page.getByTestId("creature-ball")).toHaveText("Poké Ball");
  // Its info button shows its Dex entry in the side panel; closing it goes back to your crinkle.
  const name = (await page.getByTestId("encounter-name").textContent()) ?? "";
  await page.getByTestId("encounter-info").click();
  const aside = page.getByTestId("creatures-aside");
  await expect(aside.getByTestId("dex-name")).toHaveText(name);
  // The side panel's own entry: battle facts first, moves/details/pictures folded until opened.
  await expect(aside.getByTestId("dex-matchups")).toContainText("2×");
  await expect(aside.getByTestId("dex-stats")).toBeVisible();
  await expect(aside.getByTestId("dex-pictures")).toHaveCount(0);
  await expect(aside.getByTestId("dex-moves")).toHaveCount(0);
  await aside.getByTestId("dex-fold-pictures").click();
  await expect(aside.getByTestId("dex-pictures")).toBeVisible();
  await aside.getByTestId("dex-fold-moves").click();
  await expect(aside.getByTestId("dex-move-link").first()).toBeVisible();
  await page.getByTestId("creatures-aside-close").click();
  await expect(page.getByTestId("creatures-aside").getByTestId("dex-detail")).toHaveCount(0);
  // Let it go: the team can be changed again.
  await page.getByTestId("encounter-leave").click();
  await expect(page.getByTestId("team-locked")).toHaveCount(0);
  await expect(page.getByTestId("team-card").first()).toHaveAttribute("draggable", "true");
});

test("Crinkle: battling a wild crinkle with moves until one side faints", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  await spawnEncounter(page);
  await lookInGrass(page);
  await page.getByTestId("encounter-fight").click();

  const battle = page.getByTestId("battle");
  await expect(battle).toHaveAttribute("data-phase", "choose");
  await expect(page.getByTestId("battle-me-hp")).toHaveText(/^\d+ \/ \d+$/);
  // The side panel stays in a battle, showing the crinkle that's out; the wild one's info button shows its Dex entry there.
  const aside = page.getByTestId("creatures-aside");
  await expect(aside).toContainText("In battle");
  await expect(aside.getByTestId("creature-detail")).toBeVisible();
  // The battle sits in the encounter's casing.
  await expect(page.getByTestId("encounter-case").getByTestId("battle")).toBeVisible();
  await page.getByTestId("battle-wild-info").click();
  await expect(aside.getByTestId("dex-name")).toHaveText((await page.getByTestId("battle-wild-name").textContent()) ?? "");
  await page.getByTestId("creatures-aside-close").click();
  await expect(aside.getByTestId("creature-detail")).toBeVisible();
  await page.getByTestId("battle-wild-info").click();
  await page.getByTestId("battle-me-info").click();
  await expect(aside).toContainText("In battle");
  await expect(aside.getByTestId("dex-detail")).toHaveCount(0);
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
  const won = (await battle.getAttribute("data-phase")) === "won";
  if (won) await expect(log).toContainText("Exp. Points");
  else await expect(log).toContainText("Your team has fainted");
  await page.getByTestId("battle-done").click();
  await expect(battle).toHaveCount(0);
  await expect(page.getByTestId("encounter")).toHaveCount(0);
  await expect(page.getByTestId("sidebar-wild")).toHaveCount(0);
  // A win starts a streak; a loss leaves it as it was (0 here).
  expect((await page.evaluate(async () => (await import("/src/plugins/creatures/encounterState.ts")).useEncounters.getState().streak))).toBe(won ? 1 : 0);
});

test("Crinkle: running away ends the battle; a failed try costs the turn", async ({ page }) => {
  // Wide enough for the team as a column (its sprites sized to the rows).
  await page.setViewportSize({ width: 1900, height: 880 });
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  // The team's sprite size with nothing above it, to compare with after the battle.
  const sprite = page.getByTestId("team-sprite").first();
  await expect.poll(async () => (await sprite.boundingBox())?.width ?? 0).toBeGreaterThan(30);
  const before = (await sprite.boundingBox())!.width;
  await spawnEncounter(page);
  await lookInGrass(page);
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
  // The team comes back after the battle with its sprites as big as before (they once stayed tiny).
  await expect.poll(async () => (await sprite.boundingBox())?.width ?? 0).toBeGreaterThan(before - 5);
});

test("Crinkle: throwing balls until the wild crinkle is caught; it joins the team", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  // Several tries: a full-HP crinkle escapes the ball most of the time, and the team may faint first
  // (healed before every try, like a drop does).
  for (let round = 0; round < 10; round++) {
    await page.evaluate(async () => (await import("/src/plugins/creatures/encounterState.ts")).healFully());
    // Balls come from the bag now (ten to start with): plenty for every try.
    await page.evaluate(async () => {
      const bag = await import("/src/plugins/creatures/bag.ts");
      await bag.loadBag();
      if (bag.countOf("poke-ball") < 50) await bag.addItem("poke-ball", 4, 50);
    });
    await spawnEncounter(page);
    await lookInGrass(page);
    if (!(await page.getByTestId("encounter-fight").isEnabled())) break;
    await page.getByTestId("encounter-fight").click();
    const battle = page.getByTestId("battle");
    for (let i = 0; i < 40; i++) {
      const phase = await battle.getAttribute("data-phase");
      if (phase !== "choose") break;
      await page.getByTestId("battle-bag").click();
      await page.locator('[data-testid="battle-catch"][data-item="poke-ball"]').click();
      await expect(battle).not.toHaveAttribute("data-busy", "true");
    }
    const phase = await battle.getAttribute("data-phase");
    await page.getByTestId("battle-done").click();
    if (phase === "caught") {
      await expect(page.getByTestId("team-card")).toHaveCount(2);
      // The player list counts it: a battle won and a crinkle caught.
      await expect
        .poll(() => page.evaluate(async () => {
          const { useCreatures } = await import("/src/plugins/creatures/state.ts");
          const w = window as unknown as { __wn: { fakePlayers: { get(id: string): { battlesWon: number; caught: number } | null } } };
          const me = w.__wn.fakePlayers.get(useCreatures.getState().trainer!.id);
          return me && { won: me.battlesWon >= 1, caught: me.caught >= 1 };
        }))
        .toEqual({ won: true, caught: true });
      return;
    }
  }
  throw new Error("Never caught one in ten encounters");
});

test("Crinkle: buying in the shop, using and giving items from the bag", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  // The starting gift: 500 coins, ten Poké Balls and three Potions.
  await page.getByTestId("open-bag").click();
  await expect(page.getByTestId("bag-coins")).toHaveText("500");
  await page.getByTestId("bag-pockets").getByText("Balls").click();
  await expect(page.locator('[data-testid="bag-item"][data-item="poke-ball"]')).toContainText("×10");
  // The shop: three Potions for 600 is too much, two for 400 aren't.
  await page.getByTestId("open-shop").click();
  await expect(page.getByTestId("shop")).toBeVisible();
  await page.locator('[data-testid="shop-item"][data-item="potion"]').click();
  await expect(page.getByTestId("item-price")).toHaveText("200");
  await page.getByTestId("buy-more").click();
  await page.getByTestId("buy-more").click();
  await expect(page.getByTestId("buy")).toBeDisabled();
  await page.getByTestId("buy-less").click();
  await page.getByTestId("buy").click();
  await expect(page.getByTestId("item-message")).toHaveText("You bought 2 Potions!");
  await expect(page.getByTestId("shop-coins")).toHaveText("100");
  await expect(page.getByTestId("item-panel-count")).toHaveText("In your bag: 5");
  // A Potion on a crinkle at full HP does nothing and isn't used up.
  await page.getByTestId("open-bag").click();
  await page.getByTestId("bag-pockets").getByText("Medicine").click();
  await page.locator('[data-testid="bag-item"][data-item="potion"]').click();
  await page.getByTestId("item-use").click();
  await page.getByTestId("item-target").first().click();
  await expect(page.getByTestId("item-message")).toHaveText("It won't have any effect.");
  await expect(page.getByTestId("item-panel-count")).toHaveText("In your bag: 5");
  // Hurt, it heals 20 HP.
  await page.evaluate(async () => {
    const data = await import("/src/data/creatures.ts");
    const [c] = await data.listOwned();
    await data.updateOwned({ ...c, hp: 1 });
    (await import("/src/plugins/creatures/shared.tsx")).refreshSave();
  });
  // The picker stays open after "no effect".
  await page.getByTestId("item-target").first().click();
  await expect(page.getByTestId("item-message")).toContainText("HP was restored");
  await expect(page.getByTestId("item-panel-count")).toHaveText("In your bag: 4");
  // A Poké Ball can be held: given from the bag's item panel, it leaves the bag.
  await page.getByTestId("bag-pockets").getByText("Balls").click();
  await page.locator('[data-testid="bag-item"][data-item="poke-ball"]').click();
  await page.getByTestId("item-give").click();
  await page.getByTestId("item-target").first().click();
  await expect(page.getByTestId("item-panel-count")).toHaveText("In your bag: 9");
  // Closing the bag shows the crinkle again (the starter is the one picked), holding it near the top.
  await page.getByTestId("open-bag").click();
  await expect(page.getByTestId("creature-held-slot")).toHaveAttribute("data-item", "poke-ball");
  // Hovering it says what it is and does.
  await page.getByTestId("creature-held-slot").hover();
  await expect(page.getByTestId("held-item-hover")).toContainText("Poké Ball");
  await page.mouse.move(0, 0);
  await expect(page.getByTestId("creature-held-name")).toHaveText("Poké Ball");
  await page.getByTestId("creature-take-item").click();
  await expect(page.getByTestId("creature-held-name")).toHaveText("None");
  // Clicking the held item opens the bag next to the crinkle: an item dragged onto the slot is given.
  await page.getByTestId("creature-held-slot").click();
  await expect(page.getByTestId("bag-giving")).toBeVisible();
  await expect(page.getByTestId("creature-detail")).toBeVisible();
  await page.getByTestId("bag-pockets").getByText("Balls").click();
  await page.locator('[data-testid="bag-item"][data-item="poke-ball"]').dragTo(page.getByTestId("creature-held-slot"));
  await expect(page.getByTestId("creature-held-slot")).toHaveAttribute("data-item", "poke-ball");
  await expect(page.locator('[data-testid="bag-item"][data-item="poke-ball"]')).toContainText("×9");
  // Dragged back onto the bag's screen, it goes back in the bag.
  await page.getByTestId("creature-held-slot").dragTo(page.getByTestId("bag-items"));
  await expect(page.getByTestId("creature-held-name")).toHaveText("None");
  await expect(page.locator('[data-testid="bag-item"][data-item="poke-ball"]')).toContainText("×10");
});

test("Crinkle: a crinkle with four moves asks which one to replace, like the games", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await spawnEncounter(page);
  await lookInGrass(page);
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
  await expect(page.getByTestId("learn-text")).toContainText("Keep its four moves?");
  await page.getByTestId("learn-no").click();
  await page.getByTestId("learn-known-move").nth(1).hover();
  await expect(page.getByTestId("learn-details")).toContainText("Growl");
  await page.getByTestId("learn-known-move").nth(1).click();
  await expect(learn).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { answer?: string }).answer)).toBe("growl");
});

test("Crinkle: the side panel says to select a crinkle until one is picked", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  // The starter just chosen is picked. Nothing is after a restart (the pick isn't saved; the browser build starts fresh on a reload, so clear it).
  await expect(page.getByTestId("creature-detail")).toBeVisible();
  await page.evaluate(async () => (await import("/src/plugins/creatures/state.ts")).useCreatures.setState({ mine: null }));
  await expect(page.getByTestId("creature-empty")).toContainText(`Select ${A_NAME}`);
  await page.getByTestId("team-card").first().click();
  await expect(page.getByTestId("creature-detail")).toBeVisible();
  await expect(page.getByTestId("creature-empty")).toHaveCount(0);
  // Clicking it again unselects it.
  await page.getByTestId("team-card").first().click();
  await expect(page.getByTestId("creature-empty")).toBeVisible();
  // The same in the PC (new crinkle fill the team first).
  await addCreatures(page, 6);
  const key = page.getByTestId("box-card").first();
  await key.click();
  await expect(key).toHaveAttribute("data-active", "true");
  await expect(page.getByTestId("creature-detail")).toBeVisible();
  await key.click();
  await expect(key).not.toHaveAttribute("data-active");
  await expect(page.getByTestId("creature-empty")).toBeVisible();
});

test("Crinkle: a move plays Showdown's animation on the field, then clears it", async ({ page }) => {
  // The real timing here (fast mode skips animations).
  await page.addInitScript(() => localStorage.removeItem("forgor.creatures.fast"));
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").filter({ hasText: "Emberkit" }).click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: "Choose Emberkit" }).click();
  await spawnEncounter(page);
  await lookInGrass(page);
  await page.getByTestId("encounter-fight").click();
  const battle = page.getByTestId("battle");
  await expect(battle).toHaveAttribute("data-phase", "choose", { timeout: 15_000 });
  await page.getByTestId("battle-fight").click();
  await page.getByTestId("battle-move").and(page.locator(":enabled")).first().click();
  // Its effect pictures show over the crinkle while it plays…
  await expect.poll(() => page.getByTestId("battle-fx").locator("img").count(), { timeout: 10_000 }).toBeGreaterThan(0);
  // …and are gone once it's done.
  await expect(page.getByTestId("battle-fx").locator("img")).toHaveCount(0, { timeout: 10_000 });
});

test("Crinkle: the weather, screens, hazards and a substitute stay on the field", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").filter({ hasText: "Emberkit" }).click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: "Choose Emberkit" }).click();
  await spawnEncounter(page);
  await lookInGrass(page);
  // Once the wild crinkle is out (its level follows the team's): strong enough to last four turns, with four moves that leave something on the field.
  await page.evaluate(async () => {
    const { listOwned, updateOwned } = await import("/src/data/creatures.ts");
    const { refreshSave } = await import("/src/plugins/creatures/shared.tsx");
    const [c] = (await listOwned()).filter((x) => x.at.place === "team");
    const moves = ["rain-dance", "reflect", "spikes", "substitute"].map((name) => ({ name, pp: 10, maxPp: 10 }));
    await updateOwned({ ...c, level: 60, hp: 999, moves, knownMoves: moves.map((m) => m.name) });
    await refreshSave();
  });
  await page.getByTestId("encounter-fight").click();
  const battle = page.getByTestId("battle");
  const use = async (name: string) => {
    await expect(battle).toHaveAttribute("data-phase", "choose", { timeout: 15_000 });
    await expect(battle).not.toHaveAttribute("data-busy", "");
    await page.getByTestId("battle-fight").click();
    await page.getByTestId("battle-move").filter({ hasText: name }).click();
  };
  await use("Rain Dance");
  await expect(page.getByTestId("battle-weather")).toHaveAttribute("data-weather", "raindance");
  await expect(page.getByTestId("battle-log")).toContainText("It started to rain!");
  await use("Reflect");
  await expect(page.getByTestId("battle-reflect")).toBeVisible();
  await use("Spikes");
  await expect(page.getByTestId("battle-spikes")).toHaveCount(1);
  await use("Substitute");
  await expect(page.locator('[data-testid="battle-mover"][data-substitute]')).toHaveCount(1);
  await expect(page.getByTestId("battle-log")).toContainText("Emberkit put in a substitute!");
});

test("Crinkle: evolving shows the games' screen; Stop keeps it as it is", async ({ page }) => {
  // The real timing here (fast mode skips the screen's flicker).
  await page.addInitScript(() => localStorage.removeItem("forgor.creatures.fast"));
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").filter({ hasText: "Emberkit" }).click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: "Choose Emberkit" }).click();
  // Rare Candies from the bag: one level at a time, up to the level it evolves at (16).
  await page.evaluate(async () => {
    const bag = await import("/src/plugins/creatures/bag.ts");
    await bag.loadBag();
    await bag.addItem("rare-candy", 50, 20);
  });
  await page.getByTestId("open-bag").click();
  await page.getByTestId("bag-pockets").getByText("Medicine").click();
  await page.locator('[data-testid="bag-item"][data-item="rare-candy"]').click();
  const candy = async () => {
    await page.getByTestId("item-use").click();
    await page.getByTestId("item-target").first().click();
  };
  for (let level = 6; level <= 16; level++) {
    await candy();
    if (level < 16) await expect(page.getByTestId("item-panel-count")).toHaveText(`In your bag: ${20 - (level - 5)}`);
  }
  const screen = page.getByTestId("evolution");
  await expect(page.getByTestId("evolution-text")).toHaveText("What? Emberkit is evolving!");
  await page.getByTestId("evolution-stop").click();
  await expect(page.getByTestId("evolution-text")).toHaveText("Huh? Emberkit stopped evolving!");
  await page.getByTestId("evolution-continue").click();
  await expect(screen).toHaveCount(0);
  // The next level asks again; this time it plays out (flicker, flash) and evolves.
  await candy();
  await expect(screen).toHaveAttribute("data-phase", "swap", { timeout: 5000 });
  await expect(page.getByTestId("evolution-text")).toContainText("Congratulations! Your Emberkit evolved into", { timeout: 10000 });
  await page.getByTestId("evolution-continue").click();
  await expect(screen).toHaveCount(0);
  await page.getByTestId("open-bag").click();
  await expect(page.getByTestId("creature-detail-name")).not.toContainText("Emberkit");
  await expect(page.getByTestId("creature-detail")).toContainText("Lv. 17");
});

test("Crinkle: a Rare Candy outside battles asks which move to replace; the old one can be swapped back", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").filter({ hasText: "Emberkit" }).click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: "Choose Emberkit" }).click();
  // Four moves already, none of them Ember (which it learns at 7).
  await page.evaluate(async () => {
    const data = await import("/src/data/creatures.ts");
    const [c] = await data.listOwned();
    await data.updateOwned({ ...c, moves: ["tackle", "growl", "quick-attack", "fire-fang"].map((name) => ({ name, pp: 10, maxPp: 10 })) });
    const bag = await import("/src/plugins/creatures/bag.ts");
    await bag.loadBag();
    await bag.addItem("rare-candy", 50, 5);
  });
  await page.getByTestId("open-bag").click();
  await page.getByTestId("bag-pockets").getByText("Medicine").click();
  await page.locator('[data-testid="bag-item"][data-item="rare-candy"]').click();
  const candy = async () => {
    await page.getByTestId("item-use").click();
    await page.getByTestId("item-target").first().click();
  };
  await candy();
  await expect(page.getByTestId("item-panel-count")).toHaveText("In your bag: 4");
  await candy();
  // Lv. 7: the battle's question, over the team and PC.
  await expect(page.getByTestId("learn-layer")).toBeVisible();
  await expect(page.getByTestId("learn-text")).toContainText("wants to learn the move Ember");
  await page.getByTestId("learn-yes").click();
  await page.getByTestId("learn-known-move").nth(1).click();
  await expect(page.getByTestId("learn-layer")).toHaveCount(0);
  await expect(page.getByTestId("item-message")).toContainText("learned Ember");
  const moves = await page.evaluate(async () => (await (await import("/src/data/creatures.ts")).listOwned())[0].moves.map((m: { name: string }) => m.name));
  expect(moves).toEqual(["tackle", "ember", "quick-attack", "fire-fang"]);

  // Nothing is forgotten: Growl is still known, and goes back in place of Ember from the summary.
  await page.getByTestId("bag-close").click();
  await page.evaluate(async () => (await import("/src/plugins/creatures/state.ts")).useCreatures.setState({ mine: null }));
  await page.getByTestId("team-card").first().click();
  const known = page.getByTestId("creature-move");
  await expect(known).toHaveCount(4);
  await known.nth(1).click();
  const options = page.getByTestId("creature-move-option");
  await expect(options).toHaveText([/Growl/]);
  await options.first().click();
  await expect(page.getByTestId("creature-move-swap")).toHaveCount(0);
  await expect(known.nth(1)).toContainText("Growl");
  await known.nth(1).click();
  await expect(options).toHaveText([/Ember/]);
});

test("Crinkle: a save from before trainers asks your name once; your crinkle keep it as their trainer", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await expect(page.getByTestId("starter-choice")).toBeVisible();
  // Crinkle saved without a trainer (as before trainers existed).
  await addCreatures(page, 2);
  const prompt = page.getByTestId("trainer-prompt");
  await expect(prompt).toBeVisible();
  await expect(page.getByTestId("trainer-ok")).toBeDisabled();
  await page.getByTestId("trainer-name").fill("Misty");
  await page.getByTestId("trainer-ok").click();
  await expect(prompt).toHaveCount(0);
  await page.getByTestId("team-card").first().click();
  await expect(page.getByTestId("creature-trainer")).toHaveText(/^Misty · ID \d{6}$/);
  // Asked once: it's saved (the browser build's data doesn't survive a reload, so read it back).
  const saved = await page.evaluate(async () => (await import("/src/data/pluginStorage.ts")).getPluginValue("creatures", "trainer", null));
  expect(saved).toMatchObject({ name: "Misty" });
});

test("Crinkle: the player list shows every trainer with their stats and strongest crinkle", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);

  // Someone else, as their computer would have uploaded them (species 4 is in the starter set).
  await page.evaluate(() => {
    const w = window as unknown as { __wn: { fakePlayers: { add(p: object): void } } };
    w.__wn.fakePlayers.add({
      id: "00000000-0000-4000-8000-000000000001",
      name: "Misty",
      number: 42,
      battlesWon: 12,
      duelsWon: 1,
      caught: 9,
      dexCaught: 3,
      dexTotal: 6,
      best: { speciesId: 4, pokemonId: 4, formId: null, gender: "female", shiny: false, level: 23, nickname: null },
    });
  });

  await page.getByTestId("open-players").click();
  await expect(page.getByTestId("players")).toBeVisible();
  const rows = page.getByTestId("player-row");
  await expect(rows).toHaveCount(2);
  // Most battles won first; you're marked.
  await expect(rows.first().getByTestId("player-name")).toHaveText("Misty");
  await expect(rows.first().getByTestId("player-won")).toHaveText("12");
  await expect(rows.first().getByTestId("player-dex")).toHaveText("50%");
  await expect(rows.first().getByTestId("player-best-level")).toHaveText("Lv. 23");
  await expect(rows.first().getByTestId("player-best-name")).not.toBeEmpty();
  await expect(rows.nth(1)).toHaveAttribute("data-mine", "true");
  await expect(rows.nth(1).getByTestId("player-name")).toContainText("Ash");
  await expect(rows.nth(1).getByTestId("player-caught")).toHaveText("0");
  await expect(rows.nth(1).getByTestId("player-best-level")).toHaveText("Lv. 5");

  // A player shows in the side panel; the Dex and the list never show together.
  await expect(page.getByTestId("player-empty")).toBeVisible();
  await rows.first().click();
  await expect(page.getByTestId("player-panel-name")).toHaveText("Misty");
  await expect(page.getByTestId("player-panel")).toContainText("3 / 6 · 50%");
  await page.getByTestId("open-dex").click();
  await expect(page.getByTestId("dex-page")).toBeVisible();
  await expect(page.getByTestId("players")).toHaveCount(0);
  await page.getByTestId("open-players").click();
  await expect(page.getByTestId("dex-page")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("players")).toHaveCount(0);
});

const MISTY = "00000000-0000-4000-8000-000000000002";
type Wn = { __wn: Record<string, any> }; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Starts as Ash with a starter, with Misty in the list and online. */
async function duelSetup(page: Page) {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  await page.evaluate((id) => {
    const w = window as unknown as Wn;
    w.__wn.fakePlayers.add({ id, name: "Misty", number: 42, battlesWon: 0, duelsWon: 0, caught: 0, dexCaught: 0, dexTotal: 6, best: null });
    w.__wn.fakeDuels.online(id, "away");
  }, MISTY);
  await expect.poll(() => page.evaluate(async () => (await import("/src/plugins/creatures/duelState.ts")).useDuels.getState().ready)).toBe(true);
}

/** Misty's team, made the way the game makes crinkle. */
const mistyTeam = (page: Page) =>
  page.evaluate(async () => {
    const { makeCreature } = await import("/src/plugins/creatures/game/create.ts");
    const { dexFor, useCreatures } = await import("/src/plugins/creatures/state.ts");
    return [await makeCreature(dexFor(useCreatures.getState().api), 4, 5, "starter")];
  });

test("Crinkle: challenging another player to a duel, which your game runs", async ({ page }) => {
  await duelSetup(page);
  await page.getByTestId("open-players").click();
  const misty = page.getByTestId("player-row").filter({ hasText: "Misty" });
  // Away: in Forgor, not on the Crinkle page.
  await expect(misty.getByTestId("player-presence")).toHaveAttribute("data-status", "away");
  await page.evaluate((id) => (window as unknown as Wn).__wn.fakeDuels.online(id, "online"), MISTY);
  await expect(misty.getByTestId("player-presence")).toHaveAttribute("data-status", "online");
  // You're online yourself while on the Crinkle page.
  await expect.poll(() => page.evaluate(() => Object.values((window as unknown as Wn).__wn.fakeDuels.presence()))).toContain("online");
  await misty.click();
  await page.getByTestId("player-challenge").click();
  await expect(page.getByTestId("duel-outgoing")).toContainText("Waiting for Misty");

  // Misty accepts and sends her team; your game starts the battle.
  const team = await mistyTeam(page);
  const duelId = await page.evaluate(
    ({ id, team }) => {
      const f = (window as unknown as Wn).__wn.fakeDuels;
      const d = f.duels().find((x: { status: string }) => x.status === "pending");
      f.answerAs(id, d.id, true);
      f.sendAs(id, d.id, "team", { name: "Misty", team });
      return d.id as string;
    },
    { id: MISTY, team },
  );
  const battle = page.getByTestId("battle");
  await expect(battle).toBeVisible();
  await expect(page.getByTestId("battle-wild-name")).toContainText("Puddlepup");
  await expect(page.getByTestId("battle-bag")).toBeDisabled();
  await expect(page.getByTestId("battle-run")).toHaveText(/Forfeit/i);
  // The team and PC aren't shown during a duel.
  await expect(page.getByTestId("team")).toHaveCount(0);

  // Misty's game: answers every turn it's sent, going through her moves (some only lower stats).
  let mine = 0;
  for (let i = 0; i < 120; i++) {
    const phase = await battle.getAttribute("data-phase");
    if (phase === "won" || phase === "lost" || phase === "over") break;
    if (phase === "choose" && !(await battle.getAttribute("data-busy"))) {
      await page.getByTestId("battle-fight").click();
      const moves = page.getByTestId("battle-move");
      const usable = await moves.evaluateAll((els) => els.flatMap((el, i) => ((el as HTMLButtonElement).disabled ? [] : [i])));
      await moves.nth(usable[mine++ % usable.length]).click();
    }
    await page.evaluate(
      ({ id, duel }) => {
        const f = (window as unknown as Wn).__wn.fakeDuels;
        const events = f.eventsOf(duel);
        const turns = events.filter((e: { kind: string }) => e.kind === "turn");
        const choices = events.filter((e: { kind: string }) => e.kind === "choice");
        const last = turns.at(-1)?.body.state;
        const lastTurn = turns.at(-1)?.id ?? 0;
        const usable = (last?.moves ?? []).filter((m: { disabled: boolean; pp: number }) => !m.disabled && m.pp > 0);
        if (last?.phase === "choose" && usable.length && !choices.some((c: { id: number }) => c.id > lastTurn))
          f.sendAs(id, duel, "choice", { choice: { move: usable[turns.length % usable.length].slot } });
      },
      { id: MISTY, duel: duelId },
    );
    await page.waitForTimeout(100);
  }
  const end = await battle.getAttribute("data-phase");
  expect(["won", "lost"]).toContain(end);
  await expect(page.getByTestId("battle-log")).toContainText(end === "won" ? "You won the duel!" : "You lost the duel.");
  // The server knows who won; Misty's side got the end too.
  const row = await page.evaluate((duel) => (window as unknown as Wn).__wn.fakeDuels.duels().find((d: { id: string }) => d.id === duel), duelId);
  expect(row.status).toBe("done");
  expect(row.winner).toBe(end === "won" ? row.challenger : MISTY);
  await page.getByTestId("battle-done").click();
  await expect(page.getByTestId("team")).toBeVisible();
  // Nothing of it went into the save: your starter is as it was.
  await expect(page.getByTestId("team-card")).toHaveCount(1);
});

test("Crinkle: accepting a challenge; the challenger's game sends each turn; forfeiting", async ({ page }) => {
  await duelSetup(page);
  const me = await page.evaluate(async () => (await import("/src/plugins/creatures/state.ts")).useCreatures.getState().trainer!.id);
  const duelId = await page.evaluate(({ from, to }) => (window as unknown as Wn).__wn.fakeDuels.challengeAs(from, to).id as string, { from: MISTY, to: me });
  await expect(page.getByTestId("duel-incoming")).toContainText("Misty challenges you to a duel!");
  await expect.poll(() => page.evaluate(() => (window as unknown as Wn).__wn.notifications.sent().map((n: { body: string }) => n.body))).toContain("Misty challenges you to a duel!");
  await page.getByTestId("duel-accept").click();
  await expect(page.getByTestId("duel-starting")).toBeVisible();

  // Misty's game (the test) runs the battle with the team you sent.
  const yours = await page.evaluate((duel) => (window as unknown as Wn).__wn.fakeDuels.eventsOf(duel).find((e: { kind: string }) => e.kind === "team")?.body, duelId);
  expect(yours.name).toBe("Ash");
  expect(yours.team).toHaveLength(1);
  const team = await mistyTeam(page);
  await page.evaluate(
    async ({ team, yours, duel, misty }) => {
      const { DuelBattle } = await import("/src/plugins/creatures/battle/duel.ts");
      const { fighterOf } = await import("/src/plugins/creatures/battleState.ts");
      const { dexFor, useCreatures } = await import("/src/plugins/creatures/state.ts");
      const dex = dexFor(useCreatures.getState().api);
      const host = new DuelBattle({ name: "Misty", team: await Promise.all(team.map((c: never) => fighterOf(dex, c))) }, { name: "Ash", team: await Promise.all(yours.team.map((c: never) => fighterOf(dex, c))) });
      const w = window as unknown as Wn & { host: typeof host; sent: number };
      w.host = host;
      const s = host.state("p2");
      w.sent = s.steps.length;
      w.__wn.fakeDuels.sendAs(misty, duel, "turn", { state: { ...s, log: [] } });
    },
    { team, yours, duel: duelId, misty: MISTY },
  );
  const battle = page.getByTestId("battle");
  await expect(battle).toHaveAttribute("data-phase", "choose");
  await expect(page.getByTestId("battle-log")).toContainText("Misty sent out Puddlepup!");

  // One turn: your move goes to Misty's game, which runs it with hers and sends it back.
  await page.getByTestId("battle-fight").click();
  await page.getByTestId("battle-move").first().click();
  await expect(battle).toHaveAttribute("data-phase", "wait");
  await expect(page.getByTestId("battle-log")).toContainText("Waiting for Misty…");
  await page.evaluate(
    ({ duel, misty }) => {
      const w = window as unknown as Wn & { host: { choose(s: string, c: unknown): void; state(s: string): { steps: unknown[] } }; sent: number };
      const choice = w.__wn.fakeDuels.eventsOf(duel).filter((e: { kind: string }) => e.kind === "choice").at(-1).body;
      w.host.choose("p2", choice.choice);
      w.host.choose("p1", { move: 1 });
      const s = w.host.state("p2");
      w.__wn.fakeDuels.sendAs(misty, duel, "turn", { state: { ...s, steps: s.steps.slice(w.sent), log: [] } });
      w.sent = s.steps.length;
    },
    { duel: duelId, misty: MISTY },
  );
  await expect(page.getByTestId("battle-log")).toContainText("The opposing Puddlepup");

  // Forfeiting: confirmed, then Misty's game ends it.
  if ((await battle.getAttribute("data-phase")) === "choose") {
    await page.getByTestId("battle-run").click();
    await expect(page.getByTestId("learn-text")).toContainText("Forfeit the duel? Misty wins.");
    await page.getByTestId("forfeit-no").click();
    await expect(page.getByTestId("battle-fight")).toBeVisible();
    await page.getByTestId("battle-run").click();
    await page.getByTestId("forfeit-yes").click();
    await expect.poll(() => page.evaluate((duel) => (window as unknown as Wn).__wn.fakeDuels.eventsOf(duel).at(-1).body, duelId)).toEqual({ forfeit: true });
    await page.evaluate(
      ({ duel, misty }) => {
        const w = window as unknown as Wn & { host: { forfeit(s: string): void; state(s: string): { steps: unknown[] } }; sent: number };
        w.host.forfeit("p2");
        const s = w.host.state("p2");
        w.__wn.fakeDuels.sendAs(misty, duel, "turn", { state: { ...s, steps: s.steps.slice(w.sent), log: [] } });
        w.__wn.fakeDuels.endAs(misty, duel, "challenger");
      },
      { duel: duelId, misty: MISTY },
    );
    await expect(battle).toHaveAttribute("data-phase", "lost");
    await expect(page.getByTestId("battle-log")).toContainText("You forfeited the duel.");
  }
  await expect(page.getByTestId("battle-done")).toBeEnabled();
  await page.getByTestId("battle-done").click();
  await expect(page.getByTestId("duel")).toHaveCount(0);
});

test("Crinkle: trading with another player, the games' way", async ({ page }) => {
  await duelSetup(page);
  await page.evaluate(() => localStorage.setItem("forgor.creatures.fast", "1"));
  const before = await page.evaluate(async () => (await import("/src/data/creatures.ts")).listOwned());
  const mine = before[0];
  // Misty's two crinkle (made the game's way, hers as their trainer).
  const offers = await page.evaluate(async (misty) => {
    const { makeCreature } = await import("/src/plugins/creatures/game/create.ts");
    const { dexFor, useCreatures } = await import("/src/plugins/creatures/state.ts");
    const dex = dexFor(useCreatures.getState().api);
    const trainer = { id: misty, name: "Misty", number: 42 };
    return [
      { ...(await makeCreature(dex, 4, 7, "wild")), trainer, friendship: 200, nickname: "Bubbles" },
      { ...(await makeCreature(dex, 2, 9, "wild")), trainer, friendship: 200 },
    ];
  }, MISTY);

  // Misty asks: a notification and a banner, like a duel challenge.
  const me = await page.evaluate(async () => (await import("/src/plugins/creatures/state.ts")).useCreatures.getState().trainer!.id);
  const trade = await page.evaluate(({ from, to }) => (window as unknown as Wn).__wn.fakeDuels.challengeAs(from, to, "trade").id as string, { from: MISTY, to: me });
  await expect(page.getByTestId("duel-incoming")).toContainText("Misty wants to trade with you!");
  await expect.poll(() => page.evaluate(() => (window as unknown as Wn).__wn.notifications.sent().map((n: { body: string }) => n.body))).toContain("Misty wants to trade with you!");
  await page.getByTestId("duel-accept").click();
  const screen = page.getByTestId("trade");
  await expect(screen).toHaveAttribute("data-phase", "choosing");
  // The team stays to pick from, but can't be rearranged.
  await expect(page.getByTestId("team-locked")).toBeVisible();

  // Your only crinkle can't go.
  await page.getByTestId("team-card").first().dragTo(page.getByTestId("trade-mine"));
  await expect(page.getByText(`You can't trade away your only ${NAME}.`)).toBeVisible();
  await expect(page.getByTestId("trade-mine")).not.toHaveAttribute("data-offered", "true");
  // With a second one, you drag your starter onto your offer.
  await addCreatures(page, 1);
  await page.getByTestId("team-card").first().dragTo(page.getByTestId("trade-mine"));
  await expect(page.getByTestId("trade-mine")).toHaveAttribute("data-offered", "true");
  // And a Poké Ball from the Bag (its empty slot opens it), dragged onto the offer.
  await page.getByTestId("trade-add-items").first().click();
  await page.getByTestId("bag-pockets").getByText("Balls").click();
  await page.locator('[data-testid="bag-item"][data-item="poke-ball"]').dragTo(page.getByTestId("trade-mine"));
  await expect(page.getByTestId("trade-mine").locator('[data-testid="trade-item"][data-item="poke-ball"]')).toContainText("×1");
  await expect(page.getByTestId("trade-go")).toBeDisabled();

  // Misty offers; you can see its whole summary.
  const send = (kind: string, body: unknown) => page.evaluate(({ kind, body, trade, misty }) => (window as unknown as Wn).__wn.fakeDuels.sendAs(misty, trade, kind, body) as number, { kind, body, trade, misty: MISTY });
  const offer1 = await send("offer", { creature: offers[0] });
  await expect(page.getByTestId("trade-theirs")).toContainText("Bubbles");
  await page.getByTestId("trade-theirs-info").click();
  await expect(page.getByTestId("creature-trainer")).toContainText("Misty");
  await page.getByTestId("creatures-aside-close").click();

  // Trade? Yes, in the text box.
  await page.getByTestId("trade-go").click();
  await expect(page.getByTestId("trade-text")).toContainText("Trade");
  await expect(page.getByTestId("trade-text")).toContainText("for Misty's Bubbles?");
  await page.getByTestId("trade-yes").click();
  await expect(page.getByTestId("trade-mine-yes")).toBeVisible();
  const myOffer = await page.evaluate(({ trade, me }) => (window as unknown as Wn).__wn.fakeDuels.eventsOf(trade).filter((e: { kind: string; sender: string }) => e.kind === "offer" && e.sender === me).at(-1)?.id as number, { trade, me });

  // Misty changes her pick: both are asked again.
  const offer2 = await send("offer", { creature: offers[1] });
  expect(offer2).toBeGreaterThan(offer1);
  await expect(page.getByTestId("trade-mine-yes")).toHaveCount(0);
  await page.getByTestId("trade-go").click();
  await page.getByTestId("trade-yes").click();
  await expect(page.getByTestId("trade-mine-yes")).toBeVisible();
  await send("confirm", { yes: true, mine: offer2, theirs: myOffer });

  // Both said yes: it goes through, and her crinkle takes your starter's place.
  await expect(screen).toHaveAttribute("data-phase", "done");
  await expect(page.getByTestId("trade-text")).toContainText("Take good care of");
  await expect.poll(() => page.evaluate((trade) => (window as unknown as Wn).__wn.fakeDuels.duels().find((d: { id: string }) => d.id === trade).status, trade)).toBe("done");
  const after = await page.evaluate(async () => (await import("/src/data/creatures.ts")).listOwned());
  expect(after).toHaveLength(2);
  const got = after.find((c: { id: string }) => c.id === offers[1].id)!;
  expect(got.at).toEqual(mine.at);
  expect(got.trainer?.name).toBe("Misty");
  expect(after.some((c: { id: string }) => c.id === mine.id)).toBe(false);
  // Its friendship starts again at its species' base value.
  expect(got.friendship).not.toBe(200);
  await page.getByTestId("trade-done").click();
  await expect(screen).toHaveCount(0);
  await expect(page.getByTestId("team-locked")).toHaveCount(0);
});

test("Crinkle: asking another player to trade; they decline", async ({ page }) => {
  await duelSetup(page);
  await page.getByTestId("open-players").click();
  await page.getByTestId("player-row").filter({ hasText: "Misty" }).click();
  await page.getByTestId("player-trade").click();
  await expect(page.getByTestId("duel-outgoing")).toHaveAttribute("data-kind", "trade");
  await page.evaluate((misty) => {
    const f = (window as unknown as Wn).__wn.fakeDuels;
    const d = f.duels().find((x: { status: string }) => x.status === "pending");
    f.answerAs(misty, d.id, false);
  }, MISTY);
  await expect(page.getByTestId("duel-outgoing")).toHaveCount(0);
  await expect(page.getByText("Misty declined your request.")).toBeVisible();
});

test("Crinkle: the daycare lays an egg four hours after two parents go in; it hatches in the team", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").filter({ hasText: "Puddlepup" }).click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: "Choose Puddlepup" }).click();
  // A female Emberkit and a male Grovehorn (both Field) that knows Razor Leaf, Emberkit's egg move.
  await page.evaluate(async () => {
    const { makeCreature } = await import("/src/plugins/creatures/game/create.ts");
    const { addOwned } = await import("/src/data/creatures.ts");
    const { dexFor, useCreatures } = await import("/src/plugins/creatures/state.ts");
    const { refreshSave } = await import("/src/plugins/creatures/shared.tsx");
    const dex = dexFor(useCreatures.getState().api);
    const mom = await makeCreature(dex, 1, 10, "debug");
    const dad = await makeCreature(dex, 8, 30, "debug");
    await addOwned({ ...mom, gender: "female", nickname: "Mom" });
    await addOwned({ ...dad, gender: "male", nickname: "Dad", moves: [{ name: "razor-leaf", pp: 25, maxPp: 25 }] });
    await refreshSave();
  });
  await expect(page.getByTestId("team-card")).toHaveCount(3);

  await page.getByTestId("open-daycare").click();
  await expect(page.getByTestId("daycare")).toBeVisible();
  await page.getByTestId("team-card").filter({ hasText: "Mom" }).dragTo(page.getByTestId("daycare-slot").nth(0));
  await expect(page.getByTestId("daycare-parent")).toHaveCount(1);
  await page.getByTestId("team-card").filter({ hasText: "Dad" }).dragTo(page.getByTestId("daycare-slot").nth(1));
  await expect(page.getByTestId("daycare-parent")).toHaveCount(2);
  await expect(page.getByTestId("team-card")).toHaveCount(1);
  // The timer runs on the clock: four hours.
  await expect(page.getByTestId("daycare-timer")).toHaveText(/^3:5\d:\d\d$|^4:00:00$/);

  // Four hours later (moved back in time here), the egg is there.
  await page.evaluate(async () => {
    const d = await import("/src/plugins/creatures/daycare.ts");
    d.useDaycare.setState({ since: new Date(Date.now() - 4 * 3600_000 - 1000).toISOString() });
    await d.checkDaycare();
  });
  await expect(page.getByTestId("daycare-status")).toContainText("An Egg is waiting in the nest");
  await expect(page.getByTestId("daycare-egg-dot")).toBeVisible();
  await page.getByTestId("daycare-take-egg").click();
  await expect(page.getByTestId("daycare-note")).toContainText("went to your team");
  // The next timer starts at once.
  await expect(page.getByTestId("daycare-timer")).toBeVisible();

  const egg = page.locator('[data-testid="team-card"][data-egg]');
  await expect(egg).toHaveCount(1);
  await egg.click();
  await expect(page.getByTestId("egg-detail")).toBeVisible();
  await expect(page.getByTestId("egg-words")).toContainText("long time to hatch");
  await expect(page.getByTestId("egg-time")).toContainText("more in your team");
  await expect(page.getByTestId("sidebar-team").getByTestId("egg-sprite")).toHaveCount(1);

  // Warmed up (its time moved on here): the sidebar shows it's ready, and the page hatches it.
  await page.evaluate(async () => {
    const data = await import("/src/data/creatures.ts");
    const { refreshSave } = await import("/src/plugins/creatures/shared.tsx");
    const e = (await data.listOwned()).find((c) => c.egg)!;
    await data.setEggLeft(e.id, 0);
    await refreshSave();
  });
  await expect(page.getByTestId("sidebar-egg-ready")).toBeVisible();
  await expect(page.getByTestId("hatching-text")).toHaveText("Emberkit hatched from the Egg!");
  await page.getByTestId("hatching-continue").click();
  await expect(page.getByTestId("hatching")).toHaveCount(0);
  await expect(page.locator('[data-testid="team-card"][data-egg]')).toHaveCount(0);
  const detail = page.getByTestId("creature-detail");
  await expect(detail).toContainText("Hatched");
  await expect(page.getByTestId("creature-trainer")).toContainText("Ash");
  // Level 1, with the egg move its father knew.
  await expect(detail).toContainText("Lv. 1");
  await expect(page.getByTestId("creature-moves")).toContainText("Razor Leaf");
});

test("Crinkle: two crinkle that can't breed get no timer; the shop sells breeding items", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").filter({ hasText: "Puddlepup" }).click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: "Choose Puddlepup" }).click();
  await page.evaluate(async () => {
    const { makeCreature } = await import("/src/plugins/creatures/game/create.ts");
    const { addOwned } = await import("/src/data/creatures.ts");
    const { dexFor, useCreatures } = await import("/src/plugins/creatures/state.ts");
    const { refreshSave } = await import("/src/plugins/creatures/shared.tsx");
    const dex = dexFor(useCreatures.getState().api);
    await addOwned({ ...(await makeCreature(dex, 1, 10, "debug")), gender: "female", nickname: "Ann" });
    await addOwned({ ...(await makeCreature(dex, 2, 20, "debug")), gender: "female", nickname: "Bea" });
    await refreshSave();
  });
  await page.getByTestId("open-daycare").click();
  await page.getByTestId("team-card").filter({ hasText: "Ann" }).dragTo(page.getByTestId("daycare-slot").nth(0));
  await expect(page.getByTestId("daycare-parent")).toHaveCount(1);
  await page.getByTestId("team-card").filter({ hasText: "Bea" }).dragTo(page.getByTestId("daycare-slot").nth(1));
  await expect(page.getByTestId("daycare-refusal")).toContainText("a female and a male");
  await expect(page.getByTestId("daycare-timer")).toHaveCount(0);
  // Out again: back to the team.
  await page.getByTestId("daycare-parent").first().dragTo(page.getByTestId("team-slot").nth(3));
  await expect(page.getByTestId("daycare-parent")).toHaveCount(1);

  await page.getByTestId("open-shop").click();
  await expect(page.locator('[data-testid="shop-item"][data-item="everstone"]')).toBeVisible();
  await expect(page.locator('[data-testid="shop-item"][data-item="destiny-knot"]')).toBeVisible();
  // Today's evolution item, next to today's special (the starter set's only one is the Leaf Stone), never in the first.
  await expect(page.locator('[data-testid="shop-evolution"][data-item="leaf-stone"]')).toBeVisible();
  await expect(page.locator('[data-testid="shop-special"][data-item="leaf-stone"]')).toHaveCount(0);
});

test("Crinkle: back and forward step through what the page showed, then to the page before", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await addCreatures(page, 2);
  const team = page.getByTestId("team-card");
  await expect(team).toHaveCount(3);
  const nameOf = async (i: number) => (await team.nth(i).getByTestId("creature-name").textContent())!.trim();
  const shown = page.getByTestId("creature-detail-name");
  const back = page.getByTestId("nav-back");
  const forward = page.getByTestId("nav-forward");

  await team.nth(1).click();
  await expect(shown).toContainText(await nameOf(1));
  await team.nth(2).click();
  await expect(shown).toContainText(await nameOf(2));
  await page.getByTestId("open-dex").click();
  await expect(page.getByTestId("dex-page")).toBeVisible();

  // Back: the Dex closes, then the crinkle before shows again.
  await back.click();
  await expect(page.getByTestId("dex-page")).toHaveCount(0);
  await expect(shown).toContainText(await nameOf(2));
  await back.click();
  await expect(shown).toContainText(await nameOf(1));
  // Forward goes the other way.
  await forward.click();
  await expect(shown).toContainText(await nameOf(2));
  // Picking something new drops what was ahead.
  await team.nth(0).click();
  await expect(forward).toBeDisabled();
});

test("Crinkle: right-clicking a crinkle opens the games' menu: Dex, rename, PC, letting it go", async ({ page }) => {
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  const team = page.getByTestId("team-card");
  await expect(team).toHaveCount(1);
  const menu = page.getByTestId("creature-menu");

  // Your only crinkle can't be let go or leave the team.
  await team.first().click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(page.getByTestId("creature-menu-release")).toHaveAttribute("data-disabled", "");
  await expect(page.getByTestId("creature-menu-pc")).toHaveAttribute("data-disabled", "");
  // Open in Dex shows its entry.
  await page.getByTestId("creature-menu-dex").click();
  await expect(page.getByTestId("dex-page")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("dex-page")).toHaveCount(0);

  // Rename opens the name field in the side panel.
  await team.first().click({ button: "right" });
  await page.getByTestId("creature-menu-rename").click();
  await expect(page.getByTestId("creature-nickname")).toBeFocused();
  await page.getByTestId("creature-nickname").fill("Sparky");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("creature-detail-name")).toContainText("Sparky");

  // Send to PC → a box; Add to team brings it back.
  await addCreatures(page, 1);
  await expect(team).toHaveCount(2);
  await team.nth(1).click({ button: "right" });
  await page.getByTestId("creature-menu-pc").click();
  await page.getByTestId("creature-menu-box").first().click();
  await expect(team).toHaveCount(1);
  await expect(page.getByTestId("box-card")).toHaveCount(1);
  await page.getByTestId("box-card").click({ button: "right" });
  await page.getByTestId("creature-menu-team").click();
  await expect(team).toHaveCount(2);
  await expect(page.getByTestId("box-card")).toHaveCount(0);

  // Let it go: asked first (No keeps it), then Bye-bye.
  await team.nth(1).click({ button: "right" });
  await page.getByTestId("creature-menu-release").click();
  await expect(page.getByTestId("creature-release-dialog")).toBeVisible();
  await page.getByTestId("creature-release-no").click();
  await expect(team).toHaveCount(2);
  await team.nth(1).click({ button: "right" });
  await page.getByTestId("creature-menu-release").click();
  await page.getByTestId("creature-release-yes").click();
  await expect(page.getByTestId("creature-release-text")).toContainText("Bye-bye");
  await page.getByTestId("creature-release-ok").click();
  await expect(team).toHaveCount(1);
  await expect(team.first().getByTestId("creature-name")).toContainText("Sparky");
});

test("Crinkle: a PC box sorts by number, level or type; boxes are renamed, reordered and removed", async ({ page }) => {
  await page.setViewportSize({ width: 1900, height: 880 });
  await page.goto("/");
  await enableCrinkle(page);
  await openCreatures(page);
  await page.getByTestId("starter-card").first().click();
  await page.getByTestId("trainer-name").fill("Ash");
  await page.getByRole("button", { name: /^Choose / }).click();
  await addCreatures(page, 11);
  const boxed = page.getByTestId("box-card");
  await expect(boxed).toHaveCount(6);
  const levels = async () => (await boxed.evaluateAll((els) => els.map((e) => Number(/Lv\. (\d+)/.exec(e.getAttribute("title") ?? "")?.[1])))) as number[];

  // Level: highest first, filling the box from its first slot.
  await page.getByTestId("pc-sort").click();
  await page.getByTestId("pc-sort-level").click();
  await expect.poll(levels).toEqual([...(await levels())].sort((a, b) => b - a));
  await expect.poll(async () => page.getByTestId("pc-slot").nth(0).getByTestId("box-card").count()).toBe(1);
  // Number: the save's species ids go up.
  await page.getByTestId("pc-sort").click();
  await page.getByTestId("pc-sort-number").click();
  const numbers = () =>
    page.evaluate(async () => {
      const owned = await (await import("/src/data/creatures.ts")).listOwned();
      return owned.filter((c) => c.at.place === "box").sort((a, b) => (a.at.place === "box" && b.at.place === "box" ? a.at.slot - b.at.slot : 0)).map((c) => c.speciesId);
    });
  await expect.poll(numbers).toEqual([...(await numbers())].sort((a, b) => a - b));
  await page.getByTestId("pc-sort").click();
  await page.getByTestId("pc-sort-type").click();
  await expect(boxed).toHaveCount(6);

  // Manage: add a box, rename it, move it up above the Main box, then remove it (empty).
  const select = page.getByTestId("pc-box-select");
  await page.getByTestId("pc-new-box").click();
  await page.getByTestId("pc-box-create").click();
  await page.getByTestId("pc-manage-boxes").click();
  const rows = page.getByTestId("pc-box-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first().getByTestId("pc-box-remove")).toBeDisabled();
  await rows.nth(1).getByTestId("pc-box-rename").fill("Spare");
  await rows.nth(1).getByTestId("pc-box-rename").press("Enter");
  await expect(select.locator("option")).toHaveText(["Main box · 6/60", "Spare · 0/60"]);
  await rows.nth(1).getByTestId("pc-box-up").click();
  await expect(select.locator("option")).toHaveText(["Spare · 0/60", "Main box · 6/60"]);
  await expect(rows.first().getByTestId("pc-box-rename")).toHaveValue("Spare");
  await rows.first().getByTestId("pc-box-remove").click();
  await expect(rows).toHaveCount(1);
  await page.getByTestId("pc-boxes-done").click();
  await expect(select.locator("option")).toHaveText(["Main box · 6/60"]);
  await expect(boxed).toHaveCount(6);
});
