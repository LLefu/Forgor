import { create } from "zustand";
import { onAppEvent } from "@/app/events";
import { onRefresh } from "@/app/refresh";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { createTodo, listTodos, setDone, updateTodo } from "@/data/todos";
import type { Todo } from "@/data/types";
import { markSlackSaved, onSlackEvent, reactSlack, setSlackSaved, type SlackSavedItem } from "@/platform/slackView";
import { showError } from "@/components/Toasts";
import { queryClient } from "@/app/queries";

/**
 * Slack's saved messages and to-dos as Forgor todos (Slack Forgor 1.2.0), only when the user turns it on
 * (`mode`, off by default) and only for what's saved after that: the first check takes stock, and older ones
 * only become todos through "Make todos of N from before". Both ways: a todo ticked off in Forgor is ticked off
 * in Slack (`saved.update`, like Slack's own checkmark); one that's done or gone in Slack ticks the todo off
 * after two checks in a row (a single failed or partial list never does). The folder only comes from a link
 * the user made (a channel or a person → a folder), never a guess. Forgor never writes messages in Slack; the
 * only thing it adds there is the opt-in emoji reaction (`EmojiSetting`).
 */

export const PLUGIN = "slack-forgor";
export type TodoMode = "off" | "todo" | "saved" | "both";
export const TODO_MODES: { value: TodoMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "todo", label: "To-dos" },
  { value: "saved", label: "Saved" },
  { value: "both", label: "Both" },
];

/** What's kept about each Slack message Forgor has seen (for the folder links and sending ticks back). */
export interface SavedMeta {
  kind: "saved" | "todo";
  channel: string;
  where: string;
  user: string;
  author: string;
}

export interface SyncState {
  /** Ids seen while syncing was on (null: take stock at the next check). */
  known: string[] | null;
  /** Todo source id → checks in a row it was missing from Slack's open lists. */
  missing: Record<string, number>;
  meta: Record<string, SavedMeta>;
  /**
   * Source ids seen gone from Slack's wanted lists after their todo was done or deleted: coming back
   * (put on the to-do list again) reopens the done todo, or makes a new one for a deleted todo.
   */
  gone: string[];
  /** Source ids Forgor has made a todo for (so one missing from `todos` was deleted, not never made). */
  made: string[];
}

/** A folder's links: messages in these channels, or written by these people, go in that folder. */
export interface SlackLink {
  kind: "channel" | "person";
  id: string;
  name: string;
}
export type Links = Record<string, SlackLink[]>;

const KEY = { mode: "todos.mode", state: "todos.state", links: "todos.links", emoji: "todos.emoji" };

/**
 * An emoji reaction on a message when a todo is made from it (2.1.1, off by default): the user's choice
 * of emoji (👀 when the workspace doesn't have it), never on their own messages or on older saves
 * ("from before"). Forgor never writes text in Slack.
 */
export interface EmojiSetting {
  on: boolean;
  /** Slack's name for it, without colons ("eyes", "white_check_mark"). */
  name: string;
}
export const DEFAULT_EMOJI: EmojiSetting = { on: false, name: "eyes" };
/** ":White_Check_Mark: " → "white_check_mark"; anything Slack wouldn't take → "". */
export const emojiName = (s: string) => {
  const n = s.trim().replace(/^:+|:+$/g, "").toLowerCase();
  return n.length <= 64 && /^[a-z0-9_+'-]+$/.test(n) ? n : "";
};
export const EMPTY_STATE: SyncState = { known: null, missing: {}, meta: {}, gone: [], made: [] };
/** Done or gone in Slack this many checks in a row ticks the todo off. */
export const MISSING_CHECKS = 2;

export const sourceId = (i: Pick<SlackSavedItem, "team" | "channel" | "ts">) => `${i.team}/${i.channel}/${i.ts}`;
export function parseSourceId(id: string): { team: string; channel: string; ts: string } | null {
  const m = /^([A-Z0-9]+)\/([A-Z0-9]+)\/(\d+\.\d+)$/.exec(id);
  return m ? { team: m[1], channel: m[2], ts: m[3] } : null;
}

const wanted = (mode: TodoMode, i: SlackSavedItem) => mode === "both" || (mode === "todo" ? i.kind === "todo" : mode === "saved" && i.kind === "saved");

/** The todo's title: the message's first line, cut short; else who it's from. */
export function todoTitle(i: Pick<SlackSavedItem, "text" | "author" | "where">): string {
  const line = i.text.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  if (!line) return `Slack message from ${i.author || i.where || "someone"}`;
  return line.length > 120 ? `${line.slice(0, 117).trimEnd()}…` : line;
}

/** The folder a link puts it in: its channel first, then who wrote it. */
export function folderFor(links: Links, i: Pick<SlackSavedItem, "channel" | "user">): string | null {
  for (const [folder, list] of Object.entries(links)) if (list.some((l) => l.kind === "channel" && l.id === i.channel)) return folder;
  if (i.user) for (const [folder, list] of Object.entries(links)) if (list.some((l) => l.kind === "person" && l.id === i.user)) return folder;
  return null;
}

/**
 * One check of Slack's open lists against Forgor's todos. `todos`: the plugin's todos (not in the Trash).
 * `create`: new ones to make; `complete`: todo ids to tick off; `reopen`: done todo ids whose message is on
 * Slack's list again; `before`: wanted ones from before syncing was on that have no todo (for "Make todos
 * of N from before").
 *
 * Coming back counts only after the message was seen gone (`state.gone`): right after a tick in Forgor,
 * Slack may still list it for a moment, and a delete in Forgor leaves it on Slack's list, so reacting to
 * "listed" alone would undo the tick or the delete at once.
 */
export function planSync(input: { mode: TodoMode; items: SlackSavedItem[]; state: SyncState; todos: { id: string; sourceId: string; done: boolean }[] }) {
  const { mode, items, todos } = input;
  const state: SyncState = {
    known: input.state.known ? [...input.state.known] : null,
    missing: { ...input.state.missing },
    meta: { ...input.state.meta },
    gone: [...(input.state.gone ?? [])],
    made: [...(input.state.made ?? [])],
  };
  const want = [...new Map(items.filter((i) => wanted(mode, i)).map((i) => [sourceId(i), i])).values()];
  const wantIds = new Set(want.map(sourceId));
  const hasTodo = new Set(todos.map((t) => t.sourceId));
  // Todos made before `made` existed (Slack Forgor 1.2.0) count as made too.
  const made = new Set([...state.made, ...hasTodo]);
  const gone = new Set(state.gone);
  const create: SlackSavedItem[] = [];
  const before: SlackSavedItem[] = [];
  const reopen: string[] = [];
  if (state.known === null) state.known = [...wantIds];
  else {
    const known = new Set(state.known);
    for (const i of want) {
      const id = sourceId(i);
      if (hasTodo.has(id)) continue;
      if (made.has(id)) {
        // Its todo was deleted in Forgor: only saved again (gone, then back) makes a new one.
        if (gone.has(id)) {
          create.push(i);
          gone.delete(id);
        }
        continue;
      }
      (known.has(id) ? before : create).push(i);
    }
    state.known = [...new Set([...state.known, ...wantIds])].slice(-2000);
  }
  if (!before.length && input.state.known === null) before.push(...want.filter((i) => !hasTodo.has(sourceId(i)) && !made.has(sourceId(i))));
  for (const i of items) state.meta[sourceId(i)] = { kind: i.kind, channel: i.channel, where: i.where, user: i.user, author: i.author };
  // A deleted todo's message that left Slack's list: the next time it's listed, it's saved again.
  for (const id of made) if (!hasTodo.has(id) && !wantIds.has(id)) gone.add(id);
  const open = new Set(items.map(sourceId));
  const complete: string[] = [];
  for (const t of todos) {
    if (t.done) {
      delete state.missing[t.sourceId];
      if (!wantIds.has(t.sourceId)) gone.add(t.sourceId);
      else if (gone.has(t.sourceId)) {
        // On Slack's list again after it was dealt with: the same todo comes back.
        reopen.push(t.id);
        gone.delete(t.sourceId);
      }
      continue;
    }
    gone.delete(t.sourceId);
    if (open.has(t.sourceId)) {
      delete state.missing[t.sourceId];
      continue;
    }
    const n = (state.missing[t.sourceId] ?? 0) + 1;
    if (n >= MISSING_CHECKS) {
      complete.push(t.id);
      delete state.missing[t.sourceId];
      gone.add(t.sourceId);
    } else state.missing[t.sourceId] = n;
  }
  for (const i of create) made.add(sourceId(i));
  state.made = [...made].slice(-2000);
  const keepMade = new Set(state.made);
  state.gone = [...gone].filter((id) => keepMade.has(id));
  // Keep what's needed: items still open in Slack and todos made from them.
  const keep = new Set([...open, ...todos.map((t) => t.sourceId)]);
  for (const id of Object.keys(state.meta)) if (!keep.has(id)) delete state.meta[id];
  return { create, complete, reopen, before, state };
}

/** The settings page's view of it. */
export const useSlackTodos = create<{ mode: TodoMode; before: SlackSavedItem[]; links: Links; error: boolean; meta: Record<string, SavedMeta>; emoji: EmojiSetting }>(() => ({
  emoji: DEFAULT_EMOJI,
  mode: "off",
  before: [],
  links: {},
  error: false,
  meta: {},
}));

const loadState = async (): Promise<SyncState> => ({ ...EMPTY_STATE, ...(await getPluginValue<Partial<SyncState>>(PLUGIN, KEY.state, {})) });

/**
 * The todo description's first line: who wrote it and where. A DM's `where` is the other person's name
 * ("Marc in Marc:" before 2.1.1), so a DM says only who; a group DM's is a list of names, so it says
 * "in a group message".
 */
export function fromLine(i: Pick<SlackSavedItem, "author" | "where" | "channel">): string {
  const dm = i.channel.startsWith("D");
  const channel = i.where.startsWith("#") || i.where === "Channel";
  if (!i.author) return dm || !i.where ? "" : `${i.where}:`;
  if (dm) return `${i.author}:`;
  if (channel) return `${i.author} in ${i.where}:`;
  return `${i.author} in a group message:`;
}

async function newTodo(i: SlackSavedItem, links: Links) {
  const lines = [fromLine(i), "", i.text].filter((l, n) => n > 0 || l);
  await createTodo({
    title: todoTitle(i),
    description: lines.join("\n").trim(),
    folderId: folderFor(links, i),
    source: { plugin: PLUGIN, id: sourceId(i), url: i.url || null, label: "Slack" },
  });
}

const slackTodos = (all: Todo[]) => all.filter((t) => !t.deletedAt && t.source?.plugin === PLUGIN);

export async function setEmoji(patch: Partial<EmojiSetting>) {
  const emoji = { ...useSlackTodos.getState().emoji, ...patch };
  emoji.name = emojiName(emoji.name) || DEFAULT_EMOJI.name;
  useSlackTodos.setState({ emoji });
  await setPluginValue(PLUGIN, KEY.emoji, emoji);
}

/** Turns syncing on or off (or to other lists): a new choice takes stock again, so nothing old becomes a todo. */
export async function setTodoMode(mode: TodoMode) {
  const was = useSlackTodos.getState().mode;
  if (mode === was) return;
  useSlackTodos.setState({ mode, before: [] });
  await setPluginValue(PLUGIN, KEY.mode, mode);
  const state = await loadState();
  await setPluginValue(PLUGIN, KEY.state, { ...state, known: null, missing: {} });
  await setSlackSaved(mode !== "off");
}

/** "Make todos of N from before": the saved messages / to-dos that were already there when syncing started. */
export async function makeTodosFromBefore() {
  const { before, links } = useSlackTodos.getState();
  const have = new Set(slackTodos(await listTodos()).map((t) => t.source!.id));
  for (const i of before) if (!have.has(sourceId(i))) await newTodo(i, links);
  useSlackTodos.setState({ before: [] });
}

/** Links a channel or person to a folder (or `folder` null: unlinks it); the open todos from it move along. */
export async function setLink(link: SlackLink, folder: string | null) {
  const links: Links = {};
  for (const [f, list] of Object.entries(useSlackTodos.getState().links)) {
    const rest = list.filter((l) => !(l.kind === link.kind && l.id === link.id));
    if (rest.length) links[f] = rest;
  }
  if (folder) links[folder] = [...(links[folder] ?? []), link];
  useSlackTodos.setState({ links });
  await setPluginValue(PLUGIN, KEY.links, links);
  // The Overview's Slack items follow the links too.
  void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
  const meta = useSlackTodos.getState().meta;
  for (const t of slackTodos(await listTodos())) {
    const m = meta[t.source!.id];
    if (!m || t.completedAt) continue;
    if ((link.kind === "channel" ? m.channel : m.user) !== link.id) continue;
    const to = folderFor(links, m);
    if (to !== t.folderId) await updateTodo(t.id, { folderId: to });
  }
}

/** The plugin's start: listens to Slack's lists (while syncing is on) and sends Forgor's ticks back. */
export function startSlackTodos(): () => void {
  let stopped = false;
  const stops: (() => void)[] = [];
  let turn = Promise.resolve();
  const inTurn = (fn: () => Promise<void>) => (turn = turn.then(fn).catch((e) => console.warn("Slack Forgor: todo sync failed", e)));

  void (async () => {
    const mode = await getPluginValue<TodoMode>(PLUGIN, KEY.mode, "off");
    const links = await getPluginValue<Links>(PLUGIN, KEY.links, {});
    const state = await loadState();
    const emoji = await getPluginValue<EmojiSetting>(PLUGIN, KEY.emoji, DEFAULT_EMOJI);
    if (stopped) return;
    useSlackTodos.setState({ mode, links, meta: state.meta, emoji: { on: emoji?.on === true, name: emojiName(String(emoji?.name ?? "")) || DEFAULT_EMOJI.name } });
    if (mode !== "off") await setSlackSaved(true).catch((e: unknown) => console.warn("Slack Forgor: couldn't ask Slack for saved items", e));
  })();

  void onSlackEvent((e) => {
    if (e.kind !== "saved") return;
    if (!e.ok) {
      // Fails quietly: nothing is ticked off or made from a list Slack didn't give.
      useSlackTodos.setState({ error: true });
      return;
    }
    void inTurn(async () => {
      const { mode, links } = useSlackTodos.getState();
      if (mode === "off") return;
      const todos = slackTodos(await listTodos()).map((t) => ({ id: t.id, sourceId: t.source!.id, done: !!t.completedAt }));
      const loaded = await loadState();
      // Read before planning: the plan may build on the loaded object.
      const loadedJson = JSON.stringify(loaded);
      const plan = planSync({ mode, items: e.items, state: loaded, todos });
      const { emoji } = useSlackTodos.getState();
      for (const i of plan.create) {
        await newTodo(i, links);
        // Only new saves (not "from before"); the page leaves the user's own messages alone.
        if (emoji.on) void reactSlack(i, emoji.name).catch((e: unknown) => console.warn("Slack Forgor: couldn't add the emoji reaction", e));
      }
      for (const id of plan.complete) await setDone(id, true, { by: PLUGIN });
      for (const id of plan.reopen) await setDone(id, false, { by: PLUGIN });
      // Every minute: written only when something changed.
      if (JSON.stringify(plan.state) !== loadedJson) await setPluginValue(PLUGIN, KEY.state, plan.state);
      useSlackTodos.setState({ before: plan.before, error: false, meta: plan.state.meta });
    });
  }).then((un) => (stopped ? un() : stops.push(un)));

  // Ticked off or unticked in Forgor (not by this sync): the same in Slack.
  const send = (todo: Todo, done: boolean) => {
    if (todo.source?.plugin !== PLUGIN) return;
    const at = parseSourceId(todo.source.id);
    if (!at) return;
    const kind = useSlackTodos.getState().meta[todo.source.id]?.kind ?? "todo";
    void markSlackSaved({ ...at, kind }, done).catch((err) => showError(err, "Couldn't update it in Slack"));
  };
  stops.push(onAppEvent("todo-completed", ({ todo, by }) => by !== PLUGIN && send(todo, true)));
  stops.push(onAppEvent("todo-reopened", ({ todo, by }) => by !== PLUGIN && send(todo, false)));

  // The Overview's refresh button: read Slack's lists now (the answer comes as a "saved" event a moment later).
  stops.push(onRefresh(PLUGIN, async () => {
    if (useSlackTodos.getState().mode !== "off") await setSlackSaved(true);
  }));

  return () => {
    stopped = true;
    stops.forEach((s) => s());
    void setSlackSaved(false).catch(() => {});
  };
}
