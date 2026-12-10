import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Phase 3 of the Browser: most visited tiles, back/forward lists, error pages, page dialogs and sign-ins,
// camera/microphone per site, clearing data, private tabs. `__wn.fakeBrowser` plays the pages.

type Win = { __wn: { fakeBrowser: Record<string, unknown>; sql: { select<T>(q: string, a?: unknown[]): Promise<T[]> } } };
const fake = <T,>(page: Page, src: string) => page.evaluate((s) => new Function("b", `return (${s})(b)`)((window as unknown as Win).__wn.fakeBrowser) as T, src);
const tabs = (page: Page) => page.getByTestId("tab");
const tabId = async (page: Page) => (await page.getByTestId("browser-page").getAttribute("data-tab"))!;
const visits = (page: Page) => page.evaluate(async () => (await (window as unknown as Win).__wn.sql.select<{ n: number }>("SELECT COUNT(*) AS n FROM browser_visits"))[0].n);

async function start(page: Page) {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
}

/** Opens `url` in the tab shown (from the new tab page or the address bar). */
async function open(page: Page, url: string) {
  const box = page.getByTestId("browser-new-tab-input");
  if (await box.isVisible()) {
    await box.fill(url);
    await box.press("Enter");
  } else {
    await page.getByTestId("browser-address").fill(url);
    await page.getByTestId("browser-address").press("Enter");
  }
}

test("Browser: most visited tiles on the new tab page, back and forward lists", async ({ page }) => {
  await start(page);
  await open(page, "https://often.example/");
  const id = await tabId(page);
  // One at a time: history keeps one visit per address and moment.
  let n = 1;
  await expect.poll(() => visits(page)).toBe(n);
  for (const url of ["https://once.example/", "https://often.example/a", "https://often.example/"]) {
    await fake(page, `(b) => b.navigate("${id}", "${url}")`);
    await expect.poll(() => visits(page)).toBe(++n);
  }

  // Back's list (right-click, or holding it): nearest first; picking one goes there.
  await page.getByTestId("browser-back").click({ button: "right" });
  const list = page.getByTestId("browser-back-list");
  await expect(list.getByTestId("browser-history-entry")).toHaveText(["often.example", "once.example", "often.example"]);
  await list.getByTestId("browser-history-entry").nth(1).click();
  await expect(page.getByTestId("browser-address")).toHaveValue("once.example");
  // Holding forward lists what's ahead.
  const forward = page.getByTestId("browser-forward");
  await forward.hover();
  await page.mouse.down();
  await expect(page.getByTestId("browser-forward-list").getByTestId("browser-history-entry")).toHaveCount(2);
  await page.mouse.up();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("browser-address")).toHaveValue("once.example");

  // A new tab shows the sites visited most, one tile each.
  await page.keyboard.press("ControlOrMeta+t");
  await expect(page.getByTestId("browser-new-tab-page")).toBeVisible();
  const tiles = page.getByTestId("browser-tile");
  await expect(tiles).toHaveCount(2);
  await expect(tiles.first()).toContainText("often.example");
  // Removed: gone until "Show removed sites again".
  await tiles.first().hover();
  await page.getByTestId("browser-tile-remove").first().click();
  await expect(tiles).toHaveCount(1);
  await page.getByTestId("browser-tiles-restore").click();
  await expect(tiles).toHaveCount(2);
  // A tile opens its site in this tab.
  await tiles.filter({ hasText: "once.example" }).click();
  await expect(page.getByTestId("browser-address")).toHaveValue("once.example");
});

test("Browser: error pages, and a bad certificate opened anyway", async ({ page }) => {
  await start(page);
  await open(page, "https://example.com/");
  const id = await tabId(page);

  // A site that can't be found: Forgor's page instead of the webview, with the address that failed.
  await fake(page, `(b) => b.fail("${id}", "https://nope.invalid/")`);
  await expect(page.getByTestId("browser-error")).toBeVisible();
  await expect(page.getByTestId("browser-view")).toHaveCount(0);
  await expect(page.getByTestId("browser-address")).toHaveValue("nope.invalid");
  await expect(page.getByTestId("browser-error-code")).toContainText("-1003");
  await page.getByTestId("browser-error-retry").click();
  await expect(page.getByTestId("browser-error")).toHaveCount(0);
  await expect.poll(() => fake<string[]>(page, "(b) => b.opened.slice(-1)")).toEqual(["https://nope.invalid/"]);

  // A bad certificate: back to safety first, "Proceed (unsafe)" hidden under Details.
  await fake(page, `(b) => b.fail("${id}", "https://self-signed.example/", true)`);
  const error = page.getByTestId("browser-error");
  await expect(error).toHaveAttribute("data-certificate", "true");
  await expect(page.getByTestId("browser-site-info")).toContainText("Not secure");
  await expect(page.getByTestId("browser-error-proceed")).toHaveCount(0);
  await page.getByTestId("browser-error-details").click();
  await page.getByTestId("browser-error-proceed").click();
  await expect(error).toHaveCount(0);
  await expect.poll(() => fake<string[]>(page, "(b) => b.trusted")).toEqual(["self-signed.example"]);
  await expect(page.getByTestId("browser-address")).toHaveValue("self-signed.example");
});

test("Browser: a page's dialogs and sign-in, camera and microphone asked per site", async ({ page }) => {
  await start(page);
  await open(page, "https://example.com/");
  const id = await tabId(page);
  const ask = page.getByTestId("browser-ask");
  const answers = () => fake<{ ask: number; ok: boolean; text?: string; user?: string; password?: string; mute?: boolean }[]>(page, "(b) => b.answers");

  // alert: OK.
  const a1 = await fake<number>(page, `(b) => b.ask("${id}", "alert", { message: "Saved!" })`);
  await expect(ask).toContainText("example.com says");
  await expect(ask).toContainText("Saved!");
  await page.getByTestId("browser-ask-ok").click();
  await expect(ask).toHaveCount(0);
  // confirm: Cancel (Esc too).
  const a2 = await fake<number>(page, `(b) => b.ask("${id}", "confirm", { message: "Delete it?" })`);
  await expect(ask).toHaveAttribute("data-kind", "confirm");
  await page.keyboard.press("Escape");
  // prompt: the typed text, and no more dialogs from this page.
  const a3 = await fake<number>(page, `(b) => b.ask("${id}", "prompt", { message: "Name?", text: "Tommy" })`);
  await expect(page.getByTestId("browser-ask-text")).toHaveValue("Tommy");
  await page.getByTestId("browser-ask-text").fill("Joa");
  await page.getByTestId("browser-ask-mute").check();
  await page.getByTestId("browser-ask-ok").click();
  // A sign-in (HTTP auth), after a wrong password.
  const a4 = await fake<number>(page, `(b) => b.ask("${id}", "auth", { host: "intranet.example", text: "Staff only", failed: true })`);
  await expect(ask).toContainText("Sign in");
  await expect(ask).toContainText("Staff only");
  await expect(ask).toContainText("didn't work");
  await page.getByTestId("browser-ask-user").fill("me");
  await page.getByTestId("browser-ask-password").fill("secret");
  await page.getByTestId("browser-ask-password").press("Enter");
  await expect(ask).toHaveCount(0);
  await expect.poll(answers).toEqual([
    { ask: a1, ok: true, mute: false },
    { ask: a2, ok: false, mute: false },
    { ask: a3, ok: true, text: "Joa", mute: true },
    { ask: a4, ok: true, user: "me", password: "secret" },
  ]);

  // The camera: a bar, remembered for the site.
  const cam = await fake<number>(page, `(b) => b.ask("${id}", "camera-microphone", { host: "meet.example" })`);
  const bar = page.getByTestId("browser-permission");
  await expect(bar).toContainText("meet.example wants to use your camera and microphone");
  await page.getByTestId("browser-permission-allow").click();
  await expect(bar).toHaveCount(0);
  const again = await fake<number>(page, `(b) => b.ask("${id}", "camera", { host: "meet.example" })`);
  await expect.poll(async () => (await answers()).slice(-2)).toEqual([
    { ask: cam, ok: true },
    { ask: again, ok: true },
  ]);
  await expect(bar).toHaveCount(0);
  // Blocked elsewhere: refused without asking.
  const blocked = await fake<number>(page, `(b) => b.ask("${id}", "microphone", { host: "spy.example" })`);
  await page.getByTestId("browser-permission-block").click();
  const later = await fake<number>(page, `(b) => b.ask("${id}", "microphone", { host: "spy.example" })`);
  await expect.poll(async () => (await answers()).slice(-2)).toEqual([
    { ask: blocked, ok: false },
    { ask: later, ok: false },
  ]);

  // The site info popover shows and changes a site's choices, and clears its data.
  await fake(page, `(b) => b.navigate("${id}", "https://meet.example/room")`);
  await page.getByTestId("browser-site-info").click();
  const info = page.getByTestId("browser-site-info-popover");
  await expect(info).toContainText("meet.example");
  await expect(info).toContainText("secure");
  await expect(page.getByTestId("browser-site-camera")).toHaveValue("allow");
  await page.getByTestId("browser-site-camera").selectOption("block");
  await page.getByTestId("browser-site-clear").click();
  await expect.poll(() => fake<string[]>(page, "(b) => b.clearedSites")).toEqual(["meet.example"]);
});

test("Browser: clearing browsing data, and private tabs", async ({ page }) => {
  await start(page);
  await open(page, "https://kept.example/");
  await expect.poll(() => visits(page)).toBe(1);

  // A private tab (the toolbar's menu): the mask, a store of its own, no history.
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-new-private").click();
  await expect(page.getByTestId("browser-private-note")).toBeVisible();
  await expect(page.getByTestId("browser-tiles")).toHaveCount(0);
  await expect(tabs(page).filter({ hasText: "Private tab" })).toHaveAttribute("aria-selected", "true");
  const priv = await tabId(page);
  await open(page, "https://secret.example/");
  await expect.poll(() => fake<string[]>(page, "(b) => b.privateTabs")).toEqual([priv]);
  await fake(page, `(b) => b.navigate("${priv}", "https://secret.example/more")`);
  await page.waitForTimeout(300);
  expect(await visits(page)).toBe(1);
  // Closed: gone for good (not offered by "Reopen closed tab").
  await tabs(page).filter({ hasText: "secret.example" }).getByTestId("tab-close").click();
  await page.evaluate(() => (window as unknown as { __wn: { ui: { getState(): { reopenClosedTab(): void } } } }).__wn.ui.getState().reopenClosedTab());
  await expect(tabs(page).filter({ hasText: "secret.example" })).toHaveCount(0);

  // Clear browsing data: history, cookies and cache over all time.
  await page.getByTestId("nav-browser").click();
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-open-clear").click();
  const dialog = page.getByTestId("browser-clear-dialog");
  await page.getByTestId("browser-clear-range").selectOption("all");
  await page.getByTestId("browser-clear-confirm").click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => fake<unknown[]>(page, "(b) => b.cleared")).toEqual([{ since: 0, cookies: true, cache: true }]);
  await expect.poll(() => visits(page)).toBe(0);
});

test("Browser: closing a tab whose page has unsaved changes asks first", async ({ page }) => {
  await start(page);
  await open(page, "https://editor.example/");
  const id = await tabId(page);
  await fake(page, `(b) => { b.leaveAsks["${id}"] = true; }`);
  const tab = tabs(page).filter({ hasText: "editor.example" });

  // Stay: the tab stays.
  await tab.getByTestId("tab-close").click();
  const ask = page.getByTestId("browser-ask");
  await expect(ask).toHaveAttribute("data-kind", "leave");
  await expect(ask).toContainText("Leave this page?");
  await page.getByTestId("browser-ask-cancel").click();
  await expect(ask).toHaveCount(0);
  await page.waitForTimeout(1800);
  await expect(tab).toHaveCount(1);

  // Leave: it closes.
  await tab.getByTestId("tab-close").click();
  await page.getByTestId("browser-ask-ok").click();
  await expect(tab).toHaveCount(0);
  await expect.poll(() => fake<string[]>(page, "(b) => b.closed")).toContain(id);
});
