import { TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { canJoin } from "@milkdown/kit/prose/transform";
import { undoInputRule } from "@milkdown/kit/prose/inputrules";
import type { EditorView } from "@milkdown/kit/prose/view";
import { turnInto } from "./turnInto";

/**
 * Backspace around lists, Notion's way:
 *
 * 1. At the start of a list item (bullet, numbered, checkbox) the item becomes
 *    a plain line at the list's own level: the list is split around it. Milkdown
 *    joined it into the item above instead (a line indented under that bullet),
 *    so the next Backspace merged it back into that bullet's line.
 * 2. At the start of a line right after a list, the line joins the end of the
 *    list's last line (an empty one just goes, the caret lands at that end),
 *    before a todo's `^t-` marker, and the lists on both sides become one again.
 *
 * Right after an input rule (typing "- " made the list) Backspace still undoes
 * that rule. A checkbox item keeps its marker as text, as before (undo or
 * typing "[] " again makes it a todo line again).
 */
export function listBackspace(state: EditorState): Transaction | null {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return null;
  const { $from } = sel;
  if ($from.parentOffset !== 0 || $from.parent.type.name !== "paragraph" || $from.depth < 1) return null;
  if (undoInputRule(state)) return null;

  const container = $from.node(-1);
  const index = $from.index(-1);
  if (container.type.name === "list_item" && index === 0) {
    return turnInto(state, { node: container, pos: $from.before(-1) }, "text", { keepMarker: true });
  }

  if (index === 0) return null;
  const list = container.child(index - 1);
  if (list.type.name !== "bullet_list" && list.type.name !== "ordered_list") return null;
  const paraStart = $from.before();
  // The list's last line: its last item's last textblock.
  let target = list;
  let end = paraStart;
  while (!target.isTextblock) {
    if (!target.lastChild) return null;
    target = target.lastChild;
    end -= 1;
  }
  if (target.type.name === "code_block") return null;
  const contentEnd = end - 1;
  const marker = /\s*\^t-[a-z0-9]+\s*$/.exec(target.textContent);
  const at = marker ? contentEnd - marker[0].length : contentEnd;

  const para = $from.parent;
  const tr = state.tr.delete(paraStart, paraStart + para.nodeSize);
  if (para.content.size) tr.insert(at, para.content);
  // Two lists that only had this line between them are one list again.
  const joinAt = paraStart + para.content.size;
  const $join = tr.doc.resolve(joinAt);
  if ($join.nodeBefore && $join.nodeAfter && $join.nodeBefore.type === $join.nodeAfter.type && $join.nodeBefore.type === list.type && canJoin(tr.doc, joinAt)) {
    tr.join(joinAt);
  }
  return tr.setSelection(TextSelection.create(tr.doc, at));
}

/** Called from the editor's capturing keydown listener, before Milkdown's own list keys. */
export function listKeydown(view: EditorView, e: KeyboardEvent): boolean {
  if (e.key !== "Backspace" || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
  const tr = listBackspace(view.state);
  if (!tr) return false;
  e.preventDefault();
  view.dispatch(tr.scrollIntoView());
  return true;
}
