import { describe, expect, it, vi } from "vitest";
import source from "../../src-tauri/src/browser_passkey_page.js?raw";

/**
 * The passkey stand-in (src-tauri/src/browser_passkey_page.js) runs in every browser tab and in
 * Slack, Gmail, Calendar, Meet, HubSpot and Keeper. While no password manager is on, the page must
 * keep WebKit's own navigator.credentials (Google's own sign-in in Gmail), synchronously.
 */
function load(state: "on" | "off" | "unknown" | null) {
  const document = new EventTarget();
  const ownGet = vi.fn(() => Promise.resolve("own credential"));
  const ownAvailable = vi.fn(() => Promise.resolve(false));
  class CredentialsContainer {}
  Object.defineProperty(CredentialsContainer.prototype, "get", { value: ownGet, configurable: true, writable: true });
  class PublicKeyCredential {
    static isConditionalMediationAvailable = ownAvailable;
  }
  const navigator = { credentials: new CredentialsContainer() };
  const window = { navigator, PublicKeyCredential } as Record<string, unknown>;
  const asked: Record<string, unknown>[] = [];
  // Stands in for the fill script (its own world): answers "state" within the dispatch.
  document.addEventListener("forgor-passkey", (e) => {
    const m = JSON.parse((e as CustomEvent<string>).detail);
    asked.push(m);
    if (m.op === "state" && state) document.dispatchEvent(new CustomEvent("forgor-passkey-reply", { detail: JSON.stringify({ id: m.id, state }) }));
  });
  const run = new Function("window", "document", "navigator", "CredentialsContainer", "PublicKeyCredential", "AuthenticatorAssertionResponse", "location", source);
  run(window, document, navigator, CredentialsContainer, PublicKeyCredential, class {}, { hostname: "accounts.google.com" });
  const credentials = navigator.credentials as unknown as { get: (o: unknown) => Promise<unknown> };
  return { credentials, PublicKeyCredential: PublicKeyCredential as unknown as { isConditionalMediationAvailable: () => Promise<boolean> }, ownGet, ownAvailable, asked };
}

const request = { publicKey: { challenge: new Uint8Array([1, 2, 3]), rpId: "google.com" } };

describe("passkey stand-in", () => {
  it("leaves the page WebKit's own while password managers are off", async () => {
    const page = load("off");
    const result = page.credentials.get(request);
    // At once, in the same task (the click that asked still counts).
    expect(page.ownGet).toHaveBeenCalledTimes(1);
    expect(await result).toBe("own credential");
    expect(await page.PublicKeyCredential.isConditionalMediationAvailable()).toBe(false);
    expect(page.ownAvailable).toHaveBeenCalledTimes(1);
    expect(page.asked.filter((m) => m.op === "get")).toHaveLength(0);
  });

  it("hands the request to Forgor's popup while one is on", async () => {
    const page = load("on");
    void page.credentials.get(request);
    expect(page.ownGet).not.toHaveBeenCalled();
    expect(page.asked.find((m) => m.op === "get")).toMatchObject({ rpId: "google.com", conditional: false });
    expect(await page.PublicKeyCredential.isConditionalMediationAvailable()).toBe(true);
  });

  it("asks the popup when the state isn't known yet", () => {
    for (const state of ["unknown", null] as const) {
      const page = load(state);
      void page.credentials.get(request);
      expect(page.ownGet).not.toHaveBeenCalled();
      expect(page.asked.some((m) => m.op === "get")).toBe(true);
    }
  });

  it("passes requests without a passkey straight on", () => {
    const page = load("on");
    void page.credentials.get({ password: true });
    expect(page.ownGet).toHaveBeenCalledTimes(1);
  });
});
