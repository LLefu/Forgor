import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Links a page hands to another app (Zoom's "Launch meeting", Teams…): src-tauri/src/app_links.rs keeps them
// and asks first. Browser tabs ask in a bar under the toolbar, Forgor's other webviews (Slack here) in a dialog.
// `__wn.fakeAppLinks` records what was opened or cancelled.

type Links = { opened: string[]; cancelled: number[] };
type Win = {
  __wn: {
    fakeBrowser: { appLink(tab: string, url: string): number | null };
    fakeSlack: { appLink(url: string, site?: string): number | null };
    fakeAppLinks: Links;
  };
};
const ZOOM = "zoommtg://zoom.us/join?confno=123";
const TEAMS = "msteams:/l/meetup-join/abc";
const tabId = async (page: Page) => (await page.getByTestId("browser-page").getAttribute("data-tab"))!;
const opened = (page: Page) => page.evaluate(() => (window as unknown as Win).__wn.fakeAppLinks.opened.slice());
const cancelled = (page: Page) => page.evaluate(() => (window as unknown as Win).__wn.fakeAppLinks.cancelled.length);
const browserLink = (page: Page, tab: string, url: string) => page.evaluate(([t, u]) => (window as unknown as Win).__wn.fakeBrowser.appLink(t, u), [tab, url]);
const slackLink = (page: Page, url: string) => page.evaluate((u) => (window as unknown as Win).__wn.fakeSlack.appLink(u), url);

async function openBrowser(page: Page, url: string) {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeAppLinks?: unknown } }).__wn?.fakeAppLinks);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const box = page.getByTestId("browser-new-tab-input");
  await box.fill(url);
  await box.press("Enter");
  await expect(page.getByTestId("browser-address")).toHaveValue(url.replace(/^https:\/\//, "").replace(/\/$/, ""));
}

test("Browser: a site asks before opening an app, Always allow is kept and shown in the lock", async ({ page }) => {
  await openBrowser(page, "https://zoom.example/");
  const id = await tabId(page);
  const bar = page.getByTestId("browser-app-link");

  // Cancel: nothing opens.
  await browserLink(page, id, ZOOM);
  await expect(bar).toContainText("zoom.example wants to open zoom.us");
  await page.getByTestId("browser-app-link-cancel").click();
  await expect(bar).toHaveCount(0);
  await expect.poll(() => cancelled(page)).toBe(1);
  expect(await opened(page)).toEqual([]);

  // Open: the app gets the link, and the next time it asks again.
  await browserLink(page, id, ZOOM);
  await page.getByTestId("browser-app-link-open").click();
  await expect.poll(() => opened(page)).toEqual([ZOOM]);
  await browserLink(page, id, ZOOM);
  await expect(bar).toBeVisible();

  // A newer request replaces the one shown; Always allow opens it and remembers the site.
  await browserLink(page, id, `${ZOOM}4`);
  await expect(bar).toHaveCount(1);
  await page.getByTestId("browser-app-link-always").check();
  await page.getByTestId("browser-app-link-open").click();
  await expect.poll(() => opened(page)).toEqual([ZOOM, `${ZOOM}4`]);
  await browserLink(page, id, `${ZOOM}5`);
  await expect.poll(() => opened(page)).toEqual([ZOOM, `${ZOOM}4`, `${ZOOM}5`]);
  await expect(bar).toHaveCount(0);

  // The lock shows it; Ask takes it away, and the site asks again.
  await page.getByTestId("browser-site-info").click();
  await expect(page.getByTestId("browser-site-app")).toContainText("Open zoom.us");
  await page.getByTestId("browser-site-app-zoommtg").selectOption("ask");
  await expect(page.getByTestId("browser-site-app")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await browserLink(page, id, ZOOM);
  await expect(bar).toBeVisible();

  // The tab goes to another site: the question goes, unanswered.
  const before = await cancelled(page);
  await page.evaluate((t) => (window as unknown as { __wn: { fakeBrowser: { navigate(t: string, u: string): void } } }).__wn.fakeBrowser.navigate(t, "https://other.example/"), id);
  await expect(bar).toHaveCount(0);
  await expect.poll(() => cancelled(page)).toBe(before + 1);

  // No app for the scheme: a note, no question.
  await browserLink(page, id, "nosuchapp://x");
  await expect(page.getByText("No app on this computer opens nosuchapp links")).toBeVisible();
  await expect(bar).toHaveCount(0);
});

test("Browser: a private tab's Always allow isn't kept for other tabs", async ({ page }) => {
  await openBrowser(page, "https://zoom.example/");
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-new-private").click();
  await page.getByTestId("browser-new-tab-input").fill("https://zoom.example/");
  await page.getByTestId("browser-new-tab-input").press("Enter");
  const priv = await tabId(page);
  await browserLink(page, priv, ZOOM);
  await page.getByTestId("browser-app-link-always").check();
  await page.getByTestId("browser-app-link-open").click();
  await expect.poll(() => opened(page)).toEqual([ZOOM]);
  // Allowed in private tabs now…
  await browserLink(page, priv, ZOOM);
  await expect.poll(() => opened(page)).toEqual([ZOOM, ZOOM]);
  // …but not kept: the normal tab still asks.
  await page.getByTestId("tab").filter({ hasText: "zoom.example" }).first().click();
  const normal = await tabId(page);
  expect(normal).not.toBe(priv);
  await browserLink(page, normal, ZOOM);
  await expect(page.getByTestId("browser-app-link")).toBeVisible();
});

test("Slack's page asks before opening an app in a dialog; Always allow shows in Settings", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeAppLinks?: unknown } }).__wn?.fakeAppLinks);
  const dialog = page.getByTestId("confirm-dialog");

  await slackLink(page, TEAMS);
  await expect(dialog).toContainText("Open Microsoft Teams?");
  await expect(dialog).toContainText("app.slack.com (in Slack) wants to open Microsoft Teams.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect.poll(() => cancelled(page)).toBe(1);
  expect(await opened(page)).toEqual([]);

  await slackLink(page, TEAMS);
  await page.getByTestId("choice-open").click();
  await expect.poll(() => opened(page)).toEqual([TEAMS]);

  await slackLink(page, TEAMS);
  await page.getByTestId("choice-always").click();
  await expect.poll(() => opened(page)).toEqual([TEAMS, TEAMS]);
  // Allowed: no dialog any more.
  await slackLink(page, TEAMS);
  await expect.poll(() => opened(page)).toEqual([TEAMS, TEAMS, TEAMS]);
  await expect(dialog).toHaveCount(0);

  // Settings → General lists it; × asks again.
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-general").click();
  await expect(page.getByTestId("app-link-allowed")).toContainText("app.slack.com");
  await page.getByTestId("app-link-forget").click();
  await expect(page.getByTestId("app-links-allowed")).toHaveCount(0);
  await slackLink(page, TEAMS);
  await expect(dialog).toContainText("Open Microsoft Teams?");
});
