import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Avatar, ComposeBox } from "@/components/Compose";
import { cn } from "@/lib/utils";
import type { PrPerson, PullRequest } from "@/lib/bitbucket";
import { usePrPeople } from "./state";

/** "@" plus what's typed after it, right before the caret. */
const MENTION_AT = /(^|[\s(])@([\p{L}\p{N}._'-]{0,40})$/u;

export type Picked = { accountId: string; name: string };

/**
 * A comment box on a pull request: markdown, and "@" picks someone from the
 * workspace (or the people on the PR). A picked person is written `@Name` and
 * remembered in `mentions` (`withMentionIds` turns it into Bitbucket's
 * `@{account id}` on save).
 */
export function PrComposer({
  pr,
  value,
  mentions,
  onChange,
  onSubmit,
  onCancel,
  placeholder,
  submitLabel,
  busy,
  autoFocus,
  testId,
}: {
  pr: PullRequest;
  value: string;
  mentions: Picked[];
  onChange: (text: string, mentions: Picked[]) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  placeholder?: string;
  submitLabel?: string;
  busy?: boolean;
  autoFocus?: boolean;
  testId?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const [at, setAt] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const { data: people = pr.people } = usePrPeople(pr, true);
  const query = at?.query.toLowerCase() ?? "";
  const shown: PrPerson[] = at ? people.filter((p) => p.accountId && p.uuid !== pr.me && p.name.toLowerCase().includes(query)).slice(0, 8) : [];

  const look = (text = value) => {
    const el = ref.current;
    if (!el || el.selectionStart !== el.selectionEnd) return setAt(null);
    const m = MENTION_AT.exec(text.slice(0, el.selectionStart));
    if (!m) return setAt(null);
    setAt({ start: el.selectionStart - m[2].length - 1, query: m[2] });
    setActive(0);
  };

  const pick = (person: PrPerson) => {
    const el = ref.current;
    if (!at || !el || !person.accountId) return;
    const insert = `@${person.name} `;
    const text = value.slice(0, at.start) + insert + value.slice(el.selectionStart);
    const next = mentions.some((m) => m.accountId === person.accountId) ? mentions : [...mentions, { accountId: person.accountId, name: person.name }];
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
      hint="Markdown · @ to mention"
      testId={testId}
    >
      {shown.length > 0 && (
        <ul className="absolute left-0 z-20 mt-1 w-72 rounded border bg-popover p-1 text-sm shadow-lg" role="listbox" data-testid="mention-list">
          {shown.map((p, i) => (
            <li key={p.uuid}>
              <button
                className={cn("flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left", i === active && "bg-muted")}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(p)}
                role="option"
                aria-selected={i === active}
              >
                <Avatar name={p.name} src={p.avatar} size={20} /> {p.name}
              </button>
            </li>
          ))}
        </ul>
      )}
    </ComposeBox>
  );
}
