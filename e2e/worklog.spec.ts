import { test, expect, type Page } from "@playwright/test";

// The work log ticks every 15 s: the page's clock is fast-forwarded. Presence (focused, idle) is faked
// (`__wn.fakePresence`): a headless page never has focus.

type Wn = {
  __wn: {
    fakePresence: { idleSec?: number | null; focused?: boolean };
    sql: { select(q: string, p: unknown[]): Promise<{ id: string }[]> };
    ui: { getState(): { setView(v: unknown): void } };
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

test("the work log keeps the note in front with its folder, not glances or the Work log page itself", async ({ page }) => {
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

  await page.getByTestId("nav-worklog").click();
  const blocks = page.getByTestId("worklog-blocks");
  await expect(blocks).toContainText("Project plan");
  await expect(blocks).toContainText("Acme migration");
  await expect(blocks).not.toContainText("1-on-1 notes");
  await expect(page.getByTestId("worklog-folders")).toContainText("Acme migration");

  // Looking at the Work log page isn't logged.
  await expect(page.getByTestId("worklog-now")).toContainText("Not recording");
  await page.clock.fastForward(30_000);
  await expect(blocks).not.toContainText("Work log");
});
