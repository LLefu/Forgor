import { describe, expect, it } from "vitest";
import plist from "../../src-tauri/Info.plist?raw";
import conf from "../../src-tauri/tauri.conf.json";
import devConf from "../../src-tauri/tauri.dev.conf.json";
import capabilities from "../../src-tauri/capabilities/default.json";
import slackCapability from "../../src-tauri/capabilities/slack.json";
import gmailCapability from "../../src-tauri/capabilities/gmail.json";
import calendarCapability from "../../src-tauri/capabilities/calendar.json";
import hubspotCapability from "../../src-tauri/capabilities/hubspot.json";
import access from "../../src-tauri/src/access.rs?raw";
import cargo from "../../src-tauri/Cargo.toml?raw";
import windowsRs from "../../src-tauri/src/windows.rs?raw";
import slackRs from "../../src-tauri/src/slack_view.rs?raw";
import gmailRs from "../../src-tauri/src/gmail_view.rs?raw";
import calendarRs from "../../src-tauri/src/calendar_view.rs?raw";
import codeRs from "../../src-tauri/src/code_view.rs?raw";
import hubspotRs from "../../src-tauri/src/hubspot_view.rs?raw";
import browserRs from "../../src-tauri/src/browser_view.rs?raw";
import protonRs from "../../src-tauri/src/proton_view.rs?raw";
import keeperRs from "../../src-tauri/src/keeper_view.rs?raw";
import { MEETINGS_DIR, TRASH_DIR } from "./paths";

/** Settings that only matter on one OS, so they're easy to break without noticing. */
describe("tauri.conf.json", () => {
  it("lets the fs scope reach dot-folders like .trash on macOS", () => {
    // Defaults to true on Unix: "**" would then NOT match "<vault>/.trash/...",
    // and moving notes to the trash fails on macOS only.
    expect((conf.plugins as { fs?: { requireLiteralLeadingDot?: boolean } }).fs?.requireLiteralLeadingDot).toBe(false);
  });

  it("targets macOS 12+: llama.cpp needs std::filesystem (10.15+), and Tauri's default 10.13 broke the release build", () => {
    const v = (conf.bundle as { macOS?: { minimumSystemVersion?: string } }).macOS?.minimumSystemVersion ?? "10.13";
    expect(Number(v.split(".")[0])).toBeGreaterThanOrEqual(12);
  });

  it("disables native drag-drop on every window (it swallows HTML5 drags)", () => {
    for (const w of conf.app.windows) expect(w.dragDropEnabled).toBe(false);
  });

  it("lets panics unwind in release builds: wry catches Objective-C exceptions, which abort ends the app before the catch (window.open crashed)", () => {
    const release = cargo.split("[profile.release]")[1]?.split(/^\[/m)[0] ?? "";
    expect(release).not.toMatch(/^\s*panic\s*=\s*"abort"/m);
  });

  it("keeps the main window's page running while hidden (notification checks and other timers)", () => {
    const main = conf.app.windows.find((w: { label: string }) => w.label === "main") as { backgroundThrottling?: string };
    expect(main.backgroundThrottling).toBe("disabled");
  });
});

/** What the webview (and so every plugin) may reach: src-tauri/src/access.rs. */
describe("webview permissions", () => {
  const perms = capabilities.permissions as (string | { identifier: string; allow?: { path: string }[] })[];
  const ids = perms.map((p) => (typeof p === "string" ? p : p.identifier));

  it("limits files to the plugins folder (the notes folder is granted at runtime)", () => {
    const scope = perms.find((p) => typeof p !== "string" && p.identifier === "fs:scope") as { allow: { path: string }[] };
    for (const { path } of scope.allow) expect(path.startsWith("$APPDATA/plugins")).toBe(true);
    // fs:default reads all app data and, as a global scope, also lets every write command in there.
    expect(ids).not.toContain("fs:default");
    expect(conf.app.security.assetProtocol.scope).toEqual([]);
  });

  it("opens files only through access::open_path (which refuses programs)", () => {
    expect(ids).not.toContain("opener:allow-open-path");
  });

  it("can't open other database files: forgor.db is preloaded and sql:load isn't allowed", () => {
    expect(ids).not.toContain("sql:default");
    expect(ids).not.toContain("sql:allow-load");
    expect((conf.plugins as { sql?: { preload?: string[] } }).sql?.preload).toEqual(["sqlite:forgor.db"]);
  });

  it("has a content security policy without inline scripts", () => {
    const csp = conf.app.security.csp as Record<string, string> | null;
    expect(csp?.["script-src"]).toBeTruthy();
    expect(csp?.["script-src"]).not.toContain("unsafe-inline");
    expect(csp?.["object-src"]).toBe("'none'");
  });

  it("grants the app's own dot-folders by name (runtime grants skip dot-folders on macOS)", () => {
    for (const dir of [TRASH_DIR, MEETINGS_DIR]) expect(access).toContain(`"${dir}"`);
  });
});

describe("tauri.dev.conf.json", () => {
  it("gives `tauri dev` its own identifier, so it never shares the real database", () => {
    expect(devConf.identifier).not.toBe(conf.identifier);
  });
});

describe("capabilities/slack.json (Slack's own page)", () => {
  it("gives Slack's page one command, only in the Slack webview and only on app.slack.com", () => {
    expect(slackCapability.permissions).toEqual(["slack-page:allow-signal"]);
    expect(slackCapability.webviews).toEqual(["slack"]);
    expect(slackCapability.remote.urls).toEqual(["https://app.slack.com/*"]);
    expect((slackCapability as { windows?: string[] }).windows).toBeUndefined();
  });

  it("keeps the main window's capability off remote pages (Slack's webview is in the main window)", () => {
    expect((capabilities as { remote?: unknown }).remote).toBeUndefined();
  });
});

describe("capabilities/gmail.json (Gmail's own page)", () => {
  it("gives Gmail's page one command, only in the Gmail webview and only on mail.google.com", () => {
    expect(gmailCapability.permissions).toEqual(["gmail-page:allow-signal"]);
    expect(gmailCapability.webviews).toEqual(["gmail"]);
    expect(gmailCapability.remote.urls).toEqual(["https://mail.google.com/*"]);
    expect((gmailCapability as { windows?: string[] }).windows).toBeUndefined();
  });
});

describe("capabilities/calendar.json (Google Calendar's and Meet's own pages)", () => {
  it("gives those pages one command, only in their two webviews and only on their own sites", () => {
    expect(calendarCapability.permissions).toEqual(["calendar-page:allow-signal"]);
    expect(calendarCapability.webviews).toEqual(["calendar", "meet"]);
    expect(calendarCapability.remote.urls).toEqual(["https://calendar.google.com/*", "https://meet.google.com/*"]);
    expect((calendarCapability as { windows?: string[] }).windows).toBeUndefined();
  });
});

describe("capabilities/hubspot.json (HubSpot's own app)", () => {
  it("gives HubSpot's app one command, only in the Hubspot webview, never the other sites shown there", () => {
    expect(hubspotCapability.permissions).toEqual(["hubspot-page:allow-signal"]);
    expect(hubspotCapability.webviews).toEqual(["hubspot"]);
    expect(hubspotCapability.remote.urls).toEqual(["https://app.hubspot.com/*", "https://app-*.hubspot.com/*"]);
    expect((hubspotCapability as { windows?: string[] }).windows).toBeUndefined();
  });

  it("has the Web Inspector in release builds only in the HubSpot tab and browser tabs (Cargo's `devtools` turns it on everywhere)", () => {
    expect(cargo).toMatch(/^tauri = .*"devtools"/m);
    const builders = (rs: string) => rs.match(/WebviewWindowBuilder::(new|from_config)\(|WebviewBuilder::new\(/g)?.length ?? 0;
    const off = (rs: string) => rs.split(".devtools(cfg!(debug_assertions))").length - 1;
    for (const rs of [windowsRs, slackRs, gmailRs, codeRs, calendarRs]) expect(off(rs)).toBe(builders(rs));
    expect(hubspotRs).toContain(".devtools(true)");
    expect(builders(hubspotRs)).toBe(1);
    // Browser tabs have it; the pop-up windows their pages open don't.
    expect(browserRs.split(".devtools(true)").length - 1).toBe(1);
    expect(off(browserRs)).toBe(builders(browserRs) - 1);
  });

  it("gives every child webview's page its own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes)", () => {
    // Each `add_child` (one child webview each): the script that puts the page's own functions back, and the
    // delegate that shows them (page_dialogs.rs; browser tabs: browser_page.rs).
    for (const rs of [slackRs, gmailRs, calendarRs, codeRs, hubspotRs, protonRs, keeperRs]) {
      const made = rs.split(".add_child(").length - 1;
      expect(made).toBeGreaterThan(0);
      expect(rs.split(".initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)").length - 1).toBe(made);
      expect(rs.split("crate::page_dialogs::attach(&view,").length - 1).toBe(made);
    }
    expect(browserRs).toContain(".initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)");
  });

  it("puts the password fill popup in every child webview with sign-ins, but not T3 Code or the Proton panel", () => {
    // browser_fill.rs, right after each `add_child`; browser tabs get it through browser_page.rs.
    for (const rs of [slackRs, gmailRs, calendarRs, hubspotRs, keeperRs]) {
      const made = rs.split(".add_child(").length - 1;
      expect(rs.split("crate::browser_fill::attach_view(&view);").length - 1).toBe(made);
    }
    for (const rs of [codeRs, protonRs]) expect(rs).not.toContain("browser_fill");
  });

  it("gives pages in browser tabs no command at all (any site loads there)", () => {
    expect(browserRs).not.toContain("generate_handler!");
    expect(browserRs).not.toContain("__TAURI_INTERNALS__");
    // No capability names a browser tab's webview or its pop-ups.
    for (const cap of [slackCapability, gmailCapability, calendarCapability, hubspotCapability]) for (const label of cap.webviews) expect(label.startsWith("browser")).toBe(false);
  });
});

describe("Info.plist (macOS)", () => {
  it("explains mic, camera and system audio use (macOS refuses access without it, and quits the app for the camera)", () => {
    expect(plist).toContain("<key>NSMicrophoneUsageDescription</key>");
    expect(plist).toContain("<key>NSAudioCaptureUsageDescription</key>");
    expect(plist).toContain("<key>NSCameraUsageDescription</key>");
  });

  it("explains location use (the Browser's sites; without it macOS never gives WebKit a location)", () => {
    expect(plist).toContain("<key>NSLocationUsageDescription</key>");
    expect(plist).toContain("<key>NSLocationWhenInUseUsageDescription</key>");
  });

  it("declares Forgor a web browser (http/https and HTML documents; macOS only offers browsers that do)", () => {
    expect(plist).toMatch(/<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>http<\/string>\s*<string>https<\/string>/);
    expect(plist).toContain("<string>public.html</string>");
  });

  it("allows local networking (the T3 Code page's WebSocket to 127.0.0.1; ATS blocks it in the bundled app)", () => {
    expect(plist).toMatch(/<key>NSAppTransportSecurity<\/key>\s*<dict>\s*<key>NSAllowsLocalNetworking<\/key>\s*<true\/>/);
    expect(plist).not.toContain("NSAllowsArbitraryLoads");
  });
});

describe("Rust sources", () => {
  const sources = import.meta.glob<string>("../../src-tauri/src/**/*.rs", { query: "?raw", import: "default", eager: true });

  it("reaches webviews only through windows::with_webview (Tauri's own leaks a retain on the window each call, macOS)", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    const direct = Object.entries(sources).flatMap(([file, rs]) => (rs.split(".with_webview(").length - 1 ? [`${file}: ${rs.split(".with_webview(").length - 1}`] : []));
    // The helper itself is the one call.
    expect(direct).toEqual(["../../src-tauri/src/windows.rs: 1"]);
  });
});
