// Packs dist/ (after `vite build`) into <id>-<version>.zip: what Forgor installs
// (Plugins → Install from zip, or Update from zip in the plugin's panel).
//
// Every change gets its own zip with a higher version: when <id>-<version>.zip
// already exists with different contents, the patch version in manifest.json
// goes up by itself (0.1.0 → 0.1.1) and the new zip gets that version. When
// nothing changed, it says so and writes nothing. New features (0.2.0) or
// breaking changes (1.0.0): raise the version in manifest.json yourself first.
import fs from "node:fs";
import path from "node:path";
import { unzipSync, zipSync } from "fflate";

const manifest = JSON.parse(fs.readFileSync("manifest.json", "utf8"));
if (!/^\d+\.\d+\.\d+$/.test(manifest.version ?? "")) throw new Error(`manifest.json: version must be x.y.z (it is "${manifest.version}").`);

const files = {};
for (const name of ["main.js", "styles.css"]) {
  const file = path.join("dist", name);
  if (fs.existsSync(file)) files[name] = new Uint8Array(fs.readFileSync(file));
}
// The icon file next to manifest.json: shown in the store and on the plugin's card.
for (const name of ["icon.svg", "icon.png"]) {
  if (fs.existsSync(name)) {
    files[name] = new Uint8Array(fs.readFileSync(name));
    break;
  }
}
// The service's own logo, shown when the user picks "Original logos" (Settings → Appearance → Plugin icons).
for (const name of ["favicon.svg", "favicon.png"]) {
  if (fs.existsSync(name)) {
    files[name] = new Uint8Array(fs.readFileSync(name));
    break;
  }
}
if (!files["main.js"]) throw new Error("dist/main.js is missing: run `vite build` first (npm run zip does both).");

const zipName = (version) => `${manifest.id}-${version}.zip`;
const manifestFile = (m) => new TextEncoder().encode(JSON.stringify(m, null, 2) + "\n");
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Whether the zip holds exactly these files and this manifest (its version aside). */
function unchanged(zip) {
  const old = unzipSync(new Uint8Array(fs.readFileSync(zip)));
  const { version: _a, ...oldManifest } = JSON.parse(new TextDecoder().decode(old["manifest.json"] ?? new Uint8Array()) || "{}");
  const { version: _b, ...newManifest } = manifest;
  if (JSON.stringify(oldManifest) !== JSON.stringify(newManifest)) return false;
  const names = Object.keys(files);
  const oldNames = Object.keys(old).filter((n) => n !== "manifest.json");
  return names.length === oldNames.length && names.every((n) => old[n] && same(old[n], files[n]));
}

const existing = zipName(manifest.version);
if (fs.existsSync(existing)) {
  if (unchanged(existing)) {
    console.log(`Nothing changed since ${existing}: no new zip.`);
    process.exit(0);
  }
  // Changed since that zip: a new patch version, written back to manifest.json.
  const [major, minor, patch] = manifest.version.split(".").map(Number);
  const before = manifest.version;
  manifest.version = `${major}.${minor}.${patch + 1}`;
  fs.writeFileSync("manifest.json", manifestFile(manifest));
  console.log(`${before} → ${manifest.version} (changed since ${existing}).`);
}

files["manifest.json"] = manifestFile(manifest);
const out = zipName(manifest.version);
fs.writeFileSync(out, zipSync(files, { level: 9 }));
console.log(`${out} (${Math.round(fs.statSync(out).size / 1024)} KB): install it in Forgor with Plugins → Install from zip (or Update from zip in its panel).`);
