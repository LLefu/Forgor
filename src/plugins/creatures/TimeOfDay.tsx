import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { moonName, nextChange, timeOfDay, type TimeOfDay } from "./game/time";

/** The game's time of day (game/time.ts), checked every 20 s. */
export function useTimeOfDay(): TimeOfDay {
  const [time, setTime] = useState(() => timeOfDay());
  useEffect(() => {
    const timer = window.setInterval(() => setTime(timeOfDay()), 20_000);
    return () => window.clearInterval(timer);
  }, []);
  return time;
}

const LABEL: Record<TimeOfDay, string> = { day: "Day", dusk: "Dusk", night: "Night" };
const ABOUT: Record<TimeOfDay, string> = {
  day: "Day (8:45–15:30)",
  dusk: "Dusk (15:30–16:30): the Dusk Ball works better, some creatures evolve only now",
  night: "Night (16:30–8:45): the Dusk Ball works better, some creatures evolve only at night",
};

/** Pixel icons: a sun, a setting sun, a moon (8×8). */
const ICONS: Record<TimeOfDay, { rows: string[]; colors: Record<string, string> }> = {
  day: { rows: ["...X....", ".X.oo.X.", "..oooo..", "Xoooooo.", ".ooooooX", "..oooo..", ".X.oo.X.", "....X..."], colors: { X: "#f8c030", o: "#f8d850" } },
  dusk: { rows: ["........", "........", "..oooo..", ".oooooo.", "oooooooo", "XXXXXXXX", "........", ".XX..XX."], colors: { X: "#e87838", o: "#f8a048" } },
  night: { rows: ["..oooo..", ".ooo....", "ooo.....", "ooo.....", "ooo.....", "ooo....X", ".ooo..o.", "..oooo.."], colors: { X: "#d8e0f8", o: "#e8e8b0" } },
};

function TimeIcon({ time, className }: { time: TimeOfDay; className?: string }) {
  const { rows, colors } = ICONS[time];
  return (
    <svg viewBox="0 0 8 8" className={className} shapeRendering="crispEdges" aria-hidden>
      {rows.flatMap((row, y) => [...row].map((p, x) => (colors[p] ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={colors[p]} /> : null)))}
    </svg>
  );
}

/** The time of day on the device: an icon and its name; the tooltip says until when and what it does. */
export function TimeBadge({ className }: { className?: string }) {
  const time = useTimeOfDay();
  return (
    <span
      className={cn("flex items-center gap-1 text-[12px] font-semibold text-white/90", className)}
      title={`${ABOUT[time]}. Changes at ${nextChange()}.${time === "night" ? ` The moon: ${moonName().toLowerCase()}.` : ""}`}
      data-testid="time-of-day"
      data-time={time}
    >
      <TimeIcon time={time} className="size-4" />
      {LABEL[time]}
    </span>
  );
}

/** The grass scene's sky by time of day. */
export const GRASS_SKY: Record<TimeOfDay, string> = {
  day: "linear-gradient(#a8dcf8 0%, #d8f0ff 55%, #e8f8e0 100%)",
  dusk: "linear-gradient(#f0a070 0%, #f8c890 55%, #f8e8c8 100%)",
  night: "linear-gradient(#283868 0%, #48589a 60%, #687cb0 100%)",
};

/** The battle field's sky and grass by time of day. */
export const BATTLE_SKY: Record<TimeOfDay, string> = {
  day: "linear-gradient(180deg, #b8e0f8 0%, #d8f0f8 38%, #e8f4e0 56%, #b0dc90 56%, #98d078 78%, #88c068 100%)",
  dusk: "linear-gradient(180deg, #f0a070 0%, #f8c890 38%, #f8e0c0 56%, #a8c880 56%, #90b868 78%, #80a858 100%)",
  night: "linear-gradient(180deg, #283868 0%, #3c4c88 38%, #5868a0 56%, #688c70 56%, #587c60 78%, #4c6c54 100%)",
};
