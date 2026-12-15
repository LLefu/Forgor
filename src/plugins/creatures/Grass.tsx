import { useEffect, useRef } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { BACK, FRONT, Tuft, reduced, rustle } from "./GrassBanner";
import { PIXEL_FONT } from "./PixelUi";

/** Pixel size of the sidebar's tufts (the banner uses 4). */
const PX = 2;
/** Enough tufts for any sidebar width; the strip clips the rest. */
const ROW = 64;

/**
 * The sidebar's strip of tall grass while wild creatures wait: the banner's
 * pixel tufts, small and across the sidebar's width. It rustles a few times
 * when something arrives (`shakeKey` changes, and when it first shows), then
 * only now and then, a single tuft. A click opens the encounter.
 */
export function Grass({ count, shakeKey, onClick, compact }: { count: number; shakeKey: number; onClick: () => void; compact?: boolean }) {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    const one = (leaves: number) => {
      const box = el.getBoundingClientRect();
      const tufts = [...el.querySelectorAll<HTMLElement>("[data-front-tuft]")].filter((t) => t.getBoundingClientRect().right <= box.right);
      if (tufts.length) rustle(tufts[Math.floor(Math.random() * tufts.length)], el, { px: PX, leaves });
    };
    const arrival = [150, 700, 1250].map((ms) => window.setTimeout(() => one(4), ms));
    const idle = window.setInterval(() => one(2), 7000);
    return () => {
      arrival.forEach(window.clearTimeout);
      window.clearInterval(idle);
    };
  }, [shakeKey]);
  const label = count === 1 ? "Something is moving in the grass" : `${count} wild creatures are waiting in the grass`;
  return (
    <Tooltip content={label} side="right">
      <button
        ref={ref}
        onClick={onClick}
        aria-label={label}
        className={cn("relative block shrink-0 overflow-x-clip rounded-md hover:bg-foreground/[0.05]", compact ? "size-9" : "h-8 w-full")}
        data-testid="creatures-grass"
      >
        {/* back row, offset half a tuft */}
        <span className="absolute bottom-[5px] flex opacity-90" style={{ left: -5 * PX }} aria-hidden>
          {Array.from({ length: ROW }, (_, i) => (
            <Tuft key={i} colors={BACK} shape={i + 1} px={PX} />
          ))}
        </span>
        <span className="absolute bottom-0 left-0 flex items-end" aria-hidden>
          {Array.from({ length: ROW }, (_, i) => (
            <span key={i} data-front-tuft className="block" style={{ marginTop: (i * 7) % 3 === 0 ? 0 : PX }}>
              <Tuft colors={FRONT} shape={i % 3 === 1 ? 1 : 0} px={PX} />
            </span>
          ))}
        </span>
        <Count count={count} compact={compact} />
      </button>
    </Tooltip>
  );
}

/** A small pixel "!" chip, with the number when more than one waits. */
function Count({ count, compact }: { count: number; compact?: boolean }) {
  return (
    <span
      className={cn(
        "absolute z-10 flex items-center gap-1 border-2 border-[#283040] bg-[#f8f8f0] px-1 text-[12px] font-semibold leading-[14px] text-[#283040] shadow-[2px_2px_0_0_rgba(16,20,32,0.3)]",
        compact ? "-right-0.5 -top-0.5" : "right-1.5 top-1/2 -translate-y-1/2",
      )}
      style={PIXEL_FONT}
    >
      <svg viewBox="0 0 3 7" className="h-[10px] w-[5px]" shapeRendering="crispEdges" aria-hidden>
        <path d="M0 0h3v4h-3zM0 5h3v2h-3z" fill="#e04838" />
      </svg>
      {count > 1 && (
        <span className="tabular-nums" data-testid="creatures-grass-count">
          {count}
        </span>
      )}
    </span>
  );
}
