import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// T3 Code's page grows heavy over days (plugins/code/memory.ts). The browser build's T3 is a fake
// (`__wn.fakeCode`): `footprint` is what Rust would read, `reloads` counts reloads of T3's page.
// The footprint is read every 3 minutes and the automatic reload considered every 10: the clock is
// moved a minute at a time (Playwright's fastForward fires each due timer at most once).

type Agent = { id: string; title: string; project: string; projectPath: null; state: string; startedAt: string; run: string; error: null };
type Wn = { __wn: { fakeCode: { installed: boolean; footprint: number | null; reloads: number; agents: Agent[] } } };

const GB = 1024 ** 3;
const fake = (page: Page, set: Partial<Wn["__wn"]["fakeCode"]>) => page.evaluate((set) => Object.assign((window as unknown as Wn).__wn.fakeCode, set), set);
const reloads = (page: Page) => page.evaluate(() => (window as unknown as Wn).__wn.fakeCode.reloads);
async function minutes(page: Page, n: number) {
  for (let i = 0; i < n; i++) await page.clock.fastForward(60_000);
}

test("T3 Code: a chip reloads a page that grew heavy, and Forgor reloads it by itself only while nobody looks and no agent works", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as Wn).__wn?.fakeCode);
  await fake(page, { installed: true, footprint: 0.4 * GB });
  await enablePlugin(page, "code");
  await page.getByTestId("nav-code").click();
  await expect(page.getByTestId("code-page")).toBeVisible();
  await expect(page.getByTestId("code-memory")).toHaveCount(0);

  // Over 1.5 GB: the chip shows at the next read; a click reloads T3's page.
  await fake(page, { footprint: 1.6 * GB });
  await minutes(page, 3);
  await expect(page.getByTestId("code-memory")).toHaveText("Using 1.6 GB");
  await page.getByTestId("code-memory").click();
  await expect.poll(() => reloads(page)).toBe(1);
  await fake(page, { footprint: 0.3 * GB });
  await expect(page.getByTestId("code-memory")).toHaveCount(0);

  // Heavy again, but the T3 tab is in front: no automatic reload.
  await fake(page, { footprint: 1.7 * GB });
  await minutes(page, 11);
  await expect(page.getByTestId("code-memory")).toHaveText("Using 1.7 GB");
  expect(await reloads(page)).toBe(1);

  // Out of sight, but not for 10 minutes yet: still none.
  await page.getByTestId("nav-overview").click();
  await expect(page.getByTestId("code-page")).toHaveCount(0);
  await minutes(page, 9);
  expect(await reloads(page)).toBe(1);

  // An agent works: none either, however long.
  const agent: Agent = { id: "t1", title: "Fix the build", project: "Forgor", projectPath: null, state: "working", startedAt: new Date().toISOString(), run: "r1", error: null };
  await fake(page, { agents: [agent] });
  await expect(page.getByTestId("nav-code")).toContainText("1");
  await minutes(page, 11);
  expect(await reloads(page)).toBe(1);
  // …nor while one waits for an answer.
  await fake(page, { agents: [{ ...agent, state: "needsYou", run: "r2" }] });
  await expect(page.getByTestId("code-needs-you")).toBeVisible();
  await minutes(page, 11);
  expect(await reloads(page)).toBe(1);

  // Nothing running any more: the next check reloads it.
  await fake(page, { agents: [{ ...agent, state: "done", run: "r3" }] });
  await expect(page.getByTestId("code-needs-you")).toHaveCount(0);
  await minutes(page, 10);
  await expect.poll(() => reloads(page)).toBe(2);

  // Freed: no more reloads after that.
  await fake(page, { footprint: 0.3 * GB });
  await minutes(page, 21);
  expect(await reloads(page)).toBe(2);
});
