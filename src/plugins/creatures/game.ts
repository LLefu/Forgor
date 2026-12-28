import * as React from "react";
import * as ReactDOM from "react-dom";
import * as ReactDOMClient from "react-dom/client";
import * as jsxRuntime from "react/jsx-runtime";
import { create } from "zustand";
import { ctx } from "@/data/context";
import { showError, showNotice, dismissNotice } from "@/components/Toasts";
import { currentVersion } from "@/platform/updates";
import { HOST_API, type GameModule } from "./host/contract";
import { compareVersions, downloadGame, latestGame, runGame, verifyPackage, type GamePackage } from "./host/loader";
import { withScopedCss } from "./gameCss";
import { startAutoUpdate } from "./autoUpdate";
import { createHost, PLUGIN } from "./host";
import { openPluginSettings } from "../host";
import { Name } from "./name";

/**
 * The Crinkle game in Forgor (since 21 Dec 2026, the user's design): the game lives in its own repo
 * (LLefu/crinkle, private) and is published as a signed bundle (crinkle-releases, public) that both
 * Forgor and the standalone Crinkle app run, so a game update reaches both without a Forgor release.
 *
 * Which version runs: the newer of the copy built into this Forgor (`public/crinkle-game/`, fetched
 * and checked at build time by scripts/fetch-game.mjs) and the newest one downloaded (`game_cache`).
 * Every 30 minutes Forgor looks for a newer one, downloads and checks it, and swaps the game in place at a quiet
 * moment (autoUpdate.ts; the user, 28 Dec 2026: by itself): stops the running one, starts the new one, the same as switching
 * the plugin off and on. The pill above the team and the plugin's settings do it now. Only when it keeps failing
 * the game's page says "You have to update" (MustUpdate.tsx).
 */

const SHARED = { react: React, "react-dom": ReactDOM, "react-dom/client": ReactDOMClient, "react/jsx-runtime": jsxRuntime };
/** The built-in copy, laid out like the releases repo (an index.json with its one version). */
const BUILT_IN = "/crinkle-game";
const CHECK_EVERY = 30 * 60_000;
const FIRST_CHECK = 15_000;
const NOTICE = "creatures-game-updated";

export interface GameUpdate {
  /** "available" = a newer version was found, "ready" = downloaded, waiting for a quiet moment. */
  status: "idle" | "checking" | "available" | "downloading" | "ready" | "error";
  version?: string;
  /** It couldn't be done by itself: the player is asked (MustUpdate.tsx). */
  asks?: boolean;
  error?: string;
  checkedAt?: number;
}

interface GameState {
  game: GameModule | null;
  source: "built-in" | "downloaded" | null;
  error: string | null;
  update: GameUpdate;
  /** The game is being swapped: "Updating…" is over its page. */
  updating: boolean;
  /** "Play on for now" after an update that failed: "You have to update" (MustUpdate.tsx) stays away until then. */
  laterUntil: number;
}

export const useGame = create<GameState>(() => ({ game: null, source: null, error: null, update: { status: "idle" }, updating: false, laterUntil: 0 }));

const LATER = 15 * 60_000;
export const playOnForNow = () => useGame.setState({ laterUntil: Date.now() + LATER });

let loading: Promise<GameModule | null> | null = null;
let removeCss: (() => void) | null = null;
/** The plugin is on (its `start` ran and wasn't stopped): the game runs then. */
let running = false;
let stopGame: (() => void) | null = null;
let found: { version: string; path: string } | null = null;
/** The newer version, downloaded and checked. */
let ready: GamePackage | null = null;
/** A version that didn't run here: not tried again by itself. */
let broken: string | null = null;
let swapping = false;

async function cached(): Promise<GamePackage | null> {
  const rows = await ctx().sql.select<{ package: string }>(`SELECT package FROM game_cache WHERE id = 1`);
  if (!rows.length) return null;
  try {
    return JSON.parse(rows[0].package) as GamePackage;
  } catch {
    return null;
  }
}

/** Runs a checked package: the game's module, wired to Forgor, its CSS on the page (its utilities only for its own elements, gameCss.ts). */
async function run(pkg: GamePackage, source: GameState["source"]): Promise<GameModule> {
  const manifest = await verifyPackage(pkg);
  if (manifest.hostApi > HOST_API) throw new Error(`Game ${manifest.version} needs a newer Forgor.`);
  const ran = runGame(withScopedCss(pkg), manifest, SHARED);
  ran.game.setup(createHost(await currentVersion()));
  removeCss = ran.removeCss;
  useGame.setState({ game: ran.game, source, error: null });
  return ran.game;
}

/** The game to run (once): the downloaded one when it's newer than the built-in one and checks out, else the built-in one. */
export const loadGame = () => (loading ??= pickGame());

async function pickGame(): Promise<GameModule | null> {
  const builtIn = await latestGame(HOST_API, BUILT_IN).catch((e: unknown) => (console.error("[crinkle] no built-in game:", e), null));
  const pkg = await cached().catch(() => null);
  if (pkg) {
    try {
      const manifest = await verifyPackage(pkg);
      if (manifest.hostApi <= HOST_API && (!builtIn || compareVersions(manifest.version, builtIn.version) > 0)) return await run(pkg, "downloaded");
    } catch (e) {
      console.error("[crinkle] the downloaded game didn't load, using the built-in one:", e);
      removeCss?.();
      await ctx().sql.execute(`DELETE FROM game_cache`).catch(() => {});
    }
  }
  try {
    if (!builtIn) throw new Error("This Forgor was built without the game.");
    const { pkg: own } = await downloadGame(builtIn, BUILT_IN);
    return await run(own, "built-in");
  } catch (e) {
    useGame.setState({ error: String((e as Error)?.message ?? e) });
    showError(e, `${Name} didn't load`);
    return null;
  }
}

/** The plugin's `start`: loads the game, runs it, and looks for updates. Returns the stop. */
export function startGame(): () => void {
  running = true;
  void loadGame().then((game) => {
    if (game && running && !stopGame) stopGame = game.start();
  });
  const first = window.setTimeout(() => void checkForGameUpdate(), FIRST_CHECK);
  const every = window.setInterval(() => void checkForGameUpdate(), CHECK_EVERY);
  const stopAuto = startAutoUpdate();
  return () => {
    running = false;
    stopAuto();
    window.clearTimeout(first);
    window.clearInterval(every);
    stopGame?.();
    stopGame = null;
    dismissNotice(NOTICE);
  };
}

/** Looks for a newer game version (autoUpdate.ts then gets it). */
export async function checkForGameUpdate(): Promise<void> {
  const { update, game } = useGame.getState();
  if (update.status === "checking" || update.status === "downloading" || update.status === "ready" || swapping) return;
  useGame.setState({ update: { ...update, status: "checking" } });
  // Asked already: a look in between doesn't take that back.
  const available = (version: string): { update: GameUpdate } => ({
    update: { status: "available", version, checkedAt: Date.now(), ...(update.asks && update.version === version ? { asks: true, error: update.error } : version === broken && { asks: true, error: DIDNT_START }) },
  });
  try {
    await loading;
    const latest = await latestGame(HOST_API);
    const runningVersion = useGame.getState().game?.version ?? game?.version ?? "0.0.0";
    if (!latest || compareVersions(latest.version, runningVersion) <= 0) {
      found = null;
      return void useGame.setState({ update: { status: "idle", checkedAt: Date.now() } });
    }
    found = latest;
    useGame.setState(available(latest.version));
  } catch (e) {
    console.warn("[crinkle] game update check:", e);
    useGame.setState(found ? available(found.version) : { update: { status: "error", error: String((e as Error)?.message ?? e), checkedAt: Date.now() } });
  }
}

export const DIDNT_START = "The new version didn't start";

/** Downloads and checks the version found and keeps it in `game_cache`. `asks`: when this fails, the player is asked. */
export async function downloadGameUpdate(asks: boolean): Promise<boolean> {
  const target = found;
  const { update } = useGame.getState();
  if (!target || update.status !== "available") return false;
  useGame.setState({ update: { status: "downloading", version: target.version, asks: update.asks } });
  try {
    const { pkg, manifest } = await downloadGame(target);
    await ctx().sql.execute(`INSERT INTO game_cache (id, version, package) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET version = excluded.version, package = excluded.package`, [
      manifest.version,
      JSON.stringify(pkg),
    ]);
    ready = pkg;
    useGame.setState({ update: { status: "ready", version: manifest.version, checkedAt: Date.now() } });
    return true;
  } catch (e) {
    console.warn("[crinkle] game update:", e);
    useGame.setState({ update: { status: "available", version: target.version, error: String((e as Error)?.message ?? e), ...((asks || update.asks) && { asks: true }) } });
    return false;
  }
}

/** Swaps the downloaded version in for the running game: stops that one and takes its CSS away, then runs and starts the new one. */
export async function swapGame(): Promise<void> {
  const pkg = ready;
  if (!pkg || swapping) return;
  swapping = true;
  const { version } = useGame.getState().update;
  useGame.setState({ updating: true });
  try {
    stopGame?.();
    stopGame = null;
    removeCss?.();
    removeCss = null;
    let game: GameModule | null = null;
    let failure: unknown = null;
    try {
      game = await run(pkg, "downloaded");
      loading = Promise.resolve(game);
    } catch (e) {
      // It checked out but didn't run: back to what loads (pickGame drops a cached copy that fails).
      failure = e;
      loading = null;
      game = await loadGame();
    }
    if (running && game) stopGame = game.start();
    if (failure) throw failure;
    found = null;
    useGame.setState({ update: { status: "idle", checkedAt: Date.now() } });
    if (running) showNotice(`${Name} is updated to ${version}`, "You play on where you were.", { key: NOTICE, action: { label: "What's new", run: () => openPluginSettings(PLUGIN) }, duration: 10_000 });
  } catch (e) {
    broken = version ?? null;
    useGame.setState({ update: { status: "available", version, asks: true, error: DIDNT_START } });
    showError(e, `${Name} update`);
  } finally {
    ready = null;
    swapping = false;
    useGame.setState({ updating: false });
  }
}

/** The Update buttons: now, whatever is going on. */
export async function installGameUpdate(): Promise<void> {
  if (useGame.getState().update.status !== "ready" && !(await downloadGameUpdate(true))) {
    const { status, error } = useGame.getState().update;
    if (status === "available" && error) showError(new Error(error), `${Name} update`);
    return;
  }
  await swapGame();
}
