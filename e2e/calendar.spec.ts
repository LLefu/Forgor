import { expect, test, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// Google Calendar: the meeting bar (today's next meeting and the countdown, highlighted while one
// is going on), today's list with Join, the Meet tab (highlighted during a call, closing it ends
// the call), Calendar's own Meet links, and the Google accounts shared with Gmail Forgor.
// Google is a fake here (`__wn.fakeCalendar`, `__wn.fakeGmail`).

type Ev = { id: string; title: string; start: number; end: number; meet: string | null; link: string | null; declined: boolean };
type W = {
  __wn: {
    fakeCalendar: { theme: { bg: string; dark: boolean } | null; events: Record<string, Ev[]>; meets: string[]; meetOpen: boolean; call(on: boolean, left?: boolean): void; join(url: string): void; check: null | (() => Promise<void>) };
  };
};
const ME = "you@example.com";
const MEET = "https://meet.google.com/abc-defg-hij";

/**
 * The tests' meetings sit hours around "now" and must all be today's: the page's clock starts at noon today (and runs
 * on from there), so a run just after midnight or late in the evening doesn't push one onto another day.
 */
const atNoon = (page: Page) => page.clock.install({ time: new Date(new Date().setHours(12, 0, 0, 0)) });

const setDay = (page: Page, events: Ev[]) =>
  page.evaluate(
    async ([me, list]) => {
      const f = (window as unknown as W).__wn.fakeCalendar;
      f.events[me] = list;
      await f.check?.();
    },
    [ME, events] as const,
  );

test("Google Calendar: the meeting bar, today's meetings, Join and the Meet tab", async ({ page }) => {
  await atNoon(page);
  await page.goto("/");
  await enablePlugin(page, "google-calendar");
  await page.getByTestId("calendar-add-account").click();
  await expect(page.getByTestId("calendar-account-row")).toContainText(ME);
  // Calendar's background is Forgor's, until switched off.
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.theme?.bg)).toMatch(/^#[0-9a-f]{6}$/);
  await page.getByTestId("calendar-match-theme").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.theme)).toBeNull();

  const now = await page.evaluate(() => Date.now());
  const min = 60_000;
  await setDay(page, [
    { id: "past", title: "Breakfast sync", start: now - 120 * min, end: now - 90 * min, meet: null, link: null, declined: false },
    { id: "standup", title: "Standup", start: now + 20 * min, end: now + 35 * min, meet: MEET, link: "https://www.google.com/calendar/event?eid=x", declined: false },
    { id: "no", title: "Declined thing", start: now + 40 * min, end: now + 50 * min, meet: null, link: null, declined: true },
  ]);

  // The next meeting and how long until it starts.
  const bar = page.getByTestId("meeting-bar");
  await expect(bar).toContainText("Standup");
  await expect(page.getByTestId("meeting-bar-when")).toHaveText(/in (20|21) min/);
  await expect(bar).not.toHaveAttribute("data-live");
  // Settings, Plugins and the bell are icons in one row under it.
  await expect(page.getByTestId("sidebar-buttons").getByTestId("nav-settings")).toBeVisible();
  await expect(page.getByTestId("sidebar-buttons").getByTestId("nav-plugins")).toBeVisible();

  // A click: today's meetings (the declined one struck through), Join on the coming one with a Meet link.
  await bar.click();
  const list = page.getByTestId("meeting-list");
  await expect(list.getByTestId("meeting-row")).toHaveCount(3);
  await expect(list.getByTestId("meeting-row").filter({ hasText: "Declined thing" })).toHaveAttribute("data-declined", "true");
  await expect(list.getByTestId("meeting-row").filter({ hasText: "Breakfast sync" }).getByTestId("meeting-join")).toHaveCount(0);
  await list.getByTestId("meeting-row").filter({ hasText: "Standup" }).getByTestId("meeting-join").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.meets)).toEqual([MEET]);
  const meetTab = page.getByTestId("tab").filter({ hasText: "Standup" });
  await expect(meetTab).toHaveAttribute("aria-selected", "true");

  // In the call: the tab and the bar light up, and the bar leads back to the call.
  await page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.call(true));
  await expect(meetTab).toHaveAttribute("data-live", "true");
  await expect(bar).toHaveAttribute("data-live", "call");
  await page.getByTestId("nav-overview").click();
  await expect(meetTab).toHaveAttribute("aria-selected", "false");
  await bar.click();
  await expect(meetTab).toHaveAttribute("aria-selected", "true");

  // Leaving the call in Meet closes its tab (after a moment).
  await page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.call(false, true));
  await expect(meetTab).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.meetOpen)).toBe(false);

  // Closing the Meet tab ends the call.
  await page.evaluate((url) => (window as unknown as W).__wn.fakeCalendar.join(url), MEET);
  await page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.call(true));
  await expect(meetTab).toHaveAttribute("data-live", "true");
  // A call that drops for a moment (not left) keeps its tab.
  await page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.call(false));
  await page.waitForTimeout(2_500);
  await expect(meetTab).toHaveCount(1);
  await meetTab.getByTestId("tab-close").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.meetOpen)).toBe(false);
  await expect(bar).not.toHaveAttribute("data-live");

  // "Join with Google Meet" in Calendar's own page opens the Meet tab too.
  await page.evaluate((url) => (window as unknown as W).__wn.fakeCalendar.join(url), MEET);
  await expect(page.getByTestId("tab").filter({ hasText: "Standup" })).toHaveAttribute("aria-selected", "true");

  // A meeting going on: the bar is highlighted and says until when.
  // (Its own call: the Standup call above was on MEET just now, so a meeting on that link counts as joined.)
  const PLANNING = "https://meet.google.com/pln-ning-now";
  await setDay(page, [{ id: "now", title: "Planning", start: now - 5 * min, end: now + 25 * min, meet: PLANNING, link: null, declined: false }]);
  await expect(bar).toContainText("Planning");
  await expect(page.getByTestId("meeting-bar-when")).toContainText("now · until");
  // Started and you're not in it: red; in the call: green.
  await expect(bar).toHaveAttribute("data-live", "started");
  // Join right on the bar while it's going on; in the call the bar turns green and Join goes.
  await page.getByTestId("nav-overview").click();
  await page.getByTestId("meeting-bar-join").click();
  await expect(page.getByTestId("tab").filter({ hasText: "Planning" })).toHaveAttribute("aria-selected", "true");
  await page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.call(true));
  await expect(bar).toHaveAttribute("data-live", "call");
  await expect(page.getByTestId("meeting-bar-join")).toHaveCount(0);
  await page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.call(false));

  // A declined meeting going on: struck through, never red, no Join on the bar; a plain Join in the list.
  await setDay(page, [{ id: "skip", title: "Skipped sync", start: now - 5 * min, end: now + 25 * min, meet: PLANNING, link: null, declined: true }]);
  await expect(bar).toContainText("Skipped sync");
  await expect(bar).toHaveAttribute("data-declined", "true");
  await expect(bar).not.toHaveAttribute("data-live");
  await expect(page.getByTestId("meeting-bar-join")).toHaveCount(0);
  await bar.click();
  await expect(list.getByTestId("meeting-row").getByTestId("meeting-join")).toHaveCount(1);
  await page.keyboard.press("Escape");
  // With one you go to coming, the bar shows that one instead.
  await setDay(page, [
    { id: "skip", title: "Skipped sync", start: now - 5 * min, end: now + 25 * min, meet: PLANNING, link: null, declined: true },
    { id: "next", title: "Design review", start: now + 10 * min, end: now + 40 * min, meet: null, link: null, declined: false },
  ]);
  await expect(bar).toContainText("Design review");
  await expect(bar).not.toHaveAttribute("data-declined");

  // A calendar entry without a call (a focus block): going on, but not red and no Join.
  await setDay(page, [{ id: "focus", title: "Work on Lucanet", start: now - 5 * min, end: now + 25 * min, meet: null, link: null, declined: false }]);
  await expect(bar).toContainText("Work on Lucanet");
  await expect(bar).not.toHaveAttribute("data-live");
  await expect(page.getByTestId("meeting-bar-join")).toHaveCount(0);

  // Nothing left today: no bar.
  await setDay(page, []);
  await expect(bar).toHaveCount(0);

  // The account is Gmail Forgor's too.
  await enablePlugin(page, "gmail-forgor");
  await expect(page.getByTestId("gmail-account-row")).toContainText(ME);
});

test("Google Calendar: a reminder before a meeting, with Join while Forgor is in front", async ({ page }) => {
  type R = W & { __wn: { fakeCalendar: { remind: null | (() => Promise<void>) }; notifications: { sent(): { title: string; body: string }[] } } };
  await atNoon(page);
  await page.goto("/");
  await enablePlugin(page, "google-calendar");
  await page.getByTestId("calendar-add-account").click();
  await expect(page.getByTestId("calendar-account-row")).toContainText(ME);
  // Five minutes before.
  await page.getByTestId("calendar-remind").selectOption("5");

  const now = await page.evaluate(() => Date.now());
  const min = 60_000;
  await setDay(page, [
    { id: "soon", title: "Planning", start: now + 4 * min, end: now + 30 * min, meet: MEET, link: null, declined: false },
    { id: "later", title: "Retro", start: now + 20 * min, end: now + 40 * min, meet: null, link: null, declined: false },
    { id: "no", title: "Declined soon", start: now + 3 * min, end: now + 10 * min, meet: null, link: null, declined: true },
  ]);
  const remind = () => page.evaluate(() => (window as unknown as R).__wn.fakeCalendar.remind?.());
  const sent = () => page.evaluate(() => (window as unknown as R).__wn.notifications.sent().map((n) => n.title));
  await remind();
  await expect.poll(sent).toEqual(["Planning"]);
  // Once only.
  await remind();
  expect(await sent()).toEqual(["Planning"]);

  const notice = page.getByTestId("notice").filter({ hasText: "Planning" });
  await expect(notice).toContainText("Google Meet");
  await notice.getByTestId("notice-action").click();
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__wn.fakeCalendar.meets)).toEqual([MEET]);
});
