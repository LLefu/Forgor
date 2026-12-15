import { useState } from "react";
import { ArrowLeftRight, Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { showError } from "@/components/Toasts";
import type { OwnedCreature } from "@/data/creatures";
import { CommandButton, DeviceCase, GenderMark, InfoButton, Plate, pixelBox } from "./PixelUi";
import { Sprite } from "./Sprite";
import { TextBox, YesNo } from "./LearnMove";
import { shownName, spriteOf, useCreatureSprites, useSpeciesById } from "./shared";
import { busyLinking, challenge, useDuels } from "./duelState";
import { closeTrade, confirmTrade, offer, quitTrade, tradeAction, useTrade, whyNotTrade, type Offer } from "./tradeState";
import { useBattle } from "./battleState";
import { useTeamLocked } from "./encounterState";
import { useCreatures } from "./state";

/**
 * The trade screen (the games' link trade), where a wild encounter or a duel goes: your offer and
 * theirs side by side, then "Trade X for Y?" with the games' Yes/No in the text box. Your team and
 * PC stay below it to pick from (they can't be rearranged meanwhile); the side panel's Offer button
 * offers the creature shown there.
 */
export function TradeScreen() {
  const s = useTrade((x) => x.session)!;
  const [asking, setAsking] = useState<"trade" | "quit" | null>(null);
  const choosing = s.phase === "choosing";
  const both = !!(s.mine && s.theirs);
  const mineName = useName(s.mine?.creature);
  const theirName = useName(s.theirs?.creature);

  let text: React.ReactNode;
  let menu: React.ReactNode = null;
  if (!choosing) {
    text = s.lines.at(-1) ?? "Trading…";
    if (s.phase === "done" || s.phase === "over") menu = <CommandButton label="Continue" color="#3878e0" onClick={closeTrade} className="h-11 w-40 shrink-0" data-testid="trade-done" />;
  } else if (asking === "quit") {
    text = "Stop trading?";
    menu = <YesNo testId="trade-quit" onAnswer={(yes) => (setAsking(null), yes && tradeAction(quitTrade))} />;
  } else if (asking === "trade" && both) {
    text = `Trade ${mineName} for ${s.foe.name}'s ${theirName}?`;
    menu = <YesNo testId="trade" onAnswer={(yes) => (setAsking(null), yes && tradeAction(() => confirmTrade(true)))} />;
  } else {
    text = !s.mine
      ? "Pick one of your creatures below, then Offer it in its panel."
      : !s.theirs
        ? `Waiting for ${s.foe.name} to pick a creature…`
        : s.myYes
          ? `Waiting for ${s.foe.name}…`
          : s.theirYes
            ? `${s.foe.name} wants to trade. Trade?`
            : "Both picked. Trade?";
    menu = (
      <div className="flex shrink-0 flex-col gap-2">
        {s.myYes ? (
          <CommandButton label="Not yet" color="#808898" onClick={() => tradeAction(() => confirmTrade(false))} className="h-11 w-36" data-testid="trade-undo" />
        ) : (
          <CommandButton label="Trade" color="#38a848" disabled={!both} onClick={() => setAsking("trade")} className="h-11 w-36" data-testid="trade-go" />
        )}
        <CommandButton label="Quit" color="#3878e0" onClick={() => setAsking("quit")} className="h-11 w-36" data-testid="trade-quit" />
      </div>
    );
  }

  return (
    <DeviceCase lights data-testid="trade" data-phase={s.phase}>
      <div className="mb-3 flex h-[26px] items-center">
        <Plate>
          <span className="flex items-center gap-1.5">
            <ArrowLeftRight className="size-3.5" strokeWidth={2.5} /> Trade · with {s.foe.name}
          </span>
        </Plate>
      </div>
      <div className="mb-3 grid grid-cols-2 gap-3">
        <OfferCard title="Your offer" offer={s.mine} yes={s.myYes} testId="trade-mine" empty="Nothing yet" />
        <OfferCard
          title={`${s.foe.name}'s offer`}
          offer={s.theirs}
          yes={s.theirYes}
          testId="trade-theirs"
          empty="Choosing…"
          onInfo={() => useTrade.setState({ viewing: true })}
        />
      </div>
      <div className="h-[116px]">
        <TextBox menu={menu}>
          <span data-testid="trade-text">{text}</span>
        </TextBox>
      </div>
    </DeviceCase>
  );
}

function useName(c: OwnedCreature | undefined) {
  const species = useSpeciesById(c?.speciesId);
  return c ? shownName(c, species.data) : "";
}

function OfferCard({ title, offer: o, yes, empty, testId, onInfo }: { title: string; offer: Offer | null; yes: boolean; empty: string; testId: string; onInfo?: () => void }) {
  const c = o?.creature;
  const sprites = useCreatureSprites(c);
  const name = useName(c);
  return (
    <div className={cn(pixelBox, "flex min-h-[120px] items-center gap-3 px-3 py-2")} data-testid={testId} data-offered={!!c || undefined} data-yes={yes || undefined}>
      {c ? (
        <>
          <Sprite src={spriteOf(c.shiny, sprites)} alt={name} trim className="size-20 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[12px] uppercase tracking-wider opacity-60">{title}</div>
            <div className="flex items-center gap-1.5 text-[19px] font-semibold">
              {onInfo && <InfoButton label={`About ${name}`} onClick={onInfo} data-testid="trade-theirs-info" />}
              <span className="truncate">{name}</span>
              <GenderMark gender={c.gender} />
            </div>
            <div className="text-[15px]">Lv. {c.level}</div>
            {yes && (
              <div className="mt-1 flex items-center gap-1 text-[14px] text-[#2f8a3c]" data-testid={`${testId}-yes`}>
                <Check className="size-4" strokeWidth={3} /> Ready to trade
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="w-full text-center">
          <div className="text-[12px] uppercase tracking-wider opacity-60">{title}</div>
          <div className="text-[17px] opacity-70">{empty}</div>
        </div>
      )}
    </div>
  );
}

/** In the side panel during a trade, over your creature: offer it. */
export function OfferButton({ id }: { id: string }) {
  const s = useTrade((x) => x.session);
  const [sending, setSending] = useState(false);
  if (!s || s.phase !== "choosing") return null;
  const offered = s.mine?.creature.id === id;
  return (
    <div className="border-b-2 border-dashed border-[#283040]/25 p-3">
      <CommandButton
        label={offered ? "Offered" : "Offer for trade"}
        color="#38a848"
        disabled={offered || sending}
        onClick={() => {
          setSending(true);
          offer(id)
            .catch((e: unknown) => showError(e, "Trade"))
            .finally(() => setSending(false));
        }}
        className="h-11 w-full text-center"
        data-testid="trade-offer"
      />
    </div>
  );
}

/** The side panel's Trade button for a player, under Challenge. */
export function TradeRequestButton({ player }: { player: string }) {
  const me = useCreatures((s) => s.trainer?.id);
  const ready = useDuels((s) => s.ready);
  const status = useDuels((s) => s.presence[player]);
  const waiting = useDuels((s) => !!(s.duel || s.outgoing || s.incoming));
  const trading = useTrade((s) => !!s.session);
  const busy = waiting || trading;
  useBattle((s) => s.battle);
  useTeamLocked();
  const [sending, setSending] = useState(false);
  if (player === me) return null;
  const why = !ready ? "Connecting…" : !status ? "Not in Forgor right now" : (whyNotTrade() ?? (busy || busyLinking() ? "You're already in a duel or a trade, or have a request waiting" : null));
  return (
    <div className="space-y-1">
      <CommandButton
        label="Trade"
        color="#38a848"
        disabled={!!why || sending}
        onClick={() => {
          setSending(true);
          challenge(player, "trade")
            .catch((e: unknown) => showError(e, "Trade"))
            .finally(() => setSending(false));
        }}
        className="h-11 w-full"
        data-testid="player-trade"
      />
      {/* The reasons both share show under Challenge already. */}
      {why && why === whyNotTrade() && !useBattle.getState().battle && <p className="text-center text-[12px] text-(--dev-muted)">{why}</p>}
    </div>
  );
}
