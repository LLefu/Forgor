import type { OverviewAssign, OverviewRow } from "@/plugins/types";
import { listFolders, setFolderBitbucketRepos } from "@/data/notes";
import { sameRepo, type BitbucketRepoRef } from "@/lib/bitbucket";
import { openPullRequests } from "./items";

/**
 * The Overview's "→ client" for a pull request without one (2.1.1): links
 * its repository to the folder (as the folder panel's Bitbucket section
 * does), so every pull request there goes in it.
 */
export function bitbucketAssign(row: OverviewRow): OverviewAssign | null {
  if (row.todo) return null;
  const [workspace, slug] = row.id.split("/");
  if (!workspace || !slug) return null;
  return {
    what: `pull requests in ${slug}`,
    hints: [slug],
    async assign(folderId) {
      const found = await openPullRequests(true);
      const pr = found?.prs.find((p) => p.repo.workspace === workspace && p.repo.slug === slug);
      const repo: BitbucketRepoRef = { workspace, slug, name: pr?.repo.name ?? slug, ...(pr?.me ? { account: pr.me } : {}) };
      const folder = (await listFolders()).find((f) => f.id === folderId);
      const before = folder?.bitbucketRepos ?? [];
      await setFolderBitbucketRepos(folderId, [...before.filter((r) => !sameRepo(r, repo)), repo]);
      return () => setFolderBitbucketRepos(folderId, before);
    },
  };
}
