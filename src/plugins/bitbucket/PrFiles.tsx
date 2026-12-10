import { Fragment, useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, FileCode2, FileMinus2, FilePen, FilePlus2, Folder, Loader2, MessageSquare, Plus } from "lucide-react";
import { cn } from "@/lib/utils";
import { LoadError } from "@/components/LoadError";
import { commentThreads, type PrComment, type PullRequest } from "@/lib/bitbucket";
import { fileTree, treeOrder, type DiffFile, type DiffLine, type FileTreeNode } from "@/lib/unifiedDiff";
import { CommentThread, NewComment } from "./PrComments";
import { usePrComments, usePrDiff } from "./state";
import { useOwnerWindow } from "@/app/windowContext";
import { highlightFile, parserFor, type Token } from "@/lib/diffHighlight";

/** Files over this many lines start folded (they still open with a click). */
const BIG_FILE = 400;

const STATUS_ICON = { added: FilePlus2, removed: FileMinus2, modified: FilePen, renamed: FileCode2 } as const;
const STATUS_CLS = { added: "text-success", removed: "text-destructive", modified: "text-muted-foreground", renamed: "text-primary" } as const;

type Thread = ReturnType<typeof commentThreads>[number];

/** A file's lines in color (by its name's language), once it's open; plain until then or without a language. */
function useDiffColors(file: DiffFile, open: boolean): Map<DiffLine, Token[]> | null {
  const [colors, setColors] = useState<{ file: DiffFile; map: Map<DiffLine, Token[]> } | null>(null);
  useEffect(() => {
    if (!open || file.binary || colors?.file === file) return;
    let live = true;
    void parserFor(file.path).then((parser) => {
      if (live && parser) setColors({ file, map: highlightFile(parser, file) });
    });
    return () => {
      live = false;
    };
  }, [file, open, colors]);
  return colors?.file === file ? colors.map : null;
}

function Code({ line, tokens }: { line: DiffLine; tokens: Token[] | undefined }) {
  if (!tokens) return <>{line.text}</>;
  return (
    <>
      {tokens.map((t, i) =>
        t.cls ? (
          <span key={i} className={t.cls}>
            {t.text}
          </span>
        ) : (
          <Fragment key={i}>{t.text}</Fragment>
        ),
      )}
    </>
  );
}

/** "Files changed": the file tree and every file's diff, with comments on their lines. */
export function PrFiles({ pr }: { pr: PullRequest }) {
  const { data: files, isLoading, error, refetch } = usePrDiff(pr, true);
  const { data: comments = [] } = usePrComments(pr);
  const tree = useMemo(() => fileTree(files ?? []), [files]);
  const ordered = useMemo(() => treeOrder(tree), [tree]);
  const inline = useMemo(() => commentThreads(comments).filter((t) => t.root.inline), [comments]);
  // The window the page is in (tabs can be in a window of their own).
  const { win } = useOwnerWindow();
  if (isLoading)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" /> Loading the changes…
      </p>
    );
  if (error) return <LoadError error={error} onRetry={refetch} />;
  if (!ordered.length) return <p className="text-sm text-muted-foreground">No changed files.</p>;
  const show = (path: string) => win.document.getElementById(fileAnchor(path))?.scrollIntoView({ block: "start", behavior: "smooth" });
  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]" data-testid="pr-files-tab">
      <nav className="min-w-0 lg:sticky lg:top-2 lg:max-h-[calc(100vh-8rem)] lg:self-start lg:overflow-y-auto" data-testid="pr-file-tree">
        <Tree nodes={tree} depth={0} onPick={show} comments={inline} />
      </nav>
      <div className="min-w-0 space-y-4">
        {ordered.map((f) => (
          <FileDiff key={f.path} pr={pr} file={f} threads={inline.filter((t) => t.root.inline!.path === f.path || t.root.inline!.path === f.oldPath)} />
        ))}
      </div>
    </div>
  );
}

const fileAnchor = (path: string) => `pr-file-${path.replace(/[^\w-]/g, "_")}`;

function Tree({ nodes, depth, onPick, comments }: { nodes: FileTreeNode[]; depth: number; onPick: (path: string) => void; comments: Thread[] }) {
  return (
    <ul className="text-[12.5px]">
      {nodes.map((n) =>
        n.file ? (
          <TreeFile key={n.file.path} name={n.name} file={n.file} depth={depth} onPick={onPick} count={comments.filter((t) => t.root.inline!.path === n.file!.path).length} />
        ) : (
          <TreeFolder key={n.name} node={n} depth={depth} onPick={onPick} comments={comments} />
        ),
      )}
    </ul>
  );
}

function TreeFolder({ node, depth, onPick, comments }: { node: FileTreeNode; depth: number; onPick: (path: string) => void; comments: Thread[] }) {
  const [open, setOpen] = useState(true);
  return (
    <li>
      <button className="flex w-full min-w-0 items-center gap-1 rounded px-1 py-0.5 text-left hover:bg-muted" style={{ paddingLeft: depth * 12 + 4 }} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />}
        <Folder className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="truncate" title={node.name}>
          {node.name}
        </span>
      </button>
      {open && <Tree nodes={node.children} depth={depth + 1} onPick={onPick} comments={comments} />}
    </li>
  );
}

function TreeFile({ name, file, depth, onPick, count }: { name: string; file: DiffFile; depth: number; onPick: (path: string) => void; count: number }) {
  const Icon = STATUS_ICON[file.status];
  return (
    <li>
      <button
        className="flex w-full min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-muted"
        style={{ paddingLeft: depth * 12 + 22 }}
        onClick={() => onPick(file.path)}
        title={file.path}
        data-testid="pr-tree-file"
      >
        <Icon className={cn("size-3.5 shrink-0", STATUS_CLS[file.status])} />
        <span className={cn("truncate", file.status === "removed" && "line-through decoration-muted-foreground/60")}>{name}</span>
        {count > 0 && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground">
            <MessageSquare className="size-3" /> {count}
          </span>
        )}
      </button>
    </li>
  );
}

/** Where a line comment goes: the new side's line, else the old side's. */
const onLine = (c: PrComment, l: DiffLine) => (c.inline!.to != null ? l.new != null && c.inline!.to === l.new && l.kind !== "del" : l.old != null && c.inline!.from === l.old && l.kind !== "add");

function FileDiff({ pr, file, threads }: { pr: PullRequest; file: DiffFile; threads: Thread[] }) {
  const lines = file.hunks.reduce((n, h) => n + h.lines.length, 0);
  const [open, setOpen] = useState(lines <= BIG_FILE);
  const [commenting, setCommenting] = useState<DiffLine | null>(null);
  const colors = useDiffColors(file, open);
  const Icon = STATUS_ICON[file.status];
  const all = file.hunks.flatMap((h) => h.lines);
  // Comments on lines this diff doesn't show (outdated, or outside the hunks): above the diff.
  const elsewhere = threads.filter((t) => !all.some((l) => onLine(t.root, l)));
  return (
    <section id={fileAnchor(file.path)} className="scroll-mt-2 overflow-hidden rounded-md border" data-testid="pr-file" data-path={file.path}>
      <button className="flex w-full min-w-0 items-center gap-2 border-b bg-muted/40 px-3 py-2 text-left hover:bg-muted/70" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? <ChevronDown className="size-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
        <Icon className={cn("size-4 shrink-0", STATUS_CLS[file.status])} />
        <span className="min-w-0 truncate font-mono text-[12.5px]" title={file.path}>
          {file.oldPath ? (
            <>
              <span className="text-muted-foreground">{file.oldPath} → </span>
              {file.path}
            </>
          ) : (
            file.path
          )}
        </span>
        <span className="ml-auto shrink-0 font-mono text-xs tabular-nums">
          <span className="text-success">+{file.added}</span> <span className="text-destructive">−{file.removed}</span>
        </span>
      </button>
      {open && (
        <>
          {elsewhere.length > 0 && (
            <div className="space-y-2 border-b p-3">
              {elsewhere.map((t) => (
                <CommentThread key={t.root.id} pr={pr} root={t.root} replies={t.replies} showPath />
              ))}
            </div>
          )}
          {file.binary ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">Binary file; not shown.</p>
          ) : file.hunks.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">{file.status === "renamed" ? "Renamed without changes." : "No changes to show."}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="code-colors w-full border-collapse font-mono text-[12px] leading-[1.55]">
                <tbody>
                  {file.hunks.map((h, hi) => (
                    <Fragment key={hi}>
                      <tr className="bg-primary/5 text-muted-foreground">
                        <td colSpan={3} className="px-3 py-1 text-[11.5px]">
                          {h.header}
                        </td>
                      </tr>
                      {h.lines.map((l, li) => {
                        const here = threads.filter((t) => onLine(t.root, l));
                        const isCommenting = commenting === l;
                        return (
                          <Fragment key={li}>
                            <tr className={cn("group", l.kind === "add" && "bg-success/10", l.kind === "del" && "bg-destructive/10")} data-testid="pr-diff-line" data-kind={l.kind}>
                              <td className="w-10 select-none px-2 text-right align-top text-muted-foreground/70">{l.old ?? ""}</td>
                              <td className="relative w-10 select-none px-2 text-right align-top text-muted-foreground/70">
                                {l.new ?? ""}
                                {pr.state === "OPEN" && (
                                  <button
                                    className="absolute -right-2 top-0 z-10 hidden size-[18px] items-center justify-center rounded bg-primary text-primary-foreground group-hover:flex"
                                    onClick={() => setCommenting(l)}
                                    aria-label="Comment on this line"
                                    data-testid="pr-line-comment"
                                  >
                                    <Plus className="size-3" />
                                  </button>
                                )}
                              </td>
                              <td className="whitespace-pre pl-4 pr-3">
                                <span className="mr-2 select-none text-muted-foreground/70">{l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}</span>
                                <Code line={l} tokens={colors?.get(l)} />
                              </td>
                            </tr>
                            {(here.length > 0 || isCommenting) && (
                              <tr>
                                <td colSpan={3} className="border-y bg-background px-3 py-2 font-sans">
                                  <div className="max-w-3xl space-y-2">
                                    {here.map((t) => (
                                      <CommentThread key={t.root.id} pr={pr} root={t.root} replies={t.replies} />
                                    ))}
                                    {isCommenting && (
                                      <NewComment
                                        pr={pr}
                                        inline={{ path: file.path, ...(l.kind === "del" ? { from: l.old } : { to: l.new }) }}
                                        onDone={() => setCommenting(null)}
                                        placeholder="Comment on this line…"
                                        testId="pr-line-comment-box"
                                      />
                                    )}
                                  </div>
                                </td>
                              </tr>
                            )}
                          </Fragment>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
