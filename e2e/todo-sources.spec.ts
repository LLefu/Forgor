import { expect, test, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Plugin API 2.1.0: todos a plugin made from its own things (source tag, its section in the todo's panel, the
// todo-* events with who did it), the Overview's plugin slot and plugin priority, and "Open N links".

type Todo = { id: string; title: string; source: { plugin: string; id: string; url: string | null; label: string | null } | null };
type Api = { data: { todos: { createTodo(i: object): Promise<Todo>; findBySource(id: string): Promise<Todo | null>; setDone(id: string, done: boolean): Promise<unknown> } } };
type W = {
  __tsrc: Api;
  __events?: string[];
  __wn: { installPlugin(files: Record<string, string>): Promise<{ error?: string }>; fakeGmail: { links: string[] }; fakeOpenedWindows: string[][] };
};

const MAIN = `module.exports = (api) => {
  window.__tsrc = api;
  const { createElement: h } = require("react");
  return {
    todoSection: ({ todo }) => (todo.source && todo.source.plugin === "tsrc" ? h("div", { "data-testid": "tsrc-section" }, "Thread " + todo.source.id) : null),
    overviewTop: ({ client }) => h("div", { "data-testid": "tsrc-top" }, client ? "For this client" : "Focus now"),
    overviewPriority: {
      label: "Unstuck",
      useRanks: (rows) => {
        const out = {};
        for (const r of rows) if (r.title === "Expense report") out[r.uid] = { rank: 1, label: "Now", tooltip: "Stuck for a week" };
        return out;
      },
    },
    start: () => {
      const offs = ["todo-completed", "todo-reopened"].map((e) => api.app.on(e, ({ todo, by }) => (window.__events = window.__events || []).push(e + ":" + todo.title + ":" + by)));
      return () => offs.forEach((off) => off());
    },
  };
};`;

async function install(page: Page) {
  const manifest = JSON.stringify({ id: "tsrc", name: "Todo source test", version: "0.1.0", author: "Test", description: "Makes todos from threads." });
  const r = await page.evaluate(([m, js]) => (window as unknown as W).__wn.installPlugin({ "manifest.json": m, "main.js": js }), [manifest, MAIN]);
  expect(r.error).toBeUndefined();
}

test("a plugin's todos carry their source, its panel section and its Overview priority; links open together", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "gmail-forgor");
  await install(page);

  // The plugin marks a todo as its own: Forgor fills in the plugin id, and finds it again by the plugin's id for it.
  const todo = await page.evaluate(() =>
    (window as unknown as W).__tsrc.data.todos.createTodo({
      title: "Answer the client https://acme.example/brief",
      description: "Also see https://acme.example/budget",
      source: { id: "thread-1", url: "https://mail.google.com/mail/u/0/#inbox/thread-1", label: "Mail", plugin: "someone-else" },
    }),
  );
  expect(todo.source).toEqual({ plugin: "tsrc", id: "thread-1", url: "https://mail.google.com/mail/u/0/#inbox/thread-1", label: "Mail" });
  expect((await page.evaluate(() => (window as unknown as W).__tsrc.data.todos.findBySource("thread-1")))?.id).toBe(todo.id);

  // Overview: the plugin's section on top, its sort choice and its label on the rows it ranks.
  await page.getByTestId("nav-overview").click();
  await expect(page.getByTestId("tsrc-top")).toHaveText("Focus now");
  const row = page.getByTestId("overview-row").filter({ hasText: "Answer the client" });
  await expect(row.getByTestId("todo-source-tag")).toHaveAttribute("aria-label", "From Mail");
  await page.getByTestId("overview-sort").getByRole("radio", { name: "Unstuck" }).click();
  await page.getByTestId("overview-group").getByRole("radio", { name: "No groups" }).click();
  await expect(page.getByTestId("overview-row").first()).toContainText("Expense report");
  await expect(page.getByTestId("overview-row").first().getByTestId("overview-rank")).toHaveText("Now");
  // Search finds it by its tag.
  await page.getByRole("textbox", { name: "Search work" }).fill("mail");
  await expect(page.getByTestId("overview-row")).toHaveCount(1);
  await page.getByRole("textbox", { name: "Search work" }).fill("");

  // Its panel: where it came from and the plugin's own section.
  await row.click();
  const detail = page.getByTestId("todo-detail");
  await expect(detail.getByTestId("detail-source")).toContainText("Mail");
  await expect(detail.getByTestId("tsrc-section")).toHaveText("Thread thread-1");

  // Open 3 links: the Gmail one in Forgor's Gmail tab, the other two together in one browser window.
  const popups: string[] = [];
  page.context().on("page", (p) => popups.push(p.url()));
  await detail.getByTestId("open-links").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeGmail.links)).toEqual(["https://mail.google.com/mail/u/0/#inbox/thread-1"]);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeOpenedWindows)).toEqual([["https://acme.example/brief", "https://acme.example/budget"]]);
  await expect(page.getByTestId("gmail-page")).toBeVisible();

  // Ticking it off: the plugin hears who did it (itself, or the user = null).
  await page.evaluate((id) => (window as unknown as W).__tsrc.data.todos.setDone(id, true), todo.id);
  await page.evaluate((id) => (window as unknown as W).__tsrc.data.todos.setDone(id, false), todo.id);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as W).__events))
    .toEqual(["todo-completed:Answer the client https://acme.example/brief:tsrc", "todo-reopened:Answer the client https://acme.example/brief:tsrc"]);
});
