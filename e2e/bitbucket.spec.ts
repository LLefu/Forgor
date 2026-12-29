import { test, expect, type Page } from "@playwright/test";
import { enablePlugin } from "./plugins";

// The browser build talks to a fake Bitbucket (src/platform/bitbucket.ts). Workspaces acme and side-projects;
// open PRs: website #42 and blog #7 (mine), mobile-app #17 and #18 (draft, already approved by me, so never listed) to review;
// website #43 (someone else's) and #40 (merged) must never show. The token "wrong" is rejected.

async function connect(page: Page) {
  await enablePlugin(page, "bitbucket");
  await page.getByTestId("bitbucket-connect").click();
  const dialog = page.getByTestId("bitbucket-connect-dialog");
  await dialog.getByLabel("Email").fill("demo@example.com");
  await dialog.getByLabel("API token").fill("wrong");
  await dialog.getByTestId("bitbucket-connect-submit").click();
  await expect(dialog.getByTestId("bitbucket-connect-error")).toContainText("didn't accept");
  await dialog.getByLabel("API token").fill("secret-token");
  await dialog.getByTestId("bitbucket-connect-submit").click();
  await expect(page.getByTestId("bitbucket-account")).toContainText("Demo User");
}

const refs = (page: Page, group: string) => page.getByTestId(group).getByTestId("pr-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-ref")));

async function linkRepo(page: Page, name: string) {
  const section = page.getByTestId("folder-panel").getByTestId("folder-bitbucket");
  await section.getByTestId("bitbucket-link-repo").click();
  await section.getByTestId("bitbucket-repo-picker").getByLabel("Search repositories").fill(name);
  await expect(section.getByTestId("bitbucket-repo-option")).toHaveCount(1);
  await section.getByTestId("bitbucket-repo-option").click();
  await expect(section.getByTestId("bitbucket-repo-chip").filter({ hasText: name })).toBeVisible();
}

test("Bitbucket is off until turned on; then Pull requests sits under Jira in the sidebar", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByTestId("nav-pull-requests")).toHaveCount(0);
  await enablePlugin(page, "jira");
  await connect(page);
  const order = await page.locator('[data-testid="nav-jira"], [data-testid="nav-pull-requests"]').evaluateAll((els) => els.map((e) => e.getAttribute("data-testid")));
  expect(order).toEqual(["nav-jira", "nav-pull-requests"]);
});

test("overview: my open PRs everywhere; review requests from linked repositories, marked differently", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);

  // Nothing linked yet: only mine (Bitbucket lists those per user), and a hint
  await page.getByTestId("nav-pull-requests").click();
  await expect.poll(() => refs(page, "pr-group-mine")).toEqual(["acme/website/42", "side-projects/blog/7"]);
  await expect(page.getByTestId("pr-group-review")).toContainText("No open pull requests from colleagues.");
  await expect(page.getByTestId("pr-page")).toContainText("Pull requests from colleagues come from repositories linked to a folder");

  // Link the app's repository to a folder: its review requests appear (not someone else's, not merged ones)
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Mobile app");
  await linkRepo(page, "Website");
  const section = page.getByTestId("folder-bitbucket");
  await expect.poll(() => section.getByTestId("pr-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-ref")))).toEqual([
    "acme/mobile-app/17",
    "acme/website/42",
  ]);

  await page.getByTestId("nav-pull-requests").click();
  await expect.poll(() => refs(page, "pr-group-review")).toEqual(["acme/mobile-app/17"]); // not #18: I approved it
  await expect.poll(() => refs(page, "pr-group-mine")).toEqual(["acme/website/42", "side-projects/blog/7"]);
  // "Show all PRs" brings back the review request I approved (an approver who merges), marked Approved
  await page.getByTestId("pr-show-all").click();
  await expect.poll(() => refs(page, "pr-group-review")).toEqual(["acme/mobile-app/17", "acme/mobile-app/18"]);
  await expect(page.locator('[data-ref="acme/mobile-app/18"]')).toContainText("Approved");
  await page.getByTestId("pr-show-all").click();
  await expect.poll(() => refs(page, "pr-group-review")).toEqual(["acme/mobile-app/17"]);
  await expect(page.getByTestId("pr-list")).not.toContainText("Cookie banner");
  await expect(page.getByTestId("pr-list")).not.toContainText("Analytics setup");
  const list = page.getByTestId("pr-list");
  const review = list.locator('[data-ref="acme/mobile-app/17"]');
  await expect(review).toHaveAttribute("data-role", "review");
  await expect(review.getByTestId("pr-review-chip")).toHaveText("Review");
  await expect(list.locator('[data-ref="acme/website/42"]').getByTestId("pr-approvals")).toHaveText("1/2");

  // Build status on the rows (summed up: a running build beats a passed one)
  await expect(list.locator('[data-ref="acme/website/42"]').getByTestId("pr-build")).toHaveAttribute("data-build", "running");
  await expect(review.getByTestId("pr-build")).toHaveAttribute("data-build", "failed");

  // The sidebar counts the open pull requests the overview lists, like Jira's: #17, #42 and #7 (not #18: I approved it)
  await expect(page.getByTestId("nav-pull-requests")).toContainText("3");

  // The Review tag opens the PR in Bitbucket (not the panel)
  const popup = page.waitForEvent("popup");
  await review.getByTestId("pr-review-chip").click();
  expect((await popup).url()).toBe("https://bitbucket.org/acme/mobile-app/pull-requests/17");
  await expect(page.getByTestId("pr-detail")).toHaveCount(0);

  // The filter: From colleagues hides mine (and back)
  await page.getByTestId("pr-filter-review").click();
  await expect(page.getByTestId("pr-filter-review")).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("pr-group-mine")).toHaveAttribute("data-shown", "false");
  await expect(page.getByTestId("pr-group-review")).toHaveAttribute("data-shown", "true");
  await page.getByTestId("pr-filter-mine").click();
  await expect(page.getByTestId("pr-group-review")).toHaveAttribute("data-shown", "false");
  await page.getByTestId("pr-filter-all").click();

  // The rail: a project per folder (Acme migration: #17, #42), else per repository (blog: #7); a click shows only its PRs
  const rail = page.getByTestId("pr-rail");
  await expect.poll(() => rail.getByTestId("rail-item").evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))).toEqual(["Acme migration", "Blog"]);
  await expect(rail.getByRole("button", { name: "Acme migration" })).toContainText("2");
  await rail.getByRole("button", { name: "Acme migration" }).click();
  await expect.poll(() => refs(page, "pr-group-mine")).toEqual(["acme/website/42"]);
  await expect.poll(() => refs(page, "pr-group-review")).toEqual(["acme/mobile-app/17"]);
  // A PR opens in this tab; the back arrow returns to the (still filtered) list
  const tabs = await page.getByTestId("tab").count();
  await list.locator('[data-ref="acme/website/42"]').click();
  await expect(page.getByTestId("pr-detail")).toBeVisible();
  await expect(page.getByTestId("tab")).toHaveCount(tabs);
  await page.getByTestId("pr-detail").getByTestId("tab-back").click();
  await expect.poll(() => refs(page, "pr-group-mine")).toEqual(["acme/website/42"]);
  await rail.getByTestId("rail-all").click();
  await expect.poll(() => refs(page, "pr-group-mine")).toEqual(["acme/website/42", "side-projects/blog/7"]);

  await page.getByLabel("Search pull requests").fill("skip");
  await expect.poll(() => refs(page, "pr-group-review")).toEqual(["acme/mobile-app/17"]);
  await expect.poll(() => refs(page, "pr-group-mine")).toEqual([]);
  expect(errors).toEqual([]);
});

test("the PR page: branches, reviewers, builds, the description, the ticket, open in Bitbucket; files and commits tabs", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await enablePlugin(page, "jira");
  await page.getByTestId("jira-connect").click();
  const jira = page.getByTestId("jira-connect-dialog");
  await jira.getByLabel("Jira address").fill("acme");
  await jira.getByLabel("Email").fill("demo@example.com");
  await jira.getByLabel("API token").fill("secret-token");
  await jira.getByTestId("jira-connect-submit").click();
  await expect(page.getByTestId("jira-account")).toContainText("Demo User");
  await connect(page);
  await page.getByTestId("nav-pull-requests").click();
  await page.locator('[data-ref="acme/website/42"]').click();
  const panel = page.getByTestId("pr-detail");
  await expect(panel.getByTestId("pr-title")).toHaveText("WEB-12 Faster hero image on mobile");
  await expect(panel.getByTestId("pr-branches")).toContainText("feature/WEB-12-hero-image");
  await expect(panel.getByTestId("pr-branches")).toContainText("main");
  await expect(panel.getByTestId("pr-state")).toHaveText("Open");
  await expect(panel.getByTestId("pr-reviewers").locator("li")).toHaveCount(2);
  await expect(panel.locator('[data-state="approved"]')).toContainText("Sanne de Vries");
  await expect(panel.locator('[data-state="waiting"]')).toContainText("Joost Bakker");
  await expect(panel.getByTestId("pr-comments")).toContainText("3");
  await expect(panel.getByTestId("pr-tab-files")).toContainText("3");
  await expect(panel.getByTestId("open-in-bitbucket")).toBeVisible();
  await panel.getByTestId("pr-copy-link").click();
  await expect(panel.getByTestId("pr-copy-link")).toHaveAttribute("aria-label", "Copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^https:\/\/bitbucket\.org\/.+\/pull-requests\/\d+$/);
  await expect(panel.getByTestId("pr-builds").locator("li")).toHaveCount(2);
  await expect(panel.getByTestId("pr-builds")).toContainText("Pipeline #311");
  // My own PR: no review buttons
  await expect(panel.getByTestId("pr-approve")).toHaveCount(0);

  // The description is markdown: headings and lists, no markers
  const description = panel.getByTestId("pr-description");
  await expect(description).toContainText("The hero image was loaded at full size");
  await expect(description).toContainText("What changed");
  await expect(description).not.toContainText("##");
  await expect(description.locator("li")).toHaveCount(3);

  // Editing it: formatted text, not markdown signs; markdown is what's saved
  await panel.getByTestId("pr-description-edit").click();
  const editor = panel.getByTestId("pr-description-editor").getByTestId("markdown-editor");
  await expect(editor.locator("h2, h3").first()).toContainText("What changed");
  await expect(editor).not.toContainText("##");
  await expect(editor.locator("li")).toHaveCount(3);
  await expect(editor.locator(".ProseMirror")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Also **faster** now");
  await panel.getByTestId("pr-description-editor-save").click();
  await expect(description.locator("strong")).toHaveText("faster");
  await expect(description).not.toContainText("**");
  await expect(description.locator("li")).toHaveCount(3);

  // The activity: what happened and the comments, a mention shown as a name, a line comment with its file
  const timeline = panel.getByTestId("pr-timeline");
  await expect(timeline.locator('[data-testid="pr-event"][data-kind="opened"]')).toContainText("Demo User");
  await expect(timeline.locator('[data-testid="pr-event"][data-kind="approved"]')).toContainText("Sanne de Vries");
  await expect(timeline.getByTestId("pr-thread")).toHaveCount(2);
  await expect(timeline).toContainText("@Demo User Looks good");
  await expect(timeline).toContainText("src/components/Hero.tsx:12");

  // Files changed: the tree, the diffs, the line comment under its line
  await panel.getByTestId("pr-tab-files").click();
  await expect(panel.getByTestId("pr-tree-file")).toHaveCount(3);
  await expect(panel.getByTestId("pr-file")).toHaveCount(3);
  const hero = panel.locator('[data-testid="pr-file"][data-path="src/components/Hero.tsx"]');
  await expect(hero.locator('[data-kind="add"]')).toHaveCount(6);
  // Code in color, by the file's language (TypeScript/JSX here)
  await expect(hero.locator(".tok-keyword").first()).toHaveText("import");
  await expect(hero.locator(".tok-string").first()).toBeVisible();
  await expect(hero.getByTestId("pr-thread")).toContainText("Could this be eager");

  // Commits: behind the destination, the commits
  await panel.getByTestId("pr-tab-commits").click();
  await expect(panel.getByTestId("pr-behind")).toContainText("3 commits behind");
  await expect(panel.getByTestId("pr-commit")).toHaveCount(2);

  // The ticket opens as Jira's ticket page (in the preview tab, in place of the PR)
  await panel.getByTestId("pr-tab-overview").click();
  await panel.getByTestId("pr-tickets").getByRole("button", { name: "WEB-12" }).click();
  await expect(page.getByTestId("issue-detail").getByTestId("issue-summary")).toHaveText("Homepage hero loads slowly on mobile");
  await expect(page.getByTestId("pr-detail")).toHaveCount(0);
});

test("reviewing a PR: approve, request changes, comment with a mention, reply, resolve, a line comment, reviewers, merge", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Mobile app");
  await page.getByTestId("nav-pull-requests").click();
  await page.locator('[data-ref="acme/mobile-app/17"]').first().click();
  const panel = page.getByTestId("pr-detail");
  await expect(panel.getByTestId("pr-title")).toHaveText("Skip button in onboarding");

  // Approve, take it back, request changes
  await panel.getByTestId("pr-approve").click();
  await expect(panel.getByTestId("pr-approve")).toHaveText("Approved");
  await expect(panel.locator('[data-state="approved"]')).toContainText("Demo User");
  await panel.getByTestId("pr-approve").click();
  await expect(panel.getByTestId("pr-approve")).toHaveText("Approve");
  await panel.getByTestId("pr-request-changes").click();
  await expect(panel.getByTestId("pr-request-changes")).toHaveText("Changes requested");
  await expect(panel.locator('[data-testid="pr-event"][data-kind="changes_requested"]').first()).toContainText("Demo User");

  // A comment with a mention: written as @{account id}, shown as the name
  await panel.getByTestId("pr-comment-open").click();
  const box = panel.getByTestId("pr-comment-box").locator("textarea");
  await box.pressSequentially("@San");
  await page.getByTestId("mention-list").getByRole("option", { name: "Sanne de Vries" }).click();
  await box.pressSequentially("why a skip on every step?");
  await panel.getByTestId("pr-comment-box-save").click();
  await expect(panel.getByTestId("pr-thread").filter({ hasText: "why a skip" })).toContainText("@Sanne de Vries why a skip on every step?");
  const id = await panel.getByTestId("pr-thread").filter({ hasText: "why a skip" }).getAttribute("data-id");
  const thread = panel.locator(`[data-testid="pr-thread"][data-id="${id}"]`);

  // Reply, edit my reply, resolve the thread (it folds), reopen
  await thread.getByTestId("pr-comment-reply").first().click();
  await thread.getByTestId("pr-reply-box").locator("textarea").fill("Never mind, found it.");
  await thread.getByTestId("pr-reply-box-save").click();
  await expect(thread.getByTestId("pr-comment")).toHaveCount(2);
  await thread.getByTestId("pr-comment").nth(1).getByTestId("pr-comment-edit").click();
  await thread.getByTestId("pr-comment-edit-box").locator("textarea").fill("Never mind, found it in the design.");
  await thread.getByTestId("pr-comment-edit-box-save").click();
  await expect(thread).toContainText("found it in the design");
  await thread.getByTestId("pr-comment-resolve").click();
  await expect(thread.getByTestId("pr-thread-resolved")).toBeVisible();
  await thread.getByTestId("pr-thread-resolved").click();
  await thread.getByTestId("pr-comment-reopen").click();
  await expect(thread).toHaveAttribute("data-resolved", "false");

  // A comment on a line in Files changed
  await panel.getByTestId("pr-tab-files").click();
  const line = panel.locator('[data-testid="pr-diff-line"][data-kind="add"]').first();
  await line.hover();
  await line.getByTestId("pr-line-comment").click();
  await panel.getByTestId("pr-line-comment-box").locator("textarea").fill("Bump the major too?");
  await panel.getByTestId("pr-line-comment-box-save").click();
  await expect(panel.getByTestId("pr-file").first().getByTestId("pr-thread")).toContainText("Bump the major too?");
  await panel.getByTestId("pr-tab-overview").click();

  // Reviewers: add one, remove one
  await panel.getByTestId("pr-add-reviewer").click();
  await page.getByTestId("pr-reviewer-picker").getByRole("button", { name: /Joost Bakker/ }).click();
  await expect(panel.getByTestId("pr-reviewers")).toContainText("Joost Bakker");
  await expect(panel.locator('[data-testid="pr-event"][data-kind="reviewers"]').first()).toContainText("added Joost Bakker");
  const lisa = panel.getByTestId("pr-reviewers").locator("li", { hasText: "Lisa Jansen" });
  await lisa.hover();
  await lisa.getByTestId("pr-reviewer-remove").click();
  await expect(panel.getByTestId("pr-reviewers")).not.toContainText("Lisa Jansen");

  // Merge: the dialog warns about the requested changes, then it's merged
  await panel.getByTestId("pr-merge").click();
  const dialog = page.getByTestId("pr-merge-dialog");
  await expect(dialog).toContainText("A reviewer requested changes.");
  await dialog.getByLabel("Merge strategy").selectOption("squash");
  await dialog.getByTestId("pr-merge-confirm").click();
  await expect(panel.getByTestId("pr-state")).toHaveText("Merged");
  await expect(panel.getByTestId("pr-actions")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a PR's pipelines: runs with their state, each opening in Bitbucket; stop a running one, run a finished one again", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("nav-pull-requests").click();
  await page.locator('[data-ref="acme/website/42"]').click();
  const panel = page.getByTestId("pr-detail");
  await panel.getByTestId("pr-tab-pipelines").click();
  const run = (n: number) => panel.locator(`[data-testid="pr-pipeline"][data-number="${n}"]`);
  await expect(panel.getByTestId("pr-pipeline")).toHaveCount(2);
  await expect(run(312)).toHaveAttribute("data-state", "running");
  await expect(run(312)).toContainText("pull-requests: **");
  await expect(run(311)).toHaveAttribute("data-state", "passed");
  // Only the runs: their steps and logs are Bitbucket's (a link per run)
  await expect(panel.getByTestId("pr-pipeline-step")).toHaveCount(0);
  await expect(panel.getByTestId("pr-pipeline-log")).toHaveCount(0);
  const popup = page.waitForEvent("popup");
  await run(312).getByTestId("pr-pipeline-open").click();
  expect((await popup).url()).toBe("https://bitbucket.org/acme/website/pipelines/results/312");
  // Stop the running one; run the finished one again
  await run(312).getByTestId("pr-pipeline-stop").click();
  await expect(run(312)).toHaveAttribute("data-state", "stopped");
  await run(311).getByTestId("pr-pipeline-rerun").click();
  await expect(panel.getByTestId("pr-pipeline")).toHaveCount(3);
  await expect(panel.getByTestId("pr-pipeline").first()).toHaveAttribute("data-state", "running");
  await expect(panel.getByTestId("pr-pipeline").first()).toContainText("Manual · Demo User");

  // A PR whose branch has no pipelines
  await page.getByTestId("nav-pull-requests").click();
  await page.locator('[data-ref="side-projects/blog/7"]').first().click();
  await page.getByTestId("pr-detail").getByTestId("pr-tab-pipelines").click();
  await expect(page.getByTestId("pr-pipelines-empty")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the Bitbucket page's Pipelines switch: each repository's newest runs; its PR opens", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("nav-pull-requests").click();
  await page.getByTestId("pr-view-pipelines").click();
  const website = page.locator('[data-testid="pipelines-repo"][data-repo="acme/website"]');
  await expect(website.getByTestId("pr-pipeline")).toHaveCount(2);
  await expect(website.getByTestId("pr-pipeline").first()).toHaveAttribute("data-state", "running");
  await expect(page.getByTestId("pr-page")).toContainText("1 running");
  await expect(website.locator('[data-testid="pr-pipeline"][data-number="312"]').getByTestId("pr-pipeline-stop")).toBeVisible();
  await expect(website.locator('[data-testid="pr-pipeline"][data-number="311"]').getByTestId("pr-pipeline-rerun")).toBeVisible();
  // The run's pull request opens its page; the switch is remembered
  await website.locator('[data-testid="pr-pipeline"][data-number="312"]').getByTestId("pipeline-pr").click();
  await expect(page.getByTestId("pr-detail")).toBeVisible();
  await page.getByTestId("nav-pull-requests").click();
  await expect(page.getByTestId("pr-view-pipelines")).toHaveAttribute("aria-checked", "true");
  await page.getByTestId("pr-view-prs").click();
  await expect(page.getByTestId("pr-list")).toBeVisible();
  expect(errors).toEqual([]);
});

test("the Bitbucket page's Branches switch: the latest three per project, a project's all; conflicts, filters, sorting", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Mobile app");
  await page.getByTestId("nav-pull-requests").click();
  await page.getByTestId("pr-view-branches").click();
  const names = (repo: string) => page.locator(`[data-testid="branches-repo"][data-repo="${repo}"]`).getByTestId("branch-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-branch")));
  const row = (name: string) => page.locator(`[data-testid="branch-row"][data-branch="${name}"]`);
  const shot = async (name: string) => {
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  };

  // Every project: the latest three of each (the linked repositories and those of my open PRs)
  await expect.poll(() => names("acme/website")).toEqual(["feature/WEB-12-hero-image", "main", "feature/WEB-9"]);
  await expect.poll(() => names("acme/mobile-app")).toEqual(["feature/app-38-skip", "develop", "chore/rn-079"]);
  await expect(row("feature/WEB-9").getByTestId("branch-conflicts")).toHaveAttribute("aria-label", "2 conflicts");
  await expect(row("feature/WEB-9").getByTestId("branch-standing")).toHaveText("58");
  await expect(row("feature/WEB-12-hero-image").getByTestId("branch-conflicts")).toHaveCount(0);
  await expect(row("feature/WEB-12-hero-image").getByTestId("branch-commit")).toHaveText("Address review comments");
  await expect(row("feature/WEB-12-hero-image").getByTestId("branch-pipeline")).toHaveAttribute("data-state", "running");
  await shot("branches-all");
  // A narrow page: every row still fits, its name readable
  const wide = page.viewportSize()!;
  await page.setViewportSize({ width: 1060, height: wide.height });
  await expect.poll(() => page.getByTestId("branch-row").evaluateAll((rows) => rows.filter((r) => r.scrollWidth > r.clientWidth || r.querySelector('[data-testid="branch-name"]')!.clientWidth < 30).map((r) => r.getAttribute("data-branch")))).toEqual([]);
  await shot("branches-narrow");
  await page.setViewportSize(wide);

  // One project: all its active branches, older ones behind a button
  await page.locator('[data-repo="acme/website"]').getByTestId("branches-more").click();
  await expect(page.locator('[data-testid="branches-repo"]')).toHaveCount(1);
  await expect.poll(() => names("acme/website")).toEqual(["feature/WEB-12-hero-image", "main", "feature/WEB-9", "feature/web-20-newsletter", "fix/footer"]);
  await expect(row("fix/footer").getByTestId("branch-in-base")).toHaveText("In main");
  await page.getByTestId("branches-more").click();
  await expect(row("experiment/old-navigation").getByTestId("branch-standing")).toHaveText("14100+");
  await shot("branches-project");

  // Sorting: by when a branch started (the branches without commits of their own last), oldest update, name
  await page.getByTestId("branch-sort").selectOption("started");
  await expect.poll(() => names("acme/website")).toEqual(["feature/WEB-9", "feature/web-20-newsletter", "feature/WEB-12-hero-image", "experiment/old-navigation", "main", "fix/footer"]);
  await expect(row("feature/WEB-9").getByTestId("branch-date")).toHaveText("started 6 days ago");
  await page.getByTestId("branch-sort").selectOption("oldest");
  await expect.poll(async () => (await names("acme/website"))[0]).toBe("experiment/old-navigation");
  await page.getByTestId("branch-sort").selectOption("updated");

  // Filters and search
  await page.getByTestId("branch-filter-mine").click();
  await expect.poll(() => names("acme/website")).toEqual(["feature/WEB-12-hero-image", "feature/web-20-newsletter", "fix/footer"]);
  await page.getByTestId("branch-filter-no-pr").click();
  await expect.poll(() => names("acme/website")).toEqual(["feature/web-20-newsletter", "fix/footer", "experiment/old-navigation"]);
  await page.getByTestId("branch-filter-stale").click();
  await expect.poll(() => names("acme/website")).toEqual(["fix/footer", "experiment/old-navigation"]);
  await page.getByTestId("branch-filter-all").click();
  await page.getByLabel("Search branches").fill("mega menu");
  await expect.poll(() => names("acme/website")).toEqual(["experiment/old-navigation"]);
  await page.getByLabel("Search branches").fill("");

  // Its pull request opens in Forgor
  await row("feature/WEB-12-hero-image").getByTestId("branch-pr").click();
  await expect(page.getByTestId("pr-title")).toHaveText("WEB-12 Faster hero image on mobile");
  expect(errors).toEqual([]);
});

test("deleting a branch: asks first and says what's lost; not the main one, not after a new push, a token without the right says so", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Mobile app");
  await linkRepo(page, "Website");
  await page.getByTestId("folder-bitbucket").getByRole("button", { name: /view all/i }).click();
  await page.getByTestId("pr-view-branches").click();
  const row = (name: string, repo = "acme/website") => page.locator(`[data-repo="${repo}"] [data-testid="branch-row"][data-branch="${name}"]`);
  const dialog = page.getByTestId("confirm-dialog");
  const remove = async (name: string, repo?: string) => {
    await row(name, repo).hover();
    await row(name, repo).getByTestId("branch-delete").click();
  };
  await row("main").hover();
  await expect(row("main").getByTestId("branch-copy")).toBeVisible();
  await expect(row("main").getByTestId("branch-delete")).toHaveCount(0);

  // An open pull request and commits of its own: both said; Cancel keeps it
  await remove("feature/WEB-9");
  await expect(dialog).toContainText("It has 5 commits that aren't in main");
  await expect(dialog).toContainText("Pull request #43 is still open");
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/branches-delete.png` });
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(row("feature/WEB-9")).toBeVisible();

  // Pushed to since the list was read: not deleted
  await page.evaluate(() => (window as unknown as { __wn: { fakeBitbucket: { push(repo: string, name: string): void } } }).__wn.fakeBitbucket.push("acme/website", "feature/web-20-newsletter"));
  await remove("feature/web-20-newsletter");
  await dialog.getByTestId("choice-ok").click();
  await expect(page.getByText("someone pushed to it in the meantime")).toBeVisible();
  await expect(row("feature/web-20-newsletter")).toBeVisible();

  // Everything in main: gone after the confirmation
  await remove("fix/footer");
  await expect(dialog).toContainText("Everything on it is in main.");
  await dialog.getByTestId("choice-ok").click();
  await expect(row("fix/footer")).toHaveCount(0);

  // A token without write access to repositories
  await remove("develop", "acme/mobile-app");
  await expect(dialog).toContainText("2 open pull requests go into this branch");
  await dialog.getByTestId("choice-ok").click();
  await expect(page.getByText("write:repository:bitbucket")).toBeVisible();
  await expect(row("develop", "acme/mobile-app")).toBeVisible();
});

test("a PR with merge conflicts says so and can't be merged", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Mobile app");
  await page.evaluate(() => (window as unknown as { __wn: { fakeBitbucket: { conflict(ref: string, path: string): void } } }).__wn.fakeBitbucket.conflict("acme/mobile-app/17", "src/onboarding/Skip.tsx"));
  await page.getByTestId("nav-pull-requests").click();
  await page.locator('[data-ref="acme/mobile-app/17"]').first().click();
  const panel = page.getByTestId("pr-detail");
  // Only the merge preview reports it (the PR's own diffstat is a topic diff, like the real one).
  await expect(panel.getByTestId("pr-conflicts")).toContainText("This pull request has merge conflicts and can't be merged");
  await expect(panel.getByTestId("pr-conflicts")).toContainText("src/onboarding/Skip.tsx");
  await expect(panel.getByTestId("pr-merge")).toBeDisabled();
});

test("a second account (another email) adds its own workspaces; each repository is read with the account that linked it", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("bitbucket-connect").click();
  const dialog = page.getByTestId("bitbucket-connect-dialog");
  await dialog.getByLabel("Email").fill("me@bigclient.com");
  await dialog.getByLabel("API token").fill("other-token");
  await dialog.getByTestId("bitbucket-connect-submit").click();
  await expect(page.getByTestId("bitbucket-account-row")).toHaveCount(2);
  await expect(page.getByTestId("bitbucket-account-row").nth(1)).toContainText("Demo Client");

  // The client's repository is only visible to the second account; linking it there gives its review request.
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Client portal");
  await linkRepo(page, "Mobile app");
  await expect.poll(() => page.getByTestId("folder-bitbucket").getByTestId("pr-row").evaluateAll((rows) => rows.map((r) => r.getAttribute("data-ref")))).toEqual([
    "bigclient/portal/5",
    "acme/mobile-app/17",
  ]);

  await page.getByTestId("nav-pull-requests").click();
  await expect.poll(() => refs(page, "pr-group-review")).toEqual(["bigclient/portal/5", "acme/mobile-app/17"]);
  await page.getByTestId("pr-group-review").locator('[data-ref="bigclient/portal/5"]').click();
  await expect(page.getByTestId("pr-title")).toHaveText("Client portal: new login page");
  await expect(page.getByTestId("pr-reviewers")).toContainText("Demo Client (you)");

  // Without the second account its repository can't be read: the first account's still are.
  await page.getByTestId("nav-plugins").click();
  await page.getByTestId("plugin-card-bitbucket").click();
  await page.getByTestId("bitbucket-account-row").nth(1).getByTestId("bitbucket-disconnect").click();
  await page.getByRole("button", { name: "Disconnect" }).last().click();
  await expect(page.getByTestId("bitbucket-account-row")).toHaveCount(1);
  await page.getByTestId("nav-pull-requests").click();
  await expect(page.getByTestId("pr-list")).not.toContainText("new login page");
});

test("a PR's Refresh also brings new comments; its bar stays at the top while scrolling", async ({ page }) => {
  await page.goto("/");
  await connect(page);
  await page.getByTestId("tree-folder-Acme migration").locator("span.truncate").click();
  await linkRepo(page, "Mobile app");
  await page.getByTestId("nav-pull-requests").click();
  await page.locator('[data-ref="acme/mobile-app/17"]').first().click();
  const panel = page.getByTestId("pr-detail");
  await expect(panel.getByTestId("pr-title")).toHaveText("Skip button in onboarding");
  await expect(panel.getByTestId("pr-timeline")).toBeVisible();

  // A comment made on Bitbucket since (the PR itself looks unchanged): Refresh shows it
  await page.evaluate(() => (window as unknown as { __wn: { fakeBitbucket: { comment(r: string, t: string): void } } }).__wn.fakeBitbucket.comment("acme/mobile-app/17", "Left a note on the copy"));
  await panel.getByTestId("pr-refresh").click();
  await expect(panel.getByTestId("pr-timeline")).toContainText("Left a note on the copy");

  await page.setViewportSize({ width: 1100, height: 420 });
  const bar = page.getByTestId("pr-bar");
  const top = (await bar.boundingBox())!.y;
  await panel.getByTestId("pr-timeline").hover();
  await page.mouse.wheel(0, 2000);
  await expect.poll(async () => (await panel.getByTestId("pr-title").boundingBox())?.y ?? -1).toBeLessThan(top);
  expect(Math.abs((await bar.boundingBox())!.y - top)).toBeLessThan(2);
});
