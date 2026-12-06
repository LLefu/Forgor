//! Two-finger trackpad swipes inside child webviews. Their wheel events
//! never reach the main page, so each gets this script (same rules, numbers
//! and indicator as `src/app/swipeNav.ts`; colors fixed, the pages have no
//! Forgor tokens):
//! - T3 Code and Slack go back / forward in Forgor (`to_forgor`: the shortcut
//!   ids `back` / `forward`, through the channel their ⌘W uses).
//! - Gmail and the HubSpot tab are browsers: their own page history
//!   (`PAGE_HISTORY`; an open mail → the inbox), only when there is one.

/// Back / forward in Forgor; `send` is a JS statement that sends `id` ("back" or "forward").
pub fn to_forgor(send: &str) -> String {
    SCRIPT.replace("__CAN__", "true").replace("__SEND__", send)
}

/// Back / forward in the page's own history (WebKit's Navigation API says
/// whether there is one; without it, always).
pub fn page_history() -> String {
    SCRIPT
        .replace("__CAN__", r#"(!window.navigation || (id === "back" ? navigation.canGoBack : navigation.canGoForward))"#)
        .replace("__SEND__", r#"id === "back" ? history.back() : history.forward();"#)
}

const SCRIPT: &str = r##"
(() => {
  if (window.top !== window || !/Mac/.test(navigator.platform)) return;
  const DISTANCE = 140, GAP = 180, SIZE = 44, RING = 2 * Math.PI * 20;
  // After going somewhere, nothing starts again for COOLDOWN ms. Going back in
  // the page's history loads a new page, which starts this script again while
  // the same swipe (and its momentum) is still coming in: it went back several
  // pages. So a page that loads just after a swipe (noted in sessionStorage)
  // or any page in its first moments starts as "done": a pause first.
  const COOLDOWN = 700, KEY = "forgor:swipe-at";
  let mode = null, dx = 0, last = 0, el = null, hideTimer = 0, quietUntil = 0;
  const now = () => performance.now();
  try {
    const at = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - at < 2000) { mode = "done"; last = now(); }
  } catch (_) {}
  quietUntil = now() + 400;
  const can = (id) => { try { return __CAN__; } catch (_) { return true; } };
  const scrollsSideways = (node, d) => {
    for (; node && node.nodeType === 1; node = node.parentElement) {
      if (node.scrollWidth > node.clientWidth + 1) {
        const o = getComputedStyle(node).overflowX;
        if ((o === "auto" || o === "scroll") && (d < 0 ? node.scrollLeft > 0 : node.scrollLeft + node.clientWidth < node.scrollWidth - 1)) return true;
      }
    }
    return false;
  };
  const indicator = () => {
    if (el && el.isConnected) return el;
    el = document.createElement("div");
    el.setAttribute("aria-hidden", "true");
    el.style.cssText = "position:fixed;top:50%;width:44px;height:44px;margin-top:-22px;border-radius:9999px;pointer-events:none;z-index:2147483647;opacity:0;background:rgba(28,28,31,.92);color:#f4f4f5;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);box-shadow:0 0 0 1px rgba(255,255,255,.08),0 8px 24px -6px rgba(0,0,0,.45);transition:opacity 140ms ease,background-color 160ms ease,color 160ms ease,transform 160ms cubic-bezier(.2,.9,.3,1.4)";
    el.innerHTML = '<svg width="44" height="44" viewBox="0 0 44 44" fill="none" style="display:block"><circle cx="22" cy="22" r="20" stroke="currentColor" stroke-opacity=".12" stroke-width="2"/><circle data-ring cx="22" cy="22" r="20" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-dasharray="' + RING + '" stroke-dashoffset="' + RING + '" transform="rotate(-90 22 22)" style="transition:opacity 160ms"/><g data-arrow style="transition:transform 160ms cubic-bezier(.2,.9,.3,1.4)"><path d="M25 15l-7 7 7 7" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>';
    (document.body || document.documentElement).appendChild(el);
    return el;
  };
  const show = (progress) => {
    if (!progress) { if (el) el.style.opacity = "0"; return; }
    const a = indicator(), back = progress < 0, p = Math.abs(progress);
    const offset = (-SIZE + (1 - (1 - p) * (1 - p)) * (SIZE + 14)) + "px";
    a.style.left = back ? offset : "";
    a.style.right = back ? "" : offset;
    a.style.opacity = String(Math.min(1, p * 2));
    const ready = p > 0.85;
    a.style.background = ready ? "#f4f4f5" : "rgba(28,28,31,.92)";
    a.style.color = ready ? "#18181b" : "#f4f4f5";
    a.style.transform = (back ? "" : "scaleX(-1) ") + "scale(" + (ready ? 1.08 : 1) + ")";
    const ring = a.querySelector("[data-ring]");
    if (ring) { ring.setAttribute("stroke-dashoffset", String(RING * (1 - p))); ring.style.opacity = ready ? "0" : "1"; }
    const arrow = a.querySelector("[data-arrow]");
    if (arrow) arrow.style.transform = ready ? "translateX(-2px)" : "";
  };
  const go = (id) => { try { __SEND__ } catch (_) {} };
  window.addEventListener("wheel", (e) => {
    const t = now();
    if (t - last > GAP && t >= quietUntil) { mode = null; dx = 0; }
    else if (mode === null && t < quietUntil) mode = "done";
    last = t;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => show(0), GAP);
    if (mode === null) {
      if (Math.abs(e.deltaX) < 0.5 && Math.abs(e.deltaY) < 0.5) return;
      const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY) * 1.5;
      mode = !e.ctrlKey && !e.shiftKey && sideways && !scrollsSideways(e.target, e.deltaX) && can(e.deltaX < 0 ? "back" : "forward") ? "track" : "skip";
    }
    if (mode !== "track") return;
    dx += e.deltaX;
    // Turned around toward a side there's nothing on: stop at zero.
    if ((dx < 0 && !can("back")) || (dx > 0 && !can("forward"))) dx = 0;
    const progress = Math.max(-1, Math.min(1, dx / DISTANCE));
    if (Math.abs(progress) >= 1) {
      mode = "done";
      quietUntil = t + COOLDOWN;
      try { sessionStorage.setItem(KEY, String(Date.now())); } catch (_) {}
      show(0);
      go(progress < 0 ? "back" : "forward");
      return;
    }
    show(progress);
  }, { capture: true, passive: true });
})();
"##;
