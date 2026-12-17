import * as React from "react";
import { openLinks } from "@/app/links";
import { useOwnerWindow } from "@/app/windowContext";
import type { TodoSource } from "@/data/types";
import { useQuery } from "@tanstack/react-query";
import { useUI } from "@/app/store";
import { onAppEvent, type AppEvents } from "@/app/events";
import { queryClient, useFolders, useNotes, useTodos } from "@/app/queries";
import { noteLinkProps } from "@/app/noteLink";
import * as notes from "@/data/notes";
import * as todos from "@/data/todos";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { notify, notifyNew, pollForNotifications, type NotificationTarget, type NotifyItem } from "@/app/notifications";
import { NavItem, useNavCompact } from "@/components/NavItem";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Tooltip, TruncatedText } from "@/components/ui/tooltip";
import { LinkText } from "@/components/LinkText";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { FolderGlyph, FolderLabel, useFolderColor } from "@/features/folder/folderColors";
import { PageHeader, Section } from "@/features/todos/TodosPage";
import { effectiveFolderColor, colorHex } from "@/lib/folderColors";
import { iconFromPlugin } from "@/lib/folderIcon";
import { listItems, useItems } from "./items";
import { basename, dirname, joinPath } from "@/lib/paths";
import { cn } from "@/lib/utils";
import { isTauri } from "@/platform/env";
import { openExternal } from "@/platform/os";
import { oauth, type OAuthProvider } from "@/platform/oauth";
import { Setting } from "./ui";
import { EmbeddedNote } from "@/features/editor/EmbeddedNote";
import { chooseCoverFor } from "@/features/editor/NoteCover";
import { enabledPlugins, openPluginSettings, pluginIcon, pluginView, usePluginEnabled } from "./host";
import { modelReady, useModelReady } from "@/app/models";
import { runInTurn } from "@/app/aiTasks";
import { beginWork, listWorkLog, recordWork, useWorkNow } from "@/app/workLog";
import type { WorkInput } from "@/lib/workLog";
import { complete, type CompleteOptions } from "@/platform/language";
import type { ModelId } from "@/platform/models";
import type { Plugin } from "./types";

// The data layer as is, minus what only the app may set.
const { setFolderNotesLookup: _appOnly, ...notesForPlugins } = notes;

/**
 * What a plugin gets: `export default (api) => ({ ...contributions })` in its
 * main.js. Plugins can do anything the app can; this is what the app offers
 * so they don't have to reach into it (and look like the rest of the app).
 * The same React as the app's comes from `require("react")` (keep react,
 * react/jsx-runtime and react-dom external when bundling).
 */
export function createPluginApi(id: string) {
  const storageKey = (key: string) => ["plugin-storage", id, key];
  const storage = {
    get: <T>(key: string, fallback: T) => getPluginValue<T>(id, key, fallback),
    set: async (key: string, value: unknown) => {
      await setPluginValue(id, key, value);
      queryClient.setQueryData(storageKey(key), value);
    },
    /** A stored value as React state: [value, set]. */
    useValue: <T>(key: string, fallback: T): [T, (value: T) => Promise<void>] => {
      const { data } = useQuery({ queryKey: storageKey(key), queryFn: () => getPluginValue<T>(id, key, fallback) });
      return [(data as T | undefined) ?? fallback, (value: T) => storage.set(key, value)];
    },
  };

  const plugin = () => enabledPlugins().find((p) => p.id === id);
  const models = {
    /** Whether a model is downloaded (Forgor never downloads one for a plugin: the user does, in its panel). */
    available: (model: ModelId) => modelReady(model),
    /** The same as React state. */
    useAvailable: (model: ModelId) => useModelReady(model),
    language: {
      /**
       * A short answer from the local language model. Takes turns with the app's own AI work (one at a time) and is
       * listed in the AI activity list, where the user can stop it: then it rejects ("Stopped"), as on `signal`.
       */
      complete: async (
        prompt: string,
        options: CompleteOptions & { signal?: AbortSignal; label?: string; priority?: "interactive" | "background" } = {},
      ): Promise<string> => {
        const p = plugin();
        if (!p) throw new Error("The plugin is off");
        if (!p.models?.some((m) => m.id === "language"))
          throw new Error('Add { "id": "language", "for": "…", "optional": true } to "models" in manifest.json to use the language model');
        if (!modelReady("language")) throw new Error("The language model isn't downloaded: check api.models.available(\"language\") first");
        if (typeof prompt !== "string") throw new Error("complete(prompt): the prompt must be text");
        const { signal, label, priority, ...rest } = options;
        const firstLine = prompt.trim().split("\n")[0];
        return runInTurn(
          { label: label?.trim() || (firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine), source: p.name, interactive: priority === "interactive" },
          (s) => complete(prompt, rest, s),
          signal,
        );
      },
    },
  };

  return {
    /** This plugin's id (from its manifest). */
    id,
    /** The local AI models (Settings → AI models), since 1.3.2. */
    models,
    React,
    app: {
      /** The app's UI store (tabs, panels, settings). */
      useUI,
      /** Show a page of this plugin (`pages[page]`): where it's open, else in a new tab of the focused split view. */
      openPage: (page: string, param?: string) => useUI.getState().setView(pluginView(id, page, param)),
      /** Show one of this plugin's panels (`panels[name]`) on the right; null closes it. */
      openPanel: (name: string | null, param?: string) => {
        const ui = useUI.getState();
        if (name) ui.openPluginPanel({ plugin: id, panel: name, param: param ?? "", fromFolder: null });
        else if (ui.pluginPanel?.plugin === id) ui.openPluginPanel(null);
      },
      /** Forgor's cover picker for a note (pick from its _attachments or upload); resolves when it's set or cancelled. */
      chooseCover: (noteId: string) => chooseCoverFor(noteId),
      openNote: (noteId: string) => useUI.getState().setView({ kind: "note", id: noteId }),
      /** The folder's page (a plugin's `folderView`) or its panel; `{ panel: true }` always opens the panel. */
      openFolder: (folderId: string | null, opts?: { panel?: boolean }) => useUI.getState().openFolder(folderId, opts),
      openTodo: (todoId: string | null) => useUI.getState().openTodo(todoId),
      openSettings: () => openPluginSettings(id),
      /** Follow app events (e.g. "folder-open"); returns how to stop. */
      on: <K extends keyof AppEvents>(event: K, cb: (payload: AppEvents[K]) => void) => onAppEvent(event, cb),
      useEnabled: () => usePluginEnabled(id),
      queryClient,
      /** The app's useQuery (its client), with the options plugins need. */
      useQuery: <T,>(options: PluginQueryOptions<T>) => useQuery(options),
      useFolders,
      useNotes,
      useTodos,
      /** Every enabled plugin's `items` (tickets, pull requests…) as one list, kept fresh; `errors` names sources that failed. */
      useItems,
      /** The same once, outside React. */
      listItems: () => listItems(),
      /** Opens web links like a todo's "Open N links" (Slack/Gmail ones in Forgor, the rest in one new browser window; asks above 10). Since 2.1.1. */
      openLinks: (urls: string[]) => openLinks(urls.filter((u) => typeof u === "string" && /^https?:\/\//i.test(u))),
    },
    /** The app's data layer: notes and folders (create, rename, move…), todos. Changes refresh the app by themselves. */
    data: {
      notes: {
        ...notesForPlugins,
        /** Any image (Blob or data URL), scaled to the app's folder-icon size; null removes it. */
        setFolderIcon: async (folderId: string, icon: Blob | string | null) =>
          notes.setFolderIcon(folderId, icon === null ? null : await iconFromPlugin(icon)),
      },
      todos: todosFor(id),
    },
    /** Small data of this plugin (on this computer, not in the notes folder). */
    storage,
    /**
     * The work log (since 2.0): what the user worked on and when, on this computer. Read every entry (the app's and
     * every plugin's); add this plugin's own (`source` is always this plugin's id).
     */
    workLog: {
      /** Entries in a period: "YYYY-MM-DD" (local days, both included) or ISO times; meetings included. */
      list: (from: string, to?: string) => listWorkLog(from, to),
      /** The same as React state, kept fresh. */
      useEntries: (from: string, to?: string) => useQuery({ queryKey: ["work-log", from, to ?? from], queryFn: () => listWorkLog(from, to) }).data,
      /** What's being logged right now (null: the user is away or in another app). */
      useNow: () => useWorkNow((s) => s.subject),
      /** Adds a finished entry (or a moment, without `end`); resolves with its id. */
      record: (entry: WorkInput) => recordWork(id, entry),
      /** Starts an entry for work that goes on (a run, a sync): its end follows until `end()`. */
      begin: (entry: Omit<WorkInput, "end">) => beginWork(id, entry),
    },
    /**
     * Signing in to a web service (OAuth 2 with PKCE in the system browser; platform/oauth.ts). The refresh token
     * stays in the keychain, in Rust: plugins only get short-lived access tokens.
     */
    auth: {
      /** An access token: cached or refreshed, else (unless `interactive: false`) after signing in in the browser. null: not signed in. */
      getToken: (provider: OAuthProvider, opts?: { interactive?: boolean }) => oauth().token(id, provider, opts?.interactive ?? true),
      /** `fetch` with the access token; when not signed in it signs in first (or fails with `interactive: false`). */
      fetch: async (provider: OAuthProvider, input: string, init: RequestInit & { interactive?: boolean } = {}) => {
        const { interactive = true, ...rest } = init;
        const token = await oauth().token(id, provider, interactive);
        if (!token) throw new Error("Not signed in");
        const headers = new Headers(rest.headers);
        headers.set("Authorization", `Bearer ${token.accessToken}`);
        return fetch(input, { ...rest, headers });
      },
      /** Stop waiting for the browser (a "Cancel" button while signing in). */
      cancel: () => oauth().cancel(),
      /** Forget the tokens (the user can also remove the app's access at the provider). */
      signOut: (provider: OAuthProvider) => oauth().signOut(id, provider),
    },
    /** Desktop notifications of the kinds this plugin declares (`notifications`). */
    notifications: {
      notifyNew: (kind: string, items: NotifyItem[], options?: { baseline?: boolean; summary?: (count: number) => { title: string; body: string } }) => notifyNew(id, kind, items, options),
      notify: (kind: string, n: { title: string; body: string; open?: NotificationTarget }) => notify(id, kind, n).then(() => {}),
      poll: (check: () => Promise<void>, everyMs?: number) => pollForNotifications(check, everyMs),
    },
    ui: {
      NavItem,
      /** True inside the collapsed sidebar (the icon rail): a `sidebar` component that doesn't use NavItem should draw a 36px icon there. */
      useSidebarCollapsed: useNavCompact,
      /** The window this component is drawn in (Forgor's windows share one page, so the global `window` is always the main one). */
      useWindow: usePluginWindow,
      /** This plugin's icon as Forgor draws it: its Forgor-style icon, or its favicon when Settings → Appearance → Plugin icons is "Original logos". */
      PluginIcon: pluginIcon(id),
      Setting,
      Button,
      Input,
      Textarea,
      Switch,
      Select,
      Dialog,
      DialogContent,
      Tooltip,
      /** Plain text with its web addresses as links that open in the browser. */
      LinkText,
      /** One line cut off with "…"; hovering shows the whole text (only when it's cut off). */
      TruncatedText,
      PageHeader,
      Section,
      FolderGlyph,
      FolderLabel,
      useFolderColor,
      confirmDialog,
      showError,
      /** Props for anything that opens a note (click, middle-click for a new tab). */
      noteLinkProps,
      /** A note's editor (no title or toolbar around it), e.g. a folder's own text on its page. */
      NoteEditor: EmbeddedNote,
      cn,
    },
    lib: { basename, dirname, joinPath, effectiveFolderColor, colorHex },
    platform: { isTauri, openExternal },
  };
}

export interface PluginQueryOptions<T> {
  queryKey: readonly unknown[];
  queryFn: () => Promise<T>;
  enabled?: boolean;
  staleTime?: number;
  /** Paused while no Forgor window is focused (app/appFocus.ts). */
  refetchInterval?: number;
  /** When a Forgor window is focused again. */
  refetchOnWindowFocus?: boolean;
}

export type PluginApi = ReturnType<typeof createPluginApi>;

/** What a plugin's main.js returns: its contributions (see types.ts); name, version etc. come from manifest.json. */
export type PluginDefinition = Partial<Omit<Plugin, "id" | "builtIn" | "source" | "error">>;

export type PluginFactory = (api: PluginApi) => PluginDefinition;

/** manifest.json of a community plugin. */
export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  /** The oldest Forgor version it works with. */
  minAppVersion?: string;
  requires?: string[];
  models?: Plugin["models"];
}

/** `api.ui.useWindow()`: the window a plugin's component is in, for listeners and measurements. */
function usePluginWindow() {
  const { id, win } = useOwnerWindow();
  return { id, isMain: id === "main", window: win, document: win.document };
}

/**
 * The todo data layer as a plugin gets it: a `source` it sets is always its
 * own (plugin = its id), changes it makes carry `by: <its id>` in the todo
 * events (so it can tell its own sync from the user's tick), and
 * `findBySource` finds the todo it made from one of its things.
 */
function todosFor(pluginId: string) {
  const own = <T extends { source?: TodoSource | null }>(input: T): T =>
    input.source ? { ...input, source: { ...input.source, url: input.source.url ?? null, label: input.source.label ?? null, plugin: pluginId } } : input;
  return {
    ...todos,
    createTodo: (input: todos.TodoInput) => todos.createTodo(own(input)),
    updateTodo: (todoId: string, patch: todos.TodoPatch) => todos.updateTodo(todoId, own(patch), { by: pluginId }),
    setDone: (todoId: string, done: boolean) => todos.setDone(todoId, done, { by: pluginId }),
    deleteTodo: (todoId: string) => todos.deleteTodo(todoId, { by: pluginId }),
    findBySource: (sourceId: string) => todos.findTodoBySource(pluginId, sourceId),
  };
}
