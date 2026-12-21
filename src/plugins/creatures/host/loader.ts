import * as ed from "@noble/ed25519";
import { HOST_API, type GameIndex, type GameManifest, type GameModule } from "./contract";
import { GAME_PUBLIC_KEY, GAME_RELEASES } from "./keys";

/**
 * Finding, downloading, checking and running game bundles. Shared by the standalone app and Forgor
 * (copied there as it is). A published version (scripts/publish-game.mjs) is a folder on the public
 * releases repo: manifest.json (version, contract level, every file's SHA-256), manifest.sig (an
 * Ed25519 signature of manifest.json's exact bytes, by the key only CI holds) and the files.
 *
 * The code runs with the app's full powers, so nothing is run that the signature doesn't cover: the
 * manifest is checked against the built-in public key, every file against the manifest, at download
 * and again before running a cached copy.
 */

/** A downloaded game version, as kept by the app (its own storage) between runs. */
export interface GamePackage {
  /** manifest.json's exact text (what the signature is over). */
  manifest: string;
  /** manifest.sig (base64). */
  signature: string;
  /** Every file's text, by name. */
  files: Record<string, string>;
}

/** Newer than? Plain major.minor.patch. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

const hex = (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (s: string) => new Uint8Array(s.match(/../g)!.map((h) => parseInt(h, 16)));
const fromBase64 = (s: string) => Uint8Array.from(atob(s.trim()), (c) => c.charCodeAt(0));
const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));

/** Checks the signature and every file; returns the manifest. Throws when anything doesn't match. */
export async function verifyPackage(pkg: GamePackage, publicKey = GAME_PUBLIC_KEY): Promise<GameManifest> {
  const ok = await ed.verifyAsync(fromBase64(pkg.signature), new TextEncoder().encode(pkg.manifest), fromHex(publicKey)).catch(() => false);
  if (!ok) throw new Error("The game update's signature doesn't match.");
  const manifest = JSON.parse(pkg.manifest) as GameManifest;
  if (!manifest.files[manifest.main]) throw new Error("The game update has no entry file.");
  for (const [name, hash] of Object.entries(manifest.files)) {
    const text = pkg.files[name];
    if (text === undefined || (await sha256(text)) !== hash) throw new Error(`The game update's file ${name} doesn't match.`);
  }
  return manifest;
}

async function fetchText(url: string, timeoutMs = 30_000): Promise<string> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} answered ${res.status}`);
  return res.text();
}

/** The newest published version this app can run (contract level ≤ ours), or null. */
export async function latestGame(hostApi = HOST_API, base = GAME_RELEASES): Promise<GameIndex["versions"][number] | null> {
  const index = JSON.parse(await fetchText(`${base}/index.json?t=${Date.now()}`, 15_000)) as GameIndex;
  const fitting = (index.versions ?? []).filter((v) => v.hostApi <= hostApi && /^\d+\.\d+\.\d+$/.test(v.version));
  fitting.sort((a, b) => compareVersions(b.version, a.version));
  return fitting[0] ?? null;
}

/** Downloads one published version and checks it. */
export async function downloadGame(entry: { path: string }, base = GAME_RELEASES): Promise<{ pkg: GamePackage; manifest: GameManifest }> {
  if (!/^[\w.-]+(\/[\w.-]+)*$/.test(entry.path) || entry.path.includes("..")) throw new Error("A game version has a strange path.");
  const dir = `${base}/${entry.path}`;
  const [manifestText, signature] = await Promise.all([fetchText(`${dir}/manifest.json`), fetchText(`${dir}/manifest.sig`)]);
  // Checked before any file is fetched: the file list comes from a signed manifest only.
  const ok = await ed.verifyAsync(fromBase64(signature), new TextEncoder().encode(manifestText), fromHex(GAME_PUBLIC_KEY)).catch(() => false);
  if (!ok) throw new Error("The game update's signature doesn't match.");
  const listed = JSON.parse(manifestText) as GameManifest;
  const files: Record<string, string> = {};
  await Promise.all(
    Object.keys(listed.files).map(async (name) => {
      if (!/^[\w.-]+$/.test(name)) throw new Error(`The game update lists a strange file: ${name}`);
      files[name] = await fetchText(`${dir}/${name}`, 120_000);
    }),
  );
  const pkg = { manifest: manifestText, signature, files };
  return { pkg, manifest: await verifyPackage(pkg) };
}

/** The modules a bundle gets from the app (`require`): one React for both, or hooks break. */
export type SharedModules = Record<string, unknown>;

/**
 * Runs a checked package's entry (CommonJS, like Forgor's community plugins) and returns its
 * exports. Chunks (`require("./x.js")`, the battle engine's) run on first use. Its CSS files are
 * added to the page (`injectCss`; removed by the returned `remove`).
 */
export function runGame(pkg: GamePackage, manifest: GameManifest, shared: SharedModules): { game: GameModule; removeCss: () => void } {
  const cache = new Map<string, unknown>();
  const load = (name: string): unknown => {
    if (cache.has(name)) return cache.get(name);
    const code = pkg.files[name];
    if (code === undefined) throw new Error(`The game has no file ${name}.`);
    const module = { exports: {} as Record<string, unknown> };
    cache.set(name, module.exports); // cycles see the exports so far, like Node
    const req = (id: string) => {
      if (id in shared) return shared[id];
      if (id.startsWith("./")) return load(id.slice(2));
      throw new Error(`The game asked for ${id}, which the app doesn't give.`);
    };
    new Function("module", "exports", "require", `${code}\n//# sourceURL=crinkle-game://${manifest.version}/${name}`)(module, module.exports, req);
    cache.set(name, module.exports);
    return module.exports;
  };
  const styles = Object.keys(manifest.files)
    .filter((n) => n.endsWith(".css"))
    .map((n) => {
      const el = document.createElement("style");
      el.dataset.crinkleGame = manifest.version;
      el.textContent = pkg.files[n];
      document.head.appendChild(el);
      return el;
    });
  try {
    const game = load(manifest.main) as GameModule;
    if (typeof game?.setup !== "function" || typeof game.start !== "function" || !game.GamePage) throw new Error("The game bundle doesn't look like a game.");
    return { game, removeCss: () => styles.forEach((s) => s.remove()) };
  } catch (e) {
    styles.forEach((s) => s.remove());
    throw e;
  }
}
