import { describe, expect, it } from "vitest";
import { adfSchema, adfToDoc, docToAdf } from "./adfDoc";
import type { AdfNode } from "./jira";

const p = (...content: AdfNode[]): AdfNode => ({ type: "paragraph", content });
const t = (text: string, ...marks: string[]): AdfNode => (marks.length ? { type: "text", text, marks: marks.map((type) => ({ type })) } : { type: "text", text });
const doc = (...content: AdfNode[]) => ({ type: "doc", version: 1, content });

describe("adf ↔ editor document", () => {
  it("gives back the same document for what the editor edits", () => {
    const original = doc(
      { type: "heading", attrs: { level: 2 }, content: [t("Design")] },
      p(t("Some "), t("bold", "strong"), t(" and "), t("it", "em"), { type: "hardBreak" }, t("next line"), { type: "text", text: "link", marks: [{ type: "link", attrs: { href: "https://x.com/a" } }] }),
      { type: "orderedList", attrs: { order: 3 }, content: [{ type: "listItem", content: [p(t("one"))] }, { type: "listItem", content: [p(t("two")), { type: "bulletList", content: [{ type: "listItem", content: [p(t("nested"))] }] }] }] },
      { type: "blockquote", content: [p(t("quoted"))] },
      { type: "rule" },
      { type: "codeBlock", attrs: { language: "ts" }, content: [t("const a = 1;")] },
      {
        type: "taskList",
        attrs: { localId: "l1" },
        content: [
          { type: "taskItem", attrs: { localId: "i1", state: "DONE" }, content: [t("done")] },
          { type: "taskItem", attrs: { localId: "i2", state: "TODO" }, content: [t("todo")] },
        ],
      },
      p({ type: "mention", attrs: { id: "abc", text: "@Sanne", accessLevel: "" } }, t(" "), { type: "emoji", attrs: { shortName: ":smile:", text: "😄" } }),
    );
    expect(docToAdf(adfToDoc(original))).toEqual(original);
  });

  it("keeps what it can't edit (images, panels, tables, status) unchanged and in place", () => {
    const image: AdfNode = { type: "mediaSingle", attrs: { layout: "align-start", width: 324 }, content: [{ type: "media", attrs: { id: "abc", type: "file", collection: "", alt: "a.png" } }] };
    const panel: AdfNode = { type: "panel", attrs: { panelType: "info" }, content: [p(t("note"))] };
    const table: AdfNode = { type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content: [p(t("x"))] }] }] };
    const status: AdfNode = { type: "status", attrs: { text: "DONE", color: "green" } };
    const original = doc(p(t("before")), image, panel, table, p(t("state: "), status));
    const pm = adfToDoc(original);
    expect(pm.child(1).type.name).toBe("adfBlock");
    expect(pm.child(4).child(1).type.name).toBe("adfInline");
    expect(docToAdf(pm)).toEqual(original);
  });

  it("keeps unknown marks and turns a block that doesn't fit into an atom", () => {
    const annotated: AdfNode = { type: "text", text: "x", marks: [{ type: "annotation", attrs: { id: "1", annotationType: "inlineComment" } }] };
    const odd: AdfNode = { type: "bulletList", content: [{ type: "listItem", content: [{ type: "mediaSingle", content: [] }] }] };
    const original = doc(p(annotated), odd);
    const pm = adfToDoc(original);
    expect(pm.child(1).type.name).toBe("adfBlock");
    expect(docToAdf(pm)).toEqual(original);
  });

  it("an empty description is an empty paragraph, and saves as nothing", () => {
    const pm = adfToDoc(null);
    expect(pm.childCount).toBe(1);
    expect(docToAdf(pm)).toBeNull();
  });

  it("drops trailing empty lines and gives split task items their own id", () => {
    const s = adfSchema;
    const item = (text: string) => s.nodes.taskItem.create({ a: { localId: "same", state: "TODO" } }, s.text(text));
    const pm = s.nodes.doc.create(null, [s.nodes.taskList.create({ a: { localId: "l" } }, [item("a"), item("b")]), s.nodes.paragraph.create()]);
    const out = docToAdf(pm)!;
    expect(out.content).toHaveLength(1);
    const ids = out.content![0].content!.map((i) => i.attrs?.localId);
    expect(ids[0]).toBe("same");
    expect(ids[1]).not.toBe("same");
    expect(out.content![0].content![1].attrs?.state).toBe("TODO");
  });

  it("gives a new task list and its items a local id", () => {
    const s = adfSchema;
    const pm = s.nodes.doc.create(null, [s.nodes.taskList.create(null, [s.nodes.taskItem.create(null, s.text("a"))])]);
    const list = docToAdf(pm)!.content![0];
    expect(typeof list.attrs?.localId).toBe("string");
    expect(list.content![0].attrs).toMatchObject({ state: "TODO" });
    expect(typeof list.content![0].attrs?.localId).toBe("string");
  });
});
