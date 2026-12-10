import { describe, expect, it } from "vitest";
import type { GmailHistory, GmailMessage } from "@/platform/gmail";
import { applyLook, decodeEntities, inPrimaryInbox, isNewMail, lookAt, parseThreadParam, senderName, threadParam, toItems, type GmailApi, type MailThread } from "./state";

const PRIMARY = ["INBOX", "UNREAD", "CATEGORY_PERSONAL"];
const ME = "someone@example.com";

describe("what counts", () => {
  it("is mail in the Primary inbox (also with Gmail's tabs off), not in another tab, the trash or spam", () => {
    expect(inPrimaryInbox(PRIMARY)).toBe(true);
    expect(inPrimaryInbox(["INBOX"])).toBe(true);
    expect(inPrimaryInbox(["INBOX", "CATEGORY_PROMOTIONS"])).toBe(false);
    expect(inPrimaryInbox(["INBOX", "TRASH"])).toBe(false);
    expect(inPrimaryInbox(["CATEGORY_PERSONAL"])).toBe(false);
  });
  it("is mail in the inbox, also mail to myself, but not my replies (SENT, not in the inbox) or a draft", () => {
    expect(isNewMail(PRIMARY)).toBe(true);
    expect(isNewMail([...PRIMARY, "SENT"])).toBe(true);
    expect(isNewMail(["SENT", "IMPORTANT"])).toBe(false);
    expect(isNewMail(["DRAFT"])).toBe(false);
  });
});

describe("text from mail", () => {
  it("names the sender", () => {
    expect(senderName('"Anna Jansen" <anna@x.nl>')).toBe("Anna Jansen");
    expect(senderName("Anna Jansen <anna@x.nl>")).toBe("Anna Jansen");
    expect(senderName("<anna@x.nl>")).toBe("anna@x.nl");
    expect(senderName("anna@x.nl")).toBe("anna@x.nl");
  });
  it("decodes Gmail's snippet entities into plain text", () => {
    expect(decodeEntities("it&#39;s &lt;b&gt; &amp; &quot;x&quot; &#x1F600; &bogus;")).toBe("it's <b> & \"x\" 😀 &bogus;");
  });
  it("opens a thread by '<email> <thread>'", () => {
    expect(parseThreadParam(threadParam(ME, "18c1"))).toEqual({ email: ME, thread: "18c1" });
    expect(parseThreadParam(ME)).toEqual({ email: ME, thread: null });
    expect(parseThreadParam(undefined)).toBeNull();
  });
});

const msg = (id: string, threadId: string, over: Partial<GmailMessage> = {}): GmailMessage => ({ id, threadId, labelIds: PRIMARY, from: "Anna <anna@x.nl>", subject: `About ${id}`, snippet: "Hi", at: 1000 + parseInt(id, 16), ...over });

function fakeApi(history: GmailHistory, messages: GmailMessage[], threads: Record<string, string[] | null> = {}) {
  const asked: string[] = [];
  const api: GmailApi = {
    history: async () => history,
    message: async (_, id) => {
      asked.push(`message ${id}`);
      return messages.find((m) => m.id === id) ?? null;
    },
    threadLabels: async (_, id) => {
      asked.push(`thread ${id}`);
      return id in threads ? threads[id] : PRIMARY;
    },
  };
  return { api, asked };
}

const thread = (threadId: string, over: Partial<MailThread> = {}): MailThread => ({ email: ME, threadId, messageIds: [`${threadId}0`], from: "Bob <b@x.nl>", subject: "Old", snippet: "", at: 500, entries: [`entry-${threadId}`], ...over });

describe("lookAt", () => {
  it("finds new Primary mail and leaves out other tabs, my own and what's already known", async () => {
    const { api, asked } = fakeApi(
      {
        historyId: "9",
        expired: false,
        touched: ["a1", "b2", "c3", "d4"],
        added: [
          { id: "a1", threadId: "a1", labelIds: PRIMARY },
          { id: "b2", threadId: "b2", labelIds: ["INBOX", "CATEGORY_PROMOTIONS"] },
          { id: "c3", threadId: "c3", labelIds: ["SENT"] },
          { id: "d40", threadId: "d4", labelIds: PRIMARY },
          { id: "e5", threadId: "e5", labelIds: PRIMARY },
        ],
      },
      // e5 was archived before Forgor looked: its labels now say so.
      [msg("a1", "a1"), msg("e5", "e5", { labelIds: ["UNREAD"] })],
    );
    const r = await lookAt({ email: ME, historyId: "1" }, [thread("d4", { messageIds: ["d40"] })], api);
    expect(r.historyId).toBe("9");
    expect(r.fresh.map((m) => m.id)).toEqual(["a1"]);
    expect(asked).toEqual(["message a1", "message e5", "thread d4"]);
  });

  it("says which of its threads left the Primary inbox (archived, deleted, moved), only asking about changed ones", async () => {
    const { api, asked } = fakeApi({ historyId: "9", expired: false, added: [], touched: ["f1", "f2", "f3", "f4"] }, [], {
      f1: ["UNREAD"],
      f2: null,
      f3: ["INBOX", "CATEGORY_UPDATES"],
      f4: PRIMARY,
    });
    const r = await lookAt({ email: ME, historyId: "1" }, ["f1", "f2", "f3", "f4", "f5"].map((t) => thread(t)), api);
    expect(r.gone).toEqual(["f1", "f2", "f3"]);
    expect(asked).not.toContain("thread f5");
  });

  it("checks every thread when Gmail's history was too old to say what changed", async () => {
    const { api } = fakeApi({ historyId: "50", expired: true, added: [], touched: [] }, [], { f1: ["SENT"] });
    const r = await lookAt({ email: ME, historyId: "1" }, [thread("f1"), thread("f2"), thread("f3", { email: "other@example.com" })], api);
    expect(r.gone).toEqual(["f1"]);
  });

  it("checks every thread when asked to (the safety net), even ones the history didn't name", async () => {
    // Archived in another client, but the history said nothing about it.
    const { api, asked } = fakeApi({ historyId: "9", expired: false, added: [], touched: [] }, [], { f1: ["UNREAD"] });
    const quiet = await lookAt({ email: ME, historyId: "1" }, [thread("f1"), thread("f2")], api);
    expect(quiet.gone).toEqual([]);
    expect(asked).toEqual([]);
    const all = await lookAt({ email: ME, historyId: "1" }, [thread("f1"), thread("f2")], api, { all: true });
    expect(all.gone).toEqual(["f1"]);
    expect(asked).toEqual(["thread f1", "thread f2"]);
  });
});

describe("applyLook", () => {
  it("adds new mail per thread (the newest message wins), keeps its notification entries, and drops gone threads", () => {
    const before = [thread("f1"), thread("f2"), thread("f2", { email: "other@example.com" })];
    const after = applyLook(before, ME, [msg("a1", "f1", { subject: "Re: Old", at: 2000 }), msg("a2", "a2")], new Map([["a1", "n1"], ["a2", "n2"]]), ["f2"]);
    expect(after.map((t) => [t.email, t.threadId, t.subject, t.messageIds, t.entries])).toEqual([
      [ME, "f1", "Re: Old", ["f10", "a1"], ["entry-f1", "n1"]],
      ["other@example.com", "f2", "Old", ["f20"], ["entry-f2"]],
      [ME, "a2", "About a2", ["a2"], ["n2"]],
    ]);
  });
});

describe("toItems", () => {
  it("is one item per thread, newest first, opening it in the Gmail tab", () => {
    const items = toItems([thread("f1", { subject: "Offerte &amp; planning", from: '"Anna J" <a@x.nl>', at: Date.UTC(2026, 11, 4, 9) }), thread("f2", { subject: "", messageIds: ["1", "2"], at: Date.UTC(2026, 11, 4, 10) })], false);
    expect(items.map((i) => [i.id, i.title, i.key, i.status])).toEqual([
      [`${ME}:f2`, "(no subject)", "Bob", "2 new emails"],
      [`${ME}:f1`, "Offerte & planning", "Anna J", "New email"],
    ]);
    expect(items[1]).toMatchObject({ needsMe: true, updatedAt: "2026-12-04T09:00:00.000Z", url: `https://mail.google.com/mail/?authuser=${encodeURIComponent(ME)}#inbox/f1` });
    expect(toItems([thread("f1")], true)[0].key).toBe(`Bob · ${ME}`);
  });
});
