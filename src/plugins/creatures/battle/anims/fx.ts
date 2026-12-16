/** The effect pictures (./fx: our own pixel art, drawn by scripts/creatures-fx.mjs) by file name, as Vite serves them. */
const FILES = import.meta.glob<string>("./fx/*.{png,svg}", { eager: true, query: "?url", import: "default" });

const BY_NAME = new Map(Object.entries(FILES).map(([path, url]) => [path.slice("./fx/".length), url]));

/** An effect image's address; an unknown name gives "" (nothing is drawn, nothing is fetched). */
export function fx(name: string): string {
  return BY_NAME.get(name) ?? "";
}

/** Every effect image's address (preloaded when a battle starts, so the first move doesn't flicker in). */
export const allFx = () => [...BY_NAME.values()];
