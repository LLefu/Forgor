import { useEffect, useRef } from "react";
import { useUI } from "@/app/store";
import { useNavCompact } from "@/components/NavItem";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { pluginView } from "../host";
import type { PlacedCreature } from "@/data/creatures";
import { shownName, spriteOf, useCreatureSprites, useSave, useSpeciesById } from "./shared";
import { PLUGIN, loadCreatures } from "./state";
import { Sprite } from "./Sprite";
import { EggSprite } from "./Egg";
import { crackStage, eggWords } from "./game/breeding";
import { DEVICE, PIXEL_FONT } from "./PixelUi";
import { BallIcon } from "./Ball";
import { everyDrawnTick, reduced, throwLeaves } from "./GrassBanner";
import { loadEncounters, useEncounters } from "./encounterState";
import { NAME, Name } from "./name";

/** Pixel size of the leaves (the banner's are 4). */
const LEAF_PX = 2;

/**
 * Your team at the bottom of the sidebar (`sidebarShelf`): one button with their pictures in
 * six equal cells (a team of four leaves two empty) that opens the Creatures page. While wild
 * creatures wait, a "!" with their number sits on its top edge at the left and leaves fly up around it (a few
 * bursts when one arrives, then now and then one). Before a starter is chosen (an empty team):
 * one big "Play creatures" button in the game's look. The plugin has no sidebar item: this is it.
 * Collapsed sidebar: only the first one.
 */
export function SidebarTeam() {
  useEffect(() => {
    void loadCreatures();
    void loadEncounters();
  }, []);
  const save = useSave();
  const compact = useNavCompact();
  const team = (save.data ?? []).filter((c) => c.at.place === "team");
  const waiting = useEncounters((s) => s.waiting + (s.current ? 1 : 0));
  const arrived = useEncounters((s) => s.arrived);
  const ref = useRef<HTMLButtonElement>(null);
  const shown = team.length > 0;
  const wild = waiting > 0;
  const hatching = team.some((c) => c.egg && c.egg.left <= 0);
  useEffect(() => {
    const el = ref.current;
    if (!el || !wild || reduced()) return;
    // From around the "!" chip: a random spot along it, at its middle.
    const leaves = (n: number) => {
      const chip = el.querySelector<HTMLElement>("[data-testid=sidebar-wild]");
      if (!chip) return;
      const box = el.getBoundingClientRect();
      const at = chip.getBoundingClientRect();
      throwLeaves(el, at.left - box.left + Math.random() * at.width, at.top - box.top + at.height / 2, { px: LEAF_PX, leaves: n });
    };
    const burst = [150, 700, 1250].map((ms) => window.setTimeout(() => leaves(3), ms));
    const idle = everyDrawnTick(7000, () => leaves(2));
    return () => {
      burst.forEach(window.clearTimeout);
      idle();
    };
  }, [shown, wild, arrived]);
  if (!save.data) return null;
  if (!shown) return <PlayButton compact={compact} />;
  const label = !waiting ? (hatching ? `${Name} · an egg is hatching!` : Name) : waiting === 1 ? "Something is moving in the grass" : `${waiting} wild ${NAME} are waiting in the grass`;
  return (
    <Tooltip content={label} side="right">
      <button
        ref={ref}
        onClick={openGame}
        aria-label={label}
        className={cn(
          "relative shrink-0 rounded-md hover:bg-foreground/[0.06]",
          compact ? "grid size-9 place-items-center" : "mb-1 grid w-full grid-cols-6 items-end gap-0.5 px-1 py-1",
          waiting > 0 && !compact && "mt-2.5",
        )}
        data-testid="sidebar-team"
      >
        {compact ? (
          <Member creature={team[0]} className="size-full" testId="sidebar-team-lead" />
        ) : (
          team.map((c, i) => <Member key={c.id} creature={c} className="aspect-square w-full" testId={i === 0 ? "sidebar-team-lead" : "sidebar-team-member"} />)
        )}
        {waiting > 0 && <WildCount count={waiting} compact={compact} />}
      </button>
    </Tooltip>
  );
}

const openGame = () => useUI.getState().setView(pluginView(PLUGIN, "game"));

/** No team yet: a button in the device's red casing that opens the game (the starter choice). */
function PlayButton({ compact }: { compact?: boolean }) {
  const casing = { background: DEVICE.case, boxShadow: "inset 0 2px 0 rgba(255,255,255,0.28), inset 0 -3px 0 rgba(0,0,0,0.18), 2px 2px 0 0 rgba(16,20,32,0.25)" };
  const ball = (
    <span className="grid size-6 shrink-0 place-items-center border-2 border-[#283040]" style={{ background: DEVICE.screen }}>
      <BallIcon className="size-4" />
    </span>
  );
  const button = (
    <button
      onClick={openGame}
      aria-label={`Play ${NAME}`}
      className={cn(
        "pixel-device flex shrink-0 items-center border-2 border-[#283040] text-white hover:brightness-110 active:translate-y-px",
        compact ? "size-9 justify-center" : "mb-1 w-full gap-2.5 px-2 py-1.5 text-[15px] font-semibold [text-shadow:1px_1px_0_rgba(0,0,0,0.35)]",
      )}
      style={{ ...PIXEL_FONT, ...casing }}
      data-testid="creatures-play"
    >
      {ball}
      {!compact && `Play ${NAME}`}
    </button>
  );
  return compact ? (
    <Tooltip content={`Play ${NAME}`} side="right">
      {button}
    </Tooltip>
  ) : (
    button
  );
}

/** A small pixel "!" chip on the button's top edge (left), with the number when more than one waits. */
function WildCount({ count, compact }: { count: number; compact?: boolean }) {
  return (
    <span
      className={cn(
        "absolute z-10 flex items-center gap-1 border-2 border-[#283040] bg-[#f8f8f0] px-1 text-[12px] font-semibold leading-[14px] text-[#283040] shadow-[2px_2px_0_0_rgba(16,20,32,0.3)]",
        compact ? "-right-1 -top-1.5" : "-top-2.5 left-1",
      )}
      style={PIXEL_FONT}
      data-testid="sidebar-wild"
      aria-hidden
    >
      <svg viewBox="0 0 3 7" className="h-[10px] w-[5px]" shapeRendering="crispEdges">
        <path d="M0 0h3v4h-3zM0 5h3v2h-3z" fill="#e04838" />
      </svg>
      {count > 1 && (
        <span className="tabular-nums" data-testid="sidebar-wild-count">
          {count}
        </span>
      )}
    </span>
  );
}

function Member({ creature: c, className, testId = "sidebar-team-member" }: { creature: PlacedCreature; className: string; testId?: string }) {
  const species = useSpeciesById(c.speciesId);
  const sprites = useCreatureSprites(c);
  const name = shownName(c, species.data);
  if (c.egg) return <EggMember creature={c} className={className} testId={testId} />;
  return (
    <span role="img" aria-label={name} className={cn("grid shrink-0 place-items-center", className)} data-testid={testId}>
      <Sprite src={spriteOf(c.shiny, sprites)} alt="" upscale className={cn("size-full", c.hp <= 0 && "opacity-40 grayscale")} />
    </span>
  );
}

/** An egg in the team: its cracks show how close it is; a "!" over it once it's ready (open the page to hatch it). */
function EggMember({ creature: c, className, testId }: { creature: PlacedCreature; className: string; testId: string }) {
  const ready = !!c.egg && c.egg.left <= 0;
  return (
    <span role="img" aria-label={ready ? "Egg, hatching" : `Egg, ${eggWords(c.egg!)}`} className={cn("relative grid shrink-0 place-items-center", className)} data-testid={testId} data-egg-ready={ready || undefined}>
        <EggSprite stage={crackStage(c.egg!)} wobble={ready} className="size-[70%]" />
        {ready && (
          <span className="absolute -top-0.5 left-1/2 -translate-x-1/2 text-[13px] font-bold leading-none text-amber-500" style={PIXEL_FONT} data-testid="sidebar-egg-ready">
            !
          </span>
        )}
    </span>
  );
}
