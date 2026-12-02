import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowUpCircle, KeyRound, Loader2, RotateCw, SquareCode, TriangleAlert } from "lucide-react";
import { useUI } from "@/app/store";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { showError, showNotice } from "@/components/Toasts";
import { confirmDialog } from "@/components/ConfirmDialog";
import { newerVersion } from "@/plugins/compat";
import { isTauri } from "@/platform/env";
import { openExternal } from "@/platform/os";
import { codeStatus, codeVersion, hideCodeView, latestCodeVersion, openCodeThread, pairCodeView, placeCodeView, reloadCodeView, startCode, takeOverCode, updateCode } from "@/platform/codeView";
import { useCodeNav } from "./agents";

const T3_SITE = "https://t3.codes";

/**
 * Things from the main page that must not end up behind the Code webview
 * (a child webview always draws on top of the page), and the drop zones of
 * a dragged tab (Workspace.tsx). Tooltips are left out:
 * they'd make it flicker while hovering the buttons above it.
 */
const OVERLAYS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-radix-popper-content-wrapper]:not(:has([role="tooltip"])), [data-drop-overlay]';

type State = { kind: "checking" } | { kind: "missing" } | { kind: "starting" } | { kind: "ready" } | { kind: "failed"; message: string; external: boolean };

/** The Code page: T3 Code's own UI, in a webview laid over this page's area. */
export function CodePage({ thread }: { thread?: string }) {
  const [state, setState] = useState<State>({ kind: "checking" });

  useEffect(() => {
    if (thread) useCodeNav.setState({ thread });
  }, [thread]);

  const connect = useCallback(async () => {
    setState({ kind: "checking" });
    try {
      const status = await codeStatus();
      if (!status.installed && !status.running) return setState({ kind: "missing" });
      if (!status.running) {
        setState({ kind: "starting" });
        await startCode();
      }
      setState({ kind: "ready" });
    } catch (e) {
      const external = await codeStatus().then((s) => s.external, () => false);
      setState({ kind: "failed", message: e instanceof Error ? e.message : String(e), external });
    }
  }, []);

  useEffect(() => {
    if (isTauri()) void connect();
  }, [connect]);

  if (!isTauri()) return <Notice title="T3 Code works in the desktop app">This page shows T3 Code, which runs on your computer.</Notice>;
  if (state.kind === "checking") return <Notice spinner title="Looking for T3 Code…" />;
  if (state.kind === "starting") return <Notice spinner title="Starting T3 Code…">This takes a few seconds the first time.</Notice>;
  if (state.kind === "missing")
    return (
      <Notice title="Install T3 Code">
        <p>This page shows T3 Code, a free app for coding agents like Claude Code and Codex. Install it, open it once, then come back here.</p>
        <div className="mt-4 flex gap-2">
          <Button size="sm" onClick={() => void openExternal(T3_SITE)}>
            Get T3 Code
          </Button>
          <Button size="sm" variant="outline" onClick={() => void connect()}>
            Check again
          </Button>
        </div>
      </Notice>
    );
  if (state.kind === "failed")
    return (
      <Notice title="T3 Code didn't start">
        <p>{state.message}</p>
        <div className="mt-4 flex gap-2">
          {state.external && (
            <Button size="sm" onClick={() =>
                void quitT3App().then(async (ok) => {
                  if (ok) await connect();
                })
              }>
              Quit the T3 Code app
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => void connect()}>
            Try again
          </Button>
        </div>
      </Notice>
    );
  return <CodeView onReconnect={connect} />;
}

/** Asks, then quits T3's own app and its background server so Forgor runs T3 itself. True when done. */
async function quitT3App(): Promise<boolean> {
  const ok = await confirmDialog({
    title: "Quit the T3 Code app?",
    message: "Forgor then runs T3 Code itself. Agents working in the app stop; your threads are kept.",
    confirmLabel: "Quit it",
  });
  if (!ok) return false;
  try {
    await takeOverCode();
    return true;
  } catch (e) {
    showError(e, "T3 Code");
    return false;
  }
}

/** Whether T3's own app runs a server next to Forgor (checked on mount and when the window gets focus). */
function useExternalApp() {
  const [external, setExternal] = useState(false);
  const check = useCallback(() => void codeStatus().then((s) => setExternal(s.external), () => setExternal(false)), []);
  useEffect(() => {
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [check]);
  return { external, check };
}

/** Checked at most every 6 hours (GitHub allows 60 unauthenticated requests an hour). */
const CHECK_EVERY = 6 * 60 * 60 * 1000;
let lastCheck: { at: number; latest: string | null } | null = null;

/** The installed and the newest T3 Code version. */
function useVersions() {
  const [installed, setInstalled] = useState<string | null>(null);
  const [latest, setLatest] = useState<string | null>(lastCheck?.latest ?? null);
  const refresh = useCallback(async () => {
    setInstalled(await codeVersion().catch(() => null));
    if (lastCheck && Date.now() - lastCheck.at < CHECK_EVERY) return setLatest(lastCheck.latest);
    const found = await latestCodeVersion().catch(() => null);
    lastCheck = { at: Date.now(), latest: found };
    setLatest(found);
  }, []);
  useEffect(() => void refresh(), [refresh]);
  return { installed, latest, refresh };
}

function CodeView({ onReconnect }: { onReconnect: () => Promise<void> }) {
  const ref = useRef<HTMLDivElement>(null);
  const zoom = useUI((s) => s.settings.zoom);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const r = el.getBoundingClientRect();
        const covered = [...document.querySelectorAll(OVERLAYS)].some((o) => overlaps(o.getBoundingClientRect(), r));
        if (covered) return void hideCodeView().catch(showError);
        void placeCodeView({ x: r.left, y: r.top, width: r.width, height: r.height }, zoom).catch(showError);
      });
    };
    update();
    // A thread asked for (activity list, notification): once the webview exists.
    const openPending = async () => {
      const { thread } = useCodeNav.getState();
      if (!thread) return;
      useCodeNav.setState({ thread: null });
      const r = el.getBoundingClientRect();
      await placeCodeView({ x: r.left, y: r.top, width: r.width, height: r.height }, zoom);
      await openCodeThread(thread);
    };
    void openPending().catch(showError);
    const unsubscribe = useCodeNav.subscribe((s) => s.thread && void openPending().catch(showError));
    const resize = new ResizeObserver(update);
    resize.observe(el);
    window.addEventListener("resize", update);
    // Dialogs and menus portal into <body>: hide the webview while one covers it.
    const overlays = new MutationObserver(update);
    overlays.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-state", "style"] });
    return () => {
      unsubscribe();
      cancelAnimationFrame(frame);
      resize.disconnect();
      overlays.disconnect();
      window.removeEventListener("resize", update);
      void hideCodeView().catch(showError);
    };
  }, [zoom]);

  const { installed, latest, refresh } = useVersions();
  const { external, check: checkExternal } = useExternalApp();

  // T3 going away while the page is open (its app quit, or crashed): start
  // Forgor's own server and reconnect, instead of showing a dead connection.
  useEffect(() => {
    const timer = setInterval(() => {
      void codeStatus()
        .then((s) => {
          if (!s.running && s.installed && !s.external) void onReconnect();
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [onReconnect]);
  const [updating, setUpdating] = useState(false);
  const canUpdate = !!installed && !!latest && newerVersion(latest, installed);

  const update = async () => {
    const status = await codeStatus().catch(() => null);
    if (status?.managed) {
      const ok = await confirmDialog({
        title: `Update T3 Code to ${latest}?`,
        message: "T3 Code restarts to use the new version: agents that are working right now stop. Your threads are kept.",
        confirmLabel: "Update",
      });
      if (!ok) return;
    }
    setUpdating(true);
    try {
      const result = await updateCode();
      lastCheck = null;
      await refresh();
      if (result.restarted) await reloadCodeView();
      showNotice("T3 Code", result.external ? `${result.message} Restart the T3 Code app to use it.` : result.message || "T3 Code is up to date.");
    } catch (e) {
      showError(e, "Updating T3 Code");
    } finally {
      setUpdating(false);
    }
  };

  const reload = async () => {
    try {
      await startCode(); // T3's own app may have been closed since
      await reloadCodeView();
    } catch {
      await onReconnect();
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="code-page">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
        <SquareCode className="size-3.5" />
        <span className="flex-1 truncate">T3 Code{installed ? ` ${installed}` : ""}</span>
        {(canUpdate || updating) && (
          <button
            className="flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-primary hover:bg-accent disabled:opacity-60"
            onClick={() => void update()}
            disabled={updating}
            data-testid="code-update"
          >
            {updating ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowUpCircle className="size-3.5" />}
            {updating ? "Updating…" : `Update to ${latest}`}
          </button>
        )}
        <Tooltip content="Pair again (when T3 asks for a pairing token)">
          <button className="rounded p-1 hover:bg-accent hover:text-foreground" onClick={() => void pairCodeView().catch(showError)} aria-label="Pair again">
            <KeyRound className="size-3.5" />
          </button>
        </Tooltip>
        <Tooltip content="Reload">
          <button className="rounded p-1 hover:bg-accent hover:text-foreground" onClick={() => void reload()} aria-label="Reload">
            <RotateCw className="size-3.5" />
          </button>
        </Tooltip>
      </div>
      {external && (
        <div className="flex shrink-0 items-center gap-2 border-b bg-amber-500/10 px-3 py-1.5 text-xs" data-testid="code-external">
          <TriangleAlert className="size-3.5 shrink-0 text-amber-500" />
          <span className="flex-1">
            The T3 Code app is running too (also when its window is closed, it keeps going in the background). Use T3 Code through Forgor only: the two share T3&apos;s data and get in each other&apos;s way.
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-6 shrink-0 px-2 text-xs"
            onClick={() =>
              void quitT3App().then(async (ok) => {
                if (!ok) return;
                checkExternal();
                await reloadCodeView().catch(showError);
              })
            }
          >
            Quit it
          </Button>
        </div>
      )}
      <div ref={ref} className="min-h-0 flex-1" />
    </div>
  );
}

function overlaps(a: DOMRect, b: DOMRect) {
  return a.width > 0 && a.height > 0 && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

function Notice({ title, spinner, children }: { title: string; spinner?: boolean; children?: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-8">
      <div className="max-w-md text-sm text-muted-foreground">
        <h2 className="mb-2 flex items-center gap-2 text-base font-semibold text-foreground">
          {spinner ? <Loader2 className="size-4 animate-spin" /> : <SquareCode className="size-4" />}
          {title}
        </h2>
        {children}
      </div>
    </div>
  );
}
