import { isTauri } from "./env";
import { onTauriEvent } from "./events";

/** A link middle-clicked in a site's tab; `from` is its webview (`slack`, `gmail`, `calendar`, `meet`, `hubspot`, `code`). */
export interface ClickedLink {
  url: string;
  from: string;
}

const fakeListeners = new Set<(link: ClickedLink) => void>();

/** Links middle-clicked inside the child webviews (Rust `middle_click.rs`). */
export function onMiddleClickedLink(cb: (link: ClickedLink) => void): () => void {
  if (isTauri()) return onTauriEvent<ClickedLink>("link://open", cb);
  fakeListeners.add(cb);
  return () => fakeListeners.delete(cb);
}

/** Browser build/e2e: as if a link was middle-clicked in that webview. */
export const fakeMiddleClick = (url: string, from: string) => fakeListeners.forEach((cb) => cb({ url, from }));
