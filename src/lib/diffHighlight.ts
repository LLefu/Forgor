import type { Parser } from "@lezer/common";
import { classHighlighter, highlightTree } from "@lezer/highlight";
import type { DiffFile, DiffHunk, DiffLine } from "./unifiedDiff";

/** A piece of a line and its highlight classes (`tok-keyword`…, styled in index.css `.code-colors`). */
export interface Token {
  text: string;
  cls: string;
}

/** Beyond this a file stays plain (parsing it would hold up the page). */
const MAX_LINES = 6000;

const parsers = new Map<string, Promise<Parser | null>>();

/** The parser for a file, by its name (CodeMirror's language list, loaded on demand); null when it has none. */
export function parserFor(path: string): Promise<Parser | null> {
  const name = path.split("/").pop() ?? path;
  const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : name;
  let p = parsers.get(ext);
  if (!p) {
    p = import("@codemirror/language-data")
      .then(async ({ languages }) => {
        const { LanguageDescription } = await import("@codemirror/language");
        const desc = LanguageDescription.matchFilename(languages, name);
        if (!desc) return null;
        const support = await desc.load();
        return support.language.parser;
      })
      .catch(() => null);
    parsers.set(ext, p);
  }
  return p;
}

/**
 * Each side of a hunk is highlighted as one piece of code (the new side:
 * context + added lines; the old side: context + removed), so strings and
 * comments over several lines come out right, then cut back into lines.
 */
export function highlightFile(parser: Parser, file: DiffFile): Map<DiffLine, Token[]> {
  const out = new Map<DiffLine, Token[]>();
  if (file.hunks.reduce((n, h) => n + h.lines.length, 0) > MAX_LINES) return out;
  for (const hunk of file.hunks) {
    side(parser, hunk, (l) => l.kind !== "del", out);
    side(parser, hunk, (l) => l.kind === "del", out);
  }
  return out;
}

function side(parser: Parser, hunk: DiffHunk, on: (l: DiffLine) => boolean, out: Map<DiffLine, Token[]>) {
  const lines = hunk.lines.filter(on);
  if (!lines.length) return;
  const code = lines.map((l) => l.text).join("\n");
  // Classes per character, from the parse.
  const classes: string[] = new Array(code.length).fill("");
  try {
    highlightTree(parser.parse(code), classHighlighter, (from, to, cls) => {
      for (let i = from; i < to; i++) classes[i] = cls;
    });
  } catch {
    return;
  }
  let at = 0;
  for (const line of lines) {
    // Context lines are on both sides: the new side's colors win.
    if (out.has(line)) {
      at += line.text.length + 1;
      continue;
    }
    const tokens: Token[] = [];
    for (let i = 0; i < line.text.length; i++) {
      const cls = classes[at + i];
      const last = tokens[tokens.length - 1];
      if (last && last.cls === cls) last.text += line.text[i];
      else tokens.push({ text: line.text[i], cls });
    }
    out.set(line, tokens);
    at += line.text.length + 1;
  }
}
