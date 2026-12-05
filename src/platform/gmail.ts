import { isTauri } from "./env";

/**
 * Gmail Forgor: the Gmail API, read-only (src-tauri/src/gmail.rs: sign-in per
 * Google account, history, a message's headers and snippet, a thread's
 * labels; tokens stay in Rust) and Gmail's own web app in a child webview
 * (src-tauri/src/gmail_view.rs). The browser build has a fake mailbox
 * (`fakeGmail`, e2e: `__wn.fakeGmail`).
 */

export interface GmailProfile {
  email: string;
  historyId: string;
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
  boxes: new Map<string, { history: number; messages: FakeMessage[]; changes: { at: number; thread: string }[]; signedOut: boolean }>(),
  opened: [] as { email: string; thread: string | null }[],
  /** Looks at the mailboxes now (set by the plugin while it runs). */
  check: null as null | (() => Promise<void>),
  box(email: string) {
    let b = this.boxes.get(email);
    if (!b) this.boxes.set(email, (b = { history: 100, messages: [], changes: [], signedOut: false }));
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
  connect(): GmailProfile {
    if (fakeGmail.refuse) {
      const e = fakeGmail.refuse;
      fakeGmail.refuse = null;
      throw new Error(e);
    }
    const b = fakeGmail.box(fakeGmail.nextAccount);
    b.signedOut = false;
    return { email: fakeGmail.nextAccount, historyId: String(b.history) };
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
};

// ------------------------------------------------------------------ API

/** Signs a Google account in (the browser's account picker); answers which one. */
export async function connectGmail(hint?: string): Promise<GmailProfile> {
  if (!isTauri()) return fakeBackend.connect();
  return call<GmailProfile>("gmail_connect", { hint: hint ?? null });
}

export async function disconnectGmail(email: string): Promise<void> {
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

// ------------------------------------------------------------------ webview

export async function startGmailView() {
  if (isTauri()) await call("gmail_view_start");
}

export async function stopGmailView() {
  if (isTauri()) await call("gmail_view_stop");
}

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

/** Theme spike (dev builds): writes what Gmail's page is drawn with to the temp folder. */
export async function probeGmailTheme() {
  if (isTauri()) await call("gmail_view_probe");
}

/** Forgor's colors for Gmail's page (its CSS variables as `#rrggbb(aa)`), or null for Gmail's own. */
export async function setGmailTheme(theme: { appearance: "light" | "dark"; vars: Record<string, string> } | null) {
  if (isTauri()) await call("gmail_view_theme", { appearance: theme?.appearance ?? null, vars: theme?.vars ?? null });
}

export type GmailEvent = { kind: "shortcut"; id: string } | { kind: "download"; name: string; failed: boolean };

export async function onGmailEvent(handler: (e: GmailEvent) => void): Promise<() => void> {
  if (!isTauri()) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<GmailEvent>("gmail://event", (e) => handler(e.payload));
}
