import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { showError } from "@/components/Toasts";
import DEFAULT_SKILL from "./skill/SKILL.md?raw";

/**
 * The hours skill Claude reads (SKILL.md). Forgor ships a default
 * (skill/SKILL.md, the workflow only); the user can edit it in Exact's
 * settings, and then their copy is used instead (plugin storage `skill`; null
 * = the default, so Forgor's updates to it arrive). Bikkelhart's IDs aren't in
 * it: they're compiled into the app (exact.rs `COMPANY`, references/company.md),
 * because this repo is public. Every run writes the skill to Claude's folder.
 */

export { DEFAULT_SKILL };

const PLUGIN = "exact";
const KEY = "skill";

export const useSkill = create<{ loaded: boolean; edited: string | null }>(() => ({ loaded: false, edited: null }));

export async function loadSkill(): Promise<string> {
  if (!useSkill.getState().loaded) {
    const saved = await getPluginValue<string | null>(PLUGIN, KEY, null);
    useSkill.setState({ loaded: true, edited: typeof saved === "string" && saved.trim() ? saved : null });
  }
  return useSkill.getState().edited ?? DEFAULT_SKILL;
}

/** Saves the user's version; the default's own text (or nothing) goes back to following Forgor's default. */
export async function saveSkill(text: string): Promise<void> {
  const edited = !text.trim() || text === DEFAULT_SKILL ? null : text;
  useSkill.setState({ loaded: true, edited });
  try {
    await setPluginValue(PLUGIN, KEY, edited);
  } catch (e) {
    showError(e, "Couldn't save the hours skill");
  }
}

export const resetSkill = () => saveSkill(DEFAULT_SKILL);
