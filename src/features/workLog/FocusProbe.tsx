import { memo, useEffect } from "react";
import { useUI, type PageKind, type PluginView } from "@/app/store";
import { setFocusSubject, type WorkSubject } from "@/app/workLog";
import { useNoteMeta } from "@/app/queries";
import { PAGE_TABS } from "@/app/TabBar";
import { PluginBoundary } from "@/plugins/Boundary";
import { getPlugin } from "@/plugins/registry";
import { usePluginEnabled } from "@/plugins/host";
import { usePluginTab } from "@/plugins/views";
import { useOverviewView } from "@/features/overview/viewStore";

/**
 * Tells the work log (app/workLog.ts) what the tab in front is about: the
 * active tab of the split view last worked in, in any window. A plugin page
 * gives its tab label and, through its page's `useWorkSubject`, the folder and
 * what it's about (a ticket, a pull request). Mounted once (Shell).
 */
export const WorkFocusProbe = memo(function WorkFocusProbe() {
  const view = useUI((s) => s.view);
  const worklog = useOverviewView((s) => s.view.mode === "worklog");
  if (!view) return <Report subject={null} />;
  if (view.kind === "note") return <NoteSubject key={view.id} id={view.id} />;
  if (view.kind === "plugin") return <PluginSubject key={`${view.plugin}/${view.page}/${view.param ?? ""}`} view={view} />;
  // Looking at the work log itself (the Overview's Work log switch) isn't work.
  if (view.kind === "overview" && worklog) return <Report subject={null} />;
  return <Report subject={pageSubject(view.kind)} />;
});

function pageSubject(kind: PageKind): WorkSubject {
  return { source: "forgor", kind: "page", title: PAGE_TABS[kind]?.label ?? kind, ref: `page:${kind}` };
}

/** Sends the subject when what it says changes. */
function Report({ subject }: { subject: WorkSubject | null }) {
  const sig = JSON.stringify(subject);
  useEffect(() => {
    setFocusSubject(subject);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `sig` is the subject's content
  }, [sig]);
  return null;
}

function NoteSubject({ id }: { id: string }) {
  const { data: meta } = useNoteMeta(id);
  return <Report subject={{ source: "forgor", kind: "note", title: meta?.title ?? "Note", ref: `note:${id}`, folderId: meta?.folderId ?? null }} />;
}

function PluginSubject({ view }: { view: PluginView }) {
  const plugin = getPlugin(view.plugin);
  const enabled = usePluginEnabled(view.plugin);
  const base: WorkSubject = { source: view.plugin, kind: view.page, title: plugin?.name ?? view.plugin, ref: null };
  if (!plugin?.pages?.[view.page] || !enabled) return <Report subject={base} />;
  return (
    <PluginBoundary id={plugin.builtIn ? undefined : plugin.id} plugin={plugin.name} quiet fallback={<Report subject={base} />}>
      <PluginPageSubject view={view} base={base} />
    </PluginBoundary>
  );
}

function PluginPageSubject({ view, base }: { view: PluginView; base: WorkSubject }) {
  const { label } = usePluginTab(view);
  const plugin = getPlugin(view.plugin);
  const useSubject = plugin?.pages?.[view.page]?.useWorkSubject ?? noSubject;
  const s = useSubject(view.param);
  // A built-in page can ask to leave no trace (a private browser tab).
  if (plugin?.builtIn && s?.unlogged === true) return <Report subject={null} />;
  const subject: WorkSubject = {
    ...base,
    title: (typeof s?.title === "string" && s.title.trim()) || (typeof label === "string" && label.trim()) || base.title,
    kind: (typeof s?.kind === "string" && s.kind.trim().slice(0, 40)) || base.kind,
    ref: typeof s?.ref === "string" ? s.ref.slice(0, 200) : null,
    folderId: typeof s?.folderId === "string" ? s.folderId : null,
  };
  return <Report subject={subject} />;
}

const noSubject = () => null;
