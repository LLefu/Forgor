import { useState } from "react";
import { RefreshCw, Sparkles, Users, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { BestCreature, Player } from "@/platform/creaturePlayers";
import { useCreatures } from "./state";
import { closePlayers, loadPlayers, openPlayers, usePlayers } from "./players";
import { trainerNumber } from "./trainer";
import { SlideLayer } from "./Dex";
import { ChallengeButton, PresenceDot, useChallengeWhy } from "./DuelParts";
import { TradeRequestButton, useTradeWhy } from "./TradeParts";
import { useDuels } from "./duelState";
import { DEVICE, GenderMark, Plate, SquareButton } from "./PixelUi";
import { Sprite } from "./Sprite";
import { BallIcon } from "./Ball";
import { speciesName, spriteOf, useCreatureSprites, usePokemonById, useSpeciesById, number } from "./shared";
import { creatureArtwork } from "./game/pictures";
import { Name } from "./name";

/**
 * Multiplayer, step 1 (the user's design, Dec 2026): every player in one list, no filters (about
 * ten people). Slides up over the team and PC like the Dex; a picked player shows in the side panel.
 * Their highest-level creature is drawn from this computer's API (the list only holds ids).
 */

const pct = (p: Pick<Player, "dexCaught" | "dexTotal">) => (p.dexTotal ? Math.min(100, Math.floor((p.dexCaught / p.dexTotal) * 100)) : 0);

/** Battles won, then the Dex, then who's been around longest (the list's own order). */
const ranked = (players: Player[]) => [...players].sort((a, b) => b.battlesWon - a.battlesWon || pct(b) - pct(a));

export function PlayersLayer({ cover, leaving, onGone }: { cover: boolean; leaving: boolean; onGone: () => void }) {
  return (
    <SlideLayer cover={cover} leaving={leaving} onGone={onGone} onEscape={closePlayers} testId={leaving ? "players-leaving" : "players"}>
      <PlayersBody />
    </SlideLayer>
  );
}

const COLUMNS = "grid grid-cols-[2rem_minmax(7rem,1fr)_minmax(9rem,1.3fr)_repeat(4,minmax(3.5rem,4.5rem))] items-center gap-2";

function PlayersBody() {
  const { players, loading, error } = usePlayers();
  const me = useCreatures((s) => s.trainer?.id);
  const picked = useCreatures((s) => s.player);
  const list = players ? ranked(players) : null;
  return (
    <>
      <div className="mb-3 flex h-[26px] items-center gap-2">
        <Plate>Players{list ? ` · ${list.length}` : ""}</Plate>
        <div className="ml-auto flex items-center gap-1.5">
          <SquareButton title="Refresh" aria-label="Refresh the list" onClick={() => void loadPlayers()} disabled={loading} data-testid="players-refresh">
            <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
          </SquareButton>
          <SquareButton title="Close the list (Esc)" aria-label="Close the player list" onClick={closePlayers} data-testid="players-close">
            <X className="size-3.5" />
          </SquareButton>
        </div>
      </div>
      {/* A dark screen like the PC's and the Dex's. */}
      <div
        className="min-h-0 flex-1 overflow-auto border-[3px] border-[#283040] p-2 text-[#e6eaf2]"
        style={{ background: DEVICE.screenDark, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}
        data-remember-scroll
      >
        <div className="min-w-[38rem]">
          <div className={cn(COLUMNS, "px-2 pb-1.5 text-[12px] uppercase tracking-wide")} style={{ color: DEVICE.lcd }}>
            <span>#</span>
            <span>Trainer</span>
            <span>Strongest</span>
            <span className="text-right" title="Wild battles won (beaten or caught)">Won</span>
            <span className="text-right" title="Duels won against other players">Duels</span>
            <span className="text-right" title={`${Name} caught`}>Caught</span>
            <span className="text-right" title="Species caught, of the Dex">Dex</span>
          </div>
          {error && (
            <p className="px-2 py-6 text-center text-[14px]" data-testid="players-error">
              {error}{" "}
              <button className="underline" onClick={() => void loadPlayers()}>
                Try again
              </button>
            </p>
          )}
          {!list && !error && <p className="px-2 py-6 text-center text-[14px] opacity-70">Loading the players…</p>}
          {list && !list.length && <p className="px-2 py-6 text-center text-[14px] opacity-70">No players yet.</p>}
          <div className="space-y-1.5" data-testid="players-list">
            {list?.map((p, i) => (
              <PlayerRow key={p.id} player={p} rank={i + 1} mine={p.id === me} active={p.id === picked} />
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

function PlayerRow({ player: p, rank, mine, active }: { player: Player; rank: number; mine: boolean; active: boolean }) {
  const presence = useDuels((s) => s.presence[p.id]);
  return (
    <button
      onClick={() => useCreatures.setState((s) => ({ player: s.player === p.id ? null : p.id }))}
      aria-pressed={active}
      className={cn(COLUMNS, "w-full border-2 border-[#283040] px-2 py-1 text-left text-(--dev-text) shadow-[2px_2px_0_0_rgba(0,0,0,0.35)]", active ? "bg-(--dev-paper-active)" : "bg-(--dev-paper) hover:bg-(--dev-paper-hover)")}
      style={active || mine ? { boxShadow: `inset 0 0 0 ${active ? 3 : 2}px ${DEVICE.select}, 2px 2px 0 0 rgba(0,0,0,0.35)` } : undefined}
      data-testid="player-row"
      data-mine={mine || undefined}
    >
      <span className="text-[16px] tabular-nums text-(--dev-muted)">{rank}</span>
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1.5 text-[15px] font-semibold">
          <PresenceDot status={presence} />
          <span className="truncate" data-testid="player-name">{p.name}</span>
          {mine && <span className="text-[12px] font-normal text-(--dev-muted)">(you)</span>}
        </span>
        <span className="block text-[12px] text-(--dev-muted)">ID {trainerNumber(p.number)}</span>
      </span>
      <BestCell best={p.best} />
      <Num value={p.battlesWon} testId="player-won" />
      <Num value={p.duelsWon} testId="player-duels" />
      <Num value={p.caught} testId="player-caught" />
      <span className="text-right text-[15px] tabular-nums" title={`${p.dexCaught} of ${p.dexTotal}`} data-testid="player-dex">
        {pct(p)}%
      </span>
    </button>
  );
}

const Num = ({ value, testId }: { value: number; testId: string }) => (
  <span className="text-right text-[15px] tabular-nums" data-testid={testId}>
    {value}
  </span>
);

/** The creature's name: its nickname, else its species' name (in this computer's API). */
function useBestName(best: BestCreature | null) {
  const species = useSpeciesById(best?.speciesId);
  if (!best) return null;
  return best.nickname ?? (species.data ? speciesName(species.data) : number(best.speciesId));
}

function BestCell({ best }: { best: BestCreature | null }) {
  const sprites = useCreatureSprites(best);
  const name = useBestName(best);
  if (!best) return <span className="text-[13px] text-(--dev-muted)">–</span>;
  return (
    <span className="flex min-w-0 items-center gap-1.5" data-testid="player-best">
      <span className="size-10 shrink-0">
        <Sprite src={spriteOf(best.shiny, sprites)} alt={name ?? ""} trim className="size-full" />
      </span>
      <span className="min-w-0">
        <span className="flex min-w-0 items-center gap-1 text-[14px] font-semibold">
          <span className="truncate" data-testid="player-best-name">
            {name}
          </span>
          <GenderMark gender={best.gender} px={1.5} />
          {best.shiny && <Sparkles className="size-3 shrink-0 text-amber-500" aria-label="Shiny" />}
        </span>
        <span className="block text-[12px] text-(--dev-muted)" data-testid="player-best-level">
          Lv. {best.level}
        </span>
      </span>
    </span>
  );
}

/** The side panel while the list is up: the picked player. Later: the Challenge button (duels). */
export function PlayerPanel() {
  const id = useCreatures((s) => s.player);
  const me = useCreatures((s) => s.trainer?.id);
  const player = usePlayers((s) => s.players?.find((p) => p.id === id) ?? null);
  const sprites = useCreatureSprites(player?.best);
  const mon = usePokemonById(player?.best?.pokemonId);
  const name = useBestName(player?.best ?? null);
  if (!player) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-(--dev-text)" data-testid="player-empty">
        <Users className="size-12 opacity-50" />
        <div className="text-[20px] font-semibold">Pick a player</div>
        <p className="text-[13px] text-(--dev-muted)">Everyone who plays shows in the list.</p>
      </div>
    );
  }
  const best = player.best;
  const mine = player.id === me;
  const art = best && mon.data ? creatureArtwork(mon.data.sprites, best, sprites?.form) : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-4 text-(--dev-text)" data-testid="player-panel">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate text-[22px] font-semibold leading-tight" data-testid="player-panel-name">
            {player.name}
            {mine && <span className="ml-1.5 text-[14px] font-normal text-(--dev-muted)">(you)</span>}
          </div>
          <div className="text-[13px] text-(--dev-muted)">ID {trainerNumber(player.number)}</div>
        </div>
        {!mine && <PresenceChip player={player.id} />}
      </div>
      {/* Their strongest creature, standing on a screen like the team's. */}
      <div className="border-[3px] border-[#283040] px-3 pb-2 pt-3 text-center" style={{ background: DEVICE.screen, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
        {best ? (
          <>
            {/* The artwork, like the creature's own summary (shiny / female where there is one; a form's sprite). */}
            <Sprite src={art?.src} alt={name ?? ""} smooth={!art?.pixel} className="mx-auto aspect-square w-full max-w-60" />
            <div className="mt-2 flex items-center justify-center gap-1.5 text-[16px] font-semibold">
              {name}
              <GenderMark gender={best.gender} px={1.5} />
              {best.shiny && <Sparkles className="size-3.5 text-amber-500" aria-label="Shiny" />}
            </div>
            <div className="text-[13px] text-(--dev-muted)">Strongest · Lv. {best.level}</div>
          </>
        ) : (
          <div className="flex justify-center py-6">
            <BallIcon className="size-12 opacity-50 grayscale" />
          </div>
        )}
      </div>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-[14px] tabular-nums">
        <dt className="text-(--dev-muted)">Battles won</dt>
        <dd className="text-right">{player.battlesWon}</dd>
        <dt className="text-(--dev-muted)">Duels won</dt>
        <dd className="text-right">{player.duelsWon}</dd>
        <dt className="text-(--dev-muted)">{Name} caught</dt>
        <dd className="text-right">{player.caught}</dd>
        <dt className="text-(--dev-muted)">Dex</dt>
        <dd className="text-right">
          {player.dexCaught} / {player.dexTotal} · {pct(player)}%
        </dd>
      </dl>
      {!mine && <PlayerActions player={player.id} />}
    </div>
  );
}

/** Online / Away / Offline, by the player's name. */
function PresenceChip({ player }: { player: string }) {
  const status = useDuels((s) => s.presence[player]);
  return (
    <span className="mt-1 flex shrink-0 items-center gap-1.5 text-[12px] text-(--dev-muted)" data-testid="player-panel-presence">
      {status ? <PresenceDot status={status} /> : <span className="inline-block size-2.5 border-2 border-[#283040] bg-[#5a6078]" />}
      {status === "online" ? "Online" : status === "away" ? "Away" : "Offline"}
    </span>
  );
}

/** Challenge and Trade under the stats, with why they're off underneath (once when it's the same). */
function PlayerActions({ player }: { player: string }) {
  const challengeWhy = useChallengeWhy(player);
  const tradeWhy = useTradeWhy(player);
  const reasons = [...new Set([challengeWhy, tradeWhy].filter((w): w is string => !!w))];
  return (
    <div className="space-y-2">
      {/* Side by side when there's room, else one above the other. */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-3">
        <ChallengeButton player={player} />
        <TradeRequestButton player={player} />
      </div>
      {reasons.map((r) => (
        <p key={r} className="text-center text-[12px] text-(--dev-muted)" data-testid="player-why">
          {r}
        </p>
      ))}
    </div>
  );
}

/** The Players button at the top of the side panel, next to the Dex's. */
export function DevicePlayersButton() {
  const open = useCreatures((s) => s.playersOpen);
  return (
    <SquareButton
      title={open ? "Close the player list" : "Players"}
      aria-label={open ? "Close the player list" : "Players"}
      aria-pressed={open}
      onClick={() => (open ? closePlayers() : openPlayers())}
      className={cn(open && "bg-[#f8c030] text-[#283040] hover:bg-[#f8d050]")}
      data-testid="open-players"
    >
      <Users className="size-3.5" strokeWidth={2.5} />
    </SquareButton>
  );
}

/** Keeps the list drawn while it slides away (like `useDexLayer`). */
export function usePlayersLayer() {
  const open = useCreatures((s) => s.playersOpen);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return { open, mounted: mounted || open, gone: () => setMounted(false) };
}
