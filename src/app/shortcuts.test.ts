import { describe, expect, it } from "vitest";
import codeRust from "../../src-tauri/src/code_view.rs?raw";
import slackRust from "../../src-tauri/src/slack_view.rs?raw";
import gmailRust from "../../src-tauri/src/gmail_view.rs?raw";
import hubspotRust from "../../src-tauri/src/hubspot_view.rs?raw";
import browserRust from "../../src-tauri/src/browser_view.rs?raw";
import { APP_SHORTCUTS } from "./shortcuts";

describe.each([
  ["T3 Code", codeRust],
  ["Slack", slackRust],
  ["Gmail", gmailRust],
  ["HubSpot", hubspotRust],
])("shortcuts pressed in %s's page", (_, rust) => {
  it("every id Rust passes on is one the app runs (runShortcutById)", () => {
    const list = /const PASSED_SHORTCUTS: &\[&str\] = &\[([^\]]*)\]/.exec(rust)?.[1] ?? "";
    const ids = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(5);
    for (const id of ids) expect(/^tab-[0-9]$/.test(id) || APP_SHORTCUTS.some((s) => s.id === id), id).toBe(true);
    // And everything the page's script sends is on that list.
    const script = rust.slice(rust.indexOf("const SHORTCUT_SCRIPT"), rust.indexOf("const PASSED_SHORTCUTS"));
    const sent = [...script.matchAll(/"([a-z]+(?:-[a-z]+)+)"/g)].map((m) => m[1]).filter((id) => !id.startsWith("plugin"));
    expect(sent).toContain("split-right");
    for (const id of sent) expect(ids.includes(id), id).toBe(true);
  });
});

it.each([
  ["Slack", slackRust],
  ["Gmail", gmailRust],
  ["HubSpot", hubspotRust],
])("⌘W inside %s closes the tab, not Forgor's window", (_, rust) => {
  const script = rust.slice(rust.indexOf("const SHORTCUT_SCRIPT"), rust.indexOf("const PASSED_SHORTCUTS"));
  expect(script).toMatch(/KeyW"\) id = "close-tab"/);
});

it("every Forgor shortcut a page in a browser tab may ask for is one the app runs", () => {
  const list = /const PASSED_SHORTCUTS: &\[&str\] = &\[([^\]]*)\]/.exec(browserRust)?.[1] ?? "";
  const ids = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  expect(ids).toContain("close-tab");
  for (const id of ids) expect(/^tab-[0-9]$/.test(id) || APP_SHORTCUTS.some((s) => s.id === id), id).toBe(true);
  // ⌘W closes the tab, not Forgor's window.
  expect(browserRust).toMatch(/KeyW"\) s\("close-tab"\)/);
});
