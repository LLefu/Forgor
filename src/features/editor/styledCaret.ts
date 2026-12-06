import { Plugin, PluginKey, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";

/**
 * A caret that shows the style you're about to type in: slanted for italic,
 * thicker for bold, with a line under it for underline and through it for
 * strikethrough (Word slants its caret the same way). CSS can only recolor
 * the browser's own caret, so it's hidden (`caret-color: transparent`, class
 * `styled-caret` on the editor's parent: ProseMirror rewrites the editor's own class on every update) and this one is drawn at the cursor instead.
 *
 * Only for an empty text selection in the editor itself: a range, a selected
 * block, a code block (CodeMirror, its own caret) or an input inside the note
 * keep the native caret, and so does IME composition (the browser draws the
 * candidate underline there).
 */

export type CaretStyle = { italic: boolean; bold: boolean; underline: boolean; strike: boolean };

const MARKS: Record<keyof CaretStyle, string[]> = {
  italic: ["emphasis", "em", "italic"],
  bold: ["strong", "bold"],
  underline: ["underline"],
  strike: ["strike_through", "strikethrough", "strike"],
};

/** The marks the next typed character gets. Exported for tests. */
export function caretStyle(state: EditorState): CaretStyle | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty || sel.$from.parent.type.spec.code) return null;
  const names = new Set((state.storedMarks ?? sel.$from.marks()).map((m) => m.type.name));
  const has = (k: keyof CaretStyle) => MARKS[k].some((n) => names.has(n));
  return { italic: has("italic"), bold: has("bold"), underline: has("underline"), strike: has("strike") };
}

class CaretView {
  private el: HTMLDivElement;
  private host: HTMLElement;
  private resize: ResizeObserver;
  private last = "";

  constructor(private view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.host = view.dom.parentElement ?? view.dom;
    if (doc.defaultView?.getComputedStyle(this.host).position === "static") this.host.style.position = "relative";
    this.el = doc.createElement("div");
    this.el.className = "note-caret";
    this.el.setAttribute("aria-hidden", "true");
    this.host.appendChild(this.el);
    this.host.classList.add("styled-caret");
    this.resize = new ResizeObserver(() => this.draw());
    this.resize.observe(view.dom);
    view.dom.addEventListener("focus", this.draw);
    view.dom.addEventListener("blur", this.draw);
    view.dom.addEventListener("compositionstart", this.draw);
    view.dom.addEventListener("compositionend", this.drawSoon);
    doc.addEventListener("selectionchange", this.draw);
    this.draw();
  }

  update() {
    this.draw();
  }

  private drawSoon = () => requestAnimationFrame(() => this.draw());

  private hide() {
    this.el.style.display = "none";
    this.last = "";
  }

  draw = () => {
    const { view, el } = this;
    const doc = view.dom.ownerDocument;
    const composing = view.composing;
    this.host.classList.toggle("styled-caret", !composing);
    const style = caretStyle(view.state);
    // Focus on the editor itself: not in a code block's CodeMirror or an input inside the note.
    if (!style || composing || doc.activeElement !== view.dom || !view.editable) return this.hide();
    let coords: { left: number; top: number; bottom: number };
    try {
      coords = view.coordsAtPos(view.state.selection.head);
    } catch {
      return this.hide();
    }
    const box = this.host.getBoundingClientRect();
    const left = coords.left - box.left + this.host.scrollLeft;
    const top = coords.top - box.top + this.host.scrollTop;
    const height = Math.max(coords.bottom - coords.top, 8);
    const key = `${left}|${top}|${height}|${style.italic}|${style.bold}|${style.underline}|${style.strike}`;
    el.style.display = "";
    if (key === this.last) return;
    this.last = key;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.height = `${height}px`;
    el.classList.toggle("is-italic", style.italic);
    el.classList.toggle("is-bold", style.bold);
    el.classList.toggle("is-underline", style.underline);
    el.classList.toggle("is-strike", style.strike);
    // Moving or changing style shows it solid again before blinking, like the native one.
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "";
  };

  destroy() {
    const doc = this.view.dom.ownerDocument;
    this.resize.disconnect();
    this.view.dom.removeEventListener("focus", this.draw);
    this.view.dom.removeEventListener("blur", this.draw);
    this.view.dom.removeEventListener("compositionstart", this.draw);
    this.view.dom.removeEventListener("compositionend", this.drawSoon);
    doc.removeEventListener("selectionchange", this.draw);
    this.host.classList.remove("styled-caret");
    this.el.remove();
  }
}

export const styledCaret = $prose(
  () =>
    new Plugin({
      key: new PluginKey("styledCaret"),
      view: (view) => new CaretView(view),
    }),
);
