import { isTauri } from "./env";

/**
 * A website's icon (src-tauri/src/favicon.rs: the page's own icon list, else
 * /favicon.ico; public websites only), as an image data URL. The browser
 * build makes one up from the name (e2e: `__wn.fakeFavicon.fail` for errors).
 */
export async function fetchFavicon(address: string): Promise<string> {
  if (isTauri()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<string>("favicon_fetch", { address });
  }
  const host = address.trim().replace(/^https?:\/\//, "").split("/")[0];
  if (!host.includes(".")) throw new Error(`“${address.trim()}” isn't a web address.`);
  if (fakeFavicon.fail) throw new Error(`${host} has no icon Forgor could find.`);
  fakeFavicon.asked.push(host);
  const letter = host.replace(/^www\./, "")[0]?.toUpperCase() ?? "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" rx="12" fill="#2563eb"/><text x="32" y="44" font-size="36" text-anchor="middle" fill="#fff" font-family="sans-serif">${letter}</text></svg>`;
  return `data:image/svg+xml;base64,${btoa(svg)}`;
}

export const fakeFavicon = { fail: false, asked: [] as string[] };
