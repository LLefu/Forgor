import { useCallback, useRef, useState, type ReactNode } from "react";
import { RotateCw } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { useWebviewPlacement, type Rect } from "@/components/useWebviewPlacement";
import { showError } from "@/components/Toasts";
import { isTauri } from "@/platform/env";
import type { WebviewLabel } from "@/platform/snapshot";

/**
 * A password manager's own web app in a toolbar panel (Proton Pass, Keeper), filling the panel;
 * `title` adds a slim bar above it (Keeper's account switch) with a reload button.
 */
export function VaultView({
  label,
  name,
  title,
  place,
  hide,
  reload,
  testId,
  defaultHeight,
}: {
  label: WebviewLabel;
  name: string;
  /** A bar above the page (Keeper's account switch), with a reload button; none = the page fills the panel. */
  title?: ReactNode;
  place: (rect: Rect, zoom: number) => Promise<void>;
  hide: () => Promise<void>;
  reload: () => Promise<void>;
  testId: string;
  /** Height in CSS px until the person drags the bottom edge (then it's remembered per `name`). */
  defaultHeight: number;
}) {
  const [height, setHeight] = useHeight(name, defaultHeight);
  const area = useRef<HTMLDivElement>(null);
  const placeRef = useRef(place);
  placeRef.current = place;
  const hideRef = useRef(hide);
  hideRef.current = hide;
  const onPlace = useCallback((rect: Rect, zoom: number) => placeRef.current(rect, zoom), []);
  const onHide = useCallback(() => hideRef.current(), []);
  useWebviewPlacement(area, onPlace, onHide, label);
  return (
    <div className="relative flex flex-col" style={{ height }}>
      {title && (
        <div className="flex h-9 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground">
          <div className="flex min-w-0 flex-1 items-center gap-2">{title}</div>
          <Tooltip content={`Reload ${name}`}>
            <button type="button" className="rounded p-1 hover:bg-foreground/[0.06]" aria-label={`Reload ${name}`} onClick={() => void reload().catch(showError)}>
              <RotateCw className="size-3.5" />
            </button>
          </Tooltip>
        </div>
      )}
      <div ref={area} className="relative min-h-0 flex-1" data-testid={testId}>
        {!isTauri() && <p className="p-4 text-sm text-muted-foreground">{name} shows here in the desktop app.</p>}
      </div>
      <BottomHandle height={height} onHeight={setHeight} name={name} />
    </div>
  );
}

const MIN_HEIGHT = 320;
const key = (name: string) => `forgor.vault-height.${name}`;

function useHeight(name: string, fallback: number): [number, (h: number, save?: boolean) => void] {
  const [height, setState] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(key(name)));
      return saved >= MIN_HEIGHT ? saved : fallback;
    } catch {
      return fallback;
    }
  });
  const set = useCallback(
    (h: number, save = false) => {
      setState(h);
      if (!save) return;
      try {
        localStorage.setItem(key(name), String(Math.round(h)));
      } catch {
        // only a convenience
      }
    },
    [name],
  );
  return [height, set];
}

/**
 * The grab bar along the panel's bottom edge (a strip of its own: the webview draws over anything under it): drags the height (down or back up, never sideways).
 * Pointer capture keeps the moves coming while the pointer is over the webview.
 */
function BottomHandle({ height, onHeight, name }: { height: number; onHeight: (h: number, save?: boolean) => void; name: string }) {
  const drag = useRef<{ y: number; h: number; max: number } | null>(null);
  const clamp = (h: number) => Math.min(Math.max(h, MIN_HEIGHT), drag.current?.max ?? h);
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={`Resize ${name}`}
      className="group flex h-2.5 shrink-0 cursor-ns-resize touch-none items-center justify-center"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const top = e.currentTarget.parentElement?.getBoundingClientRect().top ?? 0;
        const view = e.currentTarget.ownerDocument.defaultView;
        drag.current = { y: e.clientY, h: height, max: Math.max(MIN_HEIGHT, (view?.innerHeight ?? 800) - top - 12) };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (drag.current) onHeight(clamp(drag.current.h + e.clientY - drag.current.y));
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        onHeight(clamp(drag.current.h + e.clientY - drag.current.y), true);
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
        onHeight(height, true);
      }}
      data-testid="vault-resize"
    >
      <span className="h-[3px] w-10 rounded-full bg-foreground/15 transition-colors group-hover:bg-foreground/35" />
    </div>
  );
}
