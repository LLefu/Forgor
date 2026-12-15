import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { fast, useBattle, type EvolvePrompt } from "./battleState";
import { reduced } from "./GrassBanner";
import { CommandButton, DeviceCase, MoreArrow, PIXEL_FONT, Plate, pixelBox } from "./PixelUi";
import { Sprite } from "./Sprite";

/**
 * The games' evolution screen, over the team and PC (or the battle that just ended): "What? X is
 * evolving!", the creature turns into a white shape that flickers between its old and new form,
 * faster and faster, a white flash, then the new one. Stop it any time before the flash (the
 * games' B button). Reduced motion (and e2e's fast mode) skip the flicker.
 */
type Phase = "intro" | "glow" | "swap" | "flash" | "done" | "stopped";

const INTRO = 1400;
const GLOW = 900;
/** The flicker: each swap this much shorter than the one before, from FIRST_SWAP ms until LAST_SWAP. */
const FIRST_SWAP = 460;
const SPEED_UP = 0.84;
const LAST_SWAP = 50;
const FLASH = 900;

export function EvolutionLayer() {
  const prompt = useBattle((s) => s.evolving);
  if (!prompt) return null;
  return <Evolution key={`${prompt.name}>${prompt.newName}`} prompt={prompt} />;
}

function Evolution({ prompt }: { prompt: EvolvePrompt }) {
  const still = fast() || reduced();
  const [phase, setPhase] = useState<Phase>(still ? "done" : "intro");
  const [showNew, setShowNew] = useState(still);
  const flash = useRef<HTMLDivElement>(null);
  const stopped = useRef(false);

  useEffect(() => {
    if (still) return;
    const timers: number[] = [];
    const later = (ms: number, fn: () => void) => timers.push(window.setTimeout(() => !stopped.current && fn(), ms));
    later(INTRO, () => setPhase("glow"));
    let at = INTRO + GLOW;
    later(at, () => setPhase("swap"));
    let gap = FIRST_SWAP;
    let next = true;
    while (gap > LAST_SWAP) {
      const show = next;
      later(at, () => setShowNew(show));
      at += gap;
      gap *= SPEED_UP;
      next = !next;
    }
    later(at, () => {
      setShowNew(true);
      setPhase("flash");
      flash.current?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { duration: FLASH, easing: "ease-in-out" });
    });
    later(at + FLASH * 0.45, () => setPhase("done"));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [still]);

  const stop = () => {
    stopped.current = true;
    setShowNew(false);
    setPhase("stopped");
  };
  const canStop = phase === "intro" || phase === "glow" || phase === "swap";
  const ended = phase === "done" || phase === "stopped";
  // White shapes from the glow until the flash shows the new one in colour.
  const shape = phase === "glow" || phase === "swap" || phase === "flash";
  const line =
    phase === "done"
      ? `Congratulations! Your ${prompt.name} evolved into ${prompt.newName}!`
      : phase === "stopped"
        ? `Huh? ${prompt.name} stopped evolving!`
        : `What? ${prompt.name} is evolving!`;

  return (
    // In the device's casing, like the team and PC it covers (same padding as the page around them).
    <div className="absolute inset-0 z-40 flex flex-col bg-background px-6 pb-[20px] pt-4" data-testid="evolution" data-phase={phase}>
    <DeviceCase lights className="flex min-h-0 flex-1 flex-col">
    <div className="mb-3 flex h-[26px] items-center">
      <Plate>Evolution</Plate>
    </div>
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-[3px] border-[#283040]" style={{ ...PIXEL_FONT, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}>
      {/* The stage: a dark glow with rays, like the games' evolution scene. */}
      <div
        className="relative grid min-h-0 flex-1 place-items-center"
        style={{
          background:
            "repeating-conic-gradient(from 0deg at 50% 46%, rgba(255,255,255,0.05) 0deg 10deg, transparent 10deg 20deg), radial-gradient(circle at 50% 46%, #4a5ca8 0%, #233064 45%, #0e1430 100%)",
        }}
      >
        <div className="relative size-64 max-h-[70%] max-w-[70%]" style={{ filter: shape ? "brightness(0) invert(1) drop-shadow(0 0 12px rgba(255,255,255,0.7))" : undefined }}>
          <Sprite src={prompt.from} alt={prompt.name} trim className={cn("absolute inset-0 size-full", showNew && "invisible")} />
          <Sprite src={prompt.to} alt={prompt.newName} trim className={cn("absolute inset-0 size-full", !showNew && "invisible")} />
        </div>
        <div ref={flash} className="pointer-events-none absolute inset-0 bg-white opacity-0" />
      </div>
      {/* The games' text box, with Stop while it can still be stopped, then on. */}
      <div className="shrink-0 p-3" style={{ background: "#0e1430" }}>
        <div className={cn(pixelBox, "flex min-h-[84px] items-center gap-3 px-4 py-3")}>
          <p className="min-w-0 flex-1 text-[20px] leading-7" data-testid="evolution-text">
            {line}
          </p>
          {canStop && <CommandButton label="Stop" color="#5880c8" className="shrink-0 px-4 py-1 text-[16px]" onClick={stop} data-testid="evolution-stop" />}
          {ended && (
            <button
              className="flex shrink-0 items-center gap-2 border-[3px] border-[#283040] px-3 py-1 text-[16px] font-semibold uppercase hover:bg-[#283040]/10"
              onClick={() => prompt.resolve(phase === "done")}
              autoFocus
              data-testid="evolution-continue"
            >
              Continue <MoreArrow />
            </button>
          )}
        </div>
      </div>
    </div>
    </DeviceCase>
    </div>
  );
}
