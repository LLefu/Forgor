import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build has no web pages in tabs: `__wn.fakeBrowser` (src/platform/browser.ts) plays their part.

type Fake = {
  pages: Record<string, { url: string; zoom: number; shown: boolean }>;
  opened: string[];
  closed: string[];
  devtools: string[];
  titles: Record<string, string>;
  navigate(tab: string, url: string): void;
  press(tab: string, id: string): void;
  link(tab: string, url: string, background?: boolean): void;
};
const fake = <T,>(page: Page, src: string) => page.evaluate((s) => new Function("b", `return (${s})(b)`)((window as unknown as { __wn: { fakeBrowser: Fake } }).__wn.fakeBrowser) as T, src);
const tabs = (page: Page) => page.getByTestId("tab");
const tabId = async (page: Page) => (await page.getByTestId("browser-page").getAttribute("data-tab"))!;

test("Browser: tabs with an address bar that searches, back and forward, links in new tabs, reopening", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();

  // A new tab: one box, focused, that takes an address or a search.
  await expect(tabs(page).filter({ hasText: "New tab" })).toHaveAttribute("aria-selected", "true");
  const box = page.getByTestId("browser-new-tab-input");
  await expect(box).toBeFocused();
  await expect(page.getByTestId("browser-back")).toBeDisabled();
  await box.fill("example.com");
  await box.press("Enter");
  await expect(page.getByTestId("browser-address")).toHaveValue("example.com");
  await expect(tabs(page).filter({ hasText: "example.com" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => fake<string[]>(page, "(b) => b.opened")).toEqual(["https://example.com/"]);
  const first = await tabId(page);
  await expect.poll(() => fake<boolean>(page, `(b) => b.pages["${first}"].shown`)).toBe(true);

  // Words are searched (Google unless another engine is picked); the whole address shows while editing.
  const address = page.getByTestId("browser-address");
  await address.click();
  await expect(address).toHaveValue("https://example.com/");
  await address.fill("forgor notes");
  await address.press("Enter");
  await expect(address).toHaveValue("www.google.com/search?q=forgor%20notes");
  await page.getByTestId("browser-back").click();
  await expect(address).toHaveValue("example.com");
  await expect(page.getByTestId("browser-back")).toBeDisabled();
  await page.getByTestId("browser-forward").click();
  await expect(address).toHaveValue("www.google.com/search?q=forgor%20notes");

  // The page moves by itself (a link clicked in it): the bar and the tab follow, with the page's title.
  await fake(page, `(b) => { b.titles["https://forgor.app/docs"] = "Forgor docs"; b.navigate("${first}", "https://forgor.app/docs"); }`);
  await expect(address).toHaveValue("forgor.app/docs");
  await expect(tabs(page).filter({ hasText: "Forgor docs" })).toHaveCount(1);

  // A page's own new window (target=_blank) gets a tab of its own, shown.
  await fake(page, `(b) => b.link("${first}", "https://news.example.org/story")`);
  await expect(tabs(page).filter({ hasText: "news.example.org" })).toHaveAttribute("aria-selected", "true");
  await expect(address).toHaveValue("news.example.org/story");
  const second = await tabId(page);
  expect(second).not.toBe(first);
  await expect.poll(() => fake<boolean>(page, `(b) => b.pages["${first}"].shown`)).toBe(false);

  // The sidebar's Browser goes to the tab used last, it doesn't make another.
  await page.getByTestId("nav-overview").click();
  await page.getByTestId("nav-browser").click();
  await expect(tabs(page).filter({ hasText: "news.example.org" })).toHaveAttribute("aria-selected", "true");
  await expect(tabs(page).filter({ hasText: /Forgor docs|news\.example\.org/ })).toHaveCount(2);

  // Closing the tab closes its page; reopening it (⌘⇧T) loads the address again.
  await tabs(page).filter({ hasText: "news.example.org" }).getByTestId("tab-close").click();
  await expect.poll(() => fake<string[]>(page, "(b) => b.closed")).toEqual([second]);
  await page.evaluate(() => (window as unknown as { __wn: { ui: { getState(): { reopenClosedTab(): void } } } }).__wn.ui.getState().reopenClosedTab());
  await expect(tabs(page).filter({ hasText: "news.example.org" })).toHaveAttribute("aria-selected", "true");
  await expect(address).toHaveValue("news.example.org/story");
  await expect.poll(() => fake<string | undefined>(page, `(b) => b.pages["${second}"] && b.pages["${second}"].url`)).toBe("https://news.example.org/story");

  // ⌘T in a page: a new tab.
  await fake(page, `(b) => b.press("${second}", "new-tab")`);
  await expect(page.getByTestId("browser-new-tab-input")).toBeFocused();
  await expect(tabs(page)).toHaveCount(5); // Plugins, Overview, two pages, the new tab
});

test("Browser: find on the page, zoom per site, device widths, the inspector", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  await page.getByTestId("browser-new-tab-input").fill("https://forgor.app/");
  await page.getByTestId("browser-new-tab-input").press("Enter");
  await expect(page.getByTestId("browser-address")).toHaveValue("forgor.app");
  const id = await tabId(page);

  // ⌘F pressed in the page opens Forgor's find bar.
  await fake(page, `(b) => b.press("${id}", "find")`);
  const find = page.getByTestId("browser-find");
  await expect(find.getByLabel("Find on this page")).toBeFocused();
  await find.getByLabel("Find on this page").fill("forgor");
  await expect(page.getByTestId("browser-find-count")).toHaveText("1 of 3");
  await find.getByLabel("Find on this page").press("Enter");
  await expect(page.getByTestId("browser-find-count")).toHaveText("2 of 3");
  await find.getByLabel("Find on this page").press("Escape");
  await expect(find).toHaveCount(0);

  // ⌘+ in the page zooms that site, for every tab on it; the chip puts it back.
  await fake(page, `(b) => b.press("${id}", "zoom-in")`);
  await expect(page.getByTestId("browser-zoom")).toHaveText("110%");
  await expect.poll(() => fake<number>(page, `(b) => b.pages["${id}"].zoom`)).toBe(1.1);
  await fake(page, `(b) => b.navigate("${id}", "https://example.com/")`);
  await expect(page.getByTestId("browser-zoom")).toHaveCount(0);
  await expect.poll(() => fake<number>(page, `(b) => b.pages["${id}"].zoom`)).toBe(1);
  await page.getByTestId("browser-back").click();
  await expect(page.getByTestId("browser-zoom")).toHaveText("110%");
  await page.getByTestId("browser-zoom").click();
  await expect(page.getByTestId("browser-zoom")).toHaveCount(0);

  // Phone width: the page's area is 375 px wide, centred.
  await page.getByTestId("browser-device-phone").click();
  await expect(page.getByTestId("browser-area")).toHaveAttribute("data-device", "phone");
  expect((await page.getByTestId("browser-view").boundingBox())!.width).toBeCloseTo(375, 0);
  // Responsive (the Hubspot tab's frame): any size, dragged at its edges, remembered.
  await page.getByTestId("browser-device-responsive").click();
  await expect(page.getByTestId("browser-area")).toHaveAttribute("data-device", "responsive");
  const handle = (await page.getByTestId("browser-resize-right").boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 - 50, handle.y + handle.height / 2, { steps: 3 });
  await page.mouse.move(handle.x + handle.width / 2 - 100, handle.y + handle.height / 2, { steps: 3 });
  await page.mouse.up();
  // 1024 to start, 200 narrower, never wider than the area (less its padding)
  const wide = Math.round(Math.min(824, (await page.getByTestId("browser-area").boundingBox())!.width - 32));
  await expect(page.getByTestId("browser-responsive-size")).toHaveText(`${wide} × full`);
  await expect.poll(() => page.getByTestId("browser-view").evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(wide);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("forgor.browser.responsive")))!)).toEqual({ width: wide, height: null });
  await page.getByTestId("browser-device-desktop").click();

  await page.getByTestId("browser-inspect").click();
  expect(await fake<string[]>(page, "(b) => b.devtools")).toEqual([id]);
});

test("Middle click on a link: a new browser tab right after the tab it was clicked in, behind it", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const box = page.getByTestId("browser-new-tab-input");
  await box.fill("example.com");
  await box.press("Enter");
  const first = await tabId(page);
  await page.getByTestId("nav-overview").click();
  await expect(tabs(page).filter({ hasText: "Overview" })).toHaveAttribute("aria-selected", "true");
  const labels = () => tabs(page).evaluateAll((els) => els.map((el) => el.textContent?.trim() ?? ""));

  // In a browser tab's page (the browser plugin is on, its "open links" setting off).
  await tabs(page).filter({ hasText: "example.com" }).click();
  await fake(page, `(b) => b.link("${first}", "https://middle.example.org/a", true)`);
  await expect(tabs(page).filter({ hasText: "middle.example.org" })).toHaveCount(1);
  await expect(tabs(page).filter({ hasText: "example.com" })).toHaveAttribute("aria-selected", "true");
  let order = await labels();
  expect(order.findIndex((l) => l.includes("middle.example.org"))).toBe(order.findIndex((l) => l.includes("example.com")) + 1);

  // In one of Forgor's own pages: it joins that tab's group, right after it.
  await tabs(page).filter({ hasText: "Overview" }).click();
  await page.evaluate(() => {
    const a = document.createElement("a");
    a.href = "https://forgor-page.example.net/";
    a.textContent = "A web link";
    a.dataset.testid = "test-link";
    document.querySelector("main")!.prepend(a);
  });
  await page.getByTestId("test-link").click({ button: "middle" });
  await expect(tabs(page).filter({ hasText: "forgor-page.example.net" })).toHaveCount(1);
  await expect(tabs(page).filter({ hasText: "Overview" })).toHaveAttribute("aria-selected", "true");
  order = await labels();
  expect(order.findIndex((l) => l.includes("forgor-page.example.net"))).toBe(order.findIndex((l) => l.includes("Overview")) + 1);
  const bundle = (text: string) => tabs(page).filter({ hasText: text }).getAttribute("data-bundle");
  expect(await bundle("forgor-page.example.net")).toBe(await bundle("Overview"));

  // Reported by a site's tab (Slack, HubSpot…): the same, one tab each.
  await page.evaluate(() => (window as unknown as { __wn: { fakeMiddleClick(u: string, f: string): void } }).__wn.fakeMiddleClick("https://site-tab.example.com/", "hubspot"));
  await expect(tabs(page).filter({ hasText: "site-tab.example.com" })).toHaveCount(1);
});

test("Browser: the ad blocker's shield counts what was blocked and turns blocking off for one site; its settings", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const box = page.getByTestId("browser-new-tab-input");
  await box.fill("www.example.com");
  await box.press("Enter");
  // On by default with AdGuard's Base, Tracking Protection and Dutch lists.
  await expect.poll(() => fake<unknown>(page, "(b) => b.adblock.settings")).toEqual({ on: true, lists: [2, 3, 8], allowed: [] });
  const id = await tabId(page);
  await fake(page, `(b) => b.block("${id}", 7)`);
  await expect(page.getByTestId("browser-adblock-count")).toHaveText("7");

  await page.getByTestId("browser-adblock").click();
  await expect(page.getByTestId("browser-adblock-popover")).toContainText("Block ads on example.com");
  await page.getByTestId("browser-adblock-site").click();
  await expect.poll(() => fake<string[]>(page, "(b) => b.adblock.settings.allowed")).toEqual(["example.com"]);
  await expect(page.getByTestId("browser-adblock-count")).toHaveCount(0);

  await page.getByRole("button", { name: "Ad blocker settings" }).click();
  const settings = page.getByTestId("browser-adblock-settings");
  await expect(settings).toBeVisible();
  await expect(page.getByTestId("browser-adblock-status")).toContainText("rules");
  await page.getByTestId("browser-adblock-list-8").uncheck();
  await expect.poll(() => fake<number[]>(page, "(b) => b.adblock.settings.lists")).toEqual([2, 3]);
  await settings.getByRole("button", { name: "example.com ×" }).click();
  await expect.poll(() => fake<string[]>(page, "(b) => b.adblock.settings.allowed")).toEqual([]);
  await page.getByTestId("browser-adblock-update").click();
  await expect.poll(() => fake<number>(page, "(b) => b.adblock.updates")).toBe(1);
  await page.getByTestId("browser-adblock-on").click();
  await expect.poll(() => fake<boolean>(page, "(b) => b.adblock.settings.on")).toBe(false);
});

test("Browser: a tab's speaker mutes it; Duplicate, Mute and Pin in its menu", async ({ page }) => {
  await page.goto("/?empty");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const box = page.getByTestId("browser-new-tab-input");
  await box.fill("example.com");
  await box.press("Enter");
  const tab = tabs(page).filter({ hasText: "example.com" });
  await expect(tab).toHaveAttribute("aria-selected", "true");
  const id = await tabId(page);
  await expect.poll(() => fake<boolean>(page, `(b) => !!b.pages["${id}"]?.shown`)).toBe(true);

  // No speaker while it's quiet; one while it plays, which mutes it.
  await expect(tab.getByTestId("tab-sound")).toHaveCount(0);
  await fake(page, `(b) => b.sound("${id}", true)`);
  const speaker = tab.getByTestId("tab-sound");
  await expect(speaker).toBeVisible();
  await speaker.click();
  await expect(speaker).toHaveAttribute("data-muted", "true");
  await expect.poll(() => fake<boolean>(page, `(b) => b.pages["${id}"].muted`)).toBe(true);
  // Muted, it stays visible when the sound stops; the menu unmutes it.
  await fake(page, `(b) => b.sound("${id}", false)`);
  await expect(speaker).toBeVisible();
  await tab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Unmute tab" }).click();
  await expect(tab.getByTestId("tab-sound")).toHaveCount(0);
  await expect.poll(() => fake<boolean>(page, `(b) => b.pages["${id}"].muted`)).toBe(false);

  // Duplicate: the same address in a new tab right after it.
  await tab.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Duplicate tab" }).click();
  const copies = tabs(page).filter({ hasText: "example.com" });
  await expect(copies).toHaveCount(2);
  await expect(copies.nth(1)).toHaveAttribute("aria-selected", "true");

  // Pin: first, with its title and a pin where the close button is.
  await copies.nth(1).click({ button: "right" });
  await page.getByTestId("tab-pin").click();
  const pinned = page.locator('[data-testid="tab"][data-pinned]');
  await expect(pinned).toHaveCount(1);
  await expect(tabs(page).first()).toHaveAttribute("data-pinned", "true");
  await expect(pinned).toContainText("example.com");
  await expect(pinned.getByTestId("tab-pinned-mark")).toBeVisible();
  await pinned.click({ button: "right" });
  await page.getByTestId("tab-pin").click();
  await expect(pinned).toHaveCount(0);

  // A pinned page closes like any tab, and comes back pinned when opened again.
  const plugins = tabs(page).filter({ hasText: "Plugins" });
  await plugins.click({ button: "right" });
  await page.getByTestId("tab-pin").click();
  await expect(tabs(page).first()).toHaveAttribute("data-title", "Plugins");
  await plugins.click();
  await page.keyboard.press("ControlOrMeta+w");
  await expect(plugins).toHaveCount(0);
  await page.getByTestId("nav-plugins").click();
  await expect(tabs(page).first()).toHaveAttribute("data-title", "Plugins");
  await expect(tabs(page).first()).toHaveAttribute("data-pinned", "true");
});

test("Browser: downloads open the toolbar's popout, all of them are on the Downloads page; history's popout", async ({ page }) => {
  type Downloads = { send(e: object): void; opened: number[]; revealed: number[] };
  const dl = <T,>(src: string) => page.evaluate((s) => new Function("d", `return (${s})(d)`)((window as unknown as { __wn: { fakeDownloads: Downloads } }).__wn.fakeDownloads) as T, src);
  await page.goto("/?empty");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const box = page.getByTestId("browser-new-tab-input");
  await box.fill("example.com");
  await box.press("Enter");
  const id = await tabId(page);
  await expect.poll(() => fake<boolean>(page, `(b) => !!b.pages["${id}"]?.shown`)).toBe(true);

  // A download in this tab: the popout drops down (no notice), the button turns while it runs.
  await dl(`(d) => d.send({ id: 1, source: "Browser", name: "report.pdf", state: "started", tab: "${id}" })`);
  const popout = page.getByTestId("browser-downloads-popout");
  await expect(popout).toBeVisible();
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await expect(page.getByTestId("browser-downloads-button")).toHaveAttribute("data-busy", "true");
  await expect(popout.getByTestId("download-row")).toHaveText(/report\.pdf.*Downloading…/);
  await dl(`(d) => d.send({ id: 1, source: "Browser", name: "report.pdf", state: "done", tab: "${id}" })`);
  await expect(popout.getByTestId("download-row")).toHaveText(/report\.pdf.*1\.2 MB · example\.com/);
  await expect(page.getByTestId("browser-downloads-button")).not.toHaveAttribute("data-busy");
  await popout.getByTestId("download-reveal").click();
  await expect(popout).toHaveCount(0);
  expect(await dl<number[]>("(d) => d.revealed")).toEqual([1]);

  // Slack's still get a notice, and join the list.
  await dl(`(d) => d.send({ id: 2, source: "Slack", name: "notes.zip", state: "started" })`);
  await dl(`(d) => d.send({ id: 2, source: "Slack", name: "notes.zip", state: "done" })`);
  await expect(page.getByTestId("notice")).toHaveText(/notes\.zip/);

  // Show all: the Downloads page, searchable, a day at a time.
  await page.getByTestId("browser-downloads-button").click();
  await expect(popout.getByTestId("download-row")).toHaveCount(2);
  await page.getByTestId("browser-downloads-show-all").click();
  await expect(page.getByTestId("browser-library")).toHaveAttribute("data-section", "downloads");
  const rows = page.getByTestId("browser-library").getByTestId("download-row");
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("browser-library").getByRole("heading", { name: "Today" })).toBeVisible();
  await page.getByTestId("downloads-search").fill("slack");
  await expect(rows).toHaveCount(1);
  await rows.first().getByTestId("download-open").click();
  expect(await dl<number[]>("(d) => d.opened")).toEqual([2]);
  await rows.first().hover();
  await rows.first().getByTestId("download-forget").click();
  await expect(rows).toHaveCount(0);
  await page.getByTestId("downloads-search").fill("");
  await expect(rows).toHaveCount(1);

  // A PDF opens in a browser tab of its own, not in another app.
  await rows.first().getByTestId("download-open").click();
  expect(await dl<number[]>("(d) => d.opened")).toEqual([2]);
  await expect(tabs(page).filter({ hasText: "report.pdf" })).toHaveCount(1);
  const pdfTab = await tabId(page);
  expect(await fake<string>(page, `(b) => b.pages["${pdfTab}"]?.url`)).toBe("file:///Users/me/Downloads/report.pdf");

  // History's popout: the newest pages, and the full history.
  await tabs(page).filter({ hasText: "example.com" }).click();
  await page.getByTestId("browser-history-button").click();
  await expect(page.getByTestId("browser-history-popout-row").first()).toHaveText(/example\.com/);
  await page.getByTestId("browser-history-show-all").click();
  await expect(page.getByTestId("browser-library")).toHaveAttribute("data-section", "history");
});
