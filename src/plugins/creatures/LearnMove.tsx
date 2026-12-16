import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import type { KnownMove } from "./game/rules";
import { useBattle, type LearnPrompt } from "./battleState";
import { Effect, useEntryByName } from "./DexEntries";
import { Cursor, DeviceCase, PIXEL_FONT, Plate, pixelBox, typeColor } from "./PixelUi";
import { Sprite } from "./Sprite";
import { english, title } from "./shared";

/**
 * "… wants to learn the move …" the way the games ask it: a text box with a
 * Yes/No menu, then the move screen (the four moves it knows and the new one,
 * with the highlighted move's details) to pick the one to replace. Giving up
 * asks once more, like the games. Nothing is forgotten either way: the creature keeps
 * every move it has known (`knownMoves`), to swap in from its summary any time.
 */

type Step = "ask" | "pick" | "giveUp";

/** The games' text box. */
export function TextBox({ children, menu }: { children: React.ReactNode; menu?: React.ReactNode }) {
  return (
    <div className="flex h-full items-end gap-3">
      <div className={cn(pixelBox, "h-full flex-1 overflow-y-auto px-4 py-2.5 text-[18px] leading-[1.45]")} data-testid="learn-text">
        {children}
      </div>
      {menu}
    </div>
  );
}

/** A small Yes/No menu with the games' ▸ cursor; ↑/↓ move it, Enter picks, Esc = No. `testId`: the buttons' prefix. */
export function YesNo({ onAnswer, testId = "learn" }: { onAnswer: (yes: boolean) => void; testId?: string }) {
  const [at, setAt] = useState(0);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        setAt((x) => 1 - x);
      } else if (e.key === "Enter") {
        e.preventDefault();
        onAnswer(at === 0);
      } else if (e.key === "Escape") onAnswer(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [at, onAnswer]);
  return (
    <div className={cn(pixelBox, "w-28 shrink-0 py-1.5 text-[18px]")} role="menu">
      {["Yes", "No"].map((label, i) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          onMouseEnter={() => setAt(i)}
          onClick={() => onAnswer(i === 0)}
          className="flex w-full items-center gap-2 px-3 py-0.5 text-left"
          data-testid={`${testId}-${i === 0 ? "yes" : "no"}`}
        >
          <Cursor on={at === i} />
          {label}
        </button>
      ))}
    </div>
  );
}

const CLASS_COLOR: Record<string, string> = { physical: "#e86838", special: "#4878d0", status: "#808898" };

function Tag({ label, color }: { label: string; color: string }) {
  return (
    <span className="border-2 border-[#283040] px-1 text-[12px] font-semibold uppercase leading-[15px] text-white" style={{ background: color }}>
      {label}
    </span>
  );
}

function MoveRow({ move, isNew, active, onHover, onPick }: { move: KnownMove; isNew?: boolean; active: boolean; onHover: () => void; onPick: () => void }) {
  const entry = useEntryByName("moves", move.name);
  const d = entry.data;
  return (
    <button
      type="button"
      onMouseEnter={onHover}
      onFocus={onHover}
      onClick={onPick}
      className={cn(
        "flex w-full items-center gap-2 px-2 py-1.5 text-left text-[17px]",
        active && "bg-[#e0e8f8]",
        isNew && "mt-2 border-t-[3px] border-dashed border-[#c8d0e0] pt-2",
      )}
      data-testid={isNew ? "learn-new-move" : "learn-known-move"}
    >
      <Cursor on={active} />
      <span className="w-20 shrink-0">{d && <Tag label={d.type.name} color={typeColor(d.type.name)} />}</span>
      <span className="min-w-0 flex-1 truncate font-semibold">{d ? english(d.names)?.name ?? title(d.name) : title(move.name)}</span>
      {isNew && <Tag label="New" color="#38a848" />}
      <span className="w-16 text-right text-[15px] tabular-nums">
        PP {move.pp}/{move.maxPp}
      </span>
    </button>
  );
}

function MoveDetails({ move }: { move: KnownMove }) {
  const d = useEntryByName("moves", move.name).data;
  if (!d) return <div className={cn(pixelBox, "h-full p-4 text-[16px]")}>…</div>;
  const facts: [string, React.ReactNode][] = [
    [
      "Category",
      <Tag key="c" label={d.damage_class.name} color={CLASS_COLOR[d.damage_class.name] ?? CLASS_COLOR.status} />,
    ],
    ["Power", d.power ?? "—"],
    ["Accuracy", d.accuracy ?? "—"],
  ];
  return (
    <div className={cn(pixelBox, "space-y-2 px-4 py-3")} data-testid="learn-details">
      <div className="text-[18px] font-semibold">{english(d.names)?.name ?? title(d.name)}</div>
      <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-[16px]">
        {facts.map(([k, v]) => (
          <div key={k} className="contents">
            <span className="opacity-70">{k}</span>
            <span>{v}</span>
          </div>
        ))}
      </div>
      <div className="font-sans [&_p]:mt-1 [&_p]:text-[13px] [&_p]:leading-relaxed [&_p]:opacity-80">
        <Effect entries={d.effect_entries} chance={d.effect_chance} />
      </div>
    </div>
  );
}

export function LearnMove({ prompt }: { prompt: LearnPrompt }) {
  const [step, setStep] = useState<Step>("ask");
  const all = [...prompt.moves, prompt.move];
  const [at, setAt] = useState(0);
  const newName = useEntryByName("moves", prompt.move.name).data;
  const moveName = (newName && english(newName.names)?.name) ?? title(prompt.move.name);
  const pick = (i: number) => (i === prompt.moves.length ? setStep("giveUp") : prompt.resolve(prompt.moves[i].name));

  useEffect(() => {
    if (step !== "pick") return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowUp") setAt((x) => (x + all.length - 1) % all.length);
      else if (e.key === "ArrowDown") setAt((x) => (x + 1) % all.length);
      else if (e.key === "Enter") pick(at);
      else if (e.key === "Escape") setStep("giveUp");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  if (step === "ask")
    return (
      <div data-testid="learn-move" data-step="ask">
        <TextBox menu={<YesNo onAnswer={(yes) => setStep(yes ? "pick" : "giveUp")} />}>
          {prompt.name} wants to learn the move <b>{moveName}</b>. But {prompt.name} can't use more than four moves at once. Replace a move with <b>{moveName}</b>?
        </TextBox>
      </div>
    );

  if (step === "giveUp")
    return (
      <div data-testid="learn-move" data-step="giveUp">
        <TextBox menu={<YesNo onAnswer={(yes) => (yes ? prompt.resolve(null) : setStep("pick"))} />}>
          Keep its four moves? It still remembers <b>{moveName}</b>: swap it in from its summary any time.
        </TextBox>
      </div>
    );

  return (
    // The move screen covers the whole battle screen, like the games' own.
    <div className="absolute inset-0 z-20 flex flex-col gap-2.5 overflow-y-auto bg-[#3c4860] p-3" data-testid="learn-move" data-step="pick">
      <div className="h-16 shrink-0">
        <TextBox>Which move should <b>{moveName}</b> replace?</TextBox>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className={cn(pixelBox, "p-1.5")}>
          {all.map((m, i) => (
            <div key={m.name}>
              <MoveRow move={m} isNew={i === prompt.moves.length} active={i === at} onHover={() => setAt(i)} onPick={() => pick(i)} />
            </div>
          ))}
        </div>
        <MoveDetails move={all[at]} />
      </div>
    </div>
  );
}

/**
 * A move to learn outside a battle (a Rare Candy, an evolution by an item, a trade evolution): the same
 * question and move screen, over the team and PC like the evolution screen. In a battle (also one that
 * just ended) the battle card asks instead.
 */
export function LearnLayer() {
  const prompt = useBattle((s) => s.learning);
  const battle = useBattle((s) => s.battle);
  if (!prompt || battle) return null;
  return (
    <div className="absolute inset-0 z-40 flex flex-col bg-background px-6 pb-[20px] pt-4" data-testid="learn-layer">
      <DeviceCase lights className="flex min-h-0 flex-1 flex-col">
        <div className="mb-3 flex h-[26px] items-center">
          <Plate>New move</Plate>
        </div>
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden border-[3px] border-[#283040]" style={{ ...PIXEL_FONT, boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.35)" }}>
          <div className="grid min-h-0 flex-1 place-items-center" style={{ background: "radial-gradient(circle at 50% 46%, #4a5ca8 0%, #233064 45%, #0e1430 100%)" }}>
            <Sprite src={prompt.sprite ?? null} alt={prompt.name} trim className="size-48 max-h-[70%] max-w-[70%]" />
          </div>
          <div className="h-[148px] shrink-0 border-t-[3px] border-[#283040] bg-[#3c4860] p-2.5 [&>*]:h-full">
            <LearnMove key={`${prompt.name}:${prompt.move.name}`} prompt={prompt} />
          </div>
        </div>
      </DeviceCase>
    </div>
  );
}
