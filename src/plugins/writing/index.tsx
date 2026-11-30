import { Sparkles } from "lucide-react";
import { useModelReady } from "@/app/models";
import { writer, type WriteFn } from "@/platform/writing";
import { streamInTurn } from "@/app/aiTasks";
import type { NoteHeaderProps, Plugin } from "../types";
import { AskAIButton } from "./AskAIButton";

/** AI writing tools in the editor, on the local language model. */
export const writingPlugin: Plugin = {
  id: "writing",
  name: "Writing tools",
  description: "Select text (or use the AI button above a note) and tell the AI what to do: rewrite, shorten, translate, turn into a list… It runs on this computer; you review every change before it's applied.",
  version: "1.0.1",
  author: "Forgor",
  icon: Sparkles,
  builtIn: true,
  models: [{ id: "language", for: "writing and rewriting text" }],
  useWriter: () => (useModelReady("language") ? inTurn : null),
  noteHeader: { actions: AskAI },
};

/** The writing tools take turns with the other AI work (app/aiTasks.ts) and show in the AI activity list. */
const inTurn: WriteFn = (request, signal, onWarnings) => {
  const what = request.instruction.trim();
  const label = what.length > 50 ? `${what.slice(0, 47)}…` : what || "Rewrite";
  return streamInTurn({ label, source: "Writing tools" }, signal, (s) => writer()(request, s, onWarnings));
};

function AskAI({ editor }: NoteHeaderProps) {
  return useModelReady("language") ? <AskAIButton hasSelection={editor.hasSelection} onRun={editor.runAI} /> : null;
}
