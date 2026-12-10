import { test, expect, type Locator, type Page } from "@playwright/test";

// Demo data: "Review migration script" has subtasks "Test on staging" and "Check rollback";
// "Expense report", "Read architecture RFC" and "Team lunch" are plain todos.

/** Drags `from` over the middle (or the top edge) of `to` and holds it there. */
async function dragOver(page: Page, from: Locator, to: Locator, where: "middle" | "edge" = "middle") {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 50, a.y + a.height / 2 + 5, { steps: 3 });
  const y = where === "middle" ? b.y + b.height / 2 : b.y + 2;
  await page.mouse.move(b.x + 80, y, { steps: 6 });
  // Chromium sends dragover only on later, throttled moves: nudge a few times.
  for (let i = 1; i <= 4; i++) {
    await page.waitForTimeout(60);
    await page.mouse.move(b.x + 80 + i, y);
  }
}

test("Todos page: drop a todo on another to make it a subtask; one level deep only", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-all").click();
  const row = (title: string) => page.locator(`[data-testid="todo-row"][data-title="${title}"]`).first();

  // A todo with subtasks can't go under another: the row says why and the drop does nothing.
  await dragOver(page, row("Review migration script"), row("Team lunch"));
  await expect(row("Team lunch")).toHaveAttribute("data-drop", "refused");
  await expect(row("Team lunch").getByTestId("todo-drop-hint")).toContainText("subtasks of its own");
  await page.mouse.up();
  await expect(row("Review migration script")).toBeVisible();

  await dragOver(page, row("Read architecture RFC"), row("Expense report"));
  await expect(row("Expense report")).toHaveAttribute("data-drop", "into");
  await expect(row("Expense report").getByTestId("todo-drop-hint")).toHaveText("Make subtask");
  await page.mouse.up();
  await expect(page.getByText("“Read architecture RFC” is a subtask now.")).toBeVisible();
  await expect(row("Read architecture RFC")).toHaveCount(0);
  await row("Expense report").click();
  const detail = page.getByTestId("todo-detail");
  await expect(detail).toContainText("Read architecture RFC");

  // Undo from the notice puts it back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(row("Read architecture RFC")).toBeVisible();
});

test("Todo panel: make subtask of… and make standalone again", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-all").click();
  const row = (title: string) => page.locator(`[data-testid="todo-row"][data-title="${title}"]`).first();
  const detail = page.getByTestId("todo-detail");

  // A todo with subtasks: the button is off.
  await row("Review migration script").click();
  await expect(detail.getByTestId("make-subtask")).toBeDisabled();

  await row("Team lunch").click();
  await detail.getByTestId("make-subtask").click();
  const picker = page.getByTestId("parent-picker");
  // Only open top-level todos, never itself or subtasks.
  await expect(picker).not.toContainText("Team lunch");
  await expect(picker).not.toContainText("Check rollback");
  await picker.getByRole("combobox").fill("expense");
  await picker.getByTestId("parent-option").filter({ hasText: "Expense report" }).click();
  await expect(detail.getByTestId("detail-parent")).toHaveText("Expense report");
  await expect(row("Team lunch")).toHaveCount(0);

  await detail.getByTestId("make-standalone").click();
  await expect(detail.getByTestId("make-subtask")).toBeVisible();
  await expect(row("Team lunch")).toBeVisible();
});

test("Overview: drag a subtask out to make it standalone, and a todo onto another", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("nav-overview").click();
  const list = page.getByTestId("overview-list");
  const row = (title: string) => list.getByTestId("overview-row").filter({ hasText: title }).first();
  await row("Review migration script").getByTestId("overview-subtasks-toggle").click();
  const sub = list.getByTestId("overview-subtask").filter({ hasText: "Check rollback" });
  await expect(sub).toHaveCount(1);

  // Out of its parent: anywhere in the list but a row's middle.
  await dragOver(page, sub, list.getByTestId("overview-group-toggle").first());
  await expect(list).toHaveAttribute("data-drop", "standalone");
  await page.mouse.up();
  await expect(row("Check rollback")).toBeVisible();
  await expect(sub).toHaveCount(0);

  // And under another todo again.
  await dragOver(page, row("Check rollback"), row("Expense report"));
  await expect(row("Expense report")).toHaveAttribute("data-drop", "into");
  await page.mouse.up();
  await expect(list.getByTestId("overview-row").filter({ hasText: "Check rollback" })).toHaveCount(0);
  await row("Expense report").getByTestId("overview-subtasks-toggle").click();
  await expect(list.getByTestId("overview-subtask").filter({ hasText: "Check rollback" })).toHaveCount(1);
});
