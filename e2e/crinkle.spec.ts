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
