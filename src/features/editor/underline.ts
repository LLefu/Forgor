import { commandsCtx } from "@milkdown/kit/core";
import { toggleMark } from "@milkdown/kit/prose/commands";
import { $command, $markSchema, $remark } from "@milkdown/kit/utils";
import type { Ctx } from "@milkdown/kit/ctx";
import type { RemarkPluginRaw } from "@milkdown/kit/transformer";

/**
 * Underline: Markdown has no syntax for it, so it's saved as `<u>text</u>`
 * (which GitHub, Obsidian and most viewers show underlined). Remark reads
 * `<u>` and `</u>` as separate inline html nodes around the text; a remark
 * step pairs them into "underline" nodes, and writes them back as `<u>…</u>`.
 */

type MdNode = { type: string; value?: string; children?: MdNode[] };

const OPEN = /^<u>$/i;
const CLOSE = /^<\/u>$/i;
const isTag = (n: MdNode, re: RegExp) => n.type === "html" && re.test((n.value ?? "").trim());

function underlineChildren(children: MdNode[]): MdNode[] {
  for (const c of children) if (c.children) c.children = underlineChildren(c.children);
  if (!children.some((c) => isTag(c, OPEN))) return children;
  const out: MdNode[] = [];
  let open = -1; // index in `out` of the unclosed <u>
  for (const c of children) {
    if (isTag(c, OPEN) && open < 0) {
      open = out.length;
      out.push(c);
    } else if (isTag(c, CLOSE) && open >= 0) {
      const inner = out.splice(open + 1);
      if (inner.length) out.splice(open, 1, { type: "underline", children: inner });
      else out.splice(open, 1); // <u></u>: nothing to keep
      open = -1;
    } else out.push(c);
  }
  return out;
}

/** Exported for tests: the remark step on a tree. */
export function underlineTree(tree: MdNode) {
  if (tree.children) tree.children = underlineChildren(tree.children);
}

type Handler = (node: MdNode, parent: unknown, state: { containerPhrasing: (n: MdNode, info: object) => string }, info: object) => string;

export const remarkUnderline = $remark("remarkUnderline", () =>
  function (this: { data(): Record<string, unknown> }) {
    const data = this.data();
    const handler: Handler = (node, _parent, state, info) => `<u>${state.containerPhrasing(node, { ...info, before: ">", after: "<" })}</u>`;
    ((data.toMarkdownExtensions ??= []) as object[]).push({ handlers: { underline: handler } });
    return (tree: MdNode) => underlineTree(tree);
  } as unknown as RemarkPluginRaw<unknown>,
);

export const underlineSchema = $markSchema("underline", () => ({
  parseDOM: [{ tag: "u" }, { style: "text-decoration", getAttrs: (v) => (typeof v === "string" && v.includes("underline") ? null : false) }],
  toDOM: () => ["u", 0],
  parseMarkdown: {
    match: (node) => node.type === "underline",
    runner: (state, node, markType) => {
      state.openMark(markType);
      state.next(node.children);
      state.closeMark(markType);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === "underline",
    runner: (state, mark) => {
      state.withMark(mark, "underline");
    },
  },
}));

export const toggleUnderlineCommand = $command("ToggleUnderline", (ctx) => () => toggleMark(underlineSchema.type(ctx)));

/** ⌘U is the app shortcut "underline" (changeable in Settings → Shortcuts), sent to the focused editor like highlight. */
export const underline = [remarkUnderline, underlineSchema, toggleUnderlineCommand].flat();

export const runToggleUnderline = (ctx: Ctx) => ctx.get(commandsCtx).call(toggleUnderlineCommand.key);
