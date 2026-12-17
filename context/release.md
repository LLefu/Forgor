# Updates and releases

Pull when releasing, the updater, CHANGELOG, or CI release builds.

## Updates / releases

- Updater: `tauri-plugin-updater` against `https://github.com/LLefu/Forgor/releases/latest/download/latest.json`; pubkey in `tauri.conf.json`. The private key lives at `~/.tauri/forgor.key` (never in the repo) and in the GitHub secret `TAURI_SIGNING_PRIVATE_KEY`.
- UI state is in `src/app/updates.ts` (background check 5s after start, then every 6h; installing always needs a user click). Tauri calls are in `src/platform/updates.ts`.
- CHANGELOG.md is the single source for the in-app version history, GitHub release notes and latest.json notes. Add entries under `## Unreleased`; `npm run release` renames it and refuses to run when it is empty.
- Hidden entries (Dec 2026, the user's ask, for Crinkle's launch): lines between `<!-- hidden -->` and `<!-- /hidden -->` stay in CHANGELOG.md but are left out of the in-app version history (`lib/changelog.ts` `withoutHidden`), the GitHub release notes and latest.json (`scripts/changelog-section.mjs`). Take the markers out to announce them.
- Release: `npm run release X.Y.Z` → tag → `.github/workflows/release.yml` (draft → build both OSes → publish).
- **Before tagging, Build check on develop must be green** (Dec 2026): it's the only check that compiles Windows before a release (CI on main is Linux tests only). 2.3.0 was first tagged with Build check red on Windows and its release failed. An unpublished draft is redone under the same version: `gh release delete vX.Y.Z --yes --cleanup-tag`, `git tag -d vX.Y.Z`, fast-forward main to the fix, `git tag vX.Y.Z`, `git push origin main vX.Y.Z`. Never move a published version's tag: installed apps already have it; release the next patch.
- Changelog groups: Added, Changed, **Performance fixes** (the user's ask, Dec 2026: speed, memory and background work get a group of their own, before Fixed), Fixed. Audit or clean-up work that makes Forgor faster or lighter goes in the changelog too: 2.3.0's audit fixes were left out and only added once the release was building. The GitHub release text can be fixed after publishing (`gh release edit --notes-file`, notes from `scripts/changelog-section.mjs`); the in-app history and latest.json keep what was tagged.
- Release build speed: macOS releases are Apple Silicon only (no Intel Macs in use), `lto = "thin"` with default codegen units, and `.github/workflows/warm-cache.yml` builds on main (daily + on Cargo changes) so tag runs restore compiled dependencies (a tag's run can only use its own or main's caches; every release used to start cold, 30+ min on macOS). Keep its toolchain/cache steps, `shared-key` and build args in step with release.yml.
- Local signed build: set `TAURI_SIGNING_PRIVATE_KEY="$(cat ~/.tauri/forgor.key)"` (the `_PATH` variant is not picked up). To test updates locally, pass `--config` with a localhost endpoint + `dangerousInsecureTransportProtocol: true`. Never ship that build.
