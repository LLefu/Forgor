import { useEffect } from "react";
import { onMiddleClickedLink } from "@/platform/middleClick";
import { showError } from "@/components/Toasts";
import { onAllWindows } from "./allWindows";
import { openLinkInNewTab } from "./links";
import { useUI } from "./store";

/** Which tab shows each child webview (its plugin and page). */
const WEBVIEW_PAGES: Record<string, { plugin: string; page: string }> = {
  slack: { plugin: "slack-forgor", page: "main" },
  gmail: { plugin: "gmail-forgor", page: "main" },
  calendar: { plugin: "google-calendar", page: "main" },
  meet: { plugin: "google-calendar", page: "meet" },
  hubspot: { plugin: "hubspot", page: "main" },
  code: { plugin: "code", page: "main" },
};

function tabOfWebview(from: string): string | null {
  const page = WEBVIEW_PAGES[from];
  if (!page) return null;
  return useUI.getState().tabs.find((t) => t.view?.kind === "plugin" && t.view.plugin === page.plugin && t.view.page === page.page)?.id ?? null;
}

/** The web link a mouse event is on (null: none, or something already took the click). */
function webLinkOf(e: MouseEvent): string | null {
  if (e.button !== 1 || e.defaultPrevented) return null;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || !/^https?:$/.test(a.protocol)) return null;
  return a.href;
}

/**
 * Middle click on a web link opens it in a new tab (`openLinkInNewTab`):
 * in Forgor's own pages (every window), and in the sites' tabs, whose pages
 * report it (`onMiddleClickedLink`). Links that open notes etc. take their
 * own middle clicks (`noteLinkProps`) and are left alone.
 */
export function useMiddleClickLinks(): void {
  useEffect(() => {
    let last = { href: "", at: 0 };
    // auxclick where the engine sends it, click (button 1) where it doesn't: whichever comes first.
    const onClick = (e: MouseEvent) => {
      const href = webLinkOf(e);
      if (!href) return;
      e.preventDefault();
      const now = Date.now();
      if (last.href === href && now - last.at < 500) return;
      last = { href, at: now };
      // The split view clicked in is the active one by now (pointerdown), so its tab is the one in front.
      void openLinkInNewTab(href).catch(showError);
    };
    const onPress = (e: MouseEvent) => {
      if (e.button === 1 && (e.target as Element | null)?.closest?.("a[href]")) e.preventDefault();
    };
    const stops = [
      onAllWindows("auxclick", onClick),
      onAllWindows("click", onClick),
      onAllWindows("mousedown", onPress),
      onMiddleClickedLink(({ url, from }) => void openLinkInNewTab(url, { near: tabOfWebview(from) }).catch(showError)),
    ];
    return () => stops.forEach((stop) => stop());
  }, []);
}
