import { useState } from "react";
import { Hash, User, X } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Section } from "@/features/todos/TodosPage";
import { FolderSelect } from "@/features/folder/folderColors";
import { Segmented } from "@/features/themes/Segmented";
import { Button } from "@/components/ui/button";
import type { Folder, Todo } from "@/data/types";
import { showError } from "@/components/Toasts";
import { emojiName, folderFor, makeTodosFromBefore, PLUGIN, setEmoji, setLink, setTodoMode, TODO_MODES, useSlackTodos, type SlackLink, type TodoMode } from "./todos";

/** Settings: which of Slack's lists become todos (off by default), and the ones from before. */
export function SlackTodoSettings() {
  const mode = useSlackTodos((s) => s.mode);
  const before = useSlackTodos((s) => s.before);
  const error = useSlackTodos((s) => s.error);
  return (
    <div className="space-y-2" data-testid="slack-todos-settings">
      <div>
        <div className="text-[13px] font-medium">Make todos from</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          A message you save in Slack, or move to its To-dos, becomes a Forgor todo. Only what you save from now on; ticking it off here ticks it off in Slack, and the other way round. Forgor never writes messages in Slack.
        </p>
      </div>
      <Segmented<TodoMode> label="Make todos from" value={mode} onChange={(m) => void setTodoMode(m).catch(showError)} testId="slack-todos-mode" options={TODO_MODES} />
      {mode !== "off" && before.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => void makeTodosFromBefore().catch(showError)} data-testid="slack-todos-before">
          Make todos of {before.length} from before
        </Button>
      )}
      {mode !== "off" && error && <p className="text-xs text-muted-foreground">Slack didn&apos;t answer the last check; it tries again in a minute.</p>}
      {mode !== "off" && <EmojiSettings />}
    </div>
  );
}

/** The opt-in emoji on a message a todo was made from (off by default): which one, 👀 when the workspace lacks it. */
function EmojiSettings() {
  const emoji = useSlackTodos((s) => s.emoji);
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    if (draft === null) return;
    const name = emojiName(draft);
    setDraft(null);
    if (name && name !== emoji.name) void setEmoji({ name }).catch(showError);
  };
  return (
    <div className="space-y-1.5 pt-1" data-testid="slack-emoji-settings">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">React with an emoji</div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            When a todo is made from someone else&apos;s message, Forgor puts this emoji on it in Slack, so they see you have it. Not on your own messages or ones from before. Never a reply.
          </p>
        </div>
        <Switch checked={emoji.on} onCheckedChange={(on) => void setEmoji({ on }).catch(showError)} aria-label="React with an emoji" data-testid="slack-emoji-on" />
      </div>
      {emoji.on && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Emoji
          <Input
            value={draft ?? `:${emoji.name}:`}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={save}
            onKeyDown={(e) => e.key === "Enter" && save()}
            className="h-7 w-48 font-mono text-xs"
            aria-label="Emoji name"
            data-testid="slack-emoji-name"
          />
          <span>Slack&apos;s name; 👀 if your workspace doesn&apos;t have it</span>
        </label>
      )}
    </div>
  );
}

/** In a todo made from a Slack message: which folder todos from that channel or person go in. Nothing for other todos. */
export function SlackTodoSection({ todo }: { todo: Todo }) {
  const meta = useSlackTodos((s) => (todo.source?.plugin === PLUGIN ? s.meta[todo.source.id] : undefined));
  const links = useSlackTodos((s) => s.links);
  if (!meta) return null;
  const rows: { link: SlackLink; label: string }[] = [];
  if (meta.channel && meta.where) rows.push({ link: { kind: "channel", id: meta.channel, name: meta.where }, label: `From ${meta.where}` });
  if (meta.user && meta.author && meta.author !== meta.where) rows.push({ link: { kind: "person", id: meta.user, name: meta.author }, label: `From ${meta.author}` });
  if (!rows.length) return null;
  const linkedTo = (l: SlackLink) => folderFor(Object.fromEntries(Object.entries(links).map(([f, list]) => [f, list.filter((x) => x.kind === l.kind)])), l.kind === "channel" ? { channel: l.id, user: "" } : { channel: "", user: l.id });
  return (
    <div className="mb-3 space-y-1.5" data-testid="slack-todo-section">
      <div className="text-xs font-medium text-muted-foreground">Folder for Slack todos</div>
      {rows.map(({ link, label }) => (
        <div key={link.kind} className="flex items-center gap-2 text-xs">
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <FolderSelect value={linkedTo(link)} onChange={(f) => void setLink(link, f).catch(showError)} noneLabel="No folder" testId={`slack-link-${link.kind}`} className="w-44" />
        </div>
      ))}
    </div>
  );
}

/** One empty list for every folder without links: a new `[]` per read made the store look changed on every render (React #185). */
const NO_LINKS: never[] = [];

/** In a folder's panel: the Slack channels and people linked to it (only when there are some). */
export function FolderSlack({ folder }: { folder: Folder }) {
  const linked = useSlackTodos((s) => s.links[folder.id] ?? NO_LINKS);
  if (!linked.length) return null;
  return (
    <div data-testid="folder-slack">
      <Section title="Slack from">
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5 pt-0.5">
          {linked.map((l) => (
            <span key={`${l.kind}:${l.id}`} className="inline-flex items-center gap-1 rounded border py-0.5 pl-1.5 pr-0.5 text-xs" data-testid="slack-link-chip">
              {l.kind === "channel" ? <Hash className="size-3 text-muted-foreground" /> : <User className="size-3 text-muted-foreground" />}
              {l.name.replace(/^#/, "")}
              <button className="rounded p-0.5 hover:bg-foreground/[0.06]" onClick={() => void setLink(l, null).catch(showError)} aria-label={`Unlink ${l.name}`}>
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      </Section>
    </div>
  );
}
