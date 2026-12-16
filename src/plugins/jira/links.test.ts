import { describe, expect, it } from "vitest";
import { issueOfUrl } from "./links";

const SITES = ["https://acme.atlassian.net", "https://client.atlassian.net"];
const at = (href: string) => issueOfUrl(new URL(href), SITES);

describe("issueOfUrl", () => {
  it("reads the ticket from Jira's addresses", () => {
    expect(at("https://acme.atlassian.net/browse/CCD-50")).toEqual({ key: "CCD-50", site: "https://acme.atlassian.net" });
    expect(at("https://acme.atlassian.net/jira/browse/CCD-50?actionerId=712020%3A8c1&sourceType=assign")).toEqual({ key: "CCD-50", site: "https://acme.atlassian.net" });
    expect(at("https://client.atlassian.net/jira/software/c/projects/WEB/issues/WEB-12")).toEqual({ key: "WEB-12", site: "https://client.atlassian.net" });
    expect(at("https://acme.atlassian.net/jira/software/projects/CCD/boards/3?selectedIssue=CCD-7")).toEqual({ key: "CCD-7", site: "https://acme.atlassian.net" });
  });

  it("leaves other pages and sites alone", () => {
    expect(at("https://acme.atlassian.net/jira/software/projects/CCD/boards/3")).toBeNull();
    expect(at("https://acme.atlassian.net/wiki/spaces/X/pages/1")).toBeNull();
    expect(at("https://other.atlassian.net/browse/CCD-50")).toBeNull();
    expect(at("http://acme.atlassian.net/browse/CCD-50")).toBeNull();
    expect(at("https://acme.atlassian.net/browse/not-a-key")).toBeNull();
  });
});
