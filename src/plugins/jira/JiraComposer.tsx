import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Avatar, ComposeBox } from "@/components/Compose";
import { cn } from "@/lib/utils";
import type { AdfMention } from "@/lib/adf";
import type { JiraIssue } from "@/lib/jira";
import { searchUsers } from "./state";

/** "@" plus what's typed after it, right before the caret. */
const MENTION_AT = /(^|[\s(])@([\p{L}\p{N}._'-]{0,40})$/u;

/**
 * A comment / description box for a ticket: markdown, and "@" looks up people
 * who can see the ticket. A picked person is written `@Name` and remembered in
 * `mentions` (turned into a real Jira mention on save).
 */
export function JiraComposer({
  issue,
  value,
  mentions,
  onChange,
  onSubmit,
  onCancel,
  placeholder,
  submitLabel,
  busy,
  autoFocus,
  hint,
  testId,
}: {
  issue: JiraIssue;
  value: string;
  mentions: AdfMention[];
  onChange: (text: string, mentions: AdfMention[]) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  placeholder?: string;
  submitLabel?: string;
  busy?: boolean;
  autoFocus?: boolean;
  hint?: string;
  testId?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const { data: people = [] } = useQuery({
    queryKey: ["jira", "people", issue.site, issue.key, at?.query],
    enabled: at !== null,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    queryFn: () => searchUsers(issue, at!.query, "mention"),
  });
  const shown = at ? people.slice(0, 8) : [];

  /** Looks for "@name" right before the caret. */
  const look = (text = value) => {
    const el = ref.current;
    if (!el || el.selectionStart !== el.selectionEnd) return setAt(null);
    const m = MENTION_AT.exec(text.slice(0, el.selectionStart));
    if (!m) return setAt(null);
    setAt({ start: el.selectionStart - m[2].length - 1, query: m[2] });
    setActive(0);
  };

  const pick = (person: { accountId: string; displayName: string }) => {
    const el = ref.current;
    if (!at || !el) return;
    const insert = `@${person.displayName} `;
    const text = value.slice(0, at.start) + insert + value.slice(el.selectionStart);
    const next = mentions.some((m) => m.id === person.accountId && m.name === person.displayName) ? mentions : [...mentions, { id: person.accountId, name: person.displayName }];
    caretAfter.current = at.start + insert.length;
    onChange(text, next);
    setAt(null);
  };

  // After the picked name is in, the caret goes right after it, before anything else is typed.
  const caretAfter = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const caret = caretAfter.current;
    if (!el || caret === null) return;
    caretAfter.current = null;
    el.focus();
    el.setSelectionRange(caret, caret);
  }, [value]);

  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!shown.length) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + shown.length) % shown.length);
    } else if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab") {
      e.preventDefault();
      pick(shown[Math.min(active, shown.length - 1)]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      setAt(null);
    }
  };

  return (
    <ComposeBox
      textareaRef={ref}
      value={value}
      onChange={(text) => {
        onChange(text, mentions);
        requestAnimationFrame(() => look(text));
      }}
      onSelect={() => look()}
      onKeyDown={keyDown}
      onSubmit={onSubmit}
      onCancel={onCancel}
      placeholder={placeholder}
      submitLabel={submitLabel}
      busy={busy}
      autoFocus={autoFocus}
      hint={hint ?? "Markdown · @ to mention"}
      testId={testId}
    >
      {shown.length > 0 && (
        <ul className="absolute left-0 z-20 mt-1 w-72 rounded border bg-popover p-1 text-sm shadow-lg" role="listbox" data-testid="mention-list">
          {shown.map((p, i) => (
            <li key={p.accountId}>
              <button
                className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left", i === active && "bg-muted")}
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
    </ComposeBox>
  );
}
