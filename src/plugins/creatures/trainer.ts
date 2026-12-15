import { claimUnowned, type Trainer } from "@/data/creatures";
import { getPluginValue, setPluginValue } from "@/data/pluginStorage";
import { PLUGIN, useCreatures } from "./state";
import { refreshSave } from "./shared";

/**
 * You, as a trainer (plugin storage `trainer`): a name chosen with your starter (or once, for saves
 * from before), a UUID and a six-digit ID number like the games'. Every creature you get keeps it as
 * its original trainer, so a traded one still says where it came from.
 */

export const MAX_TRAINER_NAME = 12;

export const cleanTrainerName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MAX_TRAINER_NAME);

/** The ID number as shown: six digits. */
export const trainerNumber = (n: number) => String(n).padStart(6, "0");

export function readTrainer(v: unknown): Trainer | null {
  if (!v || typeof v !== "object") return null;
  const t = v as Partial<Trainer>;
  if (typeof t.id !== "string" || typeof t.name !== "string" || !t.name.trim() || typeof t.number !== "number") return null;
  return { id: t.id, name: cleanTrainerName(t.name), number: Math.max(0, Math.min(999_999, Math.floor(t.number))) };
}

export async function loadTrainer(): Promise<Trainer | null> {
  const t = readTrainer(await getPluginValue<unknown>(PLUGIN, "trainer", null));
  useCreatures.setState({ trainer: t, trainerLoaded: true });
  // Creatures from before trainers, or added for testing, become yours.
  if (t && (await claimUnowned(t))) await refreshSave();
  return t;
}

/** Makes you a trainer (once; the name can't change afterwards, like the games). */
export async function becomeTrainer(name: string): Promise<Trainer> {
  const existing = useCreatures.getState().trainer;
  if (existing) return existing;
  const clean = cleanTrainerName(name);
  if (!clean) throw new Error("Your name can't be empty.");
  const t: Trainer = { id: crypto.randomUUID(), name: clean, number: crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000 };
  await setPluginValue(PLUGIN, "trainer", t);
  useCreatures.setState({ trainer: t, trainerLoaded: true });
  if (await claimUnowned(t)) await refreshSave();
  return t;
}
