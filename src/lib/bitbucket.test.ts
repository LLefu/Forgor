import { describe, expect, it } from "vitest";
import { branchBase, compareBranches, isActiveBranch, isStaleBranch, toBranch, toBranchPr, type Branch, commentThreads, conflictPaths, mentionNames, summarizeBuilds, toBuilds, toComment, toCommit, toEvents, jiraKeys, mergePullRequests, myReview, nextPath, parsePrRef, paths, plainDescription, prRef, sumDiffstat, toPullRequest, withMentionIds, formatDuration, pipelineDone, pipelineState, toPipeline } from "./bitbucket";

const ME = "{me}";
const raw = (over: Record<string, unknown> = {}) => ({
  id: 42,
  state: "OPEN",
  title: "WEB-12 Faster hero",
  draft: false,
  author: { uuid: ME, display_name: "Me" },
  source: { branch: { name: "feature/WEB-12-hero" }, repository: { full_name: "acme/website", name: "Website" } },
  destination: { branch: { name: "main" }, repository: { full_name: "acme/website", name: "Website" } },
  comment_count: 3,
  task_count: 1,
  updated_on: "2026-10-20T10:00:00+00:00",
  links: { html: { href: "https://bitbucket.org/acme/website/pull-requests/42" } },
  reviewers: [{ uuid: "{a}", display_name: "Ann" }, { uuid: "{b}", display_name: "Bob" }],
  participants: [
    { user: { uuid: "{a}", display_name: "Ann" }, role: "REVIEWER", approved: true, state: "approved" },
    { user: { uuid: "{b}", display_name: "Bob" }, role: "REVIEWER", approved: false, state: "changes_requested" },
    { user: { uuid: "{c}", display_name: "Cas" }, role: "PARTICIPANT", approved: false, state: null },
  ],
  ...over,
});

describe("toPullRequest", () => {
  it("reads a pull request from my point of view", () => {
    const pr = toPullRequest(raw(), ME);
    expect(pr).toMatchObject({ id: 42, repo: { workspace: "acme", slug: "website", name: "Website" }, source: "feature/WEB-12-hero", destination: "main", commentCount: 3, taskCount: 1, role: "mine" });
    expect(pr.reviewers.map((r) => [r.person.name, r.state])).toEqual([
      ["Ann", "approved"],
      ["Bob", "changes_requested"],
    ]);
    expect(prRef(pr)).toBe("acme/website/42");
  });

  it("is a review request when someone else opened it; my own review state", () => {
    const pr = toPullRequest(raw({ author: { uuid: "{x}", display_name: "X" }, reviewers: [{ uuid: ME, display_name: "Me" }], participants: [] }), ME);
    expect(pr.role).toBe("review");
    expect(myReview(pr, ME)).toBe("waiting");
  });

  it("copes with missing fields (the list leaves some out)", () => {
    const pr = toPullRequest({ id: 1, destination: { repository: { full_name: "a/b" } } }, ME);
    expect(pr).toMatchObject({ id: 1, repo: { workspace: "a", slug: "b" }, reviewers: [], commentCount: 0, url: "https://bitbucket.org/a/b/pull-requests/1" });
  });
});

describe("helpers", () => {
  it("merges lists once each, open ones only, last updated first", () => {
    const a = toPullRequest(raw({ id: 1, updated_on: "2026-10-01" }), ME);
    const b = toPullRequest(raw({ id: 2, updated_on: "2026-10-05" }), ME);
    const merged = toPullRequest(raw({ id: 3, state: "MERGED" }), ME);
    const declined = toPullRequest(raw({ id: 4, state: "DECLINED" }), ME);
    expect(mergePullRequests([[a, b, merged], [a, declined]]).map((p) => p.id)).toEqual([2, 1]);
  });

  it("finds Jira keys in the title and branch, not words like release-2026", () => {
    expect(jiraKeys({ title: "WEB-12 and APP-3", source: "feature/web-12-hero" })).toEqual(["WEB-12", "APP-3"]);
    expect(jiraKeys({ title: "Bump", source: "release-2026" })).toEqual([]);
    expect(jiraKeys({ title: "x", source: "bugfix/OPS-7_crash" })).toEqual(["OPS-7"]);
  });

  it("panel refs and next-page links", () => {
    expect(parsePrRef("acme/website/42")).toEqual({ workspace: "acme", slug: "website", id: 42 });
    expect(parsePrRef("nope")).toBeNull();
    expect(nextPath("https://api.bitbucket.org/2.0/user/workspaces?page=2")).toBe("/2.0/user/workspaces?page=2");
    expect(nextPath("https://evil.example/2.0/x")).toBeNull();
  });

  it("asks only for open PRs I opened or review", () => {
    const p = decodeURIComponent(paths.repoPullRequests({ workspace: "acme", slug: "web" }, ME));
    expect(p).toContain("state=OPEN");
    expect(p).toContain(`author.uuid="${ME}" OR reviewers.uuid="${ME}"`);
  });

  it("builds: the latest run per build, summed up (failed wins, then running)", () => {
    const builds = toBuilds([
      { key: "ci", name: "Pipeline", state: "FAILED", updated_on: "2026-10-01" },
      { key: "ci", name: "Pipeline", state: "SUCCESSFUL", updated_on: "2026-10-02" },
      { key: "lint", name: "Lint", state: "INPROGRESS", updated_on: "2026-10-02" },
      { key: "x", state: "WEIRD" },
    ]);
    expect(builds.map((b) => [b.name, b.state])).toEqual([
      ["Lint", "INPROGRESS"],
      ["Pipeline", "SUCCESSFUL"],
    ]);
    expect(summarizeBuilds(builds)).toBe("running");
    expect(summarizeBuilds(builds.slice(1))).toBe("passed");
    expect(summarizeBuilds([{ ...builds[0], state: "FAILED" }, ...builds])).toBe("failed");
    expect(summarizeBuilds([])).toBeNull();
  });

  it("sums the diffstat and turns markdown into plain text", () => {
    expect(sumDiffstat([{ lines_added: 3, lines_removed: 1 }, { lines_added: 2 }])).toEqual({ files: 2, added: 5, removed: 1, conflicts: [] });
    expect(
      sumDiffstat([
        { status: "modified", new: { path: "a.ts" } },
        { status: "merge conflict", new: { path: "b.ts" }, lines_added: 1 },
        { status: "remote deleted", old: { path: "c.ts" } },
        { status: "removed", old: { path: "d.ts" } },
      ]).conflicts,
    ).toEqual(["b.ts", "c.ts"]);
    expect(plainDescription("## What\n**Bold** and [a link](https://x) with `code`\n![img](y.png)")).toBe("What\nBold and a link with code");
  });

  it("keeps both head commits (not for a fork) and reads the conflicts answer", () => {
    const pr = toPullRequest(
      raw({
        source: { branch: { name: "feature/x" }, commit: { hash: "1a2b3c4d5e6f" }, repository: { full_name: "acme/website" } },
        destination: { branch: { name: "main" }, commit: { hash: "abcdef123456" }, repository: { full_name: "acme/website" } },
      }),
      ME,
    );
    expect(pr.commits).toEqual({ source: "1a2b3c4d5e6f", destination: "abcdef123456" });
    expect(paths.conflicts("acme", "website", 7)).toBe("/2.0/repositories/acme/website/pullrequests/7/conflicts");
    // Real answer (atlassian/aui, Dec 2026).
    expect(conflictPaths([{ path: "CHANGELOG.md", scenario: "content", message: "File modified in both source and destination" }, { path: "CHANGELOG.md" }, {}])).toEqual(["CHANGELOG.md", "(unnamed file)"]);
    const fork = toPullRequest(
      raw({
        source: { branch: { name: "x" }, commit: { hash: "1a2b3c4d5e6f" }, repository: { full_name: "someone/website" } },
        destination: { branch: { name: "main" }, commit: { hash: "abcdef123456" }, repository: { full_name: "acme/website" } },
      }),
      ME,
    );
    expect(fork.commits).toBeUndefined();
    expect(toPullRequest(raw(), ME).commits).toBeUndefined();
  });
});

describe("the PR page's data", () => {
  const user = (name: string, id: string) => ({ uuid: `{${id}}`, display_name: name, account_id: `acc-${id}` });

  it("reads comments, inline and resolved ones, and threads replies under their top comment", () => {
    const c = (id: number, more: Record<string, unknown> = {}) => ({ id, user: user("Ann", "a"), content: { raw: `#${id}` }, created_on: `2026-10-0${id}T10:00:00+00:00`, updated_on: "", deleted: false, ...more });
    const comments = [
      c(3, { parent: { id: 2 } }),
      c(1, { inline: { path: "src/a.ts", to: 12, from: null }, resolution: { type: "comment_resolution" } }),
      c(2, { parent: { id: 1 } }),
      c(4, { deleted: true }),
      c(5),
    ].map(toComment);
    expect(comments[1]).toMatchObject({ id: 1, raw: "#1", author: { name: "Ann", accountId: "acc-a" }, inline: { path: "src/a.ts", to: 12, from: null }, resolved: true, parentId: null });
    const threads = commentThreads(comments);
    // A reply to a reply still belongs to the top comment; a thread with only deleted comments is gone.
    expect(threads.map((t) => [t.root.id, t.replies.map((r) => r.id)])).toEqual([
      [1, [2, 3]],
      [5, []],
    ]);
  });

  it("turns the activity into events, oldest first: opened, reviewers added and removed, reviews, merged", () => {
    const ann = user("Ann", "a");
    const bob = user("Bob", "b");
    const update = (date: string, reviewers: unknown[], state = "OPEN") => ({ update: { date, author: ann, reviewers, state } });
    // Bitbucket sends the newest first
    const events = toEvents([
      update("2026-10-05", [bob], "MERGED"),
      { approval: { date: "2026-10-04", user: bob } },
      { comment: { id: 1 } },
      update("2026-10-03", [bob]),
      update("2026-10-02", [ann, bob]),
      update("2026-10-01", []),
    ]);
    expect(events.map((e) => e.kind)).toEqual(["opened", "reviewers", "reviewers", "approved", "state"]);
    expect(events[1]).toMatchObject({ added: [{ name: "Ann" }, { name: "Bob" }], removed: [] });
    expect(events[2]).toMatchObject({ added: [], removed: [{ name: "Ann" }] });
    expect(events[4]).toMatchObject({ state: "MERGED" });
  });

  it("reads commits, also by authors without a Bitbucket account", () => {
    expect(toCommit({ hash: "abc", message: "Fix\n\nbody\n", date: "d", author: { raw: "Joe <joe@x.nl>" } })).toEqual({ hash: "abc", message: "Fix\n\nbody", author: "Joe", date: "d" });
    expect(toCommit({ hash: "abc", message: "x", date: "d", author: { raw: "J <j@x>", user: { display_name: "Joe Bloggs" } } }).author).toBe("Joe Bloggs");
  });

  it("shows @{account} mentions as names and writes picked names back as ids", () => {
    const people = [{ uuid: "{a}", name: "Ann Lee", accountId: "acc-a" }];
    expect(mentionNames("@{acc-a} look, @{unknown}", people)).toBe("@Ann Lee look, @{unknown}");
    const picked = [
      { accountId: "acc-a", name: "Ann" },
      { accountId: "acc-al", name: "Ann Lee" },
    ];
    expect(withMentionIds("@Ann Lee and @Ann, not mail@Ann or @Annie", picked)).toBe("@{acc-al} and @{acc-a}, not mail@Ann or @Annie");
  });

  it("reads what merging needs from the PR", () => {
    const pr = toPullRequest(
      { ...raw(), close_source_branch: true, destination: { branch: { name: "main", merge_strategies: ["merge_commit", "squash"], default_merge_strategy: "squash" }, repository: { full_name: "acme/website" } } },
      ME,
    );
    expect(pr).toMatchObject({ closeSourceBranch: true, mergeStrategies: ["merge_commit", "squash"], defaultMergeStrategy: "squash" });
    expect(pr.people.map((p) => p.name)).toEqual(["Me", "Ann", "Bob", "Cas"]);
  });
});

describe("pipelines", () => {
  it("reads a run's state as one word", () => {
    expect(pipelineState({ name: "COMPLETED", result: { name: "SUCCESSFUL" } })).toBe("passed");
    expect(pipelineState({ name: "COMPLETED", result: { name: "FAILED" } })).toBe("failed");
    expect(pipelineState({ name: "COMPLETED", result: { name: "ERROR" } })).toBe("failed");
    expect(pipelineState({ name: "COMPLETED", result: { name: "STOPPED" } })).toBe("stopped");
    expect(pipelineState({ name: "IN_PROGRESS", stage: { name: "RUNNING" } })).toBe("running");
    expect(pipelineState({ name: "IN_PROGRESS", stage: { name: "PAUSED" } })).toBe("paused");
    // Bitbucket halted it (another pipeline deploying to the same environment): only a rerun helps.
    expect(pipelineState({ name: "IN_PROGRESS", stage: { name: "HALTED" } })).toBe("halted");
    expect(pipelineState({ name: "HALTED" })).toBe("halted");
    expect(pipelineDone("halted")).toBe(true);
    expect(pipelineDone("paused")).toBe(false);
    expect(pipelineState({ name: "PENDING" })).toBe("pending");
  });
  it("reads a run: number, pipeline, branch, trigger", () => {
    const p = toPipeline({
      uuid: "{a}",
      build_number: 311,
      state: { name: "IN_PROGRESS", stage: { name: "RUNNING" } },
      target: { type: "pipeline_pullrequest_target", source: "feature/x", commit: { hash: "abc123" }, selector: { type: "pull-requests", pattern: "**" } },
      trigger: { name: "PUSH" },
      creator: { display_name: "Sanne" },
      created_on: "2026-10-20T15:30:00Z",
      duration_in_seconds: 65,
    });
    expect(p).toMatchObject({ uuid: "{a}", number: 311, state: "running", pipeline: "pull-requests: **", branch: "feature/x", commit: "abc123", trigger: "Push", creator: "Sanne", duration: 65 });
    expect(toPipeline({ target: { ref_name: "main", selector: { type: "branches", pattern: "main" } } }).pipeline).toBe("branches: main");
    expect(toPipeline({ target: { ref_name: "main", selector: { type: "default" } } }).pipeline).toBe("default");
    expect(formatDuration(65)).toBe("1m 05s");
    expect(formatDuration(42)).toBe("42s");
    expect(formatDuration(3700)).toBe("1h 01m");
  });
});

describe("branches", () => {
  const b = (name: string, date: string): Branch => ({ name, hash: name, date, message: "", author: { uuid: "", name: "" }, email: "" });
  const pr = (source: string, destination: string) => ({ id: 1, title: "", author: { uuid: "", name: "" }, source, destination });
  const list = [b("main", "2026-12-20T10:00:00+00:00"), b("develop", "2026-12-28T10:00:00+00:00"), b("feature/a", "2026-12-28T10:30:00+01:00"), b("fix/b", "2026-09-01T10:00:00+00:00")];

  it("reads a branch and its latest commit, also by someone without a Bitbucket account", () => {
    const raw = { name: "feature/a", target: { hash: "abc", date: "2026-12-28T10:00:00+00:00", message: "First line\n\nMore", author: { raw: "Ann Lee <ann@example.com>" } } };
    expect(toBranch(raw)).toEqual({ name: "feature/a", hash: "abc", date: "2026-12-28T10:00:00+00:00", message: "First line", author: { uuid: "", name: "Ann Lee" }, email: "ann@example.com" });
    const user = { uuid: "{a}", display_name: "Ann" };
    expect(toBranch({ ...raw, target: { ...raw.target, author: { raw: "x", user } } }).author).toMatchObject({ uuid: "{a}", name: "Ann" });
  });
  it("leaves out pull requests from forks: a branch of the same name there is another branch", () => {
    const side = (name: string, repo: string) => ({ branch: { name }, repository: { full_name: repo } });
    expect(toBranchPr({ id: 4, title: "x", source: side("a", "acme/web"), destination: side("main", "acme/web") })).toMatchObject({ id: 4, source: "a", destination: "main" });
    expect(toBranchPr({ id: 5, title: "x", source: side("a", "ann/web"), destination: side("main", "acme/web") })).toBeNull();
  });
  it("compares with where the PR goes, else the main branch; the main branch with nothing", () => {
    expect(branchBase(list[2], "main", list, [pr("feature/a", "develop")])?.name).toBe("develop");
    expect(branchBase(list[2], "main", list, [])?.name).toBe("main");
    expect(branchBase(list[2], "main", list, [pr("feature/a", "gone")])?.name).toBe("main");
    expect(branchBase(list[0], "main", list, [pr("main", "develop")])).toBeNull();
    expect(branchBase(list[2], "", list, [])).toBeNull();
  });
  it("sorts by time, not by the date's text (time zones), and unstarted branches last", () => {
    const sorted = (sort: Parameters<typeof compareBranches>[0], started: Record<string, string> = {}) => [...list].sort(compareBranches(sort, (x) => started[x.name])).map((x) => x.name);
    expect(sorted("updated")).toEqual(["develop", "feature/a", "main", "fix/b"]);
    expect(sorted("oldest")).toEqual(["fix/b", "main", "feature/a", "develop"]);
    expect(sorted("name")).toEqual(["develop", "feature/a", "fix/b", "main"]);
    expect(sorted("started", { "fix/b": "2026-08-01T00:00:00Z", "feature/a": "2026-12-01T00:00:00Z" })).toEqual(["feature/a", "fix/b", "develop", "main"]);
  });
  it("knows stale and active branches", () => {
    const now = Date.parse("2026-12-29T10:00:00Z");
    expect(list.map((x) => isStaleBranch(x, now))).toEqual([false, false, false, true]);
    expect(list.map((x) => isActiveBranch(x, now))).toEqual([true, true, true, false]);
  });
  it("puts a branch's slashes in one path part", () => {
    expect(paths.branch("acme", "web", "feature/WEB-1 x")).toBe("/2.0/repositories/acme/web/refs/branches/feature%2FWEB-1%20x");
    expect(paths.commitConflicts("acme", "web", "aaa", "bbb")).toBe("/2.0/repositories/acme/web/file-conflicts/acme/web:aaa%0Dbbb");
  });
});
