import { useState, type ReactNode } from "react";
import { format, formatDistanceToNowStrict } from "date-fns";
import { CheckCircle2, CircleCheck, Pencil, Reply, RotateCcw } from "lucide-react";
import { Avatar } from "@/components/Compose";
import { LinkText } from "@/components/LinkText";
import { Markdown } from "@/components/Markdown";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { mentionNames, withMentionIds, type PrComment, type PrPerson, type PullRequest } from "@/lib/bitbucket";
import { PrComposer, type Picked } from "./PrComposer";
import { addPrComment, editPrComment, resolvePrComment } from "./state";

export const when = (iso: string) => (iso ? format(new Date(iso), "d MMM yyyy, HH:mm") : "");
export const ago = (iso: string) => (iso ? `${formatDistanceToNowStrict(new Date(iso))} ago` : "");

/** Runs a change; failures are a toast (the page stays as it was). */
export async function run(what: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    return true;
  } catch (e) {
    showError(e, what);
    return false;
  }
}

/** A draft in a comment box: the text and who was picked with "@". */
export type Draft = { text: string; mentions: Picked[] };

/** An existing comment as a draft: `@{id}` back to `@Name`, those people picked again. */
function draftOf(raw: string, people: PrPerson[]): Draft {
  const mentions: Picked[] = [];
  for (const m of raw.matchAll(/@\{([^}\s]+)\}/g)) {
    const p = people.find((x) => x.accountId === m[1]);
    if (p?.accountId && !mentions.some((x) => x.accountId === p.accountId)) mentions.push({ accountId: p.accountId, name: p.name });
  }
  return { text: mentionNames(raw, people), mentions };
}

/** A comment's markdown, `@{account id}` shown as a name chip. */
export function CommentText({ raw, people }: { raw: string; people: PrPerson[] }) {
  // Inside a link, plain text: a URL in it mustn't become a link of its own.
  const rewrite = (text: string, inLink: boolean): ReactNode => {
    const plain = (t: string, key?: number) => (inLink ? t : <LinkText key={key} text={t} />);
    const parts = text.split(/(@\{[^}\s]+\})/g);
    if (parts.length === 1) return plain(text);
    return parts.map((part, i) => {
      const id = /^@\{([^}\s]+)\}$/.exec(part)?.[1];
      if (!id) return part ? plain(part, i) : null;
      const p = people.find((x) => x.accountId === id || x.uuid === `{${id}}`);
      return (
        <span key={i} className="rounded bg-primary/15 px-1 font-medium text-primary">
          @{p?.name ?? id}
        </span>
      );
    });
  };
  return <Markdown text={raw} rewriteText={rewrite} />;
}

/** Writes a new comment: on the PR, as a reply, or on a line. Closes itself when saved. */
export function NewComment({
  pr,
  parentId,
  inline,
  onDone,
  placeholder = "What do you want to say?",
  testId,
}: {
  pr: PullRequest;
  parentId?: number;
  inline?: { path: string; from?: number | null; to?: number | null };
  onDone: () => void;
  placeholder?: string;
  testId?: string;
}) {
  const [draft, setDraft] = useState<Draft>({ text: "", mentions: [] });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!draft.text.trim()) return;
    setBusy(true);
    const ok = await run("Couldn't add the comment", () => addPrComment(pr, withMentionIds(draft.text.trim(), draft.mentions), { parentId, inline }));
    setBusy(false);
    if (ok) onDone();
  };
  return (
    <PrComposer
      pr={pr}
      value={draft.text}
      mentions={draft.mentions}
      onChange={(text, mentions) => setDraft({ text, mentions })}
      onSubmit={() => void save()}
      onCancel={onDone}
      placeholder={placeholder}
      submitLabel={parentId ? "Reply" : "Comment"}
      busy={busy}
      autoFocus
      testId={testId}
    />
  );
}

/** A comment with its replies, like Bitbucket's: Reply, Resolve (top-level only), Edit (my own). */
export function CommentThread({ pr, root, replies, showPath = false }: { pr: PullRequest; root: PrComment; replies: PrComment[]; showPath?: boolean }) {
  const [replying, setReplying] = useState(false);
  const [open, setOpen] = useState(!root.resolved);
  // Resolving folds the thread, reopening unfolds it.
  const [wasResolved, setWasResolved] = useState(root.resolved);
  if (wasResolved !== root.resolved) {
    setWasResolved(root.resolved);
    setOpen(!root.resolved);
  }
  return (
    <div className={cn("rounded-md border", root.resolved && "bg-muted/30")} data-testid="pr-thread" data-id={root.id} data-resolved={root.resolved}>
      {showPath && root.inline && (
        <p className="truncate border-b px-3 py-1.5 font-mono text-[11.5px] text-muted-foreground" title={root.inline.path}>
          {root.inline.path}
          {(root.inline.to ?? root.inline.from) && `:${root.inline.to ?? root.inline.from}`}
        </p>
      )}
      {root.resolved && !open ? (
        <button className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted/50" onClick={() => setOpen(true)} data-testid="pr-thread-resolved">
          <CheckCircle2 className="size-3.5 text-success" /> Resolved: {root.author.name}, {replies.length ? `${replies.length + 1} comments` : "1 comment"}
        </button>
      ) : (
        <div className="space-y-3 p-3">
          <OneComment pr={pr} comment={root} onReply={() => setReplying(true)} canResolve />
          {replies.map((c) => (
            <div key={c.id} className="ml-9">
              <OneComment pr={pr} comment={c} onReply={() => setReplying(true)} />
            </div>
          ))}
          {replying && (
            <div className="ml-9">
              <NewComment pr={pr} parentId={root.id} onDone={() => setReplying(false)} placeholder="Reply…" testId="pr-reply-box" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function OneComment({ pr, comment: c, onReply, canResolve = false }: { pr: PullRequest; comment: PrComment; onReply: () => void; canResolve?: boolean }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = c.author.uuid === pr.me;
  if (c.deleted)
    return (
      <p className="flex items-center gap-2 text-xs italic text-muted-foreground">
        <Avatar name={c.author.name} src={c.author.avatar} size={22} /> This comment was deleted.
      </p>
    );
  const save = async () => {
    if (!draft?.text.trim()) return;
    setBusy(true);
    if (await run("Couldn't save the comment", () => editPrComment(pr, c.id, withMentionIds(draft.text.trim(), draft.mentions)))) setDraft(null);
    setBusy(false);
  };
  const resolve = async (on: boolean) => {
    setBusy(true);
    await run(on ? "Couldn't resolve the comment" : "Couldn't reopen the comment", () => resolvePrComment(pr, c.id, on));
    setBusy(false);
  };
  return (
    <div className="flex gap-3" data-testid="pr-comment">
      <Avatar name={c.author.name} src={c.author.avatar} className="mt-0.5" />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-baseline gap-2 text-xs">
          <span className="font-semibold">{c.author.name}</span>
          <span className="text-muted-foreground" title={when(c.created)}>
            {ago(c.created)}
          </span>
          {c.updated && c.updated !== c.created && Date.parse(c.updated) - Date.parse(c.created) > 60_000 && <span className="text-muted-foreground">(edited)</span>}
        </div>
        {draft ? (
          <PrComposer
            pr={pr}
            value={draft.text}
            mentions={draft.mentions}
            onChange={(text, mentions) => setDraft({ text, mentions })}
            onSubmit={() => void save()}
            onCancel={() => setDraft(null)}
            busy={busy}
            autoFocus
            testId="pr-comment-edit-box"
          />
        ) : (
          <>
            <CommentText raw={c.raw} people={pr.people} />
            <div className="mt-1 flex items-center gap-1">
              <Action icon={Reply} label="Reply" onClick={onReply} testId="pr-comment-reply" />
              {canResolve &&
                (c.resolved ? (
                  <Action icon={RotateCcw} label="Reopen" onClick={() => void resolve(false)} disabled={busy} testId="pr-comment-reopen" />
                ) : (
                  <Action icon={CircleCheck} label="Resolve" onClick={() => void resolve(true)} disabled={busy} testId="pr-comment-resolve" />
                ))}
              {mine && <Action icon={Pencil} label="Edit" onClick={() => setDraft(draftOf(c.raw, pr.people))} testId="pr-comment-edit" />}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Action({ icon: Icon, label, onClick, disabled, testId }: { icon: typeof Reply; label: string; onClick: () => void; disabled?: boolean; testId?: string }) {
  return (
    <button
      className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
    >
      <Icon className="size-3.5" /> {label}
    </button>
  );
}
