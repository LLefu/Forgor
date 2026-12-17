import { isTauri } from "./env";
import { onTauriEvent } from "./events";

/**
 * Passwords for browser tabs (src-tauri/src/passwords.rs): the fill popup in pages offers the
 * logins of the password managers whose plugin is on (Proton Pass now). Passwords never come
 * here: Rust hands a picked one straight to the page that asked.
 */

export interface ProtonStatus {
  /** Proton Pass's command line (pass-cli) is on this computer. */
  installed: boolean;
  signedIn: boolean;
  account: string | null;
  /** Logins read (titles, usernames and sites only). */
  logins: number;
  loading: boolean;
  error: string | null;
}

async function call<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

const NONE: ProtonStatus = { installed: false, signedIn: false, account: null, logins: 0, loading: false, error: null };

let setting: Promise<void> = Promise.resolve();

/** The Proton Pass plugin switched on/off: pages' popups offer its logins (or nothing). Sent one
 * after another: Tauri runs each async command on its own thread, so a stop's "off" could land
 * after the next start's "on" (StrictMode runs every start twice in dev, an App remount does it in
 * any build) and left every page without a popup (Dec 2026). */
export function setProtonPasswords(on: boolean): Promise<void> {
  if (!isTauri()) return Promise.resolve();
  setting = setting.catch(() => {}).then(() => call("passwords_proton_set", { on }));
  return setting;
}
export const protonStatus = (): Promise<ProtonStatus> => (isTauri() ? call("passwords_proton_status") : Promise.resolve(NONE));
/** Starts `pass-cli login` with its sign-in page in the Proton panel; `onPasswordsChanged` fires once signed in. */
export const protonSignIn = (): Promise<void> => (isTauri() ? call("passwords_proton_sign_in") : Promise.resolve());
export const protonSignOut = (): Promise<void> => (isTauri() ? call("passwords_proton_sign_out") : Promise.resolve());
export const refreshProton = (): Promise<void> => (isTauri() ? call("passwords_proton_refresh") : Promise.resolve());

/** The logins were read again, or the sign-in changed. */
export function onPasswordsChanged(fn: () => void): () => void {
  return isTauri() ? onTauriEvent<null>("passwords://changed", fn) : () => {};
}

/** A page's popup asked for the password manager's own panel ("Open Proton Pass"). */
export function onPasswordsOpen(fn: (tab: string) => void): () => void {
  return isTauri() ? onTauriEvent<{ tab: string }>("passwords://open", (e) => fn(e.tab)) : () => {};
}
