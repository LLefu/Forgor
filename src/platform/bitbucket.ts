import { withReadableErrors } from "@/lib/serviceError";
import { isTauri } from "./env";

/**
 * Bitbucket Cloud (src-tauri/src/bitbucket.rs): Atlassian email + an API token
 * with Bitbucket scopes, the token kept in the OS keychain. GETs on
 * api.bitbucket.org/2.0, plus the few changes Forgor makes on a pull request
 * (`send`: review, comments, reviewers, title/description, merge, decline),
 * stopping a pipeline and deleting a branch (Rust only allows those). The browser build (demo, e2e) gets a fake that
 * answers the same paths with the same shapes.
 */

export interface BitbucketAccount {
  /** "{…}", how pull requests name authors and reviewers. */
  uuid: string;
  displayName: string;
  email: string;
}

export interface BitbucketBackend {
  /** Checks the token with Bitbucket and stores it in the keychain. */
  connect(email: string, token: string): Promise<BitbucketAccount>;
  disconnect(account: BitbucketAccount): Promise<void>;
  /** GET an API path ("/2.0/…"). */
  get<T>(account: BitbucketAccount, path: string): Promise<T>;
  /** GET a path that answers text (a pull request's diff). */
  text(account: BitbucketAccount, path: string): Promise<string>;
  /** A change on a pull request (one of the paths bitbucket.rs allows). Answers Bitbucket's JSON, or null. */
  send<T = unknown>(account: BitbucketAccount, method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T>;
  /** Runs a pipeline again with the same target (Rust reads it from Bitbucket; the page can't pick one). */
  rerunPipeline(account: BitbucketAccount, workspace: string, slug: string, pipeline: string): Promise<unknown>;
}

let backend: BitbucketBackend | null = null;

export function bitbucket(): BitbucketBackend {
  backend ??= isTauri() ? tauriBackend() : fakeBackend();
  return backend;
}

function tauriBackend(): BitbucketBackend {
  // Errors made readable: an HTML error page becomes a sentence, the page itself goes to the console.
  const invoke = <T>(cmd: string, args?: Record<string, unknown>) => withReadableErrors(async () => (await import("@tauri-apps/api/core")).invoke<T>(cmd, args), "Bitbucket");
  return {
    connect: (email, token) => invoke("bitbucket_connect", { email, token }),
    disconnect: (a) => invoke("bitbucket_disconnect", { email: a.email }),
    get: (a, path) => invoke("bitbucket_get", { email: a.email, path }),
    text: (a, path) => invoke("bitbucket_text", { email: a.email, path }),
    send: (a, method, path, body) => invoke("bitbucket_send", { email: a.email, method, path, body: body ?? null }),
    rerunPipeline: (a, workspace, slug, pipeline) => invoke("bitbucket_pipeline_rerun", { email: a.email, workspace, slug, pipeline }),
  };
}

// ---------------------------------------------------------------- browser fake

const user = (name: string) => {
  const slug = name.toLowerCase().replace(/\s+/g, "-");
  return { uuid: `{${slug}}`, account_id: `acc-${slug}`, display_name: name, nickname: name.split(" ")[0].toLowerCase() };
};
const ME = user("Demo User");
const SANNE = user("Sanne de Vries");
const JOOST = user("Joost Bakker");
const LISA = user("Lisa Jansen");
/** A second demo account: any email with "client" in it, who only sees the "bigclient" workspace. */
const CLIENT_ME = user("Demo Client");
const isClient = (a: { email: string }) => /client/i.test(a.email);
const workspacesOf = (a: { email: string }) => (isClient(a) ? ["bigclient"] : ["acme", "side-projects"]);

const REPOS = [
  { workspace: "acme", slug: "website", name: "Website" },
  { workspace: "acme", slug: "mobile-app", name: "Mobile app" },
  { workspace: "acme", slug: "infra", name: "Infrastructure" },
  { workspace: "side-projects", slug: "blog", name: "Blog" },
  { workspace: "bigclient", slug: "portal", name: "Client portal" },
];

const LONG = [
  "The hero image was loaded at full size on every screen. This adds responsive sizes and lazy loading below the fold.",
  "",
  "## What changed",
  "- `srcset` with three sizes",
  "- `loading=\"lazy\"` for everything below the fold",
  "- A placeholder colour while it loads",
  "",
  "## How to test",
  "Open the homepage on a phone (or throttle the network) and check the hero shows within a second.",
  "",
  "See [the ticket](https://acme.atlassian.net/browse/WEB-12) for the measurements.",
].join("\n");

type FakePr = {
  id: number;
  repo: (typeof REPOS)[number];
  title: string;
  author: typeof ME;
  source: string;
  destination: string;
  draft?: boolean;
  state?: "OPEN" | "MERGED" | "DECLINED";
  comments: number;
  tasks?: number;
  updated: string;
  description: string;
  reviewers: { user: typeof ME; state: "approved" | "changes_requested" | null }[];
  files: { lines_added: number; lines_removed: number; status?: string; new?: { path: string } }[];
  builds?: { key: string; name: string; state: string; updated_on: string }[];
};

const PRS: FakePr[] = [
  {
    id: 42, repo: REPOS[0], title: "WEB-12 Faster hero image on mobile", author: ME, source: "feature/WEB-12-hero-image", destination: "main",
    comments: 3, tasks: 1, updated: "2026-10-20T15:30:00.000000+00:00", description: LONG,
    reviewers: [{ user: SANNE, state: "approved" }, { user: JOOST, state: null }],
    files: [{ lines_added: 120, lines_removed: 14 }, { lines_added: 8, lines_removed: 2 }, { lines_added: 0, lines_removed: 30 }],
    builds: [
      { key: "pipeline", name: "Pipeline #311", state: "SUCCESSFUL", updated_on: "2026-10-20T15:40:00.000000+00:00" },
      { key: "e2e", name: "End-to-end tests", state: "INPROGRESS", updated_on: "2026-10-20T15:41:00.000000+00:00" },
    ],
  },
  {
    id: 17, repo: REPOS[1], title: "Skip button in onboarding", author: SANNE, source: "feature/app-38-skip", destination: "develop",
    comments: 1, updated: "2026-10-21T08:10:00.000000+00:00", description: "Adds a skip button to every onboarding step.",
    reviewers: [{ user: ME, state: null }, { user: LISA, state: "changes_requested" }],
    files: [{ lines_added: 45, lines_removed: 3 }],
    builds: [{ key: "pipeline", name: "Pipeline #298", state: "FAILED", updated_on: "2026-10-21T08:15:00.000000+00:00" }],
  },
  {
    id: 18, repo: REPOS[1], title: "Upgrade React Native to 0.79", author: JOOST, source: "chore/rn-079", destination: "develop", draft: true,
    comments: 0, updated: "2026-10-19T12:00:00.000000+00:00", description: "",
    reviewers: [{ user: ME, state: "approved" }],
    files: Array.from({ length: 12 }, (_, i) => ({ lines_added: 10 + i, lines_removed: i })),
  },
  {
    id: 7, repo: REPOS[3], title: "New post: notes on Tauri", author: ME, source: "post/tauri", destination: "main",
    comments: 0, updated: "2026-10-18T09:00:00.000000+00:00", description: "A post about building a desktop app.",
    reviewers: [], files: [{ lines_added: 80, lines_removed: 0 }],
  },
  // In the client's workspace: a review request for the second account only
  {
    id: 5, repo: REPOS[4], title: "Client portal: new login page", author: SANNE, source: "feature/login", destination: "main",
    comments: 0, updated: "2026-10-22T09:00:00.000000+00:00", description: "", reviewers: [{ user: CLIENT_ME, state: null }], files: [],
  },
  // Not mine, not reviewing: never shown
  {
    id: 43, repo: REPOS[0], title: "Cookie banner texts", author: LISA, source: "feature/WEB-9", destination: "main",
    comments: 2, updated: "2026-10-20T10:00:00.000000+00:00", description: "", reviewers: [{ user: SANNE, state: null }], files: [],
  },
  // Merged two days ago: not in the lists, but a finished item for the items API
  {
    id: 39, repo: REPOS[0], title: "Fix footer links", author: ME, source: "fix/footer", destination: "main", state: "MERGED",
    comments: 1, updated: new Date(Date.now() - 2 * 86_400_000).toISOString(), description: "", reviewers: [{ user: SANNE, state: "approved" }], files: [],
  },
  // Merged long ago: never shown
  {
    id: 40, repo: REPOS[0], title: "Analytics setup", author: ME, source: "feature/WEB-3", destination: "main", state: "MERGED",
    comments: 5, updated: "2026-10-01T10:00:00.000000+00:00", description: "", reviewers: [{ user: SANNE, state: "approved" }], files: [],
  },
];

/** Pipeline runs per "workspace/slug branch", newest first: #42's branch has a run going and a passed one, #17's a failed one. */
type FakePipeline = { uuid: string; build_number: number; state: Record<string, unknown>; target: Record<string, unknown>; trigger: { name: string }; creator: typeof ME; created_on: string; duration_in_seconds?: number };
const done = (result: string) => ({ name: "COMPLETED", result: { name: result } });
const RUNNING = { name: "IN_PROGRESS", stage: { name: "RUNNING" } };
let pipelineNumber = 400;
const PIPELINES: Record<string, FakePipeline[]> = {};
function fakePipeline(pr: FakePr, n: number, state: "passed" | "failed" | "running", created: string): FakePipeline {
  return {
    uuid: `{pipeline-${n}}`,
    build_number: n,
    state: state === "passed" ? done("SUCCESSFUL") : state === "failed" ? done("FAILED") : RUNNING,
    target: { type: "pipeline_pullrequest_target", source: pr.source, destination: pr.destination, commit: { hash: `5aa7fb2${pr.id}e1c0d3` }, selector: { type: "pull-requests", pattern: "**" }, pullrequest: { id: pr.id } },
    trigger: { name: "PUSH" },
    creator: pr.author,
    created_on: created,
    duration_in_seconds: state === "running" ? undefined : 95,
  };
}
function pipelinesOf(ws: string, slug: string, branch: string): FakePipeline[] {
  const key = `${ws}/${slug} ${branch}`;
  if (!PIPELINES[key]) {
    const pr = PRS.find((x) => x.repo.workspace === ws && x.repo.slug === slug && x.source === branch);
    PIPELINES[key] =
      pr?.id === 42 ? [fakePipeline(pr, 312, "running", pr.updated), fakePipeline(pr, 311, "passed", CREATED)] : pr?.id === 17 ? [fakePipeline(pr, 298, "failed", pr.updated)] : [];
  }
  return PIPELINES[key];
}
function findPipeline(ws: string, slug: string, uuid: string): FakePipeline {
  for (const [key, list] of Object.entries(PIPELINES)) {
    if (!key.startsWith(`${ws}/${slug} `)) continue;
    const p = list.find((x) => x.uuid === uuid);
    if (p) return p;
  }
  throw new Error("Not found in Bitbucket (deleted, or no access).");
}

/** Branches per "workspace/slug", with where each stands against its base (its PR's destination, else main). */
type FakeBranch = { name: string; author: typeof ME; message: string; days: number; ahead?: number; behind?: number; started?: number; conflicts?: string[]; pushed?: number };
const BRANCHES: Record<string, FakeBranch[]> = {
  "acme/website": [
    { name: "main", author: SANNE, message: "Merged in feature/WEB-7-search (pull request #38)", days: 1 },
    { name: "feature/WEB-12-hero-image", author: ME, message: "Address review comments\n\nSmaller sizes too.", days: 0.2, ahead: 2, behind: 3, started: 12 },
    { name: "feature/WEB-9", author: LISA, message: "Cookie banner texts", days: 2, ahead: 5, behind: 8, started: 6, conflicts: ["src/components/CookieBanner.tsx", "src/i18n/nl.json"] },
    { name: "feature/web-20-newsletter", author: ME, message: "Newsletter form in the footer", days: 9, ahead: 1, started: 9 },
    { name: "fix/footer", author: ME, message: "Fix footer links", days: 40, behind: 21 },
    { name: "experiment/old-navigation", author: JOOST, message: "Try a mega menu", days: 200, ahead: 14, behind: 100, started: 230, conflicts: ["src/components/Nav.tsx"] },
  ],
  "acme/mobile-app": [
    { name: "main", author: JOOST, message: "Release 3.2", days: 20 },
    { name: "develop", author: SANNE, message: "Merged in fix/login (pull request #16)", days: 3, ahead: 12, started: 19 },
    { name: "feature/app-38-skip", author: SANNE, message: "Skip button on every step", days: 1, ahead: 3, behind: 1, started: 4 },
    { name: "chore/rn-079", author: JOOST, message: "Upgrade React Native", days: 5, ahead: 4, behind: 6, started: 8 },
  ],
  "acme/infra": [{ name: "main", author: JOOST, message: "Bump Terraform providers", days: 150 }],
  "side-projects/blog": [
    { name: "main", author: ME, message: "New theme", days: 30 },
    { name: "post/tauri", author: ME, message: "Notes on Tauri", days: 4, ahead: 1, started: 4 },
  ],
  "bigclient/portal": [
    { name: "main", author: CLIENT_ME, message: "First version", days: 60 },
    { name: "feature/login", author: SANNE, message: "New login page", days: 2, ahead: 2, started: 3 },
  ],
};
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const hashOf = (repo: string, b: FakeBranch) => [...`${repo} ${b.name} ${b.pushed ?? 0}`].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 0xffffffffffff, 7).toString(16).padStart(12, "0");
const branchByHash = (repo: string, hash: string) => (BRANCHES[repo] ?? []).find((b) => hashOf(repo, b) === hash);
const rawBranch = (repo: string, b: FakeBranch) => ({
  name: b.name,
  target: { hash: hashOf(repo, b), date: daysAgo(b.days), message: b.message, author: { raw: `${b.author.display_name} <x@example.com>`, user: b.author } },
});

/** Browser build / e2e: make things happen in the fake (for notifications). */
export const fakeBitbucket = {
  /** Someone asks me to review a new PR in a repository ("acme/mobile-app"). */
  requestReview(repo: string, id: number, title: string) {
    const r = REPOS.find((x) => `${x.workspace}/${x.slug}` === repo)!;
    PRS.push({ id, repo: r, title, author: LISA, source: `feature/new-${id}`, destination: "main", comments: 0, updated: new Date().toISOString(), description: "", reviewers: [{ user: ME, state: null }], files: [] });
  },
  /**
   * The PR's branch now conflicts with its destination in `path`: like the real one, only
   * `…/pullrequests/<id>/conflicts` lists it; the PR's own (topic) diffstat shows it as modified.
   */
  conflict(ref: string, path: string) {
    const pr = PRS.find((p) => keyOf(p) === ref)!;
    pr.files.push({ lines_added: 3, lines_removed: 1, status: "merge conflict", new: { path } });
  },
  /** Someone pushes to a branch ("acme/website", "fix/footer"): its latest commit is another one. */
  push(repo: string, name: string) {
    const b = BRANCHES[repo].find((x) => x.name === name)!;
    b.pushed = (b.pushed ?? 0) + 1;
  },
  /** Someone else comments on a PR ("acme/mobile-app/17"); the PR's own `updated` stays, the worst case for a refresh. */
  comment(ref: string, text: string) {
    const pr = PRS.find((p) => keyOf(p) === ref)!;
    const now = new Date().toISOString();
    commentsOf(pr).push({ id: nextCommentId++, user: SANNE, content: { raw: text }, created_on: now, updated_on: now, deleted: false });
  },
};

const PEOPLE = [ME, SANNE, JOOST, LISA, CLIENT_ME];
const MEMBERS: Record<string, (typeof ME)[]> = { acme: [ME, SANNE, JOOST, LISA], "side-projects": [ME], bigclient: [CLIENT_ME, SANNE] };
const keyOf = (p: FakePr) => `${p.repo.workspace}/${p.repo.slug}/${p.id}`;
const CREATED = "2026-10-15T09:00:00.000000+00:00";

type FakeComment = {
  id: number;
  user: typeof ME;
  content: { raw: string };
  created_on: string;
  updated_on: string;
  deleted: boolean;
  parent?: { id: number };
  inline?: { path: string; from: number | null; to: number | null };
  resolution?: { user: typeof ME; created_on: string };
};

/** Comments per PR (key "ws/slug/id"), made on first use; #42 starts with a thread, a reply and a comment on a line. */
const COMMENTS = new Map<string, FakeComment[]>();
let nextCommentId = 500;
function commentsOf(p: FakePr): FakeComment[] {
  let list = COMMENTS.get(keyOf(p));
  if (!list) {
    const c = (id: number, u: typeof ME, raw: string, at: string, more: Partial<FakeComment> = {}): FakeComment => ({ id, user: u, content: { raw }, created_on: at, updated_on: at, deleted: false, ...more });
    list =
      p.id === 42 && p.repo.slug === "website"
        ? [
            c(101, SANNE, `@{${ME.account_id}} Looks good, one question: do we still need the **old** placeholder?`, "2026-10-19T10:00:00.000000+00:00"),
            c(102, ME, "No, it's removed in the second commit.", "2026-10-19T10:30:00.000000+00:00", { parent: { id: 101 } }),
            c(103, JOOST, "Could this be `eager` for the first image?", "2026-10-20T09:00:00.000000+00:00", { inline: { path: "src/components/Hero.tsx", from: null, to: 12 } }),
          ]
        : [];
    COMMENTS.set(keyOf(p), list);
  }
  return list;
}

/** Changes made through the fake, as activity entries (newest last). */
const LOG = new Map<string, unknown[]>();
function logOf(p: FakePr): unknown[] {
  let list = LOG.get(keyOf(p));
  if (!list) {
    // How it started: opened, reviewers added, the reviews it already has.
    const reviewers = p.reviewers.map((r) => r.user);
    const at = "2026-10-19T11:00:00.000000+00:00";
    list = [
      { update: { state: "OPEN", author: p.author, date: CREATED, reviewers: [], title: p.title } },
      ...(reviewers.length ? [{ update: { state: "OPEN", author: p.author, date: "2026-10-15T09:05:00.000000+00:00", reviewers, title: p.title } }] : []),
      ...p.reviewers.filter((r) => r.state).map((r) => (r.state === "approved" ? { approval: { date: at, user: r.user } } : { changes_requested: { date: at, user: r.user } })),
    ];
    LOG.set(keyOf(p), list);
  }
  return list;
}
/** Bitbucket sends the newest first; comments are in the activity too. */
const activityOf = (p: FakePr) => [...logOf(p), ...commentsOf(p).map((c) => ({ comment: c }))].reverse();
const log = (p: FakePr, entry: unknown) => logOf(p).push(entry);

const HERO_DIFF = `diff --git a/src/components/Hero.tsx b/src/components/Hero.tsx
index 3b18e51..a9c2f4d 100644
--- a/src/components/Hero.tsx
+++ b/src/components/Hero.tsx
@@ -1,13 +1,17 @@
 import { useState } from "react";
-import hero from "../assets/hero.jpg";
+import hero480 from "../assets/hero-480.jpg";
+import hero960 from "../assets/hero-960.jpg";
+import hero1920 from "../assets/hero-1920.jpg";
 
 export function Hero({ title }: { title: string }) {
   const [loaded, setLoaded] = useState(false);
   return (
     <section className="hero">
       <img
-        src={hero}
+        src={hero960}
+        srcSet={\`\${hero480} 480w, \${hero960} 960w, \${hero1920} 1920w\`}
+        sizes="100vw"
         loading="lazy"
         onLoad={() => setLoaded(true)}
       />
       <h1>{title}</h1>
diff --git a/src/styles/hero.css b/src/styles/hero.css
index 1d2e3f4..5a6b7c8 100644
--- a/src/styles/hero.css
+++ b/src/styles/hero.css
@@ -1,4 +1,5 @@
 .hero {
   position: relative;
-  min-height: 60vh;
+  min-height: 50vh;
+  background: #e5e7eb;
 }
diff --git a/src/assets/placeholder.svg b/src/assets/placeholder.svg
deleted file mode 100644
index 9f8e7d6..0000000
--- a/src/assets/placeholder.svg
+++ /dev/null
@@ -1,3 +0,0 @@
-<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9">
-  <rect width="16" height="9" fill="#ccc"/>
-</svg>
`;

function diffOf(p: FakePr): string {
  if (p.id === 42 && p.repo.slug === "website") return HERO_DIFF;
  return p.files
    .map((_, i) => {
      const path = `src/file-${i + 1}.ts`;
      return `diff --git a/${path} b/${path}\nindex 1111111..2222222 100644\n--- a/${path}\n+++ b/${path}\n@@ -1,3 +1,3 @@\n export const name = "${p.title.replace(/"/g, "")}";\n-export const version = ${i};\n+export const version = ${i + 1};\n export default name;\n`;
    })
    .join("");
}

function commitsOf(p: FakePr) {
  const c = (hash: string, message: string, date: string) => ({ hash, message, date, author: { raw: `${p.author.display_name} <x@example.com>`, user: p.author } });
  return [c(`5aa7fb2${p.id}e1c0d3`, `Address review comments on ${p.source}`, p.updated), c(`df9573d${p.id}a4b2c1`, p.title, CREATED)];
}

/** A branch's head commit (12 hex characters, like Bitbucket's short hashes). */
const headOf = (p: FakePr, side: "source" | "destination") => (side === "source" ? "5ace" : "de57") + String(p.id).padStart(8, "0");

function rawPr(p: FakePr) {
  const repository = { full_name: `${p.repo.workspace}/${p.repo.slug}`, name: p.repo.name };
  return {
    id: p.id,
    title: p.title,
    state: p.state ?? "OPEN",
    draft: !!p.draft,
    author: p.author,
    source: { branch: { name: p.source }, commit: { hash: headOf(p, "source") }, repository },
    destination: { branch: { name: p.destination, merge_strategies: ["merge_commit", "squash", "fast_forward"], default_merge_strategy: "merge_commit" }, commit: { hash: headOf(p, "destination") }, repository },
    close_source_branch: true,
    comment_count: commentsOf(p).filter((c) => !c.deleted).length || p.comments,
    task_count: p.tasks ?? 0,
    created_on: CREATED,
    updated_on: p.updated,
    description: p.description,
    links: { html: { href: `https://bitbucket.org/${p.repo.workspace}/${p.repo.slug}/pull-requests/${p.id}` } },
    reviewers: p.reviewers.map((r) => r.user),
    participants: [
      ...p.reviewers.map((r) => ({ user: r.user, role: "REVIEWER", approved: r.state === "approved", state: r.state })),
      { user: p.author, role: "PARTICIPANT", approved: false, state: null },
    ],
  };
}

/** The part of Bitbucket's query language the app uses: `author.uuid="x" OR reviewers.uuid="x"`. */
function matches(p: FakePr, q: string) {
  const author = /author\.uuid="([^"]+)"/.exec(q)?.[1];
  const reviewer = /reviewers\.uuid="([^"]+)"/.exec(q)?.[1];
  const since = /updated_on >= (\S+)/.exec(q)?.[1];
  if (since && Date.parse(p.updated) < Date.parse(since)) return false;
  return (!!author && p.author.uuid === author) || (!!reviewer && p.reviewers.some((r) => r.user.uuid === reviewer));
}

function fakeBackend(): BitbucketBackend {
  const tick = () => new Promise((r) => setTimeout(r, 30));
  return {
    connect: async (email, token) => {
      await tick();
      if (!email.trim() || !token.trim()) throw new Error("Enter your email and an API token");
      if (token.trim() === "wrong") throw new Error("Bitbucket didn't accept the email and API token (wrong, expired, revoked, or a token without Bitbucket scopes). Connect again in the Bitbucket plugin's settings.");
      const me = isClient({ email }) ? CLIENT_ME : ME;
      return { uuid: me.uuid, displayName: me.display_name, email: email.trim() };
    },
    disconnect: async () => {},
    get: async <T,>(account: BitbucketAccount, path: string): Promise<T> => {
      await tick();
      const url = new URL(path, "https://api.bitbucket.org");
      const p = url.pathname;
      const q = url.searchParams;
      const states = q.getAll("state").length ? q.getAll("state") : ["OPEN"];
      const open = (list: FakePr[]) => list.filter((x) => states.includes(x.state ?? "OPEN"));
      let m: RegExpExecArray | null;
      const visible = workspacesOf(account);
      const noAccess = () => new Error("Not found in Bitbucket (deleted, or no access).");
      if (p === "/2.0/user") return (isClient(account) ? CLIENT_ME : ME) as T;
      if (p === "/2.0/user/workspaces") {
        return { values: visible.map((slug) => ({ workspace: { slug, name: slug } })) } as T;
      }
      const ws0 = /^\/2\.0\/(?:repositories|workspaces)\/([^/]+)/.exec(p)?.[1];
      if (ws0 && !visible.includes(decodeURIComponent(ws0))) throw noAccess();
      if ((m = /^\/2\.0\/repositories\/([^/]+)$/.exec(p))) {
        const ws = decodeURIComponent(m[1]);
        return { values: REPOS.filter((r) => r.workspace === ws).map((r) => ({ slug: r.slug, name: r.name, full_name: `${r.workspace}/${r.slug}`, workspace: { slug: r.workspace } })) } as T;
      }
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/pullrequests$/.exec(p))) {
        const [ws, slug] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
        if (!REPOS.some((r) => r.workspace === ws && r.slug === slug)) throw new Error("Not found in Bitbucket (deleted, or no access).");
        return { values: open(PRS.filter((x) => x.repo.workspace === ws && x.repo.slug === slug && (!q.has("q") || matches(x, q.get("q")!)))).map(rawPr) } as T;
      }
      // Gone in the real API (cross-workspace): the app must not use it.
      if (/^\/2\.0\/pullrequests\/[^/]+$/.test(p)) throw new Error("Not found in Bitbucket (deleted, or no access).");
      if ((m = /^\/2\.0\/workspaces\/([^/]+)\/pullrequests\/([^/]+)$/.exec(p))) {
        const [ws, uuid] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
        // Like the real one, it ignores `state=OPEN` (merged PRs come back too): the app must filter. It does read `updated_on` in `q`.
        const since = /updated_on >= (\S+)/.exec(q.get("q") ?? "")?.[1];
        return { values: PRS.filter((x) => x.repo.workspace === ws && x.author.uuid === uuid && (!since || Date.parse(x.updated) >= Date.parse(since))).map(rawPr) } as T;
      }
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/pullrequests\/(\d+)(\/diffstat|\/statuses|\/comments|\/activity|\/commits|\/conflicts)?$/.exec(p))) {
        const pr = findPr(m);
        if (m[4] === "/statuses") return { values: (pr.builds ?? []).map((b) => ({ ...b, url: `https://bitbucket.org/${pr.repo.workspace}/${pr.repo.slug}/pipelines` })) } as T;
        // A topic diff: conflicts don't show here (see `fakeBitbucket.conflict`).
        if (m[4] === "/diffstat") return { values: pr.files.map((f) => ({ ...f, status: f.status === "merge conflict" ? "modified" : (f.status ?? "modified") })) } as T;
        if (m[4] === "/conflicts")
          return { values: pr.files.filter((f) => f.status === "merge conflict").map((f) => ({ path: f.new?.path, scenario: "content", message: "File modified in both source and destination" })) } as T;
        if (m[4] === "/comments") return { values: commentsOf(pr) } as T;
        if (m[4] === "/activity") return { values: activityOf(pr) } as T;
        if (m[4] === "/commits") return { values: commitsOf(pr) } as T;
        return rawPr(pr) as T;
      }
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/pipelines$/.exec(p))) {
        const [ws, slug] = [decodeURIComponent(m[1]), decodeURIComponent(m[2])];
        const branch = q.get("target.branch");
        if (branch) return { values: pipelinesOf(ws, slug, branch) } as T;
        // Any branch, newest first: the runs of this repository's PR branches.
        const all = PRS.filter((x) => x.repo.workspace === ws && x.repo.slug === slug).flatMap((x) => pipelinesOf(ws, slug, x.source));
        all.sort((x, y) => y.created_on.localeCompare(x.created_on));
        return { values: all.slice(0, Number(q.get("pagelen") ?? 10)) } as T;
      }
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)$/.exec(p))) return { mainbranch: { name: "main" } } as T;
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/refs\/branches(?:\/([^/]+))?$/.exec(p))) {
        const repo = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
        const list = (BRANCHES[repo] ?? []).map((b) => rawBranch(repo, b));
        if (!m[3]) return { values: list.sort((a, b) => b.target.date.localeCompare(a.target.date)) } as T;
        const one = list.find((b) => b.name === decodeURIComponent(m![3]));
        if (!one) throw noAccess();
        return one as T;
      }
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/file-conflicts\/[^/]+\/[^/:]+:([^/%]+)%0D([^/%]+)$/.exec(p))) {
        const b = branchByHash(`${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`, m[3]);
        return { values: (b?.conflicts ?? []).map((path) => ({ path, scenario: "content", message: "File modified in both source and destination" })) } as T;
      }
      // Between two commits (branches): the branch's own commits, or the ones it's missing.
      if ((m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/commits\/([0-9a-f]{12})$/.exec(p))) {
        const repo = `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`;
        const [one, other] = [branchByHash(repo, m[3]), branchByHash(repo, q.get("exclude") ?? "")];
        // `fields` tells which side is asked: only a branch's own commits need their dates.
        const own = (q.get("fields") ?? "").includes("values.date");
        const n = own ? (one?.ahead ?? 0) : (other?.behind ?? 0);
        const [from, to] = [one?.started ?? 0, one?.days ?? 0];
        return { values: Array.from({ length: n }, (_, i) => ({ hash: `c${i}`, date: daysAgo(to + ((from - to) * i) / Math.max(1, n - 1 || 1)) })) } as T;
      }
      // How far behind the destination the source branch is: #42 a few commits, the rest none.
      if (/^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/commits\/([^/]+)$/.test(p)) {
        const source = q.get("exclude") ?? "";
        const behind = PRS.some((x) => x.source === source && x.id === 42) ? 3 : 0;
        return { values: Array.from({ length: behind }, (_, i) => ({ hash: `b${i}` })) } as T;
      }
      if ((m = /^\/2\.0\/workspaces\/([^/]+)\/members$/.exec(p))) return { values: (MEMBERS[decodeURIComponent(m[1])] ?? []).map((u) => ({ user: u })) } as T;
      throw new Error(`Fake Bitbucket doesn't know ${p}`);
    },
    text: async (account: BitbucketAccount, path: string) => {
      await tick();
      const m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/pullrequests\/(\d+)\/diff$/.exec(path);
      if (!m || !workspacesOf(account).includes(decodeURIComponent(m[1]))) throw new Error(`Fake Bitbucket doesn't know ${path}`);
      return diffOf(findPr(m));
    },
    rerunPipeline: async (account, workspace, slug, uuid) => {
      await tick();
      if (!workspacesOf(account).includes(workspace)) throw new Error("Not found in Bitbucket (deleted, or no access).");
      const was = findPipeline(workspace, slug, uuid);
      const list = Object.entries(PIPELINES).find(([, l]) => l.includes(was))![1];
      const pr = PRS.find((x) => x.repo.workspace === workspace && x.repo.slug === slug && x.source === was.target.source)!;
      const run = fakePipeline(pr, ++pipelineNumber, "running", new Date().toISOString());
      run.trigger = { name: "MANUAL" };
      run.creator = isClient(account) ? CLIENT_ME : ME;
      list.unshift(run);
      return run;
    },
    send: async <T,>(account: BitbucketAccount, method: string, path: string, body?: unknown): Promise<T> => {
      await tick();
      const stop = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/pipelines\/([^/]+)\/stopPipeline$/.exec(path);
      if (stop && method === "POST" && workspacesOf(account).includes(decodeURIComponent(stop[1]))) {
        const run = findPipeline(decodeURIComponent(stop[1]), decodeURIComponent(stop[2]), decodeURIComponent(stop[3]));
        if (run.state.name === "COMPLETED") throw new Error("Bitbucket couldn't do this right now: the pipeline has already finished");
        run.state = done("STOPPED");
        return null as T;
      }
      const branch = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/refs\/branches\/([^/]+)$/.exec(path);
      if (branch && method === "DELETE" && workspacesOf(account).includes(decodeURIComponent(branch[1]))) {
        const repo = `${decodeURIComponent(branch[1])}/${decodeURIComponent(branch[2])}`;
        const name = decodeURIComponent(branch[3]);
        if (name === "develop") throw new Error("Bitbucket refused this: Your credentials lack one or more required privilege scopes.");
        BRANCHES[repo] = BRANCHES[repo].filter((b) => b.name !== name);
        return null as T;
      }
      const m = /^\/2\.0\/repositories\/([^/]+)\/([^/]+)\/pullrequests\/(\d+)(?:\/(.+))?$/.exec(path);
      if (!m || !workspacesOf(account).includes(decodeURIComponent(m[1]))) throw new Error(`Forgor doesn't make this change in Bitbucket: ${method} ${path}`);
      const pr = findPr(m);
      const me = isClient(account) ? CLIENT_ME : ME;
      const b = (body ?? {}) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
      const now = new Date().toISOString();
      const rest = m[4] ?? "";
      const review = (state: "approved" | "changes_requested" | null) => {
        if (pr.author.uuid === me.uuid) throw new Error("Bitbucket refused this: You can't approve your own pull request.");
        const r = pr.reviewers.find((x) => x.user.uuid === me.uuid);
        if (r) r.state = state;
        else if (state) pr.reviewers.push({ user: me, state });
        if (state) log(pr, state === "approved" ? { approval: { date: now, user: me } } : { changes_requested: { date: now, user: me } });
      };
      pr.updated = now;
      if (rest === "approve") review(method === "POST" ? "approved" : null);
      else if (rest === "request-changes") review(method === "POST" ? "changes_requested" : null);
      else if (method === "POST" && rest === "comments") {
        const raw = String(b.content?.raw ?? "").trim();
        if (!raw) throw new Error("Bitbucket refused this: content.raw: This field is required.");
        const c: FakeComment = { id: nextCommentId++, user: me, content: { raw }, created_on: now, updated_on: now, deleted: false };
        if (b.parent?.id) c.parent = { id: Number(b.parent.id) };
        if (b.inline?.path) c.inline = { path: b.inline.path, from: b.inline.from ?? null, to: b.inline.to ?? null };
        commentsOf(pr).push(c);
        return c as T;
      } else if (/^comments\/\d+(\/resolve)?$/.test(rest)) {
        const c = commentsOf(pr).find((x) => x.id === Number(rest.split("/")[1]));
        if (!c) throw new Error("Not found in Bitbucket (deleted, or no access).");
        if (rest.endsWith("/resolve")) c.resolution = method === "POST" ? { user: me, created_on: now } : undefined;
        else if (method === "PUT") {
          if (c.user.uuid !== me.uuid) throw new Error("Bitbucket refused this: You can only edit your own comments.");
          c.content = { raw: String(b.content?.raw ?? "") };
          c.updated_on = now;
        }
        return c as T;
      } else if (method === "PUT" && !rest) {
        if (typeof b.title === "string") pr.title = b.title;
        if (typeof b.description === "string") pr.description = b.description;
        if (Array.isArray(b.reviewers)) {
          const uuids: string[] = b.reviewers.map((r: { uuid: string }) => r.uuid);
          pr.reviewers = uuids.flatMap((u) => {
            const was = pr.reviewers.find((r) => r.user.uuid === u);
            const who = PEOPLE.find((x) => x.uuid === u);
            return was ? [was] : who ? [{ user: who, state: null }] : [];
          });
          log(pr, { update: { state: pr.state ?? "OPEN", author: me, date: now, reviewers: pr.reviewers.map((r) => r.user), title: pr.title } });
        }
        return rawPr(pr) as T;
      } else if (method === "POST" && (rest === "merge" || rest === "decline")) {
        pr.state = rest === "merge" ? "MERGED" : "DECLINED";
        log(pr, { update: { state: pr.state, author: me, date: now, reviewers: pr.reviewers.map((r) => r.user), title: pr.title } });
        return rawPr(pr) as T;
      } else throw new Error(`Forgor doesn't make this change in Bitbucket: ${method} ${path}`);
      return null as T;
    },
  };
}

function findPr(m: RegExpExecArray): FakePr {
  const pr = PRS.find((x) => x.repo.workspace === decodeURIComponent(m[1]) && x.repo.slug === decodeURIComponent(m[2]) && x.id === Number(m[3]));
  if (!pr) throw new Error("Not found in Bitbucket (deleted, or no access).");
  return pr;
}
