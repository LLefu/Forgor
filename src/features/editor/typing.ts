import { EditorState, Plugin, PluginKey, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import type { NodeType, Schema } from "@milkdown/kit/prose/model";
import { closeHistory } from "@milkdown/kit/prose/history";
import { $prose } from "@milkdown/kit/utils";
import { kindOf, linkedTodo, turnInto, type Block, type BlockKind } from "./turnInto";

/**
 * Notion-style typing (Settings → Shortcuts → Typing), on the space after a
 * prefix at the start of a line:
 *
 * - `"` makes a quote, `>` a toggle, `[]` / `[ ]` a checkbox item (in a plain line);
 * - at the start of a bullet, numbered or checkbox item or a toggle's title,
 *   `-`, `[]` / `[ ]`, `>` and `"` turn that block into a bullet, checkbox item,
 *   toggle or quote (through "Turn into", one undo step), keeping its text.
 *
 * Typing the kind a block already is just types the space. A checkbox item
 * linked to a todo (`^t-` marker) isn't turned into anything else by typing:
 * that asks first in the block menu. `-` on a plain line is Milkdown's own
 * input rule. Only typing changes: a quote is still `> text` in the file. Runs
 * on keydown, before the editor's own input rules (which would make `>` a quote).
 */
const PREFIXES: Record<string, BlockKind> = {
  '"': "quote",
  "“": "quote",
  "”": "quote",
  ">": "toggle",
  "[]": "todo",
  "[ ]": "todo",
  "-": "bullet",
};

/** The node a block of this kind is made of, to check it may stand where the block is. */
function outerType(schema: Schema, kind: BlockKind): NodeType {
  const n = schema.nodes;
  if (kind === "quote") return n.blockquote;
  if (kind === "toggle") return n.toggle;
  if (kind === "numbered") return n.ordered_list;
  if (kind === "bullet" || kind === "todo") return n.bullet_list;
  return n.paragraph;
}

/** What a space typed now does, or null when it's just a space. */
export function typingShortcut(state: EditorState): Transaction | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return null;
  const { $from } = sel;
  const parent = $from.parent;
  if (!parent.isTextblock || $from.depth < 1) return null;
  const typed = parent.textBetween(0, $from.parentOffset, undefined, "￼");
  const kind = PREFIXES[typed];
  if (!kind) return null;

  let block: Block;
  if (parent.type.name === "toggle_summary") {
    block = { node: $from.node(-1), pos: $from.before(-1) };
  } else if (parent.type.name !== "paragraph") {
    return null;
  } else if ($from.node(-1).type.name === "list_item" && $from.index(-1) === 0) {
    block = { node: $from.node(-1), pos: $from.before(-1) };
  } else {
    // A plain line: "- " is Milkdown's input rule.
    if (kind === "bullet") return null;
    block = { node: parent, pos: $from.before() };
  }
  const current = kindOf(block, state);
  if (!current || current === kind) return null;
  if (kind !== "todo" && linkedTodo(block)) return null;

  // The new block must be allowed where the old one (or its list) stands: not in a table cell.
  const $block = state.doc.resolve(block.pos);
  const $outer = block.node.type.name === "list_item" ? state.doc.resolve($block.before()) : $block;
  if (!$outer.parent.canReplaceWith($outer.index(), $outer.index() + 1, outerType(state.schema, kind))) return null;

  // Drop the typed prefix, then turn the block into `kind`: one transaction, one undo step.
  const tr = closeHistory(state.tr).delete($from.start(), $from.pos);
  const turned = turnInto(EditorState.create({ doc: tr.doc }), { node: tr.doc.nodeAt(block.pos)!, pos: block.pos }, kind);
  if (!turned) return null;
  for (const step of turned.steps) tr.step(step);
  return tr.setSelection(TextSelection.create(tr.doc, turned.selection.from));
}

export function notionTyping(enabled: () => boolean) {
  return $prose(
    () =>
      new Plugin({
        key: new PluginKey("notion-typing"),
        props: {
          handleDOMEvents: {
            keydown: (view, e) => {
              if (e.key !== " " || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || !enabled()) return false;
              const tr = typingShortcut(view.state);
              if (!tr) return false;
              e.preventDefault();
              view.dispatch(tr.scrollIntoView());
              return true;
            },
          },
        },
      }),
  );
}
