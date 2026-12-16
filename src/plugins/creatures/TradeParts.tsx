import { useEffect, useState } from "react";
import { ArrowLeftRight, Check, Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { showError } from "@/components/Toasts";
import type { OwnedCreature } from "@/data/creatures";
import { CommandButton, linkColor, DeviceCase, GenderMark, InfoButton, Plate, pixelBox } from "./PixelUi";
import { Sprite } from "./Sprite";
import { EggSprite } from "./Egg";
import { crackStage, eggWords } from "./game/breeding";
import { TextBox, YesNo } from "./LearnMove";
import { shownName, spriteOf, useCreatureSprites, useSpeciesById } from "./shared";
import { busyLinking, challenge, useDuels } from "./duelState";
import { TRADE_CREATURE_DRAG, TRADE_ITEM_DRAG, closeTrade, confirmTrade, offerCoins, offerCreature, offerItem, quitTrade, tradeAction, unofferItem, useTrade, whyNotTrade, type Offer } from "./tradeState";
import { CoinIcon, ItemIcon, useItemById } from "./BagParts";
import { useBag } from "./bag";
import { MAX_OFFER_ITEMS, offerIsEmpty, type OfferedItem } from "./game/trade";
import { itemName } from "./game/items";
import { useBattle } from "./battleState";
import { useTeamLocked } from "./encounterState";
import { openBag, useCreatures } from "./state";
import { A_NAME, NAME } from "./name";

/**
 * The trade screen (the games' link trade), where a wild encounter or a duel goes: your offer and
 * theirs side by side, then "Trade X for Y?" with the games' Yes/No in the text box. Your team and
 * PC stay below it to pick from (they can't be rearranged meanwhile): drag a creature, or an item from
 * the Bag, onto your offer.
 */
export function TradeScreen() {
  const s = useTrade((x) => x.session)!;
  const [asking, setAsking] = useState<"trade" | "quit" | null>(null);
  const choosing = s.phase === "choosing";
  // Both have an offer (each starts with an empty one) and at least one of them holds something.
  const both = !!(s.mine && s.theirs) && !(offerIsEmpty(s.mine!) && offerIsEmpty(s.theirs!));
  const mineText = useSummary(s.mine);
  const theirText = useSummary(s.theirs);

  let text: React.ReactNode;
  let menu: React.ReactNode = null;
  if (!choosing) {
    text = s.lines.at(-1) ?? "Trading…";
    if (s.phase === "done" || s.phase === "over") menu = <CommandButton label="Continue" color="#3878e0" onClick={closeTrade} className="h-11 w-40 shrink-0" data-testid="trade-done" />;
  } else if (asking === "quit") {
    text = "Stop trading?";
    menu = <YesNo testId="trade-quit" onAnswer={(yes) => (setAsking(null), yes && tradeAction(quitTrade))} />;
  } else if (asking === "trade" && both) {
    text = `Trade ${mineText} for ${s.foe.name}'s ${theirText}?`;
    menu = <YesNo testId="trade" onAnswer={(yes) => (setAsking(null), yes && tradeAction(() => confirmTrade(true)))} />;
  } else {
    text = !both
      ? `Drag ${A_NAME} or items from your Bag onto your offer, or add coins.`
      : s.myYes
        ? `Waiting for ${s.foe.name}…`
        : s.theirYes
          ? `${s.foe.name} wants to trade. Trade?`
          : "Trade?";
    menu = (
      <div className="flex shrink-0 flex-col gap-2">
        {s.myYes ? (
          <CommandButton label="Not yet" color="#808898" onClick={() => tradeAction(() => confirmTrade(false))} className="h-11 w-28 @lg/page:w-36" data-testid="trade-undo" />
        ) : (
          <CommandButton label="Trade" color="#38a848" disabled={!both} onClick={() => setAsking("trade")} className="h-11 w-28 @lg/page:w-36" data-testid="trade-go" />
        )}
        <CommandButton label="Quit" color="#3878e0" onClick={() => setAsking("quit")} className="h-11 w-28 @lg/page:w-36" data-testid="trade-quit" />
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
      {/* Side by side when there's room, else one above the other. */}
      <div className="mb-3 grid grid-cols-1 gap-3 @2xl/page:grid-cols-2">
        <OfferCard title="Your offer" offer={s.mine} yes={s.myYes} testId="trade-mine" mine={choosing} />
        <OfferCard
          title={`${s.foe.name}'s offer`}
          offer={s.theirs}
          yes={s.theirYes}
          testId="trade-theirs"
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

function useName(c: OwnedCreature | null | undefined) {
  const species = useSpeciesById(c?.speciesId);
  return c ? shownName(c, species.data) : "";
}

/** "Kit, 3 items and 500 coins": what an offer holds, short (for the question in the text box). */
function useSummary(o: Offer | null) {
  const name = useName(o?.creature);
  if (!o || offerIsEmpty(o)) return "nothing";
  const count = o.items.reduce((a, i) => a + i.count, 0);
  const parts = [...(o.creature ? [name] : []), ...(count ? [`${count} item${count === 1 ? "" : "s"}`] : []), ...(o.coins ? [`${o.coins.toLocaleString("en-US")} coins`] : [])];
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/**
 * One side's offer: a creature (or none), four item slots and coins. Yours (`mine`) can be changed:
 * × takes the creature back, a click on an item takes one back (+ opens the Bag to add some), the
 * coins are a field.
 */
function OfferCard({ title, offer: o, yes, testId, onInfo, mine }: { title: string; offer: Offer | null; yes: boolean; testId: string; onInfo?: () => void; mine?: boolean }) {
  const c = o?.creature ?? null;
  const sprites = useCreatureSprites(c ?? undefined);
  const name = useName(c);
  const [over, setOver] = useState(false);
  // Yours takes a creature from the team/PC or an item from the Bag, dropped anywhere on it.
  const drop = mine
    ? {
        onDragOver: (e: React.DragEvent) => {
          if (!e.dataTransfer.types.includes(TRADE_CREATURE_DRAG) && !e.dataTransfer.types.includes(TRADE_ITEM_DRAG)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setOver(true);
        },
        onDragLeave: (e: React.DragEvent) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        },
        onDrop: (e: React.DragEvent) => {
          setOver(false);
          const id = e.dataTransfer.getData(TRADE_CREATURE_DRAG);
          const item = e.dataTransfer.getData(TRADE_ITEM_DRAG);
          if (!id && !item) return;
          e.preventDefault();
          if (id) tradeAction(() => offerCreature(id));
          else tradeAction(() => offerItem(JSON.parse(item) as { name: string; id: number }, 1));
        },
      }
    : {};
  return (
    <div
      className={cn(pixelBox, "flex min-w-0 flex-col gap-2 px-3 py-2", over && "outline-dashed outline-[3px] -outline-offset-[7px] outline-[#38a848]")}
      data-testid={testId}
      data-offered={(o && !offerIsEmpty(o)) || undefined}
      data-yes={yes || undefined}
      {...drop}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="text-[12px] uppercase tracking-wider opacity-60">{title}</div>
        {yes && (
          <div className="flex items-center gap-1 text-[14px] text-[#2f8a3c]" data-testid={`${testId}-yes`}>
            <Check className="size-4" strokeWidth={3} /> Ready to trade
          </div>
        )}
      </div>
      <div className="flex min-h-[64px] items-center gap-3" data-testid={`${testId}-creature`}>
        {c ? (
          <>
            {c.egg ? <EggSprite stage={crackStage(c.egg)} className="size-16 shrink-0" /> : <Sprite src={spriteOf(c.shiny, sprites)} alt={name} trim className="size-16 shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[19px] font-semibold">
                {onInfo && <InfoButton label={`About ${name}`} onClick={onInfo} data-testid="trade-theirs-info" />}
                <span className="truncate">{name}</span>
                {!c.egg && <GenderMark gender={c.gender} />}
              </div>
              <div className="text-[15px]">{c.egg ? eggWords(c.egg).split(".")[0] : `Lv. ${c.level}`}</div>
            </div>
            {mine && (
              <button type="button" title="Take it back" aria-label={`Take the ${NAME} back`} className="opacity-60 hover:opacity-100" onClick={() => tradeAction(() => offerCreature(null))} data-testid="trade-unoffer-creature">
                <X className="size-4" />
              </button>
            )}
          </>
        ) : (
          <div className="flex-1 text-center text-[15px] opacity-60">{mine ? `Drag ${A_NAME} here` : o ? `No ${NAME}` : "Choosing…"}</div>
        )}
      </div>
      <div className="grid grid-cols-4 gap-1.5" data-testid={`${testId}-items`}>
        {Array.from({ length: MAX_OFFER_ITEMS }, (_, i) => {
          const item = o?.items[i];
          return item ? <OfferedItemSlot key={item.name} item={item} mine={mine} /> : <EmptySlot key={`empty-${i}`} mine={mine} />;
        })}
      </div>
      <div className="flex items-center justify-between gap-2 text-[15px]">
        <span className="opacity-60">Coins</span>
        {mine ? <CoinsField coins={o?.coins ?? 0} /> : <CoinsShown coins={o?.coins ?? 0} testId={`${testId}-coins`} />}
      </div>
    </div>
  );
}

const SLOT = "relative grid h-11 w-full place-items-center border-2 border-[#283040] bg-white/60";

function OfferedItemSlot({ item, mine }: { item: OfferedItem; mine?: boolean }) {
  const data = useItemById(item.id).data;
  const label = data ? itemName(data) : item.name;
  const inner = (
    <>
      <ItemIcon item={data} className="size-7" />
      <span className="absolute -bottom-1 -right-1 bg-[#283040] px-0.5 text-[11px] leading-tight text-white tabular-nums">×{item.count}</span>
    </>
  );
  return mine ? (
    <button type="button" title={`${label} ×${item.count}: click to take one back`} className={cn(SLOT, "hover:bg-white")} onClick={() => tradeAction(() => unofferItem(item.name, 1))} data-testid="trade-item" data-item={item.name}>
      {inner}
    </button>
  ) : (
    <span title={`${label} ×${item.count}`} className={SLOT} data-testid="trade-item" data-item={item.name}>
      {inner}
    </span>
  );
}

function EmptySlot({ mine }: { mine?: boolean }) {
  return mine ? (
    <button type="button" title="Add items: drag them here from your Bag (click to open it)" className={cn(SLOT, "border-dashed bg-transparent opacity-60 hover:opacity-100")} onClick={() => (useTrade.setState({ viewing: false }), openBag())} data-testid="trade-add-items">
      <Plus className="size-4" />
    </button>
  ) : (
    <span className={cn(SLOT, "border-dashed bg-transparent opacity-40")} />
  );
}

function CoinsShown({ coins, testId }: { coins: number; testId: string }) {
  return (
    <span className="flex items-center gap-1 text-[16px] tabular-nums" data-testid={testId}>
      <CoinIcon className="size-4" />
      {coins.toLocaleString("en-US")}
    </span>
  );
}

/** Your offer's coins: typed, sent on Enter or leaving the field (no more than you have). */
function CoinsField({ coins }: { coins: number }) {
  const have = useBag((b) => b.coins);
  const [text, setText] = useState(String(coins));
  useEffect(() => setText(String(coins)), [coins]);
  const commit = () => {
    const n = Math.min(have, Math.max(0, Math.floor(Number(text.replace(/[^0-9]/g, "")) || 0)));
    setText(String(n));
    if (n !== coins) tradeAction(() => offerCoins(n));
  };
  return (
    <label className="flex items-center gap-1 text-[16px]" title={`Coins to give (you have ${have.toLocaleString("en-US")})`}>
      <CoinIcon className="size-4" />
      <input
        value={text}
        inputMode="numeric"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        aria-label="Coins to give"
        className="h-8 w-20 border-2 border-[#283040] bg-white px-1.5 text-right tabular-nums outline-none focus:border-[#5880c8]"
        data-testid="trade-coins"
      />
    </label>
  );
}

/** Why you can't ask `player` to trade now (null = you can). */
export function useTradeWhy(player: string): string | null {
  const ready = useDuels((s) => s.ready);
  const status = useDuels((s) => s.presence[player]);
  const waiting = useDuels((s) => !!(s.duel || s.outgoing || s.incoming));
  const trading = useTrade((s) => !!s.session);
  // Read again when a battle or a wild creature changes what whyNotTrade says.
  useBattle((s) => s.battle);
  useTeamLocked();
  return !ready ? "Connecting…" : !status ? "Not in Forgor right now" : (whyNotTrade() ?? (waiting || trading || busyLinking() ? "You're already in a duel or a trade, or have a request waiting" : null));
}

/** The side panel's Trade button for a player (the reason it's off shows under both buttons: PlayerPanel). */
export function TradeRequestButton({ player }: { player: string }) {
  const me = useCreatures((s) => s.trainer?.id);
  const why = useTradeWhy(player);
  const [sending, setSending] = useState(false);
  if (player === me) return null;
  return (
    <CommandButton
      label="Trade"
      color={linkColor("#38a848", !!why)}
      disabled={!!why || sending}
      title={why ?? undefined}
      onClick={() => {
        setSending(true);
        challenge(player, "trade")
          .catch((e: unknown) => showError(e, "Trade"))
          .finally(() => setSending(false));
      }}
      className="h-10 w-full px-2 text-center text-[16px] disabled:opacity-100"
      data-testid="player-trade"
    />
  );
}
