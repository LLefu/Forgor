import { expect, test } from "@playwright/test";

type Fake = { send(e: { id: number; source: string; name: string; state: string }): void; revealed: number[] };
const send = (page: import("@playwright/test").Page, e: { id: number; source: string; name: string; state: string }) =>
  page.evaluate((e) => (window as unknown as { __wn: { fakeDownloads: Fake } }).__wn.fakeDownloads.send(e), e);

test("a webview's download says when it starts and when it's saved, with Show in Finder", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-overview")).toBeVisible();
  await send(page, { id: 7, source: "Slack", name: "report.pdf", state: "started" });
  await expect(page.getByTestId("notice")).toHaveText(/Downloading “report\.pdf”/);
  await send(page, { id: 7, source: "Slack", name: "report.pdf", state: "done" });
  // The same notice, now saved
  await expect(page.getByTestId("notice")).toHaveCount(1);
  await expect(page.getByTestId("notice")).toHaveText(/“report\.pdf” is in Downloads/);
  await page.getByTestId("notice-action").click();
  expect(await page.evaluate(() => (window as unknown as { __wn: { fakeDownloads: Fake } }).__wn.fakeDownloads.revealed)).toEqual([7]);

  await send(page, { id: 8, source: "Gmail", name: "big.zip", state: "started" });
  await send(page, { id: 8, source: "Gmail", name: "big.zip", state: "failed" });
  await expect(page.getByTestId("notice")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveText(/big\.zip” didn't download/);
});
