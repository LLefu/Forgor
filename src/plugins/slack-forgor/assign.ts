import type { OverviewAssign, OverviewRow } from "@/plugins/types";
import { folderFor, setLink, useSlackTodos, type SlackLink } from "./todos";
import { PLUGIN } from "./state";

/**
 * The Overview's "→ client" for Slack (2.1.1): a conversation waiting for the
 * user, or a todo made from a saved message, links its conversation (a
 * channel, a DM, a group DM) to the folder, so everything from there goes in
 * it (the todo links, removable in the folder panel).
 */
export function slackAssign(row: OverviewRow): OverviewAssign | null {
  let link: SlackLink | null = null;
  // The sender names a client too (rule 4: suggestion only).
  let author = "";
  if (row.todo) {
    if (row.todo.source?.plugin !== PLUGIN) return null;
    const m = useSlackTodos.getState().meta[row.todo.source.id];
    if (m) {
      link = { kind: "channel", id: m.channel, name: m.where };
      author = m.author;
    }
  } else {
    const channel = row.id.split(":")[1];
    if (channel && channel !== "threads") link = { kind: "channel", id: channel, name: row.title };
  }
  if (!link) return null;
  const l = link;
  const what = l.id.startsWith("C") ? l.name : l.id.startsWith("D") ? `messages with ${l.name}` : `the group message with ${l.name}`;
  return {
    what,
    hints: [l.name, author],
    async assign(folderId) {
      const before = folderFor(useSlackTodos.getState().links, { channel: l.id, user: "" });
      await setLink(l, folderId);
      return () => setLink(l, before);
    },
  };
}
