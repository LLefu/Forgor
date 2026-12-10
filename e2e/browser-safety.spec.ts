import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Phase 3 of the Browser: most visited tiles, back/forward lists, error pages, page dialogs and sign-ins,
// camera/microphone per site, clearing data, private tabs; and sites' notifications. `__wn.fakeBrowser` plays the pages.

type Win = {
  __wn: {
    fakeBrowser: Record<string, unknown>;
    sql: { select<T>(q: string, a?: unknown[]): Promise<T[]> };
    notifications: { sent(): { title: string; body: string }[]; played(): string[] };
  };
};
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

  // Location: asked the same way, remembered for the site.
  const where = await fake<number>(page, `(b) => b.ask("${id}", "location", { host: "maps.example" })`);
  await expect(bar).toContainText("maps.example wants to know your location");
  await expect(bar).toHaveAttribute("data-kind", "location");
  await page.getByTestId("browser-permission-allow").click();
  const whereAgain = await fake<number>(page, `(b) => b.ask("${id}", "location", { host: "maps.example" })`);
  await expect.poll(async () => (await answers()).slice(-2)).toEqual([
    { ask: where, ok: true },
    { ask: whereAgain, ok: true },
  ]);

  // The site info popover shows and changes a site's choices, and clears its data.
  await fake(page, `(b) => b.navigate("${id}", "https://meet.example/room")`);
  await page.getByTestId("browser-site-info").click();
  const info = page.getByTestId("browser-site-info-popover");
  await expect(info).toContainText("meet.example");
  await expect(info).toContainText("secure");
  await expect(page.getByTestId("browser-site-camera")).toHaveValue("allow");
  await page.getByTestId("browser-site-camera").selectOption("block");
  await expect(page.getByTestId("browser-site-location")).toHaveValue("ask");
  const before = await fake<number>(page, "(b) => b.opened.length");
  await page.getByTestId("browser-site-clear").click();
  await expect.poll(() => fake<string[]>(page, "(b) => b.clearedSites")).toEqual(["meet.example"]);
  // Its tab reloads, so the page shows the cleared data at once.
  await expect.poll(() => fake<string[]>(page, `(b) => b.opened.slice(${before})`)).toEqual(["https://meet.example/room"]);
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

test("Browser: a site asks before it notifies; an allowed site's notifications are Forgor's own, a few per tab at a time", async ({ page }) => {
  await start(page);
  await open(page, "https://nosy.example/");
  const id = await tabId(page);
  const sent = () => page.evaluate(() => (window as unknown as Win).__wn.notifications.sent().map((n) => `${n.title} | ${n.body}`));
  const played = () => page.evaluate(() => (window as unknown as Win).__wn.notifications.played());
  const choices = () => fake<Record<string, string>>(page, "(b) => b.notifyChoices");
  const asks = (tab: string) => fake<string>(page, `(b) => b.askNotifications("${tab}")`);
  const notifies = (tab: string, title: string, body = "", silent = false) => fake<boolean>(page, `(b) => b.notify("${tab}", ${JSON.stringify(title)}, ${JSON.stringify(body)}, ${silent})`);
  const bar = page.getByTestId("browser-permission");

  // A question nobody answers goes when the tab moves on to another site, and nothing is remembered.
  await expect.poll(() => fake<string | undefined>(page, `(b) => b.pages["${id}"] && b.pages["${id}"].url`)).toBe("https://nosy.example/");
  expect(await asks(id)).toBe("asked");
  await expect(bar).toContainText("nosy.example wants to show notifications");
  await fake(page, `(b) => b.navigate("${id}", "https://chat.example/")`);
  await expect(bar).toHaveCount(0);
  await expect.poll(() => fake<number>(page, "(b) => b.asks.length")).toBe(0);
  expect(await choices()).toEqual({});

  // The page asks (Notification.requestPermission()): a bar; until it's answered nothing gets through.
  expect(await asks(id)).toBe("asked");
  await expect(bar).toHaveAttribute("data-kind", "notifications");
  await expect(bar).toContainText("chat.example wants to show notifications");
  expect(await notifies(id, "Too early")).toBe(false);
  // Allow: remembered for the site, the page hears it.
  await page.getByTestId("browser-permission-allow").click();
  await expect(bar).toHaveCount(0);
  await expect.poll(choices).toEqual({ "chat.example": "allow" });
  expect(await asks(id)).toBe("granted");

  // Its notification is Forgor's own: the site named, Forgor's sound.
  expect(await notifies(id, "Bob Smith", "Lunch at one?")).toBe(true);
  await expect.poll(sent).toEqual(["Bob Smith | chat.example · Lunch at one?"]);
  await expect.poll(played).toEqual(["chime"]);
  // A few per tab at a time: the rest of a burst is dropped, and it makes no second sound.
  expect(await fake<boolean[]>(page, `(b) => [1, 2, 3, 4].map((n) => b.notify("${id}", "Burst " + n))`)).toEqual([true, true, false, false]);
  await expect.poll(sent).toEqual(["Bob Smith | chat.example · Lunch at one?", "Burst 1 | chat.example", "Burst 2 | chat.example"]);
  expect(await played()).toEqual(["chime"]);

  // In the bell's list under Browser (one row for the tab); a click shows the tab again.
  await page.getByTestId("nav-overview").click();
  await page.getByTestId("notifications-button").click();
  const group = page.getByTestId("notifications-panel").locator('[data-testid="notification-group"][data-source="browser"]');
  await expect(group.getByTestId("notification-entry")).toHaveCount(1);
  await expect(group.getByTestId("notification-entry")).toContainText("Burst 2");
  await expect(group.getByTestId("notification-count")).toHaveText("×3");
  await group.getByTestId("notification-entry").click();
  await expect(tabs(page).filter({ hasText: "chat.example" })).toHaveAttribute("aria-selected", "true");
  await expect(group.getByTestId("notification-entry")).toHaveAttribute("data-unread", "false");

  // The lock in the address bar shows the site's choice and changes it: blocked, nothing arrives and the page hears "denied".
  await page.getByTestId("browser-site-info").click();
  await expect(page.getByTestId("browser-site-notifications")).toHaveValue("allow");
  await page.getByTestId("browser-site-notifications").selectOption("block");
  await expect.poll(choices).toEqual({ "chat.example": "block" });
  await page.keyboard.press("Escape");
  await fake(page, "(b) => { b.notified = {}; }");
  expect(await notifies(id, "Blocked now")).toBe(false);
  expect(await asks(id)).toBe("denied");
  await expect(bar).toHaveCount(0);

  // The plugin's settings list the sites; × forgets the choice, so the site asks again.
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-browser").click();
  const site = page.getByTestId("browser-notify-site");
  await expect(site).toHaveText("chat.example ×");
  await expect(site).toHaveAttribute("data-choice", "blocked");
  await site.click();
  await expect(page.getByTestId("browser-notify-none")).toBeVisible();
  await expect.poll(choices).toEqual({});
  expect(await asks(id)).toBe("asked");
  await tabs(page).filter({ hasText: "chat.example" }).click();
  await page.getByTestId("browser-permission-allow").click();
  await expect.poll(choices).toEqual({ "chat.example": "allow" });
  await expect(page.getByTestId("browser-notify-site")).toHaveAttribute("data-choice", "allowed");

  // "Site notifications" switched off on the plugin: allowed sites stay quiet.
  await page.getByTestId("notify-browser-site").click();
  expect(await notifies(id, "Muted")).toBe(true);
  await page.waitForTimeout(300);
  expect(await sent()).toHaveLength(3);
  await page.getByTestId("notify-browser-site").click();
  expect(await notifies(id, "Back on", "Hello again")).toBe(true);
  await expect.poll(async () => (await sent()).slice(-1)).toEqual(["Back on | chat.example · Hello again"]);

  // A notification its site wants silent makes no sound (the site may play its own).
  await page.waitForTimeout(3100); // past the pause between two sounds
  await fake(page, "(b) => { b.notified = {}; }");
  const sounds = (await played()).length;
  expect(await notifies(id, "Quiet", "No sound please", true)).toBe(true);
  await expect.poll(async () => (await sent()).slice(-1)).toEqual(["Quiet | chat.example · No sound please"]);
  expect(await played()).toHaveLength(sounds);
  expect(await notifies(id, "Loud")).toBe(true);
  await expect.poll(async () => (await played()).length).toBe(sounds + 1);

  // A private tab's sites never notify, and aren't asked about.
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-new-private").click();
  const priv = await tabId(page);
  await open(page, "https://chat.example/");
  await expect.poll(() => fake<string[]>(page, "(b) => b.privateTabs")).toEqual([priv]);
  await expect.poll(() => fake<string | undefined>(page, `(b) => b.pages["${priv}"] && b.pages["${priv}"].url`)).toBe("https://chat.example/");
  expect(await asks(priv)).toBe("denied");
  expect(await notifies(priv, "From a private tab")).toBe(false);
  await expect(bar).toHaveCount(0);
  await page.getByTestId("browser-site-info").click();
  await expect(page.getByTestId("browser-site-notifications-private")).toBeVisible();
  await expect(page.getByTestId("browser-site-notifications")).toHaveCount(0);
  expect(await sent()).toHaveLength(6);

  // A choice made under the lock in a private tab counts there, but isn't saved with the site's name.
  await page.getByTestId("browser-site-camera").selectOption("block");
  await page.keyboard.press("Escape");
  const cam = await fake<number>(page, `(b) => b.ask("${priv}", "camera", { host: "chat.example" })`);
  await expect.poll(async () => (await fake<{ ask: number; ok: boolean }[]>(page, "(b) => b.answers")).find((a) => a.ask === cam)).toEqual({ ask: cam, ok: false });
  await expect(bar).toHaveCount(0);
  const saved = await page.evaluate(async () => (await (window as unknown as Win).__wn.sql.select<{ value: string }>("SELECT value FROM settings WHERE key = 'plugin:browser:permissions'"))[0]?.value ?? "{}");
  expect(JSON.parse(saved)).toEqual({ "chat.example": { notifications: "allow" } });
});

test("Browser: pop-ups a page opens by itself are blocked; open one anyway, or always allow the site", async ({ page }) => {
  await start(page);
  await open(page, "https://games.example/");
  const id = await tabId(page);
  await expect.poll(() => fake<string>(page, `(b) => b.pages["${id}"]?.url`)).toBe("https://games.example/");
  await expect(page.getByTestId("browser-popup-blocked")).toHaveCount(0);

  // Two blocked: the address bar says so, each can be opened anyway.
  expect(await fake<boolean>(page, `(b) => b.popup("${id}", "https://ads.example/win")`)).toBe(true);
  expect(await fake<boolean>(page, `(b) => b.popup("${id}", "https://games.example/scores")`)).toBe(true);
  await page.getByTestId("browser-popup-blocked").click();
  await expect(page.getByTestId("browser-popup-popover")).toContainText("2 pop-ups blocked");
  await page.getByTestId("browser-popup-open").filter({ hasText: "scores" }).click();
  await expect.poll(() => fake<string[]>(page, `(b) => Object.values(b.pages).map((p) => p.url)`)).toContain("https://games.example/scores");
  await tabs(page).filter({ hasText: "games.example" }).first().click();

  // Always allow: the next one opens (nothing blocked), and the lock's menu shows the choice.
  await page.getByTestId("browser-popup-blocked").click();
  await page.getByTestId("browser-popup-allow").click();
  await expect(page.getByTestId("browser-popup-blocked")).toHaveCount(0);
  await expect.poll(() => fake<string[]>(page, `(b) => b.popupChoices.allowed`)).toEqual(["games.example"]);
  expect(await fake<boolean>(page, `(b) => b.popup("${id}", "https://ads.example/win")`)).toBe(false);
  await page.getByTestId("browser-site-info").click();
  await expect(page.getByTestId("browser-site-popups")).toHaveValue("allow");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("browser-site-info-popover")).toHaveCount(0);

  // Another site: blocked again, and its icon goes when the tab moves on.
  await page.getByTestId("browser-address").click();
  await open(page, "https://news.example/");
  await expect.poll(() => fake<string>(page, `(b) => b.pages["${id}"]?.url`)).toBe("https://news.example/");
  expect(await fake<boolean>(page, `(b) => b.popup("${id}", "")`)).toBe(true);
  await expect(page.getByTestId("browser-popup-blocked")).toBeVisible();
  await page.getByTestId("browser-address").click();
  await open(page, "https://other.example/");
  await expect.poll(() => fake<string>(page, `(b) => b.pages["${id}"]?.url`)).toBe("https://other.example/");
  await expect(page.getByTestId("browser-popup-blocked")).toHaveCount(0);
});
