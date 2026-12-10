import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type InputHTMLAttributes } from "react";
import { AppWindow, Globe, History, Search, Star } from "lucide-react";
import { useUI } from "@/app/store";
import { cn } from "@/lib/utils";
import { ENGINES, hostOf, searchUrl, shownAddress } from "./address";
import { inlineCompletion, type Suggestion } from "./suggest";
import { openAddress, suggestionsFor, tabView, useBrowser } from "./state";

/** A site's icon (kept per host), else a globe. */
export function SiteIcon({ url, className }: { url: string; className?: string }) {
  const icon = useBrowser((s) => s.icons[hostOf(url)]);
  return icon ? <img src={icon} alt="" className={cn("size-4 shrink-0 rounded-sm", className)} /> : <Globe className={cn("size-4 shrink-0 text-muted-foreground", className)} />;
}

const KIND_ICON = { tab: AppWindow, favourite: Star, history: History };
const KIND_LABEL = { tab: "Switch to tab", favourite: "Favourite", history: "" };

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "onSubmit"> & {
  value: string;
  onChange: (text: string) => void;
  /** The browser tab this input belongs to (its suggestions open there; it isn't offered as "switch to tab"). */
  tab: string;
  /** After a suggestion was opened. */
  onPicked?: () => void;
  /** Suggestions only while this is true (the address bar: while editing). */
  active: boolean;
  /** Classes for the box the input sits in (the grey completion is drawn behind it with the same font). */
  boxClassName?: string;
  listClassName?: string;
};

/**
 * Enter with no suggestion picked and no completion submits the form around it.
 *
 * An address input with suggestions (open tabs, favourites, history) in a
 * list under it and the best one's rest in grey behind the caret: Tab or →
 * takes it, Enter opens it, ↑/↓ pick another, Esc closes the list.
 */
export const SuggestingInput = forwardRef<HTMLInputElement, Props>(function SuggestingInput(
  { value, onChange, tab, onPicked, active, boxClassName, listClassName, className, onKeyDown, ...rest },
  ref,
) {
  const input = useRef<HTMLInputElement>(null);
  useImperativeHandle(ref, () => input.current!);
  const [rows, setRows] = useState<Suggestion[]>([]);
  const [selected, setSelected] = useState(-1);
  /** The list only opens once something is typed (not for the address just put there, or the page behind would step aside). */
  const [closed, setClosed] = useState(true);
  /** The last change removed text: no completion then (it would put back what was just deleted). */
  const [deleting, setDeleting] = useState(false);
  const engine = useBrowser((s) => s.settings.engine);

  useEffect(() => {
    if (!active || !value.trim()) return setRows([]);
    let live = true;
    void suggestionsFor(value, tab).then((r) => live && setRows(r));
    return () => {
      live = false;
    };
  }, [value, active, tab]);
  useEffect(() => setSelected(-1), [value]);
  // Leaving the input (or it stops taking suggestions) closes the list until the next keystroke.
  useEffect(() => {
    if (!active) setClosed(true);
  }, [active]);

  const open = active && !closed && !!value.trim();
  const shown = open ? rows : [];
  const searchName = ENGINES.find((e) => e.id === engine)?.name ?? "the web";
  // The last row searches for exactly what was typed.
  const count = shown.length + (open ? 1 : 0);
  const completion = open && !deleting && selected < 0 ? inlineCompletion(value, shown) : null;
  const caretAtEnd = () => {
    const el = input.current;
    return !!el && el.selectionStart === value.length && el.selectionEnd === value.length;
  };

  const pick = (i: number, how: { newTab?: boolean; background?: boolean } = {}) => {
    const row = shown[i];
    if (!row) openAddress(searchUrl(value, engine), { tab, newTab: how.newTab, background: how.background });
    else if (row.kind === "tab" && row.tab && !how.newTab) useUI.getState().setView(tabView(row.tab));
    else openAddress(row.url, { tab, newTab: how.newTab, background: how.background });
    setClosed(true);
    onPicked?.();
  };

  return (
    <div className={cn("relative min-w-0 flex-1", boxClassName)}>
      {completion && (
        <div aria-hidden className={cn(className, "pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre")} data-testid="browser-completion">
          <span className="invisible">{value}</span>
          <span className="text-muted-foreground">{completion.rest}</span>
        </div>
      )}
      <input
        ref={input}
        {...rest}
        value={value}
        onChange={(e) => {
          setDeleting(e.target.value.length < value.length);
          setClosed(false);
          onChange(e.target.value);
        }}
        onKeyDown={(e) => {
          if (open && (e.key === "ArrowDown" || e.key === "ArrowUp") && count) {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            // -1 is what was typed: ↓ from the last row goes back to it, ↑ from it to the last row.
            setSelected((s) => {
              const next = s + step;
              return next >= count ? -1 : next < -1 ? count - 1 : next;
            });
            return;
          }
          if (completion && caretAtEnd() && (e.key === "Tab" || e.key === "ArrowRight") && !e.shiftKey) {
            e.preventDefault();
            onChange(value + completion.rest);
            return;
          }
          if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            if (selected >= 0) {
              e.preventDefault();
              pick(selected, { newTab: e.metaKey || e.ctrlKey });
              return;
            }
            if (completion) {
              e.preventDefault();
              openAddress(completion.url, { tab, newTab: e.metaKey || e.ctrlKey });
              setClosed(true);
              onPicked?.();
              return;
            }
          }
          if (e.key === "Escape" && open && (shown.length || selected >= 0)) {
            e.preventDefault();
            e.stopPropagation();
            setClosed(true);
            return;
          }
          onKeyDown?.(e);
        }}
        className={cn("relative", className)}
        role="combobox"
        aria-expanded={open && count > 0}
        aria-autocomplete="both"
      />
      {open && count > 0 && (
        <div role="listbox" className={cn("popup absolute left-0 right-0 top-full z-50 mt-1.5 p-1 text-[13px]", listClassName)} data-testid="browser-suggestions">
          {shown.map((r, i) => {
            const Kind = KIND_ICON[r.kind];
            return (
              <div
                key={`${r.kind}:${r.url}`}
                role="option"
                aria-selected={i === selected}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => setSelected(i)}
                onClick={(e) => pick(i, { newTab: e.metaKey || e.ctrlKey, background: e.metaKey || e.ctrlKey })}
                onAuxClick={(e) => e.button === 1 && pick(i, { newTab: true, background: true })}
                className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5", i === selected && "bg-accent")}
                data-testid="browser-suggestion"
                data-kind={r.kind}
              >
                <SiteIcon url={r.url} />
                <span className="truncate">{r.title || shownAddress(r.url)}</span>
                <span className="min-w-0 shrink truncate text-xs text-muted-foreground">{r.title ? shownAddress(r.url) : ""}</span>
                <span className="ml-auto flex shrink-0 items-center gap-1 pl-2 text-xs text-muted-foreground">
                  {KIND_LABEL[r.kind]}
                  {r.kind !== "history" && <Kind className="size-3.5" />}
                </span>
              </div>
            );
          })}
          <div
            role="option"
            aria-selected={selected === shown.length}
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setSelected(shown.length)}
            onClick={(e) => pick(shown.length, { newTab: e.metaKey || e.ctrlKey, background: e.metaKey || e.ctrlKey })}
            className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5", selected === shown.length && "bg-accent")}
            data-testid="browser-suggestion"
            data-kind="search"
          >
            <Search className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{value.trim()}</span>
            <span className="ml-auto shrink-0 pl-2 text-xs text-muted-foreground">Search {searchName}</span>
          </div>
        </div>
      )}
    </div>
  );
});
