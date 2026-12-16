import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { cn } from "@/lib/utils";
import { Dialog as D, DropdownMenu as DM } from "radix-ui";
import { ArrowUpDown, ChevronDown, ChevronUp, Pencil, Plus, Trash2 } from "lucide-react";
import { usePortalContainer } from "@/components/ui/popover";
import { showError } from "@/components/Toasts";
import { BOX_SIZE, firstFreePc, type PlacedCreature, type Placement } from "@/data/creatures";
import { MAX_BOX_NAME, addBox, defaultBoxName, deleteBox, moveBox, renameBox, sortBox, type BoxSort } from "./boxes";
import { useCreatures, useDex } from "./state";
import { refreshSave } from "./shared";
import { MenuCursor, pixelMenuContent, pixelMenuItem } from "./CreatureMenu";
import { CommandButton, DeviceCase, PIXEL_FONT, Plate, SquareButton, SMALL_COMMAND } from "./PixelUi";

/** A pixel select field (the box picker, and the detail panel's "Box"). */
export const PIXEL_SELECT =
  "h-[26px] min-w-0 border-2 border-[#283040] bg-(--dev-field,#fff) px-1.5 text-[13px] text-(--dev-text,#283040) outline-none hover:bg-(--dev-field-hover,#eef6fa) focus:border-[#5880c8]";

/** Which box shows: a select of every box with how full it is. */
export function BoxPicker({ boxes, owned, shown }: { boxes: string[]; owned: PlacedCreature[]; shown: number }) {
  const count = (box: number) => owned.filter((c) => c.at.place === "box" && c.at.box === box).length;
  return (
    <select
      value={shown}
      onChange={(e) => useCreatures.setState({ box: Number(e.target.value) })}
      className={PIXEL_SELECT}
      aria-label="Box"
      data-testid="pc-box-select"
    >
      {boxes.map((name, i) => (
        <option key={i} value={i}>
          {name} · {count(i)}/{BOX_SIZE}
        </option>
      ))}
    </select>
  );
}

/** A dragged creature's data type (team and PC). */
export const DRAG_TYPE = "application/x-forgor-creature";

/** The creature being dragged (team or PC), so the box select can become drop targets meanwhile. */
export const useDragging = create<{ id: string | null }>(() => ({ id: null }));

/** How long a dragged creature hovers over a box before that box opens (to drop it in a given slot). */
const OPEN_AFTER = 500;

/**
 * While a creature is dragged, the box select becomes a row of boxes: drop on one = its first free
 * slot; hover a moment = it opens, to drop in a slot of your choice. A full box takes nothing.
 */
export function BoxDrops({ boxes, owned, shown, onMove }: { boxes: string[]; owned: PlacedCreature[]; shown: number; onMove: (id: string, to: Placement) => void }) {
  // Ends with the drag: the dragged card may be gone by then (moved to another box), so its dragend never comes.
  useEffect(() => {
    const end = () => useDragging.setState({ id: null });
    window.addEventListener("drop", end);
    window.addEventListener("dragend", end);
    return () => {
      window.removeEventListener("drop", end);
      window.removeEventListener("dragend", end);
    };
  }, []);
  const count = (box: number) => owned.filter((c) => c.at.place === "box" && c.at.box === box).length;
  return (
    <div className="flex min-w-0 gap-1 overflow-x-auto" data-testid="pc-box-drops">
      {boxes.map((name, i) => (
        <BoxDrop key={i} name={name} count={count(i)} shown={i === shown} onOpen={() => useCreatures.setState({ box: i })} onDrop={(id) => onMove(id, firstFreePc(owned, i))} />
      ))}
    </div>
  );
}

function BoxDrop({ name, count, shown, onOpen, onDrop }: { name: string; count: number; shown: boolean; onOpen: () => void; onDrop: (id: string) => void }) {
  const [over, setOver] = useState(false);
  const timer = useRef<number | null>(null);
  const full = count >= BOX_SIZE;
  const leave = () => {
    setOver(false);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => leave, []);
  return (
    <div
      className={cn(
        "flex h-[26px] shrink-0 items-center gap-1.5 border-2 px-2 text-[13px] whitespace-nowrap",
        shown ? "border-[#f8c030] bg-(--dev-field) text-(--dev-text)" : "border-[#283040] bg-(--dev-field) text-(--dev-text)",
        over && !full && "bg-[#f8c030] text-[#283040]",
        full && "opacity-50",
      )}
      title={full ? `${name} is full` : `Drop to put it in ${name}; hold to open it`}
      onDragOver={(e) => {
        if (full) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "move";
        if (!over) setOver(true);
        if (!shown && timer.current === null) timer.current = window.setTimeout(onOpen, OPEN_AFTER);
      }}
      onDragLeave={leave}
      onDrop={(e) => {
        leave();
        const id = e.dataTransfer.getData(DRAG_TYPE);
        if (!id || full) return;
        e.preventDefault();
        onDrop(id);
      }}
      data-testid="pc-box-drop"
    >
      {name}
      <span className="opacity-60">
        {count}/{BOX_SIZE}
      </span>
    </div>
  );
}

/** + : asks for a name (default "Box #n"), then adds the box and shows it. */
export function NewBoxButton({ boxes, owned }: { boxes: string[]; owned: PlacedCreature[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SquareButton title="New box" aria-label="New box" onClick={() => setOpen(true)} data-testid="pc-new-box">
        <Plus className="size-3.5" strokeWidth={3} />
      </SquareButton>
      {open && <NewBoxDialog placeholder={defaultBoxName(boxes.length)} owned={owned} onClose={() => setOpen(false)} />}
    </>
  );
}

function NewBoxDialog({ placeholder, owned, onClose }: { placeholder: string; owned: PlacedCreature[]; onClose: () => void }) {
  const container = usePortalContainer();
  const [name, setName] = useState(placeholder);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.select(), []);
  const create = async () => {
    setBusy(true);
    try {
      const box = await addBox(name, owned);
      useCreatures.setState({ box });
      onClose();
    } catch (e) {
      showError(e, "Couldn't add the box");
      setBusy(false);
    }
  };
  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal container={container}>
        <D.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <D.Content className="fixed left-1/2 top-[22%] z-50 w-[340px] max-w-[calc(100vw-32px)] -translate-x-1/2 outline-none" aria-describedby={undefined} data-testid="pc-new-box-dialog">
          <DeviceCase lights>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void create();
              }}
            >
              <D.Title asChild>
                <Plate className="mb-3">New box</Plate>
              </D.Title>
              <label className="mb-1 block text-[12px] uppercase tracking-wider text-white/85" htmlFor="pc-box-name">
                Name
              </label>
              <input
                id="pc-box-name"
                ref={input}
                value={name}
                maxLength={MAX_BOX_NAME}
                onChange={(e) => setName(e.target.value)}
                className="mb-3 h-[30px] w-full border-2 border-[#283040] bg-(--dev-field) px-2 text-[14px] text-(--dev-text) outline-none focus:border-[#5880c8]"
                data-testid="pc-box-name"
              />
              <div className="flex justify-end gap-2">
                <D.Close asChild>
                  <CommandButton type="button" label="Cancel" color="#5880c8" className={SMALL_COMMAND} />
                </D.Close>
                <CommandButton type="submit" label="Create" color="#48a848" className={SMALL_COMMAND} disabled={busy} data-testid="pc-box-create" />
              </div>
            </form>
          </DeviceCase>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

const SORTS: { by: BoxSort; label: string }[] = [
  { by: "number", label: "Number" },
  { by: "type", label: "Type" },
  { by: "level", label: "Level" },
];

/** ⇅ : sorts the box shown (its creatures fill it from the first slot in that order). */
export function BoxSortButton({ box, owned }: { box: number; owned: PlacedCreature[] }) {
  const container = usePortalContainer();
  const dex = useDex();
  const empty = !owned.some((c) => c.at.place === "box" && c.at.box === box);
  const sort = (by: BoxSort) =>
    void sortBox(box, by, owned, dex)
      .catch((e: unknown) => showError(e, "Couldn't sort the box"))
      .finally(() => void refreshSave());
  return (
    <DM.Root modal={false}>
      <DM.Trigger asChild>
        <SquareButton title={empty ? "Nothing to sort in this box" : "Sort this box"} aria-label="Sort this box" disabled={empty} data-testid="pc-sort">
          <ArrowUpDown className="size-3.5" strokeWidth={3} />
        </SquareButton>
      </DM.Trigger>
      <DM.Portal container={container}>
        <DM.Content align="end" sideOffset={4} collisionPadding={8} className={pixelMenuContent} style={PIXEL_FONT} data-testid="pc-sort-menu">
          <div className="px-1.5 pb-1 text-[12px] uppercase tracking-wider text-(--dev-muted)">Sort this box by</div>
          {SORTS.map((s) => (
            <DM.Item key={s.by} onSelect={() => sort(s.by)} className={pixelMenuItem} data-testid={`pc-sort-${s.by}`}>
              <MenuCursor />
              {s.label}
            </DM.Item>
          ))}
        </DM.Content>
      </DM.Portal>
    </DM.Root>
  );
}

/** ✎ : the boxes, to rename, reorder or remove (empty ones). */
export function ManageBoxesButton({ boxes, owned }: { boxes: string[]; owned: PlacedCreature[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <SquareButton title="Manage boxes" aria-label="Manage boxes" onClick={() => setOpen(true)} data-testid="pc-manage-boxes">
        <Pencil className="size-3.5" strokeWidth={3} />
      </SquareButton>
      {open && <ManageBoxesDialog boxes={boxes} owned={owned} onClose={() => setOpen(false)} />}
    </>
  );
}

function ManageBoxesDialog({ boxes, owned, onClose }: { boxes: string[]; owned: PlacedCreature[]; onClose: () => void }) {
  const container = usePortalContainer();
  const [busy, setBusy] = useState(false);
  const run = (what: string, work: () => Promise<unknown>) => {
    setBusy(true);
    void work()
      .catch((e: unknown) => showError(e, what))
      .finally(() => {
        setBusy(false);
        void refreshSave();
      });
  };
  return (
    <D.Root open onOpenChange={(o) => !o && onClose()}>
      <D.Portal container={container}>
        <D.Overlay className="fixed inset-0 z-50 bg-black/30" />
        <D.Content className="fixed left-1/2 top-[14%] z-50 w-[400px] max-w-[calc(100vw-32px)] -translate-x-1/2 outline-none" aria-describedby={undefined} data-testid="pc-boxes-dialog">
          <DeviceCase lights>
            <D.Title asChild>
              <Plate className="mb-3">Boxes</Plate>
            </D.Title>
            <div className="max-h-[55vh] space-y-1.5 overflow-y-auto border-[3px] border-[#283040] p-2" style={{ background: "var(--dev-screen)", boxShadow: "inset 3px 3px 0 rgba(0,0,0,0.12)" }}>
              {boxes.map((name, i) => {
                const count = owned.filter((c) => c.at.place === "box" && c.at.box === i).length;
                const removable = count === 0 && boxes.length > 1;
                return (
                  <div key={`${i}:${name}`} className="flex items-center gap-1.5" data-testid="pc-box-row">
                    <input
                      defaultValue={name}
                      maxLength={MAX_BOX_NAME}
                      aria-label={`Name of box ${i + 1}`}
                      onBlur={(e) => e.currentTarget.value.trim() !== name && run("Couldn't rename the box", () => renameBox(i, e.currentTarget.value, owned))}
                      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
                      className="h-[28px] min-w-0 flex-1 border-2 border-[#283040] bg-(--dev-field) px-2 text-[14px] text-(--dev-text) outline-none focus:border-[#5880c8]"
                      data-testid="pc-box-rename"
                    />
                    <span className="w-12 text-right text-[13px] tabular-nums text-(--dev-muted)">
                      {count}/{BOX_SIZE}
                    </span>
                    <SquareButton title="Move up" aria-label="Move up" disabled={busy || i === 0} onClick={() => run("Couldn't move the box", () => moveBox(i, -1, owned))} data-testid="pc-box-up">
                      <ChevronUp className="size-3.5" strokeWidth={3} />
                    </SquareButton>
                    <SquareButton title="Move down" aria-label="Move down" disabled={busy || i === boxes.length - 1} onClick={() => run("Couldn't move the box", () => moveBox(i, 1, owned))} data-testid="pc-box-down">
                      <ChevronDown className="size-3.5" strokeWidth={3} />
                    </SquareButton>
                    <SquareButton
                      title={removable ? "Remove this box" : boxes.length <= 1 ? "The PC needs at least one box" : "Only an empty box can be removed"}
                      aria-label="Remove this box"
                      disabled={busy || !removable}
                      onClick={() => run("Couldn't remove the box", () => deleteBox(i, owned))}
                      data-testid="pc-box-remove"
                    >
                      <Trash2 className="size-3.5" strokeWidth={2.5} />
                    </SquareButton>
                  </div>
                );
              })}
            </div>
            <div className="mt-3 flex justify-end">
              <D.Close asChild>
                <CommandButton type="button" label="Done" color="#5880c8" className={SMALL_COMMAND} data-testid="pc-boxes-done" />
              </D.Close>
            </div>
          </DeviceCase>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
