import { expect, test, type Page } from "@playwright/test";

// A note's cover (core: `cover:` in the front matter, an image in _attachments) and what plugins get around it:
// `noteHeader.top` above the title and `api.data.notes.attachmentUrl`.

type Wn = {
  __wn: {
    installPlugin(files: Record<string, string>): Promise<{ error?: string }>;
    vault: { writeText(p: string, t: string): Promise<void>; readText(p: string): Promise<string>; writeBinary(p: string, d: Uint8Array): Promise<void>; emitChange(): void };
  };
};

// A 1×1 PNG.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function openNote(page: Page, title: string) {
  await page.evaluate(async (t) => {
    const { vault } = (window as unknown as Wn).__wn;
    await vault.writeText(`Internal/${t}.md`, `---\nid: ${t.toLowerCase()}\n---\n\nSome text`);
    vault.emitChange();
  }, title);
  const row = page.getByTestId(`tree-note-${title}`);
  if (!(await row.isVisible())) await page.getByTestId("tree-folder-Internal").getByTestId("tree-toggle").click();
  await row.click();
  await expect(page.getByTestId("note-title")).toHaveValue(title);
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-plugins")).toBeVisible();
});

const file = (page: Page, title: string) => page.evaluate((t) => (window as unknown as Wn).__wn.vault.readText(`Internal/${t}.md`), title);

test("a note gets a cover from an uploaded image, and loses it again", async ({ page }) => {
  await openNote(page, "Covered");
  await expect(page.getByTestId("note-cover")).toHaveCount(0);

  await page.getByTestId("note-title").hover();
  const chooser = page.waitForEvent("filechooser");
  await page.getByTestId("cover-add").click();
  await (await chooser).setFiles({ name: "beach.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByTestId("note-cover").locator("img")).toBeVisible();
  await expect.poll(() => file(page, "Covered")).toMatch(/^cover: _attachments\/beach\.png$/m);
  expect(await file(page, "Covered")).toContain("Some text");

  // A plugin's own keys for this cover (an Unsplash photo's address and credit) go with it.
  await page.evaluate(async () => {
    const { vault } = (window as unknown as Wn).__wn;
    const text = await vault.readText("Internal/Covered.md");
    await vault.writeText("Internal/Covered.md", text.replace("cover:", "cover_url: https://images.example/x\ncover_credit: Jane\ncover:"));
    vault.emitChange();
  });
  await page.getByTestId("note-cover").hover();
  await page.getByTestId("cover-remove").click();
  await expect(page.getByTestId("note-cover")).toHaveCount(0);
  await expect.poll(() => file(page, "Covered")).not.toMatch(/^cover/m);

  // Picking it again: the image already in _attachments is offered.
  await page.getByTestId("note-title").hover();
  await page.getByTestId("cover-add").click();
  await page.getByRole("dialog").getByText("beach.png").click();
  await expect(page.getByTestId("note-cover").locator("img")).toBeVisible();
});

test("a plugin's part above the title shows the cover through attachmentUrl, which refuses what isn't a local image", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const main = `const React = require("react");
  const h = React.createElement;
  module.exports = (api) => {
    window.__coverApi = api;
    function Banner({ note }) {
      const [url, setUrl] = React.useState(null);
      React.useEffect(() => {
        api.data.notes.readNote(note.id).then((n) => n && n.data.cover ? api.data.notes.attachmentUrl(note.id, n.data.cover) : null).then(setUrl);
      }, [note.id]);
      return url ? h("img", { "data-testid": "banner", src: url }) : null;
    }
    return { noteHeader: { top: Banner }, panels: { info: ({ param }) => h("div", { "data-testid": "banner-panel" }, "Info " + param) } };
  };`;
  const manifest = JSON.stringify({ id: "banner", name: "Banner", version: "0.1.0", author: "Test", description: "Shows covers." });
  const r = await page.evaluate(([m, js]) => (window as unknown as Wn).__wn.installPlugin({ "manifest.json": m, "main.js": js }), [manifest, main]);
  expect(r.error).toBeUndefined();

  await page.evaluate(async (bytes) => {
    const { vault } = (window as unknown as Wn).__wn;
    await vault.writeBinary("Internal/_attachments/shot.png", new Uint8Array(bytes));
    await vault.writeText("Internal/_attachments/evil.svg", "<svg/>");
    await vault.writeText("Internal/Shown.md", "---\nid: shown\ncover: _attachments/shot.png\n---\n\nText");
    vault.emitChange();
  }, [...PNG]);
  await page.getByTestId("tree-folder-Internal").getByTestId("tree-toggle").click();
  await page.getByTestId("tree-note-Shown").click();
  await expect(page.getByTestId("banner")).toBeVisible();
  // Above the title.
  const [banner, title] = await Promise.all([page.getByTestId("banner").boundingBox(), page.getByTestId("note-title").boundingBox()]);
  expect(banner!.y).toBeLessThan(title!.y);

  const results = await page.evaluate(async () => {
    const notes = (window as unknown as { __coverApi: { data: { notes: { attachmentUrl(id: string, rel: string): Promise<string | null> } } } }).__coverApi.data.notes;
    return Promise.all(["_attachments/shot.png", "_attachments/evil.svg", "../../x.png", "https://example.com/a.png", "_attachments/gone.png"].map((rel) => notes.attachmentUrl("shown", rel)));
  });
  expect(results[0]).toBeTruthy();

  // A plugin opens its own panel from code.
  await page.evaluate(() => (window as unknown as { __coverApi: { app: { openPanel(n: string, p?: string): void } } }).__coverApi.app.openPanel("info", "shown"));
  await expect(page.getByTestId("banner-panel")).toHaveText("Info shown");
  expect(results.slice(1)).toEqual([null, null, null, null]);
  expect(errors).toEqual([]);
});
