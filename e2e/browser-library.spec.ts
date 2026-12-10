import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Browser phase 2: favourites, history, address suggestions, the search popup and importing.
// `__wn.fakeBrowser` (src/platform/browser.ts) plays the pages' part.

type Fake = {
  opened: string[];
  titles: Record<string, string>;
  accessOpened: number;
  navigate(tab: string, url: string): void;
  press(tab: string, id: string): void;
};
const fake = <T,>(page: Page, src: string) => page.evaluate((s) => new Function("b", `return (${s})(b)`)((window as unknown as { __wn: { fakeBrowser: Fake } }).__wn.fakeBrowser) as T, src);
const tabs = (page: Page) => page.getByTestId("tab");
const tabId = async (page: Page) => (await page.getByTestId("browser-page").getAttribute("data-tab"))!;

async function start(page: Page, address = "example.com") {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeBrowser?: unknown } }).__wn?.fakeBrowser);
  await enablePlugin(page, "browser");
  await page.getByTestId("nav-browser").click();
  const box = page.getByTestId("browser-new-tab-input");
  await box.fill(address);
  await box.press("Enter");
  await expect(page.getByTestId("browser-view")).toBeVisible();
  // Its page is made when its area is placed (a frame later): wait for it to have loaded.
  await expect.poll(() => fake<number>(page, "(b) => b.opened.length")).toBeGreaterThan(0);
  return tabId(page);
}

test("Browser favourites: the star, the bar with folders, ⌘D and ⇧⌘B from the page, managing them", async ({ page }) => {
  const id = await start(page);
  const bar = page.getByTestId("browser-favourites-bar");
  // No favourites on the bar yet: no bar.
  await expect(bar).toBeHidden();

  // The star adds the page and opens the popover to name it.
  await page.getByTestId("browser-star").click();
  const popover = page.getByTestId("browser-star-popover");
  await expect(popover).toBeVisible();
  await popover.getByTestId("favourite-name").fill("My example");
  await popover.getByTestId("favourite-done").click();
  await expect(popover).toBeHidden();
  await expect(page.getByTestId("browser-star")).toHaveAttribute("aria-pressed", "true");
  await expect(bar.getByTestId("browser-favourite")).toHaveText("My example");

  // ⌘D in the page (its script sends "star") adds another; the popover's Remove takes it out again.
  await fake(page, `(b) => { b.titles["https://forgor.app/docs"] = "Forgor docs"; b.navigate("${id}", "https://forgor.app/docs"); }`);
  await expect(page.getByTestId("browser-star")).toHaveAttribute("aria-pressed", "false");
  await fake(page, `(b) => b.press("${id}", "star")`);
  await expect(popover).toBeVisible();
  await expect(bar.getByTestId("browser-favourite")).toHaveText(["My example", "Forgor docs"]);
  await popover.getByTestId("favourite-remove").click();
  await expect(bar.getByTestId("browser-favourite")).toHaveText(["My example"]);
  await fake(page, `(b) => b.press("${id}", "star")`);
  await popover.getByTestId("favourite-done").click();

  // A favourite opens in this tab; middle-click opens a tab behind it.
  await bar.getByTestId("browser-favourite").filter({ hasText: "My example" }).click();
  await expect(page.getByTestId("browser-address")).toHaveValue("example.com");
  await bar.getByTestId("browser-favourite").filter({ hasText: "Forgor docs" }).click({ button: "middle" });
  // Behind: not shown yet, so named by its site.
  await expect(tabs(page).filter({ hasText: "forgor.app" })).toHaveCount(1);
  await expect(tabs(page).filter({ hasText: "example.com" })).toHaveAttribute("aria-selected", "true");

  // Managing: a folder on the bar, a favourite dragged into it, the folder's menu opens them all.
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-open-favourites").click();
  const library = page.getByTestId("favourites-dialog");
  await expect(library).toBeVisible();
  await library.getByTestId("favourites-bar").getByTestId("favourites-new-folder").click();
  const rows = library.getByTestId("favourite-row");
  await expect(rows).toHaveCount(3);
  await rows.filter({ hasText: "Forgor docs" }).dragTo(rows.filter({ hasText: "New folder" }));
  await expect(rows.filter({ hasText: "Forgor docs" })).toHaveAttribute("style", /padding-left: 28px/);
  await rows.filter({ hasText: "My example" }).dragTo(rows.filter({ hasText: "New folder" }));
  await rows.filter({ hasText: "New folder" }).getByTestId("favourite-edit").click();
  await page.getByTestId("favourite-name").fill("Docs");
  await page.getByTestId("favourite-done").click();
  await expect(rows.filter({ hasText: "Docs" }).first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(library).toHaveCount(0);

  await tabs(page).filter({ hasText: "example.com" }).click();
  await expect(bar.getByTestId("browser-favourite-folder")).toHaveText("Docs");
  await bar.getByTestId("browser-favourite-folder").click();
  await page.getByTestId("browser-open-all").click();
  await expect(tabs(page).filter({ hasText: "forgor.app" })).toHaveCount(2);

  // Chrome's "Choose another folder…": a dialog with the folder tree and New folder (named in place).
  await fake(page, `(b) => { b.titles["https://chooser.example/"] = "Chooser"; b.navigate("${id}", "https://chooser.example/"); }`);
  await page.getByTestId("browser-star").click();
  await popover.getByTestId("favourite-folder").selectOption({ label: "Choose another folder…" });
  const dialog = page.getByTestId("favourite-folder-dialog");
  await expect(dialog).toBeVisible();
  await expect(popover).toBeHidden();
  await expect(dialog.getByTestId("folder-choice")).toHaveText(["Favourites bar", "Docs", "Other favourites"]);
  await dialog.getByTestId("folder-choice").filter({ hasText: "Docs" }).click();
  await dialog.getByTestId("folder-dialog-new-folder").click();
  const rename = dialog.getByTestId("folder-dialog-rename");
  await expect(rename).toBeFocused();
  await rename.fill("Clients");
  await rename.press("Enter");
  await expect(dialog.getByTestId("folder-choice").filter({ hasText: "Clients" })).toHaveAttribute("aria-selected", "true");
  await dialog.getByTestId("folder-dialog-name").fill("The chooser");
  await dialog.getByTestId("folder-dialog-save").click();
  await expect(dialog).toBeHidden();
  await bar.getByTestId("browser-favourite-folder").filter({ hasText: "Docs" }).click();
  await page.getByRole("menuitem", { name: "Clients" }).click();
  await expect(page.getByTestId("browser-favourite-menu-item").filter({ hasText: "The chooser" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  // The next star offers the folder used last right away.
  await fake(page, `(b) => b.navigate("${id}", "https://another.example/")`);
  await page.getByTestId("browser-star").click();
  await expect(popover.getByTestId("favourite-folder").locator("option")).toHaveText(["Favourites bar", "Other favourites", "Clients", "Choose another folder…"]);
  await popover.getByTestId("favourite-remove").click();

  // ⇧⌘B (from the page) hides the bar, and shows it again.
  await fake(page, `(b) => b.press("${id}", "favourites-bar")`);
  await expect(bar).toBeHidden();
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-toggle-bar").click();
  await expect(bar).toBeVisible();
});

test("Browser history and suggestions: visits recorded, the history page, the address bar's completion, the search popup", async ({ page }) => {
  const id = await start(page);
  await fake(
    page,
    `(b) => {
      b.titles["https://github.com/LLefu/Forgor"] = "Forgor on GitHub";
      b.titles["https://news.ycombinator.com/"] = "Hacker News";
    }`,
  );
  // One at a time (two visits to an address in the same millisecond are one).
  for (const url of ["https://github.com/LLefu/Forgor", "https://news.ycombinator.com/", "https://github.com/LLefu/Forgor"]) {
    await fake(page, `(b) => b.navigate("${id}", "${url}")`);
    await page.waitForTimeout(20);
  }

  // The history (⌘Y from the page): newest first, under Today; search and delete.
  await fake(page, `(b) => b.press("${id}", "history")`);
  const library = page.getByTestId("browser-library");
  await expect(library).toHaveAttribute("data-section", "history");
  const rows = library.getByTestId("history-row");
  await expect(rows).toHaveCount(4);
  await expect(library).toContainText("Today");
  await expect(rows.first()).toContainText("Forgor on GitHub");
  await library.getByTestId("history-search").fill("hacker");
  await expect(rows).toHaveCount(1);
  await rows.first().hover();
  await rows.first().getByTestId("history-delete").click();
  await expect(rows).toHaveCount(0);
  await library.getByTestId("history-search").fill("");
  await expect(rows).toHaveCount(3);

  // The address bar: suggestions as you type, the site completed in grey, Enter goes there.
  await tabs(page).filter({ hasText: "Forgor on GitHub" }).click();
  const address = page.getByTestId("browser-address");
  await address.click();
  // Focusing selects the whole address a frame later; type after that, like a person.
  await page.waitForTimeout(100);
  await address.fill("");
  await address.pressSequentially("exa");
  await expect(page.getByTestId("browser-completion")).toHaveText("example.com");
  const suggestions = page.getByTestId("browser-suggestion");
  await expect(suggestions.first()).toContainText("example.com");
  await expect(suggestions.last()).toHaveAttribute("data-kind", "search");
  await address.press("Enter");
  await expect(address).toHaveValue("example.com");
  // Backspace leaves out the completion (it would put back what was deleted); Tab takes it.
  await address.click();
  await page.waitForTimeout(100);
  await address.fill("");
  await address.pressSequentially("githu");
  await expect(page.getByTestId("browser-completion")).toContainText("b.com");
  await address.press("Backspace");
  await expect(page.getByTestId("browser-completion")).toBeHidden();
  await address.pressSequentially("u");
  await address.press("Tab");
  await expect(address).toHaveValue("github.com");
  await address.press("Escape");
  await address.press("Escape");

  // A new tab: the completion opens the site, and the page is left alone (no focused address bar with a list over it).
  await fake(page, `(b) => b.press("${id}", "new-tab")`);
  const box = page.getByTestId("browser-new-tab-input");
  await expect(box).toBeFocused();
  await box.pressSequentially("exam");
  await expect(page.getByTestId("browser-suggestions")).toBeVisible();
  await box.press("Enter");
  await expect(page.getByTestId("browser-address")).toHaveValue("example.com");
  await expect(page.getByTestId("browser-address")).not.toBeFocused();
  await expect(page.getByTestId("browser-suggestions")).toHaveCount(0);

  // The search popup lists the browser's open tabs (switch to) and pages.
  await page.keyboard.press("ControlOrMeta+Shift+f");
  const overlay = page.getByTestId("search-overlay");
  await overlay.getByTestId("search-input").fill("forgor on");
  const hit = overlay.getByTestId("search-plugin-hit").first();
  await expect(hit).toContainText("Forgor on GitHub");
  await expect(hit).toContainText("github.com/LLefu/Forgor");
  await hit.click();
  await expect(tabs(page).filter({ hasText: "Forgor on GitHub" })).toHaveAttribute("aria-selected", "true");
});

test("Browser import: Chrome's favourites onto the empty bar and its history, Safari asks for Full Disk Access", async ({ page }) => {
  await start(page);
  await page.getByTestId("browser-library-menu").click();
  await page.getByTestId("browser-open-import").click();
  const chrome = page.locator('[data-testid="import-source"][data-source="chrome:Default"]');
  await chrome.getByTestId("import-run").click();
  await expect(chrome.getByTestId("import-result")).toHaveText("3 new favourites and 2 new visits added.");
  // Twice adds nothing.
  await chrome.getByTestId("import-run").click();
  await expect(chrome.getByTestId("import-result")).toHaveText("0 new favourites and 0 new visits added.");

  const safari = page.locator('[data-testid="import-source"][data-source="safari"]');
  await expect(safari.getByTestId("import-run")).toHaveCount(0);
  await safari.getByTestId("import-open-access").click();
  expect(await fake<number>(page, "(b) => b.accessOpened")).toBe(1);

  await page.getByTestId("browser-library-switch").getByText("History").click();
  await expect(page.getByTestId("history-row").filter({ hasText: "Imported page" })).toHaveCount(2);
  await tabs(page).filter({ hasText: "example.com" }).click();
  const bar = page.getByTestId("browser-favourites-bar");
  await expect(bar.getByTestId("browser-favourite")).toHaveText(["Chrome bar page"]);
  await expect(bar.getByTestId("browser-favourite-folder")).toHaveText(["Dev"]);
});
