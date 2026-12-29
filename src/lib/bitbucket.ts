/** Bitbucket Cloud data as Forgor shows it, and the requests that fetch it (pure; the hooks are in plugins/bitbucket/state.ts). */

/** A repository linked to a folder (stored on the folder). */
export interface BitbucketRepoRef {
  workspace: string;
  slug: string;
  name: string;
  /** The uuid of the account it was linked with (since 1.3.2; before: the first account). */
  account?: string;
}

export type ReviewState = "approved" | "changes_requested" | "waiting";

export interface PrPerson {
  uuid: string;
  name: string;
  /** Atlassian account id: what `@{…}` mentions in comments name people by. */
  accountId?: string;
  /** Profile picture (https). */
  avatar?: string;
}

export interface PrReviewer {
  person: PrPerson;
  state: ReviewState;
}

export interface PullRequest {
  id: number;
  repo: BitbucketRepoRef;
  title: string;
  draft: boolean;
  author: PrPerson;
  /** Branch names. */
  source: string;
  destination: string;
  commentCount: number;
  taskCount: number;
  created: string;
  updated: string;
  /** On bitbucket.org. */
  url: string;
  /** Markdown, as written (the list doesn't always have it; the detail does). */
  description: string;
  reviewers: PrReviewer[];
  /** Mine (I opened it) or one I'm asked to review. */
  role: "mine" | "review";
  /** The uuid of the account it was fetched with: "me" in `role`, `myReview`. */
  me: string;
  /** OPEN, MERGED, DECLINED or SUPERSEDED. */
  state: string;
  /** Delete the branch after merging (the author's choice when opening it). */
  closeSourceBranch: boolean;
  /** What the destination branch allows ("merge_commit", "squash", "fast_forward", …; detail only). */
  mergeStrategies: string[];
  defaultMergeStrategy: string | null;
  /** Everyone on the PR (author, reviewers, participants): names for `@{…}` mentions. */
  people: PrPerson[];
  /**
   * The branches' head commits: the conflict check is asked again when either moves on.
   * Absent when Bitbucket didn't send them or the source is a fork (another repository).
   */
  commits?: { source: string; destination: string };
}

export interface PrComment {
  id: number;
  author: PrPerson;
  /** Markdown, as written. */
  raw: string;
  created: string;
  updated: string;
  deleted: boolean;
  parentId: number | null;
  /** On a line of a file (null: on the pull request). `to` is the new side's line, `from` the old side's. */
  inline: { path: string; from: number | null; to: number | null } | null;
  resolved: boolean;
}

export interface PrCommit {
  hash: string;
  message: string;
  author: string;
  authorAvatar?: string;
  date: string;
}

/** The timeline besides comments: who opened, reviewed, changed reviewers, merged. */
export type PrEvent =
  | { kind: "opened"; at: string; who: PrPerson }
  | { kind: "approved" | "changes_requested"; at: string; who: PrPerson }
  | { kind: "reviewers"; at: string; who: PrPerson; added: PrPerson[]; removed: PrPerson[] }
  | { kind: "state"; at: string; who: PrPerson; state: string };

export const MERGE_STRATEGY_LABELS: Record<string, string> = {
  merge_commit: "Merge commit",
  squash: "Squash",
  fast_forward: "Fast forward",
  squash_fast_forward: "Squash, fast forward only",
  rebase_fast_forward: "Rebase, fast forward",
  rebase_merge: "Rebase, merge",
};

/** Lists only ever show open pull requests, whatever an endpoint sends. */
export const isOpen = (pr: PullRequest) => pr.state === "OPEN";

/** A build (pipeline, CI) reported on the PR's commits. */
export interface Build {
  key: string;
  name: string;
  state: "SUCCESSFUL" | "FAILED" | "INPROGRESS" | "STOPPED";
  url: string;
  updated: string;
}

/** All builds together: failed wins, then running, then stopped; null without builds. */
export type BuildSummary = "failed" | "running" | "stopped" | "passed" | null;

export interface DiffStat {
  files: number;
  added: number;
  removed: number;
  /** Files that can't be merged as they are (Bitbucket's diffstat status "merge conflict", "remote deleted"…). */
  conflicts: string[];
}

/** The panel's param and a PR's identity: "workspace/repo/123". */
export const prRef = (pr: Pick<PullRequest, "repo" | "id">) => `${pr.repo.workspace}/${pr.repo.slug}/${pr.id}`;

export function parsePrRef(ref: string): { workspace: string; slug: string; id: number } | null {
  const m = /^([^/]+)\/([^/]+)\/(\d+)$/.exec(ref);
  return m ? { workspace: m[1], slug: m[2], id: Number(m[3]) } : null;
}

export const sameRepo = (a: Pick<BitbucketRepoRef, "workspace" | "slug">, b: Pick<BitbucketRepoRef, "workspace" | "slug">) =>
  a.workspace.toLowerCase() === b.workspace.toLowerCase() && a.slug.toLowerCase() === b.slug.toLowerCase();

const enc = encodeURIComponent;

export const paths = {
  user: () => "/2.0/user",
  workspaces: () => "/2.0/user/workspaces?pagelen=100",
  repos: (workspace: string) => `/2.0/repositories/${enc(workspace)}?role=member&pagelen=100&sort=-updated_on`,
  /** Open PRs in a repo that I opened or am a reviewer on. */
  repoPullRequests: (r: Pick<BitbucketRepoRef, "workspace" | "slug">, uuid: string) =>
    `/2.0/repositories/${enc(r.workspace)}/${enc(r.slug)}/pullrequests?state=OPEN&pagelen=50&q=${enc(`author.uuid="${uuid}" OR reviewers.uuid="${uuid}"`)}&fields=${enc("+values.participants,+values.reviewers")}`,
  /** My open PRs in every repo of a workspace (also ones not linked to a folder). The cross-workspace `/2.0/pullrequests/{user}` is gone (404). */
  myPullRequests: (workspace: string, uuid: string) =>
    // It ignores `state=OPEN` (merged ones came back), so the filter is in `q` too; isOpen() checks every PR anyway.
    `/2.0/workspaces/${enc(workspace)}/pullrequests/${enc(uuid)}?state=OPEN&pagelen=50&q=${enc('state="OPEN"')}&fields=${enc("+values.participants,+values.reviewers")}`,
  /** Merged or declined since `since` (an ISO date), that I opened or reviewed: the items API keeps a week of finished PRs. */
  repoClosedPullRequests: (r: Pick<BitbucketRepoRef, "workspace" | "slug">, uuid: string, since: string) =>
    `/2.0/repositories/${enc(r.workspace)}/${enc(r.slug)}/pullrequests?state=MERGED&state=DECLINED&pagelen=50&q=${enc(`(author.uuid="${uuid}" OR reviewers.uuid="${uuid}") AND updated_on >= ${since}`)}&fields=${enc("+values.participants,+values.reviewers")}`,
  /** Mine, merged or declined since `since`, in every repo of a workspace (state in `q`: the endpoint ignores `state=`). */
  myClosedPullRequests: (workspace: string, uuid: string, since: string) =>
    `/2.0/workspaces/${enc(workspace)}/pullrequests/${enc(uuid)}?pagelen=50&q=${enc(`(state="MERGED" OR state="DECLINED") AND updated_on >= ${since}`)}&fields=${enc("+values.participants,+values.reviewers")}`,
  pullRequest: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}`,
  statuses: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/statuses?pagelen=100`,
  diffstat: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/diffstat?pagelen=500`,
  diff: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/diff`,
  /**
   * Files that conflict when the PR is merged (`{ path, scenario, message }`; Bitbucket redirects
   * it to `/file-conflicts/…`). It replaced the merge preview (`diffstat/<a>..<b>?merge=true`),
   * which answers 410 since September 2026; the PR's own diffstat is a topic ("three-dot") diff,
   * which never reports conflicts.
   */
  conflicts: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/conflicts`,
  comments: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/comments?pagelen=100`,
  activity: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/activity?pagelen=50`,
  commits: (workspace: string, slug: string, id: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests/${id}/commits?pagelen=100`,
  /** Commits on the destination branch that the source branch doesn't have: how far behind it is. */
  behind: (workspace: string, slug: string, destination: string, source: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/commits/${enc(destination)}?exclude=${enc(source)}&pagelen=100&fields=${enc("values.hash,next")}`,
  members: (workspace: string) => `/2.0/workspaces/${enc(workspace)}/members?pagelen=100`,
  /** A branch's pipeline runs, newest first (a pull request's runs are on its source branch). */
  pipelines: (workspace: string, slug: string, branch: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pipelines?target.branch=${enc(branch)}&sort=-created_on&pagelen=10`,
  /** The repository's newest runs, any branch. */
  repoPipelines: (workspace: string, slug: string, n: number) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pipelines?sort=-created_on&pagelen=${n}`,
  stopPipeline: (workspace: string, slug: string, pipeline: string) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pipelines/${enc(pipeline)}/stopPipeline`,
  mainBranch: (workspace: string, slug: string) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}?fields=${enc("mainbranch.name")}`,
  /** Every branch with its latest commit, last changed first. */
  branches: (workspace: string, slug: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/refs/branches?sort=-target.date&pagelen=100&fields=${enc("next,values.name,values.target.hash,values.target.date,values.target.message,values.target.author")}`,
  /** One branch: its head right now (GET), or deleting it (DELETE; bitbucket.rs#valid_change). */
  branch: (workspace: string, slug: string, name: string) => `/2.0/repositories/${enc(workspace)}/${enc(slug)}/refs/branches/${enc(name)}`,
  /** Everyone's open PRs, only what a branch row needs. */
  openPullRequests: (workspace: string, slug: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pullrequests?state=OPEN&pagelen=50&fields=${enc("next,values.id,values.title,values.author,values.source.branch.name,values.source.repository.full_name,values.destination.branch.name,values.destination.repository.full_name")}`,
  /** The newest runs with only what a branch row needs (asked often while one runs). */
  branchPipelines: (workspace: string, slug: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/pipelines?sort=-created_on&pagelen=100&fields=${enc("values.uuid,values.build_number,values.state,values.created_on,values.target.ref_name,values.target.source")}`,
  /** Commits `hash` has that `than` doesn't, newest first (both hashes). */
  ahead: (workspace: string, slug: string, hash: string, than: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/commits/${enc(hash)}?exclude=${enc(than)}&pagelen=100&fields=${enc("values.hash,values.date,next")}`,
  /** Files that conflict when `source` is merged into `destination`: where `conflicts` redirects to, which also answers without a PR. */
  commitConflicts: (workspace: string, slug: string, source: string, destination: string) =>
    `/2.0/repositories/${enc(workspace)}/${enc(slug)}/file-conflicts/${enc(workspace)}/${enc(slug)}:${enc(source)}%0D${enc(destination)}`,
  // Changes (src-tauri/src/bitbucket.rs#valid_change lists the same ones)
  approve: (r: PrRef) => `${prPath(r)}/approve`,
  requestChanges: (r: PrRef) => `${prPath(r)}/request-changes`,
  addComment: (r: PrRef) => `${prPath(r)}/comments`,
  comment: (r: PrRef, commentId: number) => `${prPath(r)}/comments/${commentId}`,
  resolve: (r: PrRef, commentId: number) => `${prPath(r)}/comments/${commentId}/resolve`,
  update: (r: PrRef) => prPath(r),
  merge: (r: PrRef) => `${prPath(r)}/merge`,
  decline: (r: PrRef) => `${prPath(r)}/decline`,
};

export type PrRef = { workspace: string; slug: string; id: number };
const prPath = (r: PrRef) => `/2.0/repositories/${enc(r.workspace)}/${enc(r.slug)}/pullrequests/${r.id}`;

/** A `next` link from a page ("https://api.bitbucket.org/2.0/…") as a path for the backend, or null. */
export function nextPath(next: unknown): string | null {
  if (typeof next !== "string") return null;
  const prefix = "https://api.bitbucket.org";
  return next.startsWith(`${prefix}/2.0/`) ? next.slice(prefix.length) : null;
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === "object" ? (v as Raw) : {});
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** Bitbucket's user object (an author, reviewer, workspace member). */
export const toPerson = (v: unknown) => person(v);

function person(v: unknown): PrPerson {
  const p = obj(v);
  const accountId = str(p.account_id);
  const avatar = avatarOf(p);
  return { uuid: str(p.uuid), name: str(p.display_name) || str(p.nickname) || "Unknown", ...(accountId ? { accountId } : {}), ...(avatar ? { avatar } : {}) };
}

/** A Bitbucket user's picture (`links.avatar.href`), https only. */
function avatarOf(p: Raw): string {
  const href = str(obj(obj(p.links).avatar).href);
  return href.startsWith("https://") ? href : "";
}

/** Bitbucket's pull request (list or detail) → Forgor's, from my point of view (`me` is my uuid). */
export function toPullRequest(raw: unknown, me: string): PullRequest {
  const r = obj(raw);
  const destRepo = obj(obj(r.destination).repository);
  const repo = destRepo.full_name ? destRepo : obj(obj(r.source).repository);
  const [workspace = "", slug = ""] = str(repo.full_name).split("/");
  const author = person(r.author);

  // Reviewers come in `reviewers` (everyone asked) and `participants` (with what they did).
  const states = new Map<string, ReviewState>();
  for (const p of Array.isArray(r.participants) ? r.participants : []) {
    const x = obj(p);
    const uuid = str(obj(x.user).uuid);
    if (!uuid) continue;
    const state: ReviewState = x.state === "changes_requested" ? "changes_requested" : x.approved === true || x.state === "approved" ? "approved" : "waiting";
    if (x.role === "REVIEWER" || state !== "waiting") states.set(uuid, state);
  }
  const reviewers: PrReviewer[] = [];
  const seen = new Set<string>();
  for (const v of Array.isArray(r.reviewers) ? r.reviewers : []) {
    const p = person(v);
    if (!p.uuid || seen.has(p.uuid)) continue;
    seen.add(p.uuid);
    reviewers.push({ person: p, state: states.get(p.uuid) ?? "waiting" });
  }
  for (const p of Array.isArray(r.participants) ? r.participants : []) {
    const x = obj(p);
    const u = person(x.user);
    if (x.role === "REVIEWER" && u.uuid && !seen.has(u.uuid)) {
      seen.add(u.uuid);
      reviewers.push({ person: u, state: states.get(u.uuid) ?? "waiting" });
    }
  }

  return {
    id: Number(r.id),
    repo: { workspace, slug, name: str(repo.name) || slug },
    title: str(r.title),
    draft: r.draft === true,
    author,
    source: str(obj(obj(r.source).branch).name),
    destination: str(obj(obj(r.destination).branch).name),
    commentCount: Number(r.comment_count ?? 0) || 0,
    taskCount: Number(r.task_count ?? 0) || 0,
    created: str(r.created_on),
    updated: str(r.updated_on),
    url: str(obj(obj(r.links).html).href) || `https://bitbucket.org/${workspace}/${slug}/pull-requests/${Number(r.id)}`,
    description: str(r.description),
    reviewers,
    role: author.uuid && author.uuid === me ? "mine" : "review",
    me,
    state: str(r.state).toUpperCase(),
    closeSourceBranch: r.close_source_branch === true,
    mergeStrategies: (Array.isArray(obj(obj(r.destination).branch).merge_strategies) ? (obj(obj(r.destination).branch).merge_strategies as unknown[]) : []).map(str).filter(Boolean),
    defaultMergeStrategy: str(obj(obj(r.destination).branch).default_merge_strategy) || null,
    people: [author, ...reviewers.map((x) => x.person), ...(Array.isArray(r.participants) ? r.participants : []).map((x) => person(obj(x).user))].filter(
      (p, i, all) => p.uuid && all.findIndex((q) => q.uuid === p.uuid) === i,
    ),
    ...headCommits(r),
  };
}

const isHash = (s: string) => /^[0-9a-f]{7,40}$/i.test(s);

/** Both head commits, when the source branch is in the same repository (a fork's commit isn't in the destination's). */
function headCommits(r: Raw): { commits?: { source: string; destination: string } } {
  const source = str(obj(obj(r.source).commit).hash);
  const destination = str(obj(obj(r.destination).commit).hash);
  const sourceRepo = str(obj(obj(r.source).repository).full_name);
  const destRepo = str(obj(obj(r.destination).repository).full_name);
  if (!isHash(source) || !isHash(destination) || (sourceRepo && destRepo && sourceRepo !== destRepo)) return {};
  return { commits: { source, destination } };
}

export function toComment(raw: unknown): PrComment {
  const c = obj(raw);
  const inline = c.inline ? obj(c.inline) : null;
  const num = (v: unknown) => (typeof v === "number" ? v : null);
  return {
    id: Number(c.id),
    author: person(c.user),
    raw: str(obj(c.content).raw),
    created: str(c.created_on),
    updated: str(c.updated_on),
    deleted: c.deleted === true,
    parentId: c.parent ? Number(obj(c.parent).id) || null : null,
    inline: inline && str(inline.path) ? { path: str(inline.path), from: num(inline.from), to: num(inline.to) } : null,
    resolved: !!c.resolution,
  };
}

/** Comments as threads: top-level ones (oldest first) with their replies (oldest first, nested replies flattened in order). */
export function commentThreads(comments: PrComment[]): { root: PrComment; replies: PrComment[] }[] {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const rootOf = (c: PrComment): PrComment => {
    let x = c;
    for (let i = 0; x.parentId && byId.has(x.parentId) && i < 50; i++) x = byId.get(x.parentId)!;
    return x;
  };
  const threads = new Map<number, { root: PrComment; replies: PrComment[] }>();
  const sorted = [...comments].sort((a, b) => a.created.localeCompare(b.created) || a.id - b.id);
  for (const c of sorted) {
    const root = rootOf(c);
    if (!threads.has(root.id)) threads.set(root.id, { root, replies: [] });
    if (root.id !== c.id) threads.get(root.id)!.replies.push(c);
  }
  // A thread whose every comment is deleted is gone.
  return [...threads.values()].filter((t) => !t.root.deleted || t.replies.some((r) => !r.deleted));
}

/** The activity list (newest first, as Bitbucket sends it) as events, oldest first. Comments come from their own list. */
export function toEvents(values: unknown[]): PrEvent[] {
  const events: PrEvent[] = [];
  let previous: { reviewers: PrPerson[]; state: string } | null = null;
  for (const v of [...values].reverse()) {
    const x = obj(v);
    if (x.approval) {
      const a = obj(x.approval);
      events.push({ kind: "approved", at: str(a.date), who: person(a.user) });
    } else if (x.changes_requested) {
      const a = obj(x.changes_requested);
      events.push({ kind: "changes_requested", at: str(a.date), who: person(a.user) });
    } else if (x.update) {
      const u = obj(x.update);
      const reviewers = (Array.isArray(u.reviewers) ? u.reviewers : []).map(person).filter((p) => p.uuid);
      const state = str(u.state).toUpperCase();
      const who = person(u.author);
      const at = str(u.date);
      if (!previous) events.push({ kind: "opened", at, who });
      else {
        const added = reviewers.filter((r) => !previous!.reviewers.some((p) => p.uuid === r.uuid));
        const removed = previous.reviewers.filter((p) => !reviewers.some((r) => r.uuid === p.uuid));
        if (added.length || removed.length) events.push({ kind: "reviewers", at, who, added, removed });
        if (state && state !== previous.state && state !== "OPEN") events.push({ kind: "state", at, who, state });
      }
      previous = { reviewers, state };
    }
  }
  return events;
}

export function toCommit(raw: unknown): PrCommit {
  const c = obj(raw);
  const a = obj(c.author);
  // "Name <email>" when the commit's author has no Bitbucket account
  const name = str(obj(a.user).display_name) || str(a.raw).replace(/\s*<[^>]*>\s*$/, "") || "Unknown";
  const avatar = avatarOf(obj(a.user));
  return { hash: str(c.hash), message: str(c.message).trim(), author: name, date: str(c.date), ...(avatar ? { authorAvatar: avatar } : {}) };
}

/** `@{account id}` mentions in a comment as `@Name` (the people on the PR), else as written. */
export function mentionNames(text: string, people: PrPerson[]): string {
  return text.replace(/@\{([^}\s]+)\}/g, (all, id: string) => {
    const p = people.find((x) => x.accountId === id || x.uuid === `{${id}}` || x.uuid === id);
    return p ? `@${p.name}` : all;
  });
}

/** People picked in a comment box (`@Name` in the text) as Bitbucket's `@{account id}`; longer names first, so "Ann Lee" wins over "Ann". */
export function withMentionIds(text: string, picked: { accountId: string; name: string }[]): string {
  let out = text;
  for (const p of [...picked].sort((a, b) => b.name.length - a.name.length)) {
    const name = p.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`(^|[\\s(])@${name}(?![\\p{L}\\p{N}])`, "gu"), `$1@{${p.accountId}}`);
  }
  return out;
}

/** How my own review stands (on a PR I'm asked to review). */
export const myReview = (pr: PullRequest, me = pr.me): ReviewState => pr.reviewers.find((r) => r.person.uuid === me)?.state ?? "waiting";

/** A review request I already approved: nothing left for me to do, so the lists hide it. */
export const approvedByMe = (pr: PullRequest, me = pr.me) => pr.role === "review" && myReview(pr, me) === "approved";

/** Merges lists (a PR in two of them once), open ones only, last updated first. */
export function mergePullRequests(lists: PullRequest[][]): PullRequest[] {
  const byRef = new Map<string, PullRequest>();
  for (const list of lists) for (const pr of list) if (isOpen(pr)) byRef.set(prRef(pr), pr);
  return [...byRef.values()].sort((a, b) => b.updated.localeCompare(a.updated));
}

export function sumDiffstat(values: unknown[]): DiffStat {
  return values.reduce<DiffStat>(
    (s, raw) => {
      const v = obj(raw);
      const conflict = isConflict(str(v.status));
      const path = str(obj(v.new).path) || str(obj(v.old).path);
      return {
        files: s.files + 1,
        added: s.added + (typeof v.lines_added === "number" ? v.lines_added : 0),
        removed: s.removed + (typeof v.lines_removed === "number" ? v.lines_removed : 0),
        conflicts: conflict ? [...s.conflicts, path || "(unnamed file)"] : s.conflicts,
      };
    },
    { files: 0, added: 0, removed: 0, conflicts: [] },
  );
}

/** The conflicts answer (`paths.conflicts`) → the files, each once. */
export function conflictPaths(values: unknown[]): string[] {
  return [...new Set(values.map((v) => str(obj(v).path) || "(unnamed file)"))];
}

/** Diffstat statuses that mean the file can't be merged as it is ("added"/"removed"/"modified"/"renamed" can). */
const isConflict = (status: string) => /conflict/i.test(status) || /^(local|remote|local and remote) deleted$/i.test(status);

/** Bitbucket's commit statuses → the builds, the latest run per build (key) only (older commits report too). */
export function toBuilds(values: unknown[]): Build[] {
  const byKey = new Map<string, Build>();
  for (const v of values) {
    const x = obj(v);
    const state = str(x.state).toUpperCase();
    if (!["SUCCESSFUL", "FAILED", "INPROGRESS", "STOPPED"].includes(state)) continue;
    const b: Build = { key: str(x.key) || str(x.name), name: str(x.name) || str(x.key) || "Build", state: state as Build["state"], url: str(x.url), updated: str(x.updated_on) || str(x.created_on) };
    const prev = byKey.get(b.key);
    if (!prev || b.updated > prev.updated) byKey.set(b.key, b);
  }
  return [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function summarizeBuilds(builds: Build[]): BuildSummary {
  if (!builds.length) return null;
  if (builds.some((b) => b.state === "FAILED")) return "failed";
  if (builds.some((b) => b.state === "INPROGRESS")) return "running";
  if (builds.some((b) => b.state === "STOPPED")) return "stopped";
  return "passed";
}

/** Words that start branch names but aren't Jira projects ("release-2026"). */
const NOT_KEYS = new Set(["RELEASE", "HOTFIX", "BUGFIX", "FEATURE", "FIX", "CHORE", "V", "REVERT", "DEPENDABOT"]);

/** Jira ticket keys in a PR's title and branch ("WEB-12", "feature/web-12-hero"), first seen first. */
export function jiraKeys(pr: Pick<PullRequest, "title" | "source">): string[] {
  const keys: string[] = [];
  const add = (k: string) => {
    const key = k.toUpperCase();
    if (!NOT_KEYS.has(key.split("-")[0]) && !keys.includes(key)) keys.push(key);
  };
  for (const m of pr.title.matchAll(/\b([A-Z][A-Z0-9]{1,9}-\d+)\b/g)) add(m[1]);
  for (const part of pr.source.split("/")) {
    const m = /^([A-Za-z][A-Za-z0-9]{1,9}-\d+)(?=$|[-_.])/.exec(part);
    if (m) add(m[1]);
  }
  return keys;
}

/** A description as readable plain text: links and images to their text, no markdown markers. */
export function plainDescription(md: string): string {
  return md
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "") // images
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1") // links → their text
    .replace(/^#{1,6}\s+/gm, "") // headings
    .replace(/(\*\*|__)(.+?)\1/g, "$2") // bold
    .replace(/`{3}[^\n]*\n?/g, "") // code fences
    .replace(/`([^`\n]+)`/g, "$1") // inline code
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function matchRepos(repos: BitbucketRepoRef[], query: string): BitbucketRepoRef[] {
  const q = query.trim().toLowerCase();
  if (!q) return repos;
  return repos.filter((r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q) || r.workspace.toLowerCase().includes(q));
}

// ---------------------------------------------------------------- pipelines

/**
 * A pipeline run, as one word: waiting, running, paused (a manual step), halted, or how it
 * ended. Halted = Bitbucket stopped it itself (another pipeline was deploying to the same
 * environment): the API still says IN_PROGRESS with stage HALTED, but nothing will continue it, and
 * Bitbucket offers only Rerun.
 */
export type PipelineState = "pending" | "running" | "paused" | "halted" | "passed" | "failed" | "stopped";

export interface Pipeline {
  /** "{…}" */
  uuid: string;
  number: number;
  state: PipelineState;
  /** Which pipeline of bitbucket-pipelines.yml ("default", "pull-requests: **", "custom: deploy"). */
  pipeline: string;
  branch: string;
  /** The pull request it ran for (a pull-requests pipeline), else null. */
  pullRequest: number | null;
  commit: string;
  /** Who or what started it ("Push", "Manual", "Schedule"), and who. */
  trigger: string;
  creator: string | null;
  created: string;
  /** Seconds; null while it hasn't started. */
  duration: number | null;
}

/** Bitbucket's `state` (`{ name, result: { name }, stage: { name } }`) as one word. */
export function pipelineState(v: unknown): PipelineState {
  const s = obj(v);
  const name = str(s.name).toUpperCase();
  const result = str(obj(s.result).name).toUpperCase();
  const stage = str(obj(s.stage).name).toUpperCase();
  if (name === "HALTED" || stage === "HALTED" || result === "HALTED") return "halted";
  if (name === "COMPLETED") return result === "SUCCESSFUL" ? "passed" : result === "STOPPED" ? "stopped" : "failed";
  if (name === "IN_PROGRESS") return stage === "PAUSED" ? "paused" : "running";
  if (name === "PAUSED") return "paused";
  return "pending";
}

/** Nothing more will happen to it by itself: no refreshing, Rerun instead of Stop. */
export const pipelineDone = (s: PipelineState) => s === "passed" || s === "failed" || s === "stopped" || s === "halted";

const capital = (s: string) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

export function toPipeline(v: unknown): Pipeline {
  const x = obj(v);
  const target = obj(x.target);
  const selector = obj(target.selector);
  const kind = str(selector.type);
  const pattern = str(selector.pattern);
  const seconds = typeof x.duration_in_seconds === "number" ? x.duration_in_seconds : typeof x.build_seconds_used === "number" ? x.build_seconds_used : null;
  return {
    uuid: str(x.uuid),
    number: typeof x.build_number === "number" ? x.build_number : 0,
    state: pipelineState(x.state),
    pipeline: !kind || kind === "default" ? "default" : pattern ? `${kind}: ${pattern}` : kind,
    branch: str(target.ref_name) || str(target.source),
    pullRequest: typeof obj(target.pullrequest).id === "number" ? (obj(target.pullrequest).id as number) : null,
    commit: str(obj(target.commit).hash),
    trigger: capital(str(obj(x.trigger).name).replace(/_/g, " ")),
    creator: str(obj(x.creator).display_name) || null,
    created: str(x.created_on),
    duration: seconds,
  };
}

/** "1m 05s", "42s". */
export function formatDuration(seconds: number | null): string {
  if (seconds == null) return "";
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

// ---------------------------------------------------------------- branches

export interface Branch {
  name: string;
  /** Its latest commit. */
  hash: string;
  date: string;
  /** The commit message's first line. */
  message: string;
  author: PrPerson;
  /** The commit's own email (an author without a Bitbucket account has no uuid). */
  email: string;
}

/** An open PR as a branch row shows it. */
export interface BranchPr {
  id: number;
  title: string;
  author: PrPerson;
  source: string;
  destination: string;
}

/** How a branch stands against its base (`branchBase`). */
export interface BranchDetail {
  /** Commits of its own; `aheadMore`: there are more than Forgor counted. */
  ahead: number;
  aheadMore: boolean;
  /** Commits it's missing (100: "100+"). */
  behind: number;
  /** The first commit of its own (null: none, everything is in the base). Git doesn't keep when a branch was made. */
  started: string | null;
  /** Files that conflict; null when Bitbucket couldn't say. */
  conflicts: string[] | null;
}

export type BranchFilter = "all" | "mine" | "no-pr" | "stale";
export type BranchSort = "updated" | "oldest" | "name" | "started";

/** No commits for this long: stale. */
export const STALE_DAYS = 30;
/** Bitbucket's own idea of an active branch: a commit in the last three months. */
export const ACTIVE_DAYS = 90;

export function toBranch(raw: unknown): Branch {
  const r = obj(raw);
  const t = obj(r.target);
  const a = obj(t.author);
  const c = toCommit(t);
  const user = obj(a.user);
  return {
    name: str(r.name),
    hash: c.hash,
    date: c.date,
    message: c.message.split("\n")[0],
    author: user.uuid ? person(user) : { uuid: "", name: c.author },
    email: /<([^>]+)>/.exec(str(a.raw))?.[1] ?? "",
  };
}

/** Null for a PR from a fork: its branch isn't in this repository. */
export function toBranchPr(raw: unknown): BranchPr | null {
  const r = obj(raw);
  const [source, destination] = [obj(r.source), obj(r.destination)];
  const from = str(obj(source.repository).full_name);
  if (from !== str(obj(destination.repository).full_name)) return null;
  return { id: Number(r.id), title: str(r.title), author: person(r.author), source: str(obj(source.branch).name), destination: str(obj(destination.branch).name) };
}

/** What a branch is compared with: where its PR goes, else the main branch. Null for the main branch itself. */
export function branchBase(branch: Branch, main: string, branches: Branch[], prs: BranchPr[]): Branch | null {
  if (branch.name === main) return null;
  const find = (name: string | undefined) => branches.find((b) => b.name === name && b.name !== branch.name);
  return find(prs.find((p) => p.source === branch.name)?.destination) ?? find(main) ?? null;
}

const daysOld = (iso: string, now: number) => (now - Date.parse(iso)) / 86_400_000;
export const isStaleBranch = (b: Branch, now = Date.now()) => daysOld(b.date, now) > STALE_DAYS;
export const isActiveBranch = (b: Branch, now = Date.now()) => daysOld(b.date, now) <= ACTIVE_DAYS;

export const newestFirst = (a: Branch, b: Branch) => Date.parse(b.date) - Date.parse(a.date);

/** `started` per branch, for that sort: branches without commits of their own come last. */
export function compareBranches(sort: BranchSort, started: (b: Branch) => string | null | undefined): (a: Branch, b: Branch) => number {
  if (sort === "name") return (a, b) => a.name.localeCompare(b.name);
  if (sort === "oldest") return (a, b) => newestFirst(b, a);
  if (sort === "started")
    return (a, b) => {
      const [x, y] = [started(a), started(b)];
      if (x && y) return Date.parse(y) - Date.parse(x);
      return Number(!!y) - Number(!!x) || newestFirst(a, b);
    };
  return newestFirst;
}
