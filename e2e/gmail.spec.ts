import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build's Gmail is a fake mailbox (src/platform/gmail.ts, `__wn.fakeGmail`).

type Wn = {
  __wn: {
    fakeGmail: {
      nextAccount: string;
      receive(email: string, m: { from: string; subject: string; snippet?: string; labels?: string[]; thread?: string }): string;
      change(email: string, thread: string, how: "archive" | "trash" | "read" | "delete"): void;
      opened: { email: string; thread: string | null }[];
      check: null | (() => Promise<void>);
    };
    notifications: { sent(): { title: string; body: string }[] };
  };
};

const ME = "you@example.com";
const OTHER = "second@example.com";
const gmail = <T,>(page: Page, fn: (g: Wn["__wn"]["fakeGmail"], args: { ME: string; OTHER: string }) => T) =>
  page.evaluate(([src, args]) => new Function("g", "args", `return (${src})(g, args)`)((window as unknown as Wn).__wn.fakeGmail, args), [fn.toString(), { ME, OTHER }] as const);
const check = (page: Page) => page.evaluate(() => (window as unknown as Wn).__wn.fakeGmail.check?.());
const sent = (page: Page) => page.evaluate(() => (window as unknown as Wn).__wn.notifications.sent().map((n) => n.title));

test("Gmail Forgor: new Primary mail notifies and counts; archived or deleted it leaves the count and the history", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "gmail-forgor");
  await page.getByTestId("gmail-add-account").click();
  await expect(page.getByTestId("gmail-account-row")).toContainText(ME);

  // New Primary mail counts, other tabs' doesn't.
  const offerte = await gmail(page, (g, a) => g.receive(a.ME, { from: '"Anna Jansen" <anna@x.nl>', subject: "Offerte", snippet: "Zie bijlage &amp; groet" }));
  await gmail(page, (g, a) => g.receive(a.ME, { from: "Shop <deals@x.nl>", subject: "Sale", labels: ["INBOX", "CATEGORY_PROMOTIONS"] }));
  const planning = await gmail(page, (g, a) => g.receive(a.ME, { from: "Bob <bob@x.nl>", subject: "Planning" }));
  await check(page);
  const nav = page.getByTestId("nav-gmail-forgor");
  await expect(nav).toContainText("2");
  expect((await sent(page)).sort()).toEqual(["Anna Jansen", "Bob"]);

  await page.getByTestId("notifications-button").click();
  const group = page.getByTestId("notifications-panel").locator('[data-testid="notification-group"][data-source="gmail-forgor"]');
  await expect(group.getByTestId("notification-entry")).toHaveCount(2);
  await expect(group).toContainText("Zie bijlage & groet");

  // A click opens that thread in the Gmail tab.
  await group.getByTestId("notification-entry").filter({ hasText: "Offerte" }).click();
  await expect(page.getByTestId("gmail-page")).toBeVisible();
  await expect.poll(() => gmail(page, (g) => g.opened.at(-1))).toEqual({ email: ME, thread: offerte });

  // The count is Gmail's own number: read = off it, its notification stays until it's archived or deleted.
  await gmail(page, (g, a) => g.change(a.ME, g.opened.at(-1)!.thread!, "read"));
  await check(page);
  await expect(nav).toContainText("1");
  await expect(group.getByTestId("notification-entry")).toHaveCount(2);
  await gmail(page, (g, a) => g.change(a.ME, g.opened.at(-1)!.thread!, "archive"));
  await check(page);
  await expect(nav).toContainText("1");
  await expect(group.getByTestId("notification-entry")).toHaveCount(1);
  await expect(group).not.toContainText("Offerte");
  await page.evaluate(([me, t]) => (window as unknown as Wn).__wn.fakeGmail.change(me, t, "trash"), [ME, planning] as const);
  await check(page);
  await expect(nav).not.toContainText("1");
  await expect(group).toHaveCount(0);
});

test("Gmail Forgor: the sidebar counts what Gmail counts: unread mail from before connecting too, a conversation once", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "gmail-forgor");
  await gmail(page, (g, a) => {
    const thread = g.receive(a.ME, { from: "Anna <a@x.nl>", subject: "Old" });
    g.receive(a.ME, { from: "Anna <a@x.nl>", subject: "Re: Old", thread });
    g.receive(a.ME, { from: "Bob <b@x.nl>", subject: "Older" });
  });
  await page.getByTestId("gmail-add-account").click();
  const nav = page.getByTestId("nav-gmail-forgor");
  await expect(nav).toContainText("2");
  expect(await sent(page)).toEqual([]);
});

test("Gmail Forgor: several accounts, each with its own mail; disconnecting one takes its items away", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "gmail-forgor");
  await page.getByTestId("gmail-add-account").click();
  await gmail(page, (g, a) => void (g.nextAccount = a.OTHER));
  await page.getByTestId("gmail-add-account").click();
  await expect(page.getByTestId("gmail-account-row")).toHaveCount(2);

  await gmail(page, (g, a) => g.receive(a.ME, { from: "Anna <a@x.nl>", subject: "One" }));
  await gmail(page, (g, a) => g.receive(a.OTHER, { from: "Bob <b@x.nl>", subject: "Two" }));
  await check(page);
  const nav = page.getByTestId("nav-gmail-forgor");
  await expect(nav).toContainText("2");

  await page.getByTestId("gmail-account-row").filter({ hasText: OTHER }).getByTestId("gmail-disconnect").click();
  await page.getByRole("button", { name: "Disconnect" }).last().click();
  await expect(page.getByTestId("gmail-account-row")).toHaveCount(1);
  await expect(nav).toContainText("1");
});
