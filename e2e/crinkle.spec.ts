import { expect, test } from "@playwright/test";
import { enablePlugin } from "./plugins";

test("the game's own CSS doesn't change the rest of Forgor", async ({ page }) => {
  await page.goto("/");
  await enablePlugin(page, "creatures");
  const css = page.locator("style[data-crinkle-game]");
  await expect(css).toHaveCount(1);

  // Both stylesheets have px-1, only Forgor's has the tab bar's room for the macOS window buttons (titleBar.ts).
  const pad = await page.evaluate(() => {
    const el = document.createElement("div");
    el.className = "px-1 pl-[72px]";
    document.body.append(el);
    const left = getComputedStyle(el).paddingLeft;
    el.remove();
    return left;
  });
  expect(pad).toBe("72px");

  // The game still gets its utilities: a class only it has works inside its elements, and not outside.
  const team = page.locator("[data-crinkle-ui]").first();
  await expect(team).toBeAttached();
  const heights = await page.evaluate(() => {
    const sheet = document.querySelector<HTMLStyleElement>("style[data-crinkle-game]")!;
    const app = [...document.querySelectorAll("style")].filter((s) => s !== sheet).map((s) => s.textContent).join("");
    const only = [...sheet.textContent!.matchAll(/\.(h-\\\[(\d+)px\\\])\{/g)].find((m) => !app.includes(`.${m[1]}`))!;
    const height = (parent: Element) => {
      const el = document.createElement("div");
      el.className = only[1].replaceAll("\\", "");
      parent.append(el);
      const h = getComputedStyle(el).height;
      el.remove();
      return h;
    };
    const inside = document.createElement("div");
    inside.dataset.crinkleUi = "";
    document.body.append(inside);
    const result = { want: `${only[2]}px`, inside: height(inside), outside: height(document.body) };
    inside.remove();
    return result;
  });
  expect(heights.inside).toBe(heights.want);
  expect(heights.outside).toBe("0px");
});

test("a newer game that can't be downloaded: you have to update, but not in the middle of something", async ({ page }) => {
  // A newer version that can be found but not downloaded.
  await page.route(/raw\.githubusercontent\.com\/LLefu\/crinkle-releases/, (r) =>
    r.request().url().includes("index.json") ? r.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { versions: [{ version: "99.0.0", hostApi: 1, path: "99.0.0" }] } }) : r.abort(),
  );
  await page.goto("/");
  await enablePlugin(page, "creatures");
  await expect(page.locator("style[data-crinkle-game]")).toHaveCount(1);
  const popup = page.getByTestId("creatures-must-update");
  const busy = (value: boolean | null) =>
    page.evaluate(async (value) => {
      const { useGame } = await import(/* @vite-ignore */ "/src/plugins/creatures/game.ts" as string);
      useGame.setState({ game: { ...useGame.getState().game, busy: value === null ? undefined : () => value } });
    }, value);
  await page.evaluate(async () => {
    const { useUI } = await import(/* @vite-ignore */ "/src/app/store.ts" as string);
    useUI.getState().setView({ kind: "plugin", plugin: "creatures", page: "game" });
    const { checkForGameUpdate } = await import(/* @vite-ignore */ "/src/plugins/creatures/game.ts" as string);
    await checkForGameUpdate();
  });
  await expect(page.getByTestId("creatures-update-pill")).toBeVisible();
  // It tries by itself first, and only asks after a few times (autoUpdate.test.ts).
  await expect(popup).toHaveCount(0);
  await page.evaluate(async () => {
    const { useGame } = await import(/* @vite-ignore */ "/src/plugins/creatures/game.ts" as string);
    useGame.setState({ update: { status: "available", version: "99.0.0", asks: true } });
  });
  for (const value of [null, true]) {
    await busy(value);
    await page.waitForTimeout(1500);
    await expect(popup).toHaveCount(0);
  }
  await busy(false);
  await expect(popup).toContainText("99.0.0 is out");
  await expect(page.getByTestId("creatures-must-update-later")).toHaveCount(0);
  await page.getByTestId("creatures-must-update-go").click();
  await expect(popup).toContainText("That didn't work");
  await page.getByTestId("creatures-must-update-later").click();
  await expect(popup).toHaveCount(0);
});
