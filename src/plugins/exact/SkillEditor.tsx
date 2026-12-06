import { useEffect, useState } from "react";
import { FileText, RotateCcw } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ConfirmDialog";
import { DEFAULT_SKILL, loadSkill, resetSkill, saveSkill, useSkill } from "./skill";
import { useExact } from "./state";

/**
 * Edits the hours skill Claude follows (SKILL.md, markdown). Saved in Forgor;
 * the next run uses it. "Reset to default" goes back to Forgor's own, which
 * then keeps following Forgor's updates.
 */
export function SkillEditor({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const edited = useSkill((s) => s.edited);
  const companyIds = useExact((s) => s.status?.companyIds);
  const [text, setText] = useState("");
  useEffect(() => {
    if (open) void loadSkill().then(setText);
  }, [open]);
  const dirty = text !== (edited ?? DEFAULT_SKILL);

  const close = async () => {
    if (dirty && !(await confirmDialog({ title: "Discard your changes to the skill?", confirmLabel: "Discard", destructive: true }))) return;
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => (o ? onOpenChange(true) : void close())}>
      <DialogContent title="Hours skill" className="top-[5%] flex h-[88vh] w-[880px] flex-col" data-testid="exact-skill-editor">
        <p className="mb-2 text-xs text-muted-foreground">
          The instructions Claude follows for your hours (markdown). Your details and rules stay in Exact's settings; they win over the skill.{" "}
          {companyIds ? "Bikkelhart's IDs (Exact division, internal project, hour types) come with Forgor and aren't shown here." : "This build of Forgor has no Bikkelhart IDs: Claude looks them up once and saves them as rules."}
        </p>
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          aria-label="Skill"
          data-testid="exact-skill-text"
          className="min-h-0 flex-1 resize-none rounded-md border bg-background p-3 font-mono text-[12.5px] leading-relaxed outline-none focus-visible:ring-1 focus-visible:ring-ring"
        />
        <div className="mt-3 flex items-center gap-2">
          <span className="text-xs text-muted-foreground" data-testid="exact-skill-state">
            {edited ? "Your own version: Forgor's updates to the default don't reach it." : "Forgor's default."}
          </span>
          <div className="ml-auto flex gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={!edited && !dirty}
              data-testid="exact-skill-reset"
              onClick={async () => {
                if (!(await confirmDialog({ title: "Reset the skill to Forgor's default?", message: "Your changes to the skill are removed. Your details and rules in the settings stay.", confirmLabel: "Reset", destructive: true }))) return;
                await resetSkill();
                setText(DEFAULT_SKILL);
              }}
            >
              <RotateCcw /> Reset to default
            </Button>
            <Button variant="outline" size="sm" onClick={() => void close()}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={!dirty || !text.trim()}
              data-testid="exact-skill-save"
              onClick={async () => {
                await saveSkill(text);
                onOpenChange(false);
              }}
            >
              Save
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A button that opens the editor. */
export function EditSkillButton({ variant = "outline" }: { variant?: "outline" | "ghost" }) {
  const [open, setOpen] = useState(false);
  const edited = useSkill((s) => s.edited);
  useEffect(() => void loadSkill(), []);
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)} data-testid="exact-skill-edit">
        <FileText /> {edited ? "Edit skill (yours)" : "Edit skill"}
      </Button>
      <SkillEditor open={open} onOpenChange={setOpen} />
    </>
  );
}
