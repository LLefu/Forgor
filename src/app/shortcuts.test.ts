import { describe, expect, it } from "vitest";
import rust from "../../src-tauri/src/code_view.rs?raw";
import { APP_SHORTCUTS } from "./shortcuts";

describe("shortcuts pressed in T3 Code's page", () => {
  it("every id Rust passes on is one the app runs (runShortcutById)", () => {
    const list = /const PASSED_SHORTCUTS: &\[&str\] = &\[([^\]]*)\]/.exec(rust)?.[1] ?? "";
    const ids = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(5);
    for (const id of ids) expect(/^tab-[0-9]$/.test(id) || APP_SHORTCUTS.some((s) => s.id === id), id).toBe(true);
    // And everything the page's script sends is on that list.
    const script = rust.slice(rust.indexOf("const SHORTCUT_SCRIPT"), rust.indexOf("const PASSED_SHORTCUTS"));
    const sent = [...script.matchAll(/"([a-z]+(?:-[a-z]+)+)"/g)].map((m) => m[1]);
    expect(sent).toContain("split-right");
    for (const id of sent) expect(ids.includes(id), id).toBe(true);
  });
});
