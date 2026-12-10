import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// `__wn.fakeDefaultBrowser` (src/platform/defaultBrowser.ts) plays macOS: `receive` is another app opening links with Forgor.

type Fake = { isDefault: boolean; elsewhere: string[]; receive(urls: string[]): void };
const fake = <T,>(page: Page, src: string) => page.evaluate((s) => new Function("b", `return (${s})(b)`)((window as unknown as { __wn: { fakeDefaultBrowser: Fake } }).__wn.fakeDefaultBrowser) as T, src);
const browserOpened = (page: Page) => page.evaluate(() => (window as unknown as { __wn: { fakeBrowser: { opened: string[] } } }).__wn.fakeBrowser.opened);

test("Default browser: make Forgor the default; links from other apps open in browser tabs, else in the other browser", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeDefaultBrowser?: unknown } }).__wn?.fakeDefaultBrowser);

  // Without the Browser plugin a link goes to the browser that was the default before (never back to Forgor).
  await fake(page, `(b) => b.receive(["https://news.example/a"])`);
  await expect.poll(() => fake<string[]>(page, "(b) => b.elsewhere")).toEqual(["https://news.example/a"]);

  // The button in the Browser plugin's settings.
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-browser").click();
  await page.getByTestId("browser-make-default").click();
  await expect(page.getByTestId("browser-default-yes")).toBeVisible();
  expect(await fake<boolean>(page, "(b) => b.isDefault")).toBe(true);

  // With it, links open in a browser tab in front; local addresses too, other kinds never.
  await fake(page, `(b) => b.receive(["https://docs.example/page", "file:///etc/passwd"])`);
  await expect(page.getByTestId("browser-page")).toBeVisible();
  await expect.poll(() => browserOpened(page)).toContain("https://docs.example/page");
  expect(await browserOpened(page)).not.toContain("file:///etc/passwd");
  expect(await fake<string[]>(page, "(b) => b.elsewhere")).toEqual(["https://news.example/a"]);
});
