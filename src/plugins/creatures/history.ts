import { addPageHistory, pageHistoryChanged } from "@/app/store";
import { PLUGIN, useCreatures } from "./state";

/**
 * Back and forward on the Creatures page (the user's ask, Dec 2026): every change of what the page
 * shows (the creature in the side panel, a Dex entry, a player, an item, the daycare, which layer is
 * up, the PC box) is a step, and Forgor's back/forward (arrows, shortcuts, mouse buttons, swipes) go
 * through those first (`addPageHistory` in app/store.ts), then to the page before.
 */

const PLACE_KEYS = ["mine", "peek", "section", "entry", "selected", "dexOpen", "playersOpen", "player", "bagOpen", "shopOpen", "item", "giving", "daycareOpen", "box"] as const;
type Place = Pick<ReturnType<typeof useCreatures.getState>, (typeof PLACE_KEYS)[number]>;

const placeOf = (s: ReturnType<typeof useCreatures.getState>): Place => Object.fromEntries(PLACE_KEYS.map((k) => [k, s[k]])) as Place;
const same = (a: Place, b: Place) => PLACE_KEYS.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

const LIMIT = 50;

export function startPageHistory(): () => void {
  let back: Place[] = [];
  let forward: Place[] = [];
  let current = placeOf(useCreatures.getState());
  /** The place before a burst of changes (one click sets the store several times): one step for all of them. */
  let before: Place | null = null;
  let restoring = false;

  const unsubscribe = useCreatures.subscribe((s) => {
    if (restoring) return;
    const next = placeOf(s);
    if (same(next, current)) return;
    before ??= current;
    current = next;
    queueMicrotask(() => {
      if (!before) return;
      if (!same(before, current)) {
        back = [...back.slice(-(LIMIT - 1)), before];
        forward = [];
        pageHistoryChanged();
      }
      before = null;
    });
  });

  const go = (place: Place) => {
    restoring = true;
    useCreatures.setState(place);
    restoring = false;
    current = place;
    pageHistoryChanged();
  };

  const stop = addPageHistory({
    matches: (v) => v.kind === "plugin" && v.plugin === PLUGIN && v.page === "game",
    back: () => {
      const prev = back.pop();
      if (!prev) return false;
      forward = [current, ...forward];
      go(prev);
      return true;
    },
    forward: () => {
      const [next, ...rest] = forward;
      if (!next) return false;
      forward = rest;
      back = [...back, current];
      go(next);
      return true;
    },
    can: () => ({ back: back.length > 0, forward: forward.length > 0 }),
  });

  return () => {
    unsubscribe();
    stop();
  };
}
