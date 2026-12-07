import { isTauri } from "./env";
import { ctx } from "@/data/context";

/** Reveal a vault item in Windows Explorer / macOS Finder (desktop only). */
export async function revealInOs(vaultPath: string) {
  if (!isTauri()) {
    // Browser build only (no file system); alert() is avoided because macOS webviews don't support it.
    console.info(`In the desktop app this opens: ${vaultPath}`);
    return;
  }
  const { revealItemInDir } = await import("@tauri-apps/plugin-opener");
  const root = ctx().vault.rootLabel;
  const sep = root.includes("\\") ? "\\" : "/";
  await revealItemInDir(vaultPath ? root + sep + vaultPath.split("/").join(sep) : root);
}

/** Open an external URL (http/mailto) in the default browser. */
export async function openExternal(url: string) {
  if (!isTauri()) {
    window.open(url, "_blank", "noopener");
    return;
  }
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

/** Several web links in one new window of the default browser (each the usual way when it can't). */
export async function openLinksWindow(urls: string[]) {
  if (!isTauri()) {
    fakeOpenedWindows.push(urls);
    for (const url of urls) window.open(url, "_blank", "noopener");
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_links_window", { urls });
}

/** Browser build: what "Open N links" sent to a new window (e2e). */
export const fakeOpenedWindows: string[][] = [];

/** Open a vault file (e.g. an attachment) with its default app, like double-clicking it. */
export async function openVaultFile(vaultPath: string) {
  if (!isTauri()) {
    window.open(ctx().vault.fileUrl(vaultPath), "_blank", "noopener");
    return;
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const root = ctx().vault.rootLabel;
  const sep = root.includes("\\") ? "\\" : "/";
  // Rust refuses programs and scripts, and files outside the notes folder (src-tauri/src/access.rs).
  await invoke("open_path", { path: root + sep + vaultPath.split("/").join(sep) });
}
