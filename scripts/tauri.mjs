// Runs the Tauri CLI. `tauri dev` gets tauri.dev.conf.json merged in: its own
// app identifier, so dev has a separate database and settings (and notes in
// dev-vault/) and runs next to an installed Forgor instead of handing off to it.
// Gmail Forgor's Google OAuth client is compiled in from FORGOR_GMAIL_CLIENT_ID/_SECRET (not in
// the public repo); locally they come from ~/.tauri/forgor-gmail.json when not already set.
// Exact's company IDs (the hours skill's references/company.md) likewise: FORGOR_EXACT_REFERENCE, locally
// from ~/.tauri/forgor-exact-reference.md.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const gmailClient = join(homedir(), ".tauri", "forgor-gmail.json");
if (existsSync(gmailClient)) {
  for (const [key, value] of Object.entries(JSON.parse(readFileSync(gmailClient, "utf8")))) {
    if (key.startsWith("FORGOR_GMAIL_") && !process.env[key]) process.env[key] = String(value);
  }
}

const exactReference = join(homedir(), ".tauri", "forgor-exact-reference.md");
if (existsSync(exactReference) && !process.env.FORGOR_EXACT_REFERENCE) process.env.FORGOR_EXACT_REFERENCE = readFileSync(exactReference, "utf8");

const args = process.argv.slice(2);
if (args[0] === "dev" && !args.includes("--config") && !args.includes("-c")) {
  args.splice(1, 0, "--config", "src-tauri/tauri.dev.conf.json");
}
const { status } = spawnSync(process.execPath, ["node_modules/@tauri-apps/cli/tauri.js", ...args], { stdio: "inherit" });
process.exit(status ?? 1);
