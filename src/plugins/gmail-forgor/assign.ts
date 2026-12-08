import type { OverviewAssign, OverviewRow } from "@/plugins/types";
import { folderFor, senderLink, setLink, useGmailTodos } from "./todos";
import { PLUGIN, useGmail } from "./state";

/**
 * The Overview's "→ client" for Gmail (2.1.1): a thread with new mail, or a
 * todo made from a thread, links its sender to the folder: the domain, or the
 * address for free mail and the user's own domains (the todo links,
 * removable in the folder panel). Mail from there goes in that folder from
 * then on.
 */
export function gmailAssign(row: OverviewRow): OverviewAssign | null {
  let from: string | null;
  if (row.todo) {
    if (row.todo.source?.plugin !== PLUGIN) return null;
    from = useGmailTodos.getState().meta[row.todo.source.id]?.from ?? null;
  } else {
    from = useGmail.getState().threads.find((t) => `${t.email}:${t.threadId}` === row.id)?.from ?? null;
  }
  if (!from) return null;
  const link = senderLink(from, useGmail.getState().accounts.map((a) => a.email));
  if (!link) return null;
  return {
    what: link.includes("@") ? `mail from ${link}` : `mail from @${link}`,
    hints: [link, from],
    async assign(folderId) {
      const before = folderFor(useGmailTodos.getState().links, link);
      await setLink(link, folderId);
      return () => setLink(link, before);
    },
  };
}
