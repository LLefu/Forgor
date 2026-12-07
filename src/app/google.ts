import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { connectGoogle as signIn, disconnectGoogle as signOut, googleScopes, type GoogleNeed, type GoogleProfile } from "@/platform/gmail";

/**
 * The Google accounts Forgor's Google plugins share (Gmail Forgor, Google Calendar): one sign-in
 * per account (src-tauri/src/gmail.rs keeps its refresh token), one list, so an account added in
 * one plugin is there in the other. A sign-in asks for what every Google plugin that's on needs
 * (`registerGoogleNeeds`); an account that hasn't allowed something yet shows "Allow in Google"
 * in that plugin, which signs it in once more. Built-in plugins only (not plugin API).
 */

const STORE = "google";
const KEY = "accounts";

export const useGoogle = create<{
  /** Connected accounts (addresses, lowercase). */
  accounts: string[];
  /** Per account: what its sign-in allows (asked from Rust; missing = not known yet). */
  granted: Record<string, GoogleNeed[]>;
  loaded: boolean;
}>(() => ({ accounts: [], granted: {}, loaded: false }));

const needs = new Map<string, () => GoogleNeed[]>();

/** A Google plugin's needs while it's on (its `start`): asked for at every sign-in. */
export function registerGoogleNeeds(plugin: string, need: () => GoogleNeed[]): () => void {
  needs.set(plugin, need);
  return () => {
    if (needs.get(plugin) === need) needs.delete(plugin);
  };
}

const wanted = (): GoogleNeed[] => [...new Set([...needs.values()].flatMap((n) => n()))];

let loading: Promise<void> | null = null;
/** Reads the list (once). Before Google Calendar, Gmail Forgor kept the only list: it starts from that one. */
export function loadGoogleAccounts(): Promise<void> {
  loading ??= (async () => {
    let accounts = await getPluginValue<string[] | null>(STORE, KEY, null);
    if (!Array.isArray(accounts)) {
      const gmail = await getPluginValue<{ email?: string }[]>("gmail-forgor", "accounts", []);
      accounts = Array.isArray(gmail) ? gmail.map((a) => a.email).filter((e): e is string => typeof e === "string") : [];
      await setPluginValue(STORE, KEY, accounts);
    }
    useGoogle.setState({ accounts, loaded: true });
  })();
  return loading;
}

async function save(accounts: string[]) {
  useGoogle.setState({ accounts });
  await setPluginValue(STORE, KEY, accounts);
}

/** Signs an account in (a new one is added; one already there allows what's asked now). */
export async function connectGoogle(hint?: string): Promise<GoogleProfile> {
  await loadGoogleAccounts();
  const p = await signIn(hint, wanted());
  const { accounts } = useGoogle.getState();
  if (!accounts.includes(p.email)) await save([...accounts, p.email]);
  await refreshGranted(p.email);
  return p;
}

/** Forgets an account's sign-in: gone from every Google plugin. */
export async function disconnectGoogle(email: string): Promise<void> {
  await loadGoogleAccounts();
  await signOut(email);
  await save(useGoogle.getState().accounts.filter((a) => a !== email));
  const granted = { ...useGoogle.getState().granted };
  delete granted[email];
  useGoogle.setState({ granted });
}

/** Asks what the account's sign-in allows now. */
export async function refreshGranted(email: string): Promise<GoogleNeed[]> {
  const list = await googleScopes(email).catch(() => null);
  if (!list) return useGoogle.getState().granted[email] ?? [];
  useGoogle.setState((s) => ({ granted: { ...s.granted, [email]: list } }));
  return list;
}

/** The accounts whose sign-in doesn't allow `need` yet (asked when not known). */
export async function missingGrant(need: GoogleNeed): Promise<string[]> {
  await loadGoogleAccounts();
  const out: string[] = [];
  for (const email of useGoogle.getState().accounts) {
    const g = useGoogle.getState().granted[email] ?? (await refreshGranted(email));
    if (!g.includes(need)) out.push(email);
  }
  return out;
}
