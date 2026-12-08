import { AtSign, Check, KeyRound, X } from "lucide-react";
import { Section } from "@/features/todos/TodosPage";
import { FolderSelect } from "@/features/folder/folderColors";
import { Segmented } from "@/features/themes/Segmented";
import { Button } from "@/components/ui/button";
import type { Folder, Todo } from "@/data/types";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { connectAccount, useGmail } from "./state";
import { folderFor, makeTodosFromBefore, senderLink, PLUGIN, setChosenLabels, setLink, setTodoMode, TODO_MODES, useGmailTodos, type TodoMode } from "./todos";

/** Settings: which threads become todos (off by default), the labels, and the ones from before. */
export function GmailTodoSettings() {
  const mode = useGmailTodos((s) => s.mode);
  const chosen = useGmailTodos((s) => s.chosen);
  const names = useGmailTodos((s) => s.labelNames);
  const before = useGmailTodos((s) => s.before);
  const needsModify = useGmailTodos((s) => s.needsModify);
  const error = useGmailTodos((s) => s.error);
  const accounts = useGmail((s) => s.accounts);
  const toggle = (name: string) => void setChosenLabels(chosen.includes(name) ? chosen.filter((n) => n !== name) : [...chosen, name]).catch(showError);
  return (
    <div className="space-y-2" data-testid="gmail-todos-settings">
      <div>
        <div className="text-[13px] font-medium">Make todos from</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          A thread you star, or give one of the labels below, becomes a Forgor todo. Only from now on; ticking it off here takes the star or label off in Gmail, and taking it off in Gmail ticks off the todo. Star it again and the same todo comes back. Forgor never sends, archives or deletes mail.
        </p>
      </div>
      <Segmented<TodoMode> label="Make todos from" value={mode} onChange={(m) => void setTodoMode(m).catch(showError)} testId="gmail-todos-mode" options={TODO_MODES} />
      {(mode === "labels" || mode === "both") && (
        <div className="flex flex-wrap gap-1.5" data-testid="gmail-todo-labels">
          {names.map((name) => {
            const on = chosen.includes(name);
            return (
              <button
                key={name}
                type="button"
                onClick={() => toggle(name)}
                aria-pressed={on}
                className={cn("inline-flex items-center gap-1 rounded border px-2 py-0.5 text-xs", on ? "border-foreground/30 bg-foreground/[0.07]" : "text-muted-foreground hover:bg-foreground/[0.04]")}
              >
                {on && <Check className="size-3" />}
                {name}
              </button>
            );
          })}
          {!names.length && <span className="text-xs text-muted-foreground">{accounts.length ? "No labels of your own in Gmail yet." : "Connect an account first."}</span>}
        </div>
      )}
      {mode !== "off" &&
        needsModify.map((email) => (
          <div key={email} className="flex items-center gap-2 rounded border px-3 py-2 text-xs" data-testid="gmail-needs-modify">
            <span className="min-w-0 flex-1">
              Forgor may only read {email} so far. To take the star or label off when you tick a todo off, Google asks you once to allow Forgor to change it. Todos are made either way.
            </span>
            <Button size="sm" variant="outline" onClick={() => void connectAccount(email).catch((e) => showError(e, "Couldn't get Google's permission"))}>
              <KeyRound /> Allow in Google
            </Button>
          </div>
        ))}
      {mode !== "off" && before.length > 0 && (
        <Button size="sm" variant="outline" onClick={() => void makeTodosFromBefore().catch(showError)} data-testid="gmail-todos-before">
          Make todos of {before.length} from before
        </Button>
      )}
      {mode !== "off" && error && <p className="text-xs text-muted-foreground">Gmail didn&apos;t answer the last check; it tries again in half a minute.</p>}
    </div>
  );
}

/** In a todo made from a Gmail thread: which folder mail from that sender (its domain, or its address for free mail) goes in. Nothing for other todos. */
export function GmailTodoSection({ todo }: { todo: Todo }) {
  const meta = useGmailTodos((s) => (todo.source?.plugin === PLUGIN ? s.meta[todo.source.id] : undefined));
  const links = useGmailTodos((s) => s.links);
  const accounts = useGmail((s) => s.accounts);
  if (!meta) return null;
  const link = senderLink(meta.from, accounts.map((a) => a.email));
  if (!link) return null;
  return (
    <div className="mb-3 space-y-1.5" data-testid="gmail-todo-section">
      <div className="text-xs font-medium text-muted-foreground">Folder for Gmail todos</div>
      <div className="flex items-center gap-2 text-xs">
        <span className="min-w-0 flex-1 truncate">From {link.includes("@") ? link : `@${link}`}</span>
        <FolderSelect value={folderFor(links, link)} onChange={(f) => void setLink(link, f).catch(showError)} noneLabel="No folder" testId="gmail-link-domain" className="w-44" />
      </div>
    </div>
  );
}

/** One empty list for every folder without links: a new `[]` per read made the store look changed on every render (React #185). */
const NO_LINKS: never[] = [];

/** In a folder's panel: the mail domains linked to it (only when there are some). */
export function FolderGmail({ folder }: { folder: Folder }) {
  const linked = useGmailTodos((s) => s.links[folder.id] ?? NO_LINKS);
  if (!linked.length) return null;
  return (
    <div data-testid="folder-gmail">
      <Section title="Mail from">
        <div className="flex flex-wrap items-center gap-1.5 px-2 pb-1.5 pt-0.5">
          {linked.map((d) => (
            <span key={d} className="inline-flex items-center gap-1 rounded border py-0.5 pl-1.5 pr-0.5 text-xs" data-testid="gmail-link-chip">
              <AtSign className="size-3 text-muted-foreground" />
              {d}
              <button className="rounded p-0.5 hover:bg-foreground/[0.06]" onClick={() => void setLink(d, null).catch(showError)} aria-label={`Unlink ${d}`}>
                <X className="size-3" />
              </button>
            </span>
          ))}
        </div>
      </Section>
    </div>
  );
}
