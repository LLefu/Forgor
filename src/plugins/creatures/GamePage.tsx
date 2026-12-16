import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Lock, Pencil, Sparkles, X } from "lucide-react";
import { LoadError } from "@/components/LoadError";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { BOX_SIZE, MAX_FRIENDSHIP, TEAM_SIZE, addOwned, listOwned, setNickname, type PlacedCreature, type Placement } from "@/data/creatures";
import { DexError } from "./dex/client";
import { PC_GAP, fitBox, type BoxFit } from "./game/pcFit";
import { boxList, loadBoxNames, useBoxNames } from "./boxes";
import { liftSprite } from "./spriteDrag";
import { BoxDrops, BoxPicker, DRAG_TYPE, NewBoxButton, useDragging } from "./BoxParts";
import type { Species } from "./dex/format";
import { makeCreature } from "./game/create";
import { MAX_TRAINER_NAME, becomeTrainer, cleanTrainerName, trainerNumber } from "./trainer";
import { STAT_NAMES, ballLabel, friendshipLabel, levelProgress, measure, natureMultiplier, sizeLabel, statsOf, xpForLevel, MAX_LEVEL } from "./game/rules";
import { STARTER_LEVEL, STARTER_SPECIES } from "./game/starters";
import { genTitle } from "./dexInfo";
import { DexPanel, Fold } from "./DexPanel";
import { DuelArea } from "./DuelParts";
import { TRADE_CREATURE_DRAG, useTrade } from "./tradeState";
import { useDuels } from "./duelState";
import { PlayerPanel, PlayersLayer, DevicePlayersButton, usePlayersLayer } from "./PlayerList";
import { Dex, useDexLayer } from "./Dex";
import { loadBag } from "./bag";
import { TimeBadge } from "./TimeOfDay";
import { BagLayer, DeviceBagButton, DeviceShopButton, HeldItemSlot, ItemPanel, ShopLayer, useBagLayer } from "./BagParts";
import { EntryHover, EntryPanel, useEntryByName } from "./DexEntries";
import { english, number, refreshSave, openDex, closeDex, shownName, speciesName, creatureArtwork, spriteOf, title, useCreatureSprites, useFormById, usePokemonById, useResource, useSave, useSpeciesById } from "./shared";
import { closeAside, loadCreatures, useCreatures, useDex, useDexKey } from "./state";
import { Sprite } from "./Sprite";
import { useBattle } from "./battleState";
import { EvolutionLayer } from "./Evolution";
import { LearnLayer } from "./LearnMove";
import { EncounterCard } from "./EncounterCard";
import { CommandButton, DEVICE, DeviceCase, GenderMark, PixelBar, PixelStatus, PixelTag, Plate, SquareButton, devicePaper, typeColor, HEADING } from "./PixelUi";
import { BallIcon } from "./Ball";
import { EggSprite } from "./Egg";
import { crackStage } from "./game/breeding";
import { DaycarePanel, DeviceDaycareButton, EggDetail, HatchLayer } from "./DaycareParts";
import { CreatureMenu, ReleaseHost, TRADING_WHY, moveCreature, useLocked } from "./CreatureMenu";

/**
 * The Team page: your team (6) and the PC (boxes of 60). With nothing saved yet
 * it is the starter choice. Moving is HTML5 drag & drop between slots.
 */



export function GamePage() {
  const { loaded } = useCreatures();
  useEffect(() => void loadCreatures(), []);
  useEffect(() => void loadBag().catch((e: unknown) => showError(e, "Couldn't read your bag")), []);
  const save = useSave();
  const preview = useCreatures((s) => import.meta.env.DEV && s.starterPreview);
  const askName = useCreatures((s) => s.trainerLoaded && !s.trainer);

  if (save.error) return <LoadError error={save.error} onRetry={() => save.refetch()} className="p-8" />;
  if (!save.data || !loaded) return <div className="p-8 text-sm text-muted-foreground">Loading your save…</div>;
  return (
    <div className="relative flex h-full min-h-0 flex-col" data-testid="game-page">
      {save.data.length && !preview ? <TeamAndPc owned={save.data} /> : <StarterChoice />}
      {/* A save from before trainers: your name, once. (A new save asks for it with the starter.) */}
      {askName && save.data.length > 0 && !preview && <TrainerPrompt />}
    </div>
  );
}

// ── Starter choice ──────────────────────────────────────────────────────────

function StarterChoice() {
  const dex = useDex();
  const key = useDexKey();
  const [choosing, setChoosing] = useState(false);
  const layer = useDexLayer();
  // Numbers the API doesn't have are left out; anything else that fails shows.
  const starters = useQuery({
    queryKey: [...key, "starters"],
    queryFn: async () =>
      (
        await Promise.all(
          STARTER_SPECIES.map((id) =>
            dex.get("pokemon-species", id).catch((e: unknown) => {
              if (e instanceof DexError && e.kind === "not-found") return null;
              throw e;
            }),
          ),
        )
      ).filter((s): s is Species => !!s),
    staleTime: Infinity,
    retry: false,
  });
  const groups = useMemo(() => {
    const out = new Map<string, { generation: Species["generation"]; species: Species[] }>();
    for (const s of starters.data ?? []) {
      const g = out.get(s.generation.url) ?? { generation: s.generation, species: [] };
      g.species.push(s);
      out.set(s.generation.url, g);
    }
    return [...out.values()];
  }, [starters.data]);

  // A click shows a starter in the side panel; its Choose button there makes it yours (no dialog: you've just looked at it).
  const [picked, setPicked] = useState<Species | null>(null);
  const dexOpen = useCreatures((s) => s.dexOpen);
  const trainer = useCreatures((s) => s.trainer);
  const [trainerName, setTrainerName] = useState("");
  const choose = async (s: Species) => {
    // A dev preview over an existing save: nothing is added.
    if (useCreatures.getState().starterPreview) return useCreatures.setState({ starterPreview: false });
    setChoosing(true);
    try {
      const c = await makeCreature(dex, s.id, STARTER_LEVEL, "starter");
      if ((await listOwned()).length) return; // chosen meanwhile (another window)
      // Your name goes with your starter: it's its original trainer, and every creature's after it.
      c.trainer = await becomeTrainer(trainerName);
      await addOwned(c);
      useCreatures.setState({ mine: c.id, box: 0 });
    } catch (e) {
      showError(e, "Couldn't choose that starter");
    } finally {
      setChoosing(false);
      void refreshSave();
    }
  };

  // The same gadget as the team view: the starters as keys on the casing's dark screen (the Dex slides up over it), the side panel beside it.
  return (
    <div className="flex min-h-0 flex-1 overflow-x-auto">
      <div className="flex min-w-[380px] flex-1 flex-col px-6 pb-[20px] pt-4">
        <div className="relative flex min-h-0 flex-1 flex-col">
          {layer.mounted && <Dex cover leaving={!layer.open} onGone={layer.gone} />}
          <DeviceCase lights className="flex min-h-0 flex-1 flex-col" data-testid="starter-choice">
            <div className="mb-3 flex h-[26px] items-center gap-2">
              <Plate className="shrink-0 whitespace-nowrap">Choose your first creature</Plate>
              <span className="min-w-0 truncate text-[13px] text-white/85">It joins your team at level {STARTER_LEVEL}</span>
            </div>
            <div
              className="min-h-0 flex-1 overflow-y-auto border-[3px] border-[#283040] p-2"
              style={{ background: DEVICE.screenDark, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}
            >
              {starters.isPending && <p className="p-2 text-[14px] text-[#a8f0ff]">Loading the starters…</p>}
              {starters.error && <LoadError error={starters.error} onRetry={() => starters.refetch()} />}
              {starters.data && !starters.data.length && (
                <p className="p-2 text-[14px] text-[#a8f0ff]">The API has none of the starter numbers ({STARTER_SPECIES.join(", ")}).</p>
              )}
              {/* Generations side by side as far as the width goes (a generation's three starters in a row), wrapping below. */}
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,430px),1fr))] gap-x-4 gap-y-3">
              {groups.map((g) => (
                <section key={g.generation.url}>
                  {groups.length > 1 && <GenerationLabel link={g.generation} />}
                  <div className="grid grid-cols-3 gap-2">
                    {g.species.map((s) => (
                      <StarterCard key={s.id} species={s} active={picked?.id === s.id} onClick={() => setPicked((p) => (p?.id === s.id ? null : s))} />
                    ))}
                  </div>
                </section>
              ))}
              </div>
            </div>
          </DeviceCase>
        </div>
      </div>
      <aside className={ASIDE} data-testid="creatures-aside">
        <DeviceCase lights className="flex min-h-0 flex-1 flex-col">
          <div className="mb-3 flex items-center gap-2">
            <Plate className="min-w-0 flex-1">{dexOpen ? "Dex" : "Starter"}</Plate>
            <DeviceDexButton />
          </div>
          <PaperScreen>
            {dexOpen ? (
              <DexPick />
            ) : picked ? (
              <div key={picked.id}>
                <div className="flex flex-col items-center gap-1.5 border-b-2 border-dashed border-[#283040]/25 p-4 text-center">
                  {!trainer && <TrainerNameField value={trainerName} onChange={setTrainerName} onEnter={() => void choose(picked)} />}
                  <CommandButton
                    label={`Choose ${speciesName(picked)}`}
                    color="#e86838"
                    className="px-4 py-1.5 text-center text-[16px]"
                    disabled={choosing || (!trainer && !cleanTrainerName(trainerName))}
                    onClick={() => void choose(picked)}
                    data-testid="starter-choose"
                  />
                  <span className="text-[12px] text-(--dev-muted)">
                    {!trainer && !cleanTrainerName(trainerName) ? "Type your trainer name first." : "You can't choose again."}
                  </span>
                </div>
                <DexPanel link={{ id: picked.id }} onSelect={(id) => openDex({ species: id })} full />
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-(--dev-text)" data-testid="starter-empty">
                <BallIcon className="size-12" />
                <div className="text-[20px] font-semibold">Pick a starter</div>
                <p className="text-[13px] text-(--dev-muted)">See what it can do here, then choose it.</p>
              </div>
            )}
          </PaperScreen>
        </DeviceCase>
      </aside>
    </div>
  );
}

/** Your trainer name: asked with your starter (or once for saves from before trainers). It can't change later. */
function TrainerNameField({ value, onChange, onEnter }: { value: string; onChange: (v: string) => void; onEnter: () => void }) {
  return (
    <label className="mb-1 flex w-full max-w-60 flex-col items-center gap-1 text-[13px] text-(--dev-muted)">
      Your name, as a trainer
      <input
        value={value}
        maxLength={MAX_TRAINER_NAME}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && cleanTrainerName(value)) onEnter();
        }}
        placeholder="Name"
        className="h-8 w-full border-2 border-[#283040] bg-(--dev-field) px-2 text-center text-[17px] text-(--dev-text) outline-none placeholder:text-(--dev-muted) focus:border-[#5880c8]"
        data-testid="trainer-name"
      />
    </label>
  );
}

/** Saves from before trainers: asked once, over the Creatures page. */
function TrainerPrompt() {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const go = () => {
    if (!cleanTrainerName(name) || busy) return;
    setBusy(true);
    becomeTrainer(name)
      .catch((e: unknown) => showError(e, "Couldn't save your name"))
      .finally(() => setBusy(false));
  };
  return (
    <div className="absolute inset-0 z-50 grid place-items-center bg-black/40 p-6" data-testid="trainer-prompt">
      <DeviceCase lights className="w-full max-w-sm">
        <Plate className="mb-3">Trainer</Plate>
        <div className={cn(devicePaper, "flex flex-col items-center gap-3 p-5 text-center text-(--dev-text)")}>
          <BallIcon className="size-10" />
          <p className="text-[15px] leading-snug">What&apos;s your name? Your creatures keep it as their original trainer, also when you trade them.</p>
          <TrainerNameField value={name} onChange={setName} onEnter={go} />
          <CommandButton label="OK" color="#e86838" className="px-6 py-1.5 text-[16px]" disabled={busy || !cleanTrainerName(name)} onClick={go} data-testid="trainer-ok" />
        </div>
      </DeviceCase>
    </div>
  );
}

function GenerationLabel({ link }: { link: { url: string } }) {
  const g = useResource("generation", link);
  return <h3 className="mb-2 px-1 text-[13px] uppercase tracking-wide text-[#a8f0ff]">{g.data ? genTitle(g.data) : "\u00a0"}</h3>;
}

/** A starter as a key on the dark screen, like the Dex's: picture, name, types (no number: the user's call). */
function StarterCard({ species, active, onClick }: { species: Species; active: boolean; onClick: () => void }) {
  const variety = species.varieties.find((v) => v.is_default) ?? species.varieties[0];
  const mon = useResource("pokemon", variety?.pokemon);
  return (
    <button
      onClick={onClick}
      aria-current={active || undefined}
      className="relative flex min-w-0 flex-col items-center gap-1 border-2 border-[#283040] p-2 text-[#283040] after:pointer-events-none after:absolute after:inset-0 after:bg-white/0 hover:after:bg-white/15"
      style={
        active
          ? { background: "var(--dev-key-active)", boxShadow: "inset 0 0 0 3px #f8c030, inset 0 6px 0 rgba(0,0,0,0.18)" }
          : { background: DEVICE.key, boxShadow: "inset 0 3px 0 rgba(255,255,255,0.35), inset 0 -4px 0 rgba(0,0,0,0.2)" }
      }
      data-active={active || undefined}
      data-testid="starter-card"
    >
      <Sprite src={mon.data?.sprites.front_default} alt={species.name} trim className="size-24" />
      <span className="max-w-full truncate text-[15px] font-semibold leading-tight">{speciesName(species)}</span>
      <span className="flex flex-wrap justify-center gap-1">
        {mon.data?.types.map((t) => (
          <PixelTag key={t.type.name} color={typeColor(t.type.name)}>
            {t.type.name}
          </PixelTag>
        ))}
      </span>
    </button>
  );
}

// ── Team and PC ─────────────────────────────────────────────────────────────

function TeamAndPc({ owned }: { owned: PlacedCreature[] }) {
  const mine = useCreatures((s) => s.mine);
  const team = owned.filter((c) => c.at.place === "team");
  // A battle takes the team and PC's place (the side panel stays); it shows the creature that's out.
  const wildBattle = useBattle((s) => !!s.battle);
  const dueling = useDuels((s) => !!s.duel);
  // A wild battle or a duel: the team and PC aren't shown (switching is in the battle's TEAM menu).
  const fighting = wildBattle || dueling;
  const fighter = useBattle((s) => s.state?.me.id ?? null);
  // Nothing picked = the side panel's "Select a creature" screen (no default pick).
  const current = owned.find((c) => c.id === (fighting && fighter ? fighter : mine)) ?? null;
  // Clicking the shown creature again unselects it (back to "Select a creature"); from a Dex peek it shows it.
  const select = (id: string) => useCreatures.setState((s) => ({ mine: s.mine === id && !s.peek && !s.daycareOpen ? null : id, peek: null, daycareOpen: false }));
  const peek = useCreatures((s) => s.peek);
  const dexOpen = useCreatures((s) => s.dexOpen);
  const playersOpen = useCreatures((s) => s.playersOpen);
  const daycareOpen = useCreatures((s) => s.daycareOpen);
  const layer = useDexLayer();
  const playersLayer = usePlayersLayer();
  const bagLayer = useBagLayer("bagOpen");
  const shopLayer = useBagLayer("shopOpen");
  const bagOpen = bagLayer.open;
  const shopOpen = shopLayer.open;
  const item = useCreatures((s) => s.item);
  const giving = useCreatures((s) => (s.bagOpen ? s.giving : null));
  const receiver = giving ? (owned.find((c) => c.id === giving) ?? null) : null;
  const locked = useLocked();
  const trading = useTrade((s) => !!s.session);
  const viewing = useTrade((s) => (s.viewing && s.session?.theirs?.creature ? s.session : null));

  // Not mid-battle (the battle's TEAM menu switches), nor while a wild creature is out or a trade runs.
  const move = moveCreature;

  // State, not a ref: the list is made again after every battle (it isn't shown during one), and the sprite size must follow the new one.
  const [teamList, setTeamList] = useState<HTMLDivElement | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const columns = useRef<HTMLDivElement>(null);
  const heights = useHeights(scroller, columns, !fighting);
  const cardSprite = useCardSprite(teamList);
  return (
    <>
      {/* No page header (the user's call): the Dex button is at the top of the side panel. */}
      <div className="flex min-h-0 flex-1 overflow-x-auto">
        {/* The evolution screen covers this side (team and PC, or the battle that just ended), not the side panel. */}
        <div className="relative flex min-w-[380px] flex-1">
        <EvolutionLayer />
        <LearnLayer />
        {/* Eggs ready in the team hatch here, only while this page is open. */}
        <HatchLayer />
        <ReleaseHost />
        <div ref={scroller} className="@container/page min-w-0 flex-1 space-y-6 overflow-y-auto px-6 py-4" data-remember-scroll>
          {/* A wrapper that stays: the team/PC heights watch it, and the banner, wild card and battle inside it are each new elements. */}
          <div className="empty:hidden">
            {/* A duel (or a challenge) goes where the wild encounter does; the encounter waits meanwhile. */}
            <DuelArea />
            {!dueling && !trading && <EncounterCard />}
          </div>
          {/* The Dex slides up over the team and PC (mid-battle, where they aren't shown, it's a block of its own under the battle). */}
          <div className="relative">
          {layer.mounted && <Dex cover={!fighting} leaving={!layer.open} onGone={layer.gone} />}
          {/* The player list, the same way (never both up). */}
          {playersLayer.mounted && <PlayersLayer cover={!fighting} leaving={!playersLayer.open} onGone={playersLayer.gone} />}
          {/* The bag and the shop, the same way. */}
          {bagLayer.mounted && <BagLayer cover={!fighting} leaving={!bagLayer.open} onGone={bagLayer.gone} />}
          {shopLayer.mounted && <ShopLayer cover={!fighting} leaving={!shopLayer.open} onGone={shopLayer.gone} />}
          {/* Your team and PC can't be touched mid-battle: switching happens in the battle's own TEAM menu. */}
          {!fighting && (
          // The team and PC in a gadget's red casing. Wide: the team as a column on the left, the PC beside it. Narrow: the team on top.
          <DeviceCase lights data-testid="creatures-device">
          <div ref={columns} className="grid items-start gap-4 @xl/page:grid-cols-[minmax(0,232px)_minmax(0,1fr)]">
          <section className="flex flex-col @xl/page:sticky @xl/page:top-0" style={heights.team ? { height: heights.team } : undefined}>
            {/* As tall as the PC's header (its arrows), so both screens start on one line. */}
            <div className="mb-3 flex h-[26px] items-center">
              <Plate>
                Team · {team.length}/{TEAM_SIZE}
              </Plate>
              {locked && (
                <span className="ml-2 flex items-center gap-1 text-[12px] font-semibold text-white/85" title={locked} data-testid="team-locked">
                  <Lock className="size-3.5" aria-hidden />
                  Locked
                </span>
              )}
              <TimeBadge className="ml-auto" />
            </div>
            {/* As a column it's exactly as tall as the page shows, in six equal rows: tall rows get big pictures. A light screen framed like the PC's. */}
            <div
              ref={setTeamList}
              className="grid grid-cols-2 gap-2 border-[3px] border-[#283040] p-2 @md/page:grid-cols-3 @xl/page:flex-1 @xl/page:grid-cols-1 @xl/page:min-h-0 @xl/page:[grid-template-rows:repeat(6,minmax(0,1fr))]"
              style={{ background: DEVICE.screen, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}
              data-testid="team"
            >
              {Array.from({ length: TEAM_SIZE }, (_, slot) => {
                const c = team[slot];
                return (
                  <Slot key={slot} at={{ place: "team", slot }} onDrop={move} testId="team-slot" className="min-h-[124px] @xl/page:min-h-0">
                    {c && (
                      <CreatureMenu creature={c}>
                        <TeamCard creature={c} active={c.id === current?.id} onClick={() => select(c.id)} sprite={cardSprite} />
                      </CreatureMenu>
                    )}
                  </Slot>
                );
              })}
            </div>
          </section>
          <PcSection owned={owned} height={heights.pc} current={current?.id ?? null} onSelect={select} onMove={move} />
          </div>
          </DeviceCase>
          )}
          </div>
        </div>
        </div>
        {/* The gadget's other half: the creature picked (in a battle the one that's out), or a Dex entry. Always there, battles too. */}
        {/* The casing fits the page's height; only its screen scrolls (a device doesn't scroll its case). */}
        <aside className={ASIDE} data-testid="creatures-aside">
          <DeviceCase lights className="flex min-h-0 flex-1 flex-col">
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <Plate className="min-w-[7.5rem] flex-1 whitespace-nowrap">{dexOpen ? "Dex" : playersOpen ? "Player" : viewing ? "Their offer" : receiver ? "Your creature" : bagOpen ? "Bag" : shopOpen ? "Shop" : daycareOpen && !fighting ? "Daycare" : peek ? "Dex entry" : fighting ? "In battle" : "Your creature"}</Plate>
              <DeviceDaycareButton />
              <DeviceShopButton />
              <DeviceBagButton />
              <DevicePlayersButton />
              <DeviceDexButton />
              {/* The Dex button closes the Dex itself; × is for a Dex entry. */}
              {!dexOpen && !playersOpen && viewing && (
                <SquareButton title="Close" aria-label="Close" onClick={() => useTrade.setState({ viewing: false })} data-testid="creatures-aside-close">
                  <X className="size-3.5" />
                </SquareButton>
              )}
              {!dexOpen && !playersOpen && !bagOpen && !shopOpen && !viewing && peek && (
                <SquareButton title="Close" aria-label="Close" onClick={closeAside} data-testid="creatures-aside-close">
                  <X className="size-3.5" />
                </SquareButton>
              )}
            </div>
            {dexOpen ? (
              // What's picked in the Dex: a creature, or a move, ability or nature.
              <PaperScreen>
                <DexPick />
              </PaperScreen>
            ) : playersOpen ? (
              <PaperScreen>
                <PlayerPanel />
              </PaperScreen>
            ) : viewing?.theirs ? (
              // The other player's offer, its whole summary (the games show it before you say yes), also over the Bag.
              <PaperScreen>
                <CreatureDetail key={viewing.theirs.event} creature={{ ...viewing.theirs.creature!, at: { place: "team", slot: 0 } }} foreign />
              </PaperScreen>
            ) : receiver ? (
              // The bag opened from this creature's held item: it stays here, items drag onto it.
              <PaperScreen>
                <CreatureDetail key={receiver.id} creature={receiver} />
              </PaperScreen>
            ) : bagOpen || shopOpen ? (
              <PaperScreen>
                {item != null ? (
                  <ItemPanel key={item} id={item} shop={shopOpen} />
                ) : (
                  <p className="p-6 text-center text-[15px] text-(--dev-muted)" data-testid="item-nothing">
                    Pick an item
                  </p>
                )}
              </PaperScreen>
            ) : daycareOpen && !fighting ? (
              // The daycare: in the side panel, so parents drag in from the team and PC beside it.
              <PaperScreen>
                <DaycarePanel owned={owned} locked={locked} onMove={move} />
              </PaperScreen>
            ) : peek ? (
              // A wild creature's entry in the device's look, battle facts first (DexPanel).
              <PaperScreen>
                <DexPanel key={peek.id} link={peek} onSelect={(id) => openDex({ species: id })} full />
              </PaperScreen>
            ) : (
              <PaperScreen>
                {current ? <CreatureDetail key={current.id} creature={current} /> : <NothingPicked />}
              </PaperScreen>
            )}
          </DeviceCase>
        </aside>
      </div>
    </>
  );
}

/**
 * The side panel's paper screen: its content scrolls, the casing around it doesn't, and inside its
 * frame (the light inner line), not over it.
 */
/**
 * The side panel: a third of the page, between 260 and 360 px (a fixed 360 squeezed the team and
 * PC, or the battle, to a sliver in a narrow window). Below both minimums the page scrolls sideways.
 */
const ASIDE = "flex w-[34%] min-w-[260px] max-w-[360px] shrink-0 flex-col pb-[20px] pr-3 pt-4";

function PaperScreen({ children }: { children: React.ReactNode }) {
  return (
    <div className={cn(devicePaper, "flex min-h-0 flex-1 flex-col p-[3px]")}>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-remember-scroll>
        {children}
      </div>
    </div>
  );
}

/** The side panel while the Dex is up: its pick. */
function DexPick() {
  const section = useCreatures((s) => s.section);
  const selected = useCreatures((s) => s.selected);
  const entry = useCreatures((s) => s.entry);
  if (section === "creatures" && selected !== null) return <DexPanel key={selected} link={{ id: selected }} onSelect={(id) => useCreatures.setState({ selected: id })} />;
  if (section !== "creatures" && entry) return <EntryPanel key={`${section} ${entry}`} section={section} name={entry} />;
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-(--dev-text)" data-testid="dex-empty">
      <BallIcon className="size-10" />
      <p className="text-[18px] font-semibold">Pick an entry</p>
      <p className="text-[13px] text-(--dev-muted)">Everything the game&apos;s data says about it shows here.</p>
    </div>
  );
}

/** A team or box slot: a drop target for creatures. */
function Slot({ at, onDrop, testId, className, children }: { at: Placement; onDrop: (id: string, to: Placement) => void; testId: string; className?: string; children?: React.ReactNode }) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={cn(
        // Empty: a dent in the team's screen, or an unlit key on the PC's.
        // Empty: a dent in the team's screen; the PC's slots are just room on its screen.
        !children && at.place === "team" && "border-2 border-dashed border-(--dev-empty-line) bg-(--dev-empty)",
        over && (at.place === "team" ? "outline outline-[3px] outline-[#f8c030]" : "shadow-[inset_0_0_0_2px_#f8c030]"),
        className,
      )}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_TYPE);
        if (!id) return;
        e.preventDefault();
        onDrop(id, at);
      }}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

/** Drag a creature to another slot; not while a wild creature is out. Mid-trade it drags onto your offer instead. */
function useDragProps(c: PlacedCreature) {
  const locked = useLocked();
  if (locked === TRADING_WHY) return tradeDragProps(c);
  return locked ? { draggable: false, title: locked } : dragProps(c);
}

const tradeDragProps = (c: PlacedCreature) => ({
  draggable: true,
  title: "Drag it onto your offer to trade it",
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(TRADE_CREATURE_DRAG, c.id);
    e.dataTransfer.effectAllowed = "move";
    liftSprite(e);
  },
});

const dragProps = (c: PlacedCreature) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(DRAG_TYPE, c.id);
    e.dataTransfer.effectAllowed = "move";
    liftSprite(e);
    // Later: the box select only shows a frame after the drag picture was taken.
    requestAnimationFrame(() => useDragging.setState({ id: c.id }));
  },
  onDragEnd: () => useDragging.setState({ id: null }),
});

/**
 * The team column and the PC are exactly as tall as the page shows: the scroll
 * area's height less its padding and whatever is above them (the grass banner).
 * Wide layout: both, the team stays put (sticky). Narrow (team on top): only the
 * PC, a screen's height of its own.
 */
function useHeights(scroller: React.RefObject<HTMLDivElement | null>, columns: React.RefObject<HTMLDivElement | null>, shown: boolean) {
  const [heights, setHeights] = useState<{ team: number | null; pc: number | null }>({ team: null, pc: null });
  useEffect(() => {
    const box = scroller.current;
    const grid = columns.current;
    if (!box || !grid || !shown) return;
    const measure = () => {
      const style = getComputedStyle(box);
      const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const beside = getComputedStyle(grid).gridTemplateColumns.split(" ").length === 2;
      const above = grid.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - parseFloat(style.paddingTop);
      const fits = Math.max(240, Math.floor(box.clientHeight - pad - above - CASE_BOTTOM));
      const next = beside ? { team: fits, pc: fits } : { team: null, pc: Math.max(240, Math.floor(box.clientHeight - pad)) };
      setHeights((old) => (old.team === next.team && old.pc === next.pc ? old : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    for (const el of box.children) watch.observe(el);
    return () => watch.disconnect();
  }, [scroller, columns, shown]);
  return heights;
}

/** Under the team and PC: the casing's padding, outline and shadow. */
const CASE_BOTTOM = 19;

/** The PC grid's padding. */
const PC_PAD = 4;

/**
 * The PC: named boxes of `BOX_SIZE` slots (the user's design, Dec 2026). + adds a box, the select
 * shows another. A box's slots fill its area: the columns × rows of BOX_SIZE closest to square, stretched
 * to the edges (`fitBox`).
 */
function PcSection({ owned, height, current, onSelect, onMove }: { owned: PlacedCreature[]; height: number | null; current: string | null; onSelect: (id: string) => void; onMove: (id: string, to: Placement) => void }) {
  const area = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<BoxFit>({ cols: 6, rows: 5 });
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const measure = () => {
      const next = fitBox(el.clientWidth - PC_PAD * 2, el.clientHeight - PC_PAD * 2, BOX_SIZE);
      if (next) setFit((old) => (old.cols === next.cols && old.rows === next.rows ? old : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);

  const names = useBoxNames((s) => s.names);
  useEffect(() => void loadBoxNames(), []);
  const boxes = boxList(names, owned);
  const box = Math.min(useCreatures((s) => s.box), boxes.length - 1);
  const inBox = owned.filter((c) => c.at.place === "box" && c.at.box === box);
  const inPc = owned.filter((c) => c.at.place === "box").length;
  const dragging = useDragging((s) => s.id !== null);

  // Picking a creature in the PC elsewhere (the sidebar, the detail panel) shows its box.
  const mine = useCreatures((s) => s.mine);
  const minePlace = owned.find((c) => c.id === mine)?.at;
  const mineBox = minePlace?.place === "box" ? minePlace.box : null;
  useEffect(() => {
    if (mineBox !== null) useCreatures.setState({ box: mineBox });
  }, [mineBox]);

  return (
    <section className="flex min-w-0 flex-col" style={height ? { height } : undefined} data-testid="pc">
      <div className="mb-3 flex h-[26px] items-center gap-1.5">
        <NewBoxButton boxes={boxes} owned={owned} />
        {/* While a creature is dragged the boxes are drop targets (another box is reached that way). */}
        {dragging ? <BoxDrops boxes={boxes} owned={owned} shown={box} onMove={onMove} /> : <BoxPicker boxes={boxes} owned={owned} shown={box} />}
        <Plate className="ml-auto shrink-0" title={`${inPc} in the PC`}>
          PC · {inPc}
        </Plate>
      </div>
      {/* A dark screen; its slots are keys, lit where a creature sits. */}
      <div
        ref={area}
        className="min-h-0 flex-1 overflow-hidden border-[3px] border-[#283040]"
        style={{ background: DEVICE.screenDark, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}
      >
        <div
          className="grid h-full"
          style={{
            padding: PC_PAD,
            gap: PC_GAP,
            gridTemplateColumns: `repeat(${fit.cols}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${fit.rows}, minmax(0, 1fr))`,
          }}
          data-testid="pc-box"
        >
          {Array.from({ length: BOX_SIZE }, (_, slot) => {
            const c = inBox.find((x) => x.at.slot === slot);
            return (
              <Slot key={`${box}:${slot}`} at={{ place: "box", box, slot }} onDrop={onMove} testId="pc-slot">
                {c && (
                  <CreatureMenu creature={c}>
                    <BoxCard creature={c} active={c.id === current} onClick={() => onSelect(c.id)} />
                  </CreatureMenu>
                )}
              </Slot>
            );
          })}
        </div>
      </div>
    </section>
  );
}

/** The card's padding and border above and below the picture (the name only shows on hover, over it). */
const CARD_TEXT = 16;
/** Room beside the picture: the HP bar on the left, its gap and the card's padding. */
const CARD_SIDE = 30;
/** The picture when the row has no room to spare (and in the narrow layout). */
const SMALL_SPRITE = 96;

/**
 * The team as a column is as tall as the PC beside it: each card's picture is
 * as big as its row allows (the text always goes under it). Null when it isn't a column.
 */
function useCardSprite(el: HTMLDivElement | null): number | null {
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    if (!el) return;
    const measure = () => {
      const card = el.firstElementChild?.getBoundingClientRect();
      const oneColumn = getComputedStyle(el).gridTemplateColumns.split(" ").length === 1;
      if (!card || !oneColumn) return setSize(null);
      setSize(Math.max(24, Math.floor(Math.min(card.height - CARD_TEXT, card.width - CARD_SIDE))));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    return () => watch.disconnect();
  }, [el]);
  return size;
}

/** A team member: the HP bar upright on the left, the picture as big as the card allows, name + level under it. */
function TeamCard({ creature: c, active, onClick, sprite }: { creature: PlacedCreature; active: boolean; onClick: () => void; sprite: number | null }) {
  const size = sprite ?? SMALL_SPRITE;
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const sprites = useCreatureSprites(c);
  const maxHp = mon.data ? statsOf(mon.data, c).hp : null;
  const name = shownName(c, species.data);
  const drag = useDragProps(c);
  if (c.egg) return <EggCard creature={c} active={active} onClick={onClick} size={size} drag={drag} />;
  return (
    <button
      {...drag}
      onClick={onClick}
      className={cn(
        "group flex size-full items-stretch gap-1.5 border-2 border-[#283040] p-1.5 text-(--dev-text) shadow-[2px_2px_0_0_rgba(16,20,32,0.3)]",
        active ? "bg-(--dev-paper-active) outline outline-[3px] outline-[#f8c030]" : "bg-(--dev-paper) hover:bg-(--dev-paper-hover)",
      )}
      data-testid="team-card"
      data-fainted={c.hp <= 0 || undefined}
    >
      <PixelBar vertical value={maxHp ? c.hp / maxHp : 0} kind="hp" className={cn("shrink-0", maxHp === null && "invisible")} />
      {/* The picture gets the whole card: the level sits in the top right, the name only shows on hover (the user's ask). */}
      <div className="relative grid min-h-0 min-w-0 flex-1 place-items-center">
        {/* The whole free area, not a square: a wide creature gets the card's width, a tall one its height.
            Standing on the bottom with a shadow under it (like the daycare), so they all stand on the same ground. */}
        <div className={sprite === null ? "relative w-full" : "absolute inset-0"} style={sprite === null ? { height: SMALL_SPRITE } : undefined}>
          <span
            className="absolute bottom-0 left-1/2 h-2.5 -translate-x-1/2 rounded-[50%] bg-(--dev-ground-shadow)"
            style={{ width: Math.round(size * 0.55) }}
            aria-hidden
          />
          <div data-testid="team-sprite" data-drag-sprite className="absolute inset-x-0 bottom-1 top-0">
            <Sprite src={spriteOf(c.shiny, sprites)} alt={c.nickname ?? species.data?.name ?? ""} trim anchor="bottom" className={cn("size-full", c.hp <= 0 && "opacity-40 grayscale")} />
          </div>
        </div>
        <span className="absolute right-0 top-0 flex flex-col items-end gap-1">
          <span className="flex items-center gap-1 text-[13px] leading-none text-(--dev-muted)">
            {c.shiny && <Sparkles className="size-3.5 shrink-0 text-amber-500" aria-label="Shiny" />}
            Lv. {c.level}
          </span>
          <PixelStatus status={c.hp <= 0 ? "fnt" : c.status} />
        </span>
        <span
          className="pointer-events-none absolute inset-x-0 bottom-0 flex min-w-0 translate-y-1 items-center justify-center gap-1 border-2 border-[#283040] bg-(--dev-paper) px-1.5 py-0.5 text-[15px] font-semibold opacity-0 shadow-[2px_2px_0_0_rgba(16,20,32,0.3)] transition-[opacity,translate] duration-150 ease-out group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 motion-reduce:transition-none"
          title={name}
          data-testid="creature-name"
        >
          <span className="truncate">{name}</span>
          <GenderMark gender={c.gender} px={1.5} />
        </span>
      </div>
    </button>
  );
}

/** An egg in the team: its cracks (how close it is), no HP or level. */
function EggCard({ creature: c, active, onClick, size, drag }: { creature: PlacedCreature; active: boolean; onClick: () => void; size: number; drag: ReturnType<typeof useDragProps> }) {
  const ready = !!c.egg && c.egg.left <= 0;
  return (
    <button
      {...drag}
      onClick={onClick}
      className={cn(
        "flex size-full flex-col items-center justify-between gap-0.5 border-2 border-[#283040] p-1.5 text-(--dev-text) shadow-[2px_2px_0_0_rgba(16,20,32,0.3)]",
        active ? "bg-(--dev-paper-active) outline outline-[3px] outline-[#f8c030]" : "bg-(--dev-paper) hover:bg-(--dev-paper-hover)",
      )}
      data-testid="team-card"
      data-egg
    >
      <div className="grid min-h-0 w-full flex-1 place-items-center">
        <div data-testid="team-sprite" data-drag-sprite style={{ width: size * 0.8, height: size * 0.8 }}>
          <EggSprite stage={crackStage(c.egg!)} wobble={ready} className="size-full" />
        </div>
      </div>
      <span className="text-[15px] font-semibold" data-testid="creature-name">
        {ready ? "Egg!" : "Egg"}
      </span>
    </button>
  );
}

function BoxCard({ creature: c, active, onClick }: { creature: PlacedCreature; active: boolean; onClick: () => void }) {
  const species = useSpeciesById(c.speciesId);
  const sprites = useCreatureSprites(c);
  const name = shownName(c, species.data);
  const drag = useDragProps(c);
  return (
    <button
      onClick={onClick}
      title={c.egg ? "Egg" : `${name} · Lv. ${c.level}`}
      {...drag}
      // Just the picture, edge to edge (the user's ask): lit behind it while picked, a light layer on hover.
      className={cn("relative grid size-full place-items-center", active ? "bg-[#f8c030]/25 shadow-[inset_0_0_0_2px_#f8c030]" : "hover:bg-white/10")}
      data-active={active || undefined}
      data-testid="box-card"
    >
      {c.egg ? (
        <span data-drag-sprite className="block size-[70%]">
          <EggSprite stage={crackStage(c.egg)} className="size-full" />
        </span>
      ) : (
        <Sprite src={spriteOf(c.shiny, sprites)} alt={name} trim className="size-full" />
      )}
    </button>
  );
}


// ── One creature ────────────────────────────────────────────────────────────

const STAT_LABEL: Record<(typeof STAT_NAMES)[number], string> = {
  hp: "HP",
  attack: "Attack",
  defense: "Defense",
  "special-attack": "Sp. Atk",
  "special-defense": "Sp. Def",
  speed: "Speed",
};

/** `foreign`: another player's creature (a trade offer): read-only. An egg shows only how close it is. */
function CreatureDetail({ creature, foreign }: { creature: PlacedCreature; foreign?: boolean }) {
  const save = useSave();
  if (creature.egg) return <EggDetail creature={creature} owned={save.data} foreign={foreign} />;
  return <HatchedDetail creature={creature} foreign={foreign} />;
}

function HatchedDetail({ creature: c, foreign }: { creature: PlacedCreature; foreign?: boolean }) {
  const species = useSpeciesById(c.speciesId);
  const mon = usePokemonById(c.pokemonId);
  const growth = useResource("growth-rate", species.data?.growth_rate);
  const nature = useEntryByName("natures", c.nature);
  const ability = useResource("ability", p_ability(mon.data, c.ability));
  const sprites = useCreatureSprites(c);
  const form = useFormById(c.formId);
  const formName = form.data && !form.data.is_default ? (english(form.data.form_names)?.name ?? title(form.data.form_name || form.data.name)) : null;
  const [nick, setNick] = useState(c.nickname ?? "");
  const [editing, setEditing] = useState(false);
  // The right-click menu's Rename: open the name field once this creature shows.
  const renaming = useCreatures((s) => s.renaming === c.id);
  useEffect(() => {
    if (!renaming || foreign) return;
    setNick(c.nickname ?? "");
    setEditing(true);
    useCreatures.setState({ renaming: null });
  }, [renaming, foreign, c.nickname]);
  const p = mon.data;
  const stats = p ? statsOf(p, c, nature.data) : null;

  const saveNick = () => {
    if ((nick.trim() || null) === c.nickname) return;
    setNickname(c.id, nick || null)
      .catch((e: unknown) => showError(e, "Couldn't rename it"))
      .finally(() => void refreshSave());
  };
  // Into the box on show if it has room, else the next one that has.

  // The artwork (shiny / female where there is one); a form of its own has none: its sprite then.
  const art = p ? creatureArtwork(p.sprites, c, sprites?.form) : null;
  const toNext = growth.data && c.level < MAX_LEVEL ? xpForLevel(growth.data, c.level + 1) - c.xp : null;

  return (
    <div className="space-y-4 p-4 text-(--dev-text)" data-testid="creature-detail">
      <div className="flex flex-col items-center gap-2 text-center">
        {/* The whole width of the panel: the artwork is the point of this screen. */}
        <div className="relative grid w-full place-items-center border-[3px] border-[#283040] p-2" style={{ background: DEVICE.screen, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
          <Sprite src={art?.src} alt={species.data?.name ?? ""} smooth={!art?.pixel} className="aspect-square w-full max-w-60" />
          {/* Its Dex entry, in the picture's corner (a row of its own took room). */}
          <SquareButton
            title="Open in Dex"
            onClick={() => openDex({ species: c.speciesId })}
            className="absolute right-1.5 top-1.5 w-auto gap-1 px-1.5 text-[12px] uppercase tracking-wide"
            data-testid="creature-open-dex"
          >
            <BookOpen className="size-3" strokeWidth={2.5} /> Dex
          </SquareButton>
        </div>
        <div>
          <div className="flex items-center justify-center gap-1.5 text-[20px] font-semibold" data-testid="creature-detail-name">
            {/* The name is the nickname field: click it to rename (empty = the species' name again). */}
            {editing ? (
              <input
                autoFocus
                value={nick}
                maxLength={24}
                placeholder={species.data ? speciesName(species.data) : ""}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => setNick(e.target.value)}
                onBlur={() => {
                  saveNick();
                  setEditing(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") {
                    e.stopPropagation();
                    setNick(c.nickname ?? "");
                    setEditing(false);
                  }
                }}
                aria-label="Nickname"
                className="h-8 w-48 border-2 border-[#5880c8] bg-(--dev-field) px-2 text-center text-[18px] text-(--dev-text) outline-none placeholder:text-(--dev-muted)"
                data-testid="creature-nickname"
              />
            ) : (
              foreign ? (
                <span data-testid="creature-rename">{shownName(c, species.data)}</span>
              ) : (
              <button
                onClick={() => setEditing(true)}
                title="Rename"
                className="group/name flex items-center gap-1 border-b-2 border-dashed border-transparent hover:border-(--dev-muted)"
                data-testid="creature-rename"
              >
                {shownName(c, species.data)}
                <Pencil className="size-3.5 text-(--dev-muted) opacity-0 group-hover/name:opacity-100" aria-hidden />
              </button>
              )
            )}
            <GenderMark gender={c.gender} />
            {c.shiny && <Sparkles className="size-4 text-amber-500" aria-label="Shiny" />}
          </div>
          <div className="text-[13px] text-(--dev-muted)">
            {c.nickname && species.data ? `${speciesName(species.data)} · ` : ""}
            {number(c.speciesId)} · Lv. {c.level}
            {formName && ` · ${formName}`}
          </div>
        </div>
        {/* Its types and what it holds on one row (click the slot to open the bag next to it and drag an item on). */}
        <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          <div className="flex gap-1">
            {p?.types.map((t) => (
              <PixelTag key={t.type.name} color={typeColor(t.type.name)} testId="type-chip">
                {t.type.name}
              </PixelTag>
            ))}
          </div>
          <HeldItemSlot creature={c} foreign={foreign} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="min-w-0">
          <div className="mb-1 flex justify-between gap-2 text-[13px]">
            <span className={HEADING}>HP</span>
            <span className="flex items-center gap-1.5" data-testid="creature-hp">
              <PixelStatus status={c.status} />
              {stats ? `${c.hp} / ${stats.hp}` : c.hp}
            </span>
          </div>
          {stats && <PixelBar value={c.hp / stats.hp} kind="hp" />}
        </div>
        <div className="min-w-0">
          <div className="mb-1 flex justify-between gap-2 text-[13px]">
            <span className={HEADING}>Exp.</span>
            <span className="truncate" title={toNext !== null ? `${toNext} Exp. to Lv. ${c.level + 1}` : `${c.xp} Exp.`}>{toNext !== null ? `${toNext} to ${c.level + 1}` : c.xp}</span>
          </div>
          {growth.data && <PixelBar value={levelProgress(growth.data, c.xp)} kind="exp" />}
        </div>
      </div>

      <section>
        <h4 className={cn(HEADING, "mb-1.5")}>Moves</h4>
        <div className="space-y-1" data-testid="creature-moves">
          {c.moves.length ? c.moves.map((m) => <MoveRow key={m.name} move={m} link={p?.moves.find((x) => x.move.name === m.name)?.move} />) : <p className="text-[13px] text-(--dev-muted)">No moves.</p>}
        </div>
      </section>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[13px]">
        <dt className="text-(--dev-muted)">Ability</dt>
        <dd>
          <EntryHover section="abilities" name={c.ability} pixel="device">
            <DexLink onClick={() => openDex({ section: "abilities", name: c.ability })} testId="creature-ability">
              {ability.data ? (english(ability.data.names)?.name ?? title(c.ability)) : title(c.ability)}
            </DexLink>
          </EntryHover>
          {c.hiddenAbility && (
            <span className="ml-1.5 align-middle">
              <PixelTag color="#7058a8" testId="creature-hidden-ability">
                Hidden
              </PixelTag>
            </span>
          )}
        </dd>
        <dt className="text-(--dev-muted)">Nature</dt>
        <dd>
          <EntryHover section="natures" name={c.nature} pixel="device">
            <DexLink onClick={() => openDex({ section: "natures", name: c.nature })} testId="creature-nature">
              {nature.data ? (english(nature.data.names)?.name ?? title(c.nature)) : title(c.nature)}
            </DexLink>
          </EntryHover>
        </dd>
        {p && (
          <>
            <dt className="text-(--dev-muted)">Size</dt>
            <dd data-testid="creature-size">
              {sizeLabel(c.size)} · {measure(p, c.size).height} m · {measure(p, c.size).weight} kg
            </dd>
          </>
        )}
        <dt className="text-(--dev-muted)">Friendship</dt>
        <dd data-testid="creature-friendship" title={`${c.friendship} / ${MAX_FRIENDSHIP}`}>
          {friendshipLabel(c.friendship)}
        </dd>
        {formName && (
          <>
            <dt className="text-(--dev-muted)">Form</dt>
            <dd data-testid="creature-form">{formName}</dd>
          </>
        )}
        {c.trainer && (
          <>
            <dt className="text-(--dev-muted)">Trainer</dt>
            <dd data-testid="creature-trainer">
              {c.trainer.name} · ID {trainerNumber(c.trainer.number)}
            </dd>
          </>
        )}
        <dt className="text-(--dev-muted)">Ball</dt>
        <dd className="flex items-center gap-1.5" data-testid="creature-ball">
          <BallIcon className="size-4 shrink-0" />
          {ballLabel(c.ball)}
        </dd>
        <dt className="text-(--dev-muted)">{c.origin === "starter" ? "Chosen" : c.origin === "bred" ? "Hatched" : "Caught"}</dt>
        <dd>{new Date(c.caughtAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}</dd>
      </dl>
      {/* Folded by default: the moves matter more day to day (the user's call). */}
      <Fold id="creature-stats" title="Stats">
        <table className="w-full text-[13px] tabular-nums" data-testid="creature-stats">
          <thead className="text-(--dev-muted)">
            <tr>
              <th className="py-0.5 text-left font-normal" />
              <th className="text-right font-normal">Base</th>
              <th className="text-right font-normal">IV</th>
              <th className="text-right font-normal">EV</th>
              <th className="text-right font-normal">Value</th>
            </tr>
          </thead>
          <tbody>
            {STAT_NAMES.map((s) => {
              const mult = natureMultiplier(nature.data, s);
              const base = p?.stats.find((x) => x.stat.name === s)?.base_stat;
              return (
                <tr key={s}>
                  <td className="py-0.5">
                    {STAT_LABEL[s]}
                    {mult > 1 && <span className="ml-1 text-emerald-600" title="Raised by its nature">▲</span>}
                    {mult < 1 && <span className="ml-1 text-red-500" title="Lowered by its nature">▼</span>}
                  </td>
                  <td className="text-right text-(--dev-muted)">{base ?? "–"}</td>
                  <td className="text-right">{c.ivs[s]}</td>
                  <td className="text-right">{c.evs[s]}</td>
                  <td className="text-right font-medium">{stats ? stats[s] : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Fold>

    </div>
  );
}

function MoveRow({ move, link }: { move: { name: string; pp: number; maxPp: number }; link: { url: string } | undefined }) {
  const m = useResource("move", link);
  const name = m.data ? (english(m.data.names)?.name ?? title(move.name)) : title(move.name);
  return (
    <EntryHover section="moves" name={move.name} pixel="device">
      <button
        onClick={() => openDex({ section: "moves", name: move.name })}
        className="flex w-full items-center gap-2 border-2 border-[#283040] bg-(--dev-field) px-2 py-0.5 text-left text-[13px] hover:bg-(--dev-field-hover)"
        data-testid="creature-move"
      >
        <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
        {m.data && <PixelTag color={typeColor(m.data.type.name)}>{m.data.type.name}</PixelTag>}
        <span className="w-12 text-right tabular-nums text-(--dev-muted)">
          {move.pp}/{move.maxPp}
        </span>
      </button>
    </EntryHover>
  );
}

/** The ability's link on its creature (the API's own address for it). */
const p_ability = (p: { abilities: { ability: { name: string; url: string } | null }[] } | undefined, name: string) => p?.abilities.find((a) => a.ability?.name === name)?.ability;

function DexLink({ onClick, testId, children, ...rest }: { onClick: () => void; testId: string; children: React.ReactNode } & React.ComponentProps<"button">) {
  return (
    <button {...rest} onClick={onClick} className="text-left underline decoration-current/30 underline-offset-2 hover:decoration-current" data-testid={testId}>
      {children}
    </button>
  );
}

/** The side panel when no creature is picked. */
function NothingPicked() {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-(--dev-text)" data-testid="creature-empty">
      <BallIcon className="size-12 opacity-50 grayscale" />
      <div className="text-[20px] font-semibold">Select a creature</div>
      <p className="text-[13px] text-(--dev-muted)">Pick one from your team or the PC to see it here.</p>
    </div>
  );
}


/** Slots per PC box (the PC keeps its order when it changes). */
/** The Dex button at the top of the side panel, in the device's look: opens and closes the Dex. */
function DeviceDexButton() {
  const open = useCreatures((s) => s.dexOpen);
  return (
    <SquareButton
      title={open ? "Close the Dex" : "Open the Dex"}
      aria-pressed={open}
      onClick={() => (open ? closeDex() : openDex())}
      // Dark text on the yellow in both modes (the device's text colour is light in dark mode).
      className={cn("w-auto gap-1 px-2 text-[13px] uppercase tracking-wide", open && "bg-[#f8c030] text-[#283040] hover:bg-[#f8d050]")}
      data-testid="open-dex"
    >
      <BookOpen className="size-3.5" strokeWidth={2.5} /> Dex
    </SquareButton>
  );
}

