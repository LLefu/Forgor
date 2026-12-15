import { useEffect, useRef } from "react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * A tuft of tall grass: it shakes a few times when something arrives
 * (`shakeKey` changes, and when it first shows), then stays still.
 */
export function Grass({ count, shakeKey, onClick, compact }: { count: number; shakeKey: number; onClick: () => void; compact?: boolean }) {
  const ref = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const shake = [0, -9, 8, -7, 6, -4, 3, 0].map((deg) => ({ transform: `rotate(${deg}deg)` }));
    const run = el.animate(shake, { duration: 700, iterations: 3, easing: "ease-in-out", delay: 150 });
    return () => run.cancel();
  }, [shakeKey]);
  const label = count === 1 ? "Something is moving in the grass" : `${count} wild creatures are waiting in the grass`;
  return (
    <Tooltip content={label} side="right">
      <button onClick={onClick} aria-label={label} className={cn("relative grid shrink-0 place-items-center rounded-md hover:bg-foreground/[0.05]", compact ? "size-9" : "h-11 w-14")} data-testid="creatures-grass">
        <svg ref={ref} viewBox="0 0 56 40" className={cn("origin-bottom", compact ? "h-6 w-8" : "h-9 w-12")} aria-hidden>
          {/* back blades */}
          <path d="M6 40 C8 28 6 18 2 10 C10 18 14 28 14 40 Z" fill="#3f8f3a" />
          <path d="M20 40 C20 26 24 14 30 4 C28 16 28 28 28 40 Z" fill="#3f8f3a" />
          <path d="M36 40 C38 28 42 18 52 10 C46 20 44 30 44 40 Z" fill="#3f8f3a" />
          {/* front blades */}
          <path d="M12 40 C12 30 10 22 6 16 C14 22 20 30 20 40 Z" fill="#5cb54f" />
          <path d="M24 40 C26 30 30 22 38 14 C34 24 32 32 32 40 Z" fill="#5cb54f" />
          <path d="M30 40 C30 32 26 24 18 18 C28 22 36 30 38 40 Z" fill="#4ea443" />
          <path d="M42 40 C44 32 48 26 54 22 C50 28 50 34 50 40 Z" fill="#5cb54f" />
          {/* highlights */}
          <path d="M23 36 C24 28 26 20 29 12" stroke="#8fd77f" strokeWidth="1.2" fill="none" strokeLinecap="round" />
          <path d="M44 36 C45 31 48 27 51 24" stroke="#8fd77f" strokeWidth="1.2" fill="none" strokeLinecap="round" />
        </svg>
        {count > 1 && (
          <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-foreground px-1 text-[10px] font-semibold tabular-nums text-background" data-testid="creatures-grass-count">
            {count}
          </span>
        )}
      </button>
    </Tooltip>
  );
}
