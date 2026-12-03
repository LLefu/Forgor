import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Editor, defaultValueCtx, editorViewCtx, rootAttrsCtx, rootCtx, type CmdKey } from "@milkdown/kit/core";
import {
  commonmark,
  createCodeBlockCommand,
  toggleEmphasisCommand,
  toggleInlineCodeCommand,
  toggleStrongCommand,
  wrapInBlockquoteCommand,
  wrapInBulletListCommand,
  wrapInHeadingCommand,
  wrapInOrderedListCommand,
} from "@milkdown/kit/preset/commonmark";
import { gfm, toggleStrikethroughCommand } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { listener, listenerCtx } from "@milkdown/kit/plugin/listener";
import { callCommand, getMarkdown } from "@milkdown/kit/utils";
import { Bold, Code, CodeSquare, Heading, Italic, List, ListOrdered, Loader2, Quote, Strikethrough } from "lucide-react";
import { Button } from "./ui/button";
import { Tooltip } from "./ui/tooltip";
import { cleanMarkdown } from "@/lib/markdown";
import { isMac, shortcutLabel } from "@/lib/keys";
import { cn } from "@/lib/utils";

/**
 * A small rich-text editor for markdown that lives elsewhere (a pull request's
 * description): formatting shows as formatting, not as markdown signs, and
 * markdown is what's saved. Plain Milkdown (commonmark + gfm), not Crepe: no
 * slash menu, blocks or images. Its root isn't `.milkdown`, so Crepe's reset
 * CSS (loaded by the note editor) doesn't reach it. ⌘/Ctrl+Enter saves, Esc
 * cancels.
 */
export function MarkdownEditor({
  initial,
  onSubmit,
  onCancel,
  busy = false,
  autoFocus,
  hint,
  testId,
}: {
  initial: string;
  onSubmit: (markdown: string) => void;
  onCancel?: () => void;
  busy?: boolean;
  autoFocus?: boolean;
  hint?: ReactNode;
  testId?: string;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const editor = useRef<Editor | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let alive = true;
    let made: Editor | null = null;
    void Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, mount.current!);
        ctx.set(rootAttrsCtx, { class: "md-editor" });
        ctx.set(defaultValueCtx, initial);
        ctx.get(listenerCtx);
      })
      .use(commonmark)
      .use(gfm)
      .use(history)
      .use(listener)
      .create()
      .then((e) => {
        made = e;
        if (!alive) return void e.destroy();
        editor.current = e;
        setReady(true);
        if (autoFocus) focus();
      });
    return () => {
      alive = false;
      editor.current = null;
      void made?.destroy();
    };
    // Made once; `initial` is only where it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // This editor's own view (in StrictMode a first, discarded editor can still be in the mount).
  const focus = () => editor.current?.action((ctx) => ctx.get(editorViewCtx).focus());
  const markdown = () => (editor.current ? cleanMarkdown(editor.current.action(getMarkdown())).trim() : null);
  const submit = () => {
    const md = markdown();
    if (md === null || busy) return;
    onSubmit(md);
  };
  const run = <T,>(key: CmdKey<T>, payload?: T) => {
    editor.current?.action(callCommand(key, payload));
    focus();
  };

  const keyDown = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (isMac ? e.metaKey : e.ctrlKey)) {
      e.preventDefault();
      e.stopPropagation();
      submit();
    } else if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };

  return (
    <div data-testid={testId}>
      <div className={cn("rounded border border-input focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/50", busy && "pointer-events-none opacity-70")} onKeyDownCapture={keyDown}>
        <div className="flex flex-wrap items-center gap-0.5 border-b px-1.5 py-1" onMouseDown={(e) => e.preventDefault()}>
          <Tool label="Heading" onClick={() => run(wrapInHeadingCommand.key, 3)}>
            <Heading />
          </Tool>
          <Tool label="Bold" keys="Mod+B" onClick={() => run(toggleStrongCommand.key)}>
            <Bold />
          </Tool>
          <Tool label="Italic" keys="Mod+I" onClick={() => run(toggleEmphasisCommand.key)}>
            <Italic />
          </Tool>
          <Tool label="Strikethrough" onClick={() => run(toggleStrikethroughCommand.key)}>
            <Strikethrough />
          </Tool>
          <Tool label="Code" keys="Mod+E" onClick={() => run(toggleInlineCodeCommand.key)}>
            <Code />
          </Tool>
          <span className="mx-0.5 h-4 w-px bg-border" />
          <Tool label="Bullet list" onClick={() => run(wrapInBulletListCommand.key)}>
            <List />
          </Tool>
          <Tool label="Numbered list" onClick={() => run(wrapInOrderedListCommand.key)}>
            <ListOrdered />
          </Tool>
          <Tool label="Quote" onClick={() => run(wrapInBlockquoteCommand.key)}>
            <Quote />
          </Tool>
          <Tool label="Code block" onClick={() => run(createCodeBlockCommand.key)}>
            <CodeSquare />
          </Tool>
        </div>
        <div
          ref={mount}
          data-testid="markdown-editor"
          className={cn(
            "max-h-[70vh] min-h-24 overflow-y-auto px-3 py-2.5 text-[13.5px] leading-relaxed",
            "[&_.ProseMirror]:min-h-20 [&_.ProseMirror]:space-y-2 [&_.ProseMirror]:outline-none",
            "[&_h1]:text-lg [&_h1]:font-semibold [&_h2]:text-base [&_h2]:font-semibold [&_h3]:text-sm [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold",
            "[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li>p]:my-0",
            "[&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground",
            "[&_pre]:overflow-x-auto [&_pre]:rounded [&_pre]:bg-muted [&_pre]:p-2.5 [&_pre]:font-mono [&_pre]:text-[12px]",
            "[&_:not(pre)>code]:rounded [&_:not(pre)>code]:bg-muted [&_:not(pre)>code]:px-1 [&_:not(pre)>code]:font-mono [&_:not(pre)>code]:text-[12px]",
            "[&_a]:text-primary [&_a]:underline [&_hr]:my-3 [&_table]:border-collapse [&_td]:border [&_td]:px-2 [&_th]:border [&_th]:px-2",
          )}
        />
      </div>
      <div className="mt-2 flex items-center gap-2">
        <Button size="sm" onClick={submit} disabled={busy || !ready} data-testid={testId && `${testId}-save`}>
          {busy && <Loader2 className="animate-spin" />} Save
        </Button>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <span className="ml-auto truncate text-[11px] text-muted-foreground">{hint ?? `${shortcutLabel("Mod+Enter")} to save`}</span>
      </div>
    </div>
  );
}

function Tool({ label, keys, onClick, children }: { label: string; keys?: string; onClick: () => void; children: ReactNode }) {
  return (
    <Tooltip content={keys ? `${label} (${shortcutLabel(keys)})` : label}>
      <Button variant="ghost" size="icon-sm" className="h-7 w-7" aria-label={label} onClick={onClick}>
        {children}
      </Button>
    </Tooltip>
  );
}
