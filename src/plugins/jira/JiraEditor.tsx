import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { EditorState, TextSelection, type Selection } from "@milkdown/kit/prose/state";
import { GapCursor } from "@milkdown/kit/prose/gapcursor";
import { EditorView, type NodeViewConstructor } from "@milkdown/kit/prose/view";
import { toggleMark } from "@milkdown/kit/prose/commands";
import type { Node as PmNode } from "@milkdown/kit/prose/model";
import "@milkdown/kit/prose/view/style/prosemirror.css";
import "@milkdown/kit/prose/gapcursor/style/gapcursor.css";
import { Bold, ChevronDown, Code, CodeSquare, Italic, Link2, List, ListChecks, ListOrdered, Loader2, Minus, Quote, Strikethrough, Underline } from "lucide-react";
import { Avatar } from "@/components/Compose";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/menu";
import { Tooltip } from "@/components/ui/tooltip";
import { adfSchema as s, adfToDoc, docToAdf } from "@/lib/adfDoc";
import { mediaAttachments, type AdfNode, type JiraAttachment, type JiraIssue, type MediaIds } from "@/lib/jira";
import { shortcutLabel } from "@/lib/keys";
import { cn } from "@/lib/utils";
import { JiraDocNode } from "./JiraDoc";
import { searchUsers } from "./state";
import {
  activeBlock,
  editorPlugins,
  insertRule,
  isUrl,
  linkAt,
  markActive,
  setHeading,
  setLink,
  setParagraph,
  toggleCodeBlock,
  toggleList,
  toggleQuote,
  toggleTask,
  toggleTaskList,
} from "./editorSetup";

/**
 * Jira's description / comment editor: rich text like Jira's own (toolbar,
 * ⌘B…, "# " / "- " / "[] " shortcuts, "@" mentions), editing Jira's document
 * format directly (`lib/adfDoc.ts`). What it can't edit (images, panels,
 * tables…) is shown as in the ticket and kept unchanged; it can be moved or
 * deleted.
 */

export interface JiraEditorHandle {
  /** Puts a mention of `person` (and a space) at the caret, and focuses the editor. */
  insertMention(person: { id: string; name: string }): void;
}

/** "@" plus what's typed after it, right before the caret. */
const MENTION_AT = /(^|[\s(])@([\p{L}\p{N}._'-]{0,40})$/u;

/** The "@name" being typed before the caret, if any. */
function mentionAt(state: EditorState): { from: number; to: number; query: string } | null {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
  const m = MENTION_AT.exec(before);
  if (!m) return null;
  return { from: $from.pos - m[2].length - 1, to: $from.pos, query: m[2] };
}

const STYLES = [
  { id: "p", label: "Normal text", run: setParagraph },
  ...[1, 2, 3, 4, 5, 6].map((l) => ({ id: `h${l}`, label: `Heading ${l}`, run: setHeading(l) })),
] as const;

export const JiraEditor = forwardRef<
  JiraEditorHandle,
  {
    issue: JiraIssue;
    issueUrl?: string;
    /** The document to start from (null: empty). */
    initial: AdfNode | null;
    onSubmit: (doc: AdfNode | null) => void;
    onCancel?: () => void;
    placeholder?: string;
    submitLabel?: string;
    busy?: boolean;
    /** Saving an empty document is allowed (clears a description). */
    allowEmpty?: boolean;
    /** Images without a file name take the ticket's image attachments in order (the description). */
    fallbackInOrder?: boolean;
    /** The starting document's images by media id (the ticket's or the comment's). */
    mediaIds?: MediaIds;
    autoFocus?: boolean;
    testId?: string;
  }
>(function JiraEditor({ issue, issueUrl, initial, onSubmit, onCancel, placeholder, submitLabel = "Save", busy = false, allowEmpty = false, fallbackInOrder = false, mediaIds, autoFocus, testId }, ref) {
  const mount = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const [state, setState] = useState<EditorState | null>(null);
  const [atoms, setAtoms] = useState<Map<HTMLElement, AdfNode>>(() => new Map());
  const [linkEdit, setLinkEdit] = useState<{ href: string; text: string; isNew: boolean } | null>(null);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const [active, setActive] = useState(0);

  // Latest props/handlers for the editor's callbacks, which are made once.
  const live = useRef({ onSubmit, onCancel, busy, allowEmpty, keyDown: (_e: KeyboardEvent): boolean => false });
  live.current.onSubmit = onSubmit;
  live.current.onCancel = onCancel;
  live.current.busy = busy;
  live.current.allowEmpty = allowEmpty;

  const media = useMemo(() => mediaAttachments(initial, issue.attachments ?? [], fallbackInOrder, mediaIds), [initial, issue.attachments, fallbackInOrder, mediaIds]);

  const submit = () => {
    const view = viewRef.current;
    if (!view || live.current.busy) return false;
    const doc = docToAdf(view.state.doc);
    if (!doc && !live.current.allowEmpty) return false;
    live.current.onSubmit(doc);
    return true;
  };

  const openLink = () => {
    const view = viewRef.current;
    if (!view) return false;
    const link = linkAt(view.state);
    const { from, to } = view.state.selection;
    setLinkEdit({ href: link?.href ?? "", text: view.state.doc.textBetween(from, to), isNew: !link });
    return true;
  };

  useEffect(() => {
    const atomView =
      (inline: boolean): NodeViewConstructor =>
      (node) => {
        const dom = document.createElement(inline ? "span" : "div");
        dom.contentEditable = "false";
        dom.className = inline ? "jira-atom" : "jira-atom my-1 rounded";
        const set = (n: PmNode) => setAtoms((m) => new Map(m).set(dom, n.attrs.a as AdfNode));
        set(node);
        return {
          dom,
          update: (next) => {
            if (next.type !== node.type) return false;
            if (next.attrs.a !== node.attrs.a) set(next);
            node = next;
            return true;
          },
          selectNode: () => dom.classList.add("ring-2", "ring-ring"),
          deselectNode: () => dom.classList.remove("ring-2", "ring-ring"),
          stopEvent: (e) => e.type.startsWith("drag") === false && e.type !== "mousedown",
          ignoreMutation: () => true,
          destroy: () =>
            setAtoms((m) => {
              const copy = new Map(m);
              copy.delete(dom);
              return copy;
            }),
        };
      };
    const view = new EditorView(mount.current!, {
      state: EditorState.create({
        doc: adfToDoc(initial),
        plugins: editorPlugins({
          submit,
          cancel: () => {
            if (!live.current.onCancel) return false;
            live.current.onCancel();
            return true;
          },
          link: openLink,
        }),
      }),
      nodeViews: { adfBlock: atomView(false), adfInline: atomView(true) },
      attributes: { class: "jira-doc min-h-24 space-y-2 px-3 py-2.5 text-[13.5px] leading-relaxed outline-none", "aria-label": placeholder ?? "Description", role: "textbox", "aria-multiline": "true" },
      handleKeyDown: (_view, e) => live.current.keyDown(e),
      handleClickOn: (v, _pos, node, nodePos, e) => {
        if (node.type !== s.nodes.taskItem || !(e.target instanceof HTMLInputElement)) return false;
        const tr = toggleTask(v.state, nodePos);
        if (tr) v.dispatch(tr);
        return true;
      },
      handlePaste: (v, e) => {
        // An address pasted over selected text links it, as in Jira.
        const text = e.clipboardData?.getData("text/plain") ?? "";
        if (v.state.selection.empty || !isUrl(text)) return false;
        const tr = setLink(v.state, text.trim());
        if (tr) v.dispatch(tr);
        return !!tr;
      },
      dispatchTransaction(tr) {
        const next = view.state.apply(tr);
        view.updateState(next);
        setState(next);
      },
    });
    viewRef.current = view;
    setState(view.state);
    if (autoFocus) {
      view.focus();
      view.dispatch(view.state.tr.setSelection(endSelection(view.state.doc)));
    }
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // The editor is made once; `initial` is only where it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    viewRef.current?.setProps({ editable: () => !busy });
  }, [busy]);

  useImperativeHandle(ref, () => ({
    insertMention(person) {
      const view = viewRef.current;
      if (!view) return;
      const { from, to } = view.state.selection;
      const before = view.state.doc.textBetween(Math.max(0, from - 1), from, undefined, "￼");
      const nodes = [...(before && !/\s/.test(before) ? [s.text(" ")] : []), s.nodes.mention.create({ a: { id: person.id, text: `@${person.name}`, accessLevel: "" } }), s.text(" ")];
      view.dispatch(view.state.tr.replaceWith(from, to, nodes).scrollIntoView());
      view.focus();
    },
  }));

  // ---------------------------------------------------------------- mentions

  const at = state ? mentionAt(state) : null;
  const mention = at && at.from !== dismissed ? at : null;
  const { data: people = [] } = useQuery({
    queryKey: ["jira", "people", issue.site, issue.key, mention?.query],
    enabled: mention !== null,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => searchUsers(issue, mention!.query, "mention"),
  });
  const shown = mention ? people.slice(0, 8) : [];
  useEffect(() => setActive(0), [mention?.query]);
  useEffect(() => {
    if (dismissed !== null && at?.from !== dismissed) setDismissed(null);
  }, [at?.from, dismissed]);

  const pick = (person: { accountId: string; displayName: string }) => {
    const view = viewRef.current;
    if (!view || !mention) return;
    const node = s.nodes.mention.create({ a: { id: person.accountId, text: `@${person.displayName}`, accessLevel: "" } });
    view.dispatch(view.state.tr.replaceWith(mention.from, mention.to, [node, s.text(" ")]).scrollIntoView());
    view.focus();
  };

  live.current.keyDown = (e) => {
    if (!shown.length) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
      return true;
    }
    if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab") {
      pick(shown[Math.min(active, shown.length - 1)]);
      return true;
    }
    if (e.key === "Escape") {
      e.stopPropagation();
      setDismissed(mention!.from);
      return true;
    }
    return false;
  };

  /** Where the list goes: under the "@", inside the box. */
  const [listPos, setListPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    const view = viewRef.current;
    if (!view || !mention || !box.current) return setListPos(null);
    const c = view.coordsAtPos(mention.from);
    const b = box.current.getBoundingClientRect();
    setListPos({ left: Math.min(c.left - b.left, b.width - 288), top: c.bottom - b.top + 4 });
  }, [mention?.from, state]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- toolbar

  const run = (cmd: (st: EditorState, d?: EditorView["dispatch"]) => boolean) => {
    const view = viewRef.current;
    if (!view) return;
    cmd(view.state, view.dispatch);
    view.focus();
  };
  const block = state ? activeBlock(state) : null;
  const on = (mark: keyof typeof s.marks) => !!state && markActive(state, s.marks[mark]);
  const empty = !!state && state.doc.childCount === 1 && state.doc.firstChild!.type === s.nodes.paragraph && state.doc.firstChild!.content.size === 0;
  const canSave = !busy && (allowEmpty || !empty);

  const applyLink = (href: string, text: string) => {
    const view = viewRef.current;
    setLinkEdit(null);
    if (!view) return;
    const tr = setLink(view.state, href.trim() && !/^[a-z]+:/i.test(href.trim()) ? `https://${href.trim()}` : href.trim(), text.trim());
    if (tr) view.dispatch(tr);
    view.focus();
  };

  return (
    <div data-testid={testId}>
      <div ref={box} className={cn("relative rounded border border-input focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50", busy && "opacity-70")}>
        <div className="flex flex-wrap items-center gap-0.5 border-b px-1.5 py-1" onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()} data-testid="jira-editor-toolbar">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 w-32 justify-between px-2 text-xs" disabled={busy || block?.style === "code"} data-testid="jira-editor-style">
                {STYLES.find((x) => x.id === block?.style)?.label ?? "Normal text"} <ChevronDown className="!size-3.5 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" onCloseAutoFocus={(e) => (e.preventDefault(), viewRef.current?.focus())}>
              {STYLES.map((st) => (
                <DropdownMenuItem key={st.id} onSelect={() => run(st.run)} className={cn(st.id !== "p" && "font-semibold", st.id === "h1" && "text-lg", st.id === "h2" && "text-base")}>
                  {st.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Sep />
          <Tool label="Bold" keys="Mod+B" on={on("strong")} onClick={() => run(toggleMark(s.marks.strong))} disabled={busy}>
            <Bold />
          </Tool>
          <Tool label="Italic" keys="Mod+I" on={on("em")} onClick={() => run(toggleMark(s.marks.em))} disabled={busy}>
            <Italic />
          </Tool>
          <Tool label="Underline" keys="Mod+U" on={on("underline")} onClick={() => run(toggleMark(s.marks.underline))} disabled={busy}>
            <Underline />
          </Tool>
          <Tool label="Strikethrough" keys="Mod+Shift+S" on={on("strike")} onClick={() => run(toggleMark(s.marks.strike))} disabled={busy}>
            <Strikethrough />
          </Tool>
          <Tool label="Code" keys="Mod+E" on={on("code")} onClick={() => run(toggleMark(s.marks.code))} disabled={busy}>
            <Code />
          </Tool>
          <Sep />
          <Tool label="Bullet list" keys="Mod+Shift+8" on={block?.list === "bullet"} onClick={() => run(toggleList(s.nodes.bulletList))} disabled={busy}>
            <List />
          </Tool>
          <Tool label="Numbered list" keys="Mod+Shift+7" on={block?.list === "ordered"} onClick={() => run(toggleList(s.nodes.orderedList))} disabled={busy}>
            <ListOrdered />
          </Tool>
          <Tool label="Action item" hint="[] then space" on={block?.list === "task"} onClick={() => run(toggleTaskList)} disabled={busy}>
            <ListChecks />
          </Tool>
          <Sep />
          <Tool label="Link" keys="Mod+K" on={!!state && !!linkAt(state)} onClick={openLink} disabled={busy}>
            <Link2 />
          </Tool>
          <Tool label="Quote" hint="> then space" on={block?.quote} onClick={() => run(toggleQuote)} disabled={busy}>
            <Quote />
          </Tool>
          <Tool label="Code block" hint="```" on={block?.style === "code"} onClick={() => run(toggleCodeBlock)} disabled={busy}>
            <CodeSquare />
          </Tool>
          <Tool label="Divider" hint="---" onClick={() => run(insertRule)} disabled={busy}>
            <Minus />
          </Tool>
        </div>
        {linkEdit && <LinkBar initial={linkEdit} onApply={applyLink} onCancel={() => (setLinkEdit(null), viewRef.current?.focus())} />}
        <div className="relative max-h-[70vh] overflow-y-auto">
          {empty && placeholder && <span className="pointer-events-none absolute left-3 top-2.5 text-[13.5px] text-muted-foreground">{placeholder}</span>}
          <div ref={mount} data-testid="jira-editor" />
        </div>
        {shown.length > 0 && listPos && (
          <ul className="absolute z-20 w-72 popup p-1 text-sm" style={{ left: Math.max(0, listPos.left), top: listPos.top }} role="listbox" data-testid="mention-list">
            {shown.map((p, i) => (
              <li key={p.accountId}>
                <button
                  className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left", i === active && "bg-muted")}
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseEnter={() => setActive(i)}
                  onClick={() => pick(p)}
                  role="option"
                  aria-selected={i === active}
                >
                  <Avatar name={p.displayName} src={p.avatar} size={20} /> {p.displayName}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button size="sm" onClick={submit} disabled={!canSave} data-testid={testId && `${testId}-save`}>
          {busy && <Loader2 className="animate-spin" />} {submitLabel}
        </Button>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <span className="ml-auto truncate text-[11px] text-muted-foreground">@ to mention · {shortcutLabel("Mod+Enter")} to save</span>
      </div>
      {[...atoms].map(([dom, node]) => createPortal(<JiraDocNode node={node} issueUrl={issueUrl} media={mediaFor(node, media, issue)} />, dom))}
    </div>
  );
});

/** The caret at the end; after an image (or another block that isn't text) a gap caret there, so typing doesn't replace it. */
function endSelection(doc: PmNode): Selection {
  const last = doc.lastChild;
  if (last && !last.isTextblock) return new GapCursor(doc.resolve(doc.content.size));
  return TextSelection.atEnd(doc);
}

/** The starting document's matches when the atom is from it; else (pasted) its images find their attachment by name. */
function mediaFor(node: AdfNode, media: Map<AdfNode, JiraAttachment>, issue: JiraIssue) {
  const has = (n: AdfNode): boolean => media.has(n) || !!n.content?.some(has);
  return has(node) ? media : mediaAttachments(node, issue.attachments ?? [], false);
}

function Sep() {
  return <span className="mx-0.5 h-4 w-px bg-border" />;
}

function Tool({ label, keys, hint, on, onClick, disabled, children }: { label: string; keys?: string; hint?: string; on?: boolean; onClick: () => void; disabled?: boolean; children: ReactNode }) {
  const tip = keys ? `${label} (${shortcutLabel(keys)})` : hint ? `${label} (${hint})` : label;
  return (
    <Tooltip content={tip}>
      <Button variant="ghost" size="icon-sm" className={cn("h-7 w-7", on && "bg-muted text-foreground")} aria-label={label} aria-pressed={on ?? undefined} onClick={onClick} disabled={disabled}>
        {children}
      </Button>
    </Tooltip>
  );
}

function LinkBar({ initial, onApply, onCancel }: { initial: { href: string; text: string; isNew: boolean }; onApply: (href: string, text: string) => void; onCancel: () => void }) {
  const [href, setHref] = useState(initial.href);
  const [text, setText] = useState(initial.text);
  const keys = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onApply(href, text);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  const field = "h-7 rounded border border-input bg-transparent px-2 text-xs outline-none focus:border-ring";
  return (
    <div className="flex flex-wrap items-center gap-1.5 border-b bg-muted/30 px-2 py-1.5" data-testid="jira-editor-link">
      <input autoFocus className={cn(field, "min-w-48 flex-1")} placeholder="Paste or type a link" value={href} onChange={(e) => setHref(e.target.value)} onKeyDown={keys} aria-label="Link address" />
      {initial.isNew && !initial.text && <input className={cn(field, "w-40")} placeholder="Text (optional)" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={keys} aria-label="Link text" />}
      <Button size="sm" className="h-7 text-xs" onClick={() => onApply(href, text)} disabled={!href.trim()}>
        {initial.isNew ? "Add" : "Save"}
      </Button>
      {!initial.isNew && (
        <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => onApply("", "")}>
          Remove
        </Button>
      )}
      <Button size="sm" variant="ghost" className="h-7 text-xs" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}
