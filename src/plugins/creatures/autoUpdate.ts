import { downloadGameUpdate, swapGame, useGame } from "./game";

/**
 * The game updates by itself (the user, 28 Dec 2026), as in the Crinkle app: a newer version is downloaded at once and
 * swapped in when the game isn't busy (battle, duel, trade…), nothing is half typed in it and nobody touched Forgor for a
 * moment (the swap takes a blink of the whole window). A game that can't tell whether it's busy is left to the pill.
 */
export const QUIET = 10_000;
/** A download that failed is tried again after this long, this many times in all; then MustUpdate.tsx asks. */
const RETRY = 60_000;
export const TRIES = 3;
/** "Updating…" is seen before the game goes. */
const SEEN = 700;

/** Something half written in the game has the cursor. */
function typing() {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !el.closest("[data-crinkle-ui]")) return false;
  return el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value !== "" : el.isContentEditable;
}

export function startAutoUpdate(): () => void {
  let touchedAt: number | null = null;
  let tries = { version: "", n: 0, at: 0 };
  let going: number | undefined;
  const maySwap = () => useGame.getState().game?.busy?.() === false && !typing() && (touchedAt === null || Date.now() - touchedAt >= QUIET);

  const look = () => {
    const { update: u } = useGame.getState();
    const now = Date.now();
    if (u.status === "available" && u.version && !u.asks) {
      if (tries.version !== u.version) tries = { version: u.version, n: 0, at: 0 };
      if (now >= tries.at) {
        tries.n++;
        tries.at = now + RETRY;
        void downloadGameUpdate(tries.n >= TRIES);
      }
    } else if (u.status === "ready" && going === undefined && maySwap()) {
      useGame.setState({ updating: true });
      going = window.setTimeout(() => {
        going = undefined;
        // A request to duel may have come in just now.
        if (maySwap()) void swapGame();
        else useGame.setState({ updating: false });
      }, SEEN);
    }
  };
  const touched = () => void (touchedAt = Date.now());
  const TOUCHES = ["pointerdown", "keydown", "wheel"] as const;
  for (const t of TOUCHES) window.addEventListener(t, touched, { capture: true, passive: true });
  const stop = useGame.subscribe((s, was) => void (s.update !== was.update && look()));
  const every = window.setInterval(look, 1000);
  return () => {
    for (const t of TOUCHES) window.removeEventListener(t, touched, { capture: true });
    stop();
    window.clearInterval(every);
    if (going === undefined) return;
    window.clearTimeout(going);
    useGame.setState({ updating: false });
  };
}
