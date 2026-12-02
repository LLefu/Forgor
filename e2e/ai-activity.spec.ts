import { expect, test, type Page } from "@playwright/test";
import { enablePlugin, needs } from "./plugins";

// Plugins use the local language model through api.models; all language model work takes turns (first come, first
// served) and shows in the AI activity list, where waiting tasks move up or down and any task can be stopped.

type Api = { models: { available(id: string): boolean; language: { complete(prompt: string, o?: { choices?: string[]; label?: string }): Promise<string> } } };
type Wn = { __wn: { installPlugin(files: Record<string, string>): Promise<{ error?: string }>; fakeLanguage: { delayMs: number; prompts: string[] } } };

async function install(page: Page, models: boolean) {
  const manifest = JSON.stringify({
    id: "triage",
    name: "Triage",
    version: "0.1.0",
    author: "Test",
    description: "Sorts things.",
    ...(models ? { models: [{ id: "language", for: "sorting mail", optional: true }] } : {}),
  });
  const main = `module.exports = (api) => { window.__triage = api; return {}; };`;
  const r = await page.evaluate(([m, js]) => (window as unknown as Wn).__wn.installPlugin({ "manifest.json": m, "main.js": js }), [manifest, main]);
  expect(r.error).toBeUndefined();
}

/** Start a call in the page; its outcome lands in window.__results[name]. */
const start = (page: Page, name: string, prompt: string, choices?: string[]) =>
  page.evaluate(
    ([n, p, c]) => {
      const w = window as unknown as { __triage: Api; __results: Record<string, string> };
      w.__results ??= {};
      w.__triage.models.language
        .complete(p as string, { label: n as string, ...(c ? { choices: c as string[] } : {}) })
        .then((v) => (w.__results[n as string] = v))
        .catch((e: Error) => (w.__results[n as string] = e.name === "AbortError" ? "stopped" : `error: ${e.message}`));
    },
    [name, prompt, choices ?? null] as const,
  );
const results = (page: Page) => page.evaluate(() => (window as unknown as { __results?: Record<string, string> }).__results ?? {});

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-plugins")).toBeVisible();
});

test("a plugin must list the language model and it must be downloaded", async ({ page }) => {
  await install(page, false);
  await start(page, "undeclared", "Hi");
  await expect.poll(() => results(page)).toMatchObject({ undeclared: expect.stringContaining('"models" in manifest.json') });
});

test("plugin calls take turns, show in the activity list, and can be reordered and stopped", async ({ page }) => {
  await install(page, true);
  expect(await page.evaluate(() => (window as unknown as { __triage: Api }).__triage.models.available("language"))).toBe(false);
  await start(page, "early", "Hi");
  await expect.poll(() => results(page)).toMatchObject({ early: expect.stringContaining("isn't downloaded") });

  await enablePlugin(page, "writing");
  await page.getByTestId("plugin-models-download").click();
  await expect(needs(page, "language").getByLabel("Downloaded")).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __triage: Api }).__triage.models.available("language"))).toBe(true);

  await page.evaluate(() => ((window as unknown as Wn).__wn.fakeLanguage.delayMs = 1500));
  await start(page, "first", "Sort these thoughts");
  await start(page, "second", "Does this mail need a reply? Answer yes or no", ["yes", "no"]);
  await start(page, "third", "Which client: Acme or Lucanet? It's about Lucanet.", ["Acme", "Lucanet"]);

  const activity = page.getByTestId("ai-activity");
  await expect(activity).toContainText("first");
  await expect(activity.getByTestId("ai-activity-more")).toHaveText("+2");
  await activity.click();
  const menu = page.getByTestId("ai-activity-panel");
  const rows = menu.getByTestId("ai-task");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute("data-state", "running");
  await expect(rows.nth(0)).toContainText("Triage");
  await expect(rows.nth(1)).toContainText("second");

  // The third goes before the second; the second is stopped while it waits.
  await rows.nth(2).getByTestId("ai-task-up").click();
  await expect(rows.nth(1)).toContainText("third");
  await rows.nth(2).getByTestId("ai-task-stop").click();
  await expect.poll(() => results(page)).toMatchObject({ second: "stopped" });

  // One at a time, in the new order.
  await expect.poll(() => results(page), { timeout: 10_000 }).toMatchObject({ first: "Suggestion: Sort these thoughts", third: "Lucanet" });
  const prompts = await page.evaluate(() => (window as unknown as Wn).__wn.fakeLanguage.prompts);
  expect(prompts).toEqual(["Sort these thoughts", "Which client: Acme or Lucanet? It's about Lucanet."]);
  await expect(page.getByTestId("ai-activity")).toHaveCount(0);
  // The panel stays open, empty, until it's closed.
  await expect(menu).toContainText("Nothing running.");

  // Stopping the running one fails it.
  await start(page, "long", "Think long");
  await menu.getByTestId("ai-task-stop").click();
  await expect.poll(() => results(page)).toMatchObject({ long: "stopped" });
});
