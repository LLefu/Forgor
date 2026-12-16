import { useEffect, useRef, useState } from "react";
import { showError } from "@/components/Toasts";
import { cn } from "@/lib/utils";
import { setEggLeft, type OwnedCreature, type PlacedCreature, type Placement } from "@/data/creatures";
import { DRAG_TYPE, useDragging } from "./BoxParts";
import { liftSprite } from "./spriteDrag";
import { EggSprite } from "./Egg";
import { DaycareScene, Nest } from "./DaycareHouse";
import { DAYCARE_TIME, crackStage, eggDueAt, eggProgress, eggWords, hatchPace } from "./game/breeding";
import { checkDaycare, hatch, loadDaycare, parentsOf, readyEgg, takeEgg, useDaycare } from "./daycare";
import { closeDaycare, openDaycare, showOwned, useCreatures } from "./state";
import { refreshSave, shownName, speciesName, spriteOf, useCreatureSprites, useSave, useSpeciesById } from "./shared";
import { Sprite } from "./Sprite";
import { CommandButton, DeviceCase, GenderMark, HEADING, MoreArrow, PIXEL_FONT, PixelBar, Plate, SMALL_COMMAND, SquareButton, pixelBox } from "./PixelUi";
import { fast, useBattle } from "./battleState";
import { reduced } from "./GrassBanner";
import { useDuels } from "./duelState";
import { useTrade } from "./tradeState";

/** The daycare's button at the top of the side panel (a dot while an egg waits). */
export function DeviceDaycareButton() {
  const open = useCreatures((s) => s.daycareOpen);
  const waiting = useDaycare((s) => !!s.egg);
  useEffect(() => void loadDaycare(), []);
  return (
    <SquareButton
      title={open ? "Close the daycare" : waiting ? "Daycare: an Egg is waiting" : "Daycare"}
      aria-label={open ? "Close the daycare" : "Daycare"}
      aria-pressed={open}
      onClick={() => (open ? closeDaycare() : openDaycare())}
      className={cn("relative", open && "bg-[#f8c030] text-[#283040] hover:bg-[#f8d050]")}
      data-testid="open-daycare"
    >
      <EggSprite className="size-4" />
      {waiting && <span className="absolute -right-1 -top-1 size-2.5 border-2 border-[#283040] bg-[#f8c030]" data-testid="daycare-egg-dot" />}
    </SquareButton>
  );
}

/** "3:59:12" (or "12:05" under an hour). */
const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
};

/**
 * The daycare, in the side panel: two parent places (drag creatures in from the team or PC, and
 * back out), the egg timer counting down on the clock, and the egg once it's there.
 */
export function DaycarePanel({ owned, locked, onMove }: { owned: PlacedCreature[]; locked: string | null; onMove: (id: string, to: Placement) => void }) {
  const { since, egg, refusal, loaded } = useDaycare();
  const parents = parentsOf(owned);
  const [now, setNow] = useState(() => Date.now());
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parentIds = parents.map((p) => p.id).join();
  useEffect(() => void checkDaycare().catch((e: unknown) => showError(e, "Daycare")), [parentIds]);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const due = since ? eggDueAt(since).getTime() : null;
  const left = due !== null ? due - now : null;
  // Due now: lay it rather than wait for the minute tick.
  const dueNow = left !== null && left <= 0 && !egg;
  useEffect(() => {
    if (dueNow) void checkDaycare().catch((e: unknown) => showError(e, "Daycare"));
  }, [dueNow]);

  // Temporary: the timer as if four hours had passed.
  const finishNow = () => {
    useDaycare.setState({ since: new Date(Date.now() - DAYCARE_TIME - 1000).toISOString() });
    checkDaycare().catch((e: unknown) => showError(e, "Daycare"));
  };

  const take = () => {
    setBusy(true);
    takeEgg()
      .then((at) => setNote(at.place === "team" ? "The Egg went to your team. Keep it there to hatch it." : "Your team is full: the Egg went to the PC. Move it to your team to hatch it."))
      .catch((e: unknown) => showError(e, "Couldn't take the Egg"))
      .finally(() => setBusy(false));
  };

  return (
    <div className="space-y-4 p-4 text-(--dev-text)" data-testid="daycare">
      <p className="text-[13px] leading-snug text-(--dev-muted)">
        Leave two creatures here and an Egg turns up {DAYCARE_TIME / 3600_000} hours later, even while Forgor is closed. Take it, and the next one is on its way.
      </p>
      <DaycareScene
        left={<ParentPlace slot={0} parent={parents.find((p) => p.at.slot === 0) ?? null} locked={locked} onMove={onMove} />}
        right={<ParentPlace slot={1} parent={parents.find((p) => p.at.slot === 1) ?? null} locked={locked} onMove={onMove} />}
        nest={
          <Nest>
            {loaded && egg ? (
              <button type="button" title="Take the Egg" aria-label="Take the Egg" disabled={busy} onClick={take} className="block w-full">
                <EggSprite stage={0} wobble className="aspect-square w-full" />
              </button>
            ) : null}
          </Nest>
        }
      />
      <div className="-mt-2 grid grid-cols-2 gap-2">
        {[0, 1].map((slot) => {
          const p = parents.find((x) => x.at.slot === slot);
          return p ? <ParentInfo key={slot} creature={p} /> : <div key={slot} className="border-2 border-dashed border-(--dev-text)/20 px-2 py-1.5 text-center text-[12px] text-(--dev-muted)">Empty</div>;
        })}
      </div>
      <div className="flex min-h-[84px] flex-col items-center justify-center gap-2 border-2 border-(--dev-text)/25 bg-(--dev-paper-hover) p-3 text-center" data-testid="daycare-status">
        {!loaded ? null : egg ? (
          <>
            <div className="text-[16px] font-semibold">An Egg is waiting in the nest!</div>
            <CommandButton label="Take the Egg" color="#e86838" className={SMALL_COMMAND} disabled={busy} onClick={take} data-testid="daycare-take-egg" />
          </>
        ) : parents.length < 2 ? (
          <p className="text-[14px] text-(--dev-muted)">Drag two creatures into the house from your team or the PC.</p>
        ) : refusal ? (
          <p className="text-[14px]" data-testid="daycare-refusal">
            {refusal}
          </p>
        ) : left !== null ? (
          <>
            <div className={HEADING}>{left > 0 ? "Next Egg in" : "Any moment now"}</div>
            <div className="text-[26px] leading-none tabular-nums" data-testid="daycare-timer">
              {left > 0 ? clock(left) : "0:00"}
            </div>
            <PixelBar value={1 - Math.max(0, left) / DAYCARE_TIME} kind="exp" className="w-full max-w-48" />
            {/* Temporary, for checking eggs: lays it now. */}
            <CommandButton label="Finish breed now" color="#7890b8" className={SMALL_COMMAND} disabled={busy} onClick={finishNow} data-testid="daycare-finish-now" />
          </>
        ) : (
          <p className="text-[14px] text-(--dev-muted)">Looking at the two…</p>
        )}
        {note && (
          <p className="text-[13px] text-(--dev-muted)" data-testid="daycare-note">
            {note}
          </p>
        )}
      </div>
      <section className="space-y-3 text-[12px] leading-snug text-(--dev-muted)" data-testid="daycare-help">
        <HelpList
          title="What the Egg gets"
          rows={[
            ["Kind", "The mother's, at its first stage. With a Ditto-like parent: the other parent's."],
            ["Ball", "The one the mother was caught in."],
            ["Ability", "Usually the mother's. A hidden ability passes on 6 times in 10."],
            ["Moves", "Moves both parents know, plus special Egg moves either parent knows."],
            ["Strengths", "3 of its 6 hidden strengths (IVs) are copied from the parents, the rest are random."],
          ]}
        />
        <HelpList
          title="Held items that help"
          rows={[
            ["Everstone", "The baby gets the holder's nature."],
            ["Destiny Knot", "5 strengths are copied instead of 3."],
            ["Power items", "Power Weight, Bracer and the rest: that item's strength is always copied."],
          ]}
        />
        <HelpList
          title="Good to know"
          rows={[
            ["Shiny", "A parent from another trainer makes a shiny Egg 6 times likelier."],
            ["Experience", "Parents don't gain any while they're here."],
          ]}
        />
      </section>
    </div>
  );
}

/** A titled list of short "label: explanation" rows, for the daycare's help. */
function HelpList({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div className="space-y-1">
      <h4 className={HEADING}>{title}</h4>
      <ul className="space-y-1">
        {rows.map(([label, text]) => (
          <li key={label}>
            <span className="font-semibold text-(--dev-text)">{label}:</span> {text}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** A parent's place: drop a creature on it; a parent there drags back out to the team or PC. */
function ParentPlace({ slot, parent, locked, onMove }: { slot: number; parent: PlacedCreature | null; locked: string | null; onMove: (id: string, to: Placement) => void }) {
  const [over, setOver] = useState(false);
  const dragging = useDragging((s) => s.id !== null && s.id !== parent?.id);
  return (
    <div
      className="relative flex size-full min-w-0 flex-col items-center justify-end text-center"
      onDragOver={(e) => {
        if (locked || !e.dataTransfer.types.includes(DRAG_TYPE)) return;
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
        onMove(id, { place: "daycare", slot });
      }}
      data-testid="daycare-slot"
    >
      {/* Over it while dragging: the rug lights up (no box: the user found the frame ugly). */}
      {over && <span className="pointer-events-none absolute bottom-[-2%] left-1/2 h-[18%] w-[80%] -translate-x-1/2 rounded-[50%] bg-[#f8c030]/45" aria-hidden />}
      {parent ? (
        <Parent creature={parent} locked={locked} />
      ) : (
        // Empty: just the rug. While a creature is dragged, a pixel arrow bounces over it.
        dragging &&
        !locked && (
          <span className="creatures-drop-arrow mb-[22%]" title="Drop it here" aria-label="Drop it here">
            <DropArrow />
          </span>
        )
      )}
    </div>
  );
}

/** A downward pixel arrow (yellow, dark outline), pointing at a free rug. */
const ARROW = ["kkkkkkk", "kyyyyyk", "kyyyyyk", "kkyyykk", ".kyyyk.", "..kyk..", "...k..."];
function DropArrow() {
  return (
    <svg viewBox="0 0 7 7" width={21} height={21} shapeRendering="crispEdges" aria-hidden>
      {ARROW.flatMap((row, y) => [...row].map((c, x) => (c === "." ? null : <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} fill={c === "k" ? "#283040" : "#f8c030"} />)))}
    </svg>
  );
}

/** A parent's name, gender and level, in a card under the house (click: its summary). */
function ParentInfo({ creature: c }: { creature: PlacedCreature }) {
  const species = useSpeciesById(c.speciesId);
  const name = shownName(c, species.data);
  return (
    <button
      type="button"
      className="flex min-w-0 flex-col items-center border-2 border-(--dev-text)/25 bg-(--dev-paper-hover) px-2 py-1.5 hover:border-(--dev-text)/50"
      onClick={() => showOwned(c.id)}
      data-testid="daycare-parent-info"
    >
      <span className="flex max-w-full items-center gap-1 text-[13px] font-semibold">
        <span className="truncate">{name}</span>
        <GenderMark gender={c.gender} px={1.25} />
      </span>
      <span className="text-[11px] text-(--dev-muted)">
        Lv. {c.level}
        {c.nickname && species.data ? ` · ${speciesName(species.data)}` : ""}
      </span>
    </button>
  );
}

function Parent({ creature: c, locked }: { creature: PlacedCreature; locked: string | null }) {
  const species = useSpeciesById(c.speciesId);
  const sprites = useCreatureSprites(c);
  const name = shownName(c, species.data);
  return (
    <button
      type="button"
      className="flex w-full flex-col items-center"
      draggable={!locked}
      title={locked ?? `${name}: drag it back to your team or the PC`}
      onClick={() => showOwned(c.id)}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG_TYPE, c.id);
        e.dataTransfer.effectAllowed = "move";
        liftSprite(e);
        requestAnimationFrame(() => useDragging.setState({ id: c.id }));
      }}
      onDragEnd={() => useDragging.setState({ id: null })}
      data-testid="daycare-parent"
    >
      <Sprite src={spriteOf(c.shiny, sprites)} alt={name} trim anchor="bottom" className="aspect-square w-full" />
    </button>
  );
}

/** "About 1 h 20 min" of running time. */
const duration = (minutes: number) => {
  const m = Math.max(1, Math.ceil(minutes));
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`;
};

/** An egg in the side panel: how close it is (the games' words, and its cracks), and what warms it. */
export function EggDetail({ creature: c, owned, foreign }: { creature: OwnedCreature & { at?: Placement }; owned?: PlacedCreature[]; foreign?: boolean }) {
  const egg = c.egg!;
  const inTeam = c.at?.place === "team";
  const pace = owned ? hatchPace(owned.filter((x) => x.at.place === "team")) : 1;
  return (
    <div className="flex flex-col items-center gap-3 p-4 text-center text-(--dev-text)" data-testid="egg-detail">
      <div className="grid w-full place-items-center border-[3px] border-[#283040] p-6" style={{ background: "var(--dev-screen)", boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
        <EggSprite stage={crackStage(egg)} wobble={egg.left <= 0} className="aspect-square w-full max-w-40" />
      </div>
      <div className="text-[20px] font-semibold" data-testid="creature-detail-name">
        Egg
      </div>
      <p className="text-[15px] leading-snug" data-testid="egg-words">
        {eggWords(egg)}
      </p>
      <PixelBar value={eggProgress(egg)} kind="exp" className="w-full" />
      {!foreign && (
        <p className="text-[13px] leading-snug text-(--dev-muted)" data-testid="egg-time">
          {egg.left <= 0
            ? "Open the Creatures page to see it hatch."
            : inTeam
              ? `About ${duration(egg.left / pace)} more in your team while Forgor runs${pace > 1 ? " (a creature with Flame Body is warming it)" : ""}.`
              : `It only warms up in your team. About ${duration(egg.left)} there to go.`}
        </p>
      )}
      {/* Temporary, for checking eggs: ready to hatch now (it hatches from the team). */}
      {!foreign && inTeam && egg.left > 0 && (
        <CommandButton
          label="Hatch now"
          color="#7890b8"
          className={SMALL_COMMAND}
          onClick={() => void setEggLeft(c.id, 0).then(refreshSave).catch((e: unknown) => showError(e, "Couldn't hatch it"))}
          data-testid="egg-hatch-now"
        />
      )}
    </div>
  );
}

// ── Hatching ────────────────────────────────────────────────────────────────

type Phase = "intro" | "wobble" | "flash" | "done";
const INTRO = 1200;
const WOBBLE = 2400;
const FLASH = 900;

/**
 * The games' hatching scene, over the team and PC (like the evolution screen), only while the
 * Creatures page is open: "Oh?", the egg rocks and cracks, a white flash, then the creature and
 * "X hatched from the Egg!". Continue makes it yours (your trainer, its friendship).
 */
export function HatchLayer() {
  const save = useSave();
  const ready = readyEgg(save.data);
  const busy = useBattle((s) => !!s.battle || !!s.evolving || !!s.learning);
  const dueling = useDuels((s) => !!s.duel);
  const trading = useTrade((s) => !!s.session);
  const trainer = useCreatures((s) => !!s.trainer);
  if (!ready || busy || dueling || trading || !trainer) return null;
  return <Hatching key={ready.id} egg={ready} />;
}

function Hatching({ egg }: { egg: PlacedCreature }) {
  const still = fast() || reduced();
  const [phase, setPhase] = useState<Phase>(still ? "done" : "intro");
  const [saving, setSaving] = useState(false);
  const flash = useRef<HTMLDivElement>(null);
  const species = useSpeciesById(egg.speciesId);
  const sprites = useCreatureSprites(egg);
  const name = species.data ? speciesName(species.data) : "";

  useEffect(() => {
    if (still) return;
    const timers = [
      window.setTimeout(() => setPhase("wobble"), INTRO),
      window.setTimeout(() => {
        setPhase("flash");
        flash.current?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.35 }, { opacity: 1, offset: 0.55 }, { opacity: 0 }], { duration: FLASH, easing: "ease-in-out" });
      }, INTRO + WOBBLE),
      window.setTimeout(() => setPhase("done"), INTRO + WOBBLE + FLASH * 0.45),
    ];
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [still]);

  const done = () => {
    if (saving) return;
    setSaving(true);
    hatch(egg)
      .then(() => useCreatures.setState({ mine: egg.id }))
      .catch((e: unknown) => {
        showError(e, "Couldn't hatch the Egg");
        setSaving(false);
      });
  };
  const line = phase === "done" ? `${name || "It"} hatched from the Egg!` : "Oh?";

  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-background px-6 pb-[20px] pt-4" data-testid="hatching" data-phase={phase}>
      <DeviceCase lights className="flex min-h-0 flex-1 flex-col">
        <div className="mb-3 flex h-[26px] items-center">
          <Plate>Hatching</Plate>
        </div>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden border-[3px] border-[#283040]" style={{ ...PIXEL_FONT, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}>
          <div
            className="relative grid min-h-0 flex-1 place-items-center"
            style={{ background: "radial-gradient(circle at 50% 46%, #f8e8b0 0%, #e8b860 45%, #a86830 100%)" }}
          >
            <div className="relative size-64 max-h-[70%] max-w-[70%]">
              {phase === "done" ? (
                <Sprite src={spriteOf(egg.shiny, sprites)} alt={name} trim className="absolute inset-0 size-full" />
              ) : (
                <EggSprite stage={phase === "intro" ? 2 : 3} wobble={phase === "wobble"} className="absolute inset-0 size-full" />
              )}
            </div>
            <div ref={flash} className="pointer-events-none absolute inset-0 bg-white opacity-0" />
          </div>
          <div className="shrink-0 p-3" style={{ background: "#5a3418" }}>
            <div className={cn(pixelBox, "flex min-h-[84px] items-center gap-3 px-4 py-3")}>
              <p className="min-w-0 flex-1 text-[20px] leading-7" data-testid="hatching-text">
                {line}
              </p>
              {phase === "done" && (
                <button
                  className="flex shrink-0 items-center gap-2 border-[3px] border-[#283040] px-3 py-1 text-[16px] font-semibold uppercase hover:bg-[#283040]/10 disabled:opacity-50"
                  onClick={done}
                  disabled={saving}
                  autoFocus
                  data-testid="hatching-continue"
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
