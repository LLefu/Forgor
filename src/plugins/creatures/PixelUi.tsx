import "@fontsource/pixelify-sans/400.css";
import "@fontsource/pixelify-sans/600.css";
import { cn } from "@/lib/utils";

/**
 * The battle screen's own look, after handheld creature games: a pixel font
 * (Pixelify Sans, OFL), square boxes with chunky borders and hard shadows, the
 * classic HP/EXP bars. Fixed colours, like a game screen: it doesn't follow
 * Forgor's theme.
 */

export const PIXEL_FONT = { fontFamily: '"Pixelify Sans", ui-monospace, monospace' } as const;

export const INK = "#283040";

/** A white box with a dark frame and a light inner line. */
export const pixelBox = "border-[3px] border-[#283040] bg-[#f8f8f0] text-[#283040] shadow-[inset_0_0_0_3px_#c8d0e0,4px_4px_0_0_rgba(16,20,32,0.3)]";

export function PixelBar({ value, kind, className }: { value: number; kind: "hp" | "exp"; className?: string }) {
  const part = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const color = kind === "exp" ? "#40a8f8" : part > 0.5 ? "#48d070" : part > 0.2 ? "#f8c030" : "#f05048";
  return (
    <div className={cn("h-[9px] border-2 border-[#283040] bg-[#505868]", className)}>
      <div
        className="h-full transition-[width] duration-700 ease-linear"
        style={{ width: `${part * 100}%`, background: color, boxShadow: "inset 0 2px 0 rgba(255,255,255,0.45), inset 0 -2px 0 rgba(0,0,0,0.18)" }}
      />
    </div>
  );
}

/** The little ▶ cursor in front of the chosen line. */
export function Cursor({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 5 7" className={cn("h-3 w-2.5 shrink-0", !on && "invisible")} shapeRendering="crispEdges" aria-hidden>
      <path d="M0 0h1v1h1v1h1v1h1v1h-1v1h-1v1h-1v1h-1z" fill={INK} />
    </svg>
  );
}

/** The blinking ▼ in a text box's corner: more to read (click to go on). */
export function MoreArrow() {
  return (
    <svg viewBox="0 0 7 4" className="h-2.5 w-4 animate-pulse" shapeRendering="crispEdges" aria-hidden>
      <path d="M0 0h7v1h-1v1h-1v1h-1v1h-1v-1h-1v-1h-1v-1h-1z" fill="#e04838" />
    </svg>
  );
}

const STATUS: Record<string, [string, string]> = {
  brn: ["BRN", "#e86838"],
  par: ["PAR", "#c8a020"],
  slp: ["SLP", "#808898"],
  frz: ["FRZ", "#48a8d0"],
  psn: ["PSN", "#a050b8"],
  tox: ["PSN", "#a050b8"],
  fnt: ["FNT", "#c03838"],
};

export function PixelStatus({ status }: { status: string | null }) {
  const s = status && STATUS[status];
  if (!s) return null;
  return (
    <span className="border-2 border-[#283040] px-1 text-[11px] font-semibold leading-[14px] text-white" style={{ background: s[1] }}>
      {s[0]}
    </span>
  );
}

/** A big command button (FIGHT, BAG…): a coloured block with a light top edge, pressed down when clicked. */
export function CommandButton({
  label,
  color,
  className,
  ...props
}: { label: string; color: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "relative border-[3px] border-[#283040] px-3 py-2 text-left text-[19px] font-semibold uppercase tracking-wide text-white transition-[transform,filter] [text-shadow:2px_2px_0_rgba(0,0,0,0.35)] hover:brightness-110 active:translate-y-[2px] disabled:opacity-50 disabled:hover:brightness-100",
        className,
      )}
      style={{ background: color, boxShadow: "inset 0 3px 0 rgba(255,255,255,0.35), inset 0 -4px 0 rgba(0,0,0,0.22), 3px 3px 0 0 rgba(16,20,32,0.35)", ...props.style }}
    >
      {label}
    </button>
  );
}

/** The games' type colours (a creature type the list doesn't know gets grey). */
const TYPE_COLORS: Record<string, string> = {
  normal: "#a0a078",
  fire: "#e86830",
  water: "#5880e8",
  grass: "#58b848",
  electric: "#e8b820",
  ice: "#68c0c8",
  fighting: "#b83828",
  poison: "#9840a0",
  ground: "#c8a050",
  flying: "#9080e0",
  psychic: "#e85080",
  bug: "#98a820",
  rock: "#b09838",
  ghost: "#685890",
  dragon: "#6838e8",
  dark: "#685848",
  steel: "#a8a8c0",
  fairy: "#e088a8",
};

export function typeColor(type: string | undefined) {
  return (type && TYPE_COLORS[type]) || "#8890a0";
}
