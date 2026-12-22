import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build talks to a fake Jira (src/platform/jira.ts): boards "WEB board" / "APP board",
// tickets WEB-12, WEB-15, WEB-9 (open), WEB-3 (done), APP-41, APP-38; the token "wrong" is rejected.

async function connect(page: Page) {
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const dialog = page.getByTestId("jira-connect-dialog");
  await dialog.getByLabel("Jira address").fill("acme");
  await dialog.getByLabel("Email").fill("demo@example.com");
  await dialog.getByLabel("API token").fill("wrong");
  await dialog.getByTestId("jira-connect-submit").click();
  await expect(dialog.getByTestId("jira-connect-error")).toContainText("didn't accept");
  await dialog.getByLabel("API token").fill("secret-token");
  await dialog.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");
  await expect(page.getByTestId("jira-account")).toContainText("acme.atlassian.net");
}

test("the calendar is gone; Jira is off until turned on", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-calendar")).toHaveCount(0);
  await expect(page.getByTestId("nav-jira")).toHaveCount(0);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await expect(page.getByTestId("folder-panel")).not.toContainText("Jira");
});

test("overview: all my tickets, with search, filters and sorting; a ticket opens in the same tab", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);

  await expect(page.getByTestId("nav-jira")).toContainText("5"); // open tickets assigned to me
  await page.getByTestId("nav-jira").click();
  const list = page.getByTestId("jira-list");
  const keys = () => list.getByTestId("issue-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-key")));
  await expect(list.getByTestId("issue-row")).toHaveCount(5); // open only
  await expect.poll(keys).toEqual(["APP-41", "WEB-12", "WEB-9", "WEB-15", "APP-38"]); // last updated first

  await page.getByLabel("Sort by").selectOption("priority");
  await expect.poll(keys).toEqual(["APP-41", "WEB-12", "WEB-15", "APP-38", "WEB-9"]);
  await page.getByLabel("Project").selectOption("WEB");
  await expect(list.getByTestId("issue-row")).toHaveCount(3);
  await page.getByLabel("Status").selectOption("done");
  await expect.poll(keys).toEqual(["WEB-3"]);
  await page.getByLabel("Status").selectOption("open");
  await page.getByLabel("Search tickets").fill("dark mode");
  await expect.poll(keys).toEqual(["WEB-15"]);

  // One click: the ticket's page in the Jira tab itself; its back arrow returns to the list
  const tabs = await page.getByTestId("tab").count();
  await list.getByTestId("issue-row").first().click();
  const panel = page.getByTestId("issue-detail");
  await expect(page.getByTestId("tab")).toHaveCount(tabs);
  await expect(page.locator('[data-testid="tab"][aria-selected="true"]')).toHaveAttribute("data-title", "WEB-15 Add dark mode to the marketing site");
  await expect(panel.getByTestId("issue-summary")).toHaveText("Add dark mode to the marketing site");
  await expect(panel.getByTestId("issue-description")).toContainText("Description of WEB-15.");
  await expect(panel.getByTestId("issue-comments")).toContainText("Can you look at this before Friday?");
  await expect(panel.getByTestId("open-in-jira")).toBeVisible();
  // Copy link: the ticket's web address, "Copied" for a moment.
  await panel.getByTestId("issue-copy-link").click();
  await expect(panel.getByTestId("issue-copy-link")).toHaveAttribute("aria-label", "Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^https:\/\/.+\/browse\/WEB-15$/);
  await panel.getByTestId("tab-back").click();
  await expect(page.locator('[data-testid="tab"][aria-selected="true"]')).toHaveAttribute("data-title", "Jira");

  // Images in the description are shown (fetched with the login), not linked.
  await page.getByLabel("Search tickets").fill("");
  await list.locator('[data-key="WEB-12"]').click();
  await expect(page.getByTestId("tab")).toHaveCount(tabs);
  const image = panel.getByTestId("issue-description").getByTestId("jira-image");
  await expect(image).toHaveAttribute("alt", "hero.svg");
  // In a comment too, where Jira gives no file name.
  await expect(panel.getByTestId("issue-comments").getByTestId("jira-image")).toHaveAttribute("alt", "proposal.svg");
  await expect.poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth)).toBe(320);
  expect(errors).toEqual([]);
});

test("the overview's rail: folders with a board filter the list; a double-click opens the board in the same tab", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  // Link WEB's (scrum) board to Acme migration and APP's (kanban) one to another folder
  const link = async (folderName: string, search: string) => {
    await page.getByTestId(`tree-folder-${folderName}`).locator("span.truncate").click();
    const section = page.getByTestId("folder-panel").getByTestId("folder-jira");
    await section.getByTestId("jira-link-board").click();
    await section.getByTestId("jira-board-picker").getByLabel("Search boards").fill(search);
    await expect(section.getByTestId("jira-board-option")).toHaveCount(1);
    await section.getByTestId("jira-board-option").click();
    await expect(section.getByTestId("jira-board-chip")).toHaveCount(1);
  };
  const folders = await page.locator('[data-testid^="tree-folder-"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")!.slice("tree-folder-".length)));
  const other = folders.find((f) => f !== "Acme migration")!;
  await link("Acme migration", "web");
  await link(other, "app");

  await page.getByTestId("nav-jira").click();
  const rail = page.getByTestId("jira-rail");
  const list = page.getByTestId("jira-list");
  await expect(rail.getByTestId("rail-item")).toHaveCount(2);
  await expect(page.getByLabel("Project", { exact: true })).toHaveCount(0); // the rail replaces it
  const acme = rail.getByRole("button", { name: "Acme migration" });
  await expect(acme).toContainText("AC"); // no icon: its first letters
  await expect(acme).toContainText("3"); // my open WEB tickets

  // Click: only that folder's tickets; again: all
  await acme.click();
  await expect(list.getByTestId("issue-row")).toHaveCount(3);
  await expect(page.getByTestId("jira-page").locator("h1")).toHaveText("Acme migration");
  await acme.click();
  await expect(list.getByTestId("issue-row")).toHaveCount(5);

  // Right-click: Forgor's menu (filter, open the board here or in a new tab, the folder)
  await acme.click({ button: "right" });
  const menu = page.getByTestId("rail-menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Show only this project", "Open board", "Open board in new tab", "Show folder"]);
  await menu.getByTestId("rail-menu-filter").click();
  await expect(list.getByTestId("issue-row")).toHaveCount(3);
  await acme.click({ button: "right" });
  await expect(menu.getByTestId("rail-menu-filter")).toHaveText("Show all projects");
  await menu.getByTestId("rail-menu-filter").click();
  await expect(list.getByTestId("issue-row")).toHaveCount(5);
  await acme.click({ button: "right" });
  await menu.getByTestId("rail-menu-folder").click();
  await expect(page.getByTestId("folder-panel")).toBeVisible();

  // Double-click: the board, in the same tab
  const tabs = await page.getByTestId("tab").count();
  await acme.dblclick();
  const board = page.getByTestId("jira-board-page");
  await expect(board).toHaveAttribute("data-kind", "scrum");
  await expect(page.getByTestId("tab")).toHaveCount(tabs);
  await expect(page.locator('[data-testid="tab"][aria-selected="true"]')).toHaveAttribute("data-title", "Acme migration board");
  // Backlog: the active sprint, the future one, then the backlog; everyone's tickets
  await board.getByTestId("board-tab-backlog").click();
  const group = (id: string) => board.locator(`[data-testid="board-group"][data-id="${id}"]`);
  await expect(group("sprint-11")).toContainText("WEB Sprint 7");
  await expect(group("sprint-11").getByTestId("backlog-row")).toHaveCount(6); // WEB-12, 15, 9, 20, 22 and the done WEB-23
  await expect(group("sprint-12").getByTestId("backlog-row")).toHaveText([/WEB-24/]);
  await expect(group("backlog").getByTestId("backlog-row")).toHaveText([/WEB-25/]);
  await expect(group("sprint-11").locator('[data-testid="backlog-row"][data-mine]')).toHaveCount(3); // WEB-12, 15, 9
  // Active sprint: the board's columns, tickets by status
  await board.getByTestId("board-tab-board").click();
  const column = (name: string) => board.locator(`[data-testid="board-column"][data-name="${name}"]`);
  await expect(board.getByTestId("board-column")).toHaveCount(5);
  await expect(column("In Review").getByTestId("board-card")).toHaveCount(2); // WEB-9, WEB-22
  await expect(column("Done").getByTestId("board-card")).toHaveText([/WEB-23/]);
  await expect(column("Client review").getByTestId("board-card")).toHaveCount(0);
  // My tickets stand out (a ring around my picture): WEB-9 is mine, WEB-22 Joost's
  await expect(column("In Review").locator('[data-testid="board-card"][data-mine]')).toHaveText([/WEB-9/]);
  await expect(board.locator('[data-testid="board-card"][data-mine]').getByTestId("mine-avatar")).toHaveCount(3);
  await expect(board.getByTestId("board-lane")).toHaveCount(0); // no sub-tasks in this sprint: plain columns
  // Filters: Person, Status, Sprint (the next sprint has WEB-24's sub-tasks: swimlanes)
  await board.getByTestId("board-filter-person").click();
  await page.getByTestId("board-filter-person-option").filter({ hasText: "Joost Bakker" }).click();
  await page.keyboard.press("Escape");
  await expect(board.getByTestId("board-card")).toHaveText([/WEB-22/]);
  await board.getByTestId("board-filter-status").click();
  await page.getByTestId("board-filter-status-option").filter({ hasText: "To Do" }).click();
  await page.keyboard.press("Escape");
  await expect(board.getByTestId("board-card")).toHaveCount(0);
  await board.getByTestId("board-filter-clear").click();
  await expect(board.getByTestId("board-card")).toHaveCount(6);
  await board.getByTestId("board-filter-sprint").click();
  await page.getByTestId("board-filter-sprint-option").filter({ hasText: "WEB Sprint 8" }).click();
  await page.keyboard.press("Escape");
  await expect(board.getByTestId("board-filter-sprint")).toHaveText(/WEB Sprint 8/);
  const lane = (key: string) => board.locator(`[data-testid="board-lane"][data-key="${key}"]`);
  await expect(board.getByTestId("board-lane")).toHaveCount(2); // WEB-24's, then the rest
  await expect(lane("WEB-24").getByTestId("board-lane-parent")).toHaveText(/WEB-24\s*Search page/);
  await expect(lane("WEB-24").locator('[data-testid="board-column"][data-name="In Progress"]').getByTestId("board-card")).toHaveText([/WEB-26/]);
  await expect(lane("WEB-24").locator('[data-testid="board-column"][data-name="To Do"]').getByTestId("board-card")).toHaveText([/WEB-27/]);
  await expect(board.locator('[data-testid="board-card"][data-key="WEB-24"]')).toHaveCount(0); // the parent heads its lane
  await lane("WEB-24").getByTestId("board-lane-toggle").click();
  await expect(lane("WEB-24").getByTestId("board-card")).toHaveCount(0);
  await board.getByTestId("board-filter-clear").click();
  await expect(board.getByTestId("board-lane")).toHaveCount(0);
  await board.getByLabel("Search the board").fill("Joost");
  await expect(board.getByTestId("board-card")).toHaveText([/WEB-22/]);

  // A card opens the ticket in the same tab; back → the board → the overview
  await board.getByTestId("board-card").click();
  await expect(page.getByTestId("issue-detail").getByTestId("issue-summary")).toHaveText("Blog listing");
  await expect(page.getByTestId("tab")).toHaveCount(tabs);
  await page.getByTestId("issue-detail").getByTestId("tab-back").click();
  await expect(board).toBeVisible();
  await board.getByTestId("tab-back").click();
  await expect(page.getByTestId("jira-rail")).toBeVisible();

  // A kanban board: List and Board, no sprints
  await rail.getByRole("button", { name: other }).dblclick();
  await expect(board).toHaveAttribute("data-kind", "kanban");
  await board.getByTestId("board-tab-backlog").click();
  await expect(board.getByTestId("board-tab-backlog")).toHaveText("List");
  await expect(board.getByTestId("backlog-row")).toHaveCount(3); // APP-41, APP-38, APP-44
  await board.getByTestId("board-tab-board").click();
  await expect(board.locator('[data-testid="board-column"][data-name="To Do"]').getByTestId("board-card")).toHaveCount(2);
  expect(errors).toEqual([]);
});

test("a folder links one or more boards: my tickets under the notes, View all, a ticket opens as a page", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const folder = page.getByTestId("folder-panel");
  const section = folder.getByTestId("folder-jira");
  const pick = async (search: string) => {
    await section.getByTestId("jira-link-board").click();
    await page.waitForTimeout(300); // the list stays open
    await section.getByTestId("jira-board-picker").getByLabel("Search boards").fill(search);
    await expect(section.getByTestId("jira-board-option")).toHaveCount(1);
    await section.getByTestId("jira-board-option").click();
  };

  await pick("web");
  await expect(section.getByTestId("jira-board-chip")).toHaveText(["WEB board"]);
  await expect(section.getByTestId("issue-row")).toHaveCount(3);
  // Below the notes
  const below = await folder.evaluate((el) => {
    const headings = [...el.querySelectorAll("section > button")].map((b) => b.textContent ?? "");
    return headings.findIndex((h) => h.startsWith("Notes")) < headings.findIndex((h) => h.startsWith("Jira"));
  });
  expect(below).toBe(true);

  // A second board: its tickets join the list
  await pick("app");
  await expect(section.getByTestId("jira-board-chip")).toHaveText(["WEB board", "APP board"]);
  await expect(section.getByTestId("issue-row")).toHaveCount(5);
  // A board that's already linked isn't offered again
  await section.getByTestId("jira-link-board").click();
  await section.getByLabel("Search boards").fill("board");
  await expect(section.getByTestId("jira-board-option").filter({ hasText: /^(WEB|APP) board/ })).toHaveCount(0);
  await section.getByTestId("jira-board-cancel").click();
  await expect(section.getByTestId("jira-board-picker")).toHaveCount(0);
  // Esc cancels too (and leaves the folder panel open)
  await section.getByTestId("jira-link-board").click();
  await section.getByLabel("Search boards").press("Escape");
  await expect(section.getByTestId("jira-board-picker")).toHaveCount(0);
  await expect(folder).toBeVisible();

  // Boards are found by project name too, also beyond the first page of 50
  await section.getByTestId("jira-link-board").click();
  await section.getByLabel("Search boards").fill("schadegarant");
  await expect(section.getByTestId("jira-board-option")).toHaveText([/Sprint board/]);
  await section.getByLabel("Search boards").fill("team 60");
  await expect(section.getByTestId("jira-board-option")).toHaveText([/Team 60 board/]);
  await section.getByLabel("Search boards").press("Escape");

  // A ticket opens as a page, the folder's panel stays
  await section.getByTestId("issue-row").first().click();
  await expect(page.getByTestId("issue-detail")).toBeVisible();
  await expect(section).toBeVisible();

  // View all → the folder's page with both boards
  await section.getByTestId("jira-view-all").click();
  await expect(page.locator('[data-testid="tab"][aria-selected="true"]')).toHaveAttribute("data-title", "Jira · Acme migration");
  await expect(page.getByTestId("jira-page")).toContainText("WEB board · APP board");
  await expect(page.getByTestId("jira-list").getByTestId("issue-row")).toHaveCount(5);

  // Unlink one board, then the other
  await section.getByRole("button", { name: "Unlink WEB board" }).click();
  await expect(section.getByTestId("jira-board-chip")).toHaveText(["APP board"]);
  await expect(section.getByTestId("issue-row")).toHaveCount(2);
  await section.getByRole("button", { name: "Unlink APP board" }).click();
  await expect(section.getByTestId("jira-board-chip")).toHaveCount(0);
  await expect(section.getByTestId("jira-link-board")).toHaveText(/Link a Jira board/);
});

test("disconnecting forgets the account", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("jira-disconnect").click();
  await page.getByRole("button", { name: "Disconnect" }).last().click();
  await expect(page.getByTestId("jira-connect")).toBeVisible();
  await page.getByTestId("nav-jira").click();
  await expect(page.getByTestId("jira-not-connected")).toBeVisible();
});

test("in the overview, tickets of a board linked to a folder with an icon show that icon", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const folder = page.getByTestId("folder-panel");
  await folder.getByTestId("jira-link-board").click();
  await page.getByTestId("jira-board-picker").getByLabel("Search boards").fill("web");
  await expect(page.getByTestId("jira-board-option")).toHaveCount(1);
  await page.getByTestId("jira-board-option").click();
  await folder.getByTestId("folder-icon-button").click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("folder-icon-upload").click();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#16a34a"/></svg>`;
  await (await chooser).setFiles({ name: "acme.svg", mimeType: "image/svg+xml", buffer: Buffer.from(svg) });
  await expect(folder.getByTestId("folder-icon").first()).toBeVisible();

  await expect(page.getByTestId("nav-jira")).toContainText("5"); // open tickets assigned to me
  await page.getByTestId("nav-jira").click();
  const list = page.getByTestId("jira-list");
  await expect(list.locator('[data-key="WEB-12"]').getByTestId("issue-folder-icon")).toBeVisible();
  await expect(list.locator('[data-key="WEB-12"]').getByTestId("issue-folder-icon")).toHaveAttribute("title", "Acme migration · Priority: High");
  await expect(list.locator('[data-key="APP-41"]').getByTestId("issue-folder-icon")).toHaveCount(0);
  // The icon replaces the priority bar
  await expect(list.locator('[data-key="WEB-12"]').getByLabel(/^Priority:/)).toHaveCount(0);
  await expect(list.locator('[data-key="APP-41"]').getByLabel("Priority: Highest")).toBeVisible();
  // Titles line up with or without an icon
  const lefts = await list.getByTestId("issue-row").evaluateAll((rows) => rows.map((r) => Math.round(r.querySelector(".truncate")!.getBoundingClientRect().left)));
  expect(new Set(lefts).size).toBe(1);
});

test("several accounts: tickets from all sites together, each opening on its own site; boards per site", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  // A second account, on another site (another email): "client" sites have CL-7 and their own WEB-12.
  await page.getByTestId("jira-connect").click();
  const dialog = page.getByTestId("jira-connect-dialog");
  await dialog.getByLabel("Jira address").fill("bigclient");
  await dialog.getByLabel("Email").fill("me@bigclient.com");
  await dialog.getByLabel("API token").fill("other-token");
  await dialog.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account-row")).toHaveCount(2);
  await expect(page.getByTestId("jira-account-row").nth(1)).toContainText("me@bigclient.com · bigclient.atlassian.net");

  // The overview has both sites' open tickets; the two WEB-12s are different tickets.
  await page.getByTestId("nav-jira").click();
  const rows = page.getByTestId("jira-page").getByTestId("issue-row");
  await expect(rows.filter({ hasText: "CL-7" })).toHaveCount(1);
  await expect(rows.filter({ hasText: "WEB-12" })).toHaveCount(2);
  await expect(page.getByTestId("nav-jira")).toContainText("7"); // 5 + 2
  await rows.filter({ hasText: "contact form sends twice" }).click();
  await expect(page.getByTestId("issue-summary")).toHaveText("Client site: contact form sends twice");
  await page.getByTestId("nav-jira").click();
  await rows.filter({ hasText: "Homepage hero loads slowly" }).click();
  await expect(page.getByTestId("issue-summary")).toHaveText("Homepage hero loads slowly on mobile");

  // Board 1 exists on both sites: linking one doesn't link the other, and the chips say which site.
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const section = page.getByTestId("folder-panel").getByTestId("folder-jira");
  await section.getByTestId("jira-link-board").click();
  await section.getByLabel("Search boards").fill("client portal");
  await expect(section.getByTestId("jira-board-option")).toHaveCount(1);
  await section.getByTestId("jira-board-option").click();
  await expect(section.getByTestId("jira-board-chip")).toHaveText([/Client portal board\s*· bigclient/]);
  await expect(section.getByTestId("issue-row")).toHaveText([/CL-7/]);
  await section.getByTestId("jira-link-board").click();
  await section.getByLabel("Search boards").fill("WEB board");
  await expect(section.getByTestId("jira-board-option")).toHaveCount(1);
  await section.getByTestId("jira-board-option").click();
  await expect(section.getByTestId("jira-board-chip")).toHaveCount(2);
  await expect(section.getByTestId("issue-row")).toHaveCount(4);

  // Disconnecting one account leaves the other.
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-jira").click();
  await page.getByTestId("jira-account-row").nth(1).getByTestId("jira-disconnect").click();
  await page.getByRole("button", { name: "Disconnect" }).last().click();
  await expect(page.getByTestId("jira-account-row")).toHaveCount(1);
  await page.getByTestId("nav-jira").click();
  await expect(rows.filter({ hasText: "CL-7" })).toHaveCount(0);
  await expect(rows.filter({ hasText: "WEB-12" })).toHaveCount(1);
});

test("the ticket page changes the ticket: title, description, status, assignee, priority, sprint, a comment with a mention", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("nav-jira").click();
  await page.getByTestId("jira-list").locator('[data-key="WEB-15"]').click();
  const panel = page.getByTestId("issue-detail");

  // Title: click, type, Enter (editable once Jira said so)
  await expect(panel.getByTestId("issue-summary")).toHaveAttribute("title", "Click to edit");
  await panel.getByTestId("issue-summary").click();
  await panel.getByTestId("issue-summary-input").fill("Dark mode for the marketing site");
  await panel.getByTestId("issue-summary-input").press("Enter");
  await expect(panel.getByTestId("issue-summary")).toHaveText("Dark mode for the marketing site");

  // Description: Edit (rich text; markdown-style typing turns into formatting), save
  await panel.getByTestId("issue-description-edit").click();
  const description = panel.getByTestId("issue-description-editor").locator(".ProseMirror");
  await expect(description).toBeFocused();
  await page.keyboard.press("ControlOrMeta+a");
  await description.pressSequentially("Follow the **system** setting.");
  await expect(description.locator("strong")).toHaveText("system");
  await panel.getByTestId("issue-description-editor-save").click();
  await expect(panel.getByTestId("issue-description")).toContainText("Follow the system setting.");
  await expect(panel.getByTestId("issue-description").locator("strong")).toHaveText("system");

  // Status: the ticket's transitions
  await panel.getByTestId("issue-status-button").click();
  await page.getByTestId("issue-status-menu").getByRole("menuitem", { name: /In Progress/ }).click();
  await expect(panel.getByTestId("issue-status")).toHaveText("In Progress");

  // Assignee: someone else, then back with "Assign to me"
  await panel.getByTestId("issue-assignee").click();
  await page.getByTestId("issue-assignee-picker").getByRole("button", { name: "Sanne de Vries" }).click();
  await expect(panel.getByTestId("issue-assignee")).toContainText("Sanne de Vries");
  await panel.getByTestId("issue-assign-me").click();
  await expect(panel.getByTestId("issue-assignee")).toContainText("Demo User");
  await expect(panel.getByTestId("issue-assign-me")).toHaveCount(0);

  // Priority and sprint
  await panel.getByTestId("issue-priority").click();
  await page.getByRole("menuitem", { name: "Priority: Low Low", exact: true }).click();
  await expect(panel.getByTestId("issue-priority")).toContainText("Low");
  await expect(panel.getByTestId("issue-sprint")).toContainText("WEB Sprint 7");
  await panel.getByTestId("issue-sprint").click();
  await page.getByRole("menuitem", { name: /WEB Sprint 8/ }).click();
  await expect(panel.getByTestId("issue-sprint")).toContainText("WEB Sprint 8");

  // A comment: "@" picks a person
  await panel.getByTestId("issue-comment-open").click();
  const box = panel.getByTestId("issue-comment-box").locator(".ProseMirror");
  await box.pressSequentially("@San");
  await page.getByTestId("mention-list").getByRole("option", { name: "Sanne de Vries" }).click();
  await box.pressSequentially("can you check?");
  await expect(box).toHaveText("@Sanne de Vries can you check?");
  await expect(box.locator("[data-mention]")).toHaveText("@Sanne de Vries");
  await panel.getByTestId("issue-comment-box-save").click();
  await expect(panel.getByTestId("issue-comments").getByTestId("issue-comment").first()).toContainText("Sanne de Vries can you check?");

  // My own comments (also replies) can be edited; others' can't
  const sanne = panel.getByTestId("issue-comment").filter({ hasText: "Can you look at this before Friday?" });
  await expect(sanne.getByTestId("issue-comment-edit")).toHaveCount(0);
  const mine = panel.getByTestId("issue-comment").filter({ hasText: "can you check?" });
  await mine.getByTestId("issue-comment-edit").click();
  const edit = mine.getByTestId("issue-comment-edit-box").locator(".ProseMirror");
  await expect(edit).toHaveText("@Sanne de Vries can you check?");
  await edit.press("End");
  await edit.pressSequentially(" Before Friday");
  await mine.getByTestId("issue-comment-edit-box-save").click();
  await expect(panel.getByTestId("issue-comment-edit-box")).toHaveCount(0);
  await expect(panel.getByTestId("issue-comments").getByTestId("issue-comment").first()).toContainText("can you check? Before Friday");

  // …and deleted (after asking); others' can't
  await expect(sanne.getByTestId("issue-comment-delete")).toHaveCount(0);
  await mine.getByTestId("issue-comment-delete").click();
  await page.getByTestId("confirm-dialog").getByRole("button", { name: "Delete" }).click();
  await expect(panel.getByTestId("issue-comment").filter({ hasText: "can you check?" })).toHaveCount(0);

  // Replies sit under the comment they answer, like in Jira; Reply writes one in that thread
  const thread = panel.getByTestId("issue-thread").filter({ hasText: "Can you look at this before Friday?" });
  await expect(thread.getByTestId("issue-replies")).toContainText("is next.");
  await thread.getByTestId("issue-comment-reply").first().click();
  const replyBox = thread.getByTestId("issue-reply-box").locator(".ProseMirror");
  await replyBox.pressSequentially("Done now");
  await thread.getByTestId("issue-reply-box-save").click();
  await expect(thread.getByTestId("issue-reply-box")).toHaveCount(0);
  await expect(thread.getByTestId("issue-replies").getByTestId("issue-comment").last()).toContainText("Done now");
  expect(errors).toEqual([]);
});

test("editing a description with an image shows the image, not Jira's markup, and keeps it", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("nav-jira").click();
  await page.getByTestId("jira-list").locator('[data-key="WEB-12"]').click();
  const panel = page.getByTestId("issue-detail");
  await expect(panel.getByTestId("issue-description").getByTestId("jira-image")).toBeVisible();

  await panel.getByTestId("issue-description-edit").click();
  const editor = panel.getByTestId("issue-description-editor");
  await expect(editor.getByTestId("jira-image")).toHaveAttribute("alt", "hero.svg");
  await expect(editor).not.toContainText("jira:");
  // The caret starts at the end, after the image: typing adds a line below it (never replaces it)
  await page.keyboard.type("Below the image");
  await editor.getByRole("button", { name: "Bullet list" }).click();
  await expect(editor.locator(".ProseMirror ul li")).toHaveText("Below the image");
  await panel.getByTestId("issue-description-editor-save").click();

  const view = panel.getByTestId("issue-description");
  await expect(view).toContainText("Description of WEB-12.");
  await expect(view.getByTestId("jira-image")).toHaveAttribute("alt", "hero.svg");
  await expect(view.locator("ul li")).toHaveText("Below the image");
  expect(errors).toEqual([]);
});

test("a ticket's Refresh also brings new comments; its bar stays at the top while scrolling", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("nav-jira").click();
  await page.getByTestId("jira-list").locator('[data-key="WEB-15"]').click();
  const panel = page.getByTestId("issue-detail");
  await expect(panel.getByTestId("issue-comments")).toContainText("Can you look at this before Friday?");

  // A comment made in Jira since: Refresh shows it (it used to refresh only the fields)
  await page.evaluate(() => (window as unknown as { __wn: { fakeJira: { comment(k: string, a: string, t: string): void } } }).__wn.fakeJira.comment("WEB-15", "Sanne de Vries", "New since you opened it"));
  await panel.getByTestId("issue-refresh").click();
  await expect(panel.getByTestId("issue-comments")).toContainText("New since you opened it");

  await page.setViewportSize({ width: 1100, height: 420 });
  const bar = page.getByTestId("issue-bar");
  const top = (await bar.boundingBox())!.y;
  await panel.getByTestId("issue-comments").hover();
  await page.mouse.wheel(0, 2000);
  await expect.poll(async () => (await panel.getByTestId("issue-summary").boundingBox())?.y ?? -1).toBeLessThan(top);
  expect(Math.abs((await bar.boundingBox())!.y - top)).toBeLessThan(2);
});

test("the board can be changed: drag to a column, within one, between sprints, several at once; right-click, assign, create", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const section = page.getByTestId("folder-panel").getByTestId("folder-jira");
  await section.getByTestId("jira-link-board").click();
  await section.getByTestId("jira-board-picker").getByLabel("Search boards").fill("web");
  await section.getByTestId("jira-board-option").click();
  await page.getByTestId("nav-jira").click();
  await page.getByTestId("jira-rail").getByRole("button", { name: "Acme migration" }).dblclick();
  const board = page.getByTestId("jira-board-page");
  const column = (name: string) => board.locator(`[data-testid="board-column"][data-name="${name}"]`);
  const card = (key: string) => board.locator(`[data-testid="board-card"][data-key="${key}"]`);
  await expect(column("To Do").getByTestId("board-card")).toHaveCount(2); // WEB-15, WEB-20

  // The columns fill the page and scroll on their own
  const main = (await page.getByTestId("main").boundingBox())!;
  const cols = (await board.getByTestId("board-columns").boundingBox())!;
  expect(cols.y + cols.height).toBeLessThanOrEqual(main.y + main.height + 1);
  await expect(column("To Do").getByTestId("column-drop-list")).toHaveCSS("overflow-y", "auto");

  // Drag a card to another column: its status changes
  await card("WEB-15").dragTo(column("In Progress").getByTestId("column-drop"));
  await expect(column("In Progress").getByTestId("board-card")).toHaveText([/WEB-12/, /WEB-15/]);
  await expect(column("To Do").getByTestId("board-card")).toHaveText([/WEB-20/]);
  // To the top: on the column's header (the line above the first card is inside the scrolling list, not cut off)
  await card("WEB-15").dragTo(column("In Progress").locator("h3"));
  await expect(column("In Progress").getByTestId("board-card")).toHaveText([/WEB-15/, /WEB-12/]);
  // A column no status leads to takes nothing
  await card("WEB-20").dragTo(column("Client review").getByTestId("column-drop"));
  await expect(column("To Do").getByTestId("board-card")).toHaveText([/WEB-20/]);
  // Within a column: the order (Jira's rank)
  await expect(column("In Review").getByTestId("board-card")).toHaveText([/WEB-9/, /WEB-22/]);
  await card("WEB-22").dragTo(card("WEB-9"), { targetPosition: { x: 20, y: 4 } });
  await expect(column("In Review").getByTestId("board-card")).toHaveText([/WEB-22/, /WEB-9/]);

  // "+" at the bottom of a column: a new ticket there
  await column("In Progress").getByTestId("column-create").click();
  await board.getByTestId("board-create-input").fill("Write the release notes");
  await board.getByTestId("board-create-input").press("Enter");
  await expect(column("In Progress").getByTestId("board-card")).toHaveText([/WEB-15/, /WEB-12/, /Write the release notes/]);
  await board.getByTestId("board-create-input").press("Escape");

  // Click the avatar: someone else
  await card("WEB-20").getByTestId("board-assignee").click();
  await page.getByTestId("issue-assignee-picker").getByText("Lisa Jansen").click();
  await expect(card("WEB-20").getByTestId("board-assignee")).toHaveAttribute("aria-label", "Assignee: Lisa Jansen");
  await expect(board).toBeVisible(); // the click didn't open the ticket

  // Backlog: drag from the backlog into the next sprint
  await board.getByTestId("board-tab-backlog").click();
  const group = (id: string) => board.locator(`[data-testid="board-group"][data-id="${id}"]`);
  const row = (key: string) => board.locator(`[data-testid="backlog-row"][data-key="${key}"]`);
  await row("WEB-25").dragTo(group("sprint-12").getByTestId("board-drop"));
  await expect(group("sprint-12").getByTestId("backlog-row")).toHaveText([/WEB-24/, /WEB-25/]);
  await expect(group("backlog").getByTestId("backlog-row")).toHaveCount(0);

  // ⌘/Ctrl-click two, drag both back to the backlog
  await row("WEB-24").click({ modifiers: ["ControlOrMeta"] });
  await row("WEB-25").click({ modifiers: ["ControlOrMeta"] });
  await expect(board.getByTestId("board-selection")).toHaveText(/2 selected/);
  await row("WEB-24").dragTo(group("backlog").getByTestId("board-drop"));
  await expect(group("backlog").getByTestId("backlog-row")).toHaveText([/WEB-24/, /WEB-25/]);
  await expect(group("sprint-12").getByTestId("backlog-row")).toHaveCount(0);

  // Right-click: move to a sprint, to the top
  await row("WEB-20").click({ button: "right" });
  await page.getByTestId("issue-menu-move").click();
  await page.getByTestId("issue-menu-sprint").filter({ hasText: "WEB Sprint 8" }).click();
  await expect(group("sprint-12").getByTestId("backlog-row")).toHaveText([/WEB-20/]);
  await row("WEB-25").click({ button: "right" });
  await page.getByTestId("issue-menu-top").click();
  await expect(group("backlog").getByTestId("backlog-row")).toHaveText([/WEB-25/, /WEB-24/]);

  // Create in the backlog
  await group("backlog").getByTestId("board-create").click();
  await board.getByTestId("board-create-input").fill("Plan the launch");
  await board.getByTestId("board-create-input").press("Enter");
  await expect(group("backlog").getByTestId("backlog-row")).toHaveText([/WEB-25/, /WEB-24/, /Plan the launch/]);
  expect(errors).toEqual([]);
});

test("Open in Jira with Forgor as the default browser: Jira's page in the browser, not the ticket's page again", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  type W = { __wn: { fakeDefaultBrowser: { isDefault: boolean; elsewhere: string[] }; fakeBrowser: { opened: string[] } } };
  await page.evaluate(() => void ((window as unknown as W).__wn.fakeDefaultBrowser.isDefault = true));
  const open = async () => {
    await page.getByTestId("nav-jira").click();
    await page.getByTestId("jira-list").locator('[data-key="WEB-15"]').click();
    await page.getByTestId("open-in-jira").click();
  };
  // Without the Browser plugin: the browser that was the default before Forgor
  await open();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeDefaultBrowser.elsewhere)).toEqual([expect.stringMatching(/\/browse\/WEB-15$/)]);
  // With it: a browser tab
  await enablePlugin(page, "browser");
  await open();
  await expect(page.getByTestId("browser-page")).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeBrowser.opened)).toContainEqual(expect.stringMatching(/\/browse\/WEB-15$/));
});
