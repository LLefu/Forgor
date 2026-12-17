import { create } from "zustand";
import { onAppEvent } from "@/app/events";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { createTodo, listTodos, setDone, updateTodo } from "@/data/todos";
import type { Todo } from "@/data/types";
import { showError } from "@/components/Toasts";
import { queryClient } from "@/app/queries";
import { refreshGranted } from "@/app/google";
import { NEEDS_MODIFY, gmailLabelled, gmailLabels, gmailThread, setGmailThreadLabel, type GmailLabel } from "@/platform/gmail";

/**
 * Gmail threads as Forgor todos (Gmail Forgor 1.1.0), only when the user turns it on (`mode`, off by default):
 * starred threads, threads with labels the user picked, or both. One todo per thread. Only what's starred or
 * labelled after that becomes a todo: the first check of each account takes stock, older ones only through
 * "Make todos of N from before". Both ways: a todo ticked off in Forgor takes the star / those labels off the
 * thread (`gmail.modify`, asked for only when this is on; the one change Forgor makes in Gmail), and a thread
 * that loses them in Gmail ticks the todo off after two checks in a row. Starring it again reopens the same
 * todo. The folder only comes from a link the user made (a sender's domain → a folder), never a guess. While
 * the todo exists, the thread's item stays off the Overview (same plugin + id).
 */

export const PLUGIN = "gmail-forgor";
export type TodoMode = "off" | "starred" | "labels" | "both";
export const TODO_MODES: { value: TodoMode; label: string }[] = [
  { value: "off", label: "Off" },
  { value: "starred", label: "Starred" },
  { value: "labels", label: "Labels" },
  { value: "both", label: "Both" },
];
export const STARRED = "STARRED";

/** A thread that's starred or has a chosen label now. */
export interface Wanted {
  email: string;
  thread: string;
  /** Which of the wanted labels it has (STARRED, Label_…): taken off when its todo is ticked off. */
  labels: string[];
}

/** What's kept about a thread that has a todo (for sending ticks back and the folder links). */
export interface ThreadMeta {
  labels: string[];
  from: string;
  domain: string;
}

export interface SyncState {
  /** Per account: the threads seen while syncing was on (missing: take stock at its next check). */
  known: Record<string, string[]>;
  /** Todo source id → checks in a row its thread was missing from the wanted lists. */
  missing: Record<string, number>;
  /** Done todos whose thread was seen unstarred/unlabelled since: starring it again reopens the todo. */
  gone: string[];
  meta: Record<string, ThreadMeta>;
}

/** A folder's links: mail from these domains, or (since 2.1.1) these addresses, goes in that folder. */
export type Links = Record<string, string[]>;

const KEY = { mode: "todos.mode", labels: "todos.labels", state: "todos.state", links: "todos.links" };
export const EMPTY_STATE: SyncState = { known: {}, missing: {}, gone: [], meta: {} };
/** Unstarred / unlabelled in Gmail this many checks in a row ticks the todo off. */
export const MISSING_CHECKS = 2;

/** The todo's source id: the same as the thread's item id, so the Overview hides the item while the todo exists. */
export const sourceId = (w: Pick<Wanted, "email" | "thread">) => `${w.email}:${w.thread}`;
export function parseSourceId(id: string): { email: string; thread: string } | null {
  const i = id.lastIndexOf(":");
  if (i <= 0) return null;
  const thread = id.slice(i + 1);
  return /^[0-9a-f]{1,24}$/i.test(thread) ? { email: id.slice(0, i), thread } : null;
}

/** The labels a mode asks for: the star and/or the chosen labels' ids in this account. */
export function wantedLabels(mode: TodoMode, chosen: string[], labels: GmailLabel[]): string[] {
  const out: string[] = [];
  if (mode === "starred" || mode === "both") out.push(STARRED);
  if (mode === "labels" || mode === "both") for (const l of labels) if (chosen.includes(l.name)) out.push(l.id);
  return out;
}

/** "Anna <anna@Acme.nl>" → "acme.nl". */
export function domainOf(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  const address = (m ? m[1] : from).trim();
  const at = address.lastIndexOf("@");
  return at > 0 ? address.slice(at + 1).toLowerCase().replace(/[>\s]/g, "") : "";
}

/** Mail services everyone uses: a sender there says nothing about a client. */
const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "outlook.nl", "hotmail.com", "hotmail.nl", "live.com", "live.nl", "msn.com",
  "icloud.com", "me.com", "mac.com", "yahoo.com", "yahoo.nl", "aol.com", "proton.me", "protonmail.com", "gmx.com", "gmx.net",
  "ziggo.nl", "kpnmail.nl", "planet.nl", "home.nl", "xs4all.nl", "hetnet.nl", "chello.nl", "telfort.nl", "online.nl",
]);

/** Whether a sender's domain can be linked to a folder: not a free-mail service and not one of your own accounts'. */
export function linkable(domain: string, accounts: string[]): boolean {
  if (!domain || FREE_MAIL.has(domain)) return false;
  return !accounts.some((a) => domainOf(a) === domain);
}

/** "Anna <anna@Acme.nl>" → "anna@acme.nl". */
export function addressOf(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  return (m ? m[1] : from).trim().toLowerCase().replace(/[<>\s]/g, "");
}

/** The folder mail from this sender goes in: its address linked, else its domain. */
export function folderForSender(links: Links, from: string): string | null {
  return folderFor(links, addressOf(from)) ?? folderFor(links, domainOf(from));
}

/** What a sender is linked by: the domain, or the address for free mail and the user's own domains. */
export function senderLink(from: string, accounts: string[]): string {
  const domain = domainOf(from);
  return linkable(domain, accounts) ? domain : addressOf(from);
}

export function folderFor(links: Links, domain: string): string | null {
  if (!domain) return null;
  for (const [folder, list] of Object.entries(links)) if (list.includes(domain)) return folder;
  return null;
}

/**
 * One check of the wanted lists against Forgor's todos. `checked`: the accounts whose lists came back (a todo of
 * another account is left alone). `todos`: the plugin's todos (not in the Trash).
 */
export function planSync(input: { items: Wanted[]; checked: string[]; state: SyncState; todos: { id: string; sourceId: string; done: boolean }[] }) {
  const { items, todos } = input;
  const checked = new Set(input.checked);
  const state: SyncState = {
    known: Object.fromEntries(Object.entries(input.state.known).map(([k, v]) => [k, [...v]])),
    missing: { ...input.state.missing },
    gone: [...input.state.gone],
    meta: { ...input.state.meta },
  };
  const byId = new Map(todos.map((t) => [t.sourceId, t]));
  const create: Wanted[] = [];
  const before: Wanted[] = [];
  const reopen: string[] = [];
  const complete: string[] = [];
  for (const email of checked) {
    const mine = items.filter((i) => i.email === email);
    const was = input.state.known[email];
    if (!was) {
      state.known[email] = mine.map((i) => i.thread);
      before.push(...mine.filter((i) => !byId.has(sourceId(i))));
      continue;
    }
    const known = new Set(was);
    for (const i of mine) if (!byId.has(sourceId(i))) (known.has(i.thread) ? before : create).push(i);
    state.known[email] = [...new Set([...was, ...mine.map((i) => i.thread)])].slice(-2000);
  }
  const open = new Map(items.map((i) => [sourceId(i), i]));
  const gone = new Set(state.gone);
  for (const t of todos) {
    const at = parseSourceId(t.sourceId);
    if (!at || !checked.has(at.email)) continue;
    const now = open.get(t.sourceId);
    if (now && state.meta[t.sourceId]) state.meta[t.sourceId] = { ...state.meta[t.sourceId], labels: now.labels };
    if (t.done) {
      delete state.missing[t.sourceId];
      if (!now) gone.add(t.sourceId);
      else if (gone.has(t.sourceId)) {
        // Starred or labelled again after it was dealt with: the same todo comes back.
        reopen.push(t.id);
        gone.delete(t.sourceId);
      }
      continue;
    }
    gone.delete(t.sourceId);
    if (now) {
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
  const have = new Set(todos.map((t) => t.sourceId));
  state.gone = [...gone].filter((id) => have.has(id));
  for (const id of Object.keys(state.meta)) if (!have.has(id)) delete state.meta[id];
  for (const id of Object.keys(state.missing)) if (!have.has(id)) delete state.missing[id];
  return { create, complete, reopen, before, state };
}

/** The settings' view of it. */
export const useGmailTodos = create<{
  mode: TodoMode;
  /** Label names whose threads become todos. */
  chosen: string[];
  /** Every account's own labels (names, for picking). */
  labelNames: string[];
  before: Wanted[];
  links: Links;
  meta: Record<string, ThreadMeta>;
  /** Accounts whose sign-in doesn't allow ticking off in Gmail yet. */
  needsModify: string[];
  error: boolean;
}>(() => ({ mode: "off", chosen: [], labelNames: [], before: [], links: {}, meta: {}, needsModify: [], error: false }));

const loadState = async (): Promise<SyncState> => ({ ...EMPTY_STATE, ...(await getPluginValue<Partial<SyncState>>(PLUGIN, KEY.state, {})) });

const gmailTodos = (all: Todo[]) => all.filter((t) => !t.deletedAt && t.source?.plugin === PLUGIN);

/** Gmail's snippets come with HTML entities. */
function decode(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] !== "#") return named[code.toLowerCase()] ?? all;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
  });
}

async function newTodo(w: Wanted, links: Links): Promise<ThreadMeta | null> {
  const t = await gmailThread(w.email, w.thread);
  if (!t) return null;
  const domain = domainOf(t.from);
  await createTodo({
    title: decode(t.subject).trim() || "(no subject)",
    description: [t.from && `From ${t.from}`, decode(t.snippet)].filter(Boolean).join("\n\n"),
    folderId: folderForSender(links, t.from),
    source: { plugin: PLUGIN, id: sourceId(w), url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(w.email)}#all/${w.thread}`, label: "Gmail" },
  });
  return { labels: w.labels, from: t.from, domain };
}

let accountsNow: () => string[] = () => [];
/** Whether this run has asked which accounts may tick off in Gmail yet. */
let modifyChecked = false;
let recheck: () => void = () => {};

/** Which accounts still need to allow ticking off in Gmail. */
async function refreshNeedsModify() {
  const needs: string[] = [];
  for (const email of accountsNow()) if (!(await refreshGranted(email)).includes("modify")) needs.push(email);
  useGmailTodos.setState({ needsModify: needs });
}

/** Turns syncing on or off (or to other lists): a new choice takes stock again, so nothing old becomes a todo. */
export async function setTodoMode(mode: TodoMode) {
  if (mode === useGmailTodos.getState().mode) return;
  useGmailTodos.setState({ mode, before: [] });
  await setPluginValue(PLUGIN, KEY.mode, mode);
  await setPluginValue(PLUGIN, KEY.state, { ...(await loadState()), known: {}, missing: {} });
  if (mode !== "off") {
    void loadLabelNames();
    void refreshNeedsModify();
    recheck();
  }
}

export async function setChosenLabels(chosen: string[]) {
  useGmailTodos.setState({ chosen, before: [] });
  await setPluginValue(PLUGIN, KEY.labels, chosen);
  // Other lists: take stock again.
  await setPluginValue(PLUGIN, KEY.state, { ...(await loadState()), known: {}, missing: {} });
  recheck();
}

export async function loadLabelNames() {
  const names = new Set<string>();
  for (const email of accountsNow()) for (const l of await gmailLabels(email).catch(() => [])) names.add(l.name);
  useGmailTodos.setState({ labelNames: [...names].sort((a, b) => a.localeCompare(b)) });
}

/** "Make todos of N from before": the threads that were already starred / labelled when syncing started. */
export async function makeTodosFromBefore() {
  const { before, links } = useGmailTodos.getState();
  const have = new Set(gmailTodos(await listTodos()).map((t) => t.source!.id));
  const state = await loadState();
  for (const w of before) {
    if (have.has(sourceId(w))) continue;
    const meta = await newTodo(w, links);
    if (meta) state.meta[sourceId(w)] = meta;
  }
  await setPluginValue(PLUGIN, KEY.state, state);
  useGmailTodos.setState({ before: [], meta: state.meta });
}

/** Links a sender's domain (or address) to a folder (or `folder` null: unlinks it); the open todos from it move along. */
export async function setLink(domain: string, folder: string | null) {
  const links: Links = {};
  for (const [f, list] of Object.entries(useGmailTodos.getState().links)) {
    const rest = list.filter((d) => d !== domain);
    if (rest.length) links[f] = rest;
  }
  if (folder) links[folder] = [...(links[folder] ?? []), domain];
  useGmailTodos.setState({ links });
  await setPluginValue(PLUGIN, KEY.links, links);
  // The Overview's mail items follow the links too.
  void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
  const meta = useGmailTodos.getState().meta;
  for (const t of gmailTodos(await listTodos())) {
    const m = meta[t.source!.id];
    if (!m || t.completedAt || (m.domain !== domain && addressOf(m.from) !== domain)) continue;
    const to = folderForSender(links, m.from);
    if (to !== t.folderId) await updateTodo(t.id, { folderId: to });
  }
}

/** One check (after the mailboxes were looked at): the wanted lists of every account against the todos. */
export async function gmailTodoPass(accounts: string[]) {
  const { mode, chosen, links } = useGmailTodos.getState();
  if (mode === "off" || !accounts.length) return;
  if (!modifyChecked) {
    modifyChecked = true;
    void refreshNeedsModify();
    if (mode !== "starred" && !useGmailTodos.getState().labelNames.length) void loadLabelNames();
  }
  const items: Wanted[] = [];
  const checked: string[] = [];
  let failed = false;
  for (const email of accounts) {
    try {
      const own = mode === "starred" ? [] : await gmailLabels(email);
      const labels = wantedLabels(mode, chosen, own);
      const threads = new Map<string, string[]>();
      for (const label of labels) for (const id of await gmailLabelled(email, label)) threads.set(id, [...(threads.get(id) ?? []), label]);
      for (const [thread, ls] of threads) items.push({ email, thread, labels: ls });
      checked.push(email);
    } catch (e) {
      // Fails quietly: nothing is ticked off or made from a list Gmail didn't give.
      failed = true;
      console.warn(`Gmail Forgor: couldn't read the todo lists of ${email}`, e);
    }
  }
  const todos = gmailTodos(await listTodos()).map((t) => ({ id: t.id, sourceId: t.source!.id, done: !!t.completedAt }));
  const loaded = await loadState();
  // Read before planning: the plan may build on the loaded object.
  const loadedJson = JSON.stringify(loaded);
  const plan = planSync({ items, checked, state: loaded, todos });
  for (const w of plan.create) {
    const meta = await newTodo(w, links);
    if (meta) plan.state.meta[sourceId(w)] = meta;
  }
  for (const id of plan.complete) await setDone(id, true, { by: PLUGIN });
  for (const id of plan.reopen) await setDone(id, false, { by: PLUGIN });
  // Every 30 s: written only when something changed.
  if (JSON.stringify(plan.state) !== loadedJson) await setPluginValue(PLUGIN, KEY.state, plan.state);
  useGmailTodos.setState({ before: plan.before, meta: plan.state.meta, error: failed });
}

/** The plugin's start: loads the choices and sends Forgor's ticks back to Gmail. */
export function startGmailTodos(opts: { accounts: () => string[]; check: () => void }): () => void {
  accountsNow = opts.accounts;
  recheck = opts.check;
  let stopped = false;
  void (async () => {
    const mode = await getPluginValue<TodoMode>(PLUGIN, KEY.mode, "off");
    const chosen = await getPluginValue<string[]>(PLUGIN, KEY.labels, []);
    const links = await getPluginValue<Links>(PLUGIN, KEY.links, {});
    const state = await loadState();
    if (stopped) return;
    useGmailTodos.setState({ mode, chosen: Array.isArray(chosen) ? chosen : [], links, meta: state.meta });
  })();

  // Ticked off or unticked in Forgor (not by this sync): the star / labels come off or go back on.
  const send = (todo: Todo, done: boolean) => {
    if (todo.source?.plugin !== PLUGIN) return;
    const at = parseSourceId(todo.source.id);
    if (!at) return;
    const labels = useGmailTodos.getState().meta[todo.source.id]?.labels ?? [STARRED];
    void (async () => {
      for (const label of labels) await setGmailThreadLabel(at.email, at.thread, label, !done);
    })().catch((err) => {
      const message = String((err as Error)?.message ?? err);
      if (message.startsWith(NEEDS_MODIFY)) {
        useGmailTodos.setState((s) => ({ needsModify: [...new Set([...s.needsModify, at.email])] }));
        showError(new Error(message.replace(NEEDS_MODIFY, "").trim()), "Couldn't update it in Gmail");
      } else showError(err, "Couldn't update it in Gmail");
    });
  };
  const stops = [
    onAppEvent("todo-completed", ({ todo, by }) => by !== PLUGIN && send(todo, true)),
    onAppEvent("todo-reopened", ({ todo, by }) => by !== PLUGIN && send(todo, false)),
  ];
  return () => {
    stopped = true;
    stops.forEach((s) => s());
  };
}

/** After signing an account in again with `gmail.modify`. */
export function allowedModify(email: string) {
  useGmailTodos.setState((s) => ({ needsModify: s.needsModify.filter((e) => e !== email) }));
}
