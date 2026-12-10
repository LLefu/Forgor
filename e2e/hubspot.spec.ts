import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build's projects, terminals and tab are fakes (src/platform/hubspot.ts, `__wn.fakeHubspot`).

type Fake = {
  sessions: { id: number; script: string; running: boolean }[];
  print(id: number, text: string): void;
  exit(id: number, code?: number): void;
  opened: string[];
  pages: Map<string, { portalId: number | null; contentId: number | null; contentType: string | null }>;
};
const fake = <T,>(page: Page, src: string) => page.evaluate((s) => new Function("h", `return (${s})(h)`)((window as unknown as { __wn: { fakeHubspot: Fake } }).__wn.fakeHubspot) as T, src);

test("Hubspot: projects, environments, scripts in a terminal, and live ⇄ local ⇄ editor", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => !!(window as unknown as { __wn?: { fakeHubspot?: unknown } }).__wn?.fakeHubspot);
  // The global HubSpot CLI is on another client's account (not one of Acme's environments).
  await fake(page, `(h) => { h.globalAccounts.push({ name: "other", id: 99999 }); h.projects[0].accounts.push({ name: "other", id: 99999 }); h.projects[0].defaultAccount = "99999"; }`);
  await enablePlugin(page, "hubspot");
  await page.getByTestId("nav-hubspot").click();

  // Nothing shows until a project is linked to a folder (in the folder's panel, from the projects found).
  await expect(page.getByTestId("hubspot-no-projects")).toContainText("No projects assigned");
  const link = async (folder: string, project: string) => {
    await page.getByTestId(`tree-folder-${folder}`).locator("span.truncate").click();
    const section = page.getByTestId("folder-panel").getByTestId("folder-hubspot");
    await section.getByTestId("hubspot-link-project").click();
    await section.getByTestId("hubspot-project-picker").getByLabel("Search projects").fill(project);
    await section.getByTestId("hubspot-project-option").click();
    await expect(section.getByTestId("hubspot-project-chip")).toContainText(project === "acme" ? "Acme website" : "Globex website");
  };
  await link("Acme migration", "acme");
  await link("Internal", "globex");
  await page.getByTestId("folder-panel").getByTestId("hubspot-project-chip").getByText("Globex website").click();

  // The rail, like Jira's and Bitbucket's: the folder's icon or two letters.
  const projects = page.getByTestId("hubspot-projects").getByTestId("rail-item");
  await expect(projects).toHaveCount(2);
  await expect(page.getByTestId("hubspot-no-projects")).toHaveCount(0);
  await expect(projects.first()).toHaveAttribute("aria-label", "Acme website · Acme migration · React · feat/ACME-12-hero");
  await expect(projects.first()).toHaveText("AC");
  await expect(projects.nth(1)).toHaveAttribute("aria-label", /^Globex website · Internal · HubL/);
  await expect(projects.nth(1)).toHaveAttribute("aria-pressed", "true");

  // A HubL theme: its own CLI is on "live", which is Prod (guessed from the name). HubL has no Local.
  await expect(page.getByTestId("hubspot-env-prod")).toHaveAttribute("aria-pressed", "true");
  // Switching runs the CLI (`npx hs accounts use`) and the tab goes to that account.
  await page.getByTestId("hubspot-env-sandbox").click();
  await expect(page.getByTestId("hubspot-env-sandbox")).toHaveAttribute("aria-pressed", "true");
  expect(await fake<unknown[]>(page, "(h) => h.switched")).toEqual([{ path: "/Users/you/Projects/globex-website", account: 145818607 }]);
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/global-home/145818607");
  await expect(page.getByTestId("hubspot-local")).toHaveCount(0);
  await page.getByTestId("hubspot-watch").click();
  await expect(page.locator('[data-testid="hubspot-session"][data-script="watch-sandbox"]')).toBeVisible();
  await expect(page.getByTestId("hubspot-terminal")).toContainText("watch-sandbox");
  await expect(page.getByTestId("nav-hubspot")).toContainText("1");

  // Prod asks first.
  // A HubL project's start script (webpack serve) isn't on the bar, only under More.
  await expect(page.getByTestId("hubspot-dev")).toHaveCount(0);
  await page.getByTestId("hubspot-env-prod").click();
  await page.getByTestId("hubspot-upload").click();
  await expect(page.getByRole("alertdialog").or(page.getByRole("dialog"))).toContainText("Prod · live (25187927)");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.locator('[data-testid="hubspot-session"][data-script="upload-live"]')).toHaveCount(0);

  // Site opens the environment's site, from HubSpot's domains.
  await page.getByTestId("hubspot-site-home").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://www.globex.com/");
  await expect(page.getByTestId("hubspot-mode")).toHaveText("Live");

  // Typing goes to the script; Ctrl+C stops it.
  await page.getByTestId("hubspot-terminal").click();
  await page.keyboard.type("y");
  await expect(page.getByTestId("hubspot-terminal")).toContainText("y");
  await page.getByTestId("hubspot-session-stop").click();
  await expect(page.locator('[data-testid="hubspot-session"][data-script="watch-sandbox"]')).toContainText("done");
  await expect(page.getByTestId("nav-hubspot")).not.toContainText("1");

  // A React project while the global CLI is on another client's account: asks first, then switches.
  await projects.first().click();
  const ask = page.getByTestId("hubspot-switch-dialog");
  await expect(ask).toContainText("Switch to Acme website?");
  await expect(ask).toContainText("other (99999)");
  // Prod's account is guessed from the folder ("acme"); its site is the client's own domain.
  await ask.getByTestId("hubspot-switch-prod").click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByTestId("hubspot-env-prod")).toHaveAttribute("aria-pressed", "true");
  expect(await fake<unknown[]>(page, "(h) => h.switched.at(-1)")).toEqual({ path: "/Users/you/Projects/acme-website", account: 26940024 });
  await page.getByTestId("hubspot-site-home").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://www.acme.com/");
  // Deploy to Prod: the project's deploy script, given the account, after asking.
  await page.getByTestId("hubspot-deploy").click();
  await expect(page.getByRole("alertdialog").or(page.getByRole("dialog"))).toContainText("branch feat/ACME-12-hero");
  await page.getByRole("button", { name: "Run" }).click();
  await expect(page.locator('[data-testid="hubspot-session"][data-script="deploy"]')).toBeVisible();
  // The CLI is on Prod now, so the deploy needs no --account.
  expect(await fake<number | null>(page, "(h) => h.runAccounts.at(-1)")).toBeNull();

  // Local starts the dev server and opens its start page once it says it's ready; again, it only opens it.
  await page.getByTestId("hubspot-local").click();
  const dev = await fake<number>(page, "(h) => h.sessions.find((s) => s.script === 'start' && s.running).id");
  await fake(page, `(h) => h.print(${dev}, "\\u001b[32mHubSpot CMS dev server running at https://hslocal.net:3000\\u001b[0m, hubid=1\\r\\n")`);
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://hslocal.net:3000/");
  await expect(page.getByTestId("hubspot-mode")).toHaveText("Local");
  await expect(page.getByTestId("hubspot-dev")).toContainText("Stop dev server");
  await page.getByTestId("hubspot-site-home").click();
  await page.getByTestId("hubspot-local").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://hslocal.net:3000/");
  expect(await fake<number>(page, "(h) => h.sessions.filter((s) => s.script === 'start').length")).toBe(1);
  // Closing a running terminal stops the script and closes its tab.
  await page.getByRole("button", { name: "Close start" }).click();
  await page.getByRole("button", { name: "Stop and close" }).click();
  await expect(page.locator('[data-testid="hubspot-session"][data-script="start"]')).toHaveCount(0);
  await expect.poll(() => fake<number>(page, "(h) => h.sessions.filter((s) => s.script === 'start').length")).toBe(0);
  await page.waitForTimeout(400);
  await expect(page.locator('[data-testid="hubspot-session"][data-script="start"]')).toHaveCount(0);
  // A dev server Forgor didn't start (a terminal) already answers on port 3000: Local only opens it.
  await fake(page, "(h) => { h.localUp = true; }");
  await page.getByTestId("hubspot-site-home").click();
  await page.getByTestId("hubspot-local").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://hslocal.net:3000/");
  expect(await fake<number>(page, "(h) => h.sessions.filter((s) => s.script === 'start' && s.running).length")).toBe(0);
  await fake(page, "(h) => { h.localUp = false; }");

  // ⌘F in the tab: Forgor's find bar searches the page.
  await fake(page, "(h) => h.pressFind()");
  await expect(page.getByLabel("Find on this page")).toBeFocused();
  await page.keyboard.type("acme");
  await expect(page.getByTestId("hubspot-find-count")).toHaveText("1 of 3");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("hubspot-find-count")).toHaveText("2 of 3");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.press("Shift+Enter");
  await expect(page.getByTestId("hubspot-find-count")).toHaveText("3 of 3");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("hubspot-find")).toHaveCount(0);

  // Edit / Preview / Live only work on a HubSpot page.
  await expect(page.getByTestId("hubspot-view-edit")).toBeDisabled();
  await fake(
    page,
    `(h) => h.pageDetails.set(424713172191, { name: "Conclusion", url: "https://145818607.hs-sites-eu1.com/conclusion", previewUrl: "https://145818607.hs-sites-eu1.com/conclusion?hs_preview=gHlkRcbK-424713172191", published: true })`,
  );
  await fake(page, `(h) => h.pageDetails.set(99, { name: "Draft", url: "https://www.acme.com/draft", previewUrl: "https://www.acme.com/draft?hs_preview=k-99", published: false })`);
  // (the fake site says which page an address is, like HubSpot's headers)
  await fake(page, `(h) => h.pages.set("https://145818607.hs-sites-eu1.com/conclusion", { portalId: 145818607, contentId: 424713172191, contentType: "SITE_PAGE" })`);
  await page.getByTestId("hubspot-address").fill("https://app-eu1.hubspot.com/pages/145818607/editor/424713172191/content");
  await page.getByTestId("hubspot-address").press("Enter");
  await expect(page.getByTestId("hubspot-view-edit")).toHaveAttribute("aria-pressed", "true");
  await pageTool(page, "hubspot-devmode");
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/pages/145818607/editor/424713172191/content?developerMode=true");
  await page.getByTestId("hubspot-view-preview").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://145818607.hs-sites-eu1.com/conclusion?hs_preview=gHlkRcbK-424713172191");
  await expect(page.getByTestId("hubspot-mode")).toHaveText("Preview");
  // The preview says nothing about itself (no headers in the fake): its address names the page.
  await expect(page.getByTestId("hubspot-view-preview")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("hubspot-view-edit")).toBeEnabled();
  await expect(page.getByTestId("hubspot-view-live")).toBeEnabled();
  await page.getByTestId("hubspot-view-edit").click();
  await page.getByTestId("hubspot-view-live").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://145818607.hs-sites-eu1.com/conclusion");
  await expect(page.getByTestId("hubspot-view-live")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("hubspot-view-edit").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/pages/145818607/editor/424713172191/content");
  // A page that isn't published has no Live.
  await page.getByTestId("hubspot-address").fill("https://app-eu1.hubspot.com/pages/26940024/editor/99/content");
  await page.getByTestId("hubspot-address").press("Enter");
  await expect(page.getByTestId("hubspot-view-preview")).toBeEnabled();
  await expect(page.getByTestId("hubspot-view-live")).toBeDisabled();
  // A blog listing page in the blog editor: no preview, Live is the blog's address, Edit comes back.
  await fake(page, `(h) => h.pageDetails.set(534181892331, { name: "News", url: "https://www.acme.com/news", previewUrl: null, published: true, listing: true })`);
  await fake(page, `(h) => h.pages.set("https://www.acme.com/news", { portalId: 26940024, contentId: 534181892331, contentType: "BLOG_LISTING" })`);
  await page.getByTestId("hubspot-address").fill("https://app-eu1.hubspot.com/blog/26940024/editor/534181892331/content");
  await page.getByTestId("hubspot-address").press("Enter");
  await expect(page.getByTestId("hubspot-view-live")).toBeEnabled();
  await expect(page.getByTestId("hubspot-view-preview")).toBeDisabled();
  await page.getByTestId("hubspot-view-live").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://www.acme.com/news");
  await page.getByTestId("hubspot-view-edit").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/blog/26940024/editor/534181892331/content");
  // HubSpot not answering: a readable reason, and ↻ tries again.
  await page.getByTestId("hubspot-address").fill("https://app-eu1.hubspot.com/pages/26940024/editor/77/content");
  await page.getByTestId("hubspot-address").press("Enter");
  await expect(page.getByTestId("hubspot-page-retry")).toHaveAttribute("data-error", "true");
  await fake(page, `(h) => h.pageDetails.set(77, { name: "Later", url: "https://www.acme.com/later", previewUrl: "https://www.acme.com/later?hs_preview=k-77", published: true })`);
  await page.getByTestId("hubspot-page-retry").click();
  await expect(page.getByTestId("hubspot-view-live")).toBeEnabled();
  await page.getByTestId("hubspot-address").fill("https://app-eu1.hubspot.com/pages/26940024/editor/99/content");
  await page.getByTestId("hubspot-address").press("Enter");
  await expect(page.getByTestId("hubspot-view-live")).toBeDisabled();

  // HubSpot's places keep the account and app domain of the page you're on.
  await expect(page.getByTestId("hubspot-portal")).toHaveText("26940024");
  await page.getByTestId("hubspot-place-pages").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/page-ui/26940024/management/pages/site/all");
  await page.getByTestId("hubspot-address").fill("https://app-eu1.hubspot.com/global-home/145818607");
  await page.getByTestId("hubspot-address").press("Enter");
  await page.getByTestId("hubspot-place-blog-listings").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/blog/145818607/manage/listing-pages");

  // The bar is yours: + adds a place, right-click removes one.
  await expect(page.getByTestId("hubspot-places").locator("[data-testid^=hubspot-place-]:not([data-testid=hubspot-places-add])")).toHaveText(["Website Pages", "Blog", "Blog listings", "Files", "HubDB", "Development"]);
  await page.getByTestId("hubspot-places-add").click();
  await page.locator('[data-testid="hubspot-place-option"][data-place="design-manager"]').click();
  await page.getByTestId("hubspot-place-design-manager").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/design-manager/145818607");
  await page.getByTestId("hubspot-place-blog").click({ button: "right" });
  await page.getByTestId("hubspot-place-remove").click();
  await expect(page.getByTestId("hubspot-place-blog")).toHaveCount(0);

  // HubDB: a menu, empty until the gear picks tables; a table opens straight away
  await page.getByTestId("hubspot-place-hubdb").click();
  await expect(page.getByTestId("hubspot-hubdb-empty")).toBeVisible();
  await page.getByTestId("hubspot-hubdb-choose").click();
  await expect(page.getByTestId("hubspot-hubdb-option")).toHaveText(["FAQ", "Team members", "Vacancies"].map((t) => new RegExp(t)));
  await page.getByTestId("hubspot-hubdb-option").filter({ hasText: "Vacancies" }).click();
  await page.getByTestId("hubspot-hubdb-option").filter({ hasText: "FAQ" }).click();
  await page.getByTestId("hubspot-hubdb-save").click();
  await page.getByTestId("hubspot-place-hubdb").click();
  await expect(page.getByTestId("hubspot-hubdb-table")).toHaveText(["Vacancies", "FAQ"]);
  await page.getByTestId("hubspot-hubdb-table").filter({ hasText: "FAQ" }).click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/hubdb/145818607/table/5001");
  await page.getByTestId("hubspot-place-hubdb").click();
  await page.getByTestId("hubspot-hubdb-all").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://app-eu1.hubspot.com/hubdb/145818607");

  // Project settings: Accept/Prod accounts.
  // Project settings: right-click the project in the plugin's projects bar.
  await projects.first().click({ button: "right" });
  await page.getByTestId("rail-menu-settings").click();
  await expect(page.getByTestId("hubspot-project-settings")).toContainText("Acme website settings");
  await expect(page.getByLabel("Prod account")).toHaveValue("26940024");
  await expect(page.getByLabel("Prod site")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("hubspot-project-settings")).toHaveCount(0);
  // Focus went back to the rail, whose tooltip now covers the bar's first button.
  await page.keyboard.press("Escape");
  // (it can come back: focus or the pointer, still over the rail since the right-click; so the click is sent to the button itself)
  await page.mouse.move(700, 700);
  await page.getByTestId("hubspot-site-home").dispatchEvent("click");
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://www.acme.com/");
  await pageTool(page, "hubspot-debug");
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://www.acme.com/?hsDebug=true");
  // Phone and tablet widths narrow the tab (centred), remembered for next time; the inspector button reaches Rust.
  const browser = page.getByTestId("hubspot-browser");
  await page.getByTestId("hubspot-device-phone").click();
  await expect(browser).toHaveAttribute("data-device", "phone");
  await expect.poll(() => browser.locator("> div").evaluate((el) => el.getBoundingClientRect().width)).toBe(375);
  await page.getByTestId("hubspot-device-tablet").click();
  // Never wider than the area itself.
  await expect.poll(() => browser.locator("> div").evaluate((el) => el.getBoundingClientRect().width)).toBe(Math.min(776, (await browser.boundingBox())!.width));
  expect(await page.evaluate(() => localStorage.getItem("forgor.hubspot.device"))).toBe("tablet");
  // Responsive: any size; the sides grow together (it stays centred), the bottom sets the height
  await page.getByTestId("hubspot-device-responsive").click();
  await expect(browser).toHaveAttribute("data-device", "responsive");
  const box = page.getByTestId("hubspot-responsive");
  const drag = async (testId: string, dx: number, dy: number) => {
    const h = (await page.getByTestId(testId).boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
    await page.mouse.move(h.x + h.width / 2 + dx / 2, h.y + h.height / 2 + dy / 2, { steps: 3 });
    await page.mouse.move(h.x + h.width / 2 + dx, h.y + h.height / 2 + dy, { steps: 3 });
    await page.mouse.up();
  };
  await drag("hubspot-resize-right", -100, 0);
  await expect(page.getByTestId("hubspot-responsive-size")).toHaveText("824 × full");
  await expect.poll(() => box.evaluate((el) => Math.round(el.getBoundingClientRect().width))).toBe(824);
  await drag("hubspot-resize-bottom", 0, -150);
  await expect(page.getByTestId("hubspot-responsive-size")).toHaveText(/^824 × \d+$/);
  const height = Number((await page.getByTestId("hubspot-responsive-size").textContent())!.split("× ")[1]);
  await expect.poll(() => box.evaluate((el) => Math.round(el.getBoundingClientRect().height))).toBe(height);
  expect(JSON.parse((await page.evaluate(() => localStorage.getItem("forgor.hubspot.responsive")))!)).toEqual({ width: 824, height });
  // Double-click a handle: the whole height again
  await page.getByTestId("hubspot-resize-bottom").dblclick();
  await expect(page.getByTestId("hubspot-responsive-size")).toHaveText("824 × full");
  await page.getByTestId("hubspot-device-desktop").click();
  await expect(browser).toHaveAttribute("data-device", "desktop");
  await page.getByTestId("hubspot-inspect").click();
  expect(await page.evaluate(() => (window as unknown as { __wn: { fakeHubspot: { devtools: boolean } } }).__wn.fakeHubspot.devtools)).toBe(true);
  // Switching while on the site goes to that environment's site; the sandbox lists no domains, so its HubSpot address.
  await page.getByTestId("hubspot-env-sandbox").click();
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://145818607.hs-sites-eu1.com/");
  // Picking another project takes the tab to its environment: Globex's CLI is on Prod, so its site.
  await projects.nth(1).click();
  await expect(page.getByTestId("hubspot-switch-dialog")).toHaveCount(0);
  await expect(page.getByTestId("hubspot-address")).toHaveValue("https://www.globex.com/");
});

/** A page tool: its button on a wide bar, else the item in the bar's "More tools" menu. */
async function pageTool(page: Page, testId: string) {
  const button = page.getByTestId(testId);
  if (await button.isVisible()) return button.click();
  await page.getByTestId("hubspot-tools-menu").click();
  await page.getByTestId(`${testId}-item`).click();
}
