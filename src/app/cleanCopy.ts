import { useEffect } from "react";
import { onAllWindows } from "./allWindows";

/**
 * Copying text from Forgor's pages in dark mode: WebKit puts the text's computed colors in the
 * clipboard's HTML (light text), so pasted into a light document (Docs, Word, a mail) it was
 * white on white. Then the copy carries the selection's own HTML instead, without styles or
 * classes: headings, bold, links and lists stay, colors and fonts don't. Light mode is left to
 * the browser. Editors are left alone: ProseMirror (notes, Jira's editor) writes its own clean
 * HTML and calls preventDefault; inputs copy plain text.
 */

/** Parts of the page that mean nothing in a pasted document. */
const DROP = "svg, button, input, textarea, select, script, style, template, [aria-hidden='true']";
/** Attributes a pasted document can use; everything else (class, style, data-*, ids) goes. */
const KEEP = new Set(["href", "src", "alt", "title", "colspan", "rowspan", "start"]);

/** The selection's HTML, cleaned (see above). */
export function cleanSelectionHtml(fragment: DocumentFragment, doc: Document): string {
  const box = doc.createElement("div");
  box.append(fragment);
  box.querySelectorAll(DROP).forEach((el) => el.remove());
  for (const el of box.querySelectorAll("*")) for (const a of [...el.attributes]) if (!KEEP.has(a.name)) el.removeAttribute(a.name);
  // Only links and pictures another app can open (not forgor://, the asset protocol or "#").
  for (const a of box.querySelectorAll("a")) if (!/^(https?:|mailto:)/i.test(a.getAttribute("href") ?? "")) a.removeAttribute("href");
  for (const img of box.querySelectorAll("img")) if (!/^https:/i.test(img.getAttribute("src") ?? "")) img.remove();
  return box.innerHTML;
}

const isDocument = (n: unknown): n is Document => !!n && (n as Node).nodeType === 9;
const isNode = (n: unknown): n is Node => !!n && typeof (n as Node).nodeType === "number";

function onCopy(e: ClipboardEvent) {
  if (e.defaultPrevented || !e.clipboardData) return;
  // Every window has its own document (app/windows.tsx); the theme class is copied onto each.
  const doc = isDocument(e.target) ? e.target : isNode(e.target) ? e.target.ownerDocument : null;
  if (!doc || !doc.documentElement.classList.contains("dark")) return;
  const sel = doc.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const start = sel.anchorNode?.nodeType === 1 ? (sel.anchorNode as Element) : sel.anchorNode?.parentElement;
  if (!start || start.closest("[contenteditable=''], [contenteditable='true'], input, textarea")) return;
  const html = Array.from({ length: sel.rangeCount }, (_, i) => cleanSelectionHtml(sel.getRangeAt(i).cloneContents(), doc)).join("");
  e.clipboardData.setData("text/html", html);
  e.clipboardData.setData("text/plain", sel.toString());
  e.preventDefault();
}

/** Mount once (Shell): every Forgor window. */
export function useCleanCopy() {
  useEffect(() => onAllWindows("copy", onCopy), []);
}
