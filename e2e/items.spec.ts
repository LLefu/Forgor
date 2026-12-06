import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The items API: Jira and Bitbucket share their tickets and pull requests with other plugins (api.app.useItems).
// A community plugin shows them on a page, the way an overview would. Fake Jira: my open tickets WEB-12 (3 h left,
// due 2026-10-20), WEB-15, WEB-9, APP-41 (30 min), APP-38. Fake Bitbucket: website #42 and blog #7 (mine), mobile-app #17 (to review).

type Wn = { __wn: { installPlugin(files: Record<string, string>): Promise<{ error?: string }> } };

const main = `const React = require("react");
const h = React.createElement;
module.exports = (api) => ({
  requires: ["jira", "bitbucket"],
  sidebar: () => h(api.ui.NavItem, { label: "Item list", icon: () => null, target: { kind: "plugin", plugin: api.id, page: "all" }, testId: "nav-item-list" }),
  pages: {
    all: {
      useTab: () => ({ label: "Item list", icon: () => null }),
      component: () => {
        const { items, errors, isLoading } = api.app.useItems();
        if (isLoading) return h("p", null, "Loading");
        return h("div", { "data-testid": "item-list" },
          errors.map((e) => h("p", { key: e.source, "data-testid": "item-list-error" }, e.sourceName + ": " + e.message)),
          [...items].sort((a, b) => a.key.localeCompare(b.key)).map((i) => h("button", {
            key: i.source + i.id, "data-testid": "item-list-item", "data-source": i.source, "data-folder": i.folderId ?? "",
            onClick: i.open,
          }, [i.key, i.kind, i.status, i.dueDate ?? "-", i.estimateMin ?? "-", i.url ? "url" : "-", i.role, i.needsMe ? "needs me" : "-", i.done ? (i.doneAt ? "done" : "done, no date") : "-"].join(" | "))));
      },
    },
  },
});`;

async function connectJira(page: Page) {
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const dialog = page.getByTestId("jira-connect-dialog");
  await dialog.getByLabel("Jira address").fill("acme");
  await dialog.getByLabel("Email").fill("demo@example.com");
  await dialog.getByLabel("API token").fill("secret-token");
  await dialog.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");
}

async function connectBitbucket(page: Page) {
  await enablePlugin(page, "bitbucket");
  await page.getByTestId("bitbucket-connect").click();
  const dialog = page.getByTestId("bitbucket-connect-dialog");
  await dialog.getByLabel("Email").fill("demo@example.com");
  await dialog.getByLabel("API token").fill("secret-token");
  await dialog.getByTestId("bitbucket-connect-submit").click();
  await expect(page.getByTestId("bitbucket-account")).toContainText("Demo User");
}

test("a plugin gets Jira tickets and pull requests as one list, with folders, and opens them", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connectJira(page);
  await connectBitbucket(page);

  // Link the WEB board to a folder: its tickets then carry that folder
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const section = page.getByTestId("folder-panel").getByTestId("folder-jira");
  await section.getByTestId("jira-link-board").click();
  await page.waitForTimeout(300); // the list stays open
  await section.getByTestId("jira-board-picker").getByLabel("Search boards").fill("web");
  await section.getByTestId("jira-board-option").click();
  await expect(section.getByTestId("jira-board-chip")).toHaveText(["WEB board"]);
  // and a repository: review requests only come from linked repositories
  const repos = page.getByTestId("folder-panel").getByTestId("folder-bitbucket");
  await repos.getByTestId("bitbucket-link-repo").click();
  await repos.getByTestId("bitbucket-repo-picker").getByLabel("Search repositories").fill("mobile");
  await expect(repos.getByTestId("bitbucket-repo-option")).toHaveCount(1);
  await repos.getByTestId("bitbucket-repo-option").click();
  await expect(repos.getByTestId("bitbucket-repo-chip").filter({ hasText: "mobile" })).toBeVisible();

  const manifest = JSON.stringify({ id: "item-list", name: "Item list", version: "0.1.0", author: "Test", description: "Everything.", requires: ["jira", "bitbucket"] });
  const r = await page.evaluate(([m, js]) => (window as unknown as Wn).__wn.installPlugin({ "manifest.json": m, "main.js": js }), [manifest, main]);
  expect(r.error).toBeUndefined();
  await page.getByTestId("nav-item-list").click();

  const rows = page.getByTestId("item-list-item");
  await expect(rows).toHaveText([
    "APP-38 | Jira ticket | In Progress | - | - | url | assignee | needs me | -",
    "APP-41 | Jira ticket | To Do | 2026-10-14 | 30 | url | assignee | needs me | -",
    "WEB-12 | Jira ticket | In Progress | 2026-10-20 | 180 | url | assignee | needs me | -",
    "WEB-15 | Jira ticket | To Do | - | - | url | assignee | needs me | -",
    "WEB-9 | Jira ticket | In Review | 2026-10-15 | - | url | assignee | needs me | -",
    // Resolved 3 days ago: still listed, as done
    "WEB-3 | Jira ticket | Done | - | - | url | assignee | - | done",
    "blog#7 | Pull request | Open | - | - | url | author | - | -",
    // A review I haven't given yet waits for me
    "mobile-app#17 | Pull request | Review requested | - | - | url | reviewer | needs me | -",
    "website#42 | Pull request | Open | - | - | url | author | - | -",
    // Merged 2 days ago (not in the PR lists, but a finished item); #40, merged long ago, isn't
    "website#39 | Pull request | Merged | - | - | url | author | - | done",
  ].sort((a, b) => a.localeCompare(b)));
  await expect(page.getByTestId("item-list-error")).toHaveCount(0);

  // Folders: WEB tickets are in the folder the WEB board is linked to, APP tickets in none
  const folderOf = (key: string) => rows.filter({ hasText: key }).getAttribute("data-folder");
  const acme = await folderOf("WEB-12");
  expect(acme).not.toBe("");
  expect(await folderOf("WEB-9")).toBe(acme);
  expect(await folderOf("APP-41")).toBe("");
  expect(await folderOf("mobile-app#17")).toBe(acme);
  expect(await folderOf("blog#7")).toBe("");

  // open() shows the item in the app
  await rows.filter({ hasText: "WEB-12" }).click();
  await expect(page.getByTestId("issue-detail")).toContainText("Homepage hero loads slowly on mobile");
  expect(errors).toEqual([]);
});

test("search (⌘⇧F) finds the plugins' items and opens them", async ({ page }) => {
  await page.goto("/");
  await connectJira(page);
  await page.keyboard.press("ControlOrMeta+Shift+f");
  const overlay = page.getByTestId("search-overlay");
  await expect(overlay.getByTestId("search-input")).toBeFocused();
  await page.keyboard.type("hero mobile");
  const hit = overlay.getByTestId("search-item-hit");
  await expect(hit).toHaveCount(1);
  await expect(hit).toContainText("WEB-12");
  await expect(hit).toContainText("Homepage hero loads slowly on mobile");

  // One click per kind: Todos alone leaves them out, Jira (a plugin with items) brings them back.
  const type = (name: string) => overlay.getByTestId("search-type").filter({ hasText: name });
  await expect(type("Jira")).toBeVisible();
  await expect(overlay.getByTestId("search-type").filter({ hasText: "Folders" })).toHaveCount(0);
  await type("Todos").click();
  await expect(hit).toHaveCount(0);
  await type("Todos").click();
  await type("Jira").click();
  await expect(type("Jira")).toHaveAttribute("aria-pressed", "true");
  await expect(hit).toHaveCount(1);
  await expect(overlay.getByTestId("search-note-hit")).toHaveCount(0);
  // Clicking it again turns it off.
  await type("Jira").click();
  await expect(type("Jira")).toHaveAttribute("aria-pressed", "false");

  await hit.click();
  await expect(overlay).toHaveCount(0);
  await expect(page.getByTestId("issue-detail")).toContainText("WEB-12");
});

test("search lists sidebar pages (by label and plugin name), highlights the best match and completes it in grey; Enter opens it", async ({ page }) => {
  await page.goto("/");
  await connectBitbucket(page);
  await page.keyboard.press("ControlOrMeta+Shift+f");
  const overlay = page.getByTestId("search-overlay");
  await page.keyboard.type("work");
  const pageHit = overlay.getByTestId("search-page-hit");
  await expect(pageHit.filter({ hasText: "Work log" })).toBeVisible();
  // The best match is highlighted and completed behind the typed text (only for show).
  await expect(pageHit.filter({ hasText: "Work log" })).toHaveClass(/bg-accent/);
  await expect(overlay.getByTestId("search-completion")).toHaveText("work log");
  await expect(overlay.getByTestId("search-input")).toHaveValue("work");
  await page.keyboard.press("Enter");
  await expect(overlay).toHaveCount(0);
  // The work log is the Overview's third switch: that's what opens.
  await expect(page.getByTestId("tab").filter({ hasText: "Overview" })).toHaveCount(1);
  await expect(page.getByTestId("overview-mode").getByRole("radio", { name: "Work log" })).toHaveAttribute("aria-checked", "true");

  // A plugin's page, with its icon: typing part of it completes the name.
  await page.keyboard.press("ControlOrMeta+Shift+f");
  await page.keyboard.type("bitbu");
  await expect(pageHit.filter({ hasText: "Bitbucket" })).toBeVisible();
  await expect(overlay.getByTestId("search-completion")).toHaveText("bitbucket");
  // ↓ picks the next result; the completion follows it.
  const before = await overlay.getByTestId("search-completion").textContent();
  await page.keyboard.press("ArrowDown");
  await expect(overlay.getByTestId("search-completion")).not.toHaveText(before!);
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("tab").filter({ hasText: "Bitbucket" })).toHaveCount(1);
});
