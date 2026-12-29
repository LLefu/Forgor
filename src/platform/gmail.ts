import { onTauriEvent } from "./events";
import { viewLife } from "./viewLife";
import { isTauri } from "./env";

/**
 * Gmail Forgor: the Gmail API, read-only except a star/label for todos (src-tauri/src/gmail.rs: sign-in per
 * Google account, history, a message's headers and snippet, a thread's
 * labels; tokens stay in Rust) and Gmail's own web app in a child webview
 * (src-tauri/src/gmail_view.rs). The browser build has a fake mailbox
 * (`fakeGmail`, e2e: `__wn.fakeGmail`).
 */

export interface GmailProfile {
  email: string;
  historyId: string;
}

/** What a Google sign-in allows (shared by the Google plugins: Gmail Forgor, Google Calendar). */
export type GoogleNeed = "mail" | "modify" | "calendar";

/** A sign-in's answer: the account, and where its mail history is when it may read mail. */
export interface GoogleProfile {
  email: string;
  historyId: string | null;
}

export interface GmailAdded {
  id: string;
  threadId: string;
  labelIds: string[];
}

export interface GmailHistory {
  historyId: string;
  /** Messages that came in since (any label: the plugin picks the inbox's). */
  added: GmailAdded[];
  /** Threads with any change since. */
  touched: string[];
  /** The start was too old: start again from `historyId` (nothing came in that Forgor knows of). */
  expired: boolean;
}

/** A message's sender, subject and preview (other people's text: show it as text only). */
export interface GmailMessage {
  id: string;
  threadId: string;
  labelIds: string[];
  from: string;
  subject: string;
  snippet: string;
  /** When it came in (ms). */
  at: number;
}

/** Errors that mean the account must sign in again start with this. */
export const SIGNED_OUT = "signed-out:";
/** Errors that mean the account must sign in again to allow changes (`gmail.modify`). */
export const NEEDS_MODIFY = "needs-modify:";

/** One of the user's own Gmail labels. */
export interface GmailLabel {
  id: string;
  name: string;
}

/** A thread's subject, sender and preview (other people's text: show it as text only). */
export interface GmailThreadInfo {
  id: string;
  subject: string;
  /** The first sender that isn't this mailbox. */
  from: string;
  snippet: string;
  at: number;
}

async function call<T = void>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

// ------------------------------------------------------------------ fake

interface FakeMessage extends GmailMessage {
  /** The history id it came in at. */
  added: number;
}

/** The browser build's mailboxes (and e2e's: `__wn.fakeGmail`). */
export const fakeGmail = {
  /** The account the next "Add account" signs in as. */
  nextAccount: "you@example.com",
  /** The next sign-in fails with this. */
  refuse: null as string | null,
  boxes: new Map<
    string,
    { history: number; messages: FakeMessage[]; changes: { at: number; thread: string }[]; signedOut: boolean; granted: GoogleNeed[]; labels: GmailLabel[] }
  >(),
  /** Stars/labels Forgor put on or took off (`gmail_thread_label`). */
  marks: [] as { email: string; thread: string; label: string; on: boolean }[],
  opened: [] as { email: string; thread: string | null }[],
  /** Gmail links opened in the tab (app/links.ts). */
  links: [] as string[],
  /** Looks at the mailboxes now (set by the plugin while it runs). */
  check: null as null | (() => Promise<void>),
  box(email: string) {
    let b = this.boxes.get(email);
    if (!b) this.boxes.set(email, (b = { history: 100, messages: [], changes: [], signedOut: false, granted: [], labels: [{ id: "Label_1", name: "Follow up" }] }));
    return b;
  },
  /** A mail arrives (Primary inbox unless `labels` says otherwise). Returns its thread id. */
  receive(email: string, m: { from: string; subject: string; snippet?: string; thread?: string; labels?: string[] }) {
    const b = this.box(email);
    b.history += 1;
    const id = (0x18c000 + b.history).toString(16);
    const threadId = m.thread ?? id;
    b.messages.push({ id, threadId, labelIds: m.labels ?? ["INBOX", "UNREAD", "CATEGORY_PERSONAL"], from: m.from, subject: m.subject, snippet: m.snippet ?? "", at: Date.now(), added: b.history });
    b.changes.push({ at: b.history, thread: threadId });
    return threadId;
  },
  /** The user stars a thread or puts a label on it (or takes it off) in Gmail. */
  label(email: string, thread: string, label: string, on: boolean) {
    const b = this.box(email);
    b.history += 1;
    b.changes.push({ at: b.history, thread });
    for (const m of b.messages) {
      if (m.threadId !== thread) continue;
      m.labelIds = m.labelIds.filter((l) => l !== label);
      if (on) m.labelIds.push(label);
    }
  },
  /** Something happened to a thread: archived (INBOX off), deleted (TRASH), read. */
  change(email: string, thread: string, how: "archive" | "trash" | "read" | "delete") {
    const b = this.box(email);
    b.history += 1;
    b.changes.push({ at: b.history, thread });
    if (how === "delete") b.messages = b.messages.filter((m) => m.threadId !== thread);
    for (const m of b.messages) {
      if (m.threadId !== thread) continue;
      if (how === "archive") m.labelIds = m.labelIds.filter((l) => l !== "INBOX");
      if (how === "trash") m.labelIds = [...m.labelIds.filter((l) => l !== "INBOX"), "TRASH"];
      if (how === "read") m.labelIds = m.labelIds.filter((l) => l !== "UNREAD");
    }
  },
};

const fakeBackend = {
  connect(want: GoogleNeed[]): GoogleProfile {
    if (fakeGmail.refuse) {
      const e = fakeGmail.refuse;
      fakeGmail.refuse = null;
      throw new Error(e);
    }
    const b = fakeGmail.box(fakeGmail.nextAccount);
    b.signedOut = false;
    b.granted = [...new Set([...b.granted, ...want])];
    return { email: fakeGmail.nextAccount, historyId: b.granted.includes("mail") ? String(b.history) : null };
  },
  box(email: string) {
    const b = fakeGmail.box(email);
    if (b.signedOut) throw new Error(`${SIGNED_OUT} ${email} isn't signed in to Gmail Forgor.`);
    return b;
  },
  history(email: string, start: string): GmailHistory {
    const b = this.box(email);
    const from = Number(start);
    return {
      historyId: String(b.history),
      added: b.messages.filter((m) => m.added > from).map((m) => ({ id: m.id, threadId: m.threadId, labelIds: m.labelIds })),
      touched: [...new Set(b.changes.filter((c) => c.at > from).map((c) => c.thread))],
      expired: false,
    };
  },
  message(email: string, id: string): GmailMessage | null {
    const m = this.box(email).messages.find((x) => x.id === id);
    return m ? { id: m.id, threadId: m.threadId, labelIds: m.labelIds, from: m.from, subject: m.subject, snippet: m.snippet, at: m.at } : null;
  },
  threadLabels(email: string, id: string): string[] | null {
    const ms = this.box(email).messages.filter((m) => m.threadId === id);
    return ms.length ? [...new Set(ms.flatMap((m) => m.labelIds))] : null;
  },
  unread(email: string): number {
    const other = ["CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];
    const ms = this.box(email).messages.filter((m) => m.labelIds.includes("INBOX") && m.labelIds.includes("UNREAD") && !m.labelIds.some((l) => other.includes(l)));
    return new Set(ms.map((m) => m.threadId)).size;
  },
  labelled(email: string, label: string): string[] {
    const ms = this.box(email).messages.filter((m) => m.labelIds.includes(label));
    return [...new Set([...ms].sort((a, b) => b.at - a.at).map((m) => m.threadId))];
  },
  thread(email: string, id: string): GmailThreadInfo | null {
    const ms = this.box(email).messages.filter((m) => m.threadId === id);
    if (!ms.length) return null;
    const from = ms.find((m) => !m.from.toLowerCase().includes(email.toLowerCase()))?.from ?? ms[0].from;
    return { id, subject: ms[0].subject, from, snippet: ms[ms.length - 1].snippet, at: ms[ms.length - 1].at };
  },
  setLabel(email: string, thread: string, label: string, on: boolean) {
    const b = this.box(email);
    if (!b.granted.includes("modify")) throw new Error(`${NEEDS_MODIFY} Forgor may only read ${email}: click Allow in Google in Gmail Forgor's settings to let it take stars and labels off.`);
    fakeGmail.marks.push({ email, thread, label, on });
    fakeGmail.label(email, thread, label, on);
  },
};

// ------------------------------------------------------------------ API

/** Signs a Google account in (the browser's account picker); answers which one. */
/**
 * Signs a Google account in (the browser's account picker), asking for what `want` lists
 * (what every Google plugin that's on needs; app/google.ts); answers which account it was.
 */
export async function connectGoogle(hint: string | undefined, want: GoogleNeed[]): Promise<GoogleProfile> {
  if (!isTauri()) return fakeBackend.connect(want);
  return call<GoogleProfile>("gmail_connect", { hint: hint ?? null, want });
}

export async function disconnectGoogle(email: string): Promise<void> {
  if (!isTauri()) {
    fakeGmail.box(email).signedOut = true;
    return;
  }
  await call("gmail_disconnect", { email });
}

export async function gmailProfile(email: string): Promise<GmailProfile> {
  if (!isTauri()) return { email, historyId: String(fakeBackend.box(email).history) };
  return call<GmailProfile>("gmail_profile", { email });
}

export async function gmailHistory(email: string, start: string): Promise<GmailHistory> {
  if (!isTauri()) return fakeBackend.history(email, start);
  return call<GmailHistory>("gmail_history", { email, start });
}

export async function gmailMessage(email: string, id: string): Promise<GmailMessage | null> {
  if (!isTauri()) return fakeBackend.message(email, id);
  return call<GmailMessage | null>("gmail_message", { email, id });
}

/** A thread's labels, or null when it's gone. */
export async function gmailThreadLabels(email: string, id: string): Promise<string[] | null> {
  if (!isTauri()) return fakeBackend.threadLabels(email, id);
  return call<string[] | null>("gmail_thread_labels", { email, id });
}

/** How many unread conversations the Primary inbox has: Gmail's own number beside Inbox. */
export async function gmailUnread(email: string): Promise<number> {
  if (!isTauri()) return fakeBackend.unread(email);
  return call<number>("gmail_unread", { email });
}

/** The user's own labels. */
export async function gmailLabels(email: string): Promise<GmailLabel[]> {
  if (!isTauri()) return [...fakeBackend.box(email).labels];
  return call<GmailLabel[]>("gmail_labels", { email });
}

/** The threads with the star ("STARRED") or one of the user's labels now. */
export async function gmailLabelled(email: string, label: string): Promise<string[]> {
  if (!isTauri()) return fakeBackend.labelled(email, label);
  return call<string[]>("gmail_labelled", { email, label });
}

/** A thread's subject, sender and preview, or null when it's gone. */
export async function gmailThread(email: string, id: string): Promise<GmailThreadInfo | null> {
  if (!isTauri()) return fakeBackend.thread(email, id);
  return call<GmailThreadInfo | null>("gmail_thread", { email, id });
}

/** What the account's sign-in allows. */
export async function googleScopes(email: string): Promise<GoogleNeed[]> {
  if (!isTauri()) return [...fakeGmail.box(email).granted];
  return call<GoogleNeed[]>("google_scopes", { email });
}

/** Puts the star or one of the user's labels on a thread, or takes it off. */
export async function setGmailThreadLabel(email: string, thread: string, label: string, on: boolean): Promise<void> {
  if (!isTauri()) return fakeBackend.setLabel(email, thread, label, on);
  await call("gmail_thread_label", { email, thread, label, on });
}

// ------------------------------------------------------------------ webview

const gmailView = viewLife(
  () => (isTauri() ? call("gmail_view_start") : Promise.resolve()),
  () => (isTauri() ? call("gmail_view_stop") : Promise.resolve()),
);
export const startGmailView = () => gmailView.start();
export const stopGmailView = () => gmailView.stop();

/** Shows the webview over this rectangle (CSS pixels of this page; `zoom` is the page zoom). */
export async function placeGmailView(rect: { x: number; y: number; width: number; height: number; viewport: number; window: string }, zoom: number) {
  if (!isTauri()) return;
  await call("gmail_view_place", { x: rect.x * zoom, y: rect.y * zoom, width: rect.width * zoom, height: rect.height * zoom, viewport: rect.viewport * zoom, window: rect.window });
}

export async function hideGmailView() {
  if (isTauri()) await call("gmail_view_hide");
}

export async function reloadGmailView() {
  if (isTauri()) await call("gmail_view_reload");
}

/** Shows a thread (or the inbox) of this account in Gmail's page. */
export async function openInGmail(email: string, thread: string | null) {
  if (!isTauri()) {
    fakeGmail.opened.push({ email, thread });
    return;
  }
  await call("gmail_view_open", { email, thread });
}

/** Loads a Gmail link (mail.google.com/mail/…, checked in Rust) in Gmail's page. */
export async function openGmailLink(url: string) {
  if (!isTauri()) {
    fakeGmail.links.push(url);
    return;
  }
  await call("gmail_view_link", { url });
}

/** Theme spike (dev builds): writes what Gmail's page is drawn with to the temp folder. */
export async function probeGmailTheme() {
  if (isTauri()) await call("gmail_view_probe");
}

/** Forgor's colors for Gmail's page (its CSS variables as `#rrggbb(aa)`), or null for Gmail's own. */
export async function setGmailTheme(theme: { appearance: "light" | "dark"; vars: Record<string, string> } | null) {
  if (isTauri()) await call("gmail_view_theme", { appearance: theme?.appearance ?? null, vars: theme?.vars ?? null });
}

export type GmailEvent = { kind: "shortcut"; id: string };

export async function onGmailEvent(handler: (e: GmailEvent) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  return onTauriEvent<GmailEvent>("gmail://event", handler);
}
