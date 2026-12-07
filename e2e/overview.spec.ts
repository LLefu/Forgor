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
  // Open subtasks show indented under their parent, not as rows of their own (nor counted).
  await expect(rows.filter({ hasText: "Check rollback" })).toHaveCount(0);
  await expect(list.getByTestId("overview-subtask").filter({ hasText: "Check rollback" })).toHaveCount(1);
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
