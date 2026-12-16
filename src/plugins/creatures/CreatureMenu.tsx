import { useState } from "react";
import { create } from "zustand";
import { ContextMenu as CM, Dialog as D } from "radix-ui";
import { showError } from "@/components/Toasts";
import { usePortalContainer } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { DAYCARE_SIZE, TEAM_SIZE, firstFreePc, moveOwned, releaseOwned, type PlacedCreature, type Placement } from "@/data/creatures";
import { boxList, useBoxNames } from "./boxes";
import { checkDaycare } from "./daycare";
import { inBattle, takeHeldItem } from "./battleState";
import { teamLocked, useTeamLocked } from "./encounterState";
import { inTrade, useTrade } from "./tradeState";
import { openDex, refreshSave, shownName, useSave, useSpeciesById } from "./shared";
import { openBagFor, showOwned, useCreatures } from "./state";
import { PIXEL_CARD } from "./DexEntries";
import { CommandButton, DeviceCase, PIXEL_FONT, Plate, SMALL_COMMAND } from "./PixelUi";
import { A_NAME, NAME } from "./name";

export const LOCKED_WHY = `A wild ${NAME} is here: your team stays as it is until you fight it or let it go`;
export const TRADING_WHY = "You're trading: your team and PC stay as they are until the trade is over";

/** Why the team and PC can't be rearranged now (a wild creature is out, or a trade), else null. */
export function useLocked(): string | null {
  const wild = useTeamLocked();
  const trading = useTrade((s) => s.session?.phase === "choosing" || s.session?.phase === "trading");
  return wild ? LOCKED_WHY : trading ? TRADING_WHY : null;
}

/**
 * Moves a creature (a drag, or the right-click menu); not mid-battle, nor while a wild creature is out
 * (no lining up a counter after a look), nor while trading. Then the save is read again and the
 * daycare's timer follows (a parent came or went).
 */
export function moveCreature(id: string, to: Placement) {
  return (inBattle() || teamLocked() || inTrade() ? Promise.resolve() : moveOwned(id, to))
    .catch((e: unknown) => showError(e, "Couldn't move it"))
    .finally(() => {
      void refreshSave();
      void checkDaycare().catch((e: unknown) => console.warn("[creatures] daycare:", e));
    });
}

/** The pixel menus' lines (this menu, the PC's Sort). */
export const pixelMenuItem =
  "group flex cursor-pointer select-none items-center gap-1.5 px-1.5 py-1 text-[15px] leading-tight outline-none data-[disabled]:cursor-default data-[disabled]:opacity-45 data-[highlighted]:bg-(--dev-paper-active)";

/** The games' ▶ in front of the highlighted line (in the text colour, so it shows in dark mode too). */
export function MenuCursor() {
  return (
    <svg viewBox="0 0 5 7" className="h-3 w-2.5 shrink-0 opacity-0 group-data-[highlighted]:opacity-100" shapeRendering="crispEdges" aria-hidden>
      <path d="M0 0h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1z" fill="currentColor" />
    </svg>
  );
}

function Item({ label, why, danger, onSelect, testId }: { label: string; why?: string | null; danger?: boolean; onSelect: () => void; testId: string }) {
  return (
    <CM.Item disabled={!!why} title={why ?? undefined} onSelect={onSelect} className={cn(pixelMenuItem, danger && "text-[#d83a4a]")} data-testid={testId}>
      <MenuCursor />
      {label}
    </CM.Item>
  );
}

const Separator = () => <CM.Separator className="mx-1 my-1 h-[2px] bg-(--dev-paper-line)" />;

/** The pixel menus' box. */
export const pixelMenuContent = cn("pixel-device z-50 min-w-[190px] p-1.5", PIXEL_CARD);

/**
 * Right-click on a creature (team, PC, daycare): the games' menu. Summary, its Dex entry, rename,
 * its held item, where it goes, and letting it go (asked first, in the device's own Yes/No).
 * Moves and letting go follow the same locks as dragging.
 */
export function CreatureMenu({ creature, children }: { creature: PlacedCreature; children: React.ReactNode }) {
  return (
    <CM.Root modal={false}>
      {/* `contents`: the card keeps its place in the grid; the right-click bubbles up to here. */}
      <CM.Trigger className="contents">{children}</CM.Trigger>
      <MenuPortal>
        <MenuItems creature={creature} onRelease={() => useReleasing.setState({ creature })} />
      </MenuPortal>
    </CM.Root>
  );
}

/** The creature being let go: its dialog is on the page, not in its card (which goes with it). */
const useReleasing = create<{ creature: PlacedCreature | null }>(() => ({ creature: null }));

/** Mounted once on the Creatures page: the "Let it go" question while one is asked. */
export function ReleaseHost() {
  const creature = useReleasing((s) => s.creature);
  return creature ? <ReleaseDialog key={creature.id} creature={creature} onClose={() => useReleasing.setState({ creature: null })} /> : null;
}

function MenuPortal({ children }: { children: React.ReactNode }) {
  const container = usePortalContainer();
  return (
    <CM.Portal container={container}>
      <CM.Content collisionPadding={8} className={pixelMenuContent} style={PIXEL_FONT} data-testid="creature-menu">
        {children}
      </CM.Content>
    </CM.Portal>
  );
}

function MenuItems({ creature: c, onRelease }: { creature: PlacedCreature; onRelease: () => void }) {
  const owned = useSave().data ?? [];
  const species = useSpeciesById(c.speciesId);
  const names = useBoxNames((s) => s.names);
  const container = usePortalContainer();
  const locked = useLocked();
  const fighting = inBattle() ? "Not during a battle" : null;
  const stuck = fighting ?? locked;

  const team = owned.filter((x) => x.at.place === "team");
  const hatched = owned.filter((x) => !x.egg);
  const inDaycare = owned.filter((x) => x.at.place === "daycare");
  const boxes = boxList(names, owned);
  const name = shownName(c, species.data);
  const where = c.at.place;
  // Leaving the team must keep a creature there that has hatched (the data layer's rule).
  const lastInTeam = where === "team" && !team.some((x) => x.id !== c.id && !x.egg) && !c.egg;

  const toTeam: string | null = stuck ?? (team.length >= TEAM_SIZE ? `Your team is full (${TEAM_SIZE})` : null);
  const outOfTeam = stuck ?? (lastInTeam ? `Your team needs ${A_NAME} that has hatched` : null);
  const freeRug = Array.from({ length: DAYCARE_SIZE }, (_, slot) => slot).find((slot) => !inDaycare.some((x) => x.at.slot === slot));
  const toDaycare = stuck ?? (freeRug === undefined ? "The daycare is full" : lastInTeam ? `Your team needs ${A_NAME} that has hatched` : null);
  const releaseWhy = stuck ?? (hatched.length <= 1 ? `It's your only ${NAME}` : null);

  return (
    <>
      <div className="truncate px-1.5 pb-1 text-[12px] uppercase tracking-wider text-(--dev-muted)" data-testid="creature-menu-name">
        {name}
      </div>
      <Item label="Summary" onSelect={() => showOwned(c.id)} testId="creature-menu-summary" />
      {!c.egg && <Item label="Open in Dex" onSelect={() => openDex({ species: c.speciesId })} testId="creature-menu-dex" />}
      {!c.egg && (
        <Item
          label="Rename"
          onSelect={() => {
            showOwned(c.id);
            useCreatures.setState({ renaming: c.id });
          }}
          testId="creature-menu-rename"
        />
      )}
      {!c.egg && (
        <>
          <Separator />
          <Item label={c.heldItem ? "Swap held item" : "Give an item"} why={fighting} onSelect={() => openBagFor(c.id)} testId="creature-menu-give" />
          {c.heldItem && (
            <Item
              label="Take held item"
              why={fighting}
              onSelect={() =>
                void takeHeldItem(c.id)
                  .catch((e: unknown) => showError(e, "Couldn't take it"))
                  .finally(() => void refreshSave())
              }
              testId="creature-menu-take"
            />
          )}
        </>
      )}
      <Separator />
      {where === "team" && c.at.slot > 0 && !c.egg && <Item label="Lead the team" why={stuck} onSelect={() => void moveCreature(c.id, { place: "team", slot: 0 })} testId="creature-menu-lead" />}
      {where !== "team" && <Item label="Add to team" why={toTeam} onSelect={() => void moveCreature(c.id, { place: "team", slot: TEAM_SIZE })} testId="creature-menu-team" />}
      {/* To the PC: the box shown first (else the next with room), or pick one. */}
      <CM.Sub>
        <CM.SubTrigger disabled={!!(where === "team" ? outOfTeam : stuck)} title={(where === "team" ? outOfTeam : stuck) ?? undefined} className={cn(pixelMenuItem, "data-[state=open]:bg-(--dev-paper-active)")} data-testid="creature-menu-pc">
          <MenuCursor />
          {where === "box" ? "Move to box" : "Send to PC"}
          <span className="ml-auto pl-4 text-(--dev-muted)">›</span>
        </CM.SubTrigger>
        <CM.Portal container={container}>
          <CM.SubContent collisionPadding={8} sideOffset={4} className={cn(pixelMenuContent, "max-h-72 overflow-y-auto")} style={PIXEL_FONT} data-testid="creature-menu-boxes">
            {boxes.map((label, box) => {
              const used = owned.filter((x) => x.at.place === "box" && x.at.box === box && x.id !== c.id).length;
              const here = where === "box" && c.at.box === box;
              return (
                <Item
                  key={box}
                  label={`${label} · ${used}`}
                  why={here ? "It's in this box" : null}
                  onSelect={() => void moveCreature(c.id, firstFreePc(owned.filter((x) => x.id !== c.id), box))}
                  testId="creature-menu-box"
                />
              );
            })}
            <Separator />
            <Item label="New box" onSelect={() => void moveCreature(c.id, firstFreePc(owned.filter((x) => x.id !== c.id), boxes.length))} testId="creature-menu-new-box" />
          </CM.SubContent>
        </CM.Portal>
      </CM.Sub>
      {where !== "daycare" && !c.egg && (
        <Item label="Leave at the daycare" why={toDaycare} onSelect={() => void moveCreature(c.id, { place: "daycare", slot: freeRug ?? 0 })} testId="creature-menu-daycare" />
      )}
      {!c.egg && (
        <>
          <Separator />
          <Item label="Let it go" danger why={releaseWhy} onSelect={onRelease} testId="creature-menu-release" />
        </>
      )}
    </>
  );
}

/**
 * The games' "Release X? / Bye-bye, X!", in the device's look (never a Forgor dialog). A held item
 * goes back to the bag first.
 */
function ReleaseDialog({ creature: c, onClose }: { creature: PlacedCreature; onClose: () => void }) {
  const container = usePortalContainer();
  const species = useSpeciesById(c.speciesId);
  const name = shownName(c, species.data);
  const [step, setStep] = useState<"ask" | "busy" | "gone">("ask");
  const release = async () => {
    setStep("busy");
    try {
      if (inBattle() || teamLocked() || inTrade()) throw new Error("Not now: your team and PC are locked.");
      if (c.heldItem) await takeHeldItem(c.id);
      await releaseOwned(c.id);
      useCreatures.setState((s) => ({ mine: s.mine === c.id ? null : s.mine, giving: s.giving === c.id ? null : s.giving }));
      setStep("gone");
    } catch (e) {
      showError(e, "Couldn't let it go");
      onClose();
    } finally {
      void refreshSave();
      if (c.at.place === "daycare") void checkDaycare().catch((e: unknown) => console.warn("[creatures] daycare:", e));
    }
  };
  return (
    <D.Root open onOpenChange={(o) => !o && step !== "busy" && onClose()}>
      <D.Portal container={container}>
        <D.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <D.Content className="fixed left-1/2 top-[22%] z-50 w-[360px] max-w-[calc(100vw-32px)] -translate-x-1/2 outline-none" aria-describedby={undefined} data-testid="creature-release-dialog">
          <DeviceCase lights>
            <D.Title asChild>
              <Plate className="mb-3">Let it go</Plate>
            </D.Title>
            <p className={cn("mb-3 p-3 text-[16px] leading-snug", PIXEL_CARD)} data-testid="creature-release-text">
              {step === "gone" ? (
                <>Bye-bye, {name}!</>
              ) : (
                <>
                  Let {name} go? It won't come back.
                  {c.heldItem && <span className="mt-1 block text-[14px] text-(--dev-muted)">What it holds goes back to your bag.</span>}
                </>
              )}
            </p>
            <div className="flex justify-end gap-2">
              {step === "gone" ? (
                <CommandButton autoFocus type="button" label="OK" color="#5880c8" className={SMALL_COMMAND} onClick={onClose} data-testid="creature-release-ok" />
              ) : (
                <>
                  <D.Close asChild>
                    <CommandButton autoFocus type="button" label="No" color="#5880c8" className={SMALL_COMMAND} disabled={step === "busy"} data-testid="creature-release-no" />
                  </D.Close>
                  <CommandButton type="button" label="Yes" color="#d83a4a" className={SMALL_COMMAND} disabled={step === "busy"} onClick={() => void release()} data-testid="creature-release-yes" />
                </>
              )}
            </div>
          </DeviceCase>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
