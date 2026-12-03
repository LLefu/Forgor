import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { showError } from "@/components/Toasts";

/**
 * The user's own details and rules for the hours skill, as Forgor settings
 * (the plugin's panel and the Exact page) instead of the skill's "Eigen
 * regels" section: in claude.ai that section is where the skill remembers
 * things, but Claude Code can't edit skill files, and a setting can be seen
 * and changed. Forgor sends them with every run (in forgor/context.md); Claude
 * fills missing details and adds rules it learns with a `forgor-instellingen`
 * block in its answer, which Forgor saves and takes out of the text.
 */

export interface Profile {
  name: string;
  slackId: string;
  employeeId: string;
  /** Normal hours per day. */
  hoursPerDay: number;
  /** ISO weekdays worked, 1 = Monday … 7 = Sunday. */
  workdays: number[];
  /** Rules learned from corrections or added by the user ("Forgor work → BH · Overig"). */
  rules: string[];
}

export const EMPTY_PROFILE: Profile = { name: "", slackId: "", employeeId: "", hoursPerDay: 8, workdays: [1, 2, 3, 4, 5], rules: [] };

const KEY = "profile";
const PLUGIN = "exact";

export const useProfile = create<{ loaded: boolean; profile: Profile }>(() => ({ loaded: false, profile: EMPTY_PROFILE }));

export async function loadProfile(): Promise<Profile> {
  if (!useProfile.getState().loaded) {
    const saved = await getPluginValue<Partial<Profile>>(PLUGIN, KEY, {});
    useProfile.setState({ loaded: true, profile: { ...EMPTY_PROFILE, ...saved } });
  }
  return useProfile.getState().profile;
}

export function updateProfile(patch: Partial<Profile>) {
  const profile = { ...useProfile.getState().profile, ...patch };
  useProfile.setState({ profile });
  setPluginValue(PLUGIN, KEY, profile).catch((e) => showError(e, "Couldn't save your Exact settings"));
}

const DAYS = ["maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag", "zondag"];
const unknown = (v: string) => v.trim() || "nog onbekend";

/** The settings as the first part of forgor/context.md. */
export function profileMarkdown(p: Profile): string {
  const rules = p.rules.length ? p.rules.map((r) => `- ${r}`).join("\n") : "(nog geen)";
  return [
    "# Instellingen van de gebruiker in Forgor",
    "",
    "Deze gaan voor de sectie Eigen regels in de skill (die je niet kunt wijzigen).",
    "",
    `- Naam: ${unknown(p.name)}`,
    `- Slack-ID: ${unknown(p.slackId)}`,
    `- Exact EmployeeID: ${unknown(p.employeeId)}`,
    `- Normale uren per dag: ${String(p.hoursPerDay).replace(".", ",")}`,
    `- Werkdagen: ${p.workdays.length ? p.workdays.map((d) => DAYS[d - 1]).join(", ") : "nog onbekend"}`,
    "- Urenmap: weeks/ in de werkmap",
    "",
    "## Eigen regels",
    "",
    rules,
    "",
  ].join("\n");
}

const BLOCK = /```forgor-instellingen\s*\n([\s\S]*?)```\s*/g;

export interface ProfileUpdate {
  name?: string;
  slackId?: string;
  employeeId?: string;
  hoursPerDay?: number;
  workdays?: number[];
  rules?: string[];
}

const text = (v: unknown, max = 120) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined);

/** Claude's `forgor-instellingen` blocks in a text: what they say, and the text without them. */
export function takeProfileBlocks(input: string): { update: ProfileUpdate | null; text: string } {
  let update: ProfileUpdate | null = null;
  const cleaned = input.replace(BLOCK, (match: string, body: string) => {
    try {
      const j = JSON.parse(body) as Record<string, unknown>;
      const u: ProfileUpdate = { ...update };
      u.name = text(j.naam ?? j.name) ?? u.name;
      u.slackId = text(j.slackId) ?? u.slackId;
      u.employeeId = text(j.employeeId) ?? u.employeeId;
      const hours = Number(j.urenPerDag ?? j.hoursPerDay);
      if (Number.isFinite(hours) && hours > 0 && hours <= 24) u.hoursPerDay = hours;
      const days = j.werkdagen ?? j.workdays;
      if (Array.isArray(days)) {
        const d = days.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
        if (d.length) u.workdays = [...new Set(d)].sort();
      }
      const rules = j.regels ?? j.rules;
      if (Array.isArray(rules)) u.rules = [...(u.rules ?? []), ...rules.map((r) => text(r, 300)).filter((r): r is string => !!r)];
      update = u;
    } catch {
      // Not valid JSON: leave the text as it was.
      return match;
    }
    return "";
  });
  return { update, text: cleaned.trim() };
}

/**
 * Claude's update on the settings: details only where they're empty (the
 * user's own entries win), rules added unless already there.
 */
export function mergeProfile(p: Profile, u: ProfileUpdate): Profile {
  const out = { ...p };
  if (u.name && !p.name.trim()) out.name = u.name;
  if (u.slackId && !p.slackId.trim()) out.slackId = u.slackId;
  if (u.employeeId && !p.employeeId.trim()) out.employeeId = u.employeeId;
  if (u.hoursPerDay !== undefined && p.hoursPerDay === EMPTY_PROFILE.hoursPerDay) out.hoursPerDay = u.hoursPerDay;
  if (u.workdays && p.workdays.join() === EMPTY_PROFILE.workdays.join()) out.workdays = u.workdays;
  if (u.rules?.length) out.rules = [...p.rules, ...u.rules.filter((r) => !p.rules.some((x) => x.toLowerCase() === r.toLowerCase()))];
  return out;
}
