import { test, expect, type Page } from "@playwright/test";

// Color themes from plugins (`themes`) and the user's own: picked from the cards in Settings → Appearance, set as CSS variables on <html>.

type Wn = { __wn: { installPlugin(files: Record<string, string>): Promise<{ error?: string }> } };

const main = `module.exports = () => ({
  themes: [
    { id: "duo", name: "Duo", light: { background: "#fdf6ec", primary: "#b45309" }, dark: { "--background": "#1c1208", "--primary": "#f59e0b" } },
    { id: "night", name: "Night", dark: { background: "#0b0b1a" } },
  ],
});`;

async function install(page: Page) {
  await page.goto("/");
  await expect(page.getByTestId("nav-plugins")).toBeVisible();
  const manifest = JSON.stringify({ id: "themes", name: "Theme pack", version: "0.1.0", author: "Test", description: "Two themes." });
  const r = await page.evaluate(([m, js]) => (window as unknown as Wn).__wn.installPlugin({ "manifest.json": m, "main.js": js }), [manifest, main]);
  expect(r.error).toBeUndefined();
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-appearance").click();
}

const cssVar = (page: Page, name: string) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
const html = (page: Page) => page.locator("html");

test("a plugin's theme sets the colors, replaces the highlight color and follows light/dark", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await install(page);
  const mode = page.getByTestId("theme-mode");
  await page.getByTestId("theme-card-forgor-soft").click();
  await expect(html(page)).toHaveClass(/soft/);

  await page.getByTestId("theme-card-themes:duo").click();
  await expect(html(page)).toHaveAttribute("data-theme-preset", "themes:duo");
  expect(await cssVar(page, "--background")).toBe("#fdf6ec");
  expect(await cssVar(page, "--primary")).toBe("#b45309");
  await expect(html(page)).not.toHaveClass(/soft/); // a theme has its own colors: no soft variant
  await expect(page.getByTestId("accent-picker")).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByText("Duo has its own highlight color.")).toBeVisible();

  await mode.getByRole("radio", { name: "Dark" }).click();
  await expect(html(page)).toHaveClass(/dark/);
  expect(await cssVar(page, "--background")).toBe("#1c1208");
  expect(await cssVar(page, "--primary")).toBe("#f59e0b");

  // Dark only, no primary: always dark, the highlight color is the user's again
  await mode.getByRole("radio", { name: "Light" }).click();
  await page.getByTestId("theme-card-themes:night").click();
  await expect(html(page)).toHaveClass(/dark/);
  await expect(mode.getByRole("radio", { name: "Light" })).toBeDisabled();
  await expect(page.getByText("Night only comes in dark.")).toBeVisible();
  expect(await cssVar(page, "--background")).toBe("#0b0b1a");
  expect(await cssVar(page, "--primary")).toBe("#6366f1"); // indigo, dark shade
  await expect(page.getByTestId("accent-picker")).not.toHaveAttribute("aria-disabled");

  // Switching the plugin off brings Forgor's own colors back (Soft, picked before the plugin's themes)
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-toggle-themes").click();
  await expect(html(page)).not.toHaveAttribute("data-theme-preset");
  await expect(html(page)).not.toHaveClass(/dark/);
  await expect(html(page)).toHaveClass(/soft/);
  expect(await cssVar(page, "--background")).toBe("#ececef");
  expect(errors).toEqual([]);
});

test("Forgor's own colors: two cards and no filter without theme plugins", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-appearance").click();
  await expect(page.getByTestId("theme-gallery").getByRole("radio")).toHaveCount(2);
  await expect(page.getByTestId("theme-card-forgor")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("theme-filter")).toHaveCount(0);
});

test("the filter shows a plugin's dark-only theme under Dark, not Light", async ({ page }) => {
  await install(page);
  await page.getByTestId("theme-filter").getByRole("radio", { name: "Light" }).click();
  await expect(page.getByTestId("theme-card-themes:night")).toHaveCount(0);
  await expect(page.getByTestId("theme-card-themes:duo")).toBeVisible();
  await page.getByTestId("theme-filter").getByRole("radio", { name: "Dark" }).click();
  await expect(page.getByTestId("theme-card-themes:night")).toBeVisible();
});

test("a custom theme: made from a card, edited by clicking the preview, saved and applied", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-appearance").click();
  await page.getByTestId("theme-new").click();
  const editor = page.getByTestId("theme-editor");
  await expect(editor).toBeVisible();
  await page.getByTestId("theme-editor-name").fill("Ocean");

  // Clicking the sidebar in the preview picks its color
  await page.getByTestId("theme-editor-preview").locator('[data-token="sidebar"]').click({ position: { x: 20, y: 380 } });
  await expect(page.getByTestId("theme-token-sidebar")).toHaveAttribute("aria-selected", "true");
  await editor.getByTestId("hex-input").fill("#0b3954");
  // and the save button's color, which also shows a contrast hint for its text
  await page.getByTestId("theme-token-primary-foreground").click();
  await expect(page.getByTestId("theme-editor-contrast")).toBeVisible();
  await page.getByTestId("theme-token-primary").click();
  await editor.getByTestId("hex-input").fill("#ff6600");

  await page.getByTestId("theme-editor-save").click();
  await expect(editor).toHaveCount(0);
  const card = page.getByRole("radio", { name: "Ocean" });
  await expect(card).toHaveAttribute("aria-checked", "true");
  await expect(html(page)).toHaveAttribute("data-theme-preset", /^~custom:/);
  expect(await cssVar(page, "--sidebar")).toBe("#0b3954");
  expect(await cssVar(page, "--primary")).toBe("#ff6600");
  await expect(page.getByTestId("accent-picker")).toHaveAttribute("aria-disabled", "true");

  // Dark only: the app follows it
  const key = await html(page).getAttribute("data-theme-preset");
  await page.getByTestId(`theme-card-menu-${key}`).click();
  await page.getByTestId("theme-edit").click();
  await page.getByTestId("theme-editor-appearance").getByRole("radio", { name: "Dark only" }).click();
  await page.getByTestId("theme-editor-save").click();
  await expect(html(page)).toHaveClass(/dark/);
  await expect(page.getByTestId("theme-mode").getByRole("radio", { name: "Light" })).toBeDisabled();

  // Deleting it brings Forgor's colors back
  await page.getByTestId(`theme-card-menu-${key}`).click();
  await page.getByTestId("theme-delete").click();
  await page.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("radio", { name: "Ocean" })).toHaveCount(0);
  await expect(html(page)).not.toHaveAttribute("data-theme-preset");
  await expect(page.getByTestId("theme-card-forgor")).toHaveAttribute("aria-checked", "true");
  expect(errors).toEqual([]);
});

test("with many themes only a few show until Show more", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-plugins")).toBeVisible();
  const themes = Array.from({ length: 8 }, (_, i) => ({ id: `t${i}`, name: `Theme ${i}`, light: { background: "#fdf6ec" } }));
  const manifest = JSON.stringify({ id: "many", name: "Many", version: "0.1.0", author: "Test", description: "Eight themes." });
  const js = `module.exports = () => ({ themes: ${JSON.stringify(themes)} });`;
  await page.evaluate(([m, j]) => (window as unknown as Wn).__wn.installPlugin({ "manifest.json": m, "main.js": j }), [manifest, js]);
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-appearance").click();
  const cards = page.getByTestId("theme-gallery").getByRole("radio");
  await expect(cards).toHaveCount(5);
  await page.getByTestId("theme-show-more").click();
  await expect(cards).toHaveCount(10);
  // The one in use stays visible when collapsed
  await page.getByTestId("theme-card-many:t7").click();
  await page.getByTestId("theme-show-more").click();
  await expect(cards).toHaveCount(5);
  await expect(page.getByTestId("theme-card-many:t7")).toBeVisible();
});

test("copying in dark mode leaves the light text colors out (pasting into a light document stays readable)", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-appearance").click();
  // Copies the test block's text; what would go to the clipboard, or null when the browser does it.
  const copy = () =>
    page.evaluate(() => {
      document.getElementById("copy-test")?.remove();
      const box = document.createElement("div");
      box.id = "copy-test";
      box.style.userSelect = "text"; // the app is select-none outside text
      box.innerHTML = `<h2 class="text-lg text-foreground">Plan</h2><p style="color: rgb(250, 250, 250)">Some <strong class="font-bold">bold</strong>, <a class="underline" href="https://example.com/x">a site</a> and <a href="forgor://note/1">a note</a><svg></svg><button>Copy</button></p>`;
      document.body.append(box);
      getSelection()!.selectAllChildren(box);
      const e = new ClipboardEvent("copy", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true });
      box.dispatchEvent(e);
      box.remove();
      return e.defaultPrevented ? { html: e.clipboardData!.getData("text/html"), text: e.clipboardData!.getData("text/plain") } : null;
    });

  await page.getByTestId("theme-mode").getByRole("radio", { name: "Light" }).click();
  expect(await copy()).toBeNull();

  await page.getByTestId("theme-mode").getByRole("radio", { name: "Dark" }).click();
  await expect(html(page)).toHaveClass(/dark/);
  const copied = await copy();
  expect(copied?.html).toBe('<h2>Plan</h2><p>Some <strong>bold</strong>, <a href="https://example.com/x">a site</a> and <a>a note</a></p>');
  expect(copied?.text).toContain("Some bold, a site and a note");
});
