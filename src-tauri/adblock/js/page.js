// Bundled by scripts/adblock.mjs and put into a browser tab's page (by
// src-tauri/src/adblock.rs) when AdGuard's rules for that page have CSS:
// `css` as a constructed style sheet (no <style> element for the page's CSP to
// refuse or the page to remove), `extendedCss` with AdGuard's ExtendedCss.
import { ExtendedCss } from "@adguard/extended-css";

const toRules = (list) =>
  list
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => (s.at(-1) !== "}" ? `${s} {display:none!important;}` : s));

export function apply(css, extendedCss) {
  if (css.length) {
    try {
      const sheet = new CSSStyleSheet();
      for (const rule of toRules(css)) {
        try {
          sheet.insertRule(rule, sheet.cssRules.length);
        } catch {
          // One rule WebKit can't read doesn't stop the rest.
        }
      }
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    } catch {
      // Not in this document.
    }
  }
  if (extendedCss.length) {
    try {
      new ExtendedCss({ cssRules: toRules(extendedCss) }).apply();
    } catch {
      // A rule ExtendedCss can't read.
    }
  }
}
