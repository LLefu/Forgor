import { useMemo, type ReactNode } from "react";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import type { Nodes, PhrasingContent, RootContent } from "mdast";
import { ImageIcon } from "lucide-react";
import { openExternal } from "@/platform/os";
import { LinkText } from "./LinkText";
import { cn } from "@/lib/utils";

/**
 * Markdown (Bitbucket descriptions and comments) as React elements, built from
 * the syntax tree: raw HTML is shown as text and never inserted, links open in
 * the browser (http/https/mailto only), images are links (they usually need
 * the site's login). `rewriteText` lets the caller turn parts of text into
 * something else (Bitbucket's `@{account}` mentions into names).
 */
export function Markdown({ text, className, rewriteText }: { text: string; className?: string; rewriteText?: (text: string, inLink: boolean) => ReactNode }) {
  const tree = useMemo(() => fromMarkdown(text, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] }), [text]);
  return <div className={cn("markdown space-y-2 text-[13.5px] leading-relaxed", className)}>{blocks(tree.children, { rewriteText })}</div>;
}

type Ctx = { rewriteText?: (text: string, inLink: boolean) => ReactNode };

const safeUrl = (url: string | null | undefined) => (url && /^(https?:|mailto:)/i.test(url) ? url : null);

function A({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        void openExternal(href);
      }}
      className="text-primary underline underline-offset-2"
    >
      {children}
    </a>
  );
}

function blocks(nodes: RootContent[], ctx: Ctx): ReactNode[] {
  return nodes.map((n, i) => <Block key={i} node={n} ctx={ctx} />);
}

function inline(nodes: PhrasingContent[], ctx: Ctx, inLink = false): ReactNode[] {
  return nodes.map((n, i) => <Inline key={i} node={n} ctx={ctx} inLink={inLink} />);
}

function Block({ node: n, ctx }: { node: RootContent; ctx: Ctx }): ReactNode {
  switch (n.type) {
    case "paragraph":
      return <p className="whitespace-pre-wrap break-words">{inline(n.children, ctx)}</p>;
    case "heading": {
      const cls = n.depth <= 1 ? "text-lg font-semibold" : n.depth === 2 ? "text-base font-semibold" : "text-sm font-semibold";
      return <p className={cn("mt-3", cls)}>{inline(n.children, ctx)}</p>;
    }
    case "list": {
      const items = n.children.map((item, i) => (
        <li key={i} className={cn("[&>p]:min-h-0", typeof item.checked === "boolean" && "flex list-none items-start gap-2")}>
          {typeof item.checked === "boolean" && <input type="checkbox" checked={item.checked} readOnly disabled className="mt-1" />}
          <div className="min-w-0 space-y-1">{blocks(item.children, ctx)}</div>
        </li>
      ));
      return n.ordered ? (
        <ol className="list-decimal space-y-0.5 pl-5" start={n.start ?? 1}>
          {items}
        </ol>
      ) : (
        <ul className="list-disc space-y-0.5 pl-5">{items}</ul>
      );
    }
    case "code":
      return <pre className="overflow-x-auto rounded bg-muted p-2.5 font-mono text-[12px] leading-snug">{n.value}</pre>;
    case "blockquote":
      return <blockquote className="space-y-2 border-l-2 pl-3 text-muted-foreground">{blocks(n.children, ctx)}</blockquote>;
    case "thematicBreak":
      return <hr className="my-3" />;
    case "table":
      return (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <tbody>
              {n.children.map((row, r) => (
                <tr key={r}>
                  {row.children.map((cell, c) =>
                    r === 0 ? (
                      <th key={c} className="border bg-muted/50 px-2 py-1 text-left font-semibold">
                        {inline(cell.children, ctx)}
                      </th>
                    ) : (
                      <td key={c} className="border px-2 py-1 align-top">
                        {inline(cell.children, ctx)}
                      </td>
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    case "html":
      return <p className="whitespace-pre-wrap break-words font-mono text-[12px] text-muted-foreground">{n.value}</p>;
    default:
      return "children" in n ? <>{blocks((n as { children: RootContent[] }).children, ctx)}</> : null;
  }
}

function Inline({ node: n, ctx, inLink }: { node: Nodes; ctx: Ctx; inLink: boolean }): ReactNode {
  switch (n.type) {
    case "text":
      if (ctx.rewriteText) return <>{ctx.rewriteText(n.value, inLink)}</>;
      return inLink ? n.value : <LinkText text={n.value} />;
    case "strong":
      return <strong>{inline(n.children, ctx, inLink)}</strong>;
    case "emphasis":
      return <em>{inline(n.children, ctx, inLink)}</em>;
    case "delete":
      return <s>{inline(n.children, ctx, inLink)}</s>;
    case "inlineCode":
      return <code className="rounded bg-muted px-1 py-0.5 font-mono text-[12px]">{n.value}</code>;
    case "break":
      return <br />;
    case "link": {
      const href = safeUrl(n.url);
      return href ? <A href={href}>{inline(n.children, ctx, true)}</A> : <>{inline(n.children, ctx, inLink)}</>;
    }
    case "image": {
      const href = safeUrl(n.url);
      const label = (
        <span className="inline-flex items-center gap-1 rounded border px-1.5 text-xs">
          <ImageIcon className="size-3.5" /> {n.alt || "Image"}
        </span>
      );
      return href ? <A href={href}>{label}</A> : label;
    }
    case "html":
      // A line break inside a table cell (GFM has no other way): the one tag shown as what it means. Other HTML stays text.
      return /^<br\s*\/?>$/i.test(n.value.trim()) ? <br /> : <>{n.value}</>;
    default:
      return "children" in n ? <>{inline((n as { children: PhrasingContent[] }).children, ctx, inLink)}</> : "value" in n ? <>{String(n.value)}</> : null;
  }
}
