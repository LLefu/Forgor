import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { ChevronDown, ChevronRight, Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import { cn } from "@/lib/utils";
import { isMac } from "@/lib/keys";

/**
 * Small pieces the Jira and Bitbucket pages share: a person's initials, a
 * collapsible section and a box to write a comment in.
 */

const HUES = [210, 260, 330, 20, 140, 180, 290, 45];

/** A round avatar with a person's initials (pictures need the service's login; initials don't). */
/** A person's picture (`src`, e.g. Jira's or Bitbucket's avatar), else their initials on a color from their name; a picture that fails to load falls back to the initials. */
export function Avatar({ name, src, size = 28, className }: { name: string; src?: string | null; size?: number; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (src && failed !== src) {
    return (
      <img
        src={src}
        alt=""
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailed(src)}
        className={cn("inline-block shrink-0 select-none rounded-full bg-muted object-cover", className)}
        style={{ width: size, height: size }}
        aria-hidden
        title={name}
      />
    );
  }
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .filter((c) => /\p{L}/u.test(c))
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?";
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.charCodeAt(0)) | 0;
  const hue = HUES[Math.abs(hash) % HUES.length];
  return (
    <span
      className={cn("inline-flex shrink-0 select-none items-center justify-center rounded-full font-semibold text-white", className)}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: `hsl(${hue} 45% 45%)` }}
      aria-hidden
      title={name}
    >
      {initials}
    </span>
  );
}

/** A section with a header that folds it (Jira's "Description", "Activity"). */
export function Section({ title, right, children, defaultOpen = true, className, testId }: { title: ReactNode; right?: ReactNode; children: ReactNode; defaultOpen?: boolean; className?: string; testId?: string }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={cn("mt-6", className)} data-testid={testId}>
      <div className="group mb-2 flex items-center gap-1">
        <button className="-ml-1 flex items-center gap-1 rounded px-1 text-sm font-semibold hover:bg-muted" onClick={() => setOpen(!open)} aria-expanded={open}>
          {open ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
          {title}
        </button>
        <div className="ml-auto flex items-center gap-1">{right}</div>
      </div>
      {open && children}
    </section>
  );
}

/** A textarea that grows with its text. */
export function AutoTextarea({
  textareaRef,
  minRows = 3,
  className,
  ...props
}: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { textareaRef?: RefObject<HTMLTextAreaElement | null>; minRows?: number }) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? own;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight + 2, 600)}px`;
  }, [props.value, ref]);
  return (
    <textarea
      ref={ref}
      rows={minRows}
      className={cn(
        "block w-full resize-none rounded border border-input bg-transparent px-2.5 py-2 text-[13.5px] leading-relaxed outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50",
        className,
      )}
      {...props}
    />
  );
}

/**
 * A box to write in, with Save / Cancel. ⌘/Ctrl+Enter saves, Esc cancels.
 * `onKeyDown` runs first (a suggestion list takes the arrow keys and Enter).
 * `children` is drawn under the textarea (suggestions).
 */
export function ComposeBox({
  value,
  onChange,
  onSubmit,
  onCancel,
  placeholder,
  submitLabel = "Save",
  busy = false,
  autoFocus,
  textareaRef,
  onKeyDown,
  onSelect,
  hint,
  children,
  testId,
}: {
  value: string;
  onChange: (text: string) => void;
  onSubmit: () => void;
  onCancel?: () => void;
  placeholder?: string;
  submitLabel?: string;
  busy?: boolean;
  autoFocus?: boolean;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  onSelect?: () => void;
  hint?: ReactNode;
  children?: ReactNode;
  testId?: string;
}) {
  const own = useRef<HTMLTextAreaElement>(null);
  const ref = textareaRef ?? own;
  const keyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "Enter" && (isMac ? e.metaKey : e.ctrlKey)) {
      e.preventDefault();
      if (value.trim() && !busy) onSubmit();
    } else if (e.key === "Escape" && onCancel) {
      e.preventDefault();
      e.stopPropagation();
      onCancel();
    }
  };
  return (
    <div className="relative" data-testid={testId}>
      <AutoTextarea
        textareaRef={ref}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={keyDown}
        onSelect={onSelect}
        onClick={onSelect}
        placeholder={placeholder}
        autoFocus={autoFocus}
        disabled={busy}
      />
      {children}
      <div className="mt-2 flex items-center gap-2">
        <Button size="sm" onClick={onSubmit} disabled={!value.trim() || busy} data-testid={testId && `${testId}-save`}>
          {busy && <Loader2 className="animate-spin" />} {submitLabel}
        </Button>
        {onCancel && (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        {hint && <span className="ml-auto truncate text-[11px] text-muted-foreground">{hint}</span>}
      </div>
    </div>
  );
}

/** A comment box that looks like a one-line field until clicked. */
export function CollapsedCompose({ placeholder, onOpen, testId }: { placeholder: string; onOpen: () => void; testId?: string }) {
  return (
    <button className="w-full rounded border border-input px-2.5 py-2 text-left text-[13.5px] text-muted-foreground hover:border-ring/60" onClick={onOpen} data-testid={testId}>
      {placeholder}
    </button>
  );
}
