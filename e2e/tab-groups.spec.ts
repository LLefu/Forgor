import { test, expect, type Page, type Locator } from "@playwright/test";
import { enablePlugin } from "./plugins";

const tabs = (page: Page) => page.getByTestId("tab");
const tab = (page: Page, title: string) => page.locator(`[data-testid="tab"][data-title="${title}"]`);
const bundleOf = (l: Locator) => l.getAttribute("data-bundle");
const titles = (page: Page) => tabs(page).evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetWidth > 0).map((e) => e.getAttribute("data-title")));

async function openNote(page: Page, folder: string, note: string) {
  const row = page.getByTestId(`tree-note-${note}`);
  if (!(await row.isVisible())) await page.getByTestId(`tree-folder-${folder}`).getByTestId("tree-toggle").click();
  await row.dblclick();
}

/** Drags with the mouse in small steps (HTML5 drag events in Chromium), by way of `via`, pausing where `hold` says so. */
async function drag(page: Page, from: Locator, to: number | (() => Promise<number>), opts: { hold?: (page: Page) => Promise<void>; via?: number } = {}) {
  // Tabs slide into place after a drop: read where they are once that's done.
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const box = (await from.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 8, y, { steps: 3 });
  if (opts.via !== undefined) {
    await page.mouse.move(opts.via, y, { steps: 12 });
    // Chromium sends dragover on later moves, throttled: a few small ones so the bar has seen where it is.
    for (const dx of [1, 2, 3]) {
      await page.waitForTimeout(80);
      await page.mouse.move(opts.via + dx, y);
    }
  }
  // A target measured mid-drag (the gap held open for the tab moves the others).
  const toX = typeof to === "number" ? to : await to();
  await page.mouse.move(toX, y, { steps: 12 });
  // Animations settle and the bar plans the drop from where things are.
  await page.waitForTimeout(350);
  await page.mouse.move(toX + 1, y);
  if (opts.hold) await opts.hold(page);
  await page.mouse.up();
}

test("tab groups: each kind together, fold into an icon, drag out of a group (held at its edge first), into another, a new one; + after a browser tab", async ({ page }) => {
  await page.goto("/");
  await openNote(page, "Acme migration", "Project plan");
  await openNote(page, "Internal", "1-on-1 notes");
  await page.getByTestId("nav-all").click();
  await page.getByTestId("nav-plugins").click();
  // Forgor's own pages are one group, the notes another, with a separator between
  await expect.poll(() => titles(page)).toEqual(["Overview", "Todos", "Plugins", "Project plan", "1-on-1 notes"]);
  await expect(page.getByTestId("tab-group")).toHaveCount(2);
  expect(await bundleOf(tab(page, "Todos"))).toBe("auto:app");
  expect(await bundleOf(tab(page, "Project plan"))).toBe("auto:notes");
  await page.waitForTimeout(400);

  // Fold the notes into one icon; a click opens them again
  await tab(page, "Project plan").click({ button: "right" });
  await page.getByTestId("tab-collapse-group").click();
  const folded = page.getByTestId("tab-group-folded");
  await expect(folded).toHaveText("2");
  await expect.poll(() => titles(page)).toEqual(["Overview", "Todos", "Plugins"]);
  await folded.click();
  await expect.poll(() => titles(page)).toEqual(["Overview", "Todos", "Plugins", "Project plan", "1-on-1 notes"]);

  // The small button at the left of the group's box folds it too
  await page.getByTestId("tab-group").nth(1).getByTestId("tab-group-collapse").click();
  await expect(folded).toBeVisible();
  await folded.click();

  // Pulled a little past its group's edge, a tab stays in its group
  const plugins = (await tab(page, "Plugins").boundingBox())!;
  await drag(page, tab(page, "Todos"), plugins.x + plugins.width + 20, {
    hold: async (p) => {
      await expect(p.getByTestId("tab-drop-gap")).toBeVisible();
      await expect(p.getByTestId("tab-group-edge")).toBeVisible();
    },
  });
  expect(await bundleOf(tab(page, "Todos"))).toBe("auto:app");
  await expect.poll(() => titles(page)).toEqual(["Overview", "Plugins", "Todos", "Project plan", "1-on-1 notes"]);

  // Pulled far, into the notes: it joins them
  const last = (await tab(page, "1-on-1 notes").boundingBox())!;
  await drag(page, tab(page, "Todos"), last.x + last.width / 2 + 10);
  await expect.poll(() => bundleOf(tab(page, "Todos"))).toBe("auto:notes");
  await expect.poll(() => titles(page)).toEqual(["Overview", "Plugins", "Project plan", "1-on-1 notes", "Todos"]);

  // Let go in the middle of the gap between two groups (pulled out of its group first, then back): a group of its own
  const between = async () => {
    await page.waitForTimeout(100);
    await page.waitForFunction(() => document.getAnimations().length === 0);
    const [a, b] = await Promise.all([0, 1].map((i) => page.getByTestId("tab-group").nth(i).locator("[data-run-tabs]").boundingBox()));
    return (a!.x + a!.width + b!.x) / 2;
  };
  await drag(page, tab(page, "Todos"), between, { via: (await tab(page, "Overview").boundingBox())!.x + 10 });
  await expect.poll(() => bundleOf(tab(page, "Todos"))).toMatch(/^own:/);
  await expect(page.getByTestId("tab-group")).toHaveCount(3);
  await expect.poll(() => titles(page)).toEqual(["Overview", "Plugins", "Todos", "Project plan", "1-on-1 notes"]);

  // Remove from group (right-click): the tab becomes a group of its own, right after
  await tab(page, "Project plan").click({ button: "right" });
  await page.getByTestId("tab-ungroup").click();
  await expect(page.getByTestId("tab-group")).toHaveCount(4);
  await expect.poll(() => titles(page)).toEqual(["Overview", "Plugins", "Todos", "1-on-1 notes", "Project plan"]);

  // A folded group dragged by its icon moves as one, and stays folded
  await tab(page, "Overview").click({ button: "right" });
  await page.getByTestId("tab-collapse-group").click();
  await expect(folded).toHaveText("2");
  // Different kinds of tabs: one icon of each (Overview's and Plugins')
  await expect(folded.getByTestId("tab-group-icon")).toHaveCount(2);
  const end = (await tab(page, "Project plan").boundingBox())!;
  await drag(page, folded, end.x + end.width + 30);
  await expect.poll(() => titles(page)).toEqual(["Todos", "1-on-1 notes", "Project plan"]);
  await expect(folded).toHaveText("2");
  await expect(page.getByTestId("tab-group").last()).toContainText("2");

  // Groups and folds are remembered (the browser build seeds new notes on a reload, so their tabs go)
  const todosGroup = await bundleOf(tab(page, "Todos"));
  await page.reload();
  await expect(page.getByTestId("tab-group-folded")).toHaveText("2");
  await expect.poll(() => bundleOf(tab(page, "Todos"))).toBe(todosGroup);

  // Middle click on a folded group asks first, right there: Esc keeps it, Enter (Close is focused) closes its tabs
  const chip = page.getByTestId("tab-group-folded");
  await chip.click({ button: "middle" });
  await expect(page.getByTestId("tab-group-close-ask")).toContainText("Close 2 tabs?");
  await expect(page.getByTestId("tab-group-close-confirm")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("tab-group-close-ask")).toHaveCount(0);
  await expect(chip).toBeVisible();
  await chip.click({ button: "middle" });
  await page.keyboard.press("Enter");
  await expect(chip).toHaveCount(0);
});

test("tab groups: just above or below the bar a tab is still held by it; further down it lets go", async ({ page }) => {
  await page.goto("/");
  await openNote(page, "Acme migration", "Project plan");
  await openNote(page, "Internal", "1-on-1 notes");
  await page.getByTestId("nav-all").click();
  await expect.poll(() => titles(page)).toEqual(["Overview", "Todos", "Project plan", "1-on-1 notes"]);
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const t = (await tab(page, "Todos").boundingBox())!;
  const pp = (await tab(page, "Project plan").boundingBox())!;
  const x = t.x + t.width / 2;
  const y = t.y + t.height / 2;
  const nudge = async (tx: number, ty: number) => {
    await page.mouse.move(tx, ty, { steps: 10 });
    for (const d of [1, 2, 3]) {
      await page.waitForTimeout(80);
      await page.mouse.move(tx + d, ty);
    }
  };
  // Down a little and onto the notes: still the bar's (no drop zone), and it lands in the notes group
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 8, y, { steps: 3 });
  await nudge(x, y + 45);
  await expect(page.getByTestId("tab-drop-gap")).toBeVisible();
  await expect(page.getByTestId("drop-zone")).toHaveCount(0);
  await nudge(pp.x + pp.width + 20, y + 45);
  await page.waitForTimeout(300);
  await page.mouse.up();
  await expect.poll(() => bundleOf(tab(page, "Todos"))).toBe("auto:notes");
  await expect.poll(() => titles(page)).toEqual(["Overview", "Project plan", "Todos", "1-on-1 notes"]);

  // Further down it lets go: the page's drop zones take it (a split to the right)
  await page.waitForFunction(() => document.getAnimations().length === 0);
  const t2 = (await tab(page, "Todos").boundingBox())!;
  const main = (await page.getByTestId("main").first().boundingBox())!;
  await page.mouse.move(t2.x + t2.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(t2.x + t2.width / 2 + 8, y, { steps: 3 });
  await nudge(t2.x + t2.width / 2, y + 150);
  await expect(page.getByTestId("drop-zone")).toBeVisible();
  await expect(page.getByTestId("tab-drop-gap")).toHaveCount(0);
  await nudge(main.x + main.width - 20, main.y + main.height / 2);
  await expect(page.getByTestId("drop-zone")).toHaveAttribute("data-side", "right");
  await page.mouse.up();
  await expect(page.getByTestId("group")).toHaveCount(2);
});

test("tab groups: a browser tab shows a + right after it that opens another", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  await expect(tab(page, "New tab")).toHaveAttribute("aria-selected", "true");
  const plus = page.getByTestId("tab-new");
  await expect(plus).toHaveCount(1);
  await plus.click();
  await expect(tabs(page).filter({ hasText: "New tab" })).toHaveCount(2);
  // Typing goes straight to the new tab's box
  await expect(page.getByTestId("browser-new-tab-input")).toBeFocused();
  // Both browser tabs are one group, the + after the shown one
  const browserTabs = tabs(page).filter({ hasText: "New tab" });
  expect(await bundleOf(browserTabs.nth(0))).toBe("auto:plugin:browser");
  expect(await bundleOf(browserTabs.nth(1))).toBe("auto:plugin:browser");
  await expect(browserTabs.nth(1)).toHaveAttribute("aria-selected", "true");
  // Another kind of tab shown: the browser group keeps a + after its last tab, which opens the new tab there
  await page.getByTestId("nav-all").click();
  await expect(plus).toHaveCount(1);
  const last = browserTabs.nth(1);
  expect(await plus.evaluate((el) => el.previousElementSibling?.getAttribute("data-testid"))).toBe("tab");
  expect(await plus.evaluate((el) => (el.previousElementSibling as HTMLElement).dataset.tabId)).toBe(await last.getAttribute("data-tab-id"));
  await plus.click();
  await expect(tabs(page).filter({ hasText: "New tab" })).toHaveCount(3);
  await expect(tabs(page).filter({ hasText: "New tab" }).nth(2)).toHaveAttribute("aria-selected", "true");
  expect(await bundleOf(tabs(page).filter({ hasText: "New tab" }).nth(2))).toBe("auto:plugin:browser");
  await expect(page.getByTestId("browser-new-tab-input")).toBeFocused();
});
