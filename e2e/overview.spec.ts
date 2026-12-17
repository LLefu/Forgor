import { test, expect } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Demo data: todos due today ("Review migration script" in Acme migration, "Write weekly status update" in Internal),
// overdue "Expense report" (no folder), "Prepare demo for Acme" (due in 5 days), notes in Acme migration.

test("Overview: all work or only what waits on you, and a client's own view", async ({ page }) => {
  await page.goto("/");
  // The sidebar counts what waits on you.
  await expect(page.getByTestId("nav-overview")).toContainText("3");
  await page.getByTestId("nav-overview").click();

  const list = page.getByTestId("overview-list");
  const rows = list.getByTestId("overview-row");
  await expect(list).toContainText("Prepare demo for Acme");
  // Open subtasks show indented under their parent, not as rows of their own (nor counted); folded at first.
  await expect(rows.filter({ hasText: "Check rollback" })).toHaveCount(0);
  const subtask = list.getByTestId("overview-subtask").filter({ hasText: "Check rollback" });
  await expect(subtask).toHaveCount(0);
  // Searching for a subtask opens its parent.
  await page.getByRole("textbox", { name: "Search work" }).fill("rollback");
  await expect(subtask).toHaveCount(1);
  await page.getByRole("textbox", { name: "Search work" }).fill("");
  await expect(subtask).toHaveCount(0);
  // The chevron opens them, and they stay open when the page comes back.
  const toggle = list.getByTestId("overview-subtasks-toggle").first();
  await toggle.click();
  await expect(subtask).toHaveCount(1);
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("nav-overview").click();
  await expect(subtask).toHaveCount(1);
  await list.getByTestId("overview-subtasks-toggle").first().click();
  await expect(subtask).toHaveCount(0);
  await expect(page.getByTestId("overview-mode").getByRole("radio", { name: /Waiting on you/ })).toContainText("3");

  // Done: one click shows what was finished this week ("Share slides", ticked in a note).
  await expect(list).not.toContainText("Share slides");
  await page.getByTestId("overview-show-done").click();
  await expect(list).toContainText("Share slides");
  await page.getByTestId("overview-show-done").click();
  // Group and sort are one click too.
  await page.getByTestId("overview-group").getByRole("radio", { name: "No groups" }).click();
  await expect(list).not.toContainText("No client");
  await page.getByTestId("overview-group").getByRole("radio", { name: "Group by client" }).click();
  await expect(list).toContainText("No client");

  // Sources: tick them in the menu (it stays open), each shows as a chip that removes it again.
  await page.getByTestId("overview-source").click();
  const menu = page.getByTestId("overview-source-menu");
  await expect(menu.getByTestId("overview-source-item")).toContainText(["Todos"]);
  await menu.getByTestId("overview-source-item").filter({ hasText: "Todos" }).click();
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitemcheckbox", { name: /Todos/ })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("overview-source")).toContainText("Todos");
  const chip = page.getByTestId("overview-source-chip");
  await expect(chip).toHaveCount(1);
  await expect(rows).toHaveCount(9);
  await chip.getByRole("button", { name: "Remove Todos" }).click();
  await expect(chip).toHaveCount(0);
  await expect(page.getByTestId("overview-source")).toContainText("All sources");

  // Waiting on you: only those, no separate list above.
  await page.getByTestId("overview-mode").getByRole("radio", { name: /Waiting on you/ }).click();
  await expect(rows).toHaveCount(3);
  for (const t of ["Review migration script", "Write weekly status update", "Expense report"]) await expect(list).toContainText(t);
  await expect(page.getByTestId("overview-show-done")).toBeHidden();

  // Search, then clear.
  await page.getByLabel("Search work").fill("expense");
  await expect(rows).toHaveCount(1);
  await page.getByLabel("Search work").fill("");

  // A client: only its work, and its notes.
  await page.getByTestId("overview-rail").getByRole("button", { name: "Acme migration" }).click();
  await expect(page.getByTestId("overview-page")).toContainText("Acme migration");
  await expect(rows).toHaveCount(1);
  await expect(list).toContainText("Review migration script");
  await expect(page.getByTestId("overview-notes")).toContainText("Kickoff 2026-09-22");
  await page.getByTestId("overview-mode").getByRole("radio", { name: /Open work/ }).click();
  await expect(list).toContainText("Prepare demo for Acme");
  await expect(list).not.toContainText("Expense report");

  // The client and the switch stay after leaving and coming back.
  await page.getByTestId("overview-mode").getByRole("radio", { name: /Waiting on you/ }).click();
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("nav-overview").click();
  await expect(rows).toHaveCount(1);

  // A row opens the todo.
  await rows.click();
  await expect(page.getByTestId("todo-detail")).toBeVisible();

  // Back to everything.
  await page.getByTestId("rail-all").click();
  await expect(rows).toHaveCount(3);
});

test("Overview: plugins' buttons for a client open its Jira board and its Hubspot project", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const d = page.getByTestId("jira-connect-dialog");
  await d.getByLabel("Jira address").fill("acme");
  await d.getByLabel("Email").fill("demo@example.com");
  await d.getByLabel("API token").fill("secret-token");
  await d.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");
  await enablePlugin(page, "hubspot");

  // Link Acme migration's board and HubSpot project (in the folder's panel).
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const panel = page.getByTestId("folder-panel");
  const jira = panel.getByTestId("folder-jira");
  await jira.getByTestId("jira-link-board").click();
  await page.waitForTimeout(300);
  await jira.getByTestId("jira-board-picker").getByLabel("Search boards").fill("web");
  await jira.getByTestId("jira-board-option").click();
  const hub = panel.getByTestId("folder-hubspot");
  await hub.getByTestId("hubspot-link-project").click();
  await hub.getByTestId("hubspot-project-picker").getByLabel("Search projects").fill("acme");
  await hub.getByTestId("hubspot-project-option").click();
  await expect(hub.getByTestId("hubspot-project-chip")).toContainText("Acme website");
  await page.keyboard.press("Escape");

  await page.getByTestId("nav-overview").click();
  // No buttons on "All", nor for a client without anything linked.
  await expect(page.getByTestId("overview-action")).toHaveCount(0);
  await page.getByTestId("overview-rail").getByRole("button", { name: "Internal" }).click();
  await expect(page.getByTestId("overview-action")).toHaveCount(0);

  await page.getByTestId("overview-rail").getByRole("button", { name: "Acme migration" }).click();
  const actions = page.getByTestId("overview-actions").getByTestId("overview-action");
  await expect(actions).toHaveText(["Jira board", "Hubspot"]);
  await actions.filter({ hasText: "Jira board" }).click();
  await expect(page.getByTestId("jira-board-page")).toBeVisible();

  await page.getByTestId("nav-overview").click();
  await actions.filter({ hasText: "Hubspot" }).click();
  await expect(page.getByTestId("hubspot-projects").getByTestId("rail-item").first()).toHaveAttribute("aria-pressed", "true");
});

test("Overview 2.1.1: labels sort, groups fold, No client in the rail, a suggested client links the sender (with undo)", async ({ page }) => {
  type G = { receive(email: string, m: { from: string; subject: string }): string; check: null | (() => Promise<void>) };
  const fake = () => (window as unknown as { __wn: { fakeGmail: G } }).__wn.fakeGmail;
  await page.goto("/");
  await enablePlugin(page, "gmail-forgor");
  await page.getByTestId("gmail-add-account").click();
  await expect(page.getByTestId("gmail-account-row")).toContainText("you@example.com");
  await page.evaluate(`(${fake})().check()`);
  await page.evaluate(`(${fake})().receive("you@example.com", { from: "Jan <jan@acme-migration.com>", subject: "Planning next sprint" })`);
  await page.evaluate(`(${fake})().check()`);

  await page.getByTestId("nav-overview").click();
  const list = page.getByTestId("overview-list");
  const mail = list.getByTestId("overview-row").filter({ hasText: "Planning next sprint" });
  await expect(mail).toHaveCount(1);
  const noClientGroup = list.getByTestId("overview-group").filter({ has: page.getByTestId("overview-group-toggle").filter({ hasText: "No client" }) });
  await expect(noClientGroup.getByTestId("overview-row").filter({ hasText: "Planning next sprint" })).toHaveCount(1);

  // The sender's domain names a client: one click links it, Undo takes it back.
  await mail.getByTestId("overview-suggest").click();
  await expect(page.getByText("Moved to Acme migration")).toBeVisible();
  await expect(noClientGroup.getByTestId("overview-row").filter({ hasText: "Planning next sprint" })).toHaveCount(0);
  await page.getByTestId("notice-action").click();
  await expect(noClientGroup.getByTestId("overview-row").filter({ hasText: "Planning next sprint" })).toHaveCount(1);

  // Your own todo without a client: "+ Client" moves only that todo.
  const expense = list.getByTestId("overview-row").filter({ hasText: "Expense report" });
  await expense.hover();
  await expense.getByTestId("overview-pick-client").click();
  await page.getByTestId("overview-client-menu").getByTestId("overview-client-option").filter({ hasText: "Internal" }).click();
  await expect(noClientGroup.getByTestId("overview-row").filter({ hasText: "Expense report" })).toHaveCount(0);
  await page.getByTestId("notice-action").first().click();
  await expect(noClientGroup.getByTestId("overview-row").filter({ hasText: "Expense report" })).toHaveCount(1);

  // The labels sort within the groups: by title, reversed, then the default order again.
  const titles = () => noClientGroup.getByTestId("overview-row").evaluateAll((els) => els.map((e) => e.getAttribute("title") ?? ""));
  const before = await titles();
  await page.getByTestId("overview-label-title").click();
  const asc = await titles();
  expect(asc).toEqual([...asc].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })));
  await page.getByTestId("overview-label-title").click();
  expect(await titles()).toEqual([...asc].reverse());
  await page.getByTestId("overview-label-title").click();
  expect(await titles()).toEqual(before);

  // A group folds, and stays folded.
  await noClientGroup.getByTestId("overview-group-toggle").click();
  await expect(noClientGroup.getByTestId("overview-row")).toHaveCount(0);
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("nav-overview").click();
  await expect(noClientGroup.getByTestId("overview-row")).toHaveCount(0);
  await noClientGroup.getByTestId("overview-group-toggle").click();

  // "No client" is the rail's last entry: only what has no client.
  const rail = page.getByTestId("overview-rail");
  await expect(rail.getByTestId("rail-item").last()).toHaveAttribute("data-id", "~none");
  await rail.getByTestId("rail-item").last().click();
  await expect(page.getByRole("heading", { name: "No client" })).toBeVisible();
  await expect(list).toContainText("Expense report");
  await expect(list).not.toContainText("Review migration script");
});

test("Overview 2.1.1: a Jira ticket without a client gets one by linking its project's board", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const d = page.getByTestId("jira-connect-dialog");
  await d.getByLabel("Jira address").fill("acme");
  await d.getByLabel("Email").fill("demo@example.com");
  await d.getByLabel("API token").fill("secret-token");
  await d.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");

  await page.getByTestId("nav-overview").click();
  const list = page.getByTestId("overview-list");
  const ticket = list.getByTestId("overview-row").filter({ hasText: /^.*WEB-\d+/ }).first();
  await expect(ticket).toBeVisible();
  const key = (await ticket.getAttribute("title"))!;
  await ticket.hover();
  await ticket.getByTestId("overview-pick-client").click();
  await page.getByTestId("overview-client-menu").getByTestId("overview-client-option").filter({ hasText: "Internal" }).click();
  await expect(page.getByText("Moved to Internal")).toBeVisible();
  // The board is linked in the folder's panel, and the ticket is Internal's now.
  const internal = list.getByTestId("overview-group").filter({ has: page.getByTestId("overview-group-toggle").filter({ hasText: "Internal" }) });
  await expect(internal.getByTestId("overview-row").filter({ hasText: key })).toHaveCount(1);
  await page.getByTestId("notice-action").click();
  await expect(internal.getByTestId("overview-row").filter({ hasText: key })).toHaveCount(0);
});

test("the Overview's refresh brings a new Jira ticket at once, though the lists are otherwise up to 5 minutes old", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const d = page.getByTestId("jira-connect-dialog");
  await d.getByLabel("Jira address").fill("acme");
  await d.getByLabel("Email").fill("demo@example.com");
  await d.getByLabel("API token").fill("secret-token");
  await d.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");

  await page.getByTestId("nav-overview").click();
  const list = page.getByTestId("overview-list");
  await expect(list.getByTestId("overview-row").filter({ hasText: /WEB-\d+/ }).first()).toBeVisible();
  await page.evaluate(() => (window as unknown as { __wn: { fakeJira: { assign(k: string, s: string): void } } }).__wn.fakeJira.assign("WEB-990", "Freshly assigned ticket"));
  await page.getByTestId("overview-refresh").click();
  await expect(list.getByTestId("overview-row").filter({ hasText: "Freshly assigned ticket" })).toHaveCount(1);
});
