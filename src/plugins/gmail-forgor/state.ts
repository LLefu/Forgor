import { create } from "zustand";
import { deleteNotifications, notifyMany } from "@/app/notifications";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { queryClient } from "@/app/queries";
import { onRefresh } from "@/app/refresh";
import { readableServiceError } from "@/lib/serviceError";
import { connectGoogle, disconnectGoogle, loadGoogleAccounts, registerGoogleNeeds, useGoogle } from "@/app/google";
import { useUI } from "@/app/store";
import {
  SIGNED_OUT,
  gmailProfile,
  fakeGmail,
  gmailHistory,
  gmailMessage,
  gmailThreadLabels,
  gmailUnread,
  type GmailHistory,
  type GmailMessage,
} from "@/platform/gmail";
import { pluginView } from "../host";
import { allowedModify, folderForSender, gmailTodoPass, startGmailTodos, useGmailTodos, type Links } from "./todos";
import type { PluginItem } from "../types";

export const PLUGIN = "gmail-forgor";

/**
 * Gmail Forgor's own side: new mail in the Primary inbox becomes a Forgor
 * notification and an item; once that thread leaves the Primary inbox
 * (archived, deleted, moved to another tab, anywhere: Gmail's page, the phone)
 * both are gone. Read straight from the Gmail API (platform/gmail.ts) every
 * 30 s, from the mailbox's history: only what changed since the last look.
 */

/** A connected Google account. */
export interface Account {
  email: string;
  /** Where the last look at the mailbox's history ended. */
  historyId: string;
}

/** A thread with new mail since the account was connected: one item. */
export interface MailThread {
  email: string;
  threadId: string;
  /** Its new messages (the ones Forgor notified about). */
  messageIds: string[];
  /** The newest new message's. */
  from: string;
  subject: string;
  snippet: string;
  at: number;
  /** Their entries in the notification history (deleted with the thread). */
  entries: string[];
}

export const useGmail = create<{
  accounts: Account[];
  threads: MailThread[];
  /** Per account: why the last look failed. `signedOut`: it must sign in again. */
  problems: Record<string, { message: string; signedOut: boolean }>;
  /** Per account: the unread conversations in the Primary inbox, Gmail's own number (the sidebar's count). Not there yet: not counted. */
  unread: Record<string, number>;
  loaded: boolean;
}>(() => ({ accounts: [], threads: [], problems: {}, unread: {}, loaded: false }));

/** Gmail's other inbox tabs: mail there isn't "Primary". */
const OTHER_TABS = ["CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];

/**
 * In the Primary inbox: the inbox, not in another tab. (Not "has
 * CATEGORY_PERSONAL": with Gmail's tabs off, mail may not carry it.)
 */
export const inPrimaryInbox = (labels: string[]) => labels.includes("INBOX") && !labels.some((l) => OTHER_TABS.includes(l) || l === "TRASH" || l === "SPAM");

/** A message that counts as new mail: someone else's, in the Primary inbox. */
// Mail to yourself is SENT and in the inbox, and counts; your own replies in a thread are SENT
// without INBOX, so they never do.
export const isNewMail = (labels: string[]) => inPrimaryInbox(labels) && !labels.includes("DRAFT");

/** "Anna Jansen <anna@x.nl>" → "Anna Jansen"; a bare address stays. */
export function senderName(from: string): string {
  const m = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(from);
  if (!m) return from.trim();
  return m[1].trim() || m[2].trim();
}

/** Gmail's snippets come with HTML entities ("it&#39;s"); text only, never HTML. */
export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] !== "#") return named[code.toLowerCase()] ?? all;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
  });
}

export interface GmailApi {
  history: (email: string, start: string) => Promise<GmailHistory>;
  message: (email: string, id: string) => Promise<GmailMessage | null>;
  threadLabels: (email: string, id: string) => Promise<string[] | null>;
}

const api: GmailApi = { history: gmailHistory, message: gmailMessage, threadLabels: gmailThreadLabels };

/** New messages looked up per look and account, at most (the rest are taken as seen). */
const MAX_NEW = 30;
/** Threads kept as items per account (the oldest go first). */
const MAX_THREADS = 200;

/**
 * One look at an account's mailbox since its last one: the new mail
 * (oldest first) and the threads it shows as items that left the Primary inbox.
 * `all`: every item's thread is checked, not only the ones the history names (the safety net
 * every few minutes: an archive the history didn't report would otherwise stay an item for good).
 */
export async function lookAt(
  account: Account,
  threads: MailThread[],
  gmail: GmailApi = api,
  o: { all?: boolean } = {},
): Promise<{ historyId: string; fresh: GmailMessage[]; gone: string[] }> {
  const h = await gmail.history(account.email, account.historyId);
  const mine = threads.filter((t) => t.email === account.email);
  const known = new Set(mine.flatMap((t) => t.messageIds));
  const fresh: GmailMessage[] = [];
  if (!h.expired) {
    const asked = new Set<string>();
    for (const a of h.added) {
      if (asked.size >= MAX_NEW) break;
      if (asked.has(a.id) || known.has(a.id) || !isNewMail(a.labelIds)) continue;
      asked.add(a.id);
      // Its labels now (it may have been archived meanwhile).
      const m = await gmail.message(account.email, a.id);
      if (m && isNewMail(m.labelIds)) fresh.push(m);
    }
  }
  // Too long since the last look: Gmail can't say what changed, so every item is checked.
  const touched = new Set(h.expired || o.all ? mine.map((t) => t.threadId) : h.touched);
  const newThreads = new Set(fresh.map((m) => m.threadId));
  const gone: string[] = [];
  for (const t of mine) {
    if (!touched.has(t.threadId) || newThreads.has(t.threadId)) continue;
    const labels = await gmail.threadLabels(account.email, t.threadId);
    if (!labels || !inPrimaryInbox(labels)) gone.push(t.threadId);
  }
  return { historyId: h.historyId, fresh, gone };
}

/** The threads after a look: new mail merged in (newest message wins), gone ones out. */
export function applyLook(threads: MailThread[], email: string, fresh: GmailMessage[], entries: Map<string, string>, gone: string[]): MailThread[] {
  const goneSet = new Set(gone);
  const out = threads.filter((t) => !(t.email === email && goneSet.has(t.threadId)));
  for (const m of [...fresh].sort((a, b) => a.at - b.at)) {
    const entry = entries.get(m.id);
    const i = out.findIndex((t) => t.email === email && t.threadId === m.threadId);
    const base = i >= 0 ? out[i] : { email, threadId: m.threadId, messageIds: [], entries: [] };
    const next: MailThread = {
      ...base,
      messageIds: [...base.messageIds, m.id].slice(-50),
      from: m.from,
      subject: m.subject,
      snippet: m.snippet,
      at: m.at || Date.now(),
      entries: entry ? [...base.entries, entry].slice(-50) : base.entries,
    };
    if (i >= 0) out[i] = next;
    else out.push(next);
  }
  // The newest per account stay.
  const mine = out.filter((t) => t.email === email).sort((a, b) => b.at - a.at);
  const dropped = new Set(mine.slice(MAX_THREADS).map((t) => t.threadId));
  return dropped.size ? out.filter((t) => !(t.email === email && dropped.has(t.threadId))) : out;
}

/** Notification history param: "<email> <threadId>" (the page's routeParam opens it). */
export const threadParam = (email: string, threadId: string | null) => (threadId ? `${email} ${threadId}` : email);
export function parseThreadParam(param: string | undefined): { email: string; thread: string | null } | null {
  if (!param) return null;
  const [email, thread] = param.split(" ");
  return email ? { email, thread: thread || null } : null;
}

/** A clicked notification or item for the Gmail tab to open (taken once). */
export const useGmailNav = create<{ open: { email: string; thread: string | null } | null }>(() => ({ open: null }));
export function takeGmailOpen() {
  const { open } = useGmailNav.getState();
  if (open) useGmailNav.setState({ open: null });
  return open;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

export function toItems(threads: MailThread[], several: boolean, links: Links = {}): PluginItem[] {
  return [...threads]
    .sort((a, b) => b.at - a.at)
    .map((t) => ({
      id: `${t.email}:${t.threadId}`,
      title: decodeEntities(t.subject) || "(no subject)",
      key: several ? `${senderName(t.from)} · ${t.email}` : senderName(t.from),
      status: t.messageIds.length > 1 ? plural(t.messageIds.length, "new email") : "New email",
      needsMe: true,
      createdAt: new Date(t.at).toISOString(),
      updatedAt: new Date(t.at).toISOString(),
      url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(t.email)}#inbox/${t.threadId}`,
      // The sender's domain (or address) linked to a folder (the todo links): that folder's (2.1.1).
      folderId: folderForSender(links, t.from),
      open: () => useUI.getState().setView(pluginView(PLUGIN, "main", threadParam(t.email, t.threadId))),
    }));
}

export function gmailItems(): Promise<PluginItem[]> {
  const { threads, accounts } = useGmail.getState();
  return Promise.resolve(toItems(threads, accounts.length > 1, useGmailTodos.getState().links));
}

// ------------------------------------------------------------------ running

const ACCOUNTS = "accounts";
const THREADS = "threads";

let queue: Promise<unknown> = Promise.resolve();
/** One thing at a time: looks, connecting, disconnecting. */
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
  const next = queue.then(fn);
  queue = next.catch(() => {});
  return next;
}

async function save() {
  const { accounts, threads } = useGmail.getState();
  await setPluginValue(PLUGIN, ACCOUNTS, accounts);
  await setPluginValue(PLUGIN, THREADS, threads);
  void queryClient.invalidateQueries({ queryKey: ["plugin-items"] });
}

async function load() {
  if (useGmail.getState().loaded) return;
  const accounts = await getPluginValue<Account[]>(PLUGIN, ACCOUNTS, []);
  const threads = await getPluginValue<MailThread[]>(PLUGIN, THREADS, []);
  useGmail.setState({ accounts: Array.isArray(accounts) ? accounts : [], threads: Array.isArray(threads) ? threads : [], loaded: true });
}

function setProblem(email: string, problem: { message: string; signedOut: boolean } | null) {
  const problems = { ...useGmail.getState().problems };
  if (problem) problems[email] = problem;
  else delete problems[email];
  useGmail.setState({ problems });
}

/** When each account's items were last all checked (`FULL_EVERY`). */
const checkedAll = new Map<string, number>();
/** How often every item's thread is checked again, whatever the history says. */
const FULL_EVERY = 5 * 60_000;

/** Counts an account's unread mail again. Can't now: the old number goes, so the next look counts, instead of it staying wrong. */
async function countUnread(email: string) {
  const unread = { ...useGmail.getState().unread };
  try {
    unread[email] = await gmailUnread(email);
  } catch (e) {
    delete unread[email];
    console.warn(`Gmail Forgor: couldn't count ${email}'s unread mail`, e);
  }
  useGmail.setState({ unread });
}

async function lookAtAccount(account: Account, full: boolean) {
  const all = full || Date.now() - (checkedAll.get(account.email) ?? 0) >= FULL_EVERY;
  const { fresh, gone, historyId } = await lookAt(account, useGmail.getState().threads, api, { all });
  if (all) checkedAll.set(account.email, Date.now());
  const entries = new Map<string, string>();
  if (fresh.length) {
    const ids = await notifyMany(
      PLUGIN,
      "mail",
      fresh.map((m) => ({
        id: m.id,
        title: senderName(m.from) || "New email",
        body: [decodeEntities(m.subject), decodeEntities(m.snippet)].filter(Boolean).join("\n"),
        open: { page: "main", pageParam: threadParam(account.email, m.threadId) },
      })),
      { summary: (n) => ({ title: `${n} new emails`, body: [...new Set(fresh.map((m) => senderName(m.from)))].slice(0, 3).join(", ") }) },
    );
    ids.forEach((id, i) => entries.set(fresh[i].id, id));
  }
  const before = useGmail.getState().threads;
  const leaving = before.filter((t) => t.email === account.email && gone.includes(t.threadId));
  const threads = applyLook(before, account.email, fresh, entries, gone);
  const dropped = before.filter((t) => !threads.some((x) => x.email === t.email && x.threadId === t.threadId));
  const accounts = useGmail.getState().accounts.map((a) => (a.email === account.email ? { ...a, historyId } : a));
  useGmail.setState({ accounts, threads });
  // Dealt with in Gmail: its notifications leave the history too.
  const stale = [...leaving, ...dropped].flatMap((t) => t.entries);
  if (stale.length) await deleteNotifications(stale);
  if (fresh.length || dropped.length || historyId !== account.historyId) await save();
  // Anything changed (also only read or marked unread): the history moved on.
  if (all || historyId !== account.historyId || !(account.email in useGmail.getState().unread)) await countUnread(account.email);
}

let waiting: { full: boolean; done: Promise<void> } | null = null;

/**
 * Looks at every connected account now. `full`: every item's thread is checked too (the refresh
 * button, showing the Gmail tab); otherwise that happens every 5 minutes.
 */
export function checkGmail(o: { full?: boolean } = {}): Promise<void> {
  // A look already waiting its turn covers this one (focus, tab and timer at once make one look).
  if (waiting && (waiting.full || !o.full)) return waiting.done;
  const entry: { full: boolean; done: Promise<void> } = { full: !!o.full, done: Promise.resolve() };
  waiting = entry;
  entry.done = inTurn(async () => {
    if (waiting === entry) waiting = null;
    await look(entry.full);
  });
  return entry.done;
}

async function look(full: boolean) {
  await load();
  await followGoogleAccounts();
  for (const account of useGmail.getState().accounts) {
    try {
      if (!account.historyId) await startHistory(account.email);
      else await lookAtAccount(account, full);
      setProblem(account.email, null);
    } catch (e) {
      setProblem(account.email, problemOf(e));
      console.warn(`Gmail Forgor: couldn't look at ${account.email}`, e);
    }
  }
  // Starred / labelled threads as todos (only when the user turned it on).
  const fine = useGmail.getState().accounts.map((a) => a.email).filter((e) => !useGmail.getState().problems[e]);
  await gmailTodoPass(fine).catch((e) => console.warn("Gmail Forgor: todo sync failed", e));
}

/** Why a look failed, for the settings and the page's bar. A 403: this sign-in doesn't allow reading mail yet. */
function problemOf(e: unknown): { message: string; signedOut: boolean } {
  const message = String((e as Error)?.message ?? e);
  if (message.startsWith(SIGNED_OUT)) return { message: message.replace(SIGNED_OUT, "").trim(), signedOut: true };
  if (/answered 403/.test(message)) return { message: "Forgor may not read this account's mail yet: allow it in Google.", signedOut: true };
  return { message: readableServiceError(message, "Gmail"), signedOut: false };
}

/** An account that came from the shared list (or a sign-in that didn't allow mail then): starts its history now. */
async function startHistory(email: string) {
  const p = await gmailProfile(email);
  useGmail.setState({ accounts: useGmail.getState().accounts.map((a) => (a.email === email ? { ...a, historyId: p.historyId } : a)) });
  await save();
}

/** Drops an account's items and notifications. */
async function dropAccount(email: string) {
  const { accounts, threads } = useGmail.getState();
  const entries = threads.filter((t) => t.email === email).flatMap((t) => t.entries);
  const unread = { ...useGmail.getState().unread };
  delete unread[email];
  useGmail.setState({ accounts: accounts.filter((a) => a.email !== email), threads: threads.filter((t) => t.email !== email), unread });
  setProblem(email, null);
  if (entries.length) await deleteNotifications(entries);
  await save();
}

/**
 * The Google accounts are shared with the other Google plugins (app/google.ts): one added there
 * is read here too (from now on: its old mail doesn't notify), one disconnected there leaves.
 */
async function followGoogleAccounts() {
  await loadGoogleAccounts();
  const shared = useGoogle.getState().accounts;
  const mine = useGmail.getState().accounts;
  for (const a of mine) if (!shared.includes(a.email)) await dropAccount(a.email);
  const added = shared.filter((e) => !mine.some((a) => a.email === e));
  if (added.length) {
    useGmail.setState({ accounts: [...useGmail.getState().accounts, ...added.map((email) => ({ email, historyId: "" }))] });
    await save();
  }
}

/** Signs a Google account in (another one is added; one already there signs in again, allowing what's asked now). */
export function connectAccount(hint?: string): Promise<Account> {
  return inTurn(async () => {
    await load();
    const p = await connectGoogle(hint);
    if (useGoogle.getState().granted[p.email]?.includes("modify")) allowedModify(p.email);
    const { accounts } = useGmail.getState();
    const known = accounts.find((a) => a.email === p.email);
    // New: starts from now (mail already there doesn't notify). Signed in again: carries on where it was.
    const account = known?.historyId ? known : { email: p.email, historyId: p.historyId ?? "" };
    useGmail.setState({ accounts: known ? accounts.map((a) => (a.email === p.email ? account : a)) : [...accounts, account] });
    setProblem(p.email, null);
    await save();
    return account;
  }).then((account) => {
    void checkGmail();
    return account;
  });
}

/** Forgets an account: its sign-in (for every Google plugin), items and notifications. */
export function disconnectAccount(email: string): Promise<void> {
  return inTurn(async () => {
    await load();
    await disconnectGoogle(email);
    await dropAccount(email);
  });
}

/** How often the mailboxes are looked at; with the Gmail tab in front more often: Gmail's own number is right beside the sidebar's. */
const EVERY = 30_000;
const EVERY_SHOWN = 10_000;

/** The plugin's start: looks at the mailboxes now, every 30 s (10 s with the Gmail tab in front), and when Forgor comes to the front. */
export function startGmailSync(): () => void {
  let last = 0;
  const look = () => {
    last = Date.now();
    void checkGmail();
  };
  const first = setTimeout(look, 2_000);
  const timer = setInterval(() => {
    if (onTab || Date.now() - last > EVERY - EVERY_SHOWN / 2) look();
  }, EVERY_SHOWN);
  const onFocus = () => {
    if (Date.now() - last > 10_000) look();
  };
  window.addEventListener("focus", onFocus);
  // The Gmail tab shown: what's in Gmail now (archived elsewhere, read, moved), all items checked.
  const isGmailTab = (v: { kind: string; plugin?: string; page?: string } | null | undefined) => v?.kind === "plugin" && v.plugin === PLUGIN && v.page === "main";
  let onTab = isGmailTab(useUI.getState().view);
  const stopTab = useUI.subscribe((s) => {
    const now = isGmailTab(s.view);
    if (now && !onTab && Date.now() - last > 5_000) {
      last = Date.now();
      void checkGmail({ full: true });
    }
    onTab = now;
  });
  fakeGmail.check = () => checkGmail({ full: true });
  const stopRefresh = onRefresh(PLUGIN, () => checkGmail({ full: true }));
  // Reading mail, and taking stars off while todos are on: asked for at every Google sign-in.
  const stopNeeds = registerGoogleNeeds(PLUGIN, () => (useGmailTodos.getState().mode !== "off" ? ["mail", "modify"] : ["mail"]));
  // An account added or removed in another Google plugin.
  const stopFollow = useGoogle.subscribe((s, before) => {
    if (s.accounts !== before.accounts) void checkGmail();
  });
  const stopTodos = startGmailTodos({ accounts: () => useGmail.getState().accounts.map((a) => a.email), check: () => void checkGmail() });
  return () => {
    stopTodos();
    stopTab();
    stopRefresh();
    stopNeeds();
    stopFollow();
    fakeGmail.check = null;
    clearTimeout(first);
    clearInterval(timer);
    window.removeEventListener("focus", onFocus);
  };
}
