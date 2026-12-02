/** A unified diff (git's, as Bitbucket sends a pull request's) as files, hunks and numbered lines. */

export interface DiffLine {
  kind: "add" | "del" | "ctx";
  /** Line number on the old side (null for added lines). */
  old: number | null;
  /** Line number on the new side (null for removed lines). */
  new: number | null;
  text: string;
}

export interface DiffHunk {
  /** "@@ -76,6 +76,20 @@ Behaviour…" */
  header: string;
  lines: DiffLine[];
}

export interface DiffFile {
  /** The new path (the old one for a removed file). */
  path: string;
  /** Before a rename; else null. */
  oldPath: string | null;
  status: "added" | "removed" | "modified" | "renamed";
  binary: boolean;
  hunks: DiffHunk[];
  added: number;
  removed: number;
}

const unquote = (p: string) => (p.startsWith('"') && p.endsWith('"') ? p.slice(1, -1).replace(/\\(.)/g, "$1") : p);
const strip = (p: string) => unquote(p.trim()).replace(/^[ab]\//, "");

export function parseDiff(text: string): DiffFile[] {
  const files: DiffFile[] = [];
  let file: DiffFile | null = null;
  let hunk: DiffHunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  // Lines left in the hunk (from its header), so a removed "-- comment" isn't read as a "--- file" header.
  let oldLeft = 0;
  let newLeft = 0;
  for (const line of text.split("\n")) {
    if (hunk && file && (oldLeft > 0 || newLeft > 0 || line.startsWith("\\"))) {
      const kind = line[0];
      if (kind === "\\") continue; // "\ No newline at end of file"
      if (kind === "+") {
        hunk.lines.push({ kind: "add", old: null, new: newNo++, text: line.slice(1) });
        file.added++;
        newLeft--;
      } else if (kind === "-") {
        hunk.lines.push({ kind: "del", old: oldNo++, new: null, text: line.slice(1) });
        file.removed++;
        oldLeft--;
      } else {
        hunk.lines.push({ kind: "ctx", old: oldNo++, new: newNo++, text: line.slice(1) });
        oldLeft--;
        newLeft--;
      }
      continue;
    }
    hunk = null;
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git "?a\/(.+?)"? "?b\/(.+?)"?$/.exec(line);
      file = { path: m?.[2] ?? "", oldPath: m && m[1] !== m[2] ? m[1] : null, status: "modified", binary: false, hunks: [], added: 0, removed: 0 };
      files.push(file);
      continue;
    }
    if (!file) continue;
    if (line.startsWith("new file mode")) file.status = "added";
    else if (line.startsWith("deleted file mode")) file.status = "removed";
    else if (line.startsWith("rename from ")) file.oldPath = line.slice(12);
    else if (line.startsWith("rename to ")) file.path = line.slice(10);
    else if (line.startsWith("Binary files") || line.startsWith("GIT binary patch")) file.binary = true;
    else if (line.startsWith("--- ")) {
      if (line.slice(4).trim() === "/dev/null") file.status = "added";
    } else if (line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      if (p === "/dev/null") file.status = "removed";
      else file.path = strip(p);
    } else if (line.startsWith("@@")) {
      const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
      if (m) {
        oldNo = Number(m[1]);
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newNo = Number(m[3]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
        hunk = { header: line, lines: [] };
        file.hunks.push(hunk);
      }
    }
  }
  for (const f of files) {
    if (f.status === "modified" && f.oldPath && f.oldPath !== f.path) f.status = "renamed";
    if (f.status !== "renamed") f.oldPath = null;
  }
  return files;
}

export interface FileTreeNode {
  /** Folder: "context/technical" (single-child folders are joined); file: its name. */
  name: string;
  /** Files only. */
  file?: DiffFile;
  children: FileTreeNode[];
}

/** The changed files as a folder tree (folders first, by name), like Bitbucket's file list. */
export function fileTree(files: DiffFile[]): FileTreeNode[] {
  const root: FileTreeNode = { name: "", children: [] };
  for (const f of files) {
    const parts = f.path.split("/");
    let node = root;
    for (const dir of parts.slice(0, -1)) {
      let next = node.children.find((c) => !c.file && c.name === dir);
      if (!next) node.children.push((next = { name: dir, children: [] }));
      node = next;
    }
    node.children.push({ name: parts[parts.length - 1], file: f, children: [] });
  }
  const tidy = (n: FileTreeNode): FileTreeNode => {
    let node = { ...n, children: n.children.map(tidy) };
    // "context" with only "technical" in it → "context/technical"
    while (!node.file && node.children.length === 1 && !node.children[0].file && node.name) node = { ...node.children[0], name: `${node.name}/${node.children[0].name}` };
    node.children.sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name));
    return node;
  };
  return tidy(root).children;
}

/** Files in the tree's order (folders first), for listing the diffs in the same order. */
export function treeOrder(nodes: FileTreeNode[]): DiffFile[] {
  return nodes.flatMap((n) => (n.file ? [n.file] : treeOrder(n.children)));
}
