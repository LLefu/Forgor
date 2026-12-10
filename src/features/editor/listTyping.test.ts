import { describe, expect, it } from "vitest";
import { Schema, type Node } from "@milkdown/kit/prose/model";
import { EditorState, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import { listBackspace } from "./listKeys";
import { typingShortcut } from "./typing";

// The node types Milkdown/Crepe (+ GFM and our toggle) use, as far as these commands care.
const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    blockquote: { group: "block", content: "block+" },
    code_block: { group: "block", content: "text*", code: true },
    heading: { group: "block", content: "text*", attrs: { level: { default: 1 } } },
    bullet_list: { group: "block", content: "list_item+" },
    ordered_list: { group: "block", content: "list_item+" },
    list_item: { content: "paragraph block*", defining: true, attrs: { listType: { default: "bullet" }, checked: { default: null }, label: { default: "•" }, spread: { default: true } } },
    toggle: { group: "block", content: "toggle_summary block*", defining: true, attrs: { open: { default: true } } },
    toggle_summary: { content: "text*", marks: "", defining: true },
    table: { group: "block", content: "cell+" },
    cell: { content: "paragraph" },
    text: {},
  },
});
const n = schema.nodes;
const p = (t = "") => n.paragraph.create(null, t ? schema.text(t) : null);
const li = (...c: Node[]) => n.list_item.create(null, c);
const todo = (...c: Node[]) => n.list_item.create({ checked: false }, c);
const ul = (...items: Node[]) => n.bullet_list.create(null, items);
const ol = (...items: Node[]) => n.ordered_list.create(null, items.map((i) => i.type.create({ ...i.attrs, listType: "ordered" }, i.content)));
const toggle = (title: string, ...c: Node[]) => n.toggle.create(null, [n.toggle_summary.create(null, title ? schema.text(title) : null), ...c]);
const doc = (...c: Node[]) => n.doc.create(null, c);

/** A state with the caret in the `index`th textblock (document order), `offset` characters in. */
function caret(d: Node, index: number, offset = 0): EditorState {
  let pos = -1;
  let i = 0;
  d.descendants((node, at) => {
    if (pos >= 0) return false;
    if (node.isTextblock) {
      if (i++ === index) pos = at + 1 + offset;
      return false;
    }
  });
  return EditorState.create({ doc: d, selection: TextSelection.create(d, pos) });
}

/** Where the caret is: the textblock's text with a "|" at the caret. */
function caretText(s: EditorState) {
  const { $from } = s.selection;
  const t = $from.parent.textContent;
  return `${t.slice(0, $from.parentOffset)}|${t.slice($from.parentOffset)}`;
}

const apply = (s: EditorState, tr: Transaction | null) => {
  expect(tr).not.toBeNull();
  return s.apply(tr!);
};

describe("Backspace in lists", () => {
  it("1st: an item becomes a plain line between the two halves of its list", () => {
    let s = caret(doc(ul(li(p("a")), li(p("b")), li(p("c")))), 1);
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(li(p("a"))), p("b"), ul(li(p("c")))))).toBe(true);
    expect(caretText(s)).toBe("|b");
  });

  it("2nd: the line joins the end of the line above, and the list is one again", () => {
    let s = caret(doc(ul(li(p("a")), li(p("b")), li(p("c")))), 1);
    s = apply(s, listBackspace(s));
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(li(p("ab")), li(p("c")))))).toBe(true);
    expect(caretText(s)).toBe("a|b");
  });

  it("2nd on an empty line deletes it, the caret goes to the end of the line above", () => {
    let s = caret(doc(ul(li(p("a")), li(p()))), 1);
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(li(p("a"))), p()))).toBe(true);
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(li(p("a")))))).toBe(true);
    expect(caretText(s)).toBe("a|");
  });

  it("the first item of a list after a paragraph becomes a line of its own (not merged into the paragraph)", () => {
    const s = caret(doc(p("x"), ul(li(p("a")), li(p("b")))), 1);
    expect(apply(s, listBackspace(s)).doc.eq(doc(p("x"), p("a"), ul(li(p("b")))))).toBe(true);
  });

  it("checkbox items: same, and the joined text goes before the todo marker of the line above", () => {
    let s = caret(doc(ul(todo(p("call ^t-abc1")), todo(p("mail")))), 1);
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(todo(p("call ^t-abc1"))), p("mail")))).toBe(true);
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(todo(p("callmail ^t-abc1")))))).toBe(true);
    expect(caretText(s)).toBe("call|mail ^t-abc1");
  });

  it("a checkbox item keeps its marker as text", () => {
    const s = caret(doc(ul(todo(p("call ^t-abc1")))), 0);
    expect(apply(s, listBackspace(s)).doc.eq(doc(p("call ^t-abc1")))).toBe(true);
  });

  it("numbered items too", () => {
    const s = caret(doc(ol(li(p("a")), li(p("b")))), 1);
    const out = apply(s, listBackspace(s)).doc;
    expect(out.childCount).toBe(2);
    expect(out.child(0).type.name).toBe("ordered_list");
    expect(out.child(1).eq(p("b"))).toBe(true);
  });

  it("a nested item becomes a line under its parent item", () => {
    let s = caret(doc(ul(li(p("a"), ul(li(p("b")), li(p("c")))))), 1);
    s = apply(s, listBackspace(s));
    expect(s.doc.eq(doc(ul(li(p("a"), p("b"), ul(li(p("c")))))))).toBe(true);
  });

  it("an item's own nested items stay with its text", () => {
    const s = caret(doc(ul(li(p("a"), ul(li(p("b")))))), 0);
    expect(apply(s, listBackspace(s)).doc.eq(doc(p("a"), ul(li(p("b")))))).toBe(true);
  });

  it("leaves everything else to the editor", () => {
    for (const [d, i, off] of [
      [doc(ul(li(p("a")))), 0, 1], // not at the start
      [doc(p("a"), p("b")), 1, 0], // no list above
      [doc(ul(li(p("a"), p("b")))), 1, 0], // second line inside an item: joins the item's line as before
      [doc(n.code_block.create(null, schema.text("x")), p("b")), 1, 0],
    ] as [Node, number, number][]) {
      expect(listBackspace(caret(d, i, off))).toBeNull();
    }
  });
});

describe("Notion typing", () => {
  /** Type `prefix` at the start of the `index`th textblock and press space. */
  const typeIn = (d: Node, index: number, prefix: string) => {
    let s = caret(d, index);
    s = s.apply(s.tr.insertText(prefix));
    return { s, tr: typingShortcut(s) };
  };

  it('"[] " and "[ ] " make a checkbox item of a line, keeping its text', () => {
    for (const prefix of ["[]", "[ ]"]) {
      const { s, tr } = typeIn(doc(p("call Jan")), 0, prefix);
      const out = apply(s, tr);
      expect(out.doc.eq(doc(ul(todo(p("call Jan")))))).toBe(true);
      expect(caretText(out)).toBe("|call Jan");
    }
  });

  it("existing ones still work: quote and toggle; plain \"- \" is left to Milkdown", () => {
    expect(apply(typeIn(doc(p("x")), 0, '"').s, typeIn(doc(p("x")), 0, '"').tr).doc.eq(doc(n.blockquote.create(null, p("x"))))).toBe(true);
    const t = typeIn(doc(p("x")), 0, ">");
    expect(apply(t.s, t.tr).doc.eq(doc(toggle("x", p())))).toBe(true);
    expect(typeIn(doc(p("x")), 0, "-").tr).toBeNull();
  });

  it("turns a bullet into a checkbox item, toggle or quote, and back", () => {
    let t = typeIn(doc(ul(li(p("a")), li(p("b")))), 1, "[]");
    expect(apply(t.s, t.tr).doc.eq(doc(ul(li(p("a")), todo(p("b")))))).toBe(true);
    t = typeIn(doc(ul(li(p("a")), li(p("b")))), 1, ">");
    expect(apply(t.s, t.tr).doc.eq(doc(ul(li(p("a"))), toggle("b", p())))).toBe(true);
    t = typeIn(doc(ul(todo(p("a")))), 0, "-");
    expect(apply(t.s, t.tr).doc.eq(doc(ul(li(p("a")))))).toBe(true);
    t = typeIn(doc(ol(li(p("a")))), 0, "-");
    expect(apply(t.s, t.tr).doc.eq(doc(ul(li(p("a")))))).toBe(true);
  });

  it("turns a toggle's title into a bullet or checkbox item, its content following", () => {
    let t = typeIn(doc(toggle("title", p("inside"))), 0, "-");
    let out = apply(t.s, t.tr);
    expect(out.doc.eq(doc(ul(li(p("title"), p("inside")))))).toBe(true);
    expect(caretText(out)).toBe("|title");
    t = typeIn(doc(toggle("title", p("inside"))), 0, "[ ]");
    out = apply(t.s, t.tr);
    expect(out.doc.eq(doc(ul(todo(p("title"), p("inside")))))).toBe(true);
  });

  it("is one undo step (one transaction that starts a new history event)", () => {
    const t = typeIn(doc(ul(li(p("a")))), 0, "[]");
    expect(t.tr!.getMeta("addToHistory")).not.toBe(false);
    expect(t.tr!.steps.length).toBeGreaterThan(1);
  });

  it("typing the kind it already is just types the space", () => {
    expect(typeIn(doc(ul(li(p("a")))), 0, "-").tr).toBeNull();
    expect(typeIn(doc(ul(todo(p("a")))), 0, "[]").tr).toBeNull();
    expect(typeIn(doc(toggle("t")), 0, ">").tr).toBeNull();
  });

  it("leaves a checkbox linked to a todo alone, and places a block can't go", () => {
    expect(typeIn(doc(ul(todo(p("a ^t-abc1")))), 0, "-").tr).toBeNull();
    expect(typeIn(doc(ul(todo(p("a ^t-abc1")))), 0, ">").tr).toBeNull();
    expect(typeIn(doc(n.table.create(null, n.cell.create(null, p("a"))), p()), 0, "[]").tr).toBeNull();
  });

  it("only at the start of the line", () => {
    const s0 = caret(doc(p("x")), 0, 1);
    const s = s0.apply(s0.tr.insertText("[]"));
    expect(typingShortcut(s)).toBeNull();
  });
});
