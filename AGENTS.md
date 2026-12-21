# Forgor: notes for AI assistants

Tauri 2 desktop app (Windows + macOS), React 19 + TypeScript + Vite, Tailwind v4. See README for features and architecture.

This file is the **router**: it is always loaded. It holds the commands, the rules that apply to every change, and a table of which file in `context/` to pull for what. `CLAUDE.md` only imports this file.

## How this knowledge base works

- **`AGENTS.md` (this file):** always in context. Keep it short: commands, always-on rules, the routing table.
- **`context/`:** the detail, one file per area, `context/plugins/` one per built-in plugin. Pull a file when the table below says so, before you change that area. Don't load them all.
- **Ground claims.** When a `context/` file covers a topic, follow it over your own assumptions. A reference like "see Overview" or "see Slack Forgor" means that area's file.
- **Keep it true.** A change to behaviour updates the matching `context/` file in the same commit (what it does, why, the user's decisions, what was tried and dropped, with the month). A new area gets its own file and a row in the table. Prefer a small precise edit over a rewrite. Decisions are written as the user's ("the user's choice", "Joa's ask") with the date.

## Commands
- `npm test`: Vitest (unit + data-layer integration against sql.js). `npm run e2e`: Playwright against the browser build (port 1430); it first builds a project from the plugin template (`scripts/plugin-template.mjs`).
- `npm run typecheck`, `npm run lint`, `npm run build`.
- `npm run tauri dev` / `npm run tauri build`: needs cargo on PATH (`/c/Users/tommy/.cargo/bin` in Git Bash on Windows, `~/.cargo/bin` on macOS via `. ~/.cargo/env`).
- `npm run tauri dev` merges `src-tauri/tauri.dev.conf.json` (via `scripts/tauri.mjs`): identifier `com.llefu.forgor.dev`, so dev has its own database/settings, runs next to an installed Forgor, and starts on `dev-vault/` in the repo (gitignored; `__DEV_VAULT__` in vite.config.ts, only set by `vite serve`).
- `E2E_PORT=<port> npm run e2e -- <spec>` runs e2e on another port, so several checkouts (worktrees) can run at once.

## Always-on rules

- **Ask first:** anything more than a bug fix (a new feature, a changed behaviour, a new dependency) is proposed to the user and confirmed before building. Commit, push or merge only when asked.
- The folder name contains `&`, which breaks Windows `.cmd` shims (`npx`, `node_modules/.bin`). npm scripts call `node node_modules/<pkg>/<entry>` directly; do the same for new tools.
- `src/platform` holds the only code that may touch Tauri APIs. Import `isTauri` from `platform/env.ts` and load Tauri modules dynamically so the browser build works.
- **Full-text search is FTS4**, not FTS5 (sql.js has no FTS5).
- **No `window.confirm/alert/prompt`** (unsupported in the macOS webview; lint forbids them): `confirmDialog()` from `components/ConfirmDialog.tsx`. **No native `<input type=date|time>`**: `DatePicker` / `TimePicker`.
- **Failures are never silent:** unhandled promise rejections show an error toast (`showError()`); service errors go through `lib/serviceError.ts` (`context/plugins.md`).
- **Look:** use the shared pieces (`popup`, `panel-card`, `Segmented`, `PageHeader`/`Section`, `SwatchGrid`, `FolderLabel`/`FolderGlyph`); sentence-case labels, never uppercase (`context/ui.md`).
- **Every keyboard shortcut** goes in the registry (`app/shortcuts.ts`) and is shown with `useShortcutLabel(id)`, never hard-coded (`context/shortcuts.md`).
- **Several pages can be on screen at once** (split views, windows of their own): global listeners use `onAllWindows`, components `useOwnerWindow()`, portals `usePortalContainer()`; anything on `window` must check it's the focused page (`context/tabs-and-windows.md`).
- **Plugins:** core files never import from a plugin folder. Every plugin API change updates four places in the same commit (`index.d.ts`, the template's `AGENTS.md.tpl`, `packages/plugin-api/README.md`, CHANGELOG) and runs `node scripts/plugin-template.mjs`; ask the user which version a release gets before writing "Since". A built-in plugin that changes gets a version bump, recorded in the version list in `context/plugins.md`.
- **Child webviews** (`context/webviews.md`): never call a webview's `url()` (`windows::url_of`); reach a WKWebView through `windows::with_webview`, never `.with_webview` (Tauri's leaks a retain each call); look windows up with `get_window`, never `get_webview_window` (nothing once a child webview is in it); close with `windows::close_webview`, never `.close()`; anything a page opens outside goes through `app_links::elsewhere` / `outside::open_outside`, never `opener().open_url`; every builder adds the page-dialog script and `page_dialogs::attach`; only the HubSpot and Browser tabs get `.devtools(true)`.
- **Security** (`context/security.md`): never add `fs:default`, `sql:allow-load` or `opener:allow-open-path` back; never use SQLite `ATTACH` / `VACUUM INTO`; plugins share the main page, so commands that reach secrets, files or other sites are narrow and Rust-only. Release builds never set `panic = "abort"` (`context/desktop.md`).
- **Secrets never go in the repo** (it's public): the Gmail OAuth client, Exact's company IDs, the game's name and API address are compiled in from `~/.tauri/*` or GitHub secrets. Never read or print `~/.tauri/forgor-game.json`, tokens, cookies or `dev-secrets.json`.
- **Crinkle** (`context/plugins/crinkle.md`): the game's code lives in its own repo (LLefu/crinkle) and runs here as a signed bundle; change the game there, never here. Never put the original game's names, data, art or region names in this repo; visible text uses `name.ts`, never the name. It's self-contained: never exposed through the plugin API.
- **Don't launch a bundled build** (its own WebKit store is signed out everywhere) without the user's OK, and never quit the installed Forgor or the running T3 server.

## Context map (when to pull what)

| File | Pull when… |
| --- | --- |
| `context/ai.md` | touching the shared AI models, the AI activity list, plugins' language model, or the chat plugin |
| `context/data.md` | touching the database schema, search, todos/subtasks/trash, todo sources, demo data, or TanStack query timing (app focus, refetching) |
| `context/desktop.md` | touching the macOS menu, the title bar or window dragging, Cargo release profiles, or debugging the real desktop window |
| `context/editor.md` | touching the note editor, inline todos, "@" links, editor blocks (highlight, toggles, underline, caret), media/images/covers, plugins' editor additions, or the AI writing tools |
| `context/links.md` | opening web links, middle clicks, link openers, "Open N links", or links shown in plain text |
| `context/navigation.md` | touching the sidebar (collapsed rail, edit mode, order), the explorer tree (react-arborist, drag & drop, order, keys), the search popup, Settings tabs, or old views that were removed (quick menu, Today, Search page, Inbox) |
| `context/overview.md` | touching the Overview page (all work, waiting on you, work log switch, client rail, plugin hooks) |
| `context/plugins.md` | touching the plugin system, the plugin API, the store, plugin versions, items, folder pages, service errors, or notifications |
| `context/release.md` | releasing, the updater, CHANGELOG, or CI release builds |
| `context/security.md` | changing Tauri permissions/capabilities, the fs or asset scope, the CSP, the database setup, secrets, sign-in (OAuth) or anything plugins could reach |
| `context/shortcuts.md` | adding or changing any keyboard shortcut, or anything that listens for keys |
| `context/tabs-and-windows.md` | touching the tab bar, split views, tab drags, tab groups, pinned tabs, page history, folds/scroll memory, or extra windows |
| `context/ui.md` | building or restyling any UI: the look, popups, colors, themes, folder colors/icons, dialogs, tooltips, date/time pickers, toasts, copy in dark mode |
| `context/webviews.md` | touching any child webview: building, placing, closing, links/pop-ups/downloads from it, page dialogs, swipes, or anything in Rust that calls into WKWebView |
| `context/work-log.md` | touching the work log, what counts as the user's time, or attributing time to folders |
| `context/plugins/bitbucket.md` | touching the Bitbucket plugin (accounts, PRs, pipelines) |
| `context/plugins/browser.md` | touching the Browser plugin or anything in browser_view.rs / browser_page.rs / adblock |
| `context/plugins/crinkle.md` | touching the Crinkle plugin (loading/updating the game bundle, its host), the game's Supabase backend, or anything about the game (its code is in LLefu/crinkle) |
| `context/plugins/exact.md` | touching the Exact plugin or its skill |
| `context/plugins/gmail.md` | touching the Gmail tab, the Gmail API sync, its theme or Gmail todos |
| `context/plugins/google-calendar.md` | touching the Calendar/Meet tabs, the meeting bar, reminders or shared Google accounts |
| `context/plugins/hubspot.md` | touching the Hubspot plugin (projects, environments, scripts, the tab) |
| `context/plugins/jira.md` | touching the Jira plugin (accounts, tickets, boards, project rail) |
| `context/plugins/meetings.md` | touching meeting recording, transcription, speakers or summaries |
| `context/plugins/passwords.md` | touching password fill, passkeys, pass-cli, or the Proton/Keeper panels |
| `context/plugins/slack.md` | touching the Slack tab, its notifications, theme, keys or Slack todos |
| `context/plugins/t3-code.md` | touching the T3 Code tab, its server, pairing, theme or agent activity |
