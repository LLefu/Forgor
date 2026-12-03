import { test, expect } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build's Claude is a fake (src/platform/exact.ts): it answers every run with a made-up proposal.

const SKILL = "---\nname: uren-test\ndescription: Hours.\n---\n\n# Uren\n";

type Fake = { fakeExact: { nextPick: unknown; runs: { mode: string; session: string | null; context: string; prompt: string }[] } };
const runs = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __wn: Fake }).__wn.fakeExact.runs);

test("Exact: import the skill, get a day proposal with Forgor's context, answer, and save as draft / submit only a week proposal after confirming", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "exact");
  await page.getByTestId("nav-exact").click();
  await expect(page.getByTestId("exact-setup")).toBeVisible();
  await page.evaluate((text) => ((window as unknown as { __wn: Fake }).__wn.fakeExact.nextPick = { name: "SKILL.md", text }), SKILL);
  await page.getByTestId("exact-import").click();
  await expect(page.getByTestId("exact-actions")).toContainText("Skill: uren-test");

  await page.getByTestId("exact-propose").click();
  await expect(page.getByTestId("exact-page")).toContainText("Acme · Development");
  await expect(page.getByTestId("exact-connectors")).toContainText("Slack");
  // A day proposal can be saved as draft too; Submit works on the date on the left.
  await expect(page.getByTestId("exact-draft")).toBeEnabled();
  await expect(page.getByTestId("exact-submit")).toContainText("Submit up to");
  // Claude's settings block is saved and not shown.
  await expect(page.getByTestId("exact-page")).not.toContainText("forgor-instellingen");
  // The plugin's panel (still open from switching it on) shows the same settings as the page.
  await expect(page.getByTestId("plugin-settings").getByTestId("exact-name")).toHaveValue("Test Persoon");
  await page.getByTestId("exact-settings-toggle").click();
  const settings = page.getByTestId("exact-settings-overlay");
  await expect(settings.getByTestId("exact-name")).toHaveValue("Test Persoon");
  await expect(settings.getByTestId("exact-rules")).toContainText("Daily → BH · Overig");
  await settings.getByTestId("exact-rule-input").fill("Refinement → Acme · PM");
  await settings.getByTestId("exact-rule-input").press("Enter");
  await page.getByTestId("exact-settings-close").click();
  await expect(settings).toBeHidden();
  await expect(page.getByTestId("exact-conversation")).toContainText("Your Exact settings were updated");
  let r = await runs(page);
  expect(r[0].mode).toBe("propose");
  expect(r[0].session).toBeNull();
  expect(r[0].context).toContain("# Wat Forgor weet over");
  expect(r[0].context).toContain("- Naam: nog onbekend");

  await page.getByTestId("exact-composer").locator("textarea").fill("De middag was Acme");
  await page.getByTestId("exact-send").click();
  await expect(page.getByTestId("exact-page")).toContainText("De middag was Acme");
  await expect(page.getByTestId("exact-send")).toBeVisible();
  r = await runs(page);
  expect(r[1].session).not.toBeNull();
  expect(r[1].context).toContain("- Naam: Test Persoon");
  expect(r[1].context).toContain("- Refinement → Acme · PM");

  // A button at the top closes the settings, so you see what it does.
  await page.getByTestId("exact-settings-toggle").click();
  await expect(settings).toBeVisible();
  await page.getByTestId("exact-scope-week").click();
  await expect(page.getByTestId("exact-submit")).toContainText("Submit week");
  // No week proposal yet: a day proposal can't be saved as the week.
  await expect(page.getByTestId("exact-draft")).toBeDisabled();
  await page.getByTestId("exact-propose").click();
  await expect(settings).toBeHidden();
  await expect(page.getByTestId("exact-draft")).toBeEnabled();
  await page.getByTestId("exact-draft").click();
  await page.getByRole("button", { name: "Cancel" }).click();
  expect((await runs(page)).length).toBe(3);
  await page.getByTestId("exact-draft").click();
  await page.getByRole("button", { name: "Save as draft" }).last().click();
  await expect(page.getByTestId("exact-page")).toContainText("Als concept in Exact gezet");
  r = await runs(page);
  expect(r[3].mode).toBe("draft");
  // The week proposal's session (the fake's).
  expect(r[3].session).toBe("00000000-0000-4000-8000-000000000001");
  await page.getByTestId("exact-submit").click();
  await page.getByRole("button", { name: "Submit" }).last().click();
  await expect(page.getByTestId("exact-page")).toContainText("Ingediend: 5 conceptregels");
  r = await runs(page);
  expect(r[4].mode).toBe("submit");
  expect(r[4].session).toBe("00000000-0000-4000-8000-000000000001");
});
