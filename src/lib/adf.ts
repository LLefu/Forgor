import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { PhrasingContent, RootContent } from "mdast";
import type { AdfNode } from "./jira";

/**
 * Jira's rich text (ADF) ↔ markdown, for editing descriptions and writing
 * comments in a plain text box. What markdown can't say (images, panels,
 * expands, status lozenges, tables with more than text…) becomes a token
 * `<!-- jira:{…} -->` that is put back unchanged on save, so editing a
 * description never loses it. Mentions are written `@Name`; the names that
 * are mentions travel next to the text (`mentions`) and are turned back into
 * mention nodes on save.
 */

export interface AdfMention {
  /** Jira account id. */
  id: string;
  /** Display name, without the "@". */
  name: string;
}

const TOKEN = /^<!-- jira:(\{[\s\S]*\}) -->$/;

/** An ADF node as an opaque token (">" escaped so "-->" can't end the comment early). */
export const adfToken = (node: AdfNode) => `<!-- jira:${JSON.stringify(node).replace(/>/g, "\\u003e")} -->`;

function fromToken(html: string): AdfNode | null {
  const m = TOKEN.exec(html.trim());
  if (!m) return null;
  try {
    const node = JSON.parse(m[1]) as AdfNode;
    return node && typeof node.type === "string" ? node : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- ADF → markdown

const INLINE_ESCAPE = /[\\`*[\]<]/g;

function escapeText(text: string): string {
  return (
    text
      .replace(INLINE_ESCAPE, "\\$&")
      // "_" only where it could start or end emphasis (snake_case stays readable).
      .replace(/(^|\W)_|_(?=\W|$)/g, (m) => m.replace("_", "\\_"))
      .replace(/~~/g, "\\~\\~")
  );
}

/** A paragraph starting with "#", "-", "1." or ">" would become another block. */
const escapeLineStart = (line: string) =>
  line.replace(/^(\s*)(#{1,6}\s|[-+]\s|>)/, "$1\\$2").replace(/^(\s*\d+)([.)]\s)/, "$1\\$2");

function inlineMd(nodes: AdfNode[] | undefined, mentions: AdfMention[]): string {
  let out = "";
  for (const n of nodes ?? []) {
    switch (n.type) {
      case "text": {
        const marks = n.marks ?? [];
        const code = marks.some((m) => m.type === "code");
        let t = code ? "`" + (n.text ?? "").replace(/`/g, "") + "`" : escapeText(n.text ?? "");
        for (const m of marks) {
          if (m.type === "strong") t = `**${t}**`;
          else if (m.type === "em") t = `*${t}*`;
          else if (m.type === "strike") t = `~~${t}~~`;
        }
        const link = marks.find((m) => m.type === "link");
        if (link && typeof link.attrs?.href === "string") t = `[${t}](${String(link.attrs.href).replace(/[()\s]/g, encodeURIComponent)})`;
        out += t;
        break;
      }
      case "hardBreak":
        out += "\\\n";
        break;
      case "mention": {
        const name = String(n.attrs?.text ?? "").replace(/^@/, "");
        const id = String(n.attrs?.id ?? "");
        if (name && id) {
          if (!mentions.some((x) => x.id === id && x.name === name)) mentions.push({ id, name });
          out += `@${name}`;
        } else out += adfToken(n);
        break;
      }
      case "emoji":
        out += String(n.attrs?.text ?? n.attrs?.shortName ?? "");
        break;
      case "inlineCard":
        out += typeof n.attrs?.url === "string" ? String(n.attrs.url) : adfToken(n);
        break;
      default:
        out += adfToken(n);
    }
  }
  return out;
}

const indent = (text: string, by: string) => text.replace(/\n(?!\n)/g, `\n${by}`);

/** A GFM table when every cell is one plain paragraph and the first row is the header; else null. */
function tableMd(node: AdfNode, mentions: AdfMention[]): string | null {
  const rows = node.content ?? [];
  if (!rows.length || !(rows[0].content ?? []).every((c) => c.type === "tableHeader")) return null;
  const width = rows[0].content!.length;
  const lines: string[] = [];
  for (const row of rows) {
    const cells = row.content ?? [];
    if (cells.length !== width) return null;
    const texts: string[] = [];
    for (const cell of cells) {
      const kids = cell.content ?? [];
      if (kids.length > 1 || (kids[0] && kids[0].type !== "paragraph") || Number(cell.attrs?.colspan ?? 1) > 1 || Number(cell.attrs?.rowspan ?? 1) > 1) return null;
      texts.push(inlineMd(kids[0]?.content, mentions).replace(/\|/g, "\\|").replace(/\\\n/g, " "));
    }
    lines.push(`| ${texts.join(" | ")} |`);
    if (lines.length === 1) lines.push(`| ${texts.map(() => "---").join(" | ")} |`);
  }
  return lines.join("\n");
}

function blockMd(n: AdfNode, mentions: AdfMention[]): string {
  switch (n.type) {
    case "paragraph":
      return inlineMd(n.content, mentions).split("\n").map(escapeLineStart).join("\n");
    case "heading":
      return `${"#".repeat(Math.min(Math.max(Number(n.attrs?.level) || 1, 1), 6))} ${inlineMd(n.content, mentions)}`;
    case "bulletList":
    case "orderedList": {
      let num = Number(n.attrs?.order) || 1;
      return (n.content ?? [])
        .map((item) => {
          const marker = n.type === "bulletList" ? "- " : `${num++}. `;
          return marker + indent(blocksMd(item.content, mentions, "\n"), " ".repeat(marker.length));
        })
        .join("\n");
    }
    case "taskList":
      return (n.content ?? [])
        .map((item) =>
          item.type === "taskItem" ? `- [${item.attrs?.state === "DONE" ? "x" : " "}] ${inlineMd(item.content, mentions)}` : indent(blockMd(item, mentions), "  ").replace(/^/, "  "),
        )
        .join("\n");
    case "codeBlock": {
      const code = (n.content ?? []).map((t) => t.text ?? "").join("");
      const fence = code.includes("```") ? "~~~~" : "```";
      return `${fence}${typeof n.attrs?.language === "string" ? n.attrs.language : ""}\n${code}\n${fence}`;
    }
    case "blockquote":
      return blocksMd(n.content, mentions)
        .split("\n")
        .map((l) => (l ? `> ${l}` : ">"))
        .join("\n");
    case "rule":
      return "---";
    case "table":
      return tableMd(n, mentions) ?? adfToken(n);
    default:
      return adfToken(n);
  }
}

function blocksMd(nodes: AdfNode[] | undefined, mentions: AdfMention[], sep = "\n\n"): string {
  return (nodes ?? []).map((b) => blockMd(b, mentions)).join(sep);
}

/** An ADF document as markdown, plus the mentions in it. */
export function adfToMarkdown(doc: AdfNode | null | undefined): { text: string; mentions: AdfMention[] } {
  const mentions: AdfMention[] = [];
  return { text: blocksMd(doc?.content, mentions), mentions };
}

// ---------------------------------------------------------------- markdown → ADF

type Mark = NonNullable<AdfNode["marks"]>[number];

let localIds = 0;
const localId = () => `forgor-${Date.now().toString(36)}-${(localIds++).toString(36)}`;

function textNodes(text: string, marks: Mark[], mentions: AdfMention[]): AdfNode[] {
  if (!text) return [];
  const names = [...new Set(mentions.map((m) => m.name))].sort((a, b) => b.length - a.length);
  const out: AdfNode[] = [];
  const push = (t: string) => t && out.push(marks.length ? { type: "text", text: t, marks } : { type: "text", text: t });
  if (!names.length || marks.some((m) => m.type === "code")) {
    push(text);
    return out;
  }
  const re = new RegExp(`@(${names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}])`, "gu");
  let last = 0;
  for (const m of text.matchAll(re)) {
    push(text.slice(last, m.index));
    const who = mentions.find((x) => x.name === m[1])!;
    out.push({ type: "mention", attrs: { id: who.id, text: `@${who.name}`, accessLevel: "" } });
    last = m.index! + m[0].length;
  }
  push(text.slice(last));
  return out;
}

function inlineAdf(nodes: PhrasingContent[], marks: Mark[], mentions: AdfMention[]): AdfNode[] {
  const out: AdfNode[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "text":
        out.push(...textNodes(n.value, marks, mentions));
        break;
      case "strong":
        out.push(...inlineAdf(n.children, [...marks, { type: "strong" }], mentions));
        break;
      case "emphasis":
        out.push(...inlineAdf(n.children, [...marks, { type: "em" }], mentions));
        break;
      case "delete":
        out.push(...inlineAdf(n.children, [...marks, { type: "strike" }], mentions));
        break;
      case "inlineCode":
        // ADF: code can't be combined with other marks than link.
        if (n.value) out.push({ type: "text", text: n.value, marks: [...marks.filter((m) => m.type === "link"), { type: "code" }] });
        break;
      case "link":
        out.push(...inlineAdf(n.children, [...marks.filter((m) => m.type !== "link"), { type: "link", attrs: { href: n.url } }], mentions));
        break;
      case "image":
        out.push(...textNodes(n.alt || n.url, [...marks, { type: "link", attrs: { href: n.url } }], mentions));
        break;
      case "break":
        out.push({ type: "hardBreak" });
        break;
      case "html":
        out.push(fromToken(n.value) ?? { type: "text", text: n.value });
        break;
      default:
        if ("children" in n) out.push(...inlineAdf(n.children as PhrasingContent[], marks, mentions));
        else if ("value" in n && typeof n.value === "string") out.push(...textNodes(n.value, marks, mentions));
    }
  }
  return out;
}

/** A paragraph that is only tokens of block nodes (a description's image) is those blocks again. */
function tokenBlocks(nodes: PhrasingContent[]): AdfNode[] | null {
  const real = nodes.filter((n) => !(n.type === "text" && !n.value.trim()) && n.type !== "break");
  if (!real.length || !real.every((n) => n.type === "html")) return null;
  const blocks = real.map((n) => fromToken((n as { value: string }).value));
  return blocks.every((b) => b && !INLINE_TYPES.has(b.type)) ? (blocks as AdfNode[]) : null;
}

const INLINE_TYPES = new Set(["text", "mention", "emoji", "hardBreak", "inlineCard", "status", "date", "mediaInline", "placeholder"]);

function blockAdf(n: RootContent, mentions: AdfMention[]): AdfNode[] {
  switch (n.type) {
    case "paragraph": {
      const tokens = tokenBlocks(n.children);
      if (tokens) return tokens;
      const content = inlineAdf(n.children, [], mentions);
      return [{ type: "paragraph", content }];
    }
    case "heading":
      return [{ type: "heading", attrs: { level: n.depth }, content: inlineAdf(n.children, [], mentions) }];
    case "thematicBreak":
      return [{ type: "rule" }];
    case "code":
      return [{ type: "codeBlock", ...(n.lang ? { attrs: { language: n.lang } } : {}), ...(n.value ? { content: [{ type: "text", text: n.value }] } : {}) }];
    case "blockquote":
      return [{ type: "blockquote", content: n.children.flatMap((c) => blockAdf(c, mentions)) }];
    case "list": {
      if (n.children.some((i) => typeof i.checked === "boolean")) {
        return [
          {
            type: "taskList",
            attrs: { localId: localId() },
            content: n.children.map((item) => {
              const first = item.children.find((c) => c.type === "paragraph");
              return {
                type: "taskItem",
                attrs: { localId: localId(), state: item.checked ? "DONE" : "TODO" },
                content: first && first.type === "paragraph" ? inlineAdf(first.children, [], mentions) : [],
              };
            }),
          },
        ];
      }
      return [
        {
          type: n.ordered ? "orderedList" : "bulletList",
          ...(n.ordered && n.start && n.start !== 1 ? { attrs: { order: n.start } } : {}),
          content: n.children.map((item) => {
            const content = item.children.flatMap((c) => blockAdf(c, mentions));
            return { type: "listItem", content: content.length ? content : [{ type: "paragraph", content: [] }] };
          }),
        },
      ];
    }
    case "table":
      return [
        {
          type: "table",
          attrs: { isNumberColumnEnabled: false, layout: "default" },
          content: n.children.map((row, r) => ({
            type: "tableRow",
            content: row.children.map((cell) => ({ type: r === 0 ? "tableHeader" : "tableCell", attrs: {}, content: [{ type: "paragraph", content: inlineAdf(cell.children, [], mentions) }] })),
          })),
        },
      ];
    case "html": {
      const node = fromToken(n.value);
      return node ? [INLINE_TYPES.has(node.type) ? { type: "paragraph", content: [node] } : node] : [{ type: "paragraph", content: [{ type: "text", text: n.value }] }];
    }
    default:
      if ("children" in n) return (n.children as RootContent[]).flatMap((c) => blockAdf(c, mentions));
      if ("value" in n && typeof n.value === "string" && n.value) return [{ type: "paragraph", content: [{ type: "text", text: n.value }] }];
      return [];
  }
}

/** Markdown (with `@Name` for the given mentions) as an ADF document. */
export function markdownToAdf(text: string, mentions: AdfMention[] = []): AdfNode {
  const tree = fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
  return { type: "doc", version: 1, content: tree.children.flatMap((c) => blockAdf(c, mentions)) } as AdfNode & { version: number };
}

/** Mentions to keep: only names still written in the text. */
export const usedMentions = (text: string, mentions: AdfMention[]) => mentions.filter((m) => text.includes(`@${m.name}`));
