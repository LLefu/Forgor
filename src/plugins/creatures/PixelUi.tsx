import "@fontsource/pixelify-sans/400.css";
import "@fontsource/pixelify-sans/600.css";
import "./device.css";
import { cn } from "@/lib/utils";

/**
 * The battle screen's own look, after handheld creature games: a pixel font
 * (Pixelify Sans, OFL), square boxes with chunky borders and hard shadows, the
 * classic HP/EXP bars. Digits come from Jersey 10 (device.css): Pixelify's 5 reads as an S.
 * Fixed colours, like a game screen: it doesn't follow Forgor's theme.
 */

export const PIXEL_FONT = { fontFamily: '"Forgor Pixel Digits", "Pixelify Sans", ui-monospace, monospace' } as const;

export const INK = "#283040";

/** A white box with a dark frame and a light inner line. */
/** Section labels on the device's paper. */
export const HEADING = "text-[12px] font-semibold uppercase tracking-wider text-(--dev-muted)";
/** The side panel's pixel buttons. */
export const SMALL_COMMAND = "px-2.5 py-1 text-[13px]";

/** The device's paper box (side panel): pixelBox in the device's colours, dimmed in dark mode. */
export const devicePaper =
  "border-[3px] border-[#283040] bg-(--dev-paper) text-(--dev-text) shadow-[inset_0_0_0_3px_var(--dev-paper-line),4px_4px_0_0_rgba(16,20,32,0.3)]";

export const pixelBox = "border-[3px] border-[#283040] bg-[#f8f8f0] text-[#283040] shadow-[inset_0_0_0_3px_#c8d0e0,4px_4px_0_0_rgba(16,20,32,0.3)]";

/** `vertical`: fills from the bottom (the team cards' HP, on the card's left edge). */
export function PixelBar({ value, kind, vertical, className }: { value: number; kind: "hp" | "exp"; vertical?: boolean; className?: string }) {
  const part = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
  const color = kind === "exp" ? "#40a8f8" : part > 0.5 ? "#48d070" : part > 0.2 ? "#f8c030" : "#f05048";
  if (vertical)
    return (
      <div className={cn("flex w-[9px] flex-col justify-end border-2 border-[#283040] bg-[#505868]", className)}>
        <div
          className="w-full transition-[height] duration-700 ease-linear"
          style={{ height: `${part * 100}%`, background: color, boxShadow: "inset 2px 0 0 rgba(255,255,255,0.45), inset -2px 0 0 rgba(0,0,0,0.18)" }}
        />
      </div>
    );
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
/** A command button's colour: its own, or a flat grey while it can't be used (a washed-out colour read as broken). */
export const linkColor = (color: string, off: boolean) => (off ? "#5a6078" : color);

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
        "relative border-[3px] border-[#283040] px-3 py-2 text-left text-[19px] font-semibold uppercase tracking-wide text-white [text-shadow:2px_2px_0_rgba(0,0,0,0.35)] hover:brightness-110 active:translate-y-[2px] disabled:opacity-50 disabled:hover:brightness-100",
        className,
      )}
      style={{ background: color, boxShadow: "inset 0 3px 0 rgba(255,255,255,0.35), inset 0 -4px 0 rgba(0,0,0,0.22), 3px 3px 0 0 rgba(16,20,32,0.35)", ...props.style }}
    >
      {label}
    </button>
  );
}

/** A small "i" button that opens a creature in the side panel (its own page, or a wild one's Dex entry). */
export function InfoButton({ label, className, ...props }: { label: string } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      {...props}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick?.(e);
      }}
      className={cn(
        "inline-flex size-[15px] shrink-0 items-center justify-center border-2 border-[#283040] bg-[#5880c8] text-[10px] font-semibold leading-none text-white [text-shadow:1px_1px_0_rgba(0,0,0,0.35)] hover:brightness-110 active:translate-y-px",
        className,
      )}
      style={{ boxShadow: "inset 0 1px 0 rgba(255,255,255,0.35), 1px 1px 0 0 rgba(16,20,32,0.3)" }}
    >
      i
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

// ── The device (the Creatures page's team, PC and side panel) ───────────────

/**
 * The Creatures page as a handheld gadget, in the battle screen's pixel look: a red casing with a
 * chunky outline, screens set in it. Game colours, not Forgor's theme, but dimmed in dark mode:
 * the theme-dependent ones are `--dev-*` variables (device.css), set on `.pixel-device`.
 */
export const DEVICE = {
  case: "var(--dev-case, #d83a4a)",
  screen: "var(--dev-screen, #9adcef)",
  screenDark: "#1c2848",
  key: "var(--dev-key, #5cc8e8)",
  keyEmpty: "#26345c",
  lcd: "#a8f0ff",
  select: "#f8c030",
} as const;

/** The red casing. `lights`: three indicator lights in its top-left corner, above the content. */
export function DeviceCase({ lights, className, style, children, ...props }: { lights?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...props}
      className={cn("pixel-device relative border-[3px] border-[#283040] p-3 text-(--dev-text)", className)}
      style={{
        ...PIXEL_FONT,
        background: DEVICE.case,
        boxShadow: "inset 0 3px 0 rgba(255,255,255,0.28), inset 0 -5px 0 rgba(0,0,0,0.18), 4px 4px 0 0 rgba(16,20,32,0.25)",
        ...style,
      }}
    >
      {lights && <Lights />}
      {children}
    </div>
  );
}

/** Three little indicator lights (red, amber, green), like a gadget's. */
export function Lights() {
  return (
    <div className="mb-2 flex items-center gap-1.5" aria-hidden>
      {["#f05048", "#f8c030", "#48d070"].map((c) => (
        <span key={c} className="size-[11px] border-2 border-[#283040]" style={{ background: c, boxShadow: "inset 2px 2px 0 rgba(255,255,255,0.5)" }} />
      ))}
    </div>
  );
}

/** A dark LCD plate with light text: section labels on the casing (TEAM, PC, the page). */
export function Plate({ className, children, ...props }: React.HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      {...props}
      className={cn("inline-flex items-center border-2 border-[#283040] px-2 text-[13px] uppercase leading-[18px] tracking-wide tabular-nums", className)}
      style={{ background: DEVICE.screenDark, color: DEVICE.lcd }}
    >
      {children}
    </span>
  );
}

/** A small coloured tag (a type, a tier) in the pixel look. */
export function PixelTag({ color, testId, children }: { color: string; testId?: string; children: React.ReactNode }) {
  return (
    <span className="border-2 border-[#283040] px-1.5 text-[12px] font-semibold capitalize leading-[16px] text-white [text-shadow:1px_1px_0_rgba(0,0,0,0.35)]" style={{ background: color }} data-testid={testId}>
      {children}
    </span>
  );
}

/** A small square pixel button (page arrows, close). */
export function SquareButton({ className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex size-[24px] shrink-0 items-center justify-center border-2 border-[#283040] bg-(--dev-paper,#f8f8f0) text-(--dev-text,#283040) hover:bg-(--dev-paper-hover,#fff) active:translate-y-px disabled:opacity-40 disabled:active:translate-y-0",
        className,
      )}
      style={{ boxShadow: "inset 0 -2px 0 rgba(0,0,0,0.15), 2px 2px 0 0 rgba(16,20,32,0.3)", ...props.style }}
    />
  );
}

/** ♂ / ♀ drawn as pixels (the pixel font has no such signs, and a fallback font's look didn't fit). */
const GENDER_PIXELS = {
  male: [".....XXX", "......XX", ".XXX.X.X", "X...X...", "X...X...", "X...X...", ".XXX...."],
  female: [".XXX.", "X...X", "X...X", "X...X", ".XXX.", "..X..", "XXXXX", "..X.."],
} as const;
const GENDER_COLOR = { male: "#3878e8", female: "#e85888" } as const;

export function GenderMark({ gender, px = 2, className }: { gender: "male" | "female" | null | undefined; px?: number; className?: string }) {
  if (!gender) return null;
  const rows = GENDER_PIXELS[gender];
  const w = rows[0].length;
  const label = gender === "male" ? "Male" : "Female";
  // The tooltip on a wrapper: an SVG <title> would be part of the name's text.
  return (
    <span title={label} role="img" aria-label={label} className={cn("inline-block shrink-0 leading-none", className)} data-testid="gender-mark" data-gender={gender}>
      <svg width={w * px} height={rows.length * px} viewBox={`0 0 ${w} ${rows.length}`} shapeRendering="crispEdges" fill={GENDER_COLOR[gender]} aria-hidden className="block">
        {rows.flatMap((row, y) => [...row].map((p, x) => (p === "X" ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
      </svg>
    </span>
  );
}
