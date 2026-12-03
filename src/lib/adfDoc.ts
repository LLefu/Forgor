import { Schema, type Mark as PmMark, type Node as PmNode, type NodeSpec, type MarkSpec } from "@milkdown/kit/prose/model";
import type { AdfNode } from "./jira";

/**
 * Jira's rich text (ADF) as a ProseMirror document and back, for editing
 * descriptions and comments the way Jira does (no markdown in between).
 * ADF is itself ProseMirror-shaped, so the common nodes map one to one; every
 * node and mark keeps its ADF attrs in one attr `a`, so nothing Jira sent is
 * dropped. What the editor can't edit (images, panels, tables, expands, status
 * lozenges…) becomes an atom (`adfBlock` / `adfInline`) holding the original
 * ADF node: it is shown as Jira shows it, can be moved or deleted, and is put
 * back unchanged on save.
 */

type Attrs = Record<string, unknown> | null;

const a = { a: { default: null } };
const cls = {
  p: "min-h-[1em]",
  ul: "list-disc space-y-0.5 pl-5",
  ol: "list-decimal space-y-0.5 pl-5",
  code: "overflow-x-auto rounded bg-muted p-2.5 font-mono text-[12px] leading-snug",
  quote: "border-l-2 pl-3 text-muted-foreground",
  mention: "rounded bg-primary/10 px-1 text-primary",
};
const HEADING = ["", "text-lg font-semibold", "text-base font-semibold", "text-sm font-semibold", "text-sm font-semibold", "text-sm font-semibold", "text-sm font-semibold"];

const level = (n: PmNode) => Math.min(Math.max(Number((n.attrs.a as Attrs)?.level) || 1, 1), 6);
/** An atom's ADF node, also read back from the clipboard (copy/paste inside the editor). */
const atomFromDom = (dom: HTMLElement | string) => {
  try {
    const node = JSON.parse((dom as HTMLElement).getAttribute("data-adf") ?? "") as AdfNode;
    return node && typeof node.type === "string" ? { a: node } : false;
  } catch {
    return false;
  }
};

const nodes: Record<string, NodeSpec> = {
  doc: { content: "block+" },
  paragraph: {
    attrs: a,
    content: "inline*",
    group: "block",
    parseDOM: [{ tag: "p" }],
    toDOM: () => ["p", { class: cls.p }, 0],
  },
  heading: {
    attrs: a,
    content: "inline*",
    group: "block",
    defining: true,
    parseDOM: [1, 2, 3, 4, 5, 6].map((l) => ({ tag: `h${l}`, getAttrs: () => ({ a: { level: l } }) })),
    toDOM: (n) => [`h${level(n)}`, { class: `mt-3 ${HEADING[level(n)]}` }, 0],
  },
  bulletList: {
    attrs: a,
    content: "listItem+",
    group: "block",
    parseDOM: [{ tag: "ul:not([data-task-list])" }],
    toDOM: () => ["ul", { class: cls.ul }, 0],
  },
  orderedList: {
    attrs: a,
    content: "listItem+",
    group: "block",
    parseDOM: [{ tag: "ol", getAttrs: (dom) => ({ a: { order: Number((dom as HTMLElement).getAttribute("start")) || 1 } }) }],
    toDOM: (n) => ["ol", { class: cls.ol, start: Number((n.attrs.a as Attrs)?.order) || 1 }, 0],
  },
  listItem: {
    attrs: a,
    content: "paragraph block*",
    defining: true,
    parseDOM: [{ tag: "li:not([data-task])" }],
    toDOM: () => ["li", 0],
  },
  taskList: {
    attrs: a,
    content: "(taskItem | taskList)+",
    group: "block",
    parseDOM: [{ tag: "ul[data-task-list]" }],
    toDOM: () => ["ul", { "data-task-list": "", class: "space-y-0.5" }, 0],
  },
  taskItem: {
    attrs: a,
    content: "inline*",
    defining: true,
    parseDOM: [{ tag: "li[data-task]", contentElement: "div", getAttrs: (dom) => ({ a: { state: (dom as HTMLElement).getAttribute("data-task") === "DONE" ? "DONE" : "TODO" } }) }],
    toDOM: (n) => {
      const done = (n.attrs.a as Attrs)?.state === "DONE";
      return [
        "li",
        { "data-task": done ? "DONE" : "TODO", class: "flex items-start gap-2" },
        ["input", { type: "checkbox", contenteditable: "false", class: "mt-1 cursor-pointer", ...(done ? { checked: "" } : {}) }],
        ["div", { class: "min-w-0 flex-1" }, 0],
      ];
    },
  },
  blockquote: {
    attrs: a,
    content: "block+",
    group: "block",
    defining: true,
    parseDOM: [{ tag: "blockquote" }],
    toDOM: () => ["blockquote", { class: cls.quote }, 0],
  },
  codeBlock: {
    attrs: a,
    content: "text*",
    marks: "",
    group: "block",
    code: true,
    defining: true,
    parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
    toDOM: () => ["pre", { class: cls.code }, ["code", 0]],
  },
  rule: {
    attrs: a,
    group: "block",
    parseDOM: [{ tag: "hr" }],
    toDOM: () => ["hr", { class: "my-3" }],
  },
  adfBlock: {
    attrs: a,
    group: "block",
    atom: true,
    selectable: true,
    draggable: true,
    parseDOM: [{ tag: "div[data-adf]", getAttrs: atomFromDom }],
    toDOM: (n) => ["div", { "data-adf": JSON.stringify(n.attrs.a) }],
  },
  text: { group: "inline" },
  hardBreak: {
    attrs: a,
    inline: true,
    group: "inline",
    selectable: false,
    parseDOM: [{ tag: "br" }],
    toDOM: () => ["br"],
  },
  mention: {
    attrs: a,
    inline: true,
    group: "inline",
    atom: true,
    parseDOM: [{ tag: "span[data-mention]", getAttrs: (dom) => ({ a: { id: (dom as HTMLElement).getAttribute("data-mention"), text: (dom as HTMLElement).textContent, accessLevel: "" } }) }],
    toDOM: (n) => ["span", { "data-mention": String((n.attrs.a as Attrs)?.id ?? ""), class: cls.mention }, String((n.attrs.a as Attrs)?.text ?? "@someone")],
    leafText: (n) => String((n.attrs.a as Attrs)?.text ?? ""),
  },
  emoji: {
    attrs: a,
    inline: true,
    group: "inline",
    atom: true,
    parseDOM: [{ tag: "span[data-emoji]", getAttrs: (dom) => ({ a: JSON.parse((dom as HTMLElement).getAttribute("data-emoji") ?? "{}") }) }],
    toDOM: (n) => ["span", { "data-emoji": JSON.stringify(n.attrs.a ?? {}) }, String((n.attrs.a as Attrs)?.text ?? (n.attrs.a as Attrs)?.shortName ?? "")],
    leafText: (n) => String((n.attrs.a as Attrs)?.text ?? ""),
  },
  adfInline: {
    attrs: a,
    inline: true,
    group: "inline",
    atom: true,
    parseDOM: [{ tag: "span[data-adf]", getAttrs: atomFromDom }],
    toDOM: (n) => ["span", { "data-adf": JSON.stringify(n.attrs.a) }],
  },
};

const marks: Record<string, MarkSpec> = {
  link: {
    attrs: a,
    inclusive: false,
    parseDOM: [{ tag: "a[href]", getAttrs: (dom) => ({ a: { href: (dom as HTMLElement).getAttribute("href") } }) }],
    toDOM: (m) => ["a", { href: String((m.attrs.a as Attrs)?.href ?? ""), class: "text-primary underline underline-offset-2", title: String((m.attrs.a as Attrs)?.href ?? "") }, 0],
  },
  strong: { attrs: a, parseDOM: [{ tag: "strong" }, { tag: "b" }, { style: "font-weight=bold" }], toDOM: () => ["strong", 0] },
  em: { attrs: a, parseDOM: [{ tag: "em" }, { tag: "i" }, { style: "font-style=italic" }], toDOM: () => ["em", 0] },
  underline: { attrs: a, parseDOM: [{ tag: "u" }], toDOM: () => ["u", 0] },
  strike: { attrs: a, parseDOM: [{ tag: "s" }, { tag: "del" }, { tag: "strike" }], toDOM: () => ["s", 0] },
  code: {
    attrs: a,
    // ADF: code goes with no other mark than link.
    excludes: "strong em underline strike subsup textColor backgroundColor",
    parseDOM: [{ tag: "code" }],
    toDOM: () => ["code", { class: "rounded bg-muted px-1 py-0.5 font-mono text-[12px]" }, 0],
  },
  subsup: {
    attrs: a,
    parseDOM: [{ tag: "sub", getAttrs: () => ({ a: { type: "sub" } }) }, { tag: "sup", getAttrs: () => ({ a: { type: "sup" } }) }],
    toDOM: (m) => [(m.attrs.a as Attrs)?.type === "sub" ? "sub" : "sup", 0],
  },
  textColor: { attrs: a, toDOM: (m) => ["span", { style: `color: ${safeColor((m.attrs.a as Attrs)?.color)}` }, 0] },
  backgroundColor: { attrs: a, toDOM: (m) => ["span", { style: `background-color: ${safeColor((m.attrs.a as Attrs)?.color)}` }, 0] },
  /** Any other ADF mark (annotations…), kept as it came. */
  adfMark: { attrs: a, excludes: "", toDOM: () => ["span", 0] },
};

const safeColor = (c: unknown) => (typeof c === "string" && /^#[0-9a-f]{3,8}$/i.test(c) ? c : "inherit");

export const adfSchema = new Schema({ nodes, marks });

const EDITABLE_BLOCKS = new Set(["paragraph", "heading", "bulletList", "orderedList", "listItem", "taskList", "taskItem", "blockquote", "codeBlock", "rule"]);
const EDITABLE_INLINE = new Set(["text", "hardBreak", "mention", "emoji"]);
const INLINE_TYPES = new Set([...EDITABLE_INLINE, "inlineCard", "status", "date", "mediaInline", "placeholder", "inlineExtension"]);

// ---------------------------------------------------------------- ADF → editor

type Json = { type: string; attrs?: { a: unknown }; content?: Json[]; text?: string; marks?: Json[] };

function markJson(m: NonNullable<AdfNode["marks"]>[number]): Json {
  return adfSchema.marks[m.type] && m.type !== "adfMark" ? { type: m.type, attrs: { a: m.attrs ?? null } } : { type: "adfMark", attrs: { a: m } };
}

function inlineJson(n: AdfNode): Json | null {
  if (n.type === "text") return n.text ? { type: "text", text: n.text, ...(n.marks?.length ? { marks: n.marks.map(markJson) } : {}) } : null;
  if (EDITABLE_INLINE.has(n.type)) return { type: n.type, attrs: { a: n.attrs ?? null } };
  return { type: "adfInline", attrs: { a: n } };
}

function blockJson(n: AdfNode): Json {
  if (!EDITABLE_BLOCKS.has(n.type)) {
    // An inline node where a block belongs (Jira allows a few): put it in a paragraph.
    if (INLINE_TYPES.has(n.type)) return { type: "paragraph", content: [inlineJson(n)].filter((x): x is Json => !!x) };
    return { type: "adfBlock", attrs: { a: n } };
  }
  const textblock = n.type === "paragraph" || n.type === "heading" || n.type === "taskItem";
  const kids = n.content ?? [];
  const content =
    n.type === "codeBlock"
      ? kids.filter((k) => k.type === "text" && k.text).map((k) => ({ type: "text", text: k.text! }))
      : textblock
        ? kids.map(inlineJson).filter((x): x is Json => !!x)
        : kids.map(blockJson);
  return { type: n.type, attrs: { a: n.attrs ?? null }, ...(content.length ? { content } : {}) };
}

/** A top-level block, or the whole of it as an atom when the editor's schema doesn't fit it. */
function topBlock(n: AdfNode): PmNode {
  try {
    const node = adfSchema.nodeFromJSON(blockJson(n));
    node.check();
    return node;
  } catch {
    return adfSchema.nodes.adfBlock.create({ a: n });
  }
}

/** An ADF document as an editor document (an empty paragraph when there is none). */
export function adfToDoc(doc: AdfNode | null | undefined): PmNode {
  const blocks = (doc?.content ?? []).map(topBlock);
  return adfSchema.nodes.doc.create(null, blocks.length ? blocks : [adfSchema.nodes.paragraph.create()]);
}

// ---------------------------------------------------------------- editor → ADF

function markAdf(m: PmMark): NonNullable<AdfNode["marks"]>[number] {
  if (m.type.name === "adfMark") return m.attrs.a as NonNullable<AdfNode["marks"]>[number];
  return m.attrs.a ? { type: m.type.name, attrs: m.attrs.a as Record<string, unknown> } : { type: m.type.name };
}

function nodeAdf(n: PmNode, ids: Set<string>): AdfNode {
  if (n.isText) return n.marks.length ? { type: "text", text: n.text!, marks: n.marks.map(markAdf) } : { type: "text", text: n.text! };
  if (n.type.name === "adfBlock" || n.type.name === "adfInline") return n.attrs.a as AdfNode;
  const attrs = uniqueLocalId(n.type.name, n.attrs.a as Attrs, ids);
  const out: AdfNode = { type: n.type.name };
  if (attrs) out.attrs = attrs;
  if (!n.isLeaf) {
    const content: AdfNode[] = [];
    n.forEach((c) => content.push(nodeAdf(c, ids)));
    out.content = content;
  }
  return out;
}

let counter = 0;
const newLocalId = () => `forgor-${Date.now().toString(36)}-${(counter++).toString(36)}`;
const NEEDS_LOCAL_ID = new Set(["taskList", "taskItem"]);

/** Task lists need a local id, and Enter copies the one of the line it splits: every copy after the first gets a new one. */
function uniqueLocalId(type: string, attrs: Attrs, ids: Set<string>): Attrs {
  const id = typeof attrs?.localId === "string" ? attrs.localId : null;
  if (!NEEDS_LOCAL_ID.has(type) && !id) return attrs;
  if (id && !ids.has(id)) {
    ids.add(id);
    return attrs;
  }
  const fresh = newLocalId();
  ids.add(fresh);
  return { ...(attrs ?? {}), localId: fresh, ...(type === "taskItem" && !attrs?.state ? { state: "TODO" } : {}) };
}

/** Trailing empty paragraphs (where Enter was pressed last) aren't part of the text. */
function trimEnd(blocks: AdfNode[]): AdfNode[] {
  let end = blocks.length;
  while (end > 0 && blocks[end - 1].type === "paragraph" && !blocks[end - 1].content?.length) end--;
  return blocks.slice(0, end);
}

/** The editor's document as ADF; null when there's nothing in it. */
export function docToAdf(doc: PmNode): AdfNode | null {
  const ids = new Set<string>();
  const content: AdfNode[] = [];
  doc.forEach((c) => content.push(nodeAdf(c, ids)));
  const blocks = trimEnd(content);
  return blocks.length ? ({ type: "doc", version: 1, content: blocks } as AdfNode) : null;
}
