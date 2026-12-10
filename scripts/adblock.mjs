// Builds the Browser's ad blocker (macOS): the two JS bundles from AdGuard's
// npm packages and the Swift helper around AdGuard's SafariConverterLib.
// Run by src-tauri/build.rs on macOS; outputs in src-tauri/adblock/gen and
// src-tauri/adblock/out (all gitignored).
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, readdirSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "rolldown";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "src-tauri", "adblock");
const gen = join(dir, "gen");
mkdirSync(gen, { recursive: true });

async function bundle(entry, out, name) {
  const result = await build({
    input: join(dir, "js", entry),
    cwd: root,
    write: false,
    platform: "browser",
    output: { format: "iife", name, minify: true },
  });
  const code = result.output[0].code;
  const file = join(gen, out);
  // Rewrite only when changed, so Cargo's rerun check stays quiet.
  if (!existsSync(file) || readFileSync(file, "utf8") !== code) writeFileSync(file, code);
}

await bundle("scriptlets.js", "scriptlets.js", "forgorScriptlets");
await bundle("page.js", "page.js", "forgorAdguardPage");

// The helper and its resource bundle go to src-tauri/adblock/out (what the app bundles).
// `--arch arm64|x86_64` builds for that Mac (build.rs passes the target's), else this
// Mac's; `--universal` builds both and joins them with lipo (releases are Apple Silicon only).
if (process.platform === "darwin" && !process.argv.includes("--js-only")) {
  const universal = process.argv.includes("--universal");
  const archAt = process.argv.indexOf("--arch");
  const own = archAt > 0 ? process.argv[archAt + 1] : process.arch === "x64" ? "x86_64" : "arm64";
  if (own !== "arm64" && own !== "x86_64") throw new Error(`--arch: arm64 or x86_64, not ${own}`);
  const arches = universal ? ["arm64", "x86_64"] : [own];
  const built = arches.map((arch) => {
    const triple = `${arch}-apple-macosx12.0`;
    execFileSync("swift", ["build", "-c", "release", "--package-path", dir, "--triple", triple], { stdio: "inherit" });
    return join(dir, ".build", `${arch}-apple-macosx`, "release");
  });
  const out = join(dir, "out");
  mkdirSync(out, { recursive: true });
  const exe = join(out, "ForgorAdblock");
  const tmp = `${exe}.new`;
  execFileSync("lipo", ["-create", ...built.map((b) => join(b, "ForgorAdblock")), "-output", tmp]);
  if (!existsSync(exe) || !readFileSync(exe).equals(readFileSync(tmp))) renameSync(tmp, exe);
  else rmSync(tmp);
  const bundleName = "swift-psl_PublicSuffixList.bundle";
  rmSync(join(out, bundleName), { recursive: true, force: true });
  cpSync(join(built[0], bundleName), join(out, bundleName), { recursive: true });
  // SwiftPM copies them read-only, and Tauri can't copy read-only files over its earlier copies.
  for (const f of readdirSync(join(out, bundleName))) chmodSync(join(out, bundleName, f), 0o644);
}
