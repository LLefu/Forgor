import { describe, expect, it } from "vitest";
import { fallbackTitle, hostOf, mainDomain, shownAddress, siteName, stepZoom, toAddress } from "./address";

describe("toAddress (what the address bar's text means)", () => {
  const to = (t: string) => toAddress(t, "duckduckgo");
  const search = (q: string) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}`;

  it("keeps web addresses and adds https to what looks like one", () => {
    expect(to("https://forgor.app/docs?a=1#b")).toBe("https://forgor.app/docs?a=1#b");
    expect(to("http://example.com")).toBe("http://example.com/");
    expect(to(" forgor.app ")).toBe("https://forgor.app/");
    expect(to("docs.forgor.app/guide/start")).toBe("https://docs.forgor.app/guide/start");
    expect(to("example.com:8443/x")).toBe("https://example.com:8443/x");
  });

  it("uses http for this computer and IP addresses (dev servers)", () => {
    expect(to("localhost:3000")).toBe("http://localhost:3000/");
    expect(to("localhost")).toBe("http://localhost/");
    expect(to("127.0.0.1:5173/app")).toBe("http://127.0.0.1:5173/app");
    expect(to("192.168.1.10")).toBe("http://192.168.1.10/");
  });

  it("searches for everything else", () => {
    expect(to("forgor notes app")).toBe(search("forgor notes app"));
    expect(to("forgor")).toBe(search("forgor"));
    expect(to("what is 1.5 + 2")).toBe(search("what is 1.5 + 2"));
    expect(to("readme.m")).toBe(search("readme.m"));
    expect(to("3.14")).toBe(search("3.14"));
    expect(toAddress("cats", "google")).toBe("https://www.google.com/search?q=cats");
  });

  it("never loads other schemes: they're searched", () => {
    for (const t of ["javascript:alert(1)", "file:///etc/passwd", "tauri://localhost", "data:text/html,hi", "forgor-browser://do?id=find"]) expect(to(t)).toBe(search(t));
  });

  it("is nothing for empty text", () => {
    expect(to("   ")).toBeNull();
  });
});

describe("what's shown for an address", () => {
  it("drops https and a lone slash, keeps http", () => {
    expect(shownAddress("https://forgor.app/")).toBe("forgor.app");
    expect(shownAddress("https://forgor.app/docs/")).toBe("forgor.app/docs/");
    expect(shownAddress("http://localhost:3000/")).toBe("http://localhost:3000/");
    expect(shownAddress("")).toBe("");
  });

  it("names a tab by its site until the page has a title", () => {
    expect(fallbackTitle("https://www.forgor.app/docs")).toBe("forgor.app");
    expect(fallbackTitle("")).toBe("New tab");
    expect(hostOf("https://a.example.com:8443/x")).toBe("a.example.com:8443");
    expect(hostOf("nothing")).toBe("");
  });

  it("names a page's site for the work log, the same with and without www", () => {
    expect(siteName("https://www.GitHub.com/forgor/app?tab=1")).toBe("github.com");
    expect(siteName("https://github.com/")).toBe("github.com");
    expect(siteName("https://mail.google.com/mail/u/0/")).toBe("mail.google.com");
    expect(siteName("http://localhost:3000/x")).toBe("localhost:3000");
    // Not a web page: nothing to name.
    expect(siteName("")).toBe("");
    expect(siteName("about:blank")).toBe("");
    expect(siteName("file:///Users/me/secret.html")).toBe("");
  });
});

describe("stepZoom", () => {
  it("goes to the next level and stops at the ends", () => {
    expect(stepZoom(1, 1)).toBe(1.1);
    expect(stepZoom(1, -1)).toBe(0.9);
    expect(stepZoom(3, 1)).toBe(3);
    expect(stepZoom(0.5, -1)).toBe(0.5);
    // From a level that isn't on the list (saved by an older version): the nearest one's neighbour.
    expect(stepZoom(1.2, 1)).toBe(1.5);
  });
});

describe("mainDomain", () => {
  it("gives the domain logins are named after", () => {
    expect(mainDomain("https://start.exactonline.nl/docs/Menu.aspx")).toBe("exactonline.nl");
    expect(mainDomain("https://www.paypal.com/")).toBe("paypal.com");
    expect(mainDomain("https://login.exact.com/")).toBe("exact.com");
    expect(mainDomain("https://www.bbc.co.uk/news")).toBe("bbc.co.uk");
    expect(mainDomain("https://shop.example.com.au/")).toBe("example.com.au");
    expect(mainDomain("http://localhost:8080/qbittorrent")).toBe("localhost");
    expect(mainDomain("http://192.168.1.10:8080/")).toBe("192.168.1.10");
    expect(mainDomain("")).toBe("");
    expect(mainDomain("about:blank")).toBe("");
  });
});
