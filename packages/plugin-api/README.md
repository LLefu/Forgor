# Writing a Forgor plugin

A plugin adds things to Forgor: sidebar items, pages, panels, a section in a folder's panel, buttons per client on the Overview, keyboard shortcuts, buttons in a note's top bar, settings, background work. It runs inside the app with the same access as the app itself: notes, todos, settings and the UI, but (like the app) nothing outside the notes folder and Forgor's plugin files. Users see a warning before installing one that Forgor hasn't checked.

**The quickest start:** Plugins → **Create plugin project** in Forgor. It writes a folder with a working example, the build, `npm run zip`, and an `AGENTS.md` that explains the whole API (so an AI assistant can help). The template is in [`src/features/plugins/template`](../../src/features/plugins/template); `node scripts/plugin-template.mjs` builds a project from it as a check (part of `npm run e2e`).

The types (`index.d.ts`) are self-contained: they only need React's types, so they work outside this repo (the template copies them into the project). `src/plugins/publicApi.check.ts` makes `npm run typecheck` fail when the app stops matching them. When you change what plugins get, update `index.d.ts`, and the template's `AGENTS.md` too.

## What a plugin is

A folder with:

| File | |
|---|---|
| `manifest.json` | `id` (lowercase letters, digits, dashes), `name`, `version`, `author`, `description`; optional `minAppVersion`, `requires` (other plugin ids), `models` (AI models it uses) |
| `main.js` | One **CommonJS** bundle: `module.exports = (api) => ({ …contributions })` |
| `styles.css` | Optional. Applied while the plugin is enabled |
| `icon.svg` / `icon.png` | Optional. An SVG is drawn as a shape in the theme's text color (like the app's own Lucide icons), so make it a single-color line icon: 24×24, stroke 2, round caps. A PNG is shown as it is. Or return an `icon` component from main.js |
| `favicon.svg` / `favicon.png` | Optional (since 1.6.0). The service's own logo, in its own colors (e.g. a Jira plugin's Jira logo), square, 64×64 or larger. Shown instead of the icon when the user picks **Original logos** in Settings → Appearance → Plugin icons. Leave it out when there's no service whose logo fits |

Zip these files (at the top of the zip, or in one folder inside it) and install it with **Plugins → Install from zip**. Installed plugins live in `<app data>/plugins/<id>/`. Installing a newer version replaces the old one. Uninstalling removes the files but keeps what the plugin stored.

## main.js

```tsx
import type { PluginFactory } from "@forgor/plugin-api";
import { LayoutGrid } from "lucide-react";

const plugin: PluginFactory = (api) => ({
  icon: LayoutGrid,
  sidebar: () => <api.ui.NavItem icon={LayoutGrid} label="Hello" target={{ kind: "plugin", plugin: api.id, page: "main" }} />,
  pages: {
    main: {
      useTab: () => ({ label: "Hello", icon: LayoutGrid }),
      component: () => <api.ui.PageHeader title="Hello from a plugin" />,
    },
  },
  start: () => api.app.on("folder-open", (id) => console.log("opened folder", id)), // returns how to stop
  settings: () => <api.ui.Setting label="Nothing to set yet" />,
});

export default plugin;
```

All contribution points are in [`src/plugins/types.ts`](../../src/plugins/types.ts): `sidebar`, `pages`, `panels`, `folderSection`, `todoSection`, `overviewTop`, `overviewPriority` (since 2.1.0), `useOverviewActions` (since 2.0.0; items also got `priority` / `priorityLabel`, and `branch` in 2.1.0), `shortcuts`, `chat`, `items`, `themes`, `editor`, `folderView`, `folderNotes`, `noteHeader`, `settings`, `hosts`, `start`, `useWriter`, `remoteQueries`, `disableBlocked`. `today` and `useQuickMenu` were removed in 2.0.0 (a plugin that still has them loads without them). The app only shows a plugin's contributions while it is enabled. Errors inside them are caught and shown, and don't take the app down.

Your page may be shown in another window (a user can move any tab to a window of its own). Your code still runs in the main page there, so `window` and `document` are the main window's: use the element's own `el.ownerDocument` / `el.ownerDocument.defaultView`, and `api.ui`'s Popover, menus, Tooltip and Dialog instead of a portal to `document.body` (since 1.9.0; details in the template's AGENTS.md).

## Versions

The plugin API has Forgor's own version number (`@forgor/plugin-api` follows the app), so a plugin's `minAppVersion` is also the API version it needs. A new project gets the version it was created with. Set it as high as the newest thing you use: an older Forgor doesn't know a newer contribution point, ignores it and loads the plugin anyway, so it just does nothing.

- **Additions** (a contribution point, an `api` function, a field) can come in any release. Using one means raising your `minAppVersion` to that release.
- **Removals and changes that break plugins** only come in a major release (2.0, 3.0…) and are in the CHANGELOG one release earlier. Until then your plugin keeps working on every newer release of the same major version (a plugin made for 2.0 works on every 2.x).

## When a plugin misbehaves

Forgor protects itself from community plugins:

- What you return is checked when the plugin loads. A part with the wrong shape (a string where a list belongs, a page without a component) is ignored and shown as a warning on the plugin's card.
- If the plugin crashes what it shows, throws from a click handler, a timer or `start`, or fails to load, Forgor **switches it off at once**, tells the user, and puts an **Error** label with the message on its card. It isn't loaded again until the user switches it on by hand (a plugin that crashed while loading can't crash the next start). Switching it on clears the label.
- A promise that rejects without a `catch` first shows a notice naming the plugin (a failed request is usually not a bug); five within a minute switch it off.
- If Forgor didn't start properly the last two times, all community plugins are switched off and labelled, so Forgor opens again.
- A plugin made for a newer Forgor than the one it runs on (`minAppVersion`) is installed with a warning, not refused. The version it was made for is shown on its card.

Catch your own errors and show them with `api.ui.showError`: an error you handle is yours, an error nobody catches is the end of your plugin's run.

## The API (`api`)

See [`src/plugins/api.ts`](../../src/plugins/api.ts) for everything. In short:

- `api.app`: `openPage(page, param)` (its own tab, in the split view the user last clicked in), `openPanel(name, param)`, `chooseCover(noteId)`, `openNote`, `openFolder`, `openTodo`, `openSettings`, `on("folder-open", cb)` and since 2.1.0 `on("todo-completed" | "todo-reopened" | "todo-deleted", ({ todo, by }) => …)`, the UI store (`useUI`), data hooks (`useFolders`, `useNotes`, `useTodos`, `useItems` for every plugin's tickets/PRs/Slack conversations/emails/…), `openLinks(urls)` (since 2.1.1: like a todo's "Open N links", the links together in one new browser window), and `useQuery` / `queryClient.fetchQuery` on the app's own TanStack client (one cache for a plugin's page, sidebar count and background checks; list remote keys in `remoteQueries`; a `refetchInterval` pauses while no Forgor window is focused). The template's AGENTS.md has a recipe for a web service with a count and notifications.
- `api.data`: the app's data layer. `notes` covers notes and folders (`createNote`, `createFolder`, `renameNote`, `moveNote`…, front matter with `writeNoteData`, files with `saveAttachment` and images to show with `attachmentUrl`, folder icons with `setFolderIcon`, a folder's own note with `getFolderNote` / `ensureFolderNote`), plus `todos` (since 2.1.0 a todo can carry a `source`, the thing your plugin made it from, shown as your tag; `findBySource(id)` finds it again). Changes refresh the app by themselves.
- `api.auth`: signing in to a web service (OAuth 2 + PKCE in the system browser). `getToken(provider)` / `fetch(provider, url)`; the refresh token stays in the keychain, out of reach of plugin code. `tokenPath` reads tokens from a nested object (Slack: `"authed_user"`).
- `api.storage`: small data for your plugin, stored on this computer (not in the notes folder). Use `get`, `set`, and `useValue(key, fallback)` as React state.
- `api.models` (since 1.3.2): the local AI models. `available("language")`, and `language.complete(prompt, { maxTokens, choices, signal, label, priority })` for short answers (`choices` holds the answer to one of a list; `priority: "interactive"` for a call the user waits on; a stopped call rejects with an `AbortError`). List the model in your manifest's `models`; calls take turns with the app's own AI work and show in the AI activity list, where the user can stop them.
- `api.workLog` (since 2.0.0): what the user worked on and when, on this computer. `list(from, to?)` / `useEntries(from, to?)` (days as `YYYY-MM-DD` or ISO times; Forgor's own entries for the tab in front, recorded meetings, other plugins' entries), `useNow()`, and your own entries with `record({ kind, title, ref?, folderId?, start?, end?, attended? })` or `begin({ … })` → `{ update, end }` for work that goes on (the same `ref` + `start` again continues its entry; `attended: false` for work that runs by itself, like an agent run). Give pages a `useWorkSubject(param)` (a hook returning `{ folderId?, ref?, title? }`) so time on them counts for the right folder.
- `api.notifications`: desktop notifications for the kinds the plugin declares in `notifications` (a switch each in its panel): `poll(check)` in `start`, `notifyNew(kind, items)` notifies only about ids not seen before (the first call only takes stock), `notify(kind, n)` for one right away. Every notification also lands in the history (the bell next to Settings, shown in the right-hand panel, grouped per plugin); give items an `open` (a page and/or panel of the plugin) so a click there, or on the macOS notification itself, opens what it's about. Ones with the same `open` show as one row.
- `api.ui`: the app's components (`Button`, `Input`, `Switch`, `Select`, `Dialog`, `DialogContent`, `Tooltip`, `NavItem`, `useSidebarCollapsed` (true in the collapsed sidebar, where NavItem draws only its icon; since 2.0.0), `useWindow` (the window your component is drawn in, for listeners that must work in Forgor's extra windows; since 2.1.0), `PluginIcon` (your icon as Forgor draws it, following the user's Plugin icons choice; since 1.6.0), `Setting`, `PageHeader`, `Section`, `FolderGlyph`, `FolderLabel`), plus `confirmDialog`, `showError`, `noteLinkProps`, `cn`, `NoteEditor` (a note's editor on your own page, e.g. a folder's text; since 1.3.0), `LinkText` and `TruncatedText`.
- Swipes: on a Mac a two-finger sideways swipe goes back / forward (since 2.0.0), except over something that scrolls sideways; give a part that uses sideways wheel itself (a canvas, a timeline) `data-no-swipe`.
- `api.lib` / `api.platform`: path helpers, folder colors, `isTauri`, `openExternal`.

## Building

- **React comes from the app.** Keep `react`, `react/jsx-runtime` and `react-dom` external; a second copy of React breaks hooks. Bundle everything else (icons, libraries).
- **Output must be CommonJS.** `require` only resolves those three modules.
- **CSS:** the app's CSS doesn't include your classes. Build your own `styles.css`, without a reset, against the app's theme, so `bg-background`, `text-muted-foreground`, `border` and the rest follow light/dark mode and the highlight color:

  ```css
  @import "tailwindcss/theme" theme(reference);
  @import "../forgor/theme.css"; /* a copy of packages/plugin-api/theme.css */
  @import "tailwindcss/utilities" source("./");
  ```

  The theme gives the colors, the corners (`rounded` 6px, `rounded-sm` 4px, `rounded-lg` 8px), Inter as `font-sans` and, since 2.0.0, `shadow-raised` / `shadow-panel` / `shadow-float`. The template's `AGENTS.md` (Styling, Style guide) has the recipes for pages, panels, segmented controls and tabs, so a plugin looks like the rest of Forgor. Projects made before 2.0.0: copy the new `theme.css` into `forgor/` and build again.

The template's `vite.config.ts`, `tsconfig.json` and `scripts/zip.mjs` (in [`src/features/plugins/template/files`](../../src/features/plugins/template/files)) do all of this; start from a generated project rather than writing them yourself.

- **What the page allows:** Forgor's content security policy and file permissions apply to plugins too. No scripts, stylesheets or web fonts from other sites (bundle them), `fetch`/WebSockets over https/wss and to localhost only, iframes with https pages only, and no file system (use `api.data` and `api.storage`). The template's `AGENTS.md` has the details; the policy itself is `app.security.csp` in `src-tauri/tauri.conf.json`.

### Sharing

From a plugin's panel (Plugins → Installed → click it):

- **Export as zip**: a file you can send someone. They use **Install from zip**.
- **Publish to store**: anyone can install it from Plugins → Store right away. The first publish of an id gives a **publish key**. It's kept in your keychain, and you need it to publish new versions, so keep a copy. A new version needs a higher `version` in manifest.json; a generated project's `npm run zip` raises it by itself when the build changed since the last zip (start at `0.1.0`; raise the middle number yourself for new features). Plugins that are harmful are taken out of the store and turned off where they're installed. Installing one without the check mark (`verified`, set by Forgor's maintainer) shows a warning first.
