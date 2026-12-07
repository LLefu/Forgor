import { expect, test, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Gmail Forgor 1.1.0: starred (or labelled) threads become todos when the user turns it on (only new ones; older
// ones by a button), ticks go both ways (unstarred two checks in a row = done, starred again = reopened), and a
// sender's domain can be linked to a folder from the todo's panel. Gmail is a fake (`__wn.fakeGmail`).

type G = {
  receive(email: string, m: { from: string; subject: string; snippet?: string; labels?: string[]; thread?: string }): string;
  label(email: string, thread: string, label: string, on: boolean): void;
  marks: { email: string; thread: string; label: string; on: boolean }[];
  check: null | (() => Promise<void>);
};
type W = { __wn: { fakeGmail: G } };

const ME = "you@example.com";
const gmail = <T,>(page: Page, fn: (g: G, me: string) => T) =>
  page.evaluate(([src, me]) => new Function("g", "me", `return (${src})(g, me)`)((window as unknown as W).__wn.fakeGmail, me), [fn.toString(), ME] as const);
const star = (page: Page, thread: string, on: boolean) =>
  page.evaluate(([me, t, o]) => (window as unknown as W).__wn.fakeGmail.label(me, t, "STARRED", o), [ME, thread, on] as const);
const check = (page: Page) => page.evaluate(() => (window as unknown as W).__wn.fakeGmail.check?.());

test("Gmail's starred threads become todos, both ways, only once turned on", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "gmail-forgor");
  await page.getByTestId("gmail-add-account").click();
  await expect(page.getByTestId("gmail-account-row")).toContainText(ME);

  const old = await gmail(page, (g, me) => g.receive(me, { from: "Old <old@acme.nl>", subject: "Old starred thing", labels: ["STARRED"] }));
  // Off by default: nothing is made.
  await check(page);
  await page.getByTestId("gmail-todos-mode").getByRole("radio", { name: "Starred" }).click();
  // Turning it on asks for the right to take stars off: this account signed in without it.
  await expect(page.getByTestId("gmail-needs-modify")).toContainText(ME);
  await page.getByTestId("gmail-needs-modify").getByRole("button", { name: "Allow in Google" }).click();
  await expect(page.getByTestId("gmail-needs-modify")).toHaveCount(0);

  // The first check only takes stock; the old one is offered separately.
  await check(page);
  await expect(page.getByTestId("gmail-todos-before")).toHaveText("Make todos of 1 from before");

  const fresh = await gmail(page, (g, me) => g.receive(me, { from: '"Anna Jansen" <anna@acme.nl>', subject: "Offerte &amp; planning", snippet: "Zie bijlage" }));
  await star(page, fresh, true);
  await check(page);
  await page.getByTestId("nav-overview").click();
  const row = page.getByTestId("overview-row").filter({ hasText: "Offerte & planning" });
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("todo-source-tag")).toHaveAttribute("aria-label", "From Gmail");
  await expect(page.getByTestId("overview-row").filter({ hasText: "Old starred thing" })).toHaveCount(0);

  // Its panel: link the sender's domain to a folder; the todo moves along.
  await row.click();
  const detail = page.getByTestId("todo-detail");
  await expect(detail).toContainText("From \"Anna Jansen\" <anna@acme.nl>");
  await expect(detail.getByTestId("gmail-todo-section")).toContainText("@acme.nl");
  await detail.getByTestId("gmail-link-domain").click();
  await page.locator("[data-radix-popper-content-wrapper]").getByRole("button", { name: "Acme migration", exact: true }).click();
  await expect(detail.getByTestId("detail-folder")).toContainText("Acme migration");

  // Ticked off in Forgor → the star comes off in Gmail.
  await row.getByRole("checkbox").click();
  await expect.poll(() => gmail(page, (g) => g.marks)).toEqual([{ email: ME, thread: fresh, label: "STARRED", on: false }]);
  await expect(row).toHaveCount(0);

  // A check sees it unstarred; starring it again in Gmail brings the same todo back.
  await check(page);
  await star(page, fresh, true);
  await check(page);
  await expect(row).toHaveCount(1);

  // Unstarred in Gmail → done in Forgor after two checks, and nothing is sent back.
  await star(page, fresh, false);
  await check(page);
  await expect(row).toHaveCount(1);
  await check(page);
  await expect(row).toHaveCount(0);
  expect(await gmail(page, (g) => g.marks.length)).toBe(1);
  expect(old).toBeTruthy();

  // The Overview's refresh button syncs right away, without waiting for the next check.
  const next = await gmail(page, (g, me) => g.receive(me, { from: "Bob <bob@acme.nl>", subject: "Contract", labels: ["STARRED"] }));
  expect(next).toBeTruthy();
  await page.getByTestId("overview-refresh").click();
  await expect(page.getByTestId("overview-row").filter({ hasText: "Contract" })).toHaveCount(1);
});
