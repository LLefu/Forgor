import { describe, expect, it } from "vitest";
import { appBase, appPortal, appUrl, bustCache, devServerReady, editorUrl, hasParam, modeOf, normalizeAddress, parseEditorUrl, withParam } from "./links";
import { guessEnvs, pickDomain, scriptFor } from "./envs";
import { accountIn, actionsOf, groupActions, prettyName } from "./scripts";
import type { HubProject } from "@/platform/hubspot";

describe("links", () => {
  it("goes from a live page to the editor and back", () => {
    expect(editorUrl({ portalId: 42, contentId: 7, contentType: "SITE_PAGE" })).toBe("https://app.hubspot.com/pages/42/editor/7/content");
    expect(editorUrl({ portalId: 42, contentId: 7, contentType: "BLOG_POST" })).toBe("https://app.hubspot.com/blog/42/editor/7/content");
    expect(editorUrl({ portalId: null, contentId: 7, contentType: null })).toBeNull();
    expect(parseEditorUrl("https://app-eu1.hubspot.com/pages/42/editor/7/content?x=1")).toEqual({ portal: 42, id: 7, blog: false, listing: false });
    expect(parseEditorUrl("https://app.hubspot.com/blog/42/editor/9/settings")).toEqual({ portal: 42, id: 9, blog: true, listing: false });
    expect(parseEditorUrl("https://www.acme.com/pages/42/editor/7")).toBeNull();
  });

  it("knows a blog listing page's editor when its address says so", () => {
    // The plain blog editor address can be a listing page too: Rust finds that out.
    expect(parseEditorUrl("https://app-eu1.hubspot.com/blog/42/editor/534181892331/content")).toEqual({ portal: 42, id: 534181892331, blog: true, listing: false });
    expect(parseEditorUrl("https://app-eu1.hubspot.com/blog/42/editor/534181892331/listing")?.listing).toBe(true);
    expect(parseEditorUrl("https://app-eu1.hubspot.com/blog/42/editor/5/content?contentType=blog-listing")?.listing).toBe(true);
    expect(parseEditorUrl("https://app.hubspot.com/blog-listing-pages/42/editor/5/content")).toEqual({ portal: 42, id: 5, blog: true, listing: true });
    expect(modeOf("https://app-eu1.hubspot.com/blog/42/editor/5/content")).toBe("editor");
    // The Blog listings place in the bar (not an editor).
    expect(appUrl(42, "blog-listings", "https://app-eu1.hubspot.com")).toBe("https://app-eu1.hubspot.com/blog/42/manage/listing-pages");
    expect(parseEditorUrl("https://app-eu1.hubspot.com/blog/42/manage/listing-pages")).toBeNull();
  });

  it("keeps the account and app domain of the HubSpot page you're on", () => {
    expect(appPortal("https://app-eu1.hubspot.com/global-home/145818607")).toEqual({ base: "https://app-eu1.hubspot.com", portal: 145818607 });
    expect(appUrl(145818607, "pages", "https://app-eu1.hubspot.com")).toBe("https://app-eu1.hubspot.com/page-ui/145818607/management/pages/site/all");
    expect(appPortal("https://app.hubspot.com/pages/26940024/editor/7/content")).toEqual({ base: "https://app.hubspot.com", portal: 26940024 });
    expect(appPortal("https://app.hubspot.com/")).toBeNull();
    expect(appPortal("https://www.acme.com/page/123456")).toBeNull();
    expect(appBase("app-eu1.hubspot.com")).toBe("https://app-eu1.hubspot.com");
    expect(appBase("evil.com")).toBe("https://app.hubspot.com");
    expect(editorUrl({ portalId: 1, contentId: 2, contentType: null }, "https://app-eu1.hubspot.com")).toBe("https://app-eu1.hubspot.com/pages/1/editor/2/content");
  });

  it("tells which kind of page is shown", () => {
    expect(modeOf("https://www.acme.com/")).toBe("live");
    expect(modeOf("https://www.acme.com.hslocal.net:3000/")).toBe("local");
    expect(modeOf("https://hslocal.net:3000/modules")).toBe("local");
    expect(modeOf("https://app.hubspot.com/pages/1/editor/2/content")).toBe("editor");
    expect(modeOf("https://app.hubspot.com/design-manager/1")).toBe("app");
    expect(modeOf(null)).toBe("other");
  });

  it("switches debug and cache parameters", () => {
    const on = withParam("https://www.acme.com/a?b=1", "hsDebug", true);
    expect(on).toBe("https://www.acme.com/a?b=1&hsDebug=true");
    expect(hasParam(on, "hsDebug")).toBe(true);
    expect(withParam(on, "hsDebug", false)).toBe("https://www.acme.com/a?b=1");
    expect(bustCache("https://www.acme.com/?hsCacheBuster=1", 5)).toBe("https://www.acme.com/?hsCacheBuster=5");
  });

  it("reads typed addresses and sees the dev server start", () => {
    expect(normalizeAddress("www.acme.com/en")).toBe("https://www.acme.com/en");
    expect(normalizeAddress("http://localhost.x:3000")).toBe("http://localhost.x:3000/");
    expect(normalizeAddress("javascript:alert(1)")).toBeNull();
    expect(normalizeAddress("hello")).toBeNull();
    expect(devServerReady("\x1b[32mHubSpot CMS dev server running at https://hslocal.net:3000\x1b[0m, hubid=1")).toBe(true);
    expect(devServerReady("nothing yet")).toBe(false);
  });
});

const hubl: HubProject = {
  path: "/p/globex",
  folder: "globex-website",
  kind: "hubl",
  scripts: [
    ["start", "webpack serve"],
    ["watch", 'concurrently "webpack --watch" "hs watch src globex"'],
    ["watch-sandbox", 'concurrently "webpack --watch" "hs watch --account=sandbox src globex"'],
    ["watch-live", 'concurrently "webpack --watch" "hs watch --account=live src globex"'],
    ["watch-live-remove", 'concurrently "webpack --watch" "hs watch --account=live --remove src globex"'],
    ["upload-live", "webpack && hs upload --account=live src globex"],
    ["upload-windows", "set NODE_ENV=production && webpack && hs upload src globex"],
    ["fetch-overwrite", "hs fetch --overwrite globex src"],
    ["prepare", "husky install"],
    ["build", "webpack"],
  ],
  accounts: [
    { name: "sandbox", id: 1 },
    { name: "live", id: 2 },
  ],
  defaultAccount: "sandbox",
  accountsFrom: "project",
  branch: "develop",
  themeDir: null,
};

describe("scripts", () => {
  it("reads the account a script names", () => {
    expect(accountIn("hs watch --account=live src x")).toBe("live");
    expect(accountIn("hs project upload --account live")).toBe("live");
    expect(accountIn("hs upload -a sandbox src x")).toBe("sandbox");
    expect(accountIn("hs upload src x")).toBeNull();
  });

  it("sorts scripts into buttons and asks before the risky ones", () => {
    const actions = actionsOf(hubl, "MacIntel");
    const by = Object.fromEntries(actions.map((a) => [a.script, a]));
    expect(by["upload-windows"]).toBeUndefined();
    expect(by.prepare).toBeUndefined();
    expect(by.watch).toMatchObject({ group: "watch", account: null, label: "default", confirm: null });
    expect(by["watch-sandbox"]).toMatchObject({ label: "sandbox", confirm: null });
    expect(by["watch-live"].confirm).toMatch(/live \(2\), the live account/);
    expect(by["watch-live-remove"].confirm).toMatch(/deletes files/);
    expect(by["upload-live"].confirm).toMatch(/uploads straight to live/);
    expect(by["fetch-overwrite"].confirm).toMatch(/replaces your local files/);
    const groups = groupActions(actions);
    expect(groups.dev?.script).toBe("start");
    expect(groups.other.map((a) => a.script)).toEqual(["build"]);
    expect(actionsOf(hubl, "Win32").some((a) => a.script === "upload-windows")).toBe(true);
    expect(actionsOf({ ...hubl, scripts: [["watch-windows-live", "x"]] }, "MacIntel")).toEqual([]);
  });

  it("asks before a script that reaches a client's account through the default (HubL projects often default to live)", () => {
    const client = { ...hubl, accounts: [{ name: "sandbox", id: 1 }, { name: "conclusion", id: 3 }], defaultAccount: "conclusion" };
    const by = Object.fromEntries(actionsOf(client, "MacIntel").map((a) => [a.script, a]));
    expect(by.watch.confirm).toBe("Every save goes straight to conclusion (3), which isn't a sandbox.");
    expect(by["watch-sandbox"].confirm).toBeNull();
  });

  it("asks before a deploy, naming the branch and account", () => {
    const react: HubProject = { ...hubl, kind: "react", scripts: [["deploy", "./scripts/deploy.sh"]], accountsFrom: "global", defaultAccount: "1", branch: "feat/X-1" };
    expect(actionsOf(react)[0].confirm).toBe("It uploads branch feat/X-1 to sandbox (1).");
  });

  it("makes a name from the folder", () => {
    expect(prettyName("lucanet-website")).toBe("Lucanet website");
    expect(prettyName("conclusion_corporate.com")).toBe("Conclusion corporate com");
  });
});

describe("environments", () => {
  const react: HubProject = { ...hubl, path: "/p/lucanet", folder: "lucanet-website", kind: "react", scripts: [["deploy", "./deploy.sh"]], accounts: [{ name: "sandbox", id: 1 }, { name: "lucanet-accept", id: 4 }, { name: "lucanet", id: 5 }], defaultAccount: "1", accountsFrom: "global" };

  it("guesses Accept and Prod from the account names", () => {
    expect(guessEnvs(hubl, 1)).toEqual({ accept: null, prod: 2 });
    expect(guessEnvs(react, 1)).toEqual({ accept: 4, prod: 5 });
    const client = { ...hubl, folder: "conclusion-corporate-com", accounts: [{ name: "sandbox", id: 1 }, { name: "conclusion", id: 3 }], defaultAccount: "conclusion" };
    expect(guessEnvs(client, 1)).toEqual({ accept: null, prod: 3 });
    expect(guessEnvs({ ...hubl, accounts: [{ name: "sandbox", id: 1 }] }, 1)).toEqual({ accept: null, prod: null });
  });

  it("finds the script for an environment's account, never the deleting ones", () => {
    expect(scriptFor(hubl, "watch", 1, actionsOf(hubl, "MacIntel"))?.script).toBe("watch-sandbox");
    expect(scriptFor(hubl, "watch", 2, actionsOf(hubl, "MacIntel"))?.script).toBe("watch-live");
    expect(scriptFor(hubl, "upload", 1, actionsOf(hubl, "MacIntel"))).toBeNull();
    expect(scriptFor(hubl, "watch", null)).toBeNull();
  });

  it("picks the client's own domain over HubSpot's", () => {
    const domains = [
      { domain: "26940024.hs-sites-eu1.com", primary: false },
      { domain: "files.acme.com", primary: false },
      { domain: "www.acme.com", primary: true },
    ];
    expect(pickDomain(domains, "acme-website", 26940024, "app-eu1.hubspot.com")).toBe("www.acme.com");
    expect(pickDomain([{ domain: "1.hs-sites-eu1.com", primary: true }], "x", 1, null)).toBe("1.hs-sites-eu1.com");
    expect(pickDomain([], "x", 145818607, "app-eu1.hubspot.com")).toBe("145818607.hs-sites-eu1.com");
    expect(pickDomain([], "x", 42, "app.hubspot.com")).toBe("42.hs-sites.com");
  });
});
