import { expect, test, type Page } from "@playwright/test";

const mod = process.platform === "darwin" ? "Meta" : "Control";

async function openNote(page: Page, folder: string, note: string) {
  const row = page.getByTestId(`tree-note-${note}`);
  if (!(await row.isVisible())) await page.getByTestId(`tree-folder-${folder}`).getByTestId("tree-toggle").click();
  await row.click();
  await expect(page.getByTestId("note-title")).toHaveValue(note);
}

async function readVaultFile(page: Page, suffix: string) {
  return page.evaluate(async (s) => {
    const { vault } = (window as unknown as { __wn: { vault: { list(): Promise<{ path: string }[]>; readText(p: string): Promise<string> } } }).__wn;
    const f = (await vault.list()).find((e) => e.path.endsWith(s));
    return f ? vault.readText(f.path) : null;
  }, suffix);
}

test("a tab in a window of its own: same app, its own panel and dialogs, back to the main window when it closes", async ({ page }) => {
  await page.goto("/");
  await openNote(page, "Acme migration", "Project plan");
  await openNote(page, "Internal", "1-on-1 notes");

  // Move to new window (the tab's menu): the tab leaves the main window and opens in a window drawn by the main page
  await page.getByTestId("tab").filter({ hasText: "1-on-1 notes" }).click({ button: "right" });
  const popupOpened = page.waitForEvent("popup");
  await page.getByTestId("tab-new-window").click();
  const win = await popupOpened;
  await expect(win.getByTestId("app-window")).toBeVisible();
  await expect(win.getByTestId("tab")).toHaveText(["1-on-1 notes"]);
  await expect(page.getByTestId("tab").filter({ hasText: "1-on-1 notes" })).toHaveCount(0);
  await expect(win.getByTestId("note-title")).toHaveValue("1-on-1 notes");
  // The app's styles and theme came along
  const bg = (p: Page) => p.evaluate(() => getComputedStyle(document.querySelector('[data-testid="tabbar"]')!).backgroundColor);
  expect(await bg(win)).toBe(await bg(page));

  // Laid out by the same rules as the main window (a blank one has no doctype)
  expect(await win.evaluate(() => document.compatMode)).toBe("CSS1Compat");

  // Typing there saves like anywhere else
  await win.locator(".ProseMirror").first().click();
  await win.keyboard.type(" Written in the other window");
  await expect.poll(() => readVaultFile(page, "1-on-1 notes.md"), { timeout: 10_000 }).toContain("Written in the other window");

  // Shortcuts work in it, and the quick open shows in the window worked in
  await win.locator(".ProseMirror").first().click();
  await win.keyboard.press(`${mod}+p`);
  await expect(win.getByTestId("search-overlay")).toBeVisible();
  await expect(page.getByTestId("search-overlay")).toHaveCount(0);
  await win.keyboard.press("Escape");
  await expect(win.getByTestId("search-overlay")).toHaveCount(0);

  // New tabs open in the window worked in last: the sidebar is the main window's
  await page.getByTestId("nav-all").click();
  await expect(page.getByTestId("tab").filter({ hasText: "Todos" })).toHaveCount(1);
  await expect(win.getByTestId("tab")).toHaveCount(1);

  // Its own right-hand panel: a todo clicked there opens next to it
  await page.getByTestId("tab").filter({ hasText: "Todos" }).click({ button: "right" });
  const secondOpened = page.waitForEvent("popup");
  await page.getByTestId("tab-new-window").click();
  const second = await secondOpened;
  await expect(second.getByTestId("tab")).toHaveText(["Todos"]);
  await second.getByTestId("todo-row").first().click();
  await expect(second.getByTestId("todo-detail")).toBeVisible();
  await expect(page.getByTestId("todo-detail")).toHaveCount(0);
  // Menus open in the window too
  await second.getByTestId("tab").click({ button: "right" });
  await second.getByTestId("tab-move-window").click();
  await second.getByTestId("tab-window-main").click();
  // Its last tab left: the window closes
  await expect.poll(() => second.isClosed()).toBe(true);
  await expect(page.getByTestId("tab").filter({ hasText: "Todos" })).toHaveCount(1);

  // Opening a view that's open in the other window shows it there instead of opening it twice
  await page.getByTestId("tree-note-1-on-1 notes").click();
  await expect(page.getByTestId("tab").filter({ hasText: "1-on-1 notes" })).toHaveCount(0);
  await expect(win.getByTestId("group")).toHaveAttribute("data-active", "true");

  // Closing the window gives its tabs back to the main window, and they're saved that way
  await win.close();
  await expect(page.getByTestId("tab").filter({ hasText: "1-on-1 notes" })).toHaveCount(1);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("forgor.tabs")!));
  expect(saved.windows).toEqual([]);
});

test("windows come back after a restart", async ({ page }) => {
  // A page, not a note: the browser build seeds new demo notes (new ids) on every load.
  await page.goto("/");
  await page.getByTestId("nav-all").click();
  await page.getByTestId("tab").filter({ hasText: "Todos" }).click({ button: "right" });
  const opened = page.waitForEvent("popup");
  await page.getByTestId("tab-new-window").click();
  await expect((await opened).getByTestId("tab")).toHaveText(["Todos"]);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("forgor.tabs")!));
  expect(saved.windows).toHaveLength(1);

  const reopened = page.waitForEvent("popup");
  await page.reload();
  const again = await reopened;
  await expect(again.getByTestId("tab")).toHaveText(["Todos"]);
  await expect(page.getByTestId("tab").filter({ hasText: "Todos" })).toHaveCount(0);
});

test("a tab let go outside every window gets a window of its own", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-all").click();
  const opened = page.waitForEvent("popup");
  // Playwright can't drag past the window's edge: the drag's own events, ending far off screen with nothing taking it
  await page.getByTestId("tab").filter({ hasText: "Todos" }).evaluate((tab) => {
    const dataTransfer = new DataTransfer();
    tab.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
    tab.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer, screenX: 20000, screenY: 20000 }));
  });
  await expect((await opened).getByTestId("tab")).toHaveText(["Todos"]);
  await expect(page.getByTestId("tab").filter({ hasText: "Todos" })).toHaveCount(0);

  // Let go inside a window (an Esc, or a spot that takes nothing): it stays
  await page.getByTestId("tab").first().evaluate((tab) => {
    const dataTransfer = new DataTransfer();
    const r = tab.getBoundingClientRect();
    tab.dispatchEvent(new DragEvent("dragstart", { bubbles: true, dataTransfer }));
    tab.dispatchEvent(new DragEvent("dragend", { bubbles: true, dataTransfer, screenX: window.screenX + r.left + 5, screenY: window.screenY + r.top + 80 }));
  });
  await page.waitForTimeout(300);
  await expect(page.getByTestId("tab")).toHaveCount(1);
});

test("a sidebar page opens in a new window from its menu, and moves between windows", async ({ page }) => {
  await page.goto("/");
  // Not open yet: "Open in new window"
  await page.getByTestId("nav-all").click({ button: "right" });
  await expect(page.getByTestId("nav-all-new-window")).toHaveText("Open in new window");
  const opened = page.waitForEvent("popup");
  await page.getByTestId("nav-all-new-window").click();
  const second = await opened;
  await expect(second.getByTestId("tab")).toHaveText(["Todos"]);
  await expect(page.getByTestId("tab").filter({ hasText: "Todos" })).toHaveCount(0);

  // Another page into that existing window, from the sidebar
  await page.getByTestId("nav-overview").click({ button: "right" });
  await page.getByTestId("nav-overview-move-window").click();
  await page.getByTestId("nav-overview-window-2").click();
  await expect(second.getByTestId("tab")).toHaveText(["Todos", "Overview"]);

  // A tab's menu lists the other windows too
  await second.getByTestId("tab").filter({ hasText: "Overview" }).click({ button: "right" });
  await second.getByTestId("tab-move-window").click();
  await second.getByTestId("tab-window-main").click();
  await expect(page.getByTestId("tab").filter({ hasText: "Overview" })).toHaveCount(1);
  await expect(second.getByTestId("tab")).toHaveText(["Todos"]);
});

test("a note opens in a new window from the explorer's menu, and moves between windows", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("tree-folder-Acme migration").getByTestId("tree-toggle").click();
  await page.getByTestId("tree-note-Project plan").click({ button: "right" });
  await expect(page.getByTestId("note-menu-new-window")).toHaveText("Open in new window");
  const opened = page.waitForEvent("popup");
  await page.getByTestId("note-menu-new-window").click();
  const second = await opened;
  await expect(second.getByTestId("tab")).toHaveText(["Project plan"]);
  await expect(second.getByTestId("note-title")).toHaveValue("Project plan");

  // Open there now: its menu offers the main window
  await page.getByTestId("tree-note-Project plan").click({ button: "right" });
  await expect(page.getByTestId("note-menu-new-window")).toHaveText("Move to new window");
  await page.getByTestId("note-menu-move-window").click();
  await page.getByTestId("note-menu-window-main").click();
  await expect(page.getByTestId("tab").filter({ hasText: "Project plan" })).toHaveCount(1);
});
