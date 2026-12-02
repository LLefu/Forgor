import { describe, expect, it } from "vitest";
import { adfToMarkdown, markdownToAdf, adfToken } from "./adf";
import type { AdfNode } from "./jira";

const p = (...content: AdfNode[]): AdfNode => ({ type: "paragraph", content });
const t = (text: string, ...marks: string[]): AdfNode => (marks.length ? { type: "text", text, marks: marks.map((type) => ({ type })) } : { type: "text", text });
const doc = (...content: AdfNode[]) => ({ type: "doc", version: 1, content });

describe("adf ↔ markdown", () => {
  it("writes the common blocks and marks as markdown", () => {
    const { text } = adfToMarkdown(
      doc(
        { type: "heading", attrs: { level: 2 }, content: [t("Design")] },
        p(t("Some "), t("bold", "strong"), t(" and "), t("code", "code"), t(" and a "), { type: "text", text: "link", marks: [{ type: "link", attrs: { href: "https://x.com/a" } }] }),
        { type: "bulletList", content: [{ type: "listItem", content: [p(t("one"))] }, { type: "listItem", content: [p(t("two"))] }] },
        { type: "codeBlock", attrs: { language: "ts" }, content: [t("const a = 1;")] },
      ),
    );
    expect(text).toBe("## Design\n\nSome **bold** and `code` and a [link](https://x.com/a)\n\n- one\n- two\n\n```ts\nconst a = 1;\n```");
  });

  it("reads markdown back into the same document", () => {
    const original = doc(
      { type: "heading", attrs: { level: 2 }, content: [t("Design")] },
      p(t("Some "), t("bold", "strong"), t(" and "), t("it", "em"), t(" snake_case [x] *y*")),
      { type: "orderedList", content: [{ type: "listItem", content: [p(t("one"))] }, { type: "listItem", content: [p(t("two"))] }] },
      { type: "blockquote", content: [p(t("quoted"))] },
      { type: "rule" },
      { type: "codeBlock", attrs: { language: "ts" }, content: [t("const a = 1;")] },
    );
    expect(markdownToAdf(adfToMarkdown(original).text)).toEqual(original);
  });

  it("keeps what markdown can't say (images, panels) as tokens, in place", () => {
    const image: AdfNode = { type: "mediaSingle", attrs: { layout: "center" }, content: [{ type: "media", attrs: { id: "abc", type: "file", collection: "x", alt: "a -->b.png" } }] };
    const panel: AdfNode = { type: "panel", attrs: { panelType: "info" }, content: [p(t("note"))] };
    const status: AdfNode = { type: "status", attrs: { text: "DONE", color: "green" } };
    const original = doc(p(t("before")), image, panel, p(t("state: "), status));
    const { text } = adfToMarkdown(original);
    expect(text).toContain(adfToken(image));
    expect(text).not.toContain("a -->b"); // can't close the comment early
    expect(markdownToAdf(text)).toEqual(original);
    // Edited around them, they stay
    expect(markdownToAdf(text.replace("before", "after")).content![1]).toEqual(image);
  });

  it("mentions: @Name in the text, the ids next to it", () => {
    const original = doc(p(t("Hi "), { type: "mention", attrs: { id: "557:abc", text: "@Joachim Peschar", accessLevel: "" } }, t(", see this")));
    const { text, mentions } = adfToMarkdown(original);
    expect(text).toBe("Hi @Joachim Peschar, see this");
    expect(mentions).toEqual([{ id: "557:abc", name: "Joachim Peschar" }]);
    expect(markdownToAdf(text, mentions)).toEqual(original);
    // Without the id it's just text
    expect(markdownToAdf("Hi @Joachim Peschar").content![0].content).toEqual([t("Hi @Joachim Peschar")]);
  });

  it("tables: simple ones as GFM, others as tokens", () => {
    const cell = (type: string, s: string): AdfNode => ({ type, attrs: {}, content: [p(t(s))] });
    const table: AdfNode = {
      type: "table",
      attrs: { isNumberColumnEnabled: false, layout: "default" },
      content: [
        { type: "tableRow", content: [cell("tableHeader", "A"), cell("tableHeader", "B")] },
        { type: "tableRow", content: [cell("tableCell", "1"), cell("tableCell", "2|3")] },
      ],
    };
    const { text } = adfToMarkdown(doc(table));
    expect(text).toBe("| A | B |\n| --- | --- |\n| 1 | 2\\|3 |");
    expect(markdownToAdf(text)).toEqual(doc(table));
  });

  it("task lists and hard breaks", () => {
    const md = "- [ ] open\n- [x] done\n\nline one\\\nline two";
    const adf = markdownToAdf(md);
    expect(adf.content![0].type).toBe("taskList");
    expect(adf.content![0].content!.map((i) => i.attrs?.state)).toEqual(["TODO", "DONE"]);
    expect(adf.content![1]).toEqual(p(t("line one"), { type: "hardBreak" }, t("line two")));
    expect(adfToMarkdown({ type: "doc", content: adf.content }).text).toBe(md);
  });

  it("a paragraph starting like a list stays a paragraph", () => {
    const original = doc(p(t("- not a list")), p(t("1. nor this")), p(t("# nor a heading")));
    expect(markdownToAdf(adfToMarkdown(original).text)).toEqual(original);
  });
});
