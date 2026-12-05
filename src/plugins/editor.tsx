import { useMemo, useSyncExternalStore, type ComponentType } from "react";
import { createPortal } from "react-dom";
import { allDocuments } from "@/app/allWindows";
import { useEnabledPlugins } from "./registry";
import { PluginBoundary } from "./Boundary";
import { reportPluginFault } from "./host";
import { LanguageDescription, LanguageSupport, StreamLanguage } from "@codemirror/language";
import { languages as builtInLanguages } from "@codemirror/language-data";
import type { Plugin, PluginBlockMenuItem, PluginSlashItem } from "./types";

/**
 * What enabled plugins add to the note editor (`editor`): previews under code
 * blocks, "/" items and drag-handle menu items. The editor never runs plugin
 * code bare: actions go through `runSafely`, previews render (as portals)
 * inside a PluginBoundary, so a broken plugin is switched off (community)
 * or reported (built-in) and the note keeps working.
 */

export interface EditorExtensions {
  /** Changes when the set changes, so the editor is built again. */
  key: string;
  slashItems: { plugin: Plugin; item: PluginSlashItem }[];
  blockMenuItems: { plugin: Plugin; item: PluginBlockMenuItem }[];
  renderers: Map<string, { plugin: Plugin; component: ComponentType<CodePreviewProps>; collapsed: boolean }>;
}

export function useEditorExtensions(): EditorExtensions {
  const plugins = useEnabledPlugins();
  return useMemo(() => {
    const withEditor = plugins.filter((p) => p.editor);
    const renderers = new Map<string, { plugin: Plugin; component: ComponentType<CodePreviewProps>; collapsed: boolean }>();
    for (const p of withEditor)
      for (const [lang, r] of Object.entries(p.editor!.codeBlockRenderers ?? {})) {
        const full = typeof r === "object" && r !== null && "component" in r ? r : { component: r, collapsed: false };
        if (!renderers.has(lang.toLowerCase())) renderers.set(lang.toLowerCase(), { plugin: p, component: full.component, collapsed: !!full.collapsed });
      }
    return {
      key: withEditor.map((p) => p.id).join(","),
      slashItems: withEditor.flatMap((p) => (p.editor!.slashItems ?? []).map((item) => ({ plugin: p, item }))),
      blockMenuItems: withEditor.flatMap((p) => (p.editor!.blockMenuItems ?? []).map((item) => ({ plugin: p, item }))),
      renderers,
    };
  }, [plugins]);
}

let plainText: LanguageSupport | null = null;

/**
 * The code block language list: CodeMirror's, plus the languages plugins draw
 * (``` mermaid ```…) as plain text, so a block switched to another language can
 * be switched back. Their name is the fence word itself (Crepe writes the
 * picked name into the fence); `label` shows the plugin's name next to it.
 */
export function codeLanguages(ext: EditorExtensions) {
  plainText ??= new LanguageSupport(StreamLanguage.define({ token: (s) => (s.skipToEnd(), null) }));
  const known = (lang: string) => builtInLanguages.some((l) => l.name.toLowerCase() === lang || l.alias.includes(lang));
  const extra = [...ext.renderers.keys()].filter((lang) => !known(lang)).map((lang) => LanguageDescription.of({ name: lang, alias: [lang], support: plainText! }));
  return {
    // Crepe merges its default config into ours index by index (defaultsDeep), so the built-in list must come first, in order.
    languages: [...builtInLanguages, ...extra],
    label: (name: string) => {
      const found = ext.renderers.get(name.toLowerCase());
      return found ? `${name} · ${found.plugin.name}` : name;
    },
  };
}

/** Run a plugin's action; what it throws (now or later) is reported against the plugin. */
export function runSafely(plugin: Plugin, fn: () => unknown) {
  try {
    const r = fn();
    if (r instanceof Promise) r.catch((e) => reportPluginFault(plugin.id, e, "the editor"));
  } catch (e) {
    reportPluginFault(plugin.id, e, "the editor");
  }
}

/** Whether a plugin's `show` lets an item appear (a throwing `show` hides it and is reported). */
export function shows(plugin: Plugin, show: (() => boolean) | undefined): boolean {
  if (!show) return true;
  try {
    return !!show();
  } catch (e) {
    reportPluginFault(plugin.id, e, "the editor");
    return false;
  }
}

/** What a code block renderer gets. `setCode` is missing where the note can't be edited. */
export interface CodePreviewProps {
  code: string;
  setCode?: (code: string) => void;
}

export interface CodePreview {
  id: string;
  el: HTMLElement;
  plugin: Plugin;
  component: ComponentType<CodePreviewProps>;
  code: string;
  setCode?: (code: string) => void;
}

/**
 * Code block previews for one editor. Crepe puts what we return into the page
 * as sanitized HTML (an element would be copied, empty), so we return a
 * placeholder, find it once it's there and list it here. The editor renders
 * the list as React portals (`CodePreviewPortals`), so previews are part of
 * the app's tree and get its providers (tooltips, theme, dialogs' portal
 * container…): a separate React root had none and api.ui.Tooltip crashed.
 * Placeholders that left the page are dropped on the next render, and all of
 * them when the editor goes.
 *
 * `setCodeFor(el)` gives the code block around a placeholder a way to change
 * its code (null: not editable).
 */
export function codePreviews(extensions: () => EditorExtensions, setCodeFor: (el: HTMLElement) => ((code: string) => void) | null) {
  let list: CodePreview[] = [];
  const listeners = new Set<() => void>();
  let next = 0;
  let destroyed = false;
  const seen = new WeakSet<HTMLElement>();
  const publish = (nextList: CodePreview[]) => {
    list = nextList;
    // Not during React's own render (Crepe calls us from its own updates).
    queueMicrotask(() => listeners.forEach((l) => l()));
  };
  const sweep = () => {
    if (list.some((p) => !p.el.isConnected)) publish(list.filter((p) => p.el.isConnected));
  };
  const mount = (id: string, plugin: Plugin, component: ComponentType<CodePreviewProps>, code: string, collapsed: boolean, tries = 10) => {
    if (destroyed) return;
    // In whichever window the note is (tabs can be in a window of their own).
    const el = allDocuments().map((d) => d.querySelector<HTMLElement>(`[data-preview-id="${id}"]`)).find(Boolean);
    if (!el) {
      if (tries > 0) requestAnimationFrame(() => mount(id, plugin, component, code, collapsed, tries - 1));
      return;
    }
    // Blocks with a preview start with their code folded away (Crepe's preview-only mode is one switch for all,
    // read when a block is made); a renderer without `collapsed` gets its code opened once, when its block appears.
    const block = el.closest<HTMLElement>(".milkdown-code-block");
    if (block && !seen.has(block)) {
      seen.add(block);
      // Also open when the cursor is in it: a block being written (```mermaid typed just now) mustn't fold under the typing.
      const typing = block.contains(block.ownerDocument.activeElement);
      if ((!collapsed || typing) && block.querySelector(".codemirror-host.hidden")) block.querySelector<HTMLElement>(".preview-toggle-button")?.click();
    }
    const setCode = setCodeFor(el) ?? undefined;
    publish([...list.filter((p) => p.el.isConnected), { id, el, plugin, component, code, setCode }]);
  };
  return {
    render(language: string, code: string): string | null {
      sweep();
      const found = extensions().renderers.get(language.toLowerCase());
      if (!found) return null;
      const id = `p${Date.now().toString(36)}${next++}`;
      requestAnimationFrame(() => mount(id, found.plugin, found.component, code, found.collapsed));
      return `<div class="plugin-code-preview" data-preview-id="${id}"></div>`;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => list,
    destroy: () => {
      destroyed = true;
      publish([]);
    },
  };
}

export type CodePreviews = ReturnType<typeof codePreviews>;

const NO_PREVIEWS: CodePreview[] = [];

/** The previews of one editor, each rendered into its placeholder inside a PluginBoundary. */
export function CodePreviewPortals({ previews }: { previews: CodePreviews | null }) {
  const list = useSyncExternalStore(
    (l) => previews?.subscribe(l) ?? (() => {}),
    () => previews?.get() ?? NO_PREVIEWS,
  );
  return (
    <>
      {list.map(({ id, el, plugin, component: Preview, code, setCode }) =>
        createPortal(
          <PluginBoundary id={plugin.id} plugin={plugin.name}>
            <Preview code={code} setCode={setCode} />
          </PluginBoundary>,
          el,
          id,
        ),
      )}
    </>
  );
}
