import { describe, expect, it } from "vitest";
import { fileTree, parseDiff, treeOrder } from "./unifiedDiff";

const DIFF = `diff --git a/context/technical/architecture.md b/context/technical/architecture.md
index 1111111..2222222 100644
--- a/context/technical/architecture.md
+++ b/context/technical/architecture.md
@@ -75,3 +75,4 @@ Status on develop
   - \`Speakers\`
   - \`Table of Contents\`
+  - \`Text\` (LCN-35)
   - \`Text and Media\`
@@ -90,3 +91,1 @@
-old line
--- a SQL comment
-another
+new line
diff --git a/src/Text/index.tsx b/src/Text/index.tsx
new file mode 100644
index 0000000..3333333
--- /dev/null
+++ b/src/Text/index.tsx
@@ -0,0 +1,2 @@
+export const a = 1;
+export const b = 2;
\\ No newline at end of file
diff --git a/old.txt b/old.txt
deleted file mode 100644
--- a/old.txt
+++ /dev/null
@@ -1 +0,0 @@
-bye
diff --git a/img.png b/img.png
Binary files a/img.png and b/img.png differ
diff --git a/a.md b/b.md
similarity index 100%
rename from a.md
rename to b.md
`;

describe("parseDiff", () => {
  const files = parseDiff(DIFF);
  it("reads files, hunks and line numbers", () => {
    expect(files.map((f) => [f.path, f.status, f.added, f.removed])).toEqual([
      ["context/technical/architecture.md", "modified", 2, 3],
      ["src/Text/index.tsx", "added", 2, 0],
      ["old.txt", "removed", 0, 1],
      ["img.png", "modified", 0, 0],
      ["b.md", "renamed", 0, 0],
    ]);
    const [h1, h2] = files[0].hunks;
    expect(h1.lines.map((l) => [l.kind, l.old, l.new])).toEqual([
      ["ctx", 75, 75],
      ["ctx", 76, 76],
      ["add", null, 77],
      ["ctx", 77, 78],
    ]);
    expect(h2.lines.map((l) => [l.kind, l.old, l.new, l.text])).toEqual([
      ["del", 90, null, "old line"],
      ["del", 91, null, "-- a SQL comment"],
      ["del", 92, null, "another"],
      ["add", null, 91, "new line"],
    ]);
    expect(files[1].hunks[0].lines).toHaveLength(2); // no "\ No newline" line
    expect(files[3].binary).toBe(true);
    expect(files[4].oldPath).toBe("a.md");
  });

  it("builds a tree with joined single-child folders", () => {
    const tree = fileTree(files);
    expect(tree.map((n) => n.name)).toEqual(["context/technical", "src/Text", "b.md", "img.png", "old.txt"]);
    expect(treeOrder(tree).map((f) => f.path)).toEqual(["context/technical/architecture.md", "src/Text/index.tsx", "b.md", "img.png", "old.txt"]);
  });
});
