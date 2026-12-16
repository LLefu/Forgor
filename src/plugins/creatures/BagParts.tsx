import { useEffect, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { Backpack, Minus, Plus, Store, X } from "lucide-react";
import { Tooltip as T } from "radix-ui";
import { usePortalContainer } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { showError } from "@/components/Toasts";
import type { PlacedCreature } from "@/data/creatures";
import type { Item } from "./dex/format";
import { EVOLUTION_CATEGORY, EVOLUTION_EXTRA_ITEMS, EVOLUTION_HELD_ITEMS, SHOP_ITEMS, SPECIAL_CATEGORIES, SPECIAL_ITEMS, canBeSpecial, isEvolutionItem, dailyPick, dayKey, holdable, isBall, itemEffect, itemName, needsMove, priceOf, itemUseOf } from "./game/items";
import { buy, loadBag, useBag, MAX_COUNT } from "./bag";
import { giveItem, inBattle, maxHpOf, takeHeldItem, applyItemOutside } from "./battleState";
import { LcdSwitch, SlideLayer } from "./Dex";
import { BallIcon } from "./Ball";
import { Sprite } from "./Sprite";
import { DEVICE, PixelBar, Plate, SquareButton, pixelBox, HEADING, SMALL_COMMAND, CommandButton } from "./PixelUi";
import { idOf, refreshSave, shownName, spriteOf, title, useCreatureSprites, useSave, useSpeciesById } from "./shared";
import { closeBag, openBag, openBagFor, openShop, useCreatures, useDex, useDexKey } from "./state";
import { TRADE_ITEM_DRAG, offerItem, tradeAction, useTrade } from "./tradeState";
import { PIXEL_CARD } from "./DexEntries";
import { PIXEL_FONT } from "./PixelUi";

/**
 * The bag and the shop, in the device's look: both slide up over the team and PC like the Dex, their
 * items as keys on a dark screen, the picked item in the side panel (`ItemPanel`) with what you can
 * do with it there: use it, give it to hold, or buy it.
 */

// ── Reading items ───────────────────────────────────────────────────────────

export function useItemById(id: number | null | undefined) {
  const dex = useDex();
  const key = useDexKey();
  const loaded = useCreatures((s) => s.loaded);
  return useQuery({ queryKey: [...key, "item", "id", id], queryFn: () => dex.get("item", id!), enabled: loaded && id != null, staleTime: Infinity, retry: false });
}

/** The bag pocket an item goes in, from its category (PokeAPI's pockets, grouped the way the bag shows them). */
export type Pocket = "items" | "medicine" | "balls" | "berries";
const POCKETS: { value: Pocket; label: string }[] = [
  { value: "items", label: "Items" },
  { value: "medicine", label: "Medicine" },
  { value: "balls", label: "Balls" },
  { value: "berries", label: "Berries" },
];

function pocketOf(item: Item, pocket: string | undefined): Pocket {
  if (pocket === "pokeballs" || (!pocket && isBall(item))) return "balls";
  if (pocket === "medicine") return "medicine";
  if (pocket === "berries") return "berries";
  return "items";
}

/** Each bag item with the pocket it goes in (undefined while still loading). */
export function useBagItems(ids: number[]) {
  const dex = useDex();
  const key = useDexKey();
  const loaded = useCreatures((s) => s.loaded);
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: [...key, "item-with-pocket", id],
      queryFn: async () => {
        const item = await dex.get("item", id);
        const category = await dex.follow("item-category", item.category).catch(() => null);
        return { item, pocket: pocketOf(item, category?.pocket.name) };
      },
      enabled: loaded,
      staleTime: Infinity,
      retry: false,
    })),
  });
  return { list: results.flatMap((r) => (r.data ? [r.data] : [])), loading: results.some((r) => r.isLoading) };
}

/** An item's picture from the API; without one, a ball for balls and a little bag for the rest. */
export function ItemIcon({ item, className }: { item: Pick<Item, "name" | "sprites"> | undefined; className?: string }) {
  const src = item?.sprites.default ?? null;
  const [broken, setBroken] = useState<string | null>(null);
  if (!item) return <span className={cn("block shrink-0", className)} aria-hidden />;
  if (!src || broken === src) return isBall(item) ? <BallIcon className={cn("shrink-0", className)} /> : <BagGlyph className={cn("shrink-0", className)} />;
  return <img src={src} alt="" className={cn("shrink-0 object-contain [image-rendering:pixelated]", className)} onError={() => setBroken(src)} draggable={false} />;
}

const BAG_PIXELS = ["....XXXX....", "...X....X...", "..XXXXXXXX..", ".XooooooooX.", "XooooooooooX", "XoooXXXXoooX", "XoooXooXoooX", "XoooXXXXoooX", "XooooooooooX", "XooooooooooX", ".XXXXXXXXXX."];
function BagGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 12 11" className={className} shapeRendering="crispEdges" aria-hidden>
      {BAG_PIXELS.flatMap((row, y) =>
        [...row].map((p, x) => (p === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={p === "X" ? "#283040" : "#e8a020"} />)),
      )}
    </svg>
  );
}

const COIN_PIXELS = ["..XXXX..", ".XooooX.", "XooXXooX", "XoXooooX", "XoXooooX", "XooXXooX", ".XooooX.", "..XXXX.."];
/** A pixel coin, next to every amount of coins. */
export function CoinIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 8 8" className={cn("inline-block shrink-0", className)} shapeRendering="crispEdges" aria-hidden>
      {COIN_PIXELS.flatMap((row, y) =>
        [...row].map((p, x) => (p === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={p === "X" ? "#8a5a10" : "#f8c030"} />)),
      )}
    </svg>
  );
}

export const coins = (n: number) => n.toLocaleString("en-US");

function Coins({ n, testId }: { n: number; testId?: string }) {
  return (
    <span className="inline-flex items-center gap-1 tabular-nums" data-testid={testId}>
      <CoinIcon className="size-3.5" />
      {coins(n)}
    </span>
  );
}

// ── The buttons at the top of the side panel ────────────────────────────────

export function DeviceBagButton() {
  const open = useCreatures((s) => s.bagOpen);
  return (
    <SquareButton
      title={open ? "Close the bag" : "Bag"}
      aria-label={open ? "Close the bag" : "Bag"}
      aria-pressed={open}
      onClick={() => (open ? closeBag() : openBag())}
      className={cn(open && "bg-[#f8c030] text-[#283040] hover:bg-[#f8d050]")}
      data-testid="open-bag"
    >
      <Backpack className="size-3.5" strokeWidth={2.5} />
    </SquareButton>
  );
}

export function DeviceShopButton() {
  const open = useCreatures((s) => s.shopOpen);
  return (
    <SquareButton
      title={open ? "Close the shop" : "Shop"}
      aria-label={open ? "Close the shop" : "Shop"}
      aria-pressed={open}
      onClick={() => (open ? closeBag() : openShop())}
      className={cn(open && "bg-[#f8c030] text-[#283040] hover:bg-[#f8d050]")}
      data-testid="open-shop"
    >
      <Store className="size-3.5" strokeWidth={2.5} />
    </SquareButton>
  );
}

/** Keeps a layer drawn while it slides away (like `useDexLayer`). */
export function useBagLayer(which: "bagOpen" | "shopOpen") {
  const open = useCreatures((s) => s[which]);
  const [mounted, setMounted] = useState(open);
  if (open && !mounted) setMounted(true);
  return { open, mounted: mounted || open, gone: () => setMounted(false) };
}

// ── The bag ─────────────────────────────────────────────────────────────────

export function BagLayer({ cover, leaving, onGone }: { cover: boolean; leaving: boolean; onGone: () => void }) {
  return (
    <SlideLayer cover={cover} leaving={leaving} onGone={onGone} onEscape={closeBag} testId={leaving ? "bag-leaving" : "bag"}>
      <BagBody />
    </SlideLayer>
  );
}

function BagBody() {
  const bag = useBag();
  const giving = useCreatures((s) => s.giving);
  const save = useSave();
  // Mid-trade a click puts the item in your offer instead.
  const trading = useTrade((t) => t.session?.phase === "choosing");
  const receiver = giving && !trading ? save.data?.find((c) => c.id === giving) : undefined;
  const receiverSpecies = useSpeciesById(receiver?.speciesId);
  const [over, setOver] = useState(false);
  // Until one is picked: the first pocket with something in it.
  const [chosen, setPocket] = useState<Pocket | null>(null);
  const picked = useCreatures((s) => s.item);
  useEffect(() => {
    void loadBag().catch((e: unknown) => showError(e, "Couldn't read your bag"));
  }, []);
  const entries = Object.values(bag.items);
  const items = useBagItems(entries.map((e) => e.id).sort((a, b) => a - b));
  const pocket = chosen ?? POCKETS.find((p) => items.list.some((i) => i.pocket === p.value))?.value ?? "items";
  const shown = items.list.filter((i) => i.pocket === pocket);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Plate>
          Bag · <Coins n={bag.coins} testId="bag-coins" />
        </Plate>
        <LcdSwitch label="Bag pocket" value={pocket} options={POCKETS} onChange={setPocket} testId="bag-pockets" />
        <div className="ml-auto">
          <SquareButton title="Close the bag (Esc)" aria-label="Close the bag" onClick={closeBag} data-testid="bag-close">
            <X className="size-3.5" />
          </SquareButton>
        </div>
      </div>
      {trading && (
        <p className="mb-2 text-[13px] font-semibold text-white/90" data-testid="bag-trading">
          Drag an item onto your offer, or click it to add one.
        </p>
      )}
      {receiver && (
        <p className="mb-2 text-[13px] font-semibold text-white/90" data-testid="bag-giving">
          Drag an item onto {shownName(receiver, receiverSpecies.data)}&apos;s held item, or click it to give it.
        </p>
      )}
      <Screen
        over={over}
        // A held item dragged back here goes back in the bag.
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(HELD_DRAG)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const id = e.dataTransfer.getData(HELD_DRAG);
          if (!id) return;
          e.preventDefault();
          takeHeldItem(id)
            .catch((err: unknown) => showError(err, "Couldn't take it"))
            .finally(() => void refreshSave());
        }}
      >
        <div className="grid grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-1.5" data-testid="bag-items">
          {shown.map(({ item }) => (
            <BagKey key={item.name} item={item} count={bag.items[item.name]?.count ?? 0} active={picked === item.id} giveTo={receiver} trading={trading} />
          ))}
        </div>
        {!items.loading && shown.length === 0 && (
          <p className="p-6 text-center text-[15px] text-[#a8b0c4]" data-testid="bag-empty">
            {entries.length ? `Nothing in ${POCKETS.find((p) => p.value === pocket)?.label.toLowerCase()}.` : "Your bag is empty."}
          </p>
        )}
      </Screen>
    </>
  );
}

/** The dark screen the keys sit on (like the PC's and the Dex's). */
function Screen({ children, over, ...drop }: { children: React.ReactNode; over?: boolean } & Pick<React.HTMLAttributes<HTMLDivElement>, "onDragOver" | "onDragLeave" | "onDrop">) {
  return (
    <div
      {...drop}
      className={cn("min-h-0 flex-1 overflow-y-auto border-[3px] border-[#283040] p-2 text-[#e6eaf2]", over && "outline outline-[3px] -outline-offset-[6px] outline-[#f8c030]")}
      style={{ background: DEVICE.screenDark, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}
      data-remember-scroll
    >
      {children}
    </div>
  );
}

const keyStyle = (active: boolean): React.CSSProperties =>
  active
    ? { background: "var(--dev-key-active)", boxShadow: "inset 0 0 0 3px #f8c030, inset 0 6px 0 rgba(0,0,0,0.18)" }
    : { background: DEVICE.key, boxShadow: "inset 0 3px 0 rgba(255,255,255,0.35), inset 0 -4px 0 rgba(0,0,0,0.2)" };

function BagKey({ item, count, active, giveTo, trading }: { item: Item; count: number; active: boolean; giveTo?: PlacedCreature; trading?: boolean }) {
  const id = item.id;
  const canHold = holdable(item);
  return (
    <button
      type="button"
      // Holdable items drag onto a creature's held item (in the side panel); mid-trade, any item onto your offer.
      draggable={canHold || trading}
      onDragStart={(e) => {
        e.dataTransfer.setData(trading ? TRADE_ITEM_DRAG : ITEM_DRAG, JSON.stringify({ name: item.name, id: item.id }));
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => {
        if (trading) return tradeAction(() => offerItem(item, 1));
        // Opened from a creature's held item: a click gives it (a drag does the same).
        if (giveTo) {
          if (canHold) void give(item, giveTo);
          else showError(new Error(`${itemName(item)} can't be held.`), "Can't give it");
          return;
        }
        useCreatures.setState((s) => ({ item: s.item === id ? null : id, asideOpen: true }));
      }}
      aria-current={active || undefined}
      className="relative flex min-w-0 items-center gap-2 border-2 border-[#283040] p-1.5 text-left text-[#283040] after:pointer-events-none after:absolute after:inset-0 after:bg-white/0 hover:after:bg-white/15"
      style={keyStyle(active)}
      data-testid="bag-item"
      data-item={item.name}
    >
      <ItemIcon item={item} className="size-8" />
      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{itemName(item)}</span>
      <span className="text-[14px] tabular-nums" data-testid="bag-item-count">
        ×{count}
      </span>
    </button>
  );
}

// ── The shop ────────────────────────────────────────────────────────────────

export function ShopLayer({ cover, leaving, onGone }: { cover: boolean; leaving: boolean; onGone: () => void }) {
  return (
    <SlideLayer cover={cover} leaving={leaving} onGone={onGone} onEscape={closeBag} testId={leaving ? "shop-leaving" : "shop"}>
      <ShopBody />
    </SlideLayer>
  );
}

/** Today's specials, the same for everyone: one item out of special balls, vitamins and Power items, and one evolution item. */
export function useSpecials() {
  const dex = useDex();
  const key = useDexKey();
  const day = dayKey();
  return useQuery({
    queryKey: [...key, "shop-specials", day],
    queryFn: async () => {
      const fixed = new Set(SHOP_ITEMS);
      const fromCategories = async (ids: number[]) =>
        (await Promise.all(ids.map((id) => dex.get("item-category", id).catch(() => null)))).flatMap((c) => (c ? c.items.map((i) => ({ ...i, category: c.name })) : []));
      const items = async (ids: number[]) =>
        (await Promise.all(ids.map((id) => dex.get("item", id).catch(() => null)))).flatMap((i) => (i ? [{ name: i.name, url: `${dex.base}item/${i.id}/`, category: i.category.name }] : []));
      const [shop, shopExtra, evolution, evolutionExtra] = await Promise.all([
        fromCategories(SPECIAL_CATEGORIES),
        items(SPECIAL_ITEMS),
        fromCategories([EVOLUTION_CATEGORY]),
        items([...EVOLUTION_EXTRA_ITEMS, ...EVOLUTION_HELD_ITEMS]),
      ]);
      const special = dailyPick(
        [...shop, ...shopExtra].filter((i) => !fixed.has(idOf(i.url)) && canBeSpecial({ name: i.name, category: { name: i.category, url: "" } })),
        day,
      );
      const evolve = dailyPick([...evolution, ...evolutionExtra], day, "evolution");
      return { special: special ? idOf(special.url) : null, evolution: evolve ? idOf(evolve.url) : null };
    },
    staleTime: Infinity,
    retry: false,
  });
}

function ShopBody() {
  const bag = useBag();
  const picked = useCreatures((s) => s.item);
  const specials = useSpecials();
  const today = [
    { id: specials.data?.special, label: "Today's special", testId: "shop-special" },
    { id: specials.data?.evolution, label: "Today's evolution item", testId: "shop-evolution" },
  ].filter((t): t is { id: number; label: string; testId: string } => t.id != null);
  useEffect(() => {
    void loadBag().catch((e: unknown) => showError(e, "Couldn't read your bag"));
  }, []);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Plate>
          Shop · <Coins n={bag.coins} testId="shop-coins" />
        </Plate>
        <div className="ml-auto">
          <SquareButton title="Close the shop (Esc)" aria-label="Close the shop" onClick={closeBag} data-testid="shop-close">
            <X className="size-3.5" />
          </SquareButton>
        </div>
      </div>
      <Screen>
        {today.length > 0 && (
          <div className="mb-3 grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-x-1.5 gap-y-3">
            {today.map((t) => (
              <div key={t.testId} className="min-w-0">
                <div className="mb-1.5 px-1 text-[12px] uppercase tracking-wide" style={{ color: DEVICE.lcd }}>
                  {t.label}
                </div>
                <ShopKey id={t.id} active={picked === t.id} special={t.testId} />
              </div>
            ))}
          </div>
        )}
        <div className="mb-1.5 px-1 text-[12px] uppercase tracking-wide" style={{ color: DEVICE.lcd }}>
          Every day
        </div>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-1.5" data-testid="shop-items">
          {SHOP_ITEMS.map((id) => (
            <ShopKey key={id} id={id} active={picked === id} />
          ))}
        </div>
      </Screen>
    </>
  );
}

/** A key in the shop; `special` = its test id when it's one of today's specials (drawn yellow). */
function ShopKey({ id, active, special }: { id: number; active: boolean; special?: string }) {
  const item = useItemById(id);
  // An item this API doesn't have isn't for sale.
  if (!item.data) return null;
  return (
    <button
      type="button"
      onClick={() => useCreatures.setState((s) => ({ item: s.item === id ? null : id, asideOpen: true }))}
      aria-current={active || undefined}
      className="relative flex min-w-0 items-center gap-2 border-2 border-[#283040] p-1.5 text-left text-[#283040] after:pointer-events-none after:absolute after:inset-0 after:bg-white/0 hover:after:bg-white/15"
      style={special && !active ? { ...keyStyle(false), background: "#f8c030" } : keyStyle(active)}
      data-testid={special ?? "shop-item"}
      data-item={item.data.name}
    >
      <ItemIcon item={item.data} className="size-8" />
      <span className="min-w-0 flex-1 truncate text-[14px] font-semibold">{itemName(item.data)}</span>
      <span className="text-[14px]">
        <Coins n={priceOf(item.data)} />
      </span>
    </button>
  );
}

// ── The side panel: the picked item ─────────────────────────────────────────

type Action = { kind: "use" | "give"; creature?: string };

/** The item picked in the bag or the shop: what it is, and what you can do with it here. */
export function ItemPanel({ id, shop }: { id: number; shop?: boolean }) {
  const item = useItemById(id);
  const count = useBag((s) => (item.data ? (s.items[item.data.name]?.count ?? 0) : 0));
  const [lines, setLines] = useState<string[]>([]);
  const [action, setAction] = useState<Action | null>(null);
  if (item.error) return <p className="p-6 text-center text-[14px]">{item.error.message}</p>;
  if (!item.data) return null;
  const it = item.data;
  const use = itemUseOf(it);
  const usable = !!use || isEvolutionItem(it);
  const say = (l: string[]) => setLines(l);
  return (
    <div className="space-y-4 p-4 text-(--dev-text)" data-testid="item-panel" data-item={it.name}>
      <div className="flex items-center gap-3">
        <div className="grid size-16 shrink-0 place-items-center border-[3px] border-[#283040]" style={{ background: DEVICE.screen, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
          <ItemIcon item={it} className="size-12" />
        </div>
        <div className="min-w-0">
          <div className="text-[20px] font-semibold leading-tight" data-testid="item-panel-name">
            {itemName(it)}
          </div>
          <div className="text-[13px] text-(--dev-muted)">{title(it.category.name)}</div>
          <div className="text-[13px]" data-testid="item-panel-count">
            In your bag: {count}
          </div>
        </div>
      </div>
      <p className="text-[15px] leading-snug">{itemEffect(it) || "No description."}</p>

      {lines.length > 0 && (
        <div className={cn(pixelBox, "px-3 py-2 text-[15px] leading-snug")} data-testid="item-message" aria-live="polite">
          {lines.map((l, i) => (
            <div key={i}>{l}</div>
          ))}
        </div>
      )}

      {shop ? (
        <BuyBox item={it} say={say} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2">
            {usable && (
              <CommandButton
                label="Use"
                color="#38a848"
                className={SMALL_COMMAND}
                disabled={count < 1}
                onClick={() => setAction(action?.kind === "use" ? null : { kind: "use" })}
                data-testid="item-use"
              />
            )}
            {holdable(it) && (
              <CommandButton
                label="Give"
                color="#3878e0"
                className={SMALL_COMMAND}
                disabled={count < 1}
                onClick={() => setAction(action?.kind === "give" ? null : { kind: "give" })}
                data-testid="item-give"
              />
            )}
          </div>
          {action && <PickCreature item={it} action={action} setAction={setAction} say={say} />}
        </>
      )}
    </div>
  );
}

function BuyBox({ item, say }: { item: Item; say: (l: string[]) => void }) {
  const coinsNow = useBag((s) => s.coins);
  const [n, setN] = useState(1);
  const [busy, setBusy] = useState(false);
  const price = priceOf(item);
  const most = Math.max(1, Math.min(99, MAX_COUNT, Math.floor(coinsNow / price)));
  const name = itemName(item);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-[15px]">
        <span>Price</span>
        <Coins n={price} testId="item-price" />
      </div>
      <div className="flex items-center gap-2">
        <SquareButton aria-label="One less" onClick={() => setN((x) => Math.max(1, x - 1))} disabled={n <= 1} data-testid="buy-less">
          <Minus className="size-3.5" />
        </SquareButton>
        <span className="min-w-10 text-center text-[18px] tabular-nums" data-testid="buy-count">
          ×{n}
        </span>
        <SquareButton aria-label="One more" onClick={() => setN((x) => Math.min(99, x + 1))} disabled={n >= 99} data-testid="buy-more">
          <Plus className="size-3.5" />
        </SquareButton>
        <button type="button" className="text-[13px] underline decoration-dotted" onClick={() => setN(most)}>
          Max
        </button>
        <span className="ml-auto text-[15px]">
          <Coins n={price * n} testId="buy-total" />
        </span>
      </div>
      <CommandButton
        label="Buy"
        color="#e8a020"
        className={cn(SMALL_COMMAND, "w-full text-center")}
        disabled={busy || coinsNow < price * n}
        onClick={() => {
          setBusy(true);
          buy(item.name, item.id, price, n)
            .then(() => say([`You bought ${n} ${n === 1 ? name : plural(name)}!`]))
            .catch((e: unknown) => say([e instanceof Error ? e.message : String(e)]))
            .finally(() => setBusy(false));
        }}
        data-testid="buy"
      />
      {coinsNow < price * n && <p className="text-[13px] text-(--dev-muted)">You don&apos;t have enough coins. Win battles to earn more.</p>}
    </div>
  );
}

const plural = (name: string) => (/(s|x|sh|ch)$/i.test(name) ? `${name}es` : /[^aeiou]y$/i.test(name) ? `${name.slice(0, -1)}ies` : `${name}s`);

/** Picking the creature to use the item on, or to give it to (your team, like the games). */
function PickCreature({ item, action, setAction, say }: { item: Item; action: Action; setAction: (a: Action | null) => void; say: (l: string[]) => void }) {
  const save = useSave();
  // Eggs take no items.
  const team = (save.data ?? []).filter((c) => c.at.place === "team" && !c.egg);
  const [busy, setBusy] = useState(false);
  const use = itemUseOf(item);
  const picked = team.find((c) => c.id === action.creature);
  const fighting = inBattle();

  const run = (c: PlacedCreature, move?: number) => {
    setBusy(true);
    const go =
      action.kind === "give"
        ? giveItem(item, c.id).then((old) => [`You gave the ${itemName(item)} to ${c.nickname ?? "it"}.`, ...(old ? [`You took back the ${title(old)}.`] : [])])
        : applyItemOutside(item, c.id, move);
    go.then((l) => {
      say(l.filter(Boolean));
      setAction(null);
    })
      .catch((e: unknown) => say([e instanceof Error ? e.message : String(e)]))
      .finally(() => {
        setBusy(false);
        void refreshSave();
      });
  };

  if (fighting) return <p className="text-[14px] text-(--dev-muted)">During a battle, use items from the battle&apos;s Bag.</p>;
  if (picked && action.kind === "use" && needsMove(use)) {
    return (
      <div className="space-y-1.5" data-testid="item-pick-move">
        <div className={HEADING}>Restore which move?</div>
        {picked.moves.map((m, i) => (
          <button
            key={m.name}
            type="button"
            disabled={busy}
            onClick={() => run(picked, i)}
            className={cn(pixelBox, "flex w-full items-center justify-between px-3 py-1.5 text-left text-[15px] hover:bg-white disabled:opacity-60")}
            data-testid="item-move"
          >
            <span>{title(m.name)}</span>
            <span className="tabular-nums">
              {m.pp}/{m.maxPp}
            </span>
          </button>
        ))}
        <button type="button" className="text-[13px] underline decoration-dotted" onClick={() => setAction({ kind: "use" })}>
          Back
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-1.5" data-testid="item-pick-creature">
      <div className={HEADING}>{action.kind === "give" ? "Give it to…" : "Use it on…"}</div>
      {team.map((c) => (
        <TeamRow key={c.id} creature={c} disabled={busy} onPick={() => (action.kind === "use" && needsMove(use) ? setAction({ kind: "use", creature: c.id }) : run(c))} />
      ))}
    </div>
  );
}

function TeamRow({ creature: c, disabled, onPick }: { creature: PlacedCreature; disabled: boolean; onPick: () => void }) {
  const species = useSpeciesById(c.speciesId);
  const sprites = useCreatureSprites(c);
  const held = useHeldItem(c.heldItem);
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onPick}
      className={cn(pixelBox, "flex w-full items-center gap-2 px-2 py-1 text-left hover:bg-white disabled:opacity-60")}
      data-testid="item-target"
    >
      <Sprite src={spriteOf(c.shiny, sprites)} alt="" trim className="size-10 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-[15px] font-semibold">
          <span className="truncate">{shownName(c, species.data)}</span>
          <span className="text-[13px] font-normal">Lv. {c.level}</span>
        </span>
        <HpLine creature={c} />
      </span>
      {held && <ItemIcon item={held} className="size-6" />}
    </button>
  );
}

function HpLine({ creature: c }: { creature: PlacedCreature }) {
  const { maxHp } = useMaxHp(c);
  if (!maxHp) return null;
  return (
    <span className="mt-0.5 flex items-center gap-1.5 text-[12px] tabular-nums">
      <PixelBar value={c.hp / maxHp} kind="hp" className="flex-1" />
      {c.hp <= 0 ? "Fainted" : `${c.hp}/${maxHp}`}
    </span>
  );
}

function useMaxHp(c: PlacedCreature) {
  const dex = useDex();
  const key = useDexKey();
  const q = useQuery({
    queryKey: [...key, "max-hp", c.id, c.level, c.pokemonId, c.nature, JSON.stringify(c.evs)],
    queryFn: () => maxHpOf(dex, c),
    staleTime: Infinity,
  });
  return { maxHp: q.data ?? 0 };
}

/** The item a creature holds, from the bag's numbers (null while unknown). */
function useHeldItem(name: string | null) {
  const id = useBag((s) => (name ? s.ids[name] : undefined));
  const byId = useItemById(id);
  // A name the bag has never seen (given another way): asked by name, which APIs like pokeapi.co answer.
  const dex = useDex();
  const key = useDexKey();
  const byName = useQuery({ queryKey: [...key, "item", "name", name], queryFn: () => dex.get("item", name!), enabled: !!name && id === undefined, staleTime: Infinity, retry: false });
  return byId.data ?? byName.data ?? null;
}

/** Drag data: a bag item ({ name, id }) on its way to a creature, and a held item (its creature's id) on its way back. */
const ITEM_DRAG = "application/x-forgor-creature-item";
const HELD_DRAG = "application/x-forgor-creature-held";

async function give(item: { name: string; id: number }, c: PlacedCreature) {
  try {
    await giveItem(item, c.id);
  } catch (e) {
    showError(e, "Couldn't give it");
  } finally {
    void refreshSave();
  }
}

/**
 * The creature panel's held item, near the top: a slot with the item's picture. Click = the bag opens
 * next to it (items drag onto the slot, or click to give); drag the item out onto the bag to take it
 * back, or × to do the same.
 */
/**
 * A held item's hover card in the device's look: its picture, name and what it does (the API's short
 * effect), plus what clicking the slot does. Nothing held = no card (the slot's title says what to do).
 */
function ItemHover({ item, name, hint, children }: { item: Item | null | undefined; name: string | null; hint: string | null; children: React.ReactElement }) {
  const container = usePortalContainer();
  if (!name) return children;
  const effect = item ? itemEffect(item) : "";
  return (
    <T.Root delayDuration={200}>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal container={container}>
        <T.Content side="bottom" align="start" sideOffset={8} collisionPadding={8} className={cn("pixel-device z-50 w-64 space-y-1.5 p-3 text-[13px]", PIXEL_CARD)} style={PIXEL_FONT} data-testid="held-item-hover">
          <div className="flex items-center gap-2">
            <ItemIcon item={item ?? undefined} className="size-8" />
            <span className="text-[16px] font-semibold">{name}</span>
          </div>
          <p className="leading-snug">{effect || "No description."}</p>
          {hint && <p className="text-[12px] text-(--dev-muted,#606878)">{hint}</p>}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}

export function HeldItemSlot({ creature: c, foreign }: { creature: PlacedCreature; foreign?: boolean }) {
  const item = useHeldItem(c.heldItem);
  const giving = useCreatures((s) => s.bagOpen && s.giving === c.id);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void loadBag().catch(() => {});
  }, []);
  const name = c.heldItem ? (item ? itemName(item) : title(c.heldItem)) : null;
  const fighting = inBattle();
  const locked = foreign || fighting;
  return (
    <div className="flex items-center justify-center gap-2" data-testid="creature-held-item">
      <ItemHover item={item} name={name} hint={foreign ? null : fighting ? "Not during a battle" : giving ? "Click to close the bag" : "Click to change it, drag it back to the bag"}>
      <button
        type="button"
        disabled={locked && !c.heldItem}
        // A held item has a hover card instead (`ItemHover`).
        title={c.heldItem ? undefined : foreign ? "Holds nothing" : fighting ? "Not during a battle" : giving ? "Close the bag" : "Give it an item to hold"}
        onClick={() => {
          if (locked) return;
          if (giving) closeBag();
          else openBagFor(c.id);
        }}
        draggable={!locked && !!c.heldItem}
        onDragStart={(e) => {
          e.dataTransfer.setData(HELD_DRAG, c.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(e) => {
          if (locked || !e.dataTransfer.types.includes(ITEM_DRAG)) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          const raw = e.dataTransfer.getData(ITEM_DRAG);
          if (!raw) return;
          e.preventDefault();
          const dropped = JSON.parse(raw) as { name: string; id: number };
          setBusy(true);
          void give(dropped, c).finally(() => setBusy(false));
        }}
        className={cn(
          "relative grid size-12 shrink-0 place-items-center border-[3px] border-[#283040] after:pointer-events-none after:absolute after:inset-0 hover:after:bg-white/20 disabled:cursor-default",
          !c.heldItem && "border-dashed",
          (over || giving) && "outline outline-[3px] outline-offset-1 outline-[#f8c030]",
          busy && "opacity-60",
        )}
        style={{ background: DEVICE.screen, boxShadow: "inset 2px 2px 0 rgba(0,0,0,0.12)" }}
        data-testid="creature-held-slot"
        data-item={c.heldItem ?? undefined}
      >
        {c.heldItem ? <ItemIcon item={item ?? undefined} className="size-9" /> : <Plus className="size-4 text-(--dev-muted)" aria-hidden />}
      </button>
      </ItemHover>
      <div className="min-w-0 text-left leading-tight">
        <div className="text-[11px] uppercase tracking-wider text-(--dev-muted)">Held item</div>
        <div className="flex items-center gap-1.5 text-[15px]">
          <span className="truncate" data-testid="creature-held-name">
            {name ?? "None"}
          </span>
          {c.heldItem && !locked && (
            <button
              type="button"
              title="Put it back in the bag"
              aria-label="Put it back in the bag"
              className="text-(--dev-muted) hover:text-(--dev-text)"
              onClick={() => {
                setBusy(true);
                takeHeldItem(c.id)
                  .catch((e: unknown) => showError(e, "Couldn't take it"))
                  .finally(() => {
                    setBusy(false);
                    void refreshSave();
                  });
              }}
              data-testid="creature-take-item"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
