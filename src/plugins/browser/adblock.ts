import { create } from "zustand";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { showError } from "@/components/Toasts";
import { ADBLOCK_LISTS, adblockStatus, onAdblockStatus, setAdblock, updateAdblock, type AdblockSettings, type AdblockStatus } from "@/platform/browser";

/**
 * The Browser's ad blocker (AdGuard's lists and code, src-tauri/src/adblock.rs):
 * the settings live in plugin storage `adblock` and are handed to Rust at start
 * and on every change; Rust keeps the lists up to date and sends its status.
 */

const PLUGIN = "browser";
export const DEFAULT_LISTS = [2, 3, 8];
const KNOWN = new Set<number>(ADBLOCK_LISTS.map((l) => l.id));

interface State {
  settings: AdblockSettings;
  status: AdblockStatus;
}

export const useAdblock = create<State>(() => ({
  settings: { on: true, lists: DEFAULT_LISTS, allowed: [] },
  status: { supported: true, state: "off", updatedAt: null, rules: 0, advanced: 0, error: null },
}));

/** The host as the allow list keeps it: lower case, without "www.". */
export const siteOf = (host: string) => host.toLowerCase().replace(/^www\./, "");

export function readAdblock(raw: unknown): AdblockSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<Record<keyof AdblockSettings, unknown>>;
  const lists = Array.isArray(r.lists) ? [...new Set(r.lists.filter((l): l is number => typeof l === "number" && KNOWN.has(l)))] : DEFAULT_LISTS;
  const allowed = Array.isArray(r.allowed) ? [...new Set(r.allowed.filter((a): a is string => typeof a === "string" && /^[a-z0-9.-]{1,253}$/.test(a)))] : [];
  return { on: r.on !== false, lists, allowed };
}

/**
 * Every change goes to Rust one after another: Tauri runs async commands on threads of their own, so the
 * plugin's stop (blocking off) and its start right after (a remount: blocking on) could arrive the other
 * way round, and blocking stayed off until the next restart (YouTube showed ads again).
 */
let sending: Promise<unknown> = Promise.resolve();
function send(settings: AdblockSettings): Promise<AdblockStatus> {
  const next = sending.catch(() => {}).then(() => setAdblock(settings));
  sending = next;
  return next;
}

function apply(settings: AdblockSettings) {
  useAdblock.setState({ settings });
  void setPluginValue(PLUGIN, "adblock", settings).catch((e) => showError(e, "Couldn't save the ad blocker's settings"));
  void send(settings).then(
    (status) => useAdblock.setState({ status }),
    (e) => showError(e, "Couldn't change the ad blocker"),
  );
}

export function setAdblockOn(on: boolean) {
  apply({ ...useAdblock.getState().settings, on });
}

export function setAdblockList(id: number, on: boolean) {
  const s = useAdblock.getState().settings;
  const lists = on ? [...new Set([...s.lists, id])] : s.lists.filter((l) => l !== id);
  apply({ ...s, lists });
}

/** Blocking off (allowed) or on again for one site. */
export function setSiteAllowed(host: string, allowed: boolean) {
  const s = useAdblock.getState().settings;
  const site = siteOf(host);
  apply({ ...s, allowed: allowed ? [...new Set([...s.allowed, site])] : s.allowed.filter((a) => a !== site) });
}

export const isSiteAllowed = (settings: AdblockSettings, host: string) => settings.allowed.includes(siteOf(host));

export function updateAdblockNow() {
  void updateAdblock().then(
    (status) => useAdblock.setState({ status }),
    (e) => showError(e, "Couldn't update the filter lists"),
  );
}

/** At the plugin's start: settings to Rust, its status followed. */
export function startAdblock(): () => void {
  let stopped = false;
  const stop = onAdblockStatus((status) => useAdblock.setState({ status }));
  void adblockStatus()
    .then((status) => !stopped && useAdblock.setState({ status }))
    .catch(() => {});
  void getPluginValue<unknown>(PLUGIN, "adblock", null)
    .then((raw) => {
      if (stopped) return;
      const settings = readAdblock(raw);
      useAdblock.setState({ settings });
      return send(settings).then((status) => !stopped && useAdblock.setState({ status }));
    })
    .catch((e) => showError(e, "Couldn't start the ad blocker"));
  return () => {
    stopped = true;
    stop();
    // The plugin is off: so is blocking.
    void send({ ...useAdblock.getState().settings, on: false }).catch(() => {});
  };
}
