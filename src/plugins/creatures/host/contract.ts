/**
 * The contract between the Crinkle game and the app it runs in (the standalone Crinkle app, Forgor).
 *
 * The game is built once into a bundle (game/entry.ts → `npm run build:game`) that both apps load at
 * runtime, so a game update reaches both without an app release. Everything the game needs from its
 * app goes through `CrinkleHost`; the game never reaches an app's own code.
 *
 * Versioning: `HOST_API` is the level of this contract. A game bundle states the level it needs
 * (`GameManifest.hostApi`); an app only loads bundles whose level it offers (≤ its `HOST_API`).
 * Adding something to the contract raises `HOST_API` (games that use it need apps that have it;
 * older apps keep the last game version made for them). Never change or remove a member: add one.
 *
 * This file has no imports besides types, so Forgor can copy it as it is.
 */
import type { ComponentType } from "react";

export const HOST_API = 1;

export type SqlValue = string | number | null;

export interface SqlDriver {
  select<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  execute(sql: string, params?: SqlValue[]): Promise<void>;
}

export interface HostPresence {
  /** Seconds since the last keyboard/mouse input; null where the system doesn't say. */
  idleSec: number | null;
  /** One of the app's windows is focused. */
  focused: boolean;
  /** The screen is locked (macOS); null where the system doesn't say. */
  locked: boolean | null;
}

/** A page's own back/forward steps (the game registers one for its page). */
export interface PageHistory {
  back: () => boolean;
  forward: () => boolean;
  can: () => { back: boolean; forward: boolean };
}

export interface CrinkleHost {
  /** The contract level this app offers (`HOST_API` when it was built). */
  hostApi: number;
  /** "crinkle" (the standalone app) or "forgor". */
  app: string;
  appVersion: string;
  /**
   * The app's database. It has a `settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)` table, where
   * the game keeps its small data under `plugin:creatures:<key>`; the game makes its own tables.
   */
  sql: SqlDriver;
  /** Small secrets (the player key): the keychain in Forgor, the app's database in the standalone app. */
  secrets: {
    get(name: string): Promise<string | null>;
    set(name: string, value: string): Promise<void>;
    delete(name: string): Promise<void>;
  };
  presence(): Promise<HostPresence>;
  /** Talk to the real online services (players, duels, trades); false = in-memory fakes (browser dev, tests). */
  online: boolean;
  /** A desktop notification (duel challenges, trade requests); `kind` = "duel" | "trade". The app decides whether to show it. */
  notify(kind: string, n: { title: string; body: string }): Promise<void>;
  showError(error: unknown, context?: string): void;
  showNotice(title: string, message: string, opts?: { key?: string; action?: { label: string; run: () => unknown }; duration?: number }): void;
  dismissNotice(key: string): void;
  /** Is the game's page the thing in front (its tab shown in a focused window)? Duel presence: online vs away. */
  gameInFront(): boolean;
  /** Called whenever `gameInFront()` may have changed. Returns an unsubscribe. */
  onGameInFront(fn: () => void): () => void;
  /** Show the game's page (and bring its window to the front). */
  showGame(): void;
  /** Registers the game page's own back/forward steps; call `changed` when `can()` changes. */
  addPageHistory(h: PageHistory): { changed: () => void; remove: () => void };
  /** Where popovers/menus portal to (Forgor: the window the page is in). A React hook. */
  usePortalContainer?: () => HTMLElement | undefined;
}

/** What a game bundle's entry exports (`module.exports`). */
export interface GameModule {
  version: string;
  hostApi: number;
  /** The game's CHANGELOG.md. */
  changelog: string;
  /** Wires the game to its app. Call once, before anything else. */
  setup(host: CrinkleHost): void;
  /** Drops, healing, players, duels/trades… Runs while the app runs, also without the page. Returns a stop. */
  start(): () => void;
  /** The game's page (team, PC, Dex, battles…). */
  GamePage: ComponentType;
  /** Forgor's sidebar shelf (the team as one button). */
  SidebarTeam: ComponentType<{ compact?: boolean }>;
  /**
   * Something an update mustn't cut off is going on (a battle, duel or trade, or the screen of one). Apps
   * that make players update wait for it (23 Dec 2026). Optional: only the game offers it, so `HOST_API` stays.
   */
  busy?(): boolean;
  /** The game's name ("Crinkle"), and its icon (the ball). */
  name: string;
  Icon: ComponentType<{ className?: string }>;
}

/** manifest.json of a published game version (signed: manifest.sig). */
export interface GameManifest {
  version: string;
  hostApi: number;
  /** The entry file (CommonJS). Every other .js file is a chunk it may require; every .css file is injected by the app. */
  main: string;
  /** Every file of the bundle → its SHA-256 (hex). */
  files: Record<string, string>;
  /** ISO time it was built. */
  builtAt: string;
}

/** game/index.json on the releases repo: every published game version. */
export interface GameIndex {
  versions: { version: string; hostApi: number; path: string }[];
}
