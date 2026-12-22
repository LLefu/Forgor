import { isTauri } from "./env";
import { onTauriEvent } from "./events";

/**
 * Desktop notifications (macOS Notification Center, Windows notifications) via
 * tauri-plugin-notification, on macOS Forgor's own (Rust `notify.rs`: banners
 * while Forgor is in front, and clicks). The browser build (dev, e2e) keeps them in a
 * list instead (`sentNotifications`), so tests can see what would be shown.
 */

export interface DesktopNotification {
  title: string;
  body: string;
}

export interface SendOptions {
  /** macOS: the banner also shows while Forgor is the app in front. */
  inFront?: boolean;
  /** Handed back by `takeNotificationClicks` when it's clicked (macOS; elsewhere clicks aren't reported). */
  click?: string;
}

export interface Notifier {
  /** Shows it (silently), asking for permission the first time. False when not allowed. */
  send(n: DesktopNotification, opts?: SendOptions): Promise<boolean>;
  /** Plays a notification sound (Forgor's own, src-tauri/src/sound.rs). */
  playSound(name: string): Promise<void>;
  /** The system hides the banner while the app is in front (macOS), unless sent with `inFront`: the app shows it itself then. */
  hiddenWhileInFront: boolean;
}

let notifier: Notifier | null = null;

export function notifications(): Notifier {
  notifier ??= isTauri() ? tauriNotifier() : memoryNotifier();
  return notifier;
}

function tauriNotifier(): Notifier {
  let allowed: Promise<boolean> | null = null;
  const mac = /Mac/i.test(navigator.platform || navigator.userAgent);
  return {
    hiddenWhileInFront: mac,
    send: async (n, opts = {}) => {
      const api = await import("@tauri-apps/plugin-notification");
      // Ask once per run (macOS shows its own prompt the first time ever).
      allowed ??= (async () => (await api.isPermissionGranted()) || (await api.requestPermission()) === "granted")();
      if (!(await allowed)) {
        allowed = null; // they may allow it in System Settings later
        return false;
      }
      // No system sound: Forgor plays its own (the macOS one stayed silent), once per batch.
      if (mac) {
        const { invoke } = await import("@tauri-apps/api/core");
        // False in `tauri dev`: the plugin sends it (as Terminal).
        if (await invoke<boolean>("notification_show", { title: n.title, body: n.body, inFront: !!opts.inFront, click: opts.click ?? "" })) return true;
      }
      api.sendNotification({ title: n.title, body: n.body });
      return true;
    },
    playSound: async (name) => {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("play_sound", { name });
    },
  };
}

/** The `click` texts of the notifications clicked since the last call. */
export async function takeNotificationClicks(): Promise<string[]> {
  if (!isTauri()) return fakeClicks.waiting.splice(0);
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string[]>("notification_clicks");
}

/** Tells when a notification was clicked (take them with `takeNotificationClicks`). */
export function onNotificationClick(cb: () => void): () => void {
  if (isTauri()) return onTauriEvent<null>("notification://clicked", () => cb());
  fakeClicks.listeners.add(cb);
  return () => fakeClicks.listeners.delete(cb);
}

const fakeClicks = { waiting: [] as string[], listeners: new Set<() => void>() };

/** Browser build only: as if the newest notification with this title was clicked. */
export function clickSentNotification(title: string) {
  const click = [...sent].reverse().find((n) => n.title === title)?.click;
  if (!click) return;
  fakeClicks.waiting.push(click);
  fakeClicks.listeners.forEach((cb) => cb());
}

const sent: (DesktopNotification & SendOptions)[] = [];
const played: string[] = [];

/** Browser build only: what would have been shown and played. */
export const sentNotifications = () => sent;
export const playedSounds = () => played;

function memoryNotifier(): Notifier {
  return {
    hiddenWhileInFront: true,
    send: async (n, opts) => {
      sent.push({ ...n, ...opts });
      return true;
    },
    playSound: async (name) => void played.push(name),
  };
}
