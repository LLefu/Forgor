import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The work log ticks every 15 s: the page's clock is fast-forwarded. Presence (focused, idle) is faked
// (`__wn.fakePresence`): a headless page never has focus.

type Wn = {
  __wn: {
    fakePresence: { idleSec?: number | null; focused?: boolean };
    sql: { select(q: string, p: unknown[]): Promise<{ id: string }[]> };
    ui: { getState(): { setView(v: unknown): void } };
    fakeBrowser: { navigate(tab: string, url: string): void };
  };
};
const presence = (page: Page, p: { idleSec?: number | null; focused?: boolean }) =>
  page.evaluate((p) => Object.assign((window as unknown as Wn).__wn.fakePresence, p), p);
/** Opens a demo note by its title, as the explorer would. */
const openNote = (page: Page, title: string) =>
  page.evaluate(async (title) => {
    const wn = (window as unknown as Wn).__wn;
    const [row] = await wn.sql.select("SELECT id FROM notes WHERE title = ?", [title]);
    wn.ui.getState().setView({ kind: "note", id: row.id });
  }, title);

test("the work log keeps the note in front with its folder, not glances or the work log itself", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as Wn).__wn?.fakePresence);
  await presence(page, { focused: true, idleSec: 0 });

  await openNote(page, "Project plan");
  await page.clock.fastForward(60_000);

  // A glance at another note (under 10 s) isn't kept.
  await openNote(page, "1-on-1 notes");
  await page.clock.fastForward(5_000);
  await openNote(page, "Project plan");
  await page.clock.fastForward(30_000);

  await page.getByTestId("nav-overview").click();
  await page.getByTestId("overview-mode").getByRole("radio", { name: "Work log" }).click();
  const blocks = page.getByTestId("worklog-subjects");
  await expect(blocks.getByTestId("worklog-total").filter({ hasText: "Project plan" })).toHaveCount(1);
  await expect(blocks).toContainText("Project plan");
  await expect(blocks).toContainText("Acme migration");
  await expect(blocks).not.toContainText("1-on-1 notes");
  await expect(page.getByTestId("worklog-folders")).toContainText("Acme migration");

  // Looking at the work log isn't logged.
  await page.clock.fastForward(30_000);
  await expect(blocks).not.toContainText("Overview");
});

test("the work log adds up browsing per site, and leaves private tabs out", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as Wn).__wn?.fakePresence);
  await presence(page, { focused: true, idleSec: 0 });
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const open = async (url: string) => {
    await page.getByTestId("browser-new-tab-input").fill(url);
    await page.getByTestId("browser-new-tab-input").press("Enter");
  };
  const navigate = (tab: string, url: string) => page.evaluate(([tab, url]) => (window as unknown as Wn).__wn.fakeBrowser.navigate(tab, url), [tab, url]);
  // In steps of a tick: a jump of a minute at once reads as the computer having slept.
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s += 15) await page.clock.fastForward(15_000);
  };

  await open("www.example.com/docs");
  await expect(page.getByTestId("browser-address")).toHaveValue("www.example.com/docs");
  const id = (await page.getByTestId("browser-page").getAttribute("data-tab"))!;
  await pass(60);
  // Another page of the same site (without www): its line goes on.
  await navigate(id, "https://example.com/pricing");
  await expect(page.getByTestId("browser-address")).toHaveValue("example.com/pricing");
  await pass(60);
  // Another site: a line of its own.
  await navigate(id, "https://news.example.org/story");
  await expect(page.getByTestId("browser-address")).toHaveValue("news.example.org/story");
  await pass(30);
  // A private tab leaves nothing.
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-new-private").click();
  await open("secret.example/plans");
  await expect(page.getByTestId("browser-address")).toHaveValue("secret.example/plans");
  await pass(60);

  await page.getByTestId("nav-overview").click();
  await page.getByTestId("overview-mode").getByRole("radio", { name: "Work log" }).click();
  const subjects = page.getByTestId("worklog-subjects");
  const site = subjects.getByTestId("worklog-total").filter({ hasText: /^example\.com/ });
  await expect(site).toHaveCount(1);
  await expect(site).toContainText("No folder");
  await expect(site).toContainText("2m");
  await expect(subjects.getByTestId("worklog-total").filter({ hasText: "news.example.org" })).toHaveCount(1);
  await expect(subjects).not.toContainText("secret.example");
  await expect(subjects).not.toContainText("Private tab");
});
