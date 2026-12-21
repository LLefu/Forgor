# Forgor

*Because you will forgor.* A desktop app (Windows + macOS) for work todos and notes.

- **Notes** are plain `.md` files in a folder you choose. Every folder is a project.
- **Todos** have due date and time, start date, priority, status, subtasks, checklist, recurrence and estimate.
- Todos and notes link **many-to-many**. Type `- [ ] something` in a note and it becomes a real todo.
- **Views:** Overview (all open work, what waits on you, the work log, a page per client), Todos, folder/project pages, Trash, plus what plugins add (Jira, Pull requests, Slack, Gmail, Google Calendar, T3 Code, Hubspot…). Every view opens in a tab; tabs split side by side or go into a window of their own (a second monitor).
- **Version history** for notes, with a diff and restore.
- **Search** (`Ctrl/⌘+Shift+F`, a popup over whatever is open): sidebar pages, notes (full text), folders, todos and the plugins' items (tickets, pull requests, mail…); the best match is highlighted and completed as you type (Enter opens it), with one-click filters per kind, a folder and "open only".
- **Meeting recordings** (optional, off by default): records your microphone and the computer's sound (the other people in a call), then writes a transcript and a summary into a note. Speech recognition and summaries run on your computer; nothing is uploaded.

Everything is local: notes in your folder, todos and the search index in a SQLite database in the app-data folder. Your data is never sent anywhere. The only network requests are the update check against GitHub and, if you turn on meeting recordings, the one-time model download from Hugging Face.

## Using it

| Where | How |
| --- | --- |
| Explorer | Right-click for new note/folder/todo, rename, reveal in Explorer/Finder, trash, color and icon (an image or a website's own icon). Drag to move. Click a folder to open its project page. |
| Notes editor | `/` for blocks (headings, tables, code, images…). `@` links a note, todo or folder (autocomplete; click to open). `- [ ] text` creates a linked todo. Paste or drop images/files to attach them (saved in `_attachments/` next to the note). |
| Todos | Click a todo to open its detail panel. The 📄 count shows linked notes (hover for titles). |
| Shortcuts | `Ctrl/⌘+P` quick open · `Ctrl/⌘+Shift+F` search · `Ctrl/⌘+Shift+A` new todo · `Esc` close panel · `Ctrl/⌘+/` all shortcuts (change them under Settings → Shortcuts) |
| Closing | Closing the window hides it to the tray/menu bar, so notifications and background checks keep running. Quit from the tray icon menu. |

Completed todos move to the Trash after 7 days (configurable in Settings); restore them from there.

**Meeting recordings:** enable them under **Plugins** (the puzzle icon at the bottom of the sidebar), click the card and **Download models** (about 5.3 GB, once; the language model is shared with the writing tools). Then start a recording from **Meetings** in the sidebar or the tray icon (which turns red while recording; right-click → Stop recording). When you stop, Forgor asks for a name and folder; the transcript and summary appear in the note a minute or two later and the audio is deleted. Recordings without a folder only show under Meetings; assign a folder there and the note appears in the explorer like any other. Dutch and English are both recognized, also mixed. Use headphones for the cleanest transcript; without them your microphone also picks up the others (Forgor filters most of that out). The models: [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) (speech, via [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)) and [Gemma 4 E4B](https://huggingface.co/google/gemma-4-E4B-it) (summaries, via [llama.cpp](https://github.com/ggml-org/llama.cpp)). You can delete them in Settings → AI models at any time.

**AI chat:** enable it under **Plugins** and download its two models (the language model above, shared, plus the 334 MB [EmbeddingGemma 300M](https://huggingface.co/google/embeddinggemma-300m) search model). Then ask in **Chat** (⌘J / Ctrl+J) things like "what did we decide about the hosting?" or "do I have todos for this week?". Forgor first finds the relevant note sections, todos and (with the Jira and Bitbucket plugins) tickets and pull requests, by words and by meaning, so "cloud" also finds "hosting"; the language model then answers from those only, with numbered links to where it found it. Type @ to attach a note, todo, ticket or pull request. Everything runs on your computer. Answers take a few seconds (about 10 s on an M4).

**Slack Forgor:** enable it under **Plugins** and sign in: Slack's own web client in a tab, kept running in the background, with Slack's notifications as Forgor notifications, the unread count in the sidebar, and huddles in their own window. It's slack.com in a webview, so it talks to Slack like your browser would; Forgor only reads the counts and notifications from it. Optionally (the plugin's settings, off by default), messages you save or move to Slack's To-dos become Forgor todos, ticked off on both sides; Forgor never posts in Slack.

**Gmail Forgor:** enable it under **Plugins**: Gmail's own web app in a tab, in Forgor's colors. Connect your (company Workspace) Google account in the plugin's settings and new mail in your Primary inbox becomes a Forgor notification and an item, gone again once you archive or delete it. Forgor reads that through the Gmail API, only the sender, subject and preview; the mail itself stays in Gmail's page. Optionally (off by default), threads you star or label become Forgor todos; ticking one off takes the star or label off, the only change Forgor ever makes in Gmail.

**Google Calendar:** enable it under **Plugins**: Google Calendar's own web app in a tab, and Google Meet calls in a Forgor tab (highlighted while you're in the call; leaving the call closes it). A meeting bar at the bottom of the sidebar shows your next meeting today and how long until it starts, red with a Join button once it has started; click it for today's meetings. A reminder comes before each meeting you're going to (when: the plugin's Remind me setting). It uses the same Google accounts as Gmail Forgor and reads only today's meetings (times, titles, Meet links), read-only.

**Hubspot:** enable it under **Plugins** and pick the folder your HubSpot projects are in, then link projects to your folders from the folder panel. It gives each a Sandbox, Accept and Prod environment, runs their npm scripts (dev server, watch, upload, deploy) for the environment picked in terminals you can type in, and shows HubSpot and the sites in a tab with one click between the live site, the local dev server (hslocal.net:3000, React projects) and the editor.

**Updates:** Forgor checks GitHub for a new version shortly after it starts and every 6 hours. When there is one, an "Update to x.y.z" button appears in the sidebar. Nothing is installed until you click **Install update** (Settings → Updates). Your notes and todos are untouched by updates.

**Notes and other editors:** you can edit the `.md` files in VS Code or anywhere else, and the app picks up changes automatically. A `- [ ]` line only becomes a linked todo once the note is edited in the app. Each file gets a small frontmatter block (`id`, `created`) so links survive renames.

## Development

Requirements: Node 22+, Rust (stable), CMake (builds llama.cpp; `brew install cmake` / `winget install Kitware.CMake`), and on Windows the Visual Studio C++ Build Tools plus LLVM (`winget install LLVM.LLVM`, then set `LIBCLANG_PATH=C:\Program Files\LLVM\bin`; llama.cpp's Rust bindings need libclang). The CMake that ships with the Build Tools works too (`…\BuildTools\Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin`). See [Tauri prerequisites](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run tauri dev     # desktop app with hot reload
npm run dev           # browser-only version (in-memory demo data, no files)
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit + integration tests (Vitest; data layer against real SQLite via sql.js) |
| `npm run e2e` | End-to-end UI tests (Playwright, browser build) |
| `npm run typecheck` / `npm run lint` | TypeScript / ESLint |
| `npm run tauri build` | Build installers for the current OS into `src-tauri/target/release/bundle/` |

The npm scripts call Node entry files directly (`node node_modules/...`) because the `&` in this folder's name breaks Windows `.cmd` shims. For the same reason the `.msi` bundler (WiX) fails locally, so build the NSIS installer with `npm run tauri build -- --bundles nsis`. CI builds in a normal path and produces both.

### Releases and updates (macOS)

```bash
npm run release 0.2.0
```

This bumps the version in `package.json`, `tauri.conf.json` and `Cargo.toml`, commits, tags `v0.2.0` and pushes. The **Release** workflow then:

1. creates a draft GitHub release,
2. builds and signs an Apple Silicon macOS `.dmg` into it (no Intel build; Windows is left out of the pipelines for now, build it by hand),
3. publishes the release together with `latest.json`, the file installed apps check.

About 15 minutes later every installed copy shows "Update to 0.2.0".

One-time setup:
- The repo must be **public**, because the updater downloads `releases/latest/download/latest.json` without logging in.
- Add the repository secret **`TAURI_SIGNING_PRIVATE_KEY`** (GitHub → Settings → Secrets and variables → Actions) with the contents of `~/.tauri/forgor.key`.

**Back up `~/.tauri/forgor.key`**, and never commit it. Installed apps only accept updates signed with this key (its public half is in `tauri.conf.json`). If it's lost, existing installs can no longer update themselves: you'd generate a new key, and everyone reinstalls manually once.

The macOS app is unsigned: right-click → Open the first time.

### Architecture

```
src/
  platform/   SqlDriver + VaultFs interfaces; Tauri (real disk + SQLite) and memory (sql.js) implementations
  data/       services on top of the platform: notes/folders indexer, todos, search, trash, versions
  lib/        pure logic (dates, recurrence, frontmatter, inline todos, wiki links, paths), unit tested
  features/   UI: explorer, editor (Milkdown), todos, search, history, settings, folder
  app/        boot, store (Zustand), queries (TanStack Query), shell, sidebar
src-tauri/    Rust: plugins, tray, window behaviour
  src/meetings/  meeting recordings: audio capture (cpal), models (download/delete), transcription + summary
```

The UI never talks to Tauri or the disk directly, only to `src/data`, which only uses the two platform interfaces. Adding cloud sync later (e.g. Supabase) means adding another platform implementation.

### Licence

Forgor is licensed under the GNU General Public License v3.0 (`LICENSE`). The Browser plugin's ad blocker uses AdGuard's [SafariConverterLib](https://github.com/AdguardTeam/SafariConverterLib), [Scriptlets](https://github.com/AdguardTeam/Scriptlets) and [ExtendedCss](https://github.com/AdguardTeam/ExtendedCss) (GPL-3.0) and downloads AdGuard's filter lists. The Crinkle game's battle animations are Pokémon Showdown's (MIT / CC0), drawn with Forgor's own pixel-art pictures; notices in `src/plugins/creatures/battle/anims/LICENSE.md`.
