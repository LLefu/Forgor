import { describe, expect, it } from "vitest";
import { parser } from "@lezer/javascript";
import { highlightFile, parserFor } from "./diffHighlight";
import { parseDiff } from "./unifiedDiff";

const diff = `diff --git a/src/a.ts b/src/a.ts
--- a/src/a.ts
+++ b/src/a.ts
@@ -1,4 +1,4 @@
 const a = 1;
-/* old
-note */
+/* new
+note */
 return "x";
`;

describe("highlightFile", () => {
  it("colors each side as one piece of code, so a comment over two lines stays a comment", () => {
    const [file] = parseDiff(diff);
    const colors = highlightFile(parser, file);
    const lines = file.hunks[0].lines;
    const cls = (i: number) => colors.get(lines[i])!.map((t) => [t.text, t.cls]);
    expect(cls(0)).toContainEqual(["const", "tok-keyword"]);
    expect(cls(0)).toContainEqual(["1", "tok-number"]);
    // The second line of a block comment, on either side
    expect(cls(2)).toEqual([["note */", "tok-comment"]]);
    expect(cls(4)).toEqual([["note */", "tok-comment"]]);
    expect(colors.get(lines[5])!.map((t) => t.text).join("")).toBe(lines[5].text);
  });
  it("finds a language by the file's name, none for unknown ones", async () => {
    expect(await parserFor("src/app/x.tsx")).not.toBeNull();
    expect(await parserFor("styles/site.css")).not.toBeNull();
    expect(await parserFor("notes/file.zzz")).toBeNull();
  });
});
