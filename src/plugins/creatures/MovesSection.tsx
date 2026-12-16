import { useState } from "react";
import { BookOpen } from "lucide-react";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import type { PlacedCreature } from "@/data/creatures";
import type { Pokemon } from "./dex/format";
import { MAX_MOVES, rememberedMoves } from "./game/rules";
import { inBattle, swapMove, useBattle } from "./battleState";
import { useLocked } from "./CreatureMenu";
import { EntryHover, useEntryByName } from "./DexEntries";
import { english, openDex, title } from "./shared";
import { HEADING, PixelTag, typeColor } from "./PixelUi";

const ROW = "flex w-full items-center gap-2 border-2 border-[#283040] px-2 py-0.5 text-left text-[13px]";

/**
 * Its four moves. Moves are replaced, never forgotten (the user's rule, Dec 2026): click one (or an
 * empty place) and the moves it has known but doesn't use now show under it; a click swaps that one in,
 * with full PP. `foreign` (another player's offer): read-only, a click opens the move in the Dex.
 */
export function MovesSection({ creature: c, pokemon, foreign }: { creature: PlacedCreature; pokemon: Pokemon | undefined; foreign?: boolean }) {
  const [open, setOpen] = useState<number | null>(null);
  const locked = useLocked();
  const fighting = useBattle((s) => !!s.battle) || inBattle();
  const stuck = fighting ? "Not during a battle" : locked;
  const remembered = pokemon ? rememberedMoves(c, pokemon) : [];
  const spare = remembered.filter((name) => !c.moves.some((m) => m.name === name));
  // Empty places only when there's something to put in them.
  const places = foreign || !spare.length ? c.moves.length : MAX_MOVES;

  return (
    <section>
      <h4 className={cn(HEADING, "mb-1.5 flex items-center")}>
        Moves
        {!foreign && remembered.length > c.moves.length && (
          <span className="ml-auto normal-case tracking-normal" title="Moves it has known: click a move to swap one in" data-testid="creature-moves-known">
            {remembered.length} known
          </span>
        )}
      </h4>
      <div className="space-y-1" data-testid="creature-moves">
        {!places && <p className="text-[13px] text-(--dev-muted)">No moves.</p>}
        {Array.from({ length: places }, (_, i) => {
          const move = c.moves[i];
          const toggle = () => (foreign ? move && openDex({ section: "moves", name: move.name }) : setOpen((o) => (o === i ? null : i)));
          return (
            <div key={move?.name ?? `empty-${i}`}>
              {move ? <MoveRow move={move} active={open === i} onClick={toggle} /> : <EmptyRow active={open === i} onClick={toggle} />}
              {open === i && (
                <SwapList
                  creature={c}
                  at={i}
                  replacing={move?.name ?? null}
                  spare={spare}
                  why={stuck}
                  onDone={() => setOpen(null)}
                />
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

function useMoveInfo(name: string) {
  const d = useEntryByName("moves", name).data;
  return { label: d ? (english(d.names)?.name ?? title(name)) : title(name), type: d?.type.name, pp: d?.pp ?? null };
}

function MoveRow({ move, active, onClick }: { move: { name: string; pp: number; maxPp: number }; active: boolean; onClick: () => void }) {
  const info = useMoveInfo(move.name);
  return (
    <EntryHover section="moves" name={move.name} pixel="device">
      <button
        onClick={onClick}
        className={cn(ROW, active ? "bg-(--dev-paper-active)" : "bg-(--dev-field) hover:bg-(--dev-field-hover)")}
        aria-expanded={active}
        data-testid="creature-move"
      >
        <span className="min-w-0 flex-1 truncate font-medium">{info.label}</span>
        {info.type && <PixelTag color={typeColor(info.type)}>{info.type}</PixelTag>}
        <span className="w-12 text-right tabular-nums text-(--dev-muted)">
          {move.pp}/{move.maxPp}
        </span>
      </button>
    </EntryHover>
  );
}

function EmptyRow({ active, onClick }: { active: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className={cn(ROW, "border-dashed text-(--dev-muted)", active ? "bg-(--dev-paper-active)" : "hover:bg-(--dev-field-hover)")}
      aria-expanded={active}
      data-testid="creature-move-empty"
    >
      <span className="flex-1">— Add a move —</span>
    </button>
  );
}

/** Under a picked move: the moves it has known that it doesn't use now, to swap in. */
function SwapList({ creature: c, at, replacing, spare, why, onDone }: { creature: PlacedCreature; at: number; replacing: string | null; spare: string[]; why: string | null; onDone: () => void }) {
  return (
    <div className="mb-1 ml-1 mt-1 space-y-1 border-l-[3px] border-[#283040] pl-1.5" data-testid="creature-move-swap">
      <div className="flex items-center gap-2 text-[12px] text-(--dev-muted)">
        <span className="flex-1">{why ?? (spare.length ? (replacing ? `Swap ${title(replacing)} for:` : "Put in:") : "It doesn't know any other moves yet.")}</span>
        {replacing && (
          <button className="flex items-center gap-1 hover:text-(--dev-text)" onClick={() => openDex({ section: "moves", name: replacing })} title="Open in Dex" data-testid="creature-move-dex">
            <BookOpen className="size-3" /> Dex
          </button>
        )}
      </div>
      {spare.map((name) => (
        <SwapRow key={name} creature={c} at={at} name={name} disabled={!!why} onDone={onDone} />
      ))}
    </div>
  );
}

function SwapRow({ creature: c, at, name, disabled, onDone }: { creature: PlacedCreature; at: number; name: string; disabled: boolean; onDone: () => void }) {
  const info = useMoveInfo(name);
  const [busy, setBusy] = useState(false);
  return (
    <EntryHover section="moves" name={name} pixel="device">
      <button
        disabled={disabled || busy || info.pp === null}
        onClick={() => {
          if (info.pp === null) return;
          setBusy(true);
          swapMove(c.id, at, { name, pp: info.pp, maxPp: info.pp })
            .then(onDone)
            .catch((e: unknown) => showError(e, "Couldn't swap the move"))
            .finally(() => setBusy(false));
        }}
        className={cn(ROW, "bg-(--dev-field) hover:bg-(--dev-field-hover) disabled:opacity-50 disabled:hover:bg-(--dev-field)")}
        data-testid="creature-move-option"
      >
        <span className="min-w-0 flex-1 truncate font-medium">{info.label}</span>
        {info.type && <PixelTag color={typeColor(info.type)}>{info.type}</PixelTag>}
        <span className="w-6 text-right tabular-nums text-(--dev-muted)">{info.pp ?? "…"}</span>
      </button>
    </EntryHover>
  );
}
