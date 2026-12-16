import { useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Swords } from "lucide-react";
import { cn } from "@/lib/utils";
import { showError } from "@/components/Toasts";
import { BattleDriverContext, BattleView, type BattleDriver } from "./BattleView";
import { useBattle } from "./battleState";
import { CommandButton, linkColor, DeviceCase, Plate, pixelBox } from "./PixelUi";
import { PENDING_FOR, answerChallenge, cancelChallenge, challenge, closeDuel, duelChoose, useDuelBattle, useDuels } from "./duelState";
import { usePlayers } from "./players";
import { useCreatures } from "./state";
import type { Presence, SessionKind } from "@/platform/creatureDuels";
import { TradeScreen } from "./TradeParts";
import { useTrade } from "./tradeState";
import { Name } from "./name";

/**
 * Duels on the Creatures page: a challenge to you (Accept / Decline), yours waiting for an answer
 * (Cancel), and the duel itself on the battle screen (BattleView through a duel driver). Shown
 * above the team and PC, where a wild encounter goes.
 */
export function DuelArea() {
  const { incoming, outgoing, duel } = useDuels();
  const trading = useTrade((s) => !!s.session);
  if (duel) return <DuelScreen />;
  if (trading) return <TradeScreen />;
  if (incoming) return <Incoming />;
  if (outgoing) return <Outgoing />;
  return null;
}

const nameOf = (id: string) => usePlayers.getState().players?.find((p) => p.id === id)?.name ?? "Someone";

/** Seconds left of a challenge's time to answer. */
function useLeft(createdAt: string) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  return Math.max(0, Math.ceil((Date.parse(createdAt) + PENDING_FOR - now) / 1000));
}

function Banner({ children, testId, kind }: { children: React.ReactNode; testId: string; kind: SessionKind }) {
  const Icon = kind === "trade" ? ArrowLeftRight : Swords;
  return (
    <DeviceCase lights data-testid={testId} data-kind={kind}>
      <div className="mb-3 flex h-[26px] items-center">
        <Plate>
          <span className="flex items-center gap-1.5">
            <Icon className="size-3.5" strokeWidth={2.5} /> {kind === "trade" ? "Trade" : "Duel"}
          </span>
        </Plate>
      </div>
      <div className={cn(pixelBox, "flex flex-wrap items-center gap-3 px-4 py-3 text-[17px]")}>{children}</div>
    </DeviceCase>
  );
}

function Incoming() {
  const row = useDuels((s) => s.incoming)!;
  const players = usePlayers((s) => s.players);
  const name = useMemo(() => nameOf(row.challenger), [row.challenger, players]); // eslint-disable-line react-hooks/exhaustive-deps
  const left = useLeft(row.createdAt);
  const battling = useBattle((s) => !!s.battle && !s.finished);
  const [busy, setBusy] = useState(false);
  const answer = (accept: boolean) => {
    setBusy(true);
    answerChallenge(accept)
      .catch((e: unknown) => showError(e, "Duel"))
      .finally(() => setBusy(false));
  };
  return (
    <Banner testId="duel-incoming" kind={row.kind}>
      <span className="min-w-0 flex-1">
        <b>{name}</b> {row.kind === "trade" ? "wants to trade with you!" : "challenges you to a duel!"} <span className="text-[14px] opacity-70">({left}s)</span>
        {battling && <span className="block text-[14px] opacity-70">Finish your battle first.</span>}
      </span>
      <CommandButton label="Accept" color="#38a848" disabled={busy || battling} onClick={() => answer(true)} className="h-11 w-32" data-testid="duel-accept" />
      <CommandButton label="Decline" color="#e04838" disabled={busy} onClick={() => answer(false)} className="h-11 w-32" data-testid="duel-decline" />
    </Banner>
  );
}

function Outgoing() {
  const row = useDuels((s) => s.outgoing)!;
  const left = useLeft(row.createdAt);
  return (
    <Banner testId="duel-outgoing" kind={row.kind}>
      <span className="min-w-0 flex-1">
        Waiting for <b>{nameOf(row.opponent)}</b> to answer… <span className="text-[14px] opacity-70">({left}s)</span>
      </span>
      <CommandButton label="Cancel" color="#3878e0" onClick={() => void cancelChallenge().catch((e: unknown) => showError(e, "Duel"))} className="h-11 w-32" data-testid="duel-cancel" />
    </Banner>
  );
}

function DuelScreen() {
  const duel = useDuels((s) => s.duel)!;
  const started = useDuelBattle((s) => !!s.state);
  const driver = useMemo<BattleDriver>(
    () => ({
      store: useDuelBattle,
      move: (slot) => duelChoose({ move: slot }),
      switchTo: (id) => duelChoose({ switchTo: id }),
      throwBall: () => {},
      useItem: () => {},
      // BattleView asks first, in its own text box.
      run: () => duelChoose("forfeit"),
      close: closeDuel,
      duel: { foe: duel.foe.name },
    }),
    [duel.foe.name],
  );
  return (
    <DeviceCase lights data-testid="duel">
      <div className="mb-3 flex h-[26px] items-center">
        <Plate>
          <span className="flex items-center gap-1.5">
            <Swords className="size-3.5" strokeWidth={2.5} /> Duel · vs {duel.foe.name}
          </span>
        </Plate>
      </div>
      {started ? (
        <BattleDriverContext.Provider value={driver}>
          <BattleView />
        </BattleDriverContext.Provider>
      ) : (
        <div className={cn(pixelBox, "px-4 py-3 text-[17px]")} data-testid="duel-starting">
          Waiting for {duel.foe.name}…
        </div>
      )}
    </DeviceCase>
  );
}

/** A player's dot: green on the Creatures page, orange elsewhere in Forgor, none when away from Forgor. */
export function PresenceDot({ status, className }: { status: Presence | undefined; className?: string }) {
  if (!status) return null;
  return (
    <span
      className={cn("inline-block size-2.5 shrink-0 border-2 border-[#283040]", className)}
      style={{ background: status === "online" ? "#48c858" : "#f0a030" }}
      title={status === "online" ? `Online: on the ${Name} page` : `Away: in Forgor, not on the ${Name} page`}
      data-testid="player-presence"
      data-status={status}
    />
  );
}

/** Why `player` can't be challenged now (null = they can). */
export function useChallengeWhy(player: string): string | null {
  const ready = useDuels((s) => s.ready);
  const status = useDuels((s) => s.presence[player]);
  const waiting = useDuels((s) => !!(s.duel || s.outgoing || s.incoming));
  const trading = useTrade((s) => !!s.session);
  const battling = useBattle((s) => !!s.battle && !s.finished);
  return !ready ? "Connecting…" : !status ? "Not in Forgor right now" : battling ? "Finish your battle first" : waiting || trading ? "You're already in a duel or a trade, or have a request waiting" : null;
}

/** The side panel's Challenge button for a player (the reason it's off shows under both buttons: PlayerPanel). */
export function ChallengeButton({ player }: { player: string }) {
  const me = useCreatures((s) => s.trainer?.id);
  const why = useChallengeWhy(player);
  const [sending, setSending] = useState(false);
  if (player === me) return null;
  return (
    <CommandButton
      label="Challenge"
      color={linkColor("#e04838", !!why)}
      disabled={!!why || sending}
      title={why ?? undefined}
      onClick={() => {
        setSending(true);
        challenge(player)
          .catch((e: unknown) => showError(e, "Duel"))
          .finally(() => setSending(false));
      }}
      className="h-10 w-full px-2 text-center text-[16px] disabled:opacity-100"
      data-testid="player-challenge"
    />
  );
}
