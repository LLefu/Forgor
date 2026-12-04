import type { HubAccount, HubProject } from "@/platform/hubspot";

/**
 * A project's npm scripts as buttons. The scripts stay the project's own (they
 * hold the webpack + watch steps and the branch rules); Forgor only sorts them
 * and asks first when one reaches a live account or overwrites local files.
 */

export type Group = "dev" | "watch" | "upload" | "deploy" | "fetch" | "other";

export interface Action {
  script: string;
  command: string;
  group: Group;
  /** The account the script names (`--account=live`), null: the CLI's default. */
  account: string | null;
  /** A short label for menus: the account, or what's left of the name. */
  label: string;
  /** Why it asks first (null: it doesn't). */
  confirm: string | null;
}

const GROUPS: [Group, RegExp][] = [
  ["dev", /^(start|dev|serve)$/],
  ["watch", /^watch/],
  ["upload", /^upload/],
  ["deploy", /^deploy/],
  ["fetch", /^fetch/],
];

/** Accounts that hold the real site. */
const LIVE = /live|prod|productie|production|main/i;
/** Accounts that are safe to try things in; any other account asks first. */
const SAFE = /sandbox|develop|dev\b|demo|test/i;

export function accountIn(command: string): string | null {
  const m = /(?:--account[= ]|(?:^|\s)-a\s+)["']?([\w.-]+)/.exec(command);
  return m ? m[1] : null;
}

/** "watch-live-remove" in the watch group → "live-remove"; "watch" → "default". */
function labelOf(script: string, group: Group, account: string | null): string {
  if (group === "other" || group === "dev") return script;
  const rest = script.replace(new RegExp(`^${group}[-:]?`), "");
  return rest || account || "default";
}

/** Which account a name or id from the scripts or config means. */
export function findAccount(project: HubProject, nameOrId: string | null): HubAccount | null {
  const key = nameOrId ?? project.defaultAccount;
  if (!key) return null;
  return project.accounts.find((a) => a.name === key || String(a.id) === key) ?? null;
}

export const accountLabel = (a: HubAccount) => (a.name ? `${a.name} (${a.id})` : String(a.id));

export function actionsOf(project: HubProject, platform = typeof navigator === "undefined" ? "" : navigator.platform): Action[] {
  const windows = /Win/.test(platform);
  return project.scripts
    .filter(([name]) => name !== "prepare" && name !== "postinstall" && (windows || !/-windows(-|$)/.test(name)))
    .map(([script, command]) => {
      const group = GROUPS.find(([, re]) => re.test(script))?.[0] ?? "other";
      const account = accountIn(command);
      return { script, command, group, account, label: labelOf(script, group, account), confirm: confirmFor(project, command, group, account) };
    });
}

function confirmFor(project: HubProject, command: string, group: Group, named: string | null): string | null {
  if (/--overwrite/.test(command)) return "It replaces your local files with HubSpot's.";
  if (!["watch", "upload", "deploy"].includes(group)) return null;
  const account = findAccount(project, named);
  const target = account ? accountLabel(account) : (named ?? project.defaultAccount ?? "the CLI's default account");
  const names = [named, account?.name, named ? null : project.defaultAccount].filter((n): n is string => !!n);
  const live = names.some((n) => LIVE.test(n));
  const safe = !live && names.some((n) => SAFE.test(n));
  if (/--remove/.test(command)) return `It also deletes files in HubSpot (${target}) that you deleted here.`;
  if (group === "deploy") return `It uploads ${project.branch ? `branch ${project.branch}` : "this project"} to ${target}.`;
  if (safe) return null;
  const goes = group === "watch" ? "Every save goes" : "It uploads";
  return live ? `${goes} straight to ${target}, the live account.` : `${goes} straight to ${target}, which isn't a sandbox.`;
}

/** For the bar: the dev server, the watch/upload/deploy menus and the rest. */
export function groupActions(actions: Action[]) {
  const by = (g: Group) => actions.filter((a) => a.group === g);
  return { dev: by("dev")[0] ?? null, watch: by("watch"), upload: by("upload"), deploy: by("deploy"), fetch: by("fetch"), other: [...by("dev").slice(1), ...by("other")] };
}

/** "lucanet-website" → "Lucanet website". */
export const prettyName = (folder: string) => {
  const words = folder.replace(/[-_.]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
