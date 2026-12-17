// Forgor's fill popup in a browser tab or another child webview with sign-ins (browser_fill.rs).
// Runs in its own content world, like an extension's content script: the page's scripts share the
// DOM but not this script's variables, can't reach its channel (webkit.messageHandlers.forgorFill
// exists only here) and can't look into its closed shadow roots. Filling needs a real click or key
// press (isTrusted), so a page can't make it fill by itself; which logins a frame gets is decided
// in Rust from WebKit's origin.
(() => {
  if (window.__forgorFill) return;
  window.__forgorFill = true;
  const channel = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.forgorFill;
  if (!channel) return;
  // Whether a password manager is on (Rust says so with every answer; null until the first).
  // The passkey stand-in asks it synchronously: while off, the page keeps WebKit's own.
  let on = null;
  const ask = (m) =>
    channel
      .postMessage(JSON.stringify(m))
      .then((r) => {
        const answer = JSON.parse(r || "{}");
        if (typeof answer.on === "boolean") on = answer.on;
        return answer;
      })
      .catch(() => ({}));
  // Rust pushes the state when the plugin is switched (top frame).
  window.__forgorFillState = (value) => {
    on = !!value;
  };
  if (window.top === window) void ask({ kind: "state" });

  const USER = /user|e-?mail|login|account|identifier|benutzer|gebruiker|nutzer|correo|usuario/i;
  const CODE = /otp|totp|2fa|mfa|one.?time|verification|verify|security.?code|auth.?code|passcode|token|\bcode\b/i;
  // Names that only a one-time code field has, whatever its length says (Exact's "totpVerificationCode", no maxlength).
  const SURE_CODE = /totp|\botp|one.?time|2fa|mfa|authenticator|two.?(step|factor)|verification.?code|security.?code|auth(entication)?.?code|passcode/i;
  const SKIP = /search|zoek|suche|newsletter|subscribe|coupon|promo/i;
  const describe = (el) => [el.name, el.id, el.getAttribute("autocomplete"), el.placeholder, el.getAttribute("aria-label"), el.className].join(" ");
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 16 || r.height < 8) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && s.opacity !== "0";
  };
  const inputs = (scope) => [...scope.querySelectorAll("input")].filter((el) => !el.disabled && shown(el));
  const scopeOf = (el) => el.form || el.closest("form") || el.getRootNode() || document;
  const passwordsIn = (scope) => inputs(scope).filter((el) => el.type === "password");

  /** "user", "password", "code" or null. */
  function kindOf(el) {
    if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return null;
    const type = (el.type || "text").toLowerCase();
    const ac = (el.getAttribute("autocomplete") || "").toLowerCase();
    const text = describe(el);
    if (type === "password") return "password";
    if (!["text", "email", "tel", "number"].includes(type)) return null;
    if (SKIP.test(text) || ac === "off" && /search/i.test(text)) return null;
    if (ac.includes("one-time-code")) return "code";
    if (CODE.test(text) && !USER.test(text) && ((el.maxLength > 0 && el.maxLength <= 10) || el.inputMode === "numeric" || type === "tel" || type === "number")) return "code";
    if (SURE_CODE.test(text) && !USER.test(text) && !passwordsIn(scopeOf(el)).length) return "code";
    if (type === "number" || type === "tel") return null;
    if (ac.includes("username") || (ac.includes("email") && passwordsIn(scopeOf(el)).length)) return "user";
    const pw = passwordsIn(scopeOf(el));
    if (pw.length && USER.test(text)) return "user";
    // The field right before a password field (sites that name nothing).
    if (pw.length && pw[0].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING) {
      const before = inputs(scopeOf(el)).filter((x) => x.type !== "password" && x.type !== "hidden" && x.compareDocumentPosition(pw[0]) & Node.DOCUMENT_POSITION_FOLLOWING);
      if (before[before.length - 1] === el) return "user";
    }
    // A sign-in step that asks for the account first (Google, Microsoft…).
    if ((type === "email" || /user(name)?|login|identifier/i.test(`${el.name} ${el.id} ${ac}`)) && USER.test(text)) return "user";
    return null;
  }

  // ---------------------------------------------------------------- filling

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  function put(el, value) {
    if (!el || value == null) return;
    el.focus();
    setter.call(el, value);
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: value }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }
  function userFieldFor(scope, password) {
    const all = inputs(scope).filter((el) => kindOf(el) === "user");
    if (!password) return all[0];
    const before = all.filter((el) => el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING);
    return before[before.length - 1] || all[0];
  }
  // Set while filling moves the focus from field to field: those moves don't open the popup again.
  let filling = false;
  function fillLogin(field, kind, user, password) {
    const scope = scopeOf(field);
    const passwords = passwordsIn(scope);
    // A "new password" form with two fields is a sign-up or change: only the one picked.
    const target = kind === "password" ? field : passwords[0];
    const userField = kind === "user" ? field : userFieldFor(scope, target);
    const last = target || userField || field;
    filling = true;
    try {
      if (userField && user) put(userField, user);
      if (target) put(target, password);
      last.focus();
    } finally {
      filling = false;
    }
    // The field it ends in stays quiet until clicked again.
    dismissed = last;
  }

  // ---------------------------------------------------------------- the popup

  const host = document.createElement("forgor-fill");
  host.style.cssText = "all: initial !important; position: fixed !important; inset: 0 auto auto 0 !important; z-index: 2147483647 !important; display: block !important; width: 0 !important; height: 0 !important; overflow: visible !important;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
    :host { all: initial; }
    * { box-sizing: border-box; }
    .box { position: fixed; display: none; min-width: 280px; max-width: 380px; max-height: 320px; overflow: auto; padding: 4px;
      font: 13px/1.35 -apple-system, BlinkMacSystemFont, "Inter", system-ui, sans-serif; color: #1c1c1e; background: #fff;
      border-radius: 10px; box-shadow: 0 0 0 1px rgba(0,0,0,.08), 0 8px 28px rgba(0,0,0,.18); }
    .box.open { display: block; }
    .head { display: flex; align-items: center; gap: 6px; padding: 6px 8px 4px; font-size: 11px; font-weight: 500; color: #8a8a8e; }
    .head svg { width: 12px; height: 12px; color: #6d4aff; }
    .row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 6px 8px; border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; text-align: left; cursor: default; }
    .row.sel { background: rgba(109,74,255,.12); }
    .row:hover { background: rgba(0,0,0,.05); }
    .row.sel:hover { background: rgba(109,74,255,.16); }
    .badge { flex: none; display: flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 7px; background: rgba(109,74,255,.14); color: #6d4aff; font-weight: 600; font-size: 13px; }
    .text { min-width: 0; flex: 1; }
    .title, .user { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .title { font-weight: 500; }
    .user { font-size: 12px; color: #8a8a8e; }
    .note { padding: 6px 8px 8px; color: #8a8a8e; }
    .foot { border-top: 1px solid rgba(0,0,0,.07); margin-top: 4px; padding-top: 4px; }
    .foot .row { color: #6d4aff; font-size: 12px; padding: 5px 8px; }
    .busy { opacity: .55; }
    @media (prefers-color-scheme: dark) {
      .box { color: #f2f2f7; background: #2c2c2e; box-shadow: 0 0 0 1px rgba(255,255,255,.1), 0 8px 28px rgba(0,0,0,.5); }
      .row:hover { background: rgba(255,255,255,.07); }
      .row.sel { background: rgba(140,110,255,.25); }
      .badge { background: rgba(140,110,255,.25); color: #b9a6ff; }
      .head svg, .foot .row { color: #b9a6ff; }
      .foot { border-color: rgba(255,255,255,.1); }
    }
  </style><div class="box" role="listbox"></div>`;
  const box = root.querySelector(".box");
  const KEY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z"/><circle cx="16.5" cy="7.5" r=".5" fill="currentColor"/></svg>';

  let field = null; // the input the popup belongs to (null: a passkey request's own popup)
  let kind = null;
  let rows = []; // { type: "login" | "passkey", key, cred?, title, user, provider }
  let req = null; // the page's passkey request: { id, conditional, rpId, challenge, passkeys }
  let sel = -1;
  let busy = false;
  let dismissed = null; // closed with Esc / after filling: not again until clicked or refocused
  let asked = 0;
  let panel = false; // "Open Proton Pass": only a browser tab has the toolbar's panel

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };

  function place() {
    if (!box.classList.contains("open")) return;
    if (!field) {
      // A passkey request: at the top, in the middle, like the browser's own sheet.
      const width = Math.min(360, window.innerWidth - 16);
      box.style.width = `${width}px`;
      box.style.top = "12px";
      box.style.left = `${Math.max(8, (window.innerWidth - width) / 2)}px`;
      return;
    }
    if (!field.isConnected || !shown(field)) return close();
    const r = field.getBoundingClientRect();
    const width = Math.min(380, Math.max(280, r.width));
    const height = box.offsetHeight;
    const below = window.innerHeight - r.bottom;
    const top = below >= height + 8 || below >= r.top ? r.bottom + 4 : r.top - height - 4;
    const left = Math.max(4, Math.min(r.left, window.innerWidth - width - 4));
    box.style.width = `${width}px`;
    box.style.top = `${Math.max(4, top)}px`;
    box.style.left = `${left}px`;
  }

  function draw(state) {
    box.textContent = "";
    const head = el("div", "head");
    head.innerHTML = KEY;
    head.append(el("span", null, field ? rows[0]?.provider || "Proton Pass" : `Sign in to ${req ? req.rpId : "this site"} with a passkey`));
    box.append(head);
    if (state.note) box.append(el("div", "note", state.note));
    rows.forEach((row, i) => {
      const b = el("button", `row${i === sel ? " sel" : ""}${busy ? " busy" : ""}`);
      b.type = "button";
      b.setAttribute("role", "option");
      const badge = el("span", "badge", (row.title || row.user || "?").trim().charAt(0).toUpperCase());
      const text = el("span", "text");
      text.append(el("div", "title", row.type === "passkey" ? row.user || row.title : kind === "code" ? `Code for ${row.title}` : row.title || row.user));
      const sub = row.type === "passkey" ? `Passkey · ${row.title}` : kind !== "code" && row.user && row.user !== row.title ? row.user : "";
      if (sub) text.append(el("div", "user", sub));
      b.append(badge, text);
      b.addEventListener("click", (e) => e.isTrusted && pick(i));
      b.addEventListener("mousemove", () => {
        if (sel !== i) {
          sel = i;
          draw(state);
        }
      });
      box.append(b);
    });
    if (!field || panel) {
      const foot = el("div", "foot");
      const open = el("button", "row", field ? "Open Proton Pass" : "Cancel");
      open.type = "button";
      open.addEventListener("click", (e) => {
        if (!e.isTrusted) return;
        if (!field) return cancelPasskey();
        close();
        ask({ kind: "open" });
      });
      foot.append(open);
      box.append(foot);
    }
    box.classList.add("open");
    if (!host.isConnected) document.documentElement.append(host);
    place();
  }

  function close() {
    asked++; // a list still on its way doesn't open it again
    box.classList.remove("open");
    rows = [];
    sel = -1;
    busy = false;
  }

  async function open(input) {
    const k = kindOf(input);
    if (!k) return;
    field = input;
    kind = k;
    const mine = ++asked;
    const r = await ask({ kind: "list", codes: k === "code" });
    if (mine !== asked || field !== input || document.activeElement !== input && input.getRootNode().activeElement !== input) return;
    if (!r.on) return close();
    panel = r.panel === true;
    rows = (r.logins || []).map((l) => ({ type: "login", key: l.key, title: l.title, user: l.user, provider: l.provider }));
    // A sign-in page waiting for a passkey from the field's autofill: its passkeys first.
    if (req && req.conditional && k !== "code") rows = passkeyRows().concat(rows);
    sel = rows.length ? 0 : -1;
    if (r.error) return draw({ note: r.error });
    if (!rows.length && !r.error) {
      // Nothing for this site: no popup on code fields; on sign-in fields a short note.
      if (k === "code") return close();
      return draw({ note: `No logins for ${r.site}` });
    }
    draw({});
  }

  async function pick(i) {
    const row = rows[i];
    if (!row || busy) return;
    if (row.type === "passkey") return usePasskey(row);
    if (!field) return;
    busy = true;
    sel = i;
    draw({ note: kind === "code" ? "Getting the code…" : "Filling…" });
    const input = field;
    const k = kind;
    const r = await ask({ kind: k === "code" ? "code" : "fill", key: row.key });
    busy = false;
    if (r.error) return draw({ note: r.error });
    dismissed = input;
    close();
    if (k === "code") {
      filling = true;
      try {
        put(input, r.code);
      } finally {
        filling = false;
      }
    } else fillLogin(input, k, r.user, r.password);
  }

  // ---------------------------------------------------------------- passkeys

  const reply = (m) => document.dispatchEvent(new CustomEvent("forgor-passkey-reply", { detail: JSON.stringify(m) }));
  const passkeyRows = () => (req ? req.passkeys.map((p) => ({ type: "passkey", key: p.key, cred: p.cred, title: p.title, user: p.user, provider: p.provider })) : []);

  function cancelPasskey() {
    if (req) reply({ id: req.id, error: "The request was cancelled." });
    req = null;
    close();
  }

  async function usePasskey(row) {
    if (!req) return;
    const mine = req;
    busy = true;
    draw({ note: "Signing in…" });
    const r = await ask({ kind: "passkey", key: row.key, cred: row.cred, rpId: mine.rpId, challenge: mine.challenge });
    busy = false;
    if (req !== mine) return;
    if (r.error) return draw({ note: r.error });
    req = null;
    dismissed = field;
    close();
    // Apart from the request's id: the assertion has an `id` of its own (the credential's).
    reply({ id: mine.id, assertion: r.assertion });
  }

  // The page asked for a passkey (browser_passkey_page.js, the page's own world).
  document.addEventListener("forgor-passkey", async (e) => {
    let m;
    try {
      m = JSON.parse(e.detail);
    } catch {
      return;
    }
    if (!m || typeof m.id !== "string") return;
    // Answered within the page's dispatchEvent (synchronously), before anything is awaited.
    if (m.op === "state") return reply({ id: m.id, state: on === true ? "on" : on === false ? "off" : "unknown" });
    if (m.op === "abort") {
      if (req && req.id === m.id) {
        req = null;
        if (!field) close();
      }
      return;
    }
    if (m.op !== "get" || typeof m.rpId !== "string" || typeof m.challenge !== "string") return;
    reply({ id: m.id, held: true });
    const r = await ask({ kind: "passkeys", rpId: m.rpId, allow: Array.isArray(m.allow) ? m.allow.slice(0, 50) : [] });
    if (!r.on || !(r.passkeys || []).length) return reply({ id: m.id, fallback: true });
    // A newer request replaces an older one (sites stop the autofill one before asking with a button).
    if (req) reply({ id: req.id, error: "Replaced by another request." });
    req = { id: m.id, conditional: !!m.conditional, rpId: m.rpId, challenge: m.challenge, passkeys: r.passkeys };
    if (!req.conditional) {
      field = null;
      kind = null;
      rows = passkeyRows();
      sel = 0;
      draw({});
    } else if (field && box.classList.contains("open") && kind !== "code") {
      rows = passkeyRows().concat(rows.filter((x) => x.type !== "passkey"));
      sel = 0;
      draw({});
    }
  });

  // ---------------------------------------------------------------- events

  const target = (e) => {
    const t = e.composedPath ? e.composedPath()[0] : e.target;
    return t instanceof HTMLInputElement ? t : null;
  };
  document.addEventListener(
    "focusin",
    (e) => {
      const input = target(e);
      if (filling || !input || input === dismissed) return;
      if (req && !req.conditional && box.classList.contains("open")) return;
      dismissed = null;
      void open(input);
    },
    true,
  );
  document.addEventListener(
    "focusout",
    (e) => {
      if (!field || target(e) !== field) return;
      setTimeout(() => {
        if (!field) return;
        const active = field && (field.getRootNode().activeElement || document.activeElement);
        if (active !== field) close();
      }, 120);
    },
    true,
  );
  // A click on the field brings it back after Esc or a fill.
  document.addEventListener(
    "mousedown",
    (e) => {
      const input = target(e);
      if (!e.isTrusted || !input) return;
      if (input === dismissed || (input === field && !box.classList.contains("open"))) {
        dismissed = null;
        void open(input);
      }
    },
    true,
  );
  // Keys while the popup shows: ↑/↓ pick, Enter fills, Esc closes. Only real key presses.
  document.addEventListener(
    "keydown",
    (e) => {
      if (!e.isTrusted || !box.classList.contains("open") || (field && target(e) !== field)) return;
      if (e.key === "Escape") {
        if (!field) return cancelPasskey();
        dismissed = field;
        close();
      } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && rows.length) {
        sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length;
        draw({});
      } else if (e.key === "Enter" && sel >= 0 && rows.length) {
        void pick(sel);
      } else {
        if (field && (e.key.length === 1 || e.key === "Backspace")) close();
        return;
      }
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    true,
  );
  // Keeps the focus in the field while clicking in the popup.
  box.addEventListener("mousedown", (e) => e.preventDefault());
  window.addEventListener("scroll", place, true);
  window.addEventListener("resize", place);

  const start = () => {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement) void open(active);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
