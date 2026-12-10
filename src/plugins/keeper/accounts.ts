import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { showError } from "@/components/Toasts";
import { closeKeeperViews, forgetKeeperAccount, type KeeperRegion } from "@/platform/browser";

/**
 * Keeper accounts (plugin storage `accounts`): each is its own web vault in the browser's Keeper
 * panel, with cookies of its own, so a client's vault and your own stay signed in side by side.
 */
export interface KeeperAccount {
  /** [a-z0-9]{1,16}: the webview's label and data store come from it. */
  id: string;
  name: string;
  region: KeeperRegion;
}

export const PLUGIN = "keeper";

export const REGIONS: { value: KeeperRegion; label: string }[] = [
  { value: "us", label: "US (keepersecurity.com)" },
  { value: "eu", label: "Europe (keepersecurity.eu)" },
  { value: "au", label: "Australia (keepersecurity.com.au)" },
  { value: "ca", label: "Canada (keepersecurity.ca)" },
  { value: "jp", label: "Japan (keepersecurity.jp)" },
];

const FIRST: KeeperAccount = { id: "main", name: "Keeper", region: "us" };

interface State {
  accounts: KeeperAccount[];
  loaded: boolean;
}

export const useKeeper = create<State>(() => ({ accounts: [FIRST], loaded: false }));

const isRegion = (r: unknown): r is KeeperRegion => REGIONS.some((x) => x.value === r);

/** What's read back, cleaned: valid ids, no doubles, at least one account. */
export function readAccounts(value: unknown): KeeperAccount[] {
  const seen = new Set<string>();
  const out: KeeperAccount[] = [];
  for (const a of Array.isArray(value) ? value : []) {
    if (!a || typeof a.id !== "string" || !/^[a-z0-9]{1,16}$/.test(a.id) || seen.has(a.id)) continue;
    seen.add(a.id);
    out.push({ id: a.id, name: typeof a.name === "string" && a.name.trim() ? a.name.slice(0, 60) : "Keeper", region: isRegion(a.region) ? a.region : "us" });
  }
  return out.length ? out : [FIRST];
}

let loading: Promise<void> | null = null;
export function loadKeeperAccounts(): Promise<void> {
  loading ??= getPluginValue<unknown>(PLUGIN, "accounts", null).then((v) => useKeeper.setState({ accounts: readAccounts(v), loaded: true }));
  return loading;
}

function save(accounts: KeeperAccount[]) {
  useKeeper.setState({ accounts });
  void setPluginValue(PLUGIN, "accounts", accounts).catch(showError);
}

export function addKeeperAccount(name: string, region: KeeperRegion): KeeperAccount {
  const taken = new Set(useKeeper.getState().accounts.map((a) => a.id));
  const newId = () => Math.random().toString(36).slice(2, 10) || "a";
  let id = newId();
  while (taken.has(id)) id = newId();
  const account = { id, name: name.trim() || "Keeper", region };
  save([...useKeeper.getState().accounts, account]);
  return account;
}

export function updateKeeperAccount(id: string, change: Partial<Omit<KeeperAccount, "id">>) {
  save(useKeeper.getState().accounts.map((a) => (a.id === id ? { ...a, ...change } : a)));
}

/** Removes an account, its page and its cookies (it's signed out). */
export async function removeKeeperAccount(id: string) {
  const left = useKeeper.getState().accounts.filter((a) => a.id !== id);
  save(left.length ? left : [{ ...FIRST, id: id === "main" ? "first" : "main" }]);
  await closeKeeperViews(id);
  await forgetKeeperAccount(id);
}
