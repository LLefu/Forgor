/** True inside the Tauri desktop shell (kept separate so Tauri APIs are only loaded when needed). */
export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/**
 * Dev only: the browser build normally uses fakes for online services; `?live` in its address makes
 * Creatures' players and duels talk to the real store, so a browser tab can play the dev app.
 * Read once at load (the app may change the address later).
 */
const live = import.meta.env.DEV && typeof location !== "undefined" && new URLSearchParams(location.search).has("live");
export function liveInBrowser(): boolean {
  return live;
}
