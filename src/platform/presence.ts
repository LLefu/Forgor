import { isTauri } from "./env";

/**
 * Is the user at the computer, working in Forgor? For the work log
 * (app/workLog.ts). Desktop: Rust `work_presence` (the system's last input,
 * so typing in T3 Code, Slack or HubSpot counts too; whether a Forgor window
 * is focused). The browser build only sees its own page (`fakePresence` lets
 * e2e set both).
 */
export interface Presence {
  /** Seconds since the last keyboard/mouse input; null where the system doesn't say. */
  idleSec: number | null;
  /** A Forgor window is the focused window. */
  focused: boolean;
  /** The screen is locked (macOS); null where the system doesn't say. */
  locked: boolean | null;
}

let lastInput = Date.now();
let listening = false;

/** The browser build's presence (e2e: `__wn.fakePresence`); unset fields come from the page. */
export const fakePresence: { idleSec?: number | null; focused?: boolean; locked?: boolean | null } = {};

function pagePresence(): Presence {
  if (!listening) {
    listening = true;
    for (const type of ["keydown", "pointerdown", "pointermove", "wheel"]) window.addEventListener(type, () => (lastInput = Date.now()), { capture: true, passive: true });
  }
  return {
    idleSec: fakePresence.idleSec !== undefined ? fakePresence.idleSec : (Date.now() - lastInput) / 1000,
    focused: fakePresence.focused ?? document.hasFocus(),
    locked: fakePresence.locked ?? null,
  };
}

export async function presence(): Promise<Presence> {
  if (!isTauri()) return pagePresence();
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<Presence>("work_presence");
}
