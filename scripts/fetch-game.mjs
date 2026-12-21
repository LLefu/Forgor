#!/usr/bin/env node
// The Crinkle game copy built into Forgor (src/plugins/creatures/game.ts): the newest published game
// version this Forgor can run, from the public releases repo (LLefu/crinkle-releases), checked against
// the game's signing key and written to public/crinkle-game/ (gitignored), laid out like the releases
// repo: index.json with that one version, and its folder. Runs before `npm run dev` and `npm run build`.
// Offline with a copy already there: keeps it. `--required` (builds) fails without one.
// `--version x.y.z` builds in that version instead of the newest (to try an update in dev).
//   node scripts/fetch-game.mjs [--required] [--version x.y.z]

import { createHash, createPublicKey, verify } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "crinkle-game");
const required = process.argv.includes("--required");
const pinned = process.argv.includes("--version") ? process.argv[process.argv.indexOf("--version") + 1] : null;
const src = (f) => readFileSync(join(root, "src/plugins/creatures/host", f), "utf8");
const HOST_API = Number(/export const HOST_API = (\d+)/.exec(src("contract.ts"))[1]);
const RELEASES = /GAME_RELEASES = "([^"]+)"/.exec(src("keys.ts"))[1];
const PUBLIC_KEY = /GAME_PUBLIC_KEY = "([0-9a-f]{64})"/.exec(src("keys.ts"))[1];

const cmp = (a, b) => {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};
const get = async (url) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.text();
};
const have = () => {
  try {
    return JSON.parse(readFileSync(join(out, "index.json"), "utf8")).versions[0];
  } catch {
    return null;
  }
};

async function main() {
  const index = JSON.parse(await get(`${RELEASES}/index.json?t=${Date.now()}`));
  const fitting = index.versions.filter((v) => v.hostApi <= HOST_API && /^\d+\.\d+\.\d+$/.test(v.version) && /^[\w.-]+(\/[\w.-]+)*$/.test(v.path));
  fitting.sort((a, b) => cmp(b.version, a.version));
  const latest = pinned ? fitting.find((v) => v.version === pinned) : fitting[0];
  if (!latest) throw new Error(pinned ? `No game ${pinned} for host level ${HOST_API}.` : `No game version for host level ${HOST_API}.`);
  if (have()?.version === latest.version && existsSync(join(out, latest.path, "manifest.json"))) return console.log(`[fetch-game] game ${latest.version} is already here`);

  const dir = `${RELEASES}/${latest.path}`;
  const [manifestText, signature] = await Promise.all([get(`${dir}/manifest.json`), get(`${dir}/manifest.sig`)]);
  const key = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), Buffer.from(PUBLIC_KEY, "hex")]), format: "der", type: "spki" });
  if (!verify(null, Buffer.from(manifestText), key, Buffer.from(signature.trim(), "base64"))) throw new Error(`Game ${latest.version}: the signature doesn't match.`);
  const manifest = JSON.parse(manifestText);
  const files = {};
  for (const [name, sha] of Object.entries(manifest.files)) {
    if (!/^[\w.-]+$/.test(name)) throw new Error(`Game ${latest.version} lists a strange file: ${name}`);
    const text = await get(`${dir}/${name}`);
    if (createHash("sha256").update(text).digest("hex") !== sha) throw new Error(`Game ${latest.version}: ${name} doesn't match its manifest.`);
    files[name] = text;
  }

  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, latest.path), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(out, latest.path, name), text);
  writeFileSync(join(out, latest.path, "manifest.json"), manifestText);
  writeFileSync(join(out, latest.path, "manifest.sig"), signature);
  writeFileSync(join(out, "index.json"), JSON.stringify({ versions: [latest] }, null, 2));
  console.log(`[fetch-game] built in: game ${latest.version}`);
}

main().catch((e) => {
  const kept = have();
  if (kept && !required) return console.warn(`[fetch-game] couldn't check for a newer game (${e.message}); keeping ${kept.version}`);
  if (kept && required) return console.warn(`[fetch-game] couldn't check for a newer game (${e.message}); building with ${kept.version}`);
  console.error(`[fetch-game] ${e.message}`);
  if (required) process.exit(1);
  console.warn("[fetch-game] no game copy: the game won't load in this build");
});
