import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Search as SearchIcon, FileText, CheckSquare, Circle, Clock } from "lucide-react";
import { useOverviewView } from "@/features/overview/viewStore";
import { search, EMPTY_FILTERS, HL_END, HL_START, type SearchFilters } from "@/data/search";
import { useFolders } from "@/app/queries";
import { useUI, type PageKind } from "@/app/store";
import { TodoRow } from "@/features/todos/TodoRow";
import { Section } from "@/features/todos/TodosPage";
import { basename, dirname } from "@/lib/paths";
import { FolderLabel, FolderSelect } from "@/features/folder/folderColors";
import { cn } from "@/lib/utils";
import { noteLinkProps } from "@/app/noteLink";
import { useItems, type Item } from "@/plugins/items";
import { enabledPlugins, pluginIcon, pluginView } from "@/plugins/host";
import type { PluginSearchResult } from "@/plugins/types";
import { PAGE_TABS } from "@/app/TabBar";
import { navItemOf } from "@/app/navPages";
import { completion, matchPages, topHit, type PageEntry } from "./rank";
import { matchItems } from "./items";

/** Renders a snippet with \u0001…\u0002 highlight markers as <mark>, without HTML injection. */
export function Snippet({ text: raw }: { text: string }) {
  // Strip markdown syntax (keeps highlight markers intact) so snippets read as plain text.
  const text = raw
    .replace(/\s?\^t-[a-z0-9]+/g, "")
    .replace(/\[\[([^\]|]+)(\|[^\]]*)?\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    // A snippet can start or end inside a link: drop the leftover "](url)" / "[".
    .replace(/\]\([^)\s]*\)?/g, "")
    .replace(/!?\[(?=[^\]]*$)/g, "")
    .replace(/(^|\s)#{1,6}\s/g, "$1")
    .replace(/(\*\*|__|~~|`)/g, "")
    .replace(/(^|\s)[-*+] \[[ xX]\] /g, "$1")
    .replace(/\s+/g, " ");
  const parts = text.split(new RegExp(`(${HL_START}[^${HL_END}]*${HL_END})`));
  return (
    <>
      {parts.map((p, i) =>
        p.startsWith(HL_START) ? (
          <mark key={i} className="rounded-sm bg-warning/30 px-0.5 text-foreground">
            {p.slice(1, -1)}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

/** A sidebar page as a search result (macOS Spotlight style: type "hub", Enter, you're in Hubspot). */
interface PageHit extends PageEntry {
  icon: React.ComponentType<{ className?: string }>;
  open: () => void;
}

/** Forgor's own pages, then every enabled plugin with a sidebar entry or shelf (by the label it shows, found by its plugin name too). */
function usePages(): PageHit[] {
  const pluginsOn = useUI((s) => s.settings.plugins);
  const setView = useUI((s) => s.setView);
  return useMemo(() => {
    void pluginsOn;
    const core: PageHit[] = CORE_PAGES.map((k) => ({
      id: k,
      label: PAGE_TABS[k].label,
      keywords: k === "all" ? ["tasks"] : [],
      icon: PAGE_TABS[k].icon,
      open: () => (k === "settings" ? useUI.getState().openSettings() : setView({ kind: k })),
    }));
    const plugins = enabledPlugins()
      .filter((p) => p.sidebar || p.sidebarShelf)
      .flatMap((p): PageHit[] => {
        const drawn = navItemOf(p.id);
        const first = p.pages ? Object.keys(p.pages)[0] : undefined;
        const target = drawn?.target ?? (first ? pluginView(p.id, first) : null);
        if (!target) return [];
        return [{ id: `plugin:${p.id}`, label: drawn?.label ?? p.name, keywords: [p.name], icon: pluginIcon(p.id), open: () => setView(target) }];
      });
    // The work log is a switch on the Overview, but people look for it by name.
    const workLog: PageHit = {
      id: "worklog",
      label: "Work log",
      keywords: ["hours", "time"],
      icon: Clock,
      open: () => {
        useOverviewView.getState().set({ mode: "worklog" });
        setView({ kind: "overview" });
      },
    };
    return [...core, workLog, ...plugins];
  }, [pluginsOn, setView]);
}

const CORE_PAGES: PageKind[] = ["overview", "all", "plugins", "trash", "settings"];

/**
 * Search box, filters and results (sidebar pages, notes, folders, todos and the
 * plugins' items: tickets, pull requests, mail…), in the search popup (⌘⇧F; the
 * Search page up to 1.9). The best match is highlighted and completed in grey
 * behind what was typed (only for show); ↑/↓ pick another, Enter opens it.
 * `onDone` is called after a result was opened.
 */
export function SearchPanel({ onDone }: { onDone?: () => void }) {
  const [text, setText] = useState("");
  const [debounced, setDebounced] = useState("");
  /** The kinds of results to show ("notes", "todos" or a plugin's id); empty = all (pages and folders only then). */
  const [types, setTypes] = useState<string[]>([]);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [openOnly, setOpenOnly] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  const { data: folders = [] } = useFolders();
  const { items } = useItems();
  const pages = usePages();
  const openFolder = useUI((s) => s.openFolder);
  const setView = useUI((s) => s.setView);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(text), 150);
    return () => clearTimeout(t);
  }, [text]);

  useEffect(() => {
    const focus = () => input.current?.focus();
    window.addEventListener("focus-search", focus);
    focus();
    return () => window.removeEventListener("focus-search", focus);
  }, []);

  const want = (t: string) => !types.length || types.includes(t);
  const folderPath = (folderId && folders.find((f) => f.id === folderId)?.path) || "";
  const kind: SearchFilters["kind"] | null = want("notes") && want("todos") ? "all" : want("notes") ? "notes" : want("todos") ? "todos" : null;
  const filters: SearchFilters = { ...EMPTY_FILTERS, kind: kind ?? "all", folderPath, status: openOnly ? "open" : null };
  const { data } = useQuery({
    queryKey: ["search", debounced, filters],
    queryFn: () => search(debounced, filters),
    enabled: kind !== null,
    placeholderData: (prev) => prev,
  });
  const notes = kind ? (data?.notes ?? []) : [];
  const todos = kind ? (data?.todos ?? []) : [];

  // Every plugin that has items is a kind of its own (Jira, Bitbucket, Gmail…).
  const sources = useMemo(() => {
    const seen = new Map<string, string>();
    for (const i of items) if (!seen.has(i.source)) seen.set(i.source, i.sourceName);
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [items]);
  const pluginTypes = types.filter((t) => t !== "notes" && t !== "todos");
  const pluginKey = pluginTypes.join();
  const itemHits = useMemo(
    () => (!types.length || pluginTypes.length ? matchItems(items, debounced, { folderPath, sources: pluginTypes, openOnly }, folders) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, debounced, folderPath, pluginKey, openOnly, types.length, folders],
  );

  const q = debounced.trim().toLowerCase();
  const plain = !types.length && !folderId; // pages and folders only without filters
  const pluginResults = usePluginResults(debounced, plain && !openOnly);
  const pageHits = plain ? matchPages(pages, debounced).slice(0, 5) : [];
  const folderHits =
    q && plain
      ? folders
          .filter((f) => f.path.toLowerCase().includes(q))
          .sort((a, b) => Number(!basename(a.path).toLowerCase().startsWith(q)) - Number(!basename(b.path).toLowerCase().startsWith(q)))
          .slice(0, 8)
      : [];
  const hasQuery = !!q || !!folderId || openOnly;

  // Every result in display order, for the best match, ↑/↓ and Enter.
  const done = (fn: () => void) => () => {
    fn();
    onDone?.();
  };
  const results: { title: string; open: () => void }[] = [
    ...pageHits.map((p) => ({ title: p.label, open: done(p.open) })),
    ...notes.map(({ note }) => ({ title: note.title, open: done(() => setView({ kind: "note", id: note.id })) })),
    ...folderHits.map((f) => ({ title: basename(f.path), open: done(() => openFolder(f.id)) })),
    ...todos.map(({ todo }) => ({ title: todo.title, open: done(() => useUI.getState().openTodo(todo.id)) })),
    ...itemHits.map((i) => ({ title: i.title || "", open: done(() => i.open()) })),
    ...pluginResults.flatMap((g) => g.results.map((r) => ({ title: r.title, open: done(r.open) }))),
  ];
  const resultsKey = results.map((r) => r.title).join("\n");
  const best = topHit(
    results.map((r) => r.title),
    text,
  );
  // A new search starts on its best match again.
  useEffect(() => setPicked(null), [resultsKey]);
  const selected = picked !== null && picked < results.length ? picked : best;
  const ghost = selected >= 0 && text === debounced ? completion(text, results[selected].title) : null;
  const nothing = results.length === 0;
  let n = 0; // running index while drawing the sections
  const at = () => n++;

  useEffect(() => {
    list.current?.querySelector(`[data-result="${selected}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      results[selected]?.open();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!results.length) return;
      e.preventDefault();
      const step = e.key === "ArrowDown" ? 1 : -1;
      setPicked((selected + step + results.length) % results.length);
    }
  };

  const toggleType = (t: string) => setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const chips = [
    { id: "notes", label: "Notes", icon: FileText },
    { id: "todos", label: "Todos", icon: CheckSquare },
    ...sources.map((s) => ({ id: s.id, label: s.name, icon: pluginIcon(s.id) })),
  ];
  const row = (i: number) => cn("rounded px-2 py-2", i === selected ? "bg-accent text-accent-foreground" : "hover:bg-muted");

  return (
    <div className="p-2">
      <div className="relative">
        <SearchIcon className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        {/* The completion, drawn behind the input in the same font: what was typed (invisible), then the grey rest. */}
        {ghost && (
          <div aria-hidden className="pointer-events-none absolute inset-y-0 left-0 right-3 flex items-center overflow-hidden whitespace-pre pl-9 text-[15px]" data-testid="search-completion">
            <span className="invisible">{text}</span>
            <span className={cn("text-muted-foreground", ghost.whole && "rounded-sm bg-muted")}>{ghost.rest}</span>
          </div>
        )}
        <input
          ref={input}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search pages, notes, todos, tickets, pull requests…"
          className="relative h-10 w-full rounded border border-input bg-transparent pl-9 pr-3 text-[15px] outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
          data-testid="search-input"
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-1.5" data-testid="search-filters">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show">
          {chips.map(({ id, label, icon: Icon }) => (
            <Chip key={id} on={types.includes(id)} onClick={() => toggleType(id)} testId="search-type">
              <Icon /> {label}
            </Chip>
          ))}
        </div>
        <span className="mx-1 h-5 w-px bg-border" />
        <FolderSelect value={folderId} onChange={setFolderId} noneLabel="All folders" className="h-7 rounded-full border-input px-2.5 text-xs" testId="search-folder" />
        <Chip on={openOnly} onClick={() => setOpenOnly(!openOnly)} title="Leave out finished todos, tickets and pull requests" testId="search-open-only">
          <Circle /> Open only
        </Chip>
      </div>

      <div className="mt-6" ref={list}>
        {!hasQuery && <p className="py-10 text-center text-sm text-muted-foreground">Type to find a page, note, todo, or what your plugins bring in (tickets, pull requests, mail…).</p>}
        {hasQuery && nothing && <p className="py-10 text-center text-sm text-muted-foreground">No results.</p>}
        {pageHits.length > 0 && (
          <Section title="Pages" count={pageHits.length}>
            {pageHits.map((p) => {
              const i = at();
              return (
                <button key={p.id} data-result={i} onClick={results[i].open} className={cn("flex w-full items-center gap-2 text-left text-[13.5px] font-medium", row(i))} data-testid="search-page-hit">
                  <p.icon className="size-4 shrink-0" />
                  {p.label}
                  {p.keywords[0] && p.keywords[0] !== p.label && <span className="ml-auto text-xs font-normal text-muted-foreground">{p.keywords[0]}</span>}
                </button>
              );
            })}
          </Section>
        )}
        {notes.length > 0 && (
          <Section title="Notes" count={notes.length}>
            {notes.map(({ note, snippet }) => {
              const i = at();
              return (
                <button key={note.id} data-result={i} {...noteLinkProps(note.id, onDone)} className={cn("block w-full text-left", row(i))} data-testid="search-note-hit">
                  <div className="flex items-center gap-2 text-[13.5px] font-medium">
                    <FileText className="size-4 text-muted-foreground" /> {note.title}
                    <span className="ml-auto text-xs font-normal text-muted-foreground">{dirname(note.path)}</span>
                  </div>
                  {snippet && (
                    <p className="mt-0.5 line-clamp-2 pl-6 text-xs text-muted-foreground">
                      <Snippet text={snippet} />
                    </p>
                  )}
                </button>
              );
            })}
          </Section>
        )}
        {folderHits.length > 0 && (
          <Section title="Folders" count={folderHits.length}>
            {folderHits.map((f) => {
              const i = at();
              return (
                <button key={f.id} data-result={i} onClick={results[i].open} className={cn("flex w-full items-center gap-2 text-left text-[13.5px]", row(i))} data-testid="search-folder-hit">
                  <FolderLabel folderId={f.id} className="font-medium [&_svg]:size-4" />
                  {dirname(f.path) && <span className="ml-auto text-xs text-muted-foreground">{dirname(f.path)}</span>}
                </button>
              );
            })}
          </Section>
        )}
        {todos.length > 0 && (
          <Section title="Todos" count={todos.length}>
            {/* Opening a todo (but not ticking its checkbox) counts as "done" for the floating search. */}
            <div onClick={(e) => onDone && !(e.target as HTMLElement).closest("[role=checkbox], button[aria-label]") && onDone()}>
              {todos.map(({ todo }) => {
                const i = at();
                return (
                  <div key={todo.id} data-result={i} className={cn("rounded", i === selected && "bg-accent")}>
                    <TodoRow todo={todo} />
                  </div>
                );
              })}
            </div>
          </Section>
        )}
        {itemHits.length > 0 && (
          <Section title="From plugins" count={itemHits.length}>
            {itemHits.map((item) => {
              const i = at();
              return <ItemHit key={`${item.source}:${item.id}`} item={item} index={i} className={row(i)} onOpen={results[i].open} />;
            })}
          </Section>
        )}
        {pluginResults.map((g) => (
          <Section key={g.plugin} title={g.title} count={g.results.length}>
            {g.results.map((r) => {
              const i = at();
              return <PluginResultHit key={r.id} plugin={g.plugin} result={r} index={i} className={row(i)} onOpen={results[i].open} />;
            })}
          </Section>
        ))}
      </div>
    </div>
  );
}

/** Built-in plugins' own results (`searchResults`: the Browser's favourites, history and open tabs), per plugin. */
function usePluginResults(text: string, on: boolean): { plugin: string; title: string; results: PluginSearchResult[] }[] {
  const pluginsOn = useUI((s) => s.settings.plugins);
  const sources = useMemo(() => {
    void pluginsOn;
    return enabledPlugins().flatMap((p) => (p.searchResults ? [{ plugin: p.id, ...p.searchResults }] : []));
  }, [pluginsOn]);
  const q = text.trim();
  const { data } = useQuery({
    queryKey: ["plugin-search", q, sources.map((s) => s.plugin).join()],
    queryFn: () =>
      Promise.all(
        sources.map(async (s) => ({
          plugin: s.plugin,
          title: s.title,
          results: await s.find(q).catch((e) => {
            console.warn(`Search: ${s.plugin} failed`, e);
            return [];
          }),
        })),
      ),
    enabled: on && !!q && sources.length > 0,
    placeholderData: (prev) => prev,
  });
  if (!on || !q) return [];
  return (data ?? []).filter((g) => g.results.length);
}

function PluginResultHit({ plugin, result, index, className, onOpen }: { plugin: string; result: PluginSearchResult; index: number; className: string; onOpen: () => void }) {
  const Icon = pluginIcon(plugin);
  return (
    <button onClick={onOpen} data-result={index} className={cn("flex w-full items-center gap-2 text-left text-[13.5px]", className)} data-testid="search-plugin-hit">
      {result.image ? <img src={result.image} alt="" className="size-4 shrink-0 rounded-sm" /> : <Icon className="size-4 shrink-0 text-muted-foreground" />}
      <span className="truncate font-medium">{result.title || result.detail || "Untitled"}</span>
      {result.detail && <span className="ml-auto max-w-[45%] shrink-0 truncate pl-3 text-xs text-muted-foreground">{result.detail}</span>}
    </button>
  );
}

/** A one-click filter: click again to turn it off. */
function Chip({ on, onClick, title, testId, children }: { on: boolean; onClick: () => void; title?: string; testId?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      title={title}
      data-testid={testId}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors [&_svg]:size-3.5",
        on ? "border-primary/50 bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** A plugin's item (ticket, pull request, mail…): its source's icon, key, title, and where it's from. */
function ItemHit({ item, index, className, onOpen }: { item: Item; index: number; className: string; onOpen: () => void }) {
  const Icon = pluginIcon(item.source);
  return (
    <button onClick={onOpen} data-result={index} className={cn("flex w-full items-center gap-2 text-left text-[13.5px]", className)} data-testid="search-item-hit">
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      {item.key && <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{item.key}</span>}
      <span className={item.done ? "truncate font-medium text-muted-foreground line-through" : "truncate font-medium"}>{item.title || "Untitled"}</span>
      <span className="ml-auto shrink-0 pl-3 text-xs text-muted-foreground">{[item.status, item.sourceName].filter(Boolean).join(" · ")}</span>
    </button>
  );
}
