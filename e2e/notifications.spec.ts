import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build keeps notifications in a list (platform/notifications.ts) and lets the test make
// things happen on the fake Jira and Bitbucket, then run the checks right away (normally every 5 minutes).
type Wn = {
  __wn: {
    notifications: { sent(): { title: string; body: string }[]; played(): string[]; click(title: string): void; check(): Promise<void> };
    fakeJira: { assign(key: string, summary: string): void; comment(key: string, author: string, text: string): void };
    fakeBitbucket: { requestReview(repo: string, id: number, title: string): void };
  };
};
const sent = (page: Page) => page.evaluate(() => (window as unknown as Wn).__wn.notifications.sent().map((n) => n.title));
const played = (page: Page) => page.evaluate(() => (window as unknown as Wn).__wn.notifications.played());
const check = (page: Page) => page.evaluate(() => (window as unknown as Wn).__wn.notifications.check());

async function setUp(page: Page) {
  await page.goto("/");
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const jira = page.getByTestId("jira-connect-dialog");
  await jira.getByLabel("Jira address").fill("acme");
  await jira.getByLabel("Email").fill("demo@example.com");
  await jira.getByLabel("API token").fill("secret-token");
  await jira.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");

  await enablePlugin(page, "bitbucket");
  await page.getByTestId("bitbucket-connect").click();
  const bb = page.getByTestId("bitbucket-connect-dialog");
  await bb.getByLabel("API token").fill("secret-token");
  await bb.getByTestId("bitbucket-connect-submit").click();
  await expect(page.getByTestId("bitbucket-account")).toContainText("Demo User");

  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  const section = page.getByTestId("folder-bitbucket");
  await section.getByTestId("bitbucket-link-repo").click();
  await section.getByLabel("Search repositories").fill("Mobile app");
  await section.getByTestId("bitbucket-repo-option").click();
  await expect(section.getByTestId("bitbucket-repo-chip")).toHaveCount(1);
}

test("new review requests, assigned tickets and comments notify once; the first check only takes stock", async ({ page }) => {
  await setUp(page);
  await check(page);
  expect(await sent(page)).toEqual([]); // what's already there doesn't notify

  await page.evaluate(() => {
    const w = (window as unknown as Wn).__wn;
    w.fakeBitbucket.requestReview("acme/mobile-app", 50, "Dark mode for settings");
    w.fakeJira.assign("WEB-20", "Fix the footer links");
    w.fakeJira.comment("WEB-12", "Sanne de Vries", "Can you check this on iOS too?");
    w.fakeJira.comment("WEB-15", "Demo User", "My own comment"); // never notifies
  });
  await check(page);
  expect((await sent(page)).sort()).toEqual(["Assigned to you: WEB-20", "Lisa Jansen asked you to review", "Sanne de Vries commented on WEB-12"].sort());
  const bodies = await page.evaluate(() => (window as unknown as Wn).__wn.notifications.sent().map((n) => n.body));
  expect(bodies).toContain("Dark mode for settings (Mobile app #50)");
  expect(bodies).toContain("Can you check this on iOS too?");

  expect(await played(page)).toEqual(["chime"]); // one sound for the whole burst, not one per notification

  await check(page);
  expect(await sent(page)).toHaveLength(3); // nothing twice
  expect(await played(page)).toHaveLength(1);
});

test("the bell keeps a history in the side panel: grouped by source, repeats merged, a click opens the ticket or the PR", async ({ page }) => {
  await setUp(page);
  const bell = page.getByTestId("notifications-button");
  await expect(bell).toHaveAttribute("data-unread", "false");
  await check(page);
  await page.evaluate(() => {
    const w = (window as unknown as Wn).__wn;
    w.fakeBitbucket.requestReview("acme/mobile-app", 60, "Offline mode");
    w.fakeJira.comment("WEB-12", "Sanne de Vries", "Looks good to me");
  });
  await check(page);
  await page.evaluate(() => (window as unknown as Wn).__wn.fakeJira.comment("WEB-12", "Joost Bakker", "Me too"));
  await check(page);
  await expect(page.getByTestId("notifications-unread")).toBeVisible();

  // The panel groups them by plugin; opening it clears the bell's dot, the rows stay unread until clicked
  await bell.click();
  const panel = page.getByTestId("notifications-panel");
  const jira = panel.locator('[data-testid="notification-group"][data-source="jira"]');
  const bitbucket = panel.locator('[data-testid="notification-group"][data-source="bitbucket"]');
  await expect(jira).toContainText("Jira");
  await expect(bitbucket).toContainText("Lisa Jansen asked you to review");
  await expect(bitbucket).toContainText("Offline mode (Mobile app #60)");
  await expect(bell).toHaveAttribute("data-unread", "false");
  await expect(panel.locator('[data-unread="true"]')).toHaveCount(2);

  // Two comments on WEB-12 are one row
  await expect(jira.getByTestId("notification-entry")).toHaveCount(1);
  await expect(jira.getByTestId("notification-count")).toHaveText("×2");
  await expect(jira.getByTestId("notification-group-unread")).toHaveText("2");
  await expect(jira).toContainText("Joost Bakker commented on WEB-12");
  // …and two in the Latest list
  await page.getByTestId("notifications-mode-latest").click();
  await expect(panel.getByTestId("notification-entry")).toHaveCount(3);
  await page.getByTestId("notifications-mode-source").click();

  // A comment opens the ticket's page in a preview tab; the panel stays
  await jira.getByTestId("notification-entry").click();
  await expect(page.getByTestId("issue-detail").getByTestId("issue-summary")).toHaveText("Homepage hero loads slowly on mobile");
  await expect(panel).toBeVisible();
  await expect(jira.getByTestId("notification-entry")).toHaveAttribute("data-unread", "false");

  // A review request opens the PR in that same preview tab
  await bitbucket.getByTestId("notification-entry").click();
  await expect(page.getByTestId("pr-detail").getByTestId("pr-title")).toHaveText("Offline mode");
  await expect(page.getByTestId("issue-detail")).toHaveCount(0);

  // A group collapses; its menu mutes a kind
  await jira.getByTestId("notification-group-toggle").click();
  await expect(jira.getByTestId("notification-entry")).toHaveCount(0);
  await jira.getByTestId("notification-group-toggle").click();
  await jira.getByTestId("notification-group-menu").click();
  await page.getByTestId("notification-kind-toggle").filter({ hasText: "New comments" }).click();
  await jira.getByTestId("notification-group-menu").click();
  await expect(page.getByTestId("notification-kind-toggle").filter({ hasText: "New comments" })).toHaveAttribute("data-on", "false");
  await page.getByTestId("notification-kind-toggle").filter({ hasText: "New comments" }).click();

  // A row can be deleted (both merged notifications go)
  const row = jira.locator("li").first();
  await row.hover();
  await row.getByTestId("notification-delete").click();
  await expect(jira).toHaveCount(0);

  // Cleared (it's kept in the database; the browser build's is in memory, so no reload here)
  await expect(panel.getByTestId("notification-entry")).toHaveCount(1);
  await page.getByTestId("notifications-clear").click();
  await expect(panel).toContainText("No notifications yet.");

  // The bell closes it again
  await bell.click();
  await expect(panel).toHaveCount(0);
});

test("the notification sound: chosen in Settings (it plays as a preview), or none", async ({ page }) => {
  await setUp(page);
  await check(page);
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-notifications").click();
  await page.getByLabel("Notification sound").selectOption("ping");
  expect(await played(page)).toEqual(["ping"]); // the preview
  await page.getByTestId("notifications-play-sound").click();
  expect(await played(page)).toEqual(["ping", "ping"]);

  await page.waitForTimeout(3100); // a burst makes one sound (at most one per 3 s)
  await page.evaluate(() => (window as unknown as Wn).__wn.fakeJira.assign("WEB-30", "With ping"));
  await check(page);
  expect(await played(page)).toEqual(["ping", "ping", "ping"]);

  // The test notification waits 5 s (to switch apps); with Forgor in front it also shows inside the app
  await page.getByTestId("notifications-test").click();
  await expect(page.getByTestId("notifications-test-waiting")).toContainText("arrives in 5 seconds");
  await expect.poll(() => sent(page), { timeout: 8000 }).toContain("Forgor");
  await expect(page.getByTestId("notice").filter({ hasText: "Notifications work." })).toBeVisible();
  expect(await played(page)).toEqual(["ping", "ping", "ping", "ping"]);

  await page.getByLabel("Notification sound").selectOption("none");
  await expect(page.getByTestId("notifications-play-sound")).toBeDisabled();
  await page.evaluate(() => (window as unknown as Wn).__wn.fakeJira.assign("WEB-31", "Silent"));
  await check(page);
  expect(await sent(page)).toEqual(["Assigned to you: WEB-30", "Forgor", "Assigned to you: WEB-31"]);
  expect(await played(page)).toHaveLength(4);
});

test("a kind can be switched off in the plugin's panel, and all of them in Settings", async ({ page }) => {
  await setUp(page);
  await check(page);

  // Bitbucket's review requests off
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-bitbucket").click();
  await page.getByTestId("plugin-notifications").getByTestId("notify-bitbucket-review").click();
  await page.evaluate(() => {
    const w = (window as unknown as Wn).__wn;
    w.fakeBitbucket.requestReview("acme/mobile-app", 51, "Muted one");
    w.fakeJira.assign("WEB-21", "Still notifies");
  });
  await check(page);
  expect(await sent(page)).toEqual(["Assigned to you: WEB-21"]);

  // Everything off in Settings
  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-notifications").click();
  await page.getByTestId("notifications-enabled").click();
  await page.evaluate(() => (window as unknown as Wn).__wn.fakeJira.assign("WEB-22", "Silent"));
  await check(page);
  expect(await sent(page)).toEqual(["Assigned to you: WEB-21"]);

  // The plugin's panel says so
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-jira").click();
  await expect(page.getByTestId("plugin-notifications")).toContainText("Notifications are off for all of Forgor");
});

test("Jira comments: all of them, or only the ones that mention you", async ({ page }) => {
  await setUp(page);
  await check(page);

  // The option sits under the comment switch, and goes away while that switch is off
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-jira").click();
  const panel = page.getByTestId("plugin-notifications");
  await expect(panel.getByLabel("Which comments")).toHaveValue("all");
  await panel.getByTestId("notify-jira-comment").click();
  await expect(panel.getByLabel("Which comments")).toHaveCount(0);
  await panel.getByTestId("notify-jira-comment").click();
  await panel.getByLabel("Which comments").selectOption("mentions");

  await page.evaluate(() => {
    const w = (window as unknown as Wn).__wn;
    w.fakeJira.comment("WEB-12", "Sanne de Vries", "Just an update");
    w.fakeJira.comment("WEB-15", "Sanne de Vries", "@Demo User can you take a look?");
  });
  await check(page);
  expect(await sent(page)).toEqual(["Sanne de Vries mentioned you on WEB-15"]);

  // Back to all: a plain comment notifies again
  await panel.getByLabel("Which comments").selectOption("all");
  await page.evaluate(() => (window as unknown as Wn).__wn.fakeJira.comment("WEB-12", "Sanne de Vries", "Another update"));
  await check(page);
  expect(await sent(page)).toEqual(["Sanne de Vries mentioned you on WEB-15", "Sanne de Vries commented on WEB-12"]);
});

test("macOS banners while Forgor is in front: a setting, instead of the notice inside Forgor", async ({ page }) => {
  await setUp(page);
  await check(page);
  const assign = (key: string) => page.evaluate((k) => (window as unknown as Wn).__wn.fakeJira.assign(k, "Something"), key);
  const inFront = () => page.evaluate(() => (window as unknown as { __wn: { notifications: { sent(): { inFront?: boolean }[] } } }).__wn.notifications.sent().map((n) => !!n.inFront));
  const notice = (key: string) => page.getByTestId("notice").filter({ hasText: key });

  // Off (the default): the notice, also while a web page in Forgor (Slack, Gmail) has the focus instead of Forgor's own page
  await page.evaluate(() => {
    document.hasFocus = () => false;
    (window as unknown as { __wn: { fakePresence: { focused?: boolean } } }).__wn.fakePresence.focused = true;
  });
  await assign("WEB-40");
  await check(page);
  await expect(notice("WEB-40")).toBeVisible();

  await page.getByTestId("nav-settings").click();
  await page.getByTestId("settings-tab-notifications").click();
  await page.getByTestId("notifications-in-front").click();
  await assign("WEB-41");
  await check(page);
  expect(await sent(page)).toEqual(["Assigned to you: WEB-40", "Assigned to you: WEB-41"]);
  expect(await inFront()).toEqual([false, true]);
  await expect(notice("WEB-41")).toHaveCount(0);

  // The test notification doesn't wait: no need to switch away
  await page.getByTestId("notifications-test").click();
  await expect.poll(() => sent(page), { timeout: 2000 }).toContain("Forgor");
});

test("clicking a desktop notification opens what it's about and marks it read; a summary opens the list", async ({ page }) => {
  await setUp(page);
  await check(page);
  await page.evaluate(() => (window as unknown as Wn).__wn.fakeJira.assign("WEB-50", "Click me"));
  await check(page);
  await page.evaluate(() => (window as unknown as Wn).__wn.notifications.click("Assigned to you: WEB-50"));
  await expect(page.getByRole("tab", { name: /WEB-50/ })).toBeVisible();
  await expect(page.getByTestId("notifications-unread")).toHaveCount(0);

  await page.evaluate(() => {
    for (const n of [51, 52, 53, 54]) (window as unknown as Wn).__wn.fakeJira.assign(`WEB-${n}`, "One of many");
  });
  await check(page);
  const summary = (await sent(page)).at(-1)!;
  for (let i = 0; i < 2; i++) {
    // Twice: a list that's open already stays open
    await page.evaluate((t) => (window as unknown as Wn).__wn.notifications.click(t), summary);
    await expect(page.getByTestId("notifications-panel")).toBeVisible();
  }
});

test("the notification panel's header fits at every width", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("notifications-button").click();
  const panel = page.getByTestId("notifications-panel");
  for (const width of [300, 340, 383, 384, 400, 720]) {
    await panel.evaluate((el, w) => (el.style.width = `${w}px`), width);
    const over = await panel.evaluate((el) => {
      const edge = el.getBoundingClientRect();
      return [...el.querySelectorAll("button, span")].filter((b) => b.closest("[data-testid=notifications-mode]") || b.getAttribute("aria-label") || b.textContent === "Notifications").filter((b) => {
        const r = b.getBoundingClientRect();
        return r.right > edge.right || r.left < edge.left;
      }).length;
    });
    expect(over, `${width}px`).toBe(0);
    // One row only where all of it fits beside each other.
    const [title, mode, close] = await Promise.all([panel.getByText("Notifications", { exact: true }), panel.getByTestId("notifications-mode"), panel.getByLabel("Mark all as read")].map((l) => l.boundingBox()));
    if (width >= 384) {
      expect(title!.x + title!.width, `${width}px`).toBeLessThanOrEqual(mode!.x);
      expect(mode!.x + mode!.width, `${width}px`).toBeLessThanOrEqual(close!.x);
    } else expect(mode!.y, `${width}px`).toBeGreaterThan(title!.y + title!.height);
    if (process.env.SHOTS) await panel.screenshot({ path: `${process.env.SHOTS}/notif-${width}.png` });
  }
});
