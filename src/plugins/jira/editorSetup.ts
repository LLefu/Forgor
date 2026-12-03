import { baseKeymap, chainCommands, setBlockType, toggleMark, wrapIn, lift, exitCode } from "@milkdown/kit/prose/commands";
import { history, redo, undo } from "@milkdown/kit/prose/history";
import { InputRule, inputRules, textblockTypeInputRule, wrappingInputRule } from "@milkdown/kit/prose/inputrules";
import { keymap } from "@milkdown/kit/prose/keymap";
import { gapCursor } from "@milkdown/kit/prose/gapcursor";
import { dropCursor } from "@milkdown/kit/prose/dropcursor";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "@milkdown/kit/prose/schema-list";
import { Fragment, type MarkType, type Node as PmNode, type NodeType } from "@milkdown/kit/prose/model";
import { TextSelection, type Command, type EditorState, type Plugin, type Transaction } from "@milkdown/kit/prose/state";
import { adfSchema as s } from "@/lib/adfDoc";
import { isMac } from "@/lib/keys";

/**
 * Commands, keys and markdown-style shortcuts for the Jira editor (what Jira's
 * own editor does: "# " heading, "- " list, "[] " task, **bold**, ⌘B…).
 */

// ---------------------------------------------------------------- state

/** The nearest ancestor of the selection of one of `types`, with its depth. */
function ancestor(state: EditorState, ...types: NodeType[]) {
  const { $from } = state.selection;
  for (let d = $from.depth; d > 0; d--) if (types.includes($from.node(d).type)) return { node: $from.node(d), depth: d };
  return null;
}

export function markActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return !!type.isInSet(state.storedMarks || $from.marks());
  return state.doc.rangeHasMark(from, to, type);
}

/** What the toolbar shows as on. */
export function activeBlock(state: EditorState): { style: string; list: "bullet" | "ordered" | "task" | null; quote: boolean } {
  const parent = state.selection.$from.parent;
  const style = parent.type === s.nodes.heading ? `h${Math.min(Math.max(Number(parent.attrs.a?.level) || 1, 1), 6)}` : parent.type === s.nodes.codeBlock ? "code" : "p";
  const list = ancestor(state, s.nodes.bulletList, s.nodes.orderedList, s.nodes.taskList);
  return {
    style,
    list: list ? (list.node.type === s.nodes.bulletList ? "bullet" : list.node.type === s.nodes.orderedList ? "ordered" : "task") : null,
    quote: !!ancestor(state, s.nodes.blockquote),
  };
}

// ---------------------------------------------------------------- blocks

export const setParagraph: Command = setBlockType(s.nodes.paragraph);
export const setHeading = (level: number): Command => setBlockType(s.nodes.heading, { a: { level } });

export const toggleCodeBlock: Command = (state, dispatch) =>
  state.selection.$from.parent.type === s.nodes.codeBlock ? setParagraph(state, dispatch) : setBlockType(s.nodes.codeBlock)(state, dispatch);

export const toggleQuote: Command = (state, dispatch) => (ancestor(state, s.nodes.blockquote) ? lift(state, dispatch) : wrapIn(s.nodes.blockquote)(state, dispatch));

/** Bullet / numbered list on or off; from the other kind of list it switches kind. */
export const toggleList =
  (type: NodeType): Command =>
  (state, dispatch) => {
    const list = ancestor(state, s.nodes.bulletList, s.nodes.orderedList);
    if (list?.node.type === type) return liftListItem(s.nodes.listItem)(state, dispatch);
    if (list) {
      if (dispatch) dispatch(state.tr.setNodeMarkup(state.selection.$from.before(list.depth), type, { a: null }));
      return true;
    }
    if (state.selection.$from.parent.type === s.nodes.taskItem) return false;
    return wrapInList(type)(state, dispatch);
  };

/**
 * The task item at the caret becomes a paragraph where its list was (the list
 * is cut in two around it when needed). Enter on an empty item, Backspace at
 * the start of the first one, and the toolbar's task button.
 */
export const taskItemToParagraph: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type !== s.nodes.taskItem) return false;
  const listDepth = $from.depth - 1;
  const list = $from.node(listDepth);
  const index = $from.index(listDepth);
  const container = $from.node(listDepth - 1);
  const containerIndex = $from.index(listDepth - 1);
  const items = (from: number, to: number) => {
    const out: PmNode[] = [];
    for (let i = from; i < to; i++) out.push(list.child(i));
    return out;
  };
  const before = items(0, index);
  const after = items(index + 1, list.childCount);
  const paragraph = s.nodes.paragraph.create(null, $from.parent.content);
  const parts = [...(before.length ? [list.copy(Fragment.from(before))] : []), paragraph, ...(after.length ? [list.copy(Fragment.from(after))] : [])];
  if (!container.canReplace(containerIndex, containerIndex + 1, Fragment.from(parts))) return false;
  if (dispatch) {
    const start = $from.before(listDepth);
    const tr = state.tr.replaceWith(start, start + list.nodeSize, parts);
    const inside = start + (before.length ? parts[0].nodeSize : 0) + 1 + $from.parentOffset;
    dispatch(tr.setSelection(TextSelection.create(tr.doc, inside)).scrollIntoView());
  }
  return true;
};

/** The paragraph at the caret becomes a task (joining a task list right above it). */
const paragraphToTask: Command = (state, dispatch) => {
  const { $from } = state.selection;
  if ($from.parent.type !== s.nodes.paragraph) return false;
  const depth = $from.depth;
  const container = $from.node(depth - 1);
  const index = $from.index(depth - 1);
  const item = s.nodes.taskItem.create({ a: { state: "TODO" } }, $from.parent.content);
  const prev = index > 0 ? container.child(index - 1) : null;
  const start = $from.before(depth);
  if (prev?.type === s.nodes.taskList) {
    if (dispatch) {
      const tr = state.tr.replaceWith(start - prev.nodeSize, start + $from.parent.nodeSize, prev.copy(prev.content.append(Fragment.from(item))));
      dispatch(tr.setSelection(TextSelection.create(tr.doc, start - 1 + $from.parentOffset)).scrollIntoView());
    }
    return true;
  }
  const list = s.nodes.taskList.create(null, item);
  if (!container.canReplace(index, index + 1, Fragment.from(list))) return false;
  if (dispatch) {
    const tr = state.tr.replaceWith(start, start + $from.parent.nodeSize, list);
    dispatch(tr.setSelection(TextSelection.create(tr.doc, start + 2 + $from.parentOffset)).scrollIntoView());
  }
  return true;
};

export const toggleTaskList: Command = (state, dispatch) =>
  state.selection.$from.parent.type === s.nodes.taskItem ? taskItemToParagraph(state, dispatch) : paragraphToTask(state, dispatch);

export const insertRule: Command = (state, dispatch) => {
  if (dispatch) dispatch(state.tr.replaceSelectionWith(s.nodes.rule.create()).scrollIntoView());
  return true;
};

const emptyTaskItemOut: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  return empty && $from.parent.type === s.nodes.taskItem && $from.parent.content.size === 0 ? taskItemToParagraph(state, dispatch) : false;
};

const firstTaskItemOut: Command = (state, dispatch) => {
  const { $from, empty } = state.selection;
  return empty && $from.parent.type === s.nodes.taskItem && $from.parentOffset === 0 && $from.index($from.depth - 1) === 0 ? taskItemToParagraph(state, dispatch) : false;
};

/** Ticks or unticks the task item at `pos` (a click on its checkbox). */
export function toggleTask(state: EditorState, pos: number) {
  const node = state.doc.nodeAt(pos);
  if (node?.type !== s.nodes.taskItem) return null;
  const a = (node.attrs.a ?? {}) as Record<string, unknown>;
  return state.tr.setNodeMarkup(pos, undefined, { a: { ...a, state: a.state === "DONE" ? "TODO" : "DONE" } });
}

// ---------------------------------------------------------------- links

/** The link at the caret (or the selection's), with its range. */
export function linkAt(state: EditorState): { from: number; to: number; href: string } | null {
  const { $from, from, to, empty } = state.selection;
  const type = s.marks.link;
  if (!empty) {
    let found: string | null = null;
    state.doc.nodesBetween(from, to, (n) => {
      const m = type.isInSet(n.marks);
      if (m && found === null) found = String(m.attrs.a?.href ?? "");
    });
    return found === null ? null : { from, to, href: found };
  }
  const mark = type.isInSet($from.marks()) ?? ($from.nodeAfter && type.isInSet($from.nodeAfter.marks));
  if (!mark) return null;
  const parent = $from.parent;
  let start = $from.index();
  let end = $from.indexAfter();
  const has = (i: number) => i >= 0 && i < parent.childCount && mark.isInSet(parent.child(i).marks);
  if (!has(start)) start--;
  while (start > 0 && has(start - 1)) start--;
  while (end < parent.childCount && has(end)) end++;
  let pos = $from.start();
  for (let i = 0; i < start; i++) pos += parent.child(i).nodeSize;
  let endPos = pos;
  for (let i = start; i < end; i++) endPos += parent.child(i).nodeSize;
  return { from: pos, to: endPos, href: String(mark.attrs.a?.href ?? "") };
}

/** Sets (or with an empty `href` removes) the link on the selection / the link at the caret; with nothing selected the address is inserted as its own text. */
export function setLink(state: EditorState, href: string, text?: string) {
  const type = s.marks.link;
  const existing = linkAt(state);
  const { from, to, empty } = state.selection;
  const range = existing ?? { from, to };
  let tr = state.tr;
  if (!href) return existing ? tr.removeMark(existing.from, existing.to, type) : null;
  const mark = type.create({ a: { href } });
  if (empty && !existing) {
    const label = text || href;
    tr = tr.insert(from, s.text(label, [mark]));
    return tr.setSelection(TextSelection.create(tr.doc, from + label.length)).removeStoredMark(type);
  }
  return tr.removeMark(range.from, range.to, type).addMark(range.from, range.to, mark);
}

export const isUrl = (text: string) => /^(https?:\/\/|mailto:)\S+$/i.test(text.trim());

// ---------------------------------------------------------------- shortcuts

function markRule(re: RegExp, type: MarkType) {
  return new InputRule(re, (state, match, start, end) => {
    const [, prefix, open, text] = match;
    const textStart = start + prefix.length + open.length;
    const textEnd = textStart + text.length;
    const tr = state.tr.delete(textEnd, end).delete(start + prefix.length, textStart);
    const from = start + prefix.length;
    return tr.addMark(from, from + text.length, type.create()).removeStoredMark(type);
  });
}

const ruleRule = new InputRule(/^---$/, (state, _match, start, end) => {
  const $start = state.doc.resolve(start);
  if ($start.parent.type !== s.nodes.paragraph) return null;
  const from = $start.before();
  const tr = state.tr.delete(start, end).replaceWith(from, from + $start.parent.nodeSize - (end - start), [s.nodes.rule.create(), s.nodes.paragraph.create()]);
  return tr.setSelection(TextSelection.create(tr.doc, from + 2));
});

const taskRule = new InputRule(/^\[ ?\]\s$/, (state, _match, start, end) => {
  const tr = state.tr.delete(start, end);
  const made: Transaction[] = [];
  if (!paragraphToTask(state.apply(tr), (t) => made.push(t))) return null;
  // One transaction: the deletion, then the change made on top of it.
  for (const step of made[0].steps) tr.step(step);
  return tr.setSelection(TextSelection.create(tr.doc, made[0].selection.from));
});

const rules = inputRules({
  rules: [
    textblockTypeInputRule(/^(#{1,6})\s$/, s.nodes.heading, (m) => ({ a: { level: m[1].length } })),
    wrappingInputRule(/^\s*[-+*]\s$/, s.nodes.bulletList),
    wrappingInputRule(
      /^(\d+)\.\s$/,
      s.nodes.orderedList,
      (m) => ({ a: Number(m[1]) !== 1 ? { order: Number(m[1]) } : null }),
      (m, n) => n.childCount + (Number(n.attrs.a?.order) || 1) === Number(m[1]),
    ),
    wrappingInputRule(/^\s*>\s$/, s.nodes.blockquote),
    textblockTypeInputRule(/^```$/, s.nodes.codeBlock),
    ruleRule,
    taskRule,
    markRule(/(^|[^*])(\*\*)([^*\s](?:[^*]*[^*\s])?)\*\*$/, s.marks.strong),
    markRule(/(^|[^*])(\*)([^*\s](?:[^*]*[^*\s])?)\*$/, s.marks.em),
    markRule(/(^|[^\w_])(_)([^_\s](?:[^_]*[^_\s])?)_$/, s.marks.em),
    markRule(/(^|[^~])(~~)([^~\s](?:[^~]*[^~\s])?)~~$/, s.marks.strike),
    markRule(/(^|[^`])(`)([^`]+)`$/, s.marks.code),
  ],
});

const hardBreak: Command = (state, dispatch) => {
  if (dispatch) dispatch(state.tr.replaceSelectionWith(s.nodes.hardBreak.create()).scrollIntoView());
  return true;
};

/** The editor's plugins; `submit`, `cancel` and `link` are the host's (⌘Enter, Esc, ⌘K). */
export function editorPlugins({ submit, cancel, link }: { submit: () => boolean; cancel: () => boolean; link: () => boolean }): Plugin[] {
  return [
    history(),
    rules,
    keymap({
      "Mod-z": undo,
      "Mod-Shift-z": redo,
      ...(isMac ? {} : { "Mod-y": redo }),
      "Mod-b": toggleMark(s.marks.strong),
      "Mod-i": toggleMark(s.marks.em),
      "Mod-u": toggleMark(s.marks.underline),
      "Mod-Shift-s": toggleMark(s.marks.strike),
      "Mod-e": toggleMark(s.marks.code),
      "Mod-Shift-m": toggleMark(s.marks.code),
      "Mod-k": () => link(),
      "Mod-Enter": () => submit(),
      Escape: () => cancel(),
      "Shift-Enter": chainCommands(exitCode, hardBreak),
      Enter: chainCommands(splitListItem(s.nodes.listItem), emptyTaskItemOut),
      Backspace: firstTaskItemOut,
      Tab: sinkListItem(s.nodes.listItem),
      "Shift-Tab": liftListItem(s.nodes.listItem),
      "Mod-Alt-0": setParagraph,
      ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((l) => [`Mod-Alt-${l}`, setHeading(l)])),
      "Mod-Shift-7": toggleList(s.nodes.orderedList),
      "Mod-Shift-8": toggleList(s.nodes.bulletList),
    }),
    keymap(baseKeymap),
    dropCursor({ color: "var(--color-primary, currentColor)", width: 2 }),
    gapCursor(),
  ];
}
