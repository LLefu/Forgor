import type { HubDomain, HubProject } from "@/platform/hubspot";
import { actionsOf, findAccount, type Action, type Group } from "./scripts";

/**
 * Every project has three environments: Sandbox (one account for all
 * projects, a global setting), Accept and Prod (per project, guessed from the
 * accounts' names, changeable in the project's settings). The environment
 * picked in the bar decides which account the buttons and links use.
 */

export type Env = "sandbox" | "accept" | "prod";

export const ENVS: { env: Env; label: string }[] = [
  { env: "sandbox", label: "Sandbox" },
  { env: "accept", label: "Accept" },
  { env: "prod", label: "Prod" },
];

const PROD = /live|prod|productie|production/i;
const ACCEPT = /accept|acc\b|staging/i;
const NOT_PROD = /sandbox|accept|develop|demo|test|staging/i;

/** The words of a project's folder that could name its client ("lucanet-website" → ["lucanet"]). */
const clientWords = (folder: string) =>
  folder
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !["website", "hubspot", "frontend", "theme", "corporate"].includes(w));

/** Accept and Prod accounts guessed from the names (null: none fits; the user picks one). */
export function guessEnvs(project: HubProject, sandbox: number | null): { accept: number | null; prod: number | null } {
  const others = project.accounts.filter((a) => a.id !== sandbox);
  const named = (re: RegExp) => others.find((a) => a.name && re.test(a.name))?.id ?? null;
  const words = clientWords(project.folder);
  const client = others.find((a) => a.name && !NOT_PROD.test(a.name) && words.some((w) => a.name!.toLowerCase().includes(w)))?.id ?? null;
  const fallback = project.kind === "hubl" ? findAccount(project, null) : null;
  const byDefault = fallback && fallback.id !== sandbox && !NOT_PROD.test(fallback.name ?? "") ? fallback.id : null;
  return { accept: named(ACCEPT), prod: named(PROD) ?? client ?? byDefault };
}

/**
 * The project's script of this kind for an account: the one that names it
 * (`watch-sandbox`: `--account=sandbox`), or the plain one when the account is
 * the project's default. Variants that also delete files (`--remove`) never.
 */
export function scriptFor(project: HubProject, group: Group, account: number | null, actions: Action[] = actionsOf(project)): Action | null {
  if (account === null) return null;
  const fits = actions.filter((a) => a.group === group && !/--remove|--overwrite/.test(a.command) && findAccount(project, a.account)?.id === account);
  return fits.sort((a, b) => Number(!a.account) - Number(!b.account) || a.script.length - b.script.length)[0] ?? null;
}

/** Hosts HubSpot gives every account (not the client's own site). */
const HUBSPOT_HOST = /(^|\.)(hs-sites(-[a-z0-9]+)?\.com|hubspotpagebuilder\.[a-z]+|hs-sitesqa\.com|hubspot\.net)$/;

/**
 * The site the Site button opens: the client's own domain that best fits the
 * project, else HubSpot's own; with no domains listed (a sandbox), the
 * account's HubSpot address (`<id>.hs-sites-eu1.com` on EU accounts).
 */
export function pickDomain(domains: HubDomain[], folder: string, account: number, uiDomain: string | null): string {
  const words = clientWords(folder);
  const score = (d: HubDomain) =>
    (HUBSPOT_HOST.test(d.domain) ? 0 : 100) + (words.some((w) => d.domain.includes(w)) ? 20 : 0) + (d.primary ? 10 : 0) + (d.domain.startsWith("www.") ? 5 : 0) - (/^(files|e|email|info|go)\./.test(d.domain) ? 50 : 0);
  const best = [...domains].sort((a, b) => score(b) - score(a))[0]?.domain;
  if (best) return best;
  const region = uiDomain && /^app-([a-z0-9]+)\.hubspot\.com$/.exec(uiDomain)?.[1];
  return `${account}.hs-sites${region ? `-${region}` : ""}.com`;
}
