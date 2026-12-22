# %%NAME%%: a Forgor plugin

Read this before changing anything. It covers what you need to build this plugin, from scratch if necessary, without the Forgor source code.

## What Forgor is

Forgor is a desktop notes and todos app (Tauri: a native window running a web page; React 19, TypeScript, Tailwind v4). Notes are plain markdown files in a folder the user picks. Todos, settings and an index live in a local SQLite database. It runs on macOS and Windows. There's also a browser build for development.

A **plugin** adds things to Forgor: sidebar items (with a count), pages, right-hand panels, a section in a folder's panel, buttons per client on the Overview, keyboard shortcuts, buttons in a note's top bar, settings, desktop notifications and background work. Forgor's own features are built the same way: the built-in plugins Meeting recordings, Writing tools, Jira, Bitbucket, AI chat, T3 Code, Slack Forgor, Gmail Forgor and Exact. Plugins run inside the app's web page, with the same access as the app: the user's notes, todos, settings and the app's UI (see "What the page allows" for the limits). Users install them from a zip file or from the in-app store, then turn them on and off on the Plugins page. Before installing a plugin that Forgor hasn't checked (no check mark in the store, or any zip), Forgor shows a warning that says what plugins can do.

## This project

| Path | What it is |
|---|---|
| `manifest.json` | The plugin's identity: `id`, `name`, `version`, `author`, `description`, optional `minAppVersion`, `requires`, `models` |
| `src/index.tsx` | The plugin: `export default (api) => ({ …contributions })` |
| `src/styles.css` | Its CSS (Tailwind utilities against Forgor's theme) |
| `icon.svg` | The plugin's icon: on its card, in the store, and (through `src/icon.tsx`) in the sidebar and tab. See "Icon" |
| `src/icon.tsx` | `PluginIcon`: `icon.svg` as a React icon in the current text color. Use it wherever the plugin shows its icon |
| `favicon.svg` / `favicon.png` | Optional, add it yourself: the logo of the service the plugin connects to, in its own colors. See "Icon" |
| `types/forgor-plugin-api.d.ts` | **The API's exact types.** Read it when unsure what something takes or returns. Don't edit it |
| `forgor/theme.css` | Forgor's design tokens for Tailwind. Don't edit it |
| `vite.config.ts` | The build. Keep the output format, file names and externals as they are |
| `scripts/zip.mjs` | Packs `dist/` into `<id>-<version>.zip`, raising the version when something changed |

Commands:

```sh
npm install        # once
npm run zip        # build + zip: <id>-<version>.zip, what Forgor installs (new version when something changed)
npm run build      # only build into dist/
npm run typecheck  # TypeScript, against the API types
```

**Trying it:** `npm run zip`, then in Forgor **Plugins → Install from zip**, confirm the warning (every zip gets it), and turn it on. After a change: `npm run zip` again, click the plugin on the Plugins page and use **Update from zip** in its panel, with the newest zip. Settings and stored data stay.

## How Forgor runs a plugin

- `main.js` is **one CommonJS file**. Forgor runs it and calls its default export with the `api` object, once when it loads plugins (at startup, after installing, updating or reloading). Do no work at load time: no fetches, timers or listeners in the factory itself. Put them in `start`.
- `require` only gives the app's own `react`, `react/jsx-runtime` and `react-dom`. They stay external in the build, because a second copy of React breaks hooks. **Everything else must be bundled** (npm packages you `import` get bundled by Vite automatically). There is no Node.js: no `fs`, `path`, `process` or child processes. You get browser APIs (`fetch`, `localStorage`, `crypto.subtle`, …).
- **`fetch`** to other sites only works if they allow cross-origin requests (CORS). Many APIs do; some don't.
- **Disabled means hidden:** the app only shows a plugin's contributions while it's enabled. Disabling stops `start` (its returned cleanup runs) and hides everything. It never deletes the plugin's stored data.
- **Crashes:** a component that throws is caught. The app shows a short notice and an error toast, and the rest keeps working. A factory that throws makes the plugin "couldn't load", shown with the error on its card.
- **Styles:** `styles.css` is added to the page while the plugin is enabled.

## What the page allows

Forgor limits what its page (and so every plugin) can do, so a mistake or a bad plugin can't reach the rest of the computer. Build with these limits in mind; things outside them fail with a "Content Security Policy" or "forbidden path" error in the console:

- **Scripts:** only the app's own and your `main.js`. You can't load scripts from other sites (`<script src="https://…">`, CDNs) or add `<script>` tags. Bundle every library into `main.js` (`import` it; Vite does the rest).
- **CSS and fonts:** your `styles.css` and inline styles work. Stylesheets and web fonts from other sites (Google Fonts, CDNs) don't: use the app's fonts (Inter is already there), or bundle a font into your CSS as a `data:` URL.
- **Network:** `fetch` and WebSockets to `https://` / `wss://` sites (if they allow CORS), and to `http://localhost` / `127.0.0.1` for local services. Plain `http://` to other hosts is blocked.
- **Images, audio, video:** from `https://`, `http://`, `data:` and `blob:` URLs, and the user's attachments.
- **Embeds:** `<iframe>` only with `https://` pages. Forms can't submit to a URL; use `fetch`.
- **Files:** no file system. The notes go through `api.data`; your own data through `api.storage`. Forgor itself can only reach the notes folder and its own plugin files, never the rest of the disk, and it never opens programs or scripts.

## manifest.json

```json
{
  "id": "%%ID%%",
  "name": "%%NAME%%",
  "version": "0.1.0",
  "author": "Your name",
  "description": "One or two sentences: what it does.",
  "minAppVersion": "%%APP_VERSION%%"
}
```

- **`id`** is lowercase letters, digits and dashes, and unique in the store. The built-in plugins' ids (`meetings`, `writing`, `jira`, `bitbucket`, `chat`, `code`, `slack-forgor`, `gmail-forgor`, `exact`) and `forgor` are taken. Never change it after publishing: it's how Forgor recognises the plugin, its updates and its stored data.
- **`version`** is `x.y.z`, starting at `0.1.0`. **Every change (or batch of changes) gets a new zip with a higher version in its name.** `npm run zip` does the patch part itself: when `<id>-<version>.zip` already exists and the build differs from it, it raises the last number in manifest.json (`0.1.0` → `0.1.1`) and writes `<id>-0.1.1.zip`; when nothing changed it writes nothing. Raise the middle number yourself for new features (`0.1.4` → `0.2.0`) and the first number for changes that break something for users (or `1.0.0` when it's ready for everyone), *before* `npm run zip`. Never lower it or reuse one: Forgor and the store tell versions apart by this number, and the store refuses the same or a lower version. Keep the old zips if you like (they're a simple version history; `*.zip` is in .gitignore).
- **`requires`** lists ids of other plugins it needs; they're turned on along with it.
- **`models`** lists the local AI models it uses: `[{ "id": "language", "for": "summaries", "optional": true }]`. The ids are `speech`, `speakers`, `language`, `search` (finds text by meaning). They're shown in the plugin's panel with a download button.

## What a plugin can add (contribution points)

All optional. The exact types are in `PluginDefinition` in `types/forgor-plugin-api.d.ts`.

| Key | What |
|---|---|
| `icon` | Component for its card (lucide-react icons work: `import { X } from "lucide-react"`) |
| `settings` | Component shown in its panel on the Plugins page. Stack `api.ui.Setting` blocks; the panel is narrow (~400 px) |
| `sidebar` | Component rendered in the sidebar below Todos. Use `api.ui.NavItem`; its `count` shows a number on the right (like Jira's open tickets), `alert` makes it red. Only count what needs the user's attention. When the user collapses the sidebar (⌘B, since 2.0.0 a column of icons), NavItem draws only its icon with the label as a tooltip, `count` becomes a small dot (red with `alert`) and a `badge` an amber dot; something else than a NavItem should check `api.ui.useSidebarCollapsed()` and draw a 36px (`size-9`) icon button then |
| `pages` | `{ [name]: { useTab(param) → { label, icon }, component({ param }) } }`. The tab shows `label`; its icon is always the plugin's own (since 1.6.0, so it doesn't change while the tab moves between your pages), `icon` is no longer drawn. Open with `api.app.openPage(name, param)` or a `NavItem` with `target={{ kind: "plugin", plugin: api.id, page: name }}`. Each page (per `param`) gets its own tab, opened in the split view the user last clicked in, or shown where it's already open; `param` is a string (e.g. a folder id). Several pages can be on screen at once (split views), so don't assume yours is the only one, and keep anything global (window listeners, shortcuts) to the one in front. Optional `useWorkSubject(param) → { folderId?, ref?, title?, kind? } \| null` (a hook, since 2.0.0) tells the work log what the page is about while it's the tab in front: give the folder (client) and a stable `ref` (`"my-plugin:<id>"`) so the user's time on it counts for that client (see `api.workLog`) |
| `panels` | Right-hand panels: `{ [name]: ({ param, fromFolder }) => … }`. One panel shows at a time (todo, folder, plugin info, the notifications or AI activity list, or yours). For one item the user reads (a ticket, a pull request), prefer a page with a `param`: it gets its own tab, which the user can keep open, split next to a note, or have several of (Jira and Bitbucket moved their ticket and PR panels to pages in 1.5) |
| `folderSection` | `({ folder }) => …`, a section in a folder's panel (use `api.ui.Section`) |
| `todoSection` | `({ todo }) => …` (since 2.1.0), a section in a todo's panel, under its details and above the subtasks. It's drawn for **every** todo: return `null` for todos that aren't yours (check `todo.source?.plugin === "<your id>"`), so users without your kind of todos see nothing |
| `overviewTop` | `({ client, folderIds }) => …` (since 2.1.0), a section at the top of the Overview's list (not the work log), above its All work / Waiting on you switch; `client` is the picked top-level folder or null for All, `folderIds` it and its subfolders. Only drawn for users who have such a plugin: keep it small (a strip of "focus now" items, a summary) |
| `overviewPriority` | `{ label, useRanks(rows) }` (since 2.1.0): your own priority for the Overview's rows. While your plugin is on the Overview offers a sort choice named `label` next to "Due" and shows each ranked row's label. `useRanks` is a **hook** (it runs in a component of its own) getting the rows `{ uid, source, id, todo, title, key, needsMe, done, dueDate, priority, folderId }` (top-level todos and items; `todo` is the todo itself for todos) and returning `{ [uid]: { rank, label?, tooltip? } }` or null. Lower rank sorts first; unranked rows follow in the usual order, done ones last; labels are cut at 20 characters. Return the same values for the same rows (memoize), it's called on every Overview render |
| `useOverviewActions` | `({ folder, folderIds }) => [{ label, title?, icon?, run }] \| null` (a hook, since 2.0.0): buttons on the Overview page while the user has a client picked (a top-level folder; `folderIds` is it and every folder below it), next to its "All work \| Waiting on you" switch. For "go to this client's place in my plugin": its project, board, dashboard. Return one button per thing linked to the client (name them after the thing when there are several, else after your plugin) and [] when nothing is linked, so clients without your stuff show no button. The app draws them as small outline buttons with your plugin's icon (or `icon`), in a row with other plugins' buttons; keep `label` short. What `run` throws (or its promise rejects with) is shown and counted against your plugin |
| `folderView` | `(folder) => pageName \| null` (since 1.3.0): clicking a folder opens that page of yours, with the folder id as `param`, instead of the folder panel. Decide per folder (your own setting, e.g. in `api.storage`); null keeps the panel. Give users a button to the panel: `api.app.openFolder(id, { panel: true })` (that's where Jira boards and repositories are linked) |
| `folderNotes` | `true` (since 1.3.0): `Acme/Acme.md` is the folder "Acme"'s own text while your plugin is on: hidden in the explorer and the folder's note list, renamed with the folder, and opening it (search, "@" links) shows the folder's page. Get it with `api.data.notes.getFolderNote(folderId)` / `ensureFolderNote(folderId)` and edit it with `api.ui.NoteEditor`; keep per-folder data like a cover in its front matter (`writeNoteData`). With your plugin off it's an ordinary note |
| `noteHeader` | `{ breadcrumb, actions, top }`: components in a note's top bar, given `{ note, editor }`. `top` (since 1.3.2) spans the note above its title (under its cover); several plugins' parts are stacked, so render null when you have nothing for this note |
| `hosts` | Components always mounted while enabled, for dialogs you open from anywhere |
| `start` | `() => stop`. Runs while enabled: listeners, timers, polling. **Return a function that undoes everything** |
| `useWriter` | A hook returning a writing function for the editor's AI tools, or null |
| `disableBlocked` | `() => reason or null`, e.g. "Stop the recording first." |
| `remoteQueries` | First parts of TanStack query keys you fetch from the internet, so they aren't refreshed on every local change |
| `shortcuts` | `[{ id, label, keys?, run }]`: keyboard shortcuts while enabled. `keys` are default combos like `["Mod+Shift+H"]` (`Mod` = ⌘ on macOS, Ctrl elsewhere; also `Ctrl`, `Alt`, `Shift`; then one key: `A`–`Z`, `0`–`9`, `F1`–`F12`, `ArrowLeft`, `Enter`, `/`…). They need Mod, Ctrl or Alt, or an F-key. A default the app or another plugin already uses is skipped; leave `keys` out to let the user pick. Users see and change them in Settings → Shortcuts (under your plugin's name) and the ⌘/ overview. Inside a note, keys the editor uses (⌘B, ⌘I…) stay the editor's |
| `chat` | `{ kind, items }`: things the AI chat (built-in plugin) may search and the user may attach with "@". `items()` is called for every question: return cached data (`api.app.queryClient.fetchQuery` with a `staleTime`), each `{ id, title, text, folderId?, open, detail? }`. Keep `text` short (status, dates, a summary); `detail()` can fetch the full description when the user attaches the item |
| `editor` | `{ codeBlockRenderers?, slashItems?, blockMenuItems? }` (since 1.3.0): additions to the note editor. `codeBlockRenderers: { mermaid: ({ code, setCode }) => … }` shows your component under every code block of that language (drawn again after each change; heavy libraries: load them once, e.g. `import()` on first use); the language is offered in the code block's language picker while your plugin is on, all of `api.ui` works inside it, and `setCode(code)` (since 1.3.2; missing where the note can't be edited) replaces the block's code as one undo step (fence and language stay); it's synchronous, and your component is then drawn again with the new `code` (so don't keep `setCode` across renders). `{ mermaid: { component, collapsed: true } }` (since 1.3.2) starts such blocks with their code folded under your preview; the block's Edit button opens it, and notes open folded again. `slashItems: [{ id, label, icon?, keywords?, run(editor) }]` adds "/" menu items (`icon` is SVG markup); `blockMenuItems: [{ id, label, show?(block), run(block, editor) }]` adds items to a block's menu (click the drag handle). `editor` is `{ noteId, notePath, insertMarkdown(md), selectedText() }`, `block` is `{ type, markdown, replaceWith(md) }`. Plugins don't get Milkdown itself (no new node types): a note must read the same with your plugin off |
| `items` | `{ kind, items }` (since 1.3.0): your things (mails, tasks…) as a structured list: Forgor shows them on the Overview and in its search (⌘⇧F, matched on title, key and status; since 2.0.0), other plugins through `api.app.useItems()`. `items()` is called often: return cached data (`queryClient.fetchQuery` with a `staleTime`), `[]` while not set up. Each `{ id, title, open, key?, status?, done?, doneAt?, role?, needsMe?, createdAt?, updatedAt?, dueDate?: "YYYY-MM-DD", estimateMin?, priority?, priorityLabel?, folderId?, url?, branch? }; `branch` (since 2.1.0) is the branch it's about (a pull request's source branch); `priority` is Forgor's scale (1 urgent … 4 none, since 2.0.0) with your own name for it in `priorityLabel` ("Highest")`; leave out what you don't have. Keep finished things about 7 days with `done: true` and `doneAt` rather than dropping them, and set `needsMe` when the item waits for the user (overviews count those). Wrongly shaped items are skipped |
| `themes` | `[{ id, name, light?, dark? }]` (since 1.3.0): color themes, offered as cards (with a small preview) in Settings → Appearance → Theme while the plugin is on. Which modes you give decides how it's listed: only `dark` = a dark theme, only `light` = a light theme, both = follows the user's light/dark choice. Users can start their own theme from yours (New theme starts from the theme in use). Each mode is an object of Forgor's color tokens (`background`, `foreground`, `sidebar`, `muted`, `muted-foreground`, `border`, `input`, `ring`, `accent`, `accent-foreground`, `primary`, `primary-foreground`, `destructive`, `success`, `warning`, `popover`, `p1`–`p4`; with or without `--`) to any CSS color. Tokens left out keep Forgor's value; `accent` and `ring` follow `primary`. With `primary`, the user's highlight color is switched off while the theme is used. A theme with one mode always uses it. While it's used, `<html data-theme-preset="<plugin id>:<theme id>">` lets your `styles.css` add more (`[data-theme-preset="my-plugin:rainbow"] h1 { … }`). Unknown tokens and values that aren't colors are dropped with a warning |
| `notifications` | The kinds of desktop notifications it sends: `[{ kind: "mention", label: "New mentions", hint: "When someone mentions you." }]`. Its panel gets a switch for each (see `api.notifications`). A kind's `settings` component is shown under its switch while it's on, for its own options (keep them in `api.storage` and read them in your check) |

`useTab`, `useWorkSubject` and `useWriter` are hooks: call them the same way every time (no conditions or loops around hooks).

## The API (`api`)

Keep it in a module variable (`let api: PluginApi;` assigned in the factory), so components can use it.

- **`api.id`**: your plugin id.
- **`api.app`:**
  - `useUI(selector)` / `useUI.getState()`: the app's UI state (`view`: what the focused split view shows, `tabs`: every open tab, `settings`, `selectedFolderId`…, plus `setView`, `openFolder`, `openTodo`, `closePanel`).
  - `openPage(page, param?)`, `openPanel(name | null, param?)` (one of your `panels` on the right, since 1.3.2), `chooseCover(noteId)` (Forgor's own cover picker, since 1.3.2), `openNote(id)`, `openFolder(id | null, { panel? })` (the folder's page when a plugin's `folderView` gives one, else its panel; `panel: true` always the panel), `openTodo(id | null)`, `openSettings()` (your panel).
  - `on("folder-open", folderId => …)` returns an unsubscribe function; use it in `start`.
  - Since 2.1.0: `on("todo-completed" | "todo-reopened" | "todo-deleted", ({ todo, by }) => …)`, from anywhere (the list, a note's checkbox, a recurring todo moving on, another plugin). `by` is the id of the plugin that made the change through `api.data.todos`, null for the user: a two-way sync skips events with its own id, or it would echo its own changes back. Look at `todo.source` to see whether it's one of yours.
  - `useEnabled()`.
  - `useFolders()`, `useNotes()`, `useTodos()`: React hooks returning `{ data, isLoading, … }`. They're always fresh: any change refreshes them.
  - `useItems()` (since 1.3.0): every enabled plugin's `items` as one list, `{ items, errors, isLoading, refresh }`. Each item has `source` / `sourceName` (the plugin), `kind` ("Jira ticket", "Pull request"), `id`, `title`, and where the source has them `key`, `status`, `done`, `doneAt`, `role` (`assignee` / `reviewer` / `author`), `needsMe`, `createdAt`, `updatedAt`, `dueDate`, `estimateMin`, `priority` / `priorityLabel` (since 2.0.0), `folderId`, `url`, `branch` (since 2.1.0: Bitbucket gives the source branch), plus `open()`. Jira gives my open tickets (`assignee`, `needsMe`, their priority) and the ones resolved in the last 7 days (`done`, `doneAt`); Bitbucket my open pull requests (`author`; `needsMe` when changes were asked) and review requests (`reviewer`; `needsMe` until I've reviewed), from repositories linked to a folder, and the ones merged or declined in the last 7 days; Slack Forgor (since 1.6.0, kind "Slack conversation") the conversations waiting for the user: unread DMs and group DMs, channels that mention them and one item for mentions in threads (all `needsMe`; `status` like "2 mentions", `updatedAt` = the latest message, `key` = the workspace when there are several; no message text), gone once read; Gmail Forgor (since 1.8.0, kind "Email") one item per thread with new mail in the user's Primary inbox since they connected the account (`title` = the subject, `key` = the sender, `status` like "2 new emails", `needsMe`, `url` = the thread in Gmail; no mail text), gone once archived, deleted or moved out of Primary. Since 2.1.1 Slack and Gmail items have a `folderId` when the user linked that conversation or sender to a folder. An item that disappears without being `done` was reassigned or deleted. It refreshes every minute, on focus and when folders change; a failing source is left out and named in `errors`. `listItems()` is the same once, outside React. This is how to build an overview: plugins can't reach Jira or Bitbucket themselves (the tokens are in the keychain).
  - `useQuery({ queryKey, queryFn, staleTime?, refetchInterval?, refetchOnWindowFocus?, enabled? })`: a query on the app's own TanStack client, returning `{ data, isLoading, isFetching, error, refetch }`. Everything using the same key shares one cache and one request. A `refetchInterval` pauses while no Forgor window is focused (Forgor behind other apps or in the tray) and `refetchOnWindowFocus` refetches a stale result when one is focused again, so checks that must run in the background (notifications) go in `start` with `queryClient.fetchQuery` and a `staleTime` shorter than their timer. Start keys with your plugin id; for data from the internet, list that id in `remoteQueries` (else every local change refetches it).
  - `queryClient.invalidateQueries({ queryKey })` (refetch) and `queryClient.fetchQuery(options)` (the data, from the cache while fresh: for checks outside React, like notifications).
  - `openLinks(urls)` (since 2.1.1): opens web links the way a todo's "Open N links" button does: Slack and Gmail links in Forgor's own tabs (when those plugins are on and the user lets links open in Forgor), every other link together in **one new window** of the user's default browser. Duplicates open once, anything that isn't http(s) is skipped, above 10 links the user is asked first (cancelling opens nothing), one link opens like any link. Returns a promise. See "Recipe: a set of links to open at once".
- **`api.data.notes`:** `listFolders`, `listNotes`, `getNoteMeta`, `readNote(id)` (`{ meta, data, body }`, where `body` is the markdown), `createNote(folderPath, title?, body?)`, `writeNoteBody(id, markdown)`, `renameNote`, `moveNote(id, folderPath)`, `trashNote`, `createFolder(parentPath, name)`, `relocateFolder(id, newPath)`, `trashFolder`, `setFolderColor`, `setFolderIcon(folderId, image)`, `backlinks(noteId)`.
  - `writeNoteData(id, patch)` changes the front matter (the YAML at the top) and leaves the body alone: keys in `patch` are set, `null` removes one, the rest stay (`{ cover: "_attachments/cover.jpg" }`). `id` and `created` belong to Forgor and are refused. Use it for per-note settings that should travel with the note. Since 1.3.0.
  - Covers: a note's cover is `cover:` in its front matter, a path relative to the note (`_attachments/cover.jpg`). Forgor shows it across the top of the note and offers "Add cover"; let the user pick one with `api.app.chooseCover(noteId)`, or write `cover:` yourself. Your own keys about it go next to it as `cover_…` (`cover_url`, `cover_credit`): when the cover is removed or replaced in Forgor, every `cover_…` key goes too (the image file stays), so write them again whenever you set a cover. Since 1.3.2.
  - `attachmentUrl(noteId, rel)` (since 1.3.2) gives a promise of an address to show an image at (`<img src>`), for a link relative to the note (a cover, a markdown image's target); the same file keeps the same address. Null for anything that isn't a png/jpg/gif/webp/avif inside the notes folder, or a missing file.
  - `saveAttachment(noteId, fileName, bytes: Uint8Array)` saves a file in `_attachments/` next to the note and returns `{ rel, path }`: `rel` is the link target relative to the note (for markdown or front matter), `path` the path in the notes folder. Save downloaded images this way so they work offline.
  - `setFolderIcon(folderId, image)` takes a `Blob`/`File` or an image data URL (`null` removes the icon) and scales it to a 128px PNG, like an icon picked in the app. Since 1.3.0.
  - Paths are relative to the notes folder (`"Clients/Acme"`; `""` is the top level).
  - Write through these functions, never to the files directly; they keep the index, links and todos right, and the app refreshes by itself.
- **`api.data.todos`:** `listTodos`, `getTodo`, `listSubtasks`, `createTodo({ title, dueDate: "YYYY-MM-DD", priority: 1-4, folderId, … })`, `updateTodo(id, patch)`, `setDone(id, done)`, `deleteTodo`, `linkNote`, `unlinkNote`, `notesForTodo`, `todosForNote`. A todo carries `subtaskCount` and (typed since 2.1.0) `subtaskDone`.
  - **Todos made from your things** (since 2.1.0): pass `source: { id, url, label }` to `createTodo` (or `updateTodo`; `null` removes it). `id` is your own id for the thing (a message, a mail thread, ≤ 500 characters), `url` where it lives (the todo panel's Open button; ≤ 2000), `label` a short tag text ("Slack", "Mail"; ≤ 40, null = your plugin's name). Forgor sets `source.plugin` to your id itself, so you can only mark todos as yours. The todo then shows your icon and label on its row and in its panel. `findBySource(id)` gives the todo you made from that id (not in the Trash, newest first) or null: call it before `createTodo` so a sync never makes doubles. Rules for a sync: set the title only when creating, never overwrite what the user changed; never create todos the user didn't ask for (make it a setting, off by default, and only for things saved after it was turned on); and listen to the `todo-*` events (above) to send ticks back.
- **`api.storage`:** your plugin's own data, JSON values, stored on this computer in the app's database (not in the notes folder, not synced):
  - `await get(key, fallback)`, `await set(key, value)`;
  - in components, `const [value, setValue] = useValue(key, fallback)`.
  - Keep it small: settings, ids and small lists. It survives disabling, updating and uninstalling.
- **`api.workLog`** (since 2.0.0): what the user worked on and when, kept on this computer (Settings has no switch for it; the Overview's "Work log" switch shows a day). Forgor itself logs the tab in front while a Forgor window is focused and the user isn't away (10 minutes without any input on the computer, also outside Forgor), as entries of at least 10 seconds; coming back to the same thing within 2 minutes continues its entry. Recorded meetings are in it too. The Exact plugin hands it to Claude to propose hours; your plugin can read it and add to it.
  - Entries: `{ id, source, kind, title, ref, folderId, start, end, attended, detail }`. `source` is `"forgor"` or the plugin that added it; `kind` says what sort of work (`"note"`, `"page"`, `"meeting"`, a plugin page's name like `"issue"`, or a plugin's own like `"agent"`, `"script"`); `ref` is a stable id of what it was about (`"note:<id>"`, `"jira:NZP-41"`), the same in every entry about it; `start`/`end` are ISO times; `attended: false` marks work that ran by itself (an agent run, a script) while the user did something else: list it apart, never add it to the user's own time.
  - `list(from, to?)` (a promise, oldest first) and `useEntries(from, to?)` (React, undefined while loading, refreshed as entries come in): `from`/`to` are `"YYYY-MM-DD"` (local days, both included) or ISO times. `useNow()` is what Forgor logs right now (null: away, another app in front).
  - `record({ kind, title, ref?, folderId?, start?, end?, attended?, detail? })` adds a finished entry (without `end`, a moment: "deployed", "sent"); it resolves with the id. `begin({ … })` starts one for work that goes on (a run, a sync, a call): it's saved at once and its end moves along about every minute until you call `handle.end()` (if Forgor quits first, it ends where it was last seen; begun again with the same `ref` and `start`, e.g. after a reload while your run kept going, it continues that entry instead of adding one); `handle.update({ title?, ref?, folderId?, detail? })` changes it meanwhile. Times are ISO strings or milliseconds; `end` can't be in the future or more than 24 hours after `start`. `kind` ≤ 40 characters, `title`/`ref` ≤ 200; `detail` is a small object of text/numbers/true/false/null (≤ 20 keys). Wrong values throw an error saying what's wrong.
  - Every plugin can read every entry, and the user sees yours in the Overview's work log: keep titles meaningful ("Lucanet · npm run watch", not "run 3"), and don't put secrets or message contents in them.
  - The work log counts the tab in front; give your pages a `useWorkSubject` so that time gets your item's folder. Use `begin`/`record` for what happens away from the user's eyes, with `attended: false`.
- **`api.auth`** (since 1.3.0): signing in to a web service (Gmail, Outlook, GitHub…) with OAuth 2 + PKCE in the system browser. Describe the service as a provider: `{ clientId, clientSecret?, authUrl, tokenUrl, scopes, authParams?, tokenPath? }`.
  - `getToken(provider, { interactive? })` gives `{ accessToken, expiresAt, scope }`: cached, refreshed, or (by default) after the user signs in in the browser; with `interactive: false` it returns null instead of asking. `fetch(provider, url, init?)` is `fetch` with the `Authorization: Bearer` header. `cancel()` stops waiting for the browser; `signOut(provider)` forgets the tokens.
  - Register a **desktop app / native app** client with the provider; the redirect is `http://127.0.0.1` on a random port (Google allows that for "Desktop app" clients). Google also wants its (not secret) client secret for those: pass `clientSecret`, and `authParams: { access_type: "offline", prompt: "consent" }` to get a refresh token.
  - **Slack** (since 1.3.2): user tokens come back inside `authed_user`: pass `tokenPath: "authed_user"`. Ask for user scopes with `scopes: []` and `authParams: { user_scope: "channels:history,…" }`. Turn on **token rotation** in your Slack app's settings: without it Slack gives no refresh token, and the user has to sign in again after every restart. Slack's own reason for a refused sign-in (`"ok": false`) is shown in the error.
  - The refresh token stays in the OS keychain, in Forgor's Rust side: your code never sees it. Don't store access tokens yourself (`api.storage` is a plain database).
  - Only use `interactive` sign-in from a click (a "Connect" button), never from `start` or a background check: those use `interactive: false` and show "not connected" when it's null.
  - Example (Gmail, read-only):
    ```ts
    const gmail = { clientId: "….apps.googleusercontent.com", clientSecret: "…", authUrl: "https://accounts.google.com/o/oauth2/v2/auth", tokenUrl: "https://oauth2.googleapis.com/token", scopes: ["https://www.googleapis.com/auth/gmail.readonly"], authParams: { access_type: "offline", prompt: "consent" } };
    const res = await api.auth.fetch(gmail, "https://gmail.googleapis.com/gmail/v1/users/me/messages?q=is:unread", { interactive: false });
    ```
- **`api.models`** (since 1.3.2): Forgor's local AI models. `available("language")` (and `useAvailable` in components) says whether the model is downloaded; Forgor never downloads it for you: list it in `models` in manifest.json (`{ "id": "language", "for": "sorting mail", "optional": true }`) and the user downloads it from your panel.
  - `language.complete(prompt, { maxTokens?, temperature?, system?, choices?, signal?, label? })` gives a short answer (default 256 tokens, at most 1024; prompt up to 48,000 characters). With `choices: ["yes", "no"]` the answer is exactly one of them (your spelling back); name the choices in the prompt too. Calls fail when the model isn't listed in your manifest or isn't downloaded.
  - The model is small (Gemma 4 E4B, on the user's computer): good at short judgements ("does this need a reply?", "which of these clients?") and suggestions, not at long reasoning or facts it wasn't given. An answer takes about half a second (choices) to a few seconds.
  - It does one thing at a time, for the whole app: your calls wait their turn behind the writing tools, the chat and other plugins, and show in the sidebar's AI activity list (with `label`, else your prompt's first line), where the user can stop them. A stopped call (the user, or your `signal`) rejects with an error named `AbortError`: treat it as "no answer", not as a failure. Pass `priority: "interactive"` for a call the user is waiting on (after a click): it goes ahead of waiting background calls. `choices` resolves to exactly one of your strings; `available()` is a plain boolean. Calls from a background check (`api.notifications.poll`) are fine, also while Forgor is in the tray.
  - Rules: keep the model **optional** (everything works without it, the model only improves it); ask it only where your own rules are unsure (a known domain needs no model); its answers are **suggestions** the user confirms, never actions taken on their own; keep prompts and answers short and **store** answers (per mail thread, per item) instead of asking again.
- **`api.notifications`:** desktop notifications (macOS Notification Center, Windows), only for the kinds you list in `notifications`. The user switches each kind off in your panel, or all of Forgor's in Settings; Forgor asks the system for permission.
  - `poll(check, everyMs?)`: runs `check` soon and then every 5 minutes (or `everyMs`); returns how to stop. Call it in `start` and return that: `start: () => api.notifications.poll(async () => { … })`. It runs in the main window, also while Forgor is hidden in the tray, never after it's quit.
  - `notifyNew(kind, items, options?)`: pass everything you currently see as `{ id, title, body }` (stable ids). It notifies only about ids it hasn't seen before and remembers them (in your storage). The **first** call for a kind only takes stock, so installing doesn't flood the user; pass `{ baseline: false }` when you already filtered on "new since last time". More than three new at once become one notification (`summary: (n) => ({ title, body })`).
  - `notify(kind, { title, body, open? })`: one notification right away (for something that just happened in the app).
  - Every notification is also kept in Forgor's notification history (the bell next to Settings shows it in the right-hand panel, grouped per plugin; the newest 50 per plugin are kept). Give items an `open: { page, pageParam?, panel?, panelParam? }` (your own pages and panels) so clicking one there, or the macOS notification itself, opens what it's about: a page opens in a preview tab, a panel replaces the list. Notifications with the same `open` (three comments on one item) are shown as one row, so point `open` at the item itself (`{ page: "item", pageParam: id }`), not at a list.
  - Keep titles short ("Sanne commented on WEB-12") and the body one line. Clicking the desktop notification itself only brings Forgor to the front; the history is where it opens the right place.
- **`api.ui`:** the app's components; use them so the plugin looks like Forgor.
  - Components: `Button` (`variant`: default, secondary, outline, ghost, destructive; `size`: default, sm, icon, icon-sm), `Input`, `Textarea`, `Switch` (`checked`, `onCheckedChange`), `Select` (`value`, `onChange`, `options`), `Dialog` + `DialogContent` (`title`), `Tooltip` (`content`), `NavItem`, `useSidebarCollapsed()` (true in the collapsed sidebar, since 2.0.0), `useWindow()` (since 2.1.0: `{ id, isMain, window, document }` of the window your component is drawn in; Forgor's extra windows are drawn by the main page into their own document, so the global `window`/`document` are always the main window's and a listener on them never hears a drag, click or key in another window: attach those to `useWindow().window` / `.document`, and measure with them), `Setting`, `PageHeader` (`title`, `subtitle`, `icon`, children on the right), `Section`, `FolderGlyph`, `FolderLabel`.
  - Helpers: `useFolderColor(id)`, `confirmDialog({ title, message, confirmLabel, destructive })` (returns a promise of a boolean), `showError(error, context)` (an error toast), `noteLinkProps(noteId)` (spread on anything that opens a note: a click opens it in a preview tab, which the next one-click open replaces; double-click keeps it, middle-click opens a tab of its own), `cn(...classes)`. `NoteEditor` (`{ noteId, className?, autoFocus? }`, since 1.3.0; `autoFocus` since 1.3.2): a note's editor without the note page around it (todos, "@" links, writing tools; it saves by itself). `LinkText` (`{ text }`: web addresses in plain text as links) and `TruncatedText` (`{ text, className? }`: one line cut off with "…", the whole text on hover), since 1.3.2.
- **`api.lib`:** `basename`, `dirname`, `joinPath`, `effectiveFolderColor`, `colorHex`.
- **`api.platform`:** `isTauri()` (false in the browser build), `openExternal(url)` (the default browser).

## Styling

- Use Tailwind utility classes in your components. They're built into `dist/styles.css` from the classes you actually use.
- **Use the theme's colors, not fixed ones**, so dark mode and the user's highlight color work: `bg-background`, `bg-muted`, `bg-sidebar`, `bg-popover`, `text-foreground`, `text-muted-foreground`, `border` (uses `--border`), `bg-primary` / `text-primary-foreground`, `bg-accent` / `text-accent-foreground`, `text-destructive`, `text-success`, `text-warning`, `ring-ring`. Opacity works: `bg-primary/10`. In inline styles use the variables: `var(--muted)`, `var(--primary)`…
- Corners are small (`rounded` = 6px, `rounded-sm` = 4px, `rounded-lg` = 8px; since 2.0.0, before that 4px / 2px). The base text is 13px; Forgor uses `text-[13px]` for lists and `text-xs` for hints. Icons are usually `size-4`, `size-3.5` in small places.
- **Pages:** `mx-auto max-w-3xl pb-16` (or `max-w-5xl` for grids), `api.ui.PageHeader` at the top, content in `px-8`.
- **Panels:** since 2.0.0 the work area and the right-hand panels float as rounded cards on the sidebar color, 8px apart. Forgor puts your panel in such a card itself: draw an `aside` with your width (`w-[400px]`) and `flex h-full flex-col`, no border or background (an older panel's left border and background are dropped there), a header row `h-11 shrink-0 border-b px-3`, and content in `px-4` (scrolling: `flex-1 overflow-y-auto`).
- **Shadows** (since 2.0.0, in `theme.css`): `shadow-float` for things that float (your own popover or card that hovers), `shadow-raised` for a control lifted off a track (the selected option of a segmented control), `shadow-panel` for a card on the sidebar color. They're a hairline ring plus a soft drop and adapt to dark mode, so don't add a `border` next to them.
- **Segmented control** (a few options side by side, like Overview's "All work | Waiting on you | Work log"): track `inline-flex gap-0.5 rounded-[7px] bg-muted p-0.5`, options `flex h-6 items-center gap-1.5 rounded-[5px] px-2.5 text-xs font-medium`, the selected one `bg-background text-foreground shadow-raised`, the others `text-muted-foreground hover:text-foreground`.
- **Tabs inside a page** (like Settings' General / Appearance…): a row `flex gap-0.5`, each tab `rounded-md px-2.5 py-1 text-[13px] font-medium`, the selected one `bg-accent text-foreground`, the others `text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground`. No underlines.
- **Rows:** hover `hover:bg-foreground/[0.035]`, selected `bg-accent` (a neutral grey: selection isn't the highlight color since 2.0.0), `rounded-md`.
- **Sideways swipes:** on a Mac a two-finger sideways swipe goes back / forward (since 2.0.0), unless something under the pointer scrolls sideways (`overflow-x: auto` with room to scroll). A part that uses sideways wheel itself without scrolling (a canvas, a timeline, a map) gets `data-no-swipe`.
- Forgor's own colors come in four: **Forgor** and **Forgor Soft**, each light and dark: the `.dark` class on `<html>` for dark, plus `.soft` for the soft ones (less contrast). The theme colors above follow all four by themselves; fixed colors (`bg-white`, `#111`) look wrong in at least one. Plugins add more color themes (`themes`) and users make their own, so never assume Forgor's own values. The `dark:` variant works, but you rarely need it.

## Icon

The icon is `icon.svg` in the project root. `npm run zip` puts it in the zip. Forgor shows it on the plugin's card and in the store, and `PluginIcon` (`src/icon.tsx`) shows the same file in the sidebar, the tab and the page header. **Only edit `icon.svg`**; everything else follows.

Forgor uses its SVG as a **shape**: it fills the drawn parts with the surrounding text color, so it matches the app's own icons in light and dark mode. The colors in the file don't matter. Only what's drawn and what isn't counts. That's why it must be a single-color line icon.

Forgor's icons are [Lucide](https://lucide.dev) icons. Make yours look like one of them:

- **Grid:** `viewBox="0 0 24 24"`, `width="24" height="24"`.
- **Strokes, not fills:** `fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"` on the `<svg>` (as in the default icon). Small solid dots are fine (a `<circle>` with r 1-2, or a zero-length round line).
- **Keep inside 2-22** on both axes (Lucide's 2px padding), centred by eye. Where a shape needs a corner radius, use 1-2.
- **Simple:** 1-4 shapes. It must read at 16 px, the size it has in the sidebar. No text or letters, no tiny details, no gradients, images, filters, `<style>` or CSS classes, and no transforms if you can avoid them.
- **Meaning:** a familiar object or metaphor for what the plugin does (a calendar, a quote mark, a board…), not an abstract logo.
- **Size:** keep the file small (under a few KB; the store's limit is 128 KB).

How to make one:

1. **If a Lucide icon fits, use it.** Search lucide.dev, open the icon and copy its SVG. Keep the attributes above, and note "<name> from Lucide (ISC license)" in a comment, as the default icon does.
2. **Otherwise draw one** with paths on that grid. Combining or tweaking Lucide shapes is a good way to stay in style.
3. **Check it:** open `icon.svg` in a browser at 16 px and at 64 px. Strokes should be 2 units everywhere, nothing should touch the edge, and it should still be clear at 16 px.

A PNG (`icon.png`, 128×128 or larger, transparent background) also works, but it's shown as is, so it won't adapt to dark mode. Prefer the SVG.

### Favicon (the service's own logo)

Users choose between two looks in **Settings → Appearance → Plugin icons**: "Original logos" (the default) or "Forgor style" (your `icon.svg`). For "Original logos", a plugin for a service (Linear, GitHub, Notion…) can ship that service's logo as `favicon.svg` or `favicon.png` next to `manifest.json`: square, in its own colors, 64×64 or larger for a PNG. `npm run zip` packs it. Without one, Forgor keeps showing your icon. Leave it out when the plugin isn't about one service.

Forgor draws the chosen icon on the card, in the plugin's panel and on your pages' tabs (a tab always shows the plugin's icon, whatever page it shows). For your sidebar entry, pass `api.ui.PluginIcon` (since 1.6.0) as `NavItem`'s `icon` so it follows the choice too; `src/icon.tsx`'s `PluginIcon` always draws `icon.svg`.

## Style guide

Forgor is calm, compact and neutral: a tool you look at all day. A plugin should feel like part of it, not like a website inside it.

**Look**

- **Neutral surfaces with one accent.** Use the theme colors (see Styling). `primary` is for the one main action on a screen and focus; a selected or hovered row is a neutral grey (`bg-accent`, or `bg-foreground/[0.04]` for hover). Don't make everything colored. Status colors (`destructive`, `success`, `warning`) only mean what they say.
- **Hairlines over shadows.** Group with a 1px `border` and `bg-muted/40` areas. Shadows only on things that float (`shadow-float`: popovers, dialogs) or are lifted (`shadow-raised`); see Styling.
- **Small corners** (`rounded`, 6px; `rounded-lg` for cards and tiles). Nothing pill-shaped except switches and badges.
- **Type:** Inter (Forgor ships it), base 13px.
  - Page titles: `text-lg font-semibold tracking-[-0.015em]` (PageHeader does it).
  - Body: `text-sm`. List rows: `text-[13px]`. Hints and secondary info: `text-xs text-muted-foreground`.
  - Section labels: `text-xs font-medium text-muted-foreground` (sentence case, no capitals).
  - Numbers that change: `tabular-nums`.
- **Icons:** Lucide, `size-4` next to text (`size-3.5` in small buttons, `size-5` in headers), in `text-muted-foreground` unless they're the point.
- **Density:** rows `h-7`/`h-8` with `px-2`, gaps `gap-1.5`-`gap-3`, sections `mb-6`-`mb-8`. Prefer lists and compact cards over big hero areas.

**Layout**

- **Pages:** `mx-auto max-w-3xl pb-16` (lists) or `max-w-5xl` (grids), `api.ui.PageHeader` on top with the actions on its right, and content in `px-8`.
- **Grids:** `grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-3`, or 1/2/3 columns with container queries (`@container` on the page, `@xl:grid-cols-2 @4xl:grid-cols-3`).
- **Panels and settings** are narrow (~400px): stack things vertically, full-width inputs, and `api.ui.Setting` for each setting.
- **Works small:** the window can be narrow and the sidebar and panel take space. Truncate long names (`truncate`, `min-w-0` on flex children), and make sure nothing scrolls sideways.

**Behaviour**

- **Use the app's components** (`api.ui.Button`, `Input`, `Switch`, `Select`, `Dialog`, `Tooltip`…) before making your own.
- **Every icon-only button has an `aria-label` and a `Tooltip`.** Clickable rows react to hover (`hover:bg-muted`). Selection uses `bg-accent text-accent-foreground`. Make keyboard work for anything clickable (Enter).
- **States:**
  - *Empty:* a short sentence that says what to do, in a `border border-dashed` box.
  - *Loading:* a small `Loader2` spinning, with "Loading…".
  - *Errors:* say what failed and what to do next, in `text-destructive` or `api.ui.showError`.
- **Destructive actions** ask first (`api.ui.confirmDialog` with `destructive: true`). Prefer reversible actions (the app has a Trash).
- **Motion is minimal:** `transition-colors`, short (150-200 ms). No bouncing, no long animations.
- **Respect the user's data:** don't change notes or todos without them asking, and show what you're about to do.

**Words**

- **Plain, short, sentence case:** "Create folder", not "Create Folder". No exclamation marks or emoji in the UI.
- **Buttons say what happens:** "Install", "Publish v1.2.0", "Download models (5.3 GB)". Not "OK", "Submit" or "Yes".
- **Hints explain why or what next,** in one sentence. Error messages say what went wrong and how to fix it ("Couldn't reach the store. Check your internet connection.").
- **Name things the way the app does:** notes, folders, todos, the sidebar, a note's panel.

## Recipe: data from a web service

How Forgor's own Jira and Bitbucket plugins work, for a service of your own (its API has to allow CORS: see "What the page allows"):

```tsx
let api: PluginApi;

interface Item { id: string; title: string; needsMe: boolean }

// One query, used by the page, the sidebar count and the notification check: one cache, one request.
const itemsQuery = {
  queryKey: ["%%ID%%", "items"],
  queryFn: async (): Promise<Item[]> => {
    const r = await fetch("https://api.example.com/items");
    if (!r.ok) throw new Error(`The service answered ${r.status}. Try again later.`);
    return r.json();
  },
  staleTime: 60_000,
};
const useItems = () => api.app.useQuery({ ...itemsQuery, refetchInterval: 5 * 60_000, refetchOnWindowFocus: true });

function SidebarItem() {
  const { data } = useItems();
  return <api.ui.NavItem icon={api.ui.PluginIcon} label="Items" count={data?.filter((i) => i.needsMe).length} target={{ kind: "plugin", plugin: api.id, page: "main" }} />;
}

export default (pluginApi: PluginApi): PluginDefinition => {
  api = pluginApi;
  return {
    sidebar: SidebarItem,
    remoteQueries: [api.id], // from the internet: don't refetch on every local change
    notifications: [{ kind: "new", label: "New items", hint: "When an item that needs you shows up." }],
    start: () =>
      api.notifications.poll(async () => {
        const items = await api.app.queryClient.fetchQuery(itemsQuery);
        await api.notifications.notifyNew(
          "new",
          items.filter((i) => i.needsMe).map((i) => ({ id: i.id, title: "Needs you", body: i.title, open: { page: "item", pageParam: i.id } })),
        );
      }),
    // pages: { main: …, item: … } (one item as a page: its own tab)
  };
};
```

- **Ask for little.** Services limit requests per hour. Share one query between the page, the count and the check (as above), refresh every few minutes, not seconds.
- **Secrets:** `api.storage` is plain JSON in Forgor's database, not a keychain. If the service needs a token, say so in your settings and keep its rights as small as possible (read-only).
- **Errors** from `queryFn` arrive as `error` in `useQuery`: show them on your page with what to do. A failing notification check is only logged (it would otherwise toast every 5 minutes).

## Recipe: a set of links to open at once

For "open everything I need for project X in one go": a code block of links in a note, with a button under it. The links stay plain markdown (readable without the plugin); `openLinks` does the opening.

```tsx
// In the plugin definition:
editor: {
  codeBlockRenderers: {
    links: ({ code }) => {
      const urls = code.split(/\s+/).filter((u) => /^https?:\/\//i.test(u));
      return (
        <api.ui.Button size="sm" disabled={!urls.length} onClick={() => void api.app.openLinks(urls)}>
          Open {urls.length} {urls.length === 1 ? "link" : "links"}
        </api.ui.Button>
      );
    },
  },
},
```

In a note:

````md
```links
https://app.hubspot.com/…
https://bitbucket.org/…
https://www.figma.com/…
```
````

Set `minAppVersion` to 2.1.1 or later (older Forgor has no `openLinks`).

## Rules (things that break in Forgor)

- **Never `window.confirm`, `alert` or `prompt`:** they don't work in the macOS app. Use `api.ui.confirmDialog`, and `api.ui.Dialog` for input.
- **Never fail silently:** catch errors from actions and show them with `api.ui.showError(e, "What failed")`.
- **An error nobody catches switches your plugin off.** If it crashes what it shows, or throws from a click handler, a timer or `start`, Forgor switches it off at once, tells the user and puts an "Error" label with the message on its card. It isn't loaded again until the user switches it on by hand. A promise that rejects without a `catch` first shows a notice naming your plugin; five of them within a minute also switch it off. So catch what can fail (network calls above all) and show it with `api.ui.showError`.
- **What you return is checked when the plugin loads.** A part with the wrong shape (`shortcuts` that isn't a list, a page without `useTab` or `component`…) is ignored and listed as a warning on the plugin's card; the rest keeps working.
- **No native `<input type="date">` or `"time"`:** they behave differently on macOS. Use a text input or your own picker.
- **Clean up:** everything `start` sets up (listeners from `api.app.on`, `setInterval`, event listeners) must be undone by the function it returns.
- **No direct writes to the notes folder or the database;** use `api.data`. Don't touch Tauri internals (`window.__TAURI__…`); they're not part of the API and can change.
- **Hooks:** follow React's rules. Components get the app's React, so hooks from `react` work normally.
- **Your page may be in another window.** A user can move any tab into a window of its own (a second monitor). Forgor draws that window from the main page, so your code still runs there, but `window` and `document` are the main window's. For anything on screen, use the element's own: `el.ownerDocument` and `el.ownerDocument.defaultView` for listeners (`pointermove`, `keydown` while a menu of yours is open), `requestAnimationFrame`, `innerHeight`, `getSelection()` and `getElementById`. Portals: use `api.ui`'s Popover, menus, Tooltip and Dialog (they open in the right window); a `createPortal(…, document.body)` of your own would show up in the main window.
- Keep the zip under 5 MB (the store's limit).

## Sharing and the store

- **Zip:** `npm run zip` gives a file anyone can install with **Install from zip**.
- **Store:** install the zip in Forgor, open the plugin's panel (Plugins → click it) and choose **Publish to store**. It's live for everyone right away.
  - The first publish gives a **publish key**. It's saved in that computer's keychain; keep a copy. Without it nobody can publish new versions of this id.
  - **New version:** `npm run zip` (it raises the version when something changed; raise it yourself first for a new feature), **Update from zip** in the panel, then **Publish vX** there. Users get "Update to vX" on the plugin's card.
- Users see a warning before installing a plugin without the check mark (only Forgor's own and plugins it has checked have one), saying it can read and change their notes. The author name doesn't prove anything to them, so say what the plugin does clearly in `description`.
- Plugins can be reported. Harmful ones are taken out of the store and turned off where they're installed.

## Checklist before handing it out

- `npm run typecheck` passes, and `npm run zip` gives a zip.
- The plugin installs, turns on and off cleanly (nothing left behind when off), and still works after Forgor restarts.
- It looks right in all four of Forgor's themes (Settings → Appearance: Forgor and Forgor Soft, each Light and Dark).
- Notifications: the first check after installing doesn't notify about what's already there, nothing notifies twice, and a click in the history (the bell) opens the right place.
- `version` is raised since the last one you shared (`npm run zip` after the last change took care of it).
