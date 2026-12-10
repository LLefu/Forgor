// Passkeys from Forgor's password managers (browser_fill.rs). Runs in the page's own world, in the
// top frame, before the page's scripts: stands in for navigator.credentials.get and hands a
// passkey request to Forgor's fill script (its own world) through a DOM event. The person picks a
// passkey there (a real click) and Rust signs for the site WebKit says this is, so a page that
// fakes the event gets nothing it couldn't ask navigator.credentials for itself. Without a
// matching passkey the browser's own get runs as before.
(() => {
  const creds = window.navigator && navigator.credentials;
  if (!creds || !window.PublicKeyCredential || window.__forgorPasskeys) return;
  Object.defineProperty(window, "__forgorPasskeys", { value: true });
  const own = CredentialsContainer.prototype.get;
  const b64 = (data) => {
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  };
  const unb64 = (s) => {
    const t = s.replace(/-/g, "+").replace(/_/g, "/");
    const bin = atob(t + "===".slice((t.length + 3) % 4));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out.buffer;
  };
  const props = (target, values) => {
    for (const [k, v] of Object.entries(values)) Object.defineProperty(target, k, { value: v, enumerable: typeof v !== "function", configurable: true });
    return target;
  };
  // A PublicKeyCredential as the browser's own get would give it.
  function credential(m) {
    const response = props(Object.create(AuthenticatorAssertionResponse.prototype), {
      clientDataJSON: unb64(m.clientDataJSON),
      authenticatorData: unb64(m.authenticatorData),
      signature: unb64(m.signature),
      userHandle: m.userHandle ? unb64(m.userHandle) : null,
    });
    const json = {
      id: m.id,
      rawId: m.id,
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: { clientDataJSON: m.clientDataJSON, authenticatorData: m.authenticatorData, signature: m.signature, userHandle: m.userHandle || null },
    };
    return props(Object.create(PublicKeyCredential.prototype), {
      id: m.id,
      rawId: unb64(m.id),
      type: "public-key",
      authenticatorAttachment: "platform",
      response,
      getClientExtensionResults: () => ({}),
      toJSON: () => json,
    });
  }

  let next = 0;
  const waiting = new Map();
  // Requests Forgor's fill script took on (it answers within a moment, or the browser's own get runs).
  const held = new Set();
  document.addEventListener("forgor-passkey-reply", (e) => {
    let m;
    try {
      m = JSON.parse(e.detail);
    } catch {
      return;
    }
    const done = waiting.get(m && m.id);
    if (!done) return;
    if (m.held) return void held.add(m.id);
    waiting.delete(m.id);
    held.delete(m.id);
    done(m);
  });
  const send = (m) => document.dispatchEvent(new CustomEvent("forgor-passkey", { detail: JSON.stringify(m) }));

  function get(options) {
    const pk = options && options.publicKey;
    if (!pk || !pk.challenge) return own.call(this, options);
    const signal = options.signal;
    if (signal && signal.aborted) return Promise.reject(signal.reason || new DOMException("The operation was aborted.", "AbortError"));
    const id = `${Date.now()}-${++next}`;
    const self = this;
    return new Promise((resolve, reject) => {
      waiting.set(id, (m) => {
        if (m.fallback) return own.call(self, options).then(resolve, reject);
        if (m.error || !m.assertion) return reject(new DOMException(m.error || "No passkey.", "NotAllowedError"));
        try {
          resolve(credential(m.assertion));
        } catch (err) {
          reject(err);
        }
      });
      if (signal)
        signal.addEventListener("abort", () => {
          if (!waiting.delete(id)) return;
          send({ id, op: "abort" });
          reject(signal.reason || new DOMException("The operation was aborted.", "AbortError"));
        });
      let challenge, allow;
      try {
        challenge = b64(pk.challenge);
        allow = (pk.allowCredentials || []).map((c) => b64(c.id));
      } catch {
        waiting.delete(id);
        return own.call(self, options).then(resolve, reject);
      }
      setTimeout(() => {
        const done = waiting.get(id);
        if (done && !held.has(id)) {
          waiting.delete(id);
          done({ fallback: true });
        }
      }, 3000);
      send({ id, op: "get", conditional: options.mediation === "conditional", rpId: pk.rpId || location.hostname, challenge, allow });
    });
  }
  Object.defineProperty(CredentialsContainer.prototype, "get", { value: get, configurable: true, writable: true });
  // Sites offer passkeys in their sign-in field's autofill only when this says so.
  Object.defineProperty(PublicKeyCredential, "isConditionalMediationAvailable", { value: () => Promise.resolve(true), configurable: true, writable: true });
})();
