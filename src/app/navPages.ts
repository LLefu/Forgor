import type { View } from "./store";

/**
 * What each plugin's sidebar entry is called and opens, as last drawn by
 * `NavItem` (plugins draw their own, so only the drawn item knows its label:
 * Bitbucket's says "Pull requests"). Kept after it unmounts, so a page hidden
 * from the sidebar is still found by search once it was shown this session.
 */
const seen = new Map<string, { label: string; target: View }>();

export function rememberNavItem(label: string, target: View) {
  if (target.kind === "plugin") seen.set(target.plugin, { label, target });
}

export const navItemOf = (pluginId: string) => seen.get(pluginId);
