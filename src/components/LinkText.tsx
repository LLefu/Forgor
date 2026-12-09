import { useLayoutEffect, useRef, useState } from "react";
import { openLink, openLinkInNewTab } from "@/app/links";
import { cn } from "@/lib/utils";

/**
 * Web addresses in plain text (a todo's description, a pull request's
 * description…) as links that open in the browser. Only http(s) and "www."
 * addresses; what ends a sentence (".", ",", ")"…) stays outside the link.
 */

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;

export type TextPart = { text: string; href?: string };

export function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0];
    // Trailing punctuation belongs to the sentence; a ")" only when the address has no "(" of its own.
    for (;;) {
      const end = url.at(-1)!;
      if (/[.,;:!?'"\]}>]/.test(end)) url = url.slice(0, -1);
      else if (end === ")" && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0)) url = url.slice(0, -1);
      else break;
    }
    if (/^www\.$/i.test(url) || /^https?:\/\/$/i.test(url)) continue;
    const start = m.index!;
    if (start > last) parts.push({ text: text.slice(last, start) });
    parts.push({ text: url, href: /^www\./i.test(url) ? `https://${url}` : url });
    last = start + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

/** Plain text with its web addresses as links. */
export function LinkText({ text }: { text: string }) {
  return (
    <>
      {linkify(text).map((p, i) =>
        p.href ? (
          <a
            key={i}
            href={p.href}
            className="text-primary underline underline-offset-2 hover:opacity-80"
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              void openLink(p.href!);
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.preventDefault();
              // A new tab (a browser tab next to this one), like a middle click anywhere.
              void openLinkInNewTab(p.href!);
            }}
            data-testid="text-link"
          >
            {p.text}
          </a>
        ) : (
          p.text
        ),
      )}
    </>
  );
}

/**
 * A multi-line text field whose links can be clicked: it shows the text with
 * links until you click elsewhere in it (or tab into it), then it's a plain
 * textarea with the cursor where you clicked. `onCommit` runs on blur.
 */
export function LinkTextarea({
  value,
  onChange,
  onCommit,
  placeholder,
  className,
  "aria-label": ariaLabel,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  onCommit: () => void;
  placeholder?: string;
  className?: string;
  "aria-label"?: string;
  testId?: string;
}) {
  const [editing, setEditing] = useState<{ caret: number } | null>(null);
  const shown = useRef<HTMLDivElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    if (!editing || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(editing.caret, editing.caret);
  }, [editing]);

  if (editing || !value)
    return (
      <textarea
        ref={area}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => !editing && setEditing({ caret: value.length })}
        onBlur={() => {
          setEditing(null);
          onCommit();
        }}
        placeholder={placeholder}
        className={className}
        aria-label={ariaLabel}
        data-testid={testId}
      />
    );

  /** Where in the text the click landed: the rendered text is the text itself, links included. */
  const caretAtClick = () => {
    const el = shown.current;
    // The selection of the window it's drawn in (tabs can be in a window of their own).
    const sel = (el?.ownerDocument ?? document).getSelection();
    if (!sel || !sel.anchorNode || !el || !el.contains(sel.anchorNode)) return value.length;
    const range = el.ownerDocument.createRange();
    range.setStart(el, 0);
    range.setEnd(sel.anchorNode, sel.anchorOffset);
    return Math.min(range.toString().length, value.length);
  };

  return (
    <div
      ref={shown}
      role="textbox"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-multiline
      onClick={() => setEditing({ caret: caretAtClick() })}
      onFocus={(e) => e.target === e.currentTarget && !e.currentTarget.matches(":hover") && setEditing({ caret: value.length })}
      className={cn(className, "cursor-text whitespace-pre-wrap break-words")}
      data-testid={testId && `${testId}-shown`}
    >
      <LinkText text={value} />
    </div>
  );
}
