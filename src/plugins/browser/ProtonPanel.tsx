import { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound, RotateCw } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { useWebviewPlacement, type Rect } from "@/components/useWebviewPlacement";
import { showError } from "@/components/Toasts";
import { isTauri } from "@/platform/env";
import { hideProtonView, placeProtonView, reloadProtonView, searchProtonView } from "@/platform/browser";
import { mainDomain } from "./address";
import { onPasswordsChanged, onPasswordsOpen, protonSignIn, protonStatus, type ProtonStatus } from "@/platform/passwords";
import { useUI } from "@/app/store";
import { usePluginEnabled } from "../host";
import { tabToShow, tabView } from "./state";

/**
 * The Proton button in the browser's toolbar (while the Proton Pass plugin is on): Proton
 * Pass's own web app (pass.proton.me, src-tauri/src/proton_view.rs) in a panel under it, like
 * the extension's popup. Filling pages is the plugin's popup in the page (browser_fill.rs), whose
 * "Open Proton Pass" opens this panel.
 *
 * One sign-in for both: while Proton Pass's command line (which the fill popup reads) isn't
 * signed in, opening the panel starts its sign-in there (passwords.rs → proton_view.rs), and
 * signing in on that account page signs Pass's web app in too.
 */

/** Hook: Proton Pass's command-line sign-in and how many logins Forgor read, kept current. */
export function useProtonStatus(): ProtonStatus | null {
  const [status, setStatus] = useState<ProtonStatus | null>(null);
  useEffect(() => {
    let alive = true;
    const read = () => void protonStatus().then((s) => alive && setStatus(s), showError);
    read();
    const stop = onPasswordsChanged(read);
    window.addEventListener("focus", read);
    return () => {
      alive = false;
      stop();
      window.removeEventListener("focus", read);
    };
  }, []);
  return status;
}

let panelWanted = false;
const panelListeners = new Set<() => void>();

/** Shows a browser tab with the Proton panel open (from the plugin's settings: Sign in). */
export function openProtonPanel() {
  panelWanted = true;
  useUI.getState().setView(tabView(tabToShow()));
  panelListeners.forEach((fn) => fn());
}
export function ProtonButton({ url, tab }: { url: string; tab: string }) {
  return usePluginEnabled("proton-pass") ? <ProtonMenu url={url} tab={tab} /> : null;
}

function ProtonMenu({ url, tab }: { url: string; tab: string }) {
  const [open, setOpen] = useState(false);
  const show = (on: boolean) => {
    setOpen(on);
    // Opened on a site: Pass shows its logins (on the new tab page the search stays as it was).
    const domain = mainDomain(url);
    if (on && domain) void searchProtonView(domain).catch(() => {});
  };
  const showRef = useRef(show);
  showRef.current = show;
  useEffect(() => onPasswordsOpen((from) => from === tab && showRef.current(true)), [tab]);
  // Asked from the settings: the tab in front takes it.
  useEffect(() => {
    const take = () => {
      if (!panelWanted || !isBrowserTabInFront(tab)) return;
      panelWanted = false;
      showRef.current(true);
    };
    take();
    panelListeners.add(take);
    return () => void panelListeners.delete(take);
  }, [tab]);
  return (
    <Popover open={open} onOpenChange={show}>
      <Tooltip content="Proton Pass">
        <PopoverTrigger asChild>
          <Button size="icon" variant="ghost" aria-label="Proton Pass" className="shrink-0" data-testid="browser-proton">
            <KeyRound />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        className="flex h-[480px] w-[720px] max-w-[calc(100vw-24px)] flex-col overflow-hidden p-0"
        // Not on the reload button (its tooltip showed the moment the panel opened): Proton's page is what you use.
        onOpenAutoFocus={(e) => e.preventDefault()}
        data-testid="browser-proton-panel"
      >
        <ProtonView open={open} />
      </PopoverContent>
    </Popover>
  );
}

function isBrowserTabInFront(tab: string): boolean {
  const v = useUI.getState().view;
  return !!v && v.kind === "plugin" && v.param === tab;
}

function ProtonView({ open }: { open: boolean }) {
  const area = useRef<HTMLDivElement>(null);
  const status = useProtonStatus();
  const needsSignIn = !!status?.installed && !status.signedIn;
  // Not signed in for filling: sign in here (once per opening), which also signs this page in.
  const started = useRef(false);
  useEffect(() => {
    if (!open) started.current = false;
    else if (needsSignIn && !started.current) {
      started.current = true;
      void protonSignIn().catch(showError);
    }
  }, [open, needsSignIn]);
  const place = useCallback((rect: Rect, zoom: number) => placeProtonView(rect, zoom), []);
  useWebviewPlacement(area, place, hideProtonView, "proton");
  return (
    <>
      <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
        <KeyRound className="size-3.5" />
        <span className="flex-1">{needsSignIn ? "Proton Pass · signing in here also fills passwords in sign-in fields" : "Proton Pass"}</span>
        <Tooltip content="Reload Proton Pass">
          <button type="button" className="rounded p-1 hover:bg-foreground/[0.06]" aria-label="Reload Proton Pass" onClick={() => void reloadProtonView().catch(showError)}>
            <RotateCw className="size-3.5" />
          </button>
        </Tooltip>
      </div>
      <div ref={area} className="relative min-h-0 flex-1" data-testid="browser-proton-view">
        {!isTauri() && <p className="p-4 text-sm text-muted-foreground">Proton Pass shows here in the desktop app.</p>}
      </div>
    </>
  );
}
