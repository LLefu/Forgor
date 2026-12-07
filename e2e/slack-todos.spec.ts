import { expect, test, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Slack Forgor 1.2.0: saved messages / to-dos become todos when the user turns it on (only new ones; older ones by
// a button), ticks go both ways (gone from Slack two checks in a row = done), and a channel or person can be linked
// to a folder from the todo's panel. Slack itself is a fake here (`__wn.fakeSlack`).

type Item = { team: string; channel: string; ts: string; kind: "saved" | "todo"; created: number; text: string; user: string; author: string; where: string; url: string };
type W = { __wn: { fakeSlack: { items: Item[]; marks: { channel: string; ts: string; done: boolean }[]; check(): void } } };

const item = (ts: string, text: string, channel = "C1"): Item => ({ team: "T1", channel, ts, kind: "todo", created: 0, text, user: "U1", author: "Ha", where: "#techniek", url: `https://acme.slack.com/archives/${channel}/p${ts.replace(".", "")}` });
const slack = (page: Page, items: Item[]) =>
  page.evaluate((list) => {
    const f = (window as unknown as W).__wn.fakeSlack;
    f.items = list;
    f.check();
  }, items);
const marks = (page: Page) => page.evaluate(() => (window as unknown as W).__wn.fakeSlack.marks);

test("Slack's saved messages and to-dos become todos, both ways, only once turned on", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "slack-forgor");
  const old = item("1796655457.000001", "Old saved thing");
  // Off by default: nothing is asked or made.
  await slack(page, [old]);
  await page.getByTestId("slack-todos-mode").getByRole("radio", { name: "To-dos" }).click();
  // The first check only takes stock; the old one is offered separately.
  await slack(page, [old]);
  await expect(page.getByTestId("slack-todos-before")).toHaveText("Make todos of 1 from before");

  const fresh = item("1796655457.000002", "Check the banner on staging\nwith the new image");
  await slack(page, [old, fresh]);
  await page.getByTestId("nav-overview").click();
  const row = page.getByTestId("overview-row").filter({ hasText: "Check the banner on staging" });
  await expect(row).toHaveCount(1);
  await expect(page.getByTestId("overview-row").filter({ hasText: "Old saved thing" })).toHaveCount(0);
  await expect(row.getByTestId("todo-source-tag")).toHaveAttribute("aria-label", "From Slack");

  // Its panel: link the channel to a folder; the todo moves along.
  await row.click();
  const detail = page.getByTestId("todo-detail");
  await expect(detail).toContainText("Ha in #techniek:");
  await detail.getByTestId("slack-link-channel").click();
  await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "Acme migration", exact: true }).click();
  await expect(detail.getByTestId("detail-folder")).toContainText("Acme migration");

  // Ticked off in Forgor → ticked off in Slack.
  await row.getByRole("checkbox").click();
  await expect.poll(() => marks(page)).toEqual([{ channel: "C1", ts: fresh.ts, done: true }]);

  // Done in Slack (gone from its open list) → done in Forgor after two checks.
  const other = item("1796655457.000003", "Reply to the client", "C2");
  await slack(page, [old, other]);
  const otherRow = page.getByTestId("overview-row").filter({ hasText: "Reply to the client" });
  await expect(otherRow).toHaveCount(1);
  await slack(page, [old]);
  await expect(otherRow).toHaveCount(1);
  await slack(page, [old]);
  await expect(otherRow).toHaveCount(0);
  // That tick came from Slack: nothing is sent back.
  expect(await marks(page)).toHaveLength(1);
});
