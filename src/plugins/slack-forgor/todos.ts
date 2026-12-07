import { create } from "zustand";
import { onAppEvent } from "@/app/events";
import { onRefresh } from "@/app/refresh";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { createTodo, listTodos, setDone, updateTodo } from "@/data/todos";
import type { Todo } from "@/data/types";
import { markSlackSaved, onSlackEvent, setSlackSaved, type SlackSavedItem } from "@/platform/slackView";
import { showError } from "@/components/Toasts";

/**
 * Slack's saved messages and to-dos as Forgor todos (Slack Forgor 1.2.0), only when the user turns it on
 * (`mode`, off by default) and only for what's saved after that: the first check takes stock, and older ones
 * only become todos through "Make todos of N from before". Both ways: a todo ticked off in Forgor is ticked off
 * in Slack (`saved.update`, like Slack's own checkmark); one that's done or gone in Slack ticks the todo off
 * after two checks in a row (a single failed or partial list never does). The folder only comes from a link
 * the user made (a channel or a person → a folder), never a guess. Forgor never posts anything in Slack.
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
}

/** A folder's links: messages in these channels, or written by these people, go in that folder. */
export interface SlackLink {
  kind: "channel" | "person";
  id: string;
  name: string;
}
export type Links = Record<string, SlackLink[]>;

const KEY = { mode: "todos.mode", state: "todos.state", links: "todos.links" };
export const EMPTY_STATE: SyncState = { known: null, missing: {}, meta: {} };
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
 * `create`: new ones to make; `complete`: todo ids to tick off; `before`: wanted ones from before syncing
 * was on that have no todo (for "Make todos of N from before").
 */
export function planSync(input: { mode: TodoMode; items: SlackSavedItem[]; state: SyncState; todos: { id: string; sourceId: string; done: boolean }[] }) {
  const { mode, items, todos } = input;
  const state: SyncState = { known: input.state.known ? [...input.state.known] : null, missing: { ...input.state.missing }, meta: { ...input.state.meta } };
  const want = [...new Map(items.filter((i) => wanted(mode, i)).map((i) => [sourceId(i), i])).values()];
  const hasTodo = new Set(todos.map((t) => t.sourceId));
  const create: SlackSavedItem[] = [];
  const before: SlackSavedItem[] = [];
  if (state.known === null) state.known = [...new Set(want.map(sourceId))];
  else {
    const known = new Set(state.known);
    for (const i of want) {
      const id = sourceId(i);
      if (hasTodo.has(id)) continue;
      (known.has(id) ? before : create).push(i);
    }
    state.known = [...new Set([...state.known, ...want.map(sourceId)])].slice(-2000);
  }
  if (!before.length && input.state.known === null) before.push(...want.filter((i) => !hasTodo.has(sourceId(i))));
  for (const i of items) state.meta[sourceId(i)] = { kind: i.kind, channel: i.channel, where: i.where, user: i.user, author: i.author };
  const open = new Set(items.map(sourceId));
  const complete: string[] = [];
  for (const t of todos) {
    if (t.done || open.has(t.sourceId)) {
      delete state.missing[t.sourceId];
      continue;
    }
    const n = (state.missing[t.sourceId] ?? 0) + 1;
    if (n >= MISSING_CHECKS) {
      complete.push(t.id);
      delete state.missing[t.sourceId];
    } else state.missing[t.sourceId] = n;
  }
  // Keep what's needed: items still open in Slack and todos made from them.
  const keep = new Set([...open, ...todos.map((t) => t.sourceId)]);
  for (const id of Object.keys(state.meta)) if (!keep.has(id)) delete state.meta[id];
  return { create, complete, before, state };
}

/** The settings page's view of it. */
export const useSlackTodos = create<{ mode: TodoMode; before: SlackSavedItem[]; links: Links; error: boolean; meta: Record<string, SavedMeta> }>(() => ({
  mode: "off",
  before: [],
  links: {},
  error: false,
  meta: {},
}));

const loadState = async (): Promise<SyncState> => ({ ...EMPTY_STATE, ...(await getPluginValue<Partial<SyncState>>(PLUGIN, KEY.state, {})) });

async function newTodo(i: SlackSavedItem, links: Links) {
  const lines = [i.author && i.where ? `${i.author} in ${i.where}:` : i.author || i.where, "", i.text].filter((l, n) => n > 0 || l);
  await createTodo({
    title: todoTitle(i),
    description: lines.join("\n").trim(),
    folderId: folderFor(links, i),
    source: { plugin: PLUGIN, id: sourceId(i), url: i.url || null, label: "Slack" },
  });
}

const slackTodos = (all: Todo[]) => all.filter((t) => !t.deletedAt && t.source?.plugin === PLUGIN);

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
    if (stopped) return;
    useSlackTodos.setState({ mode, links, meta: state.meta });
    if (mode !== "off") await setSlackSaved(true).catch(() => {});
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
      const plan = planSync({ mode, items: e.items, state: await loadState(), todos });
      for (const i of plan.create) await newTodo(i, links);
      for (const id of plan.complete) await setDone(id, true, { by: PLUGIN });
      await setPluginValue(PLUGIN, KEY.state, plan.state);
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
