import { withReadableErrors } from "@/lib/serviceError";
import { isTauri } from "./env";

/**
 * Jira Cloud (src-tauri/src/jira.rs): email + API token, the token kept in the
 * OS keychain. GETs on the REST API, plus the few changes Forgor makes
 * (`send`: fields, status, assignee, sprint, comments; Rust only allows
 * those). The browser build (demo, e2e) gets a fake site that answers the
 * same paths with the same shapes.
 */

export interface JiraAccount {
  /** "https://acme.atlassian.net" */
  site: string;
  accountId: string;
  displayName: string;
  email: string;
}

export interface JiraBackend {
  /** Checks the token with Jira and stores it in the keychain. */
  connect(site: string, email: string, token: string): Promise<JiraAccount>;
  disconnect(account: JiraAccount): Promise<void>;
  /** GET a REST path ("/rest/api/3/…", "/rest/agile/1.0/…"). */
  get<T>(account: JiraAccount, path: string): Promise<T>;
  /** A change (PUT/POST on one of the paths jira.rs allows). Answers Jira's JSON, or null. */
  send<T = unknown>(account: JiraAccount, method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T>;
  /** An attachment's bytes (they need the login, so the webview can't load them itself). */
  attachment(account: JiraAccount, id: string): Promise<ArrayBuffer>;
}

let backend: JiraBackend | null = null;

export function jira(): JiraBackend {
  backend ??= isTauri() ? tauriBackend() : fakeBackend();
  return backend;
}

function tauriBackend(): JiraBackend {
  // Errors made readable: an HTML error page becomes a sentence, the page itself goes to the console.
  const invoke = <T>(cmd: string, args?: Record<string, unknown>) => withReadableErrors(async () => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args), "Jira");
  return {
    connect: (site, email, token) => invoke("jira_connect", { site, email, token }),
    disconnect: (a) => invoke("jira_disconnect", { site: a.site, email: a.email }),
    get: (a, path) => invoke("jira_get", { site: a.site, email: a.email, path }),
    send: (a, method, path, body) => invoke("jira_send", { site: a.site, email: a.email, method, path, body: body ?? null }),
    attachment: (a, id) => invoke("jira_attachment", { site: a.site, email: a.email, id }),
  };
}

// ---------------------------------------------------------------- browser fake

const doc = (...paragraphs: string[]) => ({
  type: "doc",
  version: 1,
  content: paragraphs.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })),
});

const person = (name: string) => ({ accountId: name.toLowerCase(), displayName: name });
const ME = person("Demo User");

/** One paragraph where "@Demo User" is a real mention of me. */
const docMentioningMe = (text: string) => ({
  type: "doc",
  version: 1,
  content: [
    {
      type: "paragraph",
      content: text
        .split(/(@Demo User)/)
        .filter(Boolean)
        .map((part) => (part === "@Demo User" ? { type: "mention", attrs: { id: ME.accountId, text: "@Demo User" } } : { type: "text", text: part })),
    },
  ],
});

const STATUS = {
  todo: { id: "1", name: "To Do", statusCategory: { key: "new", name: "To Do" } },
  progress: { id: "3", name: "In Progress", statusCategory: { key: "indeterminate", name: "In Progress" } },
  review: { id: "10001", name: "In Review", statusCategory: { key: "indeterminate", name: "In Progress" } },
  done: { id: "10002", name: "Done", statusCategory: { key: "done", name: "Done" } },
};

const PROJECTS = { WEB: { key: "WEB", name: "Website" }, APP: { key: "APP", name: "Mobile app" } };

/** Remaining estimates in seconds, like Jira sends them. */
const ESTIMATES: Record<string, number> = { "WEB-12": 3 * 3600, "APP-41": 30 * 60 };

const FAKE_ISSUES = [
  { key: "WEB-12", summary: "Homepage hero loads slowly on mobile", status: STATUS.progress, priority: "High", type: "Bug", project: PROJECTS.WEB, due: "2026-10-20", updated: "2026-10-12T09:30:00.000+0200" },
  { key: "WEB-15", summary: "Add dark mode to the marketing site", status: STATUS.todo, priority: "Medium", type: "Story", project: PROJECTS.WEB, due: null, updated: "2026-10-10T14:00:00.000+0200" },
  { key: "WEB-9", summary: "Update cookie banner texts", status: STATUS.review, priority: "Low", type: "Task", project: PROJECTS.WEB, due: "2026-10-15", updated: "2026-10-11T11:00:00.000+0200" },
  // Resolved a few days ago, whatever day the tests run (the items API keeps a week of finished tickets).
  { key: "WEB-3", summary: "Set up analytics", status: STATUS.done, priority: "Medium", type: "Task", project: PROJECTS.WEB, due: null, updated: "2026-10-01T10:00:00.000+0200", resolved: new Date(Date.now() - 3 * 86_400_000).toISOString() },
  { key: "APP-41", summary: "Crash when opening notifications on Android 14", status: STATUS.todo, priority: "Highest", type: "Bug", project: PROJECTS.APP, due: "2026-10-14", updated: "2026-10-12T16:45:00.000+0200" },
  { key: "APP-38", summary: "Onboarding: skip button", status: STATUS.progress, priority: "Medium", type: "Story", project: PROJECTS.APP, due: null, updated: "2026-10-09T08:15:00.000+0200" },
  // Others' tickets (and unassigned ones): only on the board page. `sprint` overrides the default (WEB's open tickets are in the active sprint).
  { key: "WEB-20", summary: "Footer links", status: STATUS.todo, priority: "Medium", type: "Story", project: PROJECTS.WEB, due: null, updated: "2026-10-08T09:00:00.000+0200", assignee: "Sanne de Vries" },
  { key: "WEB-22", summary: "Blog listing", status: STATUS.review, priority: "High", type: "Story", project: PROJECTS.WEB, due: null, updated: "2026-10-07T09:00:00.000+0200", assignee: "Joost Bakker" },
  { key: "WEB-23", summary: "Favicon", status: STATUS.done, priority: "Low", type: "Task", project: PROJECTS.WEB, due: null, updated: "2026-10-06T09:00:00.000+0200", assignee: "Lisa Jansen", sprint: 11 },
  { key: "WEB-24", summary: "Search page", status: STATUS.todo, priority: "Medium", type: "Story", project: PROJECTS.WEB, due: null, updated: "2026-10-05T09:00:00.000+0200", assignee: null, sprint: 12 },
  { key: "WEB-25", summary: "Newsletter form", status: STATUS.todo, priority: "Low", type: "Story", project: PROJECTS.WEB, due: null, updated: "2026-10-04T09:00:00.000+0200", assignee: null, sprint: null },
  // Sub-tasks of WEB-24 in the next sprint (the board page's swimlanes; pick "WEB Sprint 8" in its Sprint filter).
  { key: "WEB-26", summary: "Search page: results list", status: STATUS.progress, priority: "Medium", type: "Sub-task", project: PROJECTS.WEB, due: null, updated: "2026-10-05T10:00:00.000+0200", assignee: "Lisa Jansen", sprint: 12, parent: "WEB-24" },
  { key: "WEB-27", summary: "Search page: filters", status: STATUS.todo, priority: "Low", type: "Sub-task", project: PROJECTS.WEB, due: null, updated: "2026-10-05T11:00:00.000+0200", assignee: "Sanne de Vries", sprint: 12, parent: "WEB-24" },
  { key: "APP-44", summary: "Push notification settings", status: STATUS.todo, priority: "Medium", type: "Story", project: PROJECTS.APP, due: null, updated: "2026-10-03T09:00:00.000+0200", assignee: "Joost Bakker" },
];

type FakeIssue = (typeof FAKE_ISSUES)[number] & { assignee?: string | null; sprint?: number | null; parent?: string };

const FAKE_BOARDS = [
  { id: 1, name: "WEB board", type: "scrum", location: { projectKey: "WEB", projectName: "Website", displayName: "Website (WEB)" } },
  { id: 2, name: "APP board", type: "kanban", location: { projectKey: "APP", projectName: "Mobile app", displayName: "Mobile app (APP)" } },
  // A board not named after its project, and enough boards for more than one page (50)
  { id: 3, name: "Sprint board", type: "scrum", location: { projectKey: "SG", projectName: "Schadegarant", displayName: "Schadegarant (SG)" } },
  ...Array.from({ length: 60 }, (_, i) => ({ id: 100 + i, name: `Team ${i + 1} board`, type: "kanban", location: { projectKey: "OPS", projectName: "Operations", displayName: "Operations (OPS)" } })),
];

/** A second demo site (any address with "client" in it), with its own tickets and a board id that clashes with WEB's. */
const CLIENT_PROJECT = { key: "CL", name: "Client portal" };
const CLIENT_ISSUES: typeof FAKE_ISSUES = [
  { key: "CL-7", summary: "Renew the SSL certificate", status: STATUS.todo, priority: "High", type: "Task", project: CLIENT_PROJECT, due: null, updated: "2026-10-13T08:00:00.000+0200" },
  { key: "WEB-12", summary: "Client site: contact form sends twice", status: STATUS.progress, priority: "Medium", type: "Bug", project: { key: "WEB", name: "Client website" }, due: null, updated: "2026-10-08T08:00:00.000+0200" },
];
const CLIENT_BOARDS = [{ id: 1, name: "Client portal board", type: "kanban", location: { projectKey: "CL", projectName: "Client portal", displayName: "Client portal (CL)" } }];
const isClient = (a: JiraAccount) => /client/i.test(a.site);

/** People on the fake site (assignee picker, mentions). */
const PEOPLE = [ME, person("Sanne de Vries"), person("Joost Bakker"), person("Lisa Jansen")];

const PRIORITIES = ["Highest", "High", "Medium", "Low", "Lowest"].map((name, i) => ({ id: String(i + 1), name }));

/** WEB's scrum board has sprints; the fake's sprint field is customfield_10020 like on most sites. */
const SPRINT_FIELD = "customfield_10020";
const SPRINTS = [
  { id: 11, name: "WEB Sprint 7", state: "active", boardId: 1, startDate: "2026-11-23T09:00:00.000Z", endDate: "2026-12-07T17:00:00.000Z" },
  { id: 12, name: "WEB Sprint 8", state: "future", boardId: 1 },
];

/** Board columns (status ids): the kanban board puts review and progress together, like many do. */
const BOARD_COLUMNS: Record<string, { name: string; statuses: { id: string }[] }[]> = {
  scrum: [
    { name: "To Do", statuses: [{ id: STATUS.todo.id }] },
    { name: "In Progress", statuses: [{ id: STATUS.progress.id }] },
    { name: "In Review", statuses: [{ id: STATUS.review.id }] },
    { name: "Client review", statuses: [] },
    { name: "Done", statuses: [{ id: STATUS.done.id }] },
  ],
  kanban: [
    { name: "To Do", statuses: [{ id: STATUS.todo.id }] },
    { name: "Doing", statuses: [{ id: STATUS.progress.id }, { id: STATUS.review.id }] },
    { name: "Done", statuses: [{ id: STATUS.done.id }] },
  ],
};

/** Changes made through the fake (send): per ticket key. */
const EDITS = new Map<string, { summary?: string; description?: unknown; status?: (typeof STATUS)[keyof typeof STATUS]; assignee?: ReturnType<typeof person> | null; priority?: string; sprint?: number | null }>();
const edit = (key: string) => {
  const e = EDITS.get(key) ?? {};
  EDITS.set(key, e);
  return e;
};

/** The transitions every ticket has (any status to any other). */
const TRANSITIONS = [
  { id: "11", name: "To Do", to: STATUS.todo },
  { id: "21", name: "In Progress", to: STATUS.progress },
  { id: "31", name: "In Review", to: STATUS.review },
  { id: "41", name: "Done", to: STATUS.done },
];

/** The board order (Jira's rank): ticket keys, first = top. New tickets go last. */
const ORDER = new Map<typeof FAKE_ISSUES, string[]>();
const orderOf = (all: typeof FAKE_ISSUES) => {
  let o = ORDER.get(all);
  if (!o) ORDER.set(all, (o = all.map((i) => i.key)));
  return o;
};
const byRank = <I extends { key: string }>(all: typeof FAKE_ISSUES, list: I[]) => {
  const o = orderOf(all);
  return [...list].sort((a, b) => o.indexOf(a.key) - o.indexOf(b.key));
};

/** Ticket types a project can create (sub-tasks and epics are left out by the app). */
const ISSUE_TYPES = [
  { id: "10000", name: "Epic", subtask: false, hierarchyLevel: 1 },
  { id: "10001", name: "Story", subtask: false, hierarchyLevel: 0 },
  { id: "10002", name: "Task", subtask: false, hierarchyLevel: 0 },
  { id: "10003", name: "Bug", subtask: false, hierarchyLevel: 0 },
  { id: "10004", name: "Sub-task", subtask: true, hierarchyLevel: -1 },
];

/** Comments added while the fake runs (fakeJira.comment). */
const EXTRA_COMMENTS = new Map<string, { id: string; author: ReturnType<typeof person>; created: string; updated: string; body: unknown }[]>();

/** Comments edited while the fake runs, by "<key>/<comment id>". */
const EDITED_COMMENTS = new Map<string, { body: unknown; updated: string }>();
/** Comments deleted while the fake runs, by "<key>/<comment id>". */
const DELETED_COMMENTS = new Set<string>();
const withEdits = <C extends { id: string }>(key: string, list: C[]) =>
  list.filter((c) => !DELETED_COMMENTS.has(`${key}/${c.id}`)).map((c) => ({ ...c, ...EDITED_COMMENTS.get(`${key}/${c.id}`) }));

/** Browser build / e2e: make things happen on the fake site (for notifications). */
export const fakeJira = {
  assign(key: string, summary: string) {
    FAKE_ISSUES.push({ key, summary, status: STATUS.todo, priority: "Medium", type: "Task", project: PROJECTS.WEB, due: null, updated: new Date().toISOString() });
  },
  /** "@Demo User" in `text` mentions me. */
  comment(key: string, author: string, text: string) {
    const now = new Date().toISOString();
    const list = EXTRA_COMMENTS.get(key) ?? [];
    list.push({ id: `x${Date.now()}${list.length}`, author: author === ME.displayName ? ME : person(author), created: now, updated: now, body: docMentioningMe(text) });
    EXTRA_COMMENTS.set(key, list);
    const issue = FAKE_ISSUES.find((i) => i.key === key);
    if (issue) issue.updated = now;
  },
};

/** Who has the ticket: changes first, then its own `assignee` (none given: me). */
function fakeAssignee(i: FakeIssue) {
  const e = EDITS.get(i.key);
  if (e?.assignee !== undefined) return e.assignee;
  return i.assignee === undefined ? ME : i.assignee ? person(i.assignee) : null;
}

function fakeSprint(i: FakeIssue): number | null {
  const e = EDITS.get(i.key) ?? {};
  if (e.sprint !== undefined) return e.sprint;
  if (i.sprint !== undefined) return i.sprint;
  return i.project.key === "WEB" && i.status !== STATUS.done ? 11 : null;
}

function fakeIssue(i: FakeIssue) {
  const e = EDITS.get(i.key) ?? {};
  const sprint = fakeSprint(i);
  return {
    id: i.key,
    key: i.key,
    fields: {
      summary: e.summary ?? i.summary,
      status: e.status ?? i.status,
      priority: { name: e.priority ?? i.priority },
      issuetype: { name: i.type, subtask: i.type === "Sub-task" },
      parent: i.parent ? { key: i.parent, fields: { summary: FAKE_ISSUES.find((x) => x.key === i.parent)?.summary ?? "" } } : undefined,
      project: i.project,
      assignee: fakeAssignee(i),
      reporter: person("Sanne de Vries"),
      created: "2026-09-30T10:00:00.000+0200",
      updated: i.updated,
      duedate: i.due,
      resolutiondate: ("resolved" in i ? i.resolved : null) ?? null,
      timeestimate: ESTIMATES[i.key] ?? null,
      labels: i.key === "WEB-12" ? ["performance"] : [],
      [SPRINT_FIELD]: sprint ? SPRINTS.filter((x) => x.id === sprint) : null,
      description:
        e.description !== undefined
          ? e.description
          : i.key === "WEB-12"
          ? { ...doc(`Description of ${i.key}.`), content: [...doc(`Description of ${i.key}.`).content, { type: "mediaSingle", content: [{ type: "media", attrs: { id: "abc", type: "file", alt: "hero.svg" } }] }] }
          : doc(`Description of ${i.key}.`, "Steps to reproduce: open the page on a phone."),
      attachment: i.key === "WEB-12" ? [{ id: "10001", filename: "hero.svg", mimeType: "image/svg+xml", size: 300 }, { id: "10002", filename: "proposal.svg", mimeType: "image/svg+xml", size: 300 }] : [],
    },
  };
}

/** What the fake understands of a JQL query: open only, project, and "assigned to me" (always true here). */
function fakeSearch(jql: string, all = FAKE_ISSUES) {
  // Changes made through the fake count: a ticket moved to Done or given to someone else leaves "mine, open".
  const status = (i: (typeof FAKE_ISSUES)[number]) => EDITS.get(i.key)?.status ?? i.status;
  const mine = (i: FakeIssue) => !/currentUser\(\)/.test(jql) || fakeAssignee(i)?.accountId === ME.accountId;
  if (/statusCategory\s*=\s*Done/i.test(jql)) {
    const since = Date.now() - 7 * 86_400_000;
    return all.filter((i) => mine(i) && status(i) === STATUS.done && "resolved" in i && i.resolved && Date.parse(i.resolved) >= since).map(fakeIssue);
  }
  const open = /statusCategory\s*!=\s*Done/i.test(jql) && !/OR updated/i.test(jql);
  const project = /project\s*=\s*"?(\w+)"?/i.exec(jql)?.[1];
  return all.filter((i) => mine(i) && (!open || status(i) !== STATUS.done) && (!project || i.project.key === project)).map(fakeIssue);
}

function fakeBackend(): JiraBackend {
  const tick = () => new Promise((r) => setTimeout(r, 30));
  return {
    connect: async (site, email, token) => {
      await tick();
      if (!token.trim()) throw new Error("Enter your email and an API token");
      if (token.trim() === "wrong") throw new Error("Jira didn't accept the email and API token (wrong, expired or revoked). Connect again in Settings → Jira.");
      const host = site.trim().replace(/^https?:\/\//, "").split("/")[0].toLowerCase();
      return { site: `https://${host.includes(".") ? host : `${host}.atlassian.net`}`, accountId: ME.accountId, displayName: ME.displayName, email: email.trim() };
    },
    disconnect: async () => {},
    attachment: async () => {
      await tick();
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#6366f1"/><text x="20" y="70" font-size="28" fill="white">hero.svg</text></svg>`;
      return new TextEncoder().encode(svg).buffer as ArrayBuffer;
    },
    send: async <T,>(account: JiraAccount, method: string, path: string, body?: unknown): Promise<T> => {
      await tick();
      const ISSUES = isClient(account) ? CLIENT_ISSUES : FAKE_ISSUES;
      const b = (body ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const now = new Date().toISOString();
      const touch = (key: string) => {
        const issue = ISSUES.find((i) => i.key === key);
        if (!issue) throw new Error("Not found in Jira (deleted, or no access).");
        issue.updated = now;
        return edit(key);
      };
      // Moving into a sprint can rank at the same time (rankBeforeIssue / rankAfterIssue), like the rank call.
      const rankIn = (keys: string[]) => {
        const target = b.rankBeforeIssue ?? b.rankAfterIssue;
        if (!target) return;
        const o = orderOf(ISSUES);
        const rest = o.filter((k) => !keys.includes(k));
        const at = rest.indexOf(target);
        if (at < 0) throw new Error(`Jira refused this: Issue ${target} not found.`);
        rest.splice(b.rankBeforeIssue ? at : at + 1, 0, ...keys);
        o.splice(0, o.length, ...rest);
      };
      let m: RegExpExecArray | null;
      if (method === "PUT" && (m = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(path))) {
        const e = touch(m[1]);
        const f = b.fields ?? {};
        if (typeof f.summary === "string") {
          if (!f.summary.trim()) throw new Error("Jira refused this: You must specify a summary of the issue.");
          e.summary = f.summary;
        }
        if ("description" in f) e.description = f.description;
        if (f.priority) e.priority = PRIORITIES.find((x) => x.id === f.priority.id)?.name;
        if (SPRINT_FIELD in f) e.sprint = f[SPRINT_FIELD];
        return null as T;
      }
      if (method === "POST" && (m = /^\/rest\/api\/3\/issue\/([\w-]+)\/transitions$/.exec(path))) {
        const t = TRANSITIONS.find((x) => x.id === b.transition?.id);
        if (!t) throw new Error("Jira refused this: Transition id is not valid for this issue.");
        touch(m[1]).status = t.to;
        return null as T;
      }
      if (method === "PUT" && (m = /^\/rest\/api\/3\/issue\/([\w-]+)\/assignee$/.exec(path))) {
        touch(m[1]).assignee = b.accountId ? (PEOPLE.find((x) => x.accountId === b.accountId) ?? null) : null;
        return null as T;
      }
      if (method === "POST" && (m = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/.exec(path))) {
        touch(m[1]);
        const list = EXTRA_COMMENTS.get(m[1]) ?? [];
        const c = { id: `x${Date.now()}${list.length}`, author: ME, created: now, updated: now, body: b.body, ...(b.parentId ? { parentId: b.parentId } : {}) };
        list.push(c);
        EXTRA_COMMENTS.set(m[1], list);
        return c as T;
      }
      if (method === "PUT" && (m = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment\/(\w+)$/.exec(path))) {
        touch(m[1]);
        EDITED_COMMENTS.set(`${m[1]}/${m[2]}`, { body: b.body, updated: now });
        return null as T;
      }
      if (method === "DELETE" && (m = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment\/(\w+)$/.exec(path))) {
        touch(m[1]);
        DELETED_COMMENTS.add(`${m[1]}/${m[2]}`);
        return null as T;
      }
      if (method === "POST" && (m = /^\/rest\/agile\/1\.0\/sprint\/(\d+)\/issue$/.exec(path))) {
        const keys: string[] = b.issues ?? [];
        for (const key of keys) touch(key).sprint = Number(m[1]);
        rankIn(keys);
        return null as T;
      }
      if (method === "POST" && path === "/rest/agile/1.0/backlog/issue") {
        for (const key of b.issues ?? []) touch(key).sprint = null;
        return null as T;
      }
      if (method === "PUT" && path === "/rest/agile/1.0/issue/rank") {
        const keys: string[] = b.issues ?? [];
        keys.forEach(touch);
        rankIn(keys);
        return null as T;
      }
      if (method === "POST" && path === "/rest/api/3/issue") {
        const f = b.fields ?? {};
        const project = Object.values(PROJECTS).find((x) => x.key === f.project?.key) ?? (isClient(account) ? CLIENT_PROJECT : null);
        if (!project) throw new Error("Jira refused this: Specify a valid project ID or key.");
        if (typeof f.summary !== "string" || !f.summary.trim()) throw new Error("Jira refused this: You must specify a summary of the issue.");
        const type = ISSUE_TYPES.find((x) => x.id === f.issuetype?.id);
        if (!type) throw new Error("Jira refused this: Specify an issue type.");
        const n = Math.max(0, ...ISSUES.filter((i) => i.project.key === project.key).map((i) => Number(i.key.split("-")[1]) || 0)) + 1;
        const key = `${project.key}-${n}`;
        ISSUES.push({ key, summary: f.summary.trim(), status: STATUS.todo, priority: "Medium", type: type.name, project, due: null, updated: now, assignee: null, sprint: null } as FakeIssue);
        orderOf(ISSUES).push(key);
        return { id: key, key } as T;
      }
      throw new Error(`Forgor doesn't make this change in Jira: ${method} ${path}`);
    },
    get: async <T,>(account: JiraAccount, path: string): Promise<T> => {
      await tick();
      const ISSUES = isClient(account) ? CLIENT_ISSUES : FAKE_ISSUES;
      const BOARDS = isClient(account) ? CLIENT_BOARDS : FAKE_BOARDS;
      const url = new URL(path, "https://fake.atlassian.net");
      const p = url.pathname;
      const q = url.searchParams;
      let m: RegExpExecArray | null;
      if (p === "/rest/api/3/myself") return { ...ME, emailAddress: "demo@example.com" } as T;
      if (p === "/rest/agile/1.0/board" && q.get("projectKeyOrId")) {
        return { values: BOARDS.filter((b) => (!q.get("type") || b.type === q.get("type")) && b.location.projectKey === q.get("projectKeyOrId")) } as T;
      }
      if (p === "/rest/agile/1.0/board") {
        const start = Number(q.get("startAt") ?? 0);
        const size = Number(q.get("maxResults") ?? 50);
        return { values: BOARDS.slice(start, start + size), startAt: start, isLast: start + size >= BOARDS.length } as T;
      }
      if ((m = /^\/rest\/agile\/1\.0\/board\/(\d+)\/issue$/.exec(p))) {
        const board = BOARDS.find((b) => b.id === Number(m![1]));
        if (!board) throw new Error("Not found in Jira (deleted, or no access).");
        const issues = byRank(ISSUES, fakeSearch(`${q.get("jql") ?? ""} project = ${board.location.projectKey}`, ISSUES));
        return { issues, total: issues.length, startAt: 0, maxResults: 100 } as T;
      }
      if ((m = /^\/rest\/agile\/1\.0\/board\/(\d+)$/.exec(p))) {
        const board = BOARDS.find((b) => b.id === Number(m![1]));
        if (!board) throw new Error("Not found in Jira (deleted, or no access).");
        return board as T;
      }
      if ((m = /^\/rest\/agile\/1\.0\/board\/(\d+)\/configuration$/.exec(p))) {
        const board = BOARDS.find((b) => b.id === Number(m![1]));
        if (!board) throw new Error("Not found in Jira (deleted, or no access).");
        return { id: board.id, name: board.name, columnConfig: { columns: BOARD_COLUMNS[board.type] } } as T;
      }
      if ((m = /^\/rest\/agile\/1\.0\/board\/(\d+)\/sprint\/(\d+)\/issue$/.exec(p))) {
        const sprint = Number(m[2]);
        const issues = byRank(ISSUES, ISSUES.filter((i) => fakeSprint(i) === sprint)).map(fakeIssue);
        return { issues, total: issues.length, startAt: 0, maxResults: 100 } as T;
      }
      if ((m = /^\/rest\/agile\/1\.0\/board\/(\d+)\/backlog$/.exec(p))) {
        const board = BOARDS.find((b) => b.id === Number(m![1]));
        if (!board) throw new Error("Not found in Jira (deleted, or no access).");
        const open = new Set(SPRINTS.filter((x) => x.boardId === board.id).map((x) => x.id));
        const issues = byRank(ISSUES, ISSUES.filter((i) => i.project.key === board.location.projectKey && (EDITS.get(i.key)?.status ?? i.status) !== STATUS.done && !open.has(fakeSprint(i) ?? -1))).map(fakeIssue);
        return { issues, total: issues.length, startAt: 0, maxResults: 100 } as T;
      }
      if ((m = /^\/rest\/api\/3\/issue\/createmeta\/([\w-]+)\/issuetypes$/.exec(p))) return { issueTypes: ISSUE_TYPES, total: ISSUE_TYPES.length } as T;
      if (p === "/rest/api/3/search/jql") return { issues: fakeSearch(q.get("jql") ?? "", ISSUES), isLast: true } as T;
      if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/comment$/.exec(p))) {
        const comments = withEdits(m[1], [
            { id: "1", author: person("Sanne de Vries"), created: "2026-10-11T09:00:00.000+0200", updated: "2026-10-11T09:00:00.000+0200", body: doc("Can you look at this before Friday?") },
            // Like real Jira: a pasted image has no file name in the document, only a media id; the HTML has the attachment.
            ...(m[1] === "WEB-12"
              ? [{
                  id: "3",
                  author: person("Sanne de Vries"),
                  created: "2026-10-11T09:30:00.000+0200",
                  updated: "2026-10-11T09:30:00.000+0200",
                  body: { ...doc(""), content: [{ type: "mediaSingle", attrs: { layout: "center" }, content: [{ type: "media", attrs: { id: "media-2", type: "file", collection: "" } }] }] },
                  ...(q.get("expand") === "renderedBody"
                    ? { renderedBody: `<p><img src="https://acme.atlassian.net/rest/api/3/attachment/thumbnail/10002" data-attachment-name="proposal.svg" data-media-services-id="media-2" data-media-services-type="file" /></p>` }
                    : {}),
                }]
              : []),
            { id: "2", author: ME, created: "2026-10-12T10:00:00.000+0200", updated: "2026-10-12T10:00:00.000+0200", body: doc(`On it. ${m[1]} is next.`), parentId: 1 },
            ...(EXTRA_COMMENTS.get(m[1]) ?? []),
        ]);
        return { comments, total: comments.length } as T;
      }
      if (p === "/rest/api/3/field") return [{ id: "summary", name: "Summary", schema: { type: "string" } }, { id: SPRINT_FIELD, name: "Sprint", schema: { type: "array", custom: "com.pyxis.greenhopper.jira:gh-sprint" } }] as T;
      if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/transitions$/.exec(p))) return { transitions: TRANSITIONS } as T;
      if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)\/editmeta$/.exec(p))) {
        return {
          fields: {
            summary: { schema: { type: "string" } },
            description: { schema: { type: "doc" } },
            priority: { schema: { type: "priority" }, allowedValues: PRIORITIES },
            [SPRINT_FIELD]: { schema: { type: "array", custom: "com.pyxis.greenhopper.jira:gh-sprint" } },
          },
        } as T;
      }
      if (p === "/rest/api/3/user/assignable/search" || p === "/rest/api/3/user/viewissue/search") {
        const query = (q.get("query") ?? "").toLowerCase();
        return PEOPLE.filter((x) => x.displayName.toLowerCase().includes(query)) as T;
      }
      if ((m = /^\/rest\/agile\/1\.0\/board\/(\d+)\/sprint$/.exec(p))) return { values: SPRINTS.filter((x) => x.boardId === Number(m![1])), isLast: true } as T;
      if ((m = /^\/rest\/api\/3\/issue\/([\w-]+)$/.exec(p))) {
        const issue = ISSUES.find((i) => i.key === m![1]);
        if (!issue) throw new Error("Not found in Jira (deleted, or no access).");
        return fakeIssue(issue) as T;
      }
      throw new Error(`Fake Jira doesn't know ${p}`);
    },
  };
}
