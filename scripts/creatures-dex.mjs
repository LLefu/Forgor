// Writes the creatures starter set as a static API in PokeAPI's v2 layout:
// <out>/<path of --base>/pokemon/1/index.json, …/pokemon/index.json (the whole list), etc.
// Upload the folder anywhere with CORS and set the Dex's API address to --base
// with "Plain files" on. Pictures are read from --sprites in PokeAPI's sprite layout.
//
//   node scripts/creatures-dex.mjs --base https://you.github.io/dex/api/v2/ \
//     --sprites https://raw.githubusercontent.com/you/sprites/main/ --out dex-out
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { buildDex } from "../src/plugins/creatures/dex/build.ts";
import { STARTER } from "../src/plugins/creatures/dex/starter.ts";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const base = arg("base");
const sprites = arg("sprites");
const out = arg("out", "dex-out");
if (!base || !sprites) {
  console.error("Usage: node scripts/creatures-dex.mjs --base <api address> --sprites <sprites repository address> [--cries <address>] [--out <folder>]");
  process.exit(1);
}

const files = buildDex(STARTER, { base, spriteBase: sprites, criesBase: arg("cries") });
const root = new URL(base.endsWith("/") ? base : `${base}/`);
for (const [address, json] of files) {
  const path = new URL(address).pathname;
  const dir = join(out, path);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.json"), JSON.stringify(json, null, 2));
}
console.log(`Wrote ${files.size} files under ${join(out, root.pathname)}`);
