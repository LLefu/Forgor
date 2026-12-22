/** Jira data as Forgor shows it, and the requests that fetch it (pure; the hooks are in app/jira.ts). */

export type StatusCategory = "new" | "indeterminate" | "done";

export interface JiraIssue {
  key: string;
  /** The site it's on ("https://acme.atlassian.net"): with several accounts, keys can repeat across sites. */
  site: string;
  summary: string;
  status: string;
  /** The status's id: a board's columns list statuses by id. */
  statusId: string | null;
  statusCategory: StatusCategory;
  priority: string | null;
  type: string | null;
  /** A sub-task (the backlog leaves them out, like Jira's). */
  subtask: boolean;
  /** The ticket it belongs to (a sub-task's parent, or a story's epic on team-managed projects). */
  parent: { key: string; summary: string } | null;
  project: { key: string; name: string };
  assignee: string | null;
  /** The assignee's account id (for "Assign to me" and the picker). */
  assigneeId: string | null;
  /** Profile pictures (https; Atlassian serves them without the login). */
  assigneeAvatar: string | null;
  reporter: string | null;
  reporterAvatar: string | null;
  created: string;
  updated: string;
  /** YYYY-MM-DD */
  due: string | null;
  /** Time left (Jira's remaining estimate, else the original one), in minutes. */
  estimateMin: number | null;
  /** When it was resolved (ISO), or null. */
  resolved: string | null;
  labels: string[];
  /** Atlassian Document Format (only fetched for the detail view). */
  description: AdfNode | null;
  /** Files on the ticket (detail view); images in the description and comments are among them. */
  attachments: JiraAttachment[];
  /** The description's images and files (`mediaIds`; detail view). */
  mediaIds?: MediaIds;
  /** The sprint it's in (detail view, when the site has sprints): the open one, else the last. */
  sprint: JiraSprint | null;
}

export interface JiraSprint {
  id: number;
  name: string;
  /** "active", "future" or "closed". */
  state: string;
  boardId: number | null;
}

/** A person in Jira (assignee picker, mentions). */
export interface JiraUser {
  accountId: string;
  displayName: string;
  avatar?: string | null;
}

/** A status change the ticket can make now (Jira's workflow decides which). */
export interface JiraTransition {
  id: string;
  name: string;
  /** The status it leads to. */
  to: string;
  /** That status's id (to find the transition into a board column). */
  toId: string;
  toCategory: StatusCategory;
}

/** What may be changed on a ticket (Jira's edit metadata, by field). */
export interface JiraEditMeta {
  summary: boolean;
  description: boolean;
  priorities: { id: string; name: string }[] | null;
  /** The sprint field's id when it can be changed. */
  sprintField: string | null;
}

export interface JiraAttachment {
  id: string;
  /** The ticket's site (attachments are fetched with that account). */
  site: string;
  filename: string;
  mimeType: string;
  size: number;
}

export interface JiraComment {
  id: string;
  author: string;
  /** To tell my own comments apart (notifications skip them). */
  authorId: string | null;
  authorAvatar: string | null;
  created: string;
  /** Changed after it was written ("edited"). */
  edited: boolean;
  /** A reply: the comment it answers (Jira's `parentId`, not in its documented API but sent since 2025). */
  parentId: string | null;
  body: AdfNode | null;
  /** The body's images and files (`mediaIds`). */
  mediaIds?: MediaIds;
}

/** A board linked to a folder (stored on the folder). */
export interface JiraBoardRef {
  id: number;
  /** The site of the account it's on; missing on boards linked before 1.3.2 (the first account's). */
  site?: string;
  name: string;
  projectKey: string | null;
  projectName: string | null;
}

/** A column on a board: which statuses it shows (by status id). */
export interface JiraBoardColumn {
  name: string;
  statusIds: string[];
}

/** A sprint as the board page shows it (with its dates). */
export interface JiraBoardSprint {
  id: number;
  name: string;
  state: "active" | "future";
  start: string | null;
  end: string | null;
  goal: string | null;
}

export function toBoardColumns(raw: unknown): JiraBoardColumn[] {
  const columns = (raw as { columnConfig?: { columns?: { name?: string; statuses?: { id?: string | number }[] }[] } })?.columnConfig?.columns ?? [];
  return columns.map((c) => ({ name: c.name ?? "", statusIds: (c.statuses ?? []).map((x) => String(x.id ?? "")).filter(Boolean) }));
}

export function toBoardSprints(raw: unknown): JiraBoardSprint[] {
  const list = (raw as { values?: { id?: number; name?: string; state?: string; startDate?: string; endDate?: string; goal?: string }[] })?.values ?? [];
  return list
    .filter((x) => typeof x.id === "number" && (x.state === "active" || x.state === "future"))
    .map((x) => ({ id: x.id!, name: x.name ?? `Sprint ${x.id}`, state: x.state as "active" | "future", start: x.startDate ?? null, end: x.endDate ?? null, goal: x.goal || null }))
    .sort((a, b) => (a.state === b.state ? 0 : a.state === "active" ? -1 : 1));
}

/** The column a ticket goes in (by its status id), or -1: Jira's board leaves those out too. */
export function columnOf(issue: Pick<JiraIssue, "statusId">, columns: JiraBoardColumn[]): number {
  return issue.statusId ? columns.findIndex((c) => c.statusIds.includes(issue.statusId!)) : -1;
}

/** The status change that puts a ticket into a column: into the column's first status it can reach. */
export function transitionInto(transitions: JiraTransition[], column: JiraBoardColumn): JiraTransition | null {
  for (const id of column.statusIds) {
    const t = transitions.find((x) => x.toId === id);
    if (t) return t;
  }
  return null;
}

/** A ticket type that can be created on its own (not a sub-task). */
export interface JiraIssueType {
  id: string;
  name: string;
}

/** The types a project can create, sub-tasks and epics left out; the usual "Task"/"Story" first. */
export function toIssueTypes(raw: unknown): JiraIssueType[] {
  const r = raw as { issueTypes?: unknown[]; values?: unknown[] } | unknown[] | null;
  const list = (Array.isArray(r) ? r : (r?.issueTypes ?? r?.values ?? [])) as { id?: string | number; name?: string; subtask?: boolean; hierarchyLevel?: number }[];
  const types = list.filter((t) => t && t.id != null && t.name && !t.subtask && (t.hierarchyLevel ?? 0) === 0).map((t) => ({ id: String(t.id), name: t.name! }));
  const rank = (t: JiraIssueType) => (/^task$/i.test(t.name) ? 0 : /^story$/i.test(t.name) ? 1 : 2);
  return types.sort((a, b) => rank(a) - rank(b));
}

/** Atlassian Document Format: the rich text of descriptions and comments. */
export interface AdfNode {
  type: string;
  text?: string;
  content?: AdfNode[];
  attrs?: Record<string, unknown>;
  marks?: { type: string; attrs?: Record<string, unknown> }[];
}

export const LIST_FIELDS = "summary,status,priority,issuetype,parent,project,assignee,reporter,created,updated,duedate,labels,timeestimate,timeoriginalestimate,resolutiondate";
export const DETAIL_FIELDS = `${LIST_FIELDS},description,attachment`;

/** Jira's own sprint field (a custom field, with a different id per site). */
export const SPRINT_SCHEMA = "com.pyxis.greenhopper.jira:gh-sprint";

/** Open tickets assigned to me, newest change first. */
export const MY_OPEN_JQL = "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";
/** Also the ones done in the last 30 days (the "show done" filter). */
/** Mine, finished in the last week (the items API keeps those so "done" can be told from "gone"). */
export const MY_DONE_JQL = "assignee = currentUser() AND statusCategory = Done AND resolved >= -7d ORDER BY resolved DESC";
export const MY_RECENT_JQL = "assignee = currentUser() AND (statusCategory != Done OR updated >= -30d) ORDER BY updated DESC";

const enc = encodeURIComponent;

export const paths = {
  /** One page of all boards; the search is done here (`matchBoards`), since Jira's only matches the board name. */
  boards: (startAt: number) => `/rest/agile/1.0/board?maxResults=50&startAt=${startAt}`,
  boardIssues: (boardId: number, withDone: boolean) =>
    `/rest/agile/1.0/board/${boardId}/issue?maxResults=100&fields=${LIST_FIELDS}&jql=${enc(withDone ? MY_RECENT_JQL : MY_OPEN_JQL)}`,
  search: (jql: string, nextPageToken?: string) =>
    `/rest/api/3/search/jql?maxResults=100&fields=${LIST_FIELDS}&jql=${enc(jql)}${nextPageToken ? `&nextPageToken=${enc(nextPageToken)}` : ""}`,
  issue: (key: string, sprintField?: string | null) => `/rest/api/3/issue/${enc(key)}?fields=${DETAIL_FIELDS}${sprintField ? `,${sprintField}` : ""}&expand=renderedFields`,
  /** `rendered`: with Jira's HTML too, only to find the images' attachments (`mediaIds`). */
  comments: (key: string, rendered = false) => `/rest/api/3/issue/${enc(key)}/comment?orderBy=created&maxResults=100${rendered ? "&expand=renderedBody" : ""}`,
  fields: () => "/rest/api/3/field",
  transitions: (key: string) => `/rest/api/3/issue/${enc(key)}/transitions`,
  editMeta: (key: string) => `/rest/api/3/issue/${enc(key)}/editmeta`,
  assignable: (key: string, query: string) => `/rest/api/3/user/assignable/search?issueKey=${enc(key)}&query=${enc(query)}&maxResults=20`,
  /** People who can see the ticket (for mentions). */
  mentionable: (key: string, query: string) => `/rest/api/3/user/viewissue/search?issueKey=${enc(key)}&query=${enc(query)}&maxResults=10`,
  projectBoards: (projectKey: string) => `/rest/agile/1.0/board?projectKeyOrId=${enc(projectKey)}&type=scrum&maxResults=10`,
  /** Every board (scrum or kanban) on a project: the Overview's "→ client" links the first. */
  projectAllBoards: (projectKey: string) => `/rest/agile/1.0/board?projectKeyOrId=${enc(projectKey)}&maxResults=10`,
  board: (boardId: number) => `/rest/agile/1.0/board/${boardId}`,
  boardConfig: (boardId: number) => `/rest/agile/1.0/board/${boardId}/configuration`,
  /** Everything on a board (a kanban board's list): done tickets only from the last two weeks, like Jira's own board. */
  boardAll: (boardId: number, startAt: number) =>
    `/rest/agile/1.0/board/${boardId}/issue?maxResults=100&startAt=${startAt}&fields=${LIST_FIELDS}&jql=${enc("statusCategory != Done OR resolved >= -14d")}`,
  sprintIssues: (boardId: number, sprintId: number, startAt: number) => `/rest/agile/1.0/board/${boardId}/sprint/${sprintId}/issue?maxResults=100&startAt=${startAt}&fields=${LIST_FIELDS}`,
  /** A scrum board's backlog (open tickets in no open sprint). */
  backlog: (boardId: number, startAt: number) => `/rest/agile/1.0/board/${boardId}/backlog?maxResults=100&startAt=${startAt}&fields=${LIST_FIELDS}&jql=${enc("statusCategory != Done")}`,
  boardSprints: (boardId: number) => `/rest/agile/1.0/board/${boardId}/sprint?state=active,future&maxResults=50`,
  // Changes (src-tauri/src/jira.rs#valid_change lists the same ones)
  edit: (key: string) => `/rest/api/3/issue/${enc(key)}`,
  assignee: (key: string) => `/rest/api/3/issue/${enc(key)}/assignee`,
  addComment: (key: string) => `/rest/api/3/issue/${enc(key)}/comment`,
  editComment: (key: string, id: string) => `/rest/api/3/issue/${enc(key)}/comment/${enc(id)}`,
  toSprint: (sprintId: number) => `/rest/agile/1.0/sprint/${sprintId}/issue`,
  toBacklog: () => "/rest/agile/1.0/backlog/issue",
  /** The order of tickets (body: issues + rankBeforeIssue / rankAfterIssue). */
  rank: () => "/rest/agile/1.0/issue/rank",
  createIssue: () => "/rest/api/3/issue",
  issueTypes: (projectKey: string) => `/rest/api/3/issue/createmeta/${enc(projectKey)}/issuetypes?maxResults=50`,
};

type Raw = { key: string; fields: Record<string, unknown>; renderedFields?: { description?: unknown } };
const name = (v: unknown): string | null => ((v as { name?: string; displayName?: string } | null)?.displayName ?? (v as { name?: string } | null)?.name) || null;

/** A Jira user's picture: the 48 px one, https only. */
export function avatarOf(v: unknown): string | null {
  const urls = (v as { avatarUrls?: Record<string, unknown> } | null)?.avatarUrls;
  const url = urls?.["48x48"] ?? urls?.["32x32"];
  return typeof url === "string" && url.startsWith("https://") ? url : null;
}

/** Jira estimates are seconds. */
const minutes = (v: unknown): number | null => (typeof v === "number" && v >= 0 ? Math.round(v / 60) : null);

/** The sprint the ticket is in: an open one (active, then future), else the last closed one. */
export function toSprint(v: unknown): JiraSprint | null {
  if (!Array.isArray(v) || !v.length) return null;
  const all = (v as { id?: number; name?: string; state?: string; boardId?: number }[])
    .filter((s) => typeof s?.id === "number")
    .map((s) => ({ id: s.id!, name: s.name ?? `Sprint ${s.id}`, state: (s.state ?? "").toLowerCase(), boardId: s.boardId ?? null }));
  return all.find((s) => s.state === "active") ?? all.find((s) => s.state === "future") ?? all[all.length - 1] ?? null;
}

export function toTransitions(raw: unknown): JiraTransition[] {
  const list = (raw as { transitions?: { id: string; name?: string; to?: { id?: string | number; name?: string; statusCategory?: { key?: string } } }[] })?.transitions ?? [];
  return list.map((t) => {
    const c = t.to?.statusCategory?.key;
    return { id: String(t.id), name: t.name ?? "", to: t.to?.name ?? t.name ?? "", toId: t.to?.id != null ? String(t.to.id) : "", toCategory: c === "done" || c === "indeterminate" ? c : "new" };
  });
}

export function toEditMeta(raw: unknown): JiraEditMeta {
  const fields = ((raw as { fields?: Record<string, { schema?: { custom?: string }; allowedValues?: { id: string; name?: string }[] }> })?.fields ?? {}) as Record<
    string,
    { schema?: { custom?: string }; allowedValues?: { id: string; name?: string }[] }
  >;
  const sprint = Object.entries(fields).find(([, f]) => f.schema?.custom === SPRINT_SCHEMA)?.[0] ?? null;
  return {
    summary: "summary" in fields,
    description: "description" in fields,
    priorities: fields.priority?.allowedValues?.map((p) => ({ id: String(p.id), name: p.name ?? "" })) ?? null,
    sprintField: sprint,
  };
}

export const toUser = (u: { accountId?: string; displayName?: string }): JiraUser => ({ accountId: u.accountId ?? "", displayName: u.displayName ?? "Unknown", avatar: avatarOf(u) });

function toParent(raw: unknown): JiraIssue["parent"] {
  const p = raw as { key?: string; fields?: { summary?: string } } | null | undefined;
  return p?.key ? { key: p.key, summary: String(p.fields?.summary ?? "") } : null;
}

export function toIssue(raw: Raw, site = "", sprintField?: string | null): JiraIssue {
  const f = raw.fields ?? {};
  const status = f.status as { id?: string | number; name?: string; statusCategory?: { key?: string } } | undefined;
  const project = f.project as { key?: string; name?: string } | undefined;
  const category = status?.statusCategory?.key;
  return {
    key: raw.key,
    site,
    summary: String(f.summary ?? ""),
    status: status?.name ?? "",
    statusId: status?.id != null ? String(status.id) : null,
    statusCategory: category === "done" || category === "indeterminate" ? category : "new",
    priority: name(f.priority),
    type: name(f.issuetype),
    subtask: (f.issuetype as { subtask?: boolean } | null)?.subtask === true,
    parent: toParent(f.parent),
    project: { key: project?.key ?? raw.key.split("-")[0], name: project?.name ?? "" },
    assignee: name(f.assignee),
    assigneeId: (f.assignee as { accountId?: string } | null)?.accountId ?? null,
    assigneeAvatar: avatarOf(f.assignee),
    reporter: name(f.reporter),
    reporterAvatar: avatarOf(f.reporter),
    created: String(f.created ?? ""),
    updated: String(f.updated ?? ""),
    due: (f.duedate as string | null) ?? null,
    estimateMin: minutes(f.timeestimate) ?? minutes(f.timeoriginalestimate),
    resolved: typeof f.resolutiondate === "string" ? f.resolutiondate : null,
    labels: Array.isArray(f.labels) ? (f.labels as string[]) : [],
    description: (f.description as AdfNode | null) ?? null,
    attachments: Array.isArray(f.attachment)
      ? (f.attachment as { id: string | number; filename?: string; mimeType?: string; size?: number }[]).map((a) => ({
          id: String(a.id),
          site,
          filename: a.filename ?? "",
          mimeType: a.mimeType ?? "",
          size: a.size ?? 0,
        }))
      : [],
    mediaIds: mediaIds(raw.renderedFields?.description),
    sprint: sprintField ? toSprint(f[sprintField]) : null,
  };
}

const MEDIA = new Set(["media", "mediaInline"]);

/** Attachment ids by media-service id. */
export type MediaIds = Record<string, string>;

/**
 * Which attachment each media-service id is, read from Jira's rendered HTML:
 * its tags carry both, the document (ADF) only the media id. The HTML is only
 * searched, never shown.
 */
export function mediaIds(html: unknown): MediaIds {
  const ids: MediaIds = {};
  if (typeof html !== "string") return ids;
  for (const [tag] of html.matchAll(/<[a-z][^>]*\bdata-media-services-id="[^>]*>/gi)) {
    const media = /\bdata-media-services-id="([^"]+)"/i.exec(tag)?.[1];
    const attachment = /\/attachment\/(?:content|thumbnail)\/(\d+)/.exec(tag)?.[1];
    if (media && attachment) ids[media] = attachment;
  }
  return ids;
}

/**
 * Which attachment each media node in a document shows: by its media id where
 * Jira's HTML told (`ids`), else by file name (`alt`, often missing: pasted
 * and API-made images have none); with `fallbackInOrder` the images left take
 * the remaining image attachments in order.
 */
export function mediaAttachments(doc: AdfNode | null, attachments: JiraAttachment[], fallbackInOrder: boolean, ids: MediaIds = {}): Map<AdfNode, JiraAttachment> {
  const nodes: AdfNode[] = [];
  const walk = (n: AdfNode) => {
    if (MEDIA.has(n.type)) nodes.push(n);
    n.content?.forEach(walk);
  };
  if (doc) walk(doc);
  const result = new Map<AdfNode, JiraAttachment>();
  const used = new Set<string>();
  const match = (n: AdfNode, a: JiraAttachment | undefined) => {
    if (!a) return;
    result.set(n, a);
    used.add(a.id);
  };
  for (const n of nodes) {
    const id = ids[String(n.attrs?.id ?? "")];
    if (id) match(n, attachments.find((a) => a.id === id));
  }
  for (const n of nodes) {
    const name = String(n.attrs?.alt ?? n.attrs?.__fileName ?? "");
    if (name && !result.has(n)) match(n, attachments.find((a) => a.filename === name && !used.has(a.id)));
  }
  if (fallbackInOrder) {
    const images = attachments.filter((a) => a.mimeType.startsWith("image/") && !used.has(a.id));
    for (const n of nodes) if (!result.has(n) && images.length) result.set(n, images.shift()!);
  }
  return result;
}

export function toComment(raw: { id: string; author?: unknown; created?: string; updated?: string; body?: unknown; renderedBody?: unknown; parentId?: unknown }): JiraComment {
  return {
    id: raw.id,
    author: name(raw.author) ?? "Unknown",
    authorId: (raw.author as { accountId?: string } | null)?.accountId ?? null,
    authorAvatar: avatarOf(raw.author),
    created: raw.created ?? "",
    // Jira sets updated a few ms after created on a new comment.
    edited: !!raw.updated && !!raw.created && Date.parse(raw.updated) - Date.parse(raw.created) > 5000,
    body: (raw.body as AdfNode | null) ?? null,
    mediaIds: mediaIds(raw.renderedBody),
    parentId: typeof raw.parentId === "number" || (typeof raw.parentId === "string" && raw.parentId) ? String(raw.parentId) : null,
  };
}

/**
 * Comments as Jira shows them: threads newest first, each with its replies
 * oldest first under it. A reply to a reply goes under the thread's first
 * comment; a reply whose comment is gone stands as a thread of its own.
 */
export function commentThreads(comments: JiraComment[]): { comment: JiraComment; replies: JiraComment[] }[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const root = (c: JiraComment): JiraComment => {
    const seen = new Set<string>();
    let cur = c;
    while (cur.parentId && byId.has(cur.parentId) && !seen.has(cur.id)) {
      seen.add(cur.id);
      cur = byId.get(cur.parentId)!;
    }
    return cur;
  };
  const threads = new Map<string, { comment: JiraComment; replies: JiraComment[] }>();
  for (const c of comments) {
    const r = root(c);
    const t = threads.get(r.id) ?? { comment: r, replies: [] };
    if (r !== c) t.replies.push(c);
    threads.set(r.id, t);
  }
  const time = (c: JiraComment) => Date.parse(c.created) || 0;
  for (const t of threads.values()) t.replies.sort((a, b) => time(a) - time(b));
  return [...threads.values()].sort((a, b) => time(b.comment) - time(a.comment));
}

/**
 * Boards matching a search on board name, project name or project key (a
 * project's board is often called "SG board" or "Sprint board", so searching
 * the project's name has to find it too). Sorted by board name.
 */
export function matchBoards(boards: JiraBoardRef[], query: string): JiraBoardRef[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return boards
    .filter((b) => {
      const text = `${b.name} ${b.projectName ?? ""} ${b.projectKey ?? ""}`.toLowerCase();
      return words.every((w) => text.includes(w));
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export const issueUrl = (site: string, key: string) => `${site}/browse/${key}`;
/** A board in Jira (this old address redirects to the board, company- or team-managed). */
export const boardUrl = (site: string, boardId: number) => `${site}/secure/RapidBoard.jspa?rapidView=${boardId}`;

// ---------------------------------------------------------------- sorting & filtering (overview)

const PRIORITY_RANK: Record<string, number> = { highest: 5, blocker: 5, critical: 5, high: 4, major: 4, medium: 3, low: 2, minor: 2, lowest: 1, trivial: 1 };
export const priorityRank = (p: string | null) => (p ? (PRIORITY_RANK[p.toLowerCase()] ?? 0) : 0);

export type IssueSort = "updated" | "priority" | "due" | "created" | "key";

export const SORT_LABELS: Record<IssueSort, string> = {
  updated: "Last updated",
  priority: "Priority",
  due: "Due date",
  created: "Newest",
  key: "Key",
};

/** "WEB-9" before "WEB-12". */
function compareKeys(a: string, b: string) {
  const [pa, na] = a.split("-");
  const [pb, nb] = b.split("-");
  return pa.localeCompare(pb) || Number(na) - Number(nb);
}

export function sortIssues(issues: JiraIssue[], sort: IssueSort): JiraIssue[] {
  const by: Record<IssueSort, (a: JiraIssue, b: JiraIssue) => number> = {
    updated: (a, b) => b.updated.localeCompare(a.updated),
    priority: (a, b) => priorityRank(b.priority) - priorityRank(a.priority) || b.updated.localeCompare(a.updated),
    due: (a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || priorityRank(b.priority) - priorityRank(a.priority),
    created: (a, b) => b.created.localeCompare(a.created),
    key: (a, b) => compareKeys(a.key, b.key),
  };
  return [...issues].sort(by[sort]);
}

export interface IssueFilter {
  text?: string;
  /** Project keys; empty = all. */
  projects?: string[];
  /** Status categories; empty = all. */
  categories?: StatusCategory[];
  /** Priority names; empty = all. */
  priorities?: string[];
}

export function filterIssues(issues: JiraIssue[], f: IssueFilter): JiraIssue[] {
  const text = f.text?.trim().toLowerCase();
  return issues.filter(
    (i) =>
      (!text || i.summary.toLowerCase().includes(text) || i.key.toLowerCase().includes(text)) &&
      (!f.projects?.length || f.projects.includes(i.project.key)) &&
      (!f.categories?.length || f.categories.includes(i.statusCategory)) &&
      (!f.priorities?.length || (i.priority !== null && f.priorities.includes(i.priority))),
  );
}

/** True if the ADF document @-mentions this account. */
export function mentions(node: AdfNode | null | undefined, accountId: string): boolean {
  if (!node) return false;
  if (node.type === "mention" && node.attrs?.id === accountId) return true;
  return (node.content ?? []).some((n) => mentions(n, accountId));
}

/** Plain text of an ADF document (search, previews). */
export function adfText(node: AdfNode | null | undefined): string {
  if (!node) return "";
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  if (node.type === "mention") return String(node.attrs?.text ?? "");
  const inner = (node.content ?? []).map(adfText).join("");
  return ["paragraph", "heading", "listItem", "codeBlock", "blockquote"].includes(node.type) ? inner + "\n" : inner;
}
