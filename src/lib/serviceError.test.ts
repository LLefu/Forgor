import { afterEach, describe, expect, it, vi } from "vitest";
import { readableError, readableServiceError, serviceMessage, withReadableErrors } from "./serviceError";

const JIRA_OOPS = `<!DOCTYPE html><html lang="en"><head><title>Oops - an error has occurred</title></head><body><div>Something went wrong</div></body></html>`;

afterEach(() => vi.restoreAllMocks());

describe("serviceMessage", () => {
  it("reads each service's JSON", () => {
    expect(serviceMessage(`{"errorMessages":["Issue does not exist"],"errors":{}}`)).toBe("Issue does not exist");
    expect(serviceMessage(`{"errorMessages":[],"errors":{"summary":"Summary is required"}}`)).toBe("Summary is required");
    expect(serviceMessage(`{"type":"error","error":{"message":"Bad request","detail":"Title too long"}}`)).toBe("Bad request Title too long");
    expect(serviceMessage(`{"error":{"code":403,"message":"Insufficient Permission"}}`)).toBe("Insufficient Permission");
    expect(serviceMessage(`{"status":"error","message":"Unable to find model with id 5","category":"OBJECT_NOT_FOUND"}`)).toBe("Unable to find model with id 5");
  });

  it("never an HTML page or a long text", () => {
    expect(serviceMessage(JIRA_OOPS)).toBeNull();
    expect(serviceMessage("x".repeat(400))).toBeNull();
    expect(serviceMessage(`{"message":"${"y".repeat(400)}"}`)).toBeNull();
    expect(serviceMessage("")).toBeNull();
  });

  it("a short plain line is fine (Google's reason after the status)", () => {
    expect(serviceMessage("Backend Error")).toBe("Backend Error");
  });
});

describe("readableError", () => {
  it("one sentence per status", () => {
    expect(readableError("Jira", 503, JIRA_OOPS)).toBe("Jira is having server trouble (503). Try again in a moment.");
    expect(readableError("Jira", 502)).toContain("server trouble (502)");
    expect(readableError("Bitbucket", 504)).toContain("server trouble (504)");
    expect(readableError("Jira", 401)).toContain("didn't accept your sign-in (401)");
    expect(readableError("HubSpot", 403)).toContain("(403)");
    expect(readableError("Jira", 404)).toBe("Not found in Jira (404): deleted, or you have no access.");
    expect(readableError("Gmail", 429)).toBe("Gmail is limiting requests right now (429). Try again in a minute.");
    expect(readableError("Jira", 418)).toBe("Jira answered with an error (418).");
  });

  it("adds the service's own short message", () => {
    expect(readableError("Jira", 400, `{"errorMessages":["Field 'x' does not exist"]}`)).toBe("Jira refused this (400). Field 'x' does not exist.");
    expect(readableError("Bitbucket", 409, `{"error":{"message":"The pull request changed."}}`)).toBe("Bitbucket couldn't do this right now (409). The pull request changed.");
  });
});

describe("readableServiceError", () => {
  it("turns Rust's raw answers into a sentence and logs the page", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readableServiceError(`Jira answered 503: ${JIRA_OOPS}`)).toBe("Jira is having server trouble (503). Try again in a moment.");
    expect(warn).toHaveBeenCalledWith("Jira answered 503:", JIRA_OOPS);
  });

  it("network failures", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readableServiceError("Couldn't reach Bitbucket: error sending request for url (https://api.bitbucket.org/2.0/user)")).toBe(
      "Couldn't reach Bitbucket. Check your internet connection and try again.",
    );
    expect(warn).toHaveBeenCalled();
  });

  it("names the service the caller knows (Calendar goes through Gmail's code)", () => {
    expect(readableServiceError("Gmail answered 500: Backend Error", "Google Calendar", { log: false })).toBe("Google Calendar is having server trouble (500). Try again in a moment.");
  });

  it("leaves other errors alone, prefixes included", () => {
    expect(readableServiceError("signed-out: a@b.nl isn't signed in to Gmail Forgor.")).toBe("signed-out: a@b.nl isn't signed in to Gmail Forgor.");
    expect(readableServiceError(new Error("Not found in Jira (deleted, or no access)."))).toBe("Not found in Jira (deleted, or no access).");
  });

  it("an HTML page that came some other way", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(readableServiceError(`hs api /x: ${JIRA_OOPS}`, "HubSpot")).toBe("HubSpot answered with an error page. Try again in a moment.");
  });
});

describe("withReadableErrors", () => {
  it("rethrows readable, or the error as it was", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(withReadableErrors(() => Promise.reject(`Jira answered 502: ${JIRA_OOPS}`))).rejects.toBe("Jira is having server trouble (502). Try again in a moment.");
    const own = new Error("Enter your email");
    await expect(withReadableErrors(() => Promise.reject(own), "Jira")).rejects.toBe(own);
    await expect(withReadableErrors(() => Promise.resolve(3))).resolves.toBe(3);
  });
});
