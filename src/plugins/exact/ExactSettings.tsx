import { useEffect, useState } from "react";
import { Plus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Setting } from "../ui";
import { cn } from "@/lib/utils";
import { loadProfile, updateProfile, useProfile } from "./profile";
import { EditSkillButton } from "./SkillEditor";

const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** A text field that saves when you leave it (not on every key). */
function Field({ value, onSave, placeholder, testId }: { value: string; onSave: (v: string) => void; placeholder?: string; testId?: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <Input
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft.trim())}
      onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
      data-testid={testId}
      className="h-8 text-[13px]"
    />
  );
}

/**
 * Your details and rules for the hours skill: in the plugin's panel and on the
 * Exact page. Claude fills empty details on its first run and adds rules it
 * learns from your corrections; you can change or remove anything.
 */
export function ExactSettings() {
  const { loaded, profile: p } = useProfile();
  const [rule, setRule] = useState("");
  useEffect(() => void loadProfile(), []);
  if (!loaded) return null;
  const addRule = () => {
    const r = rule.trim();
    if (!r) return;
    updateProfile({ rules: [...p.rules, r] });
    setRule("");
  };
  return (
    <div className="space-y-4" data-testid="exact-settings">
      <p className="text-xs text-muted-foreground">Claude fills in what's empty on its first run and adds a rule when you correct it. You can change anything here.</p>
      <div className="grid gap-x-3 gap-y-4 sm:grid-cols-2">
        <Setting label="Name">
          <Field value={p.name} onSave={(name) => updateProfile({ name })} placeholder="Filled in by Claude" testId="exact-name" />
        </Setting>
        <Setting label="Slack ID">
          <Field value={p.slackId} onSave={(slackId) => updateProfile({ slackId })} placeholder="U…" testId="exact-slack" />
        </Setting>
        <Setting label="Exact employee ID">
          <Field value={p.employeeId} onSave={(employeeId) => updateProfile({ employeeId })} placeholder="Filled in by Claude" testId="exact-employee" />
        </Setting>
        <Setting label="Hours per day">
          <Field
            value={String(p.hoursPerDay)}
            onSave={(v) => {
              const h = Number(v.replace(",", "."));
              if (Number.isFinite(h) && h > 0 && h <= 24) updateProfile({ hoursPerDay: h });
            }}
            testId="exact-hours"
          />
        </Setting>
      </div>
      <Setting label="Workdays">
        <div role="group" aria-label="Workdays" className="inline-flex gap-0.5 rounded-md border bg-muted/50 p-0.5">
          {DAYS.map((d, i) => {
            const on = p.workdays.includes(i + 1);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                onClick={() => updateProfile({ workdays: on ? p.workdays.filter((x) => x !== i + 1) : [...p.workdays, i + 1].sort() })}
                className={cn(
                  "h-7 w-10 rounded text-[13px] transition-colors",
                  on ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:bg-accent hover:text-foreground",
                )}
              >
                {d}
              </button>
            );
          })}
        </div>
      </Setting>
      <Setting label="Hours skill" hint="The instructions Claude follows (how to rebuild a day, the sources, booking). Forgor's default unless you change it; your details and rules win over it.">
        <div>
          <EditSkillButton />
        </div>
      </Setting>
      <Setting label="Your rules" hint="How your hours are booked: which meeting or work goes to which project, preferences. Claude reads these before every proposal.">
        <ul className="space-y-1 empty:hidden" data-testid="exact-rules">
          {p.rules.map((r, i) => (
            <li key={i} className="group flex min-h-8 items-center gap-2 rounded-md bg-muted/50 px-2.5 py-1 text-[13px]">
              <span className="flex-1 whitespace-pre-wrap">{r}</span>
              <button className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 hover:bg-accent hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100" onClick={() => updateProfile({ rules: p.rules.filter((_, j) => j !== i) })} aria-label="Remove rule">
                <X className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex gap-1.5">
          <Input
            value={rule}
            onChange={(e) => setRule(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addRule()}
            placeholder="e.g. Daily Techniek → BH Niet facturabel · Overig"
            className="h-8 text-[13px]"
            data-testid="exact-rule-input"
          />
          <Button variant="outline" className="w-8 shrink-0 px-0" onClick={addRule} disabled={!rule.trim()} aria-label="Add rule">
            <Plus />
          </Button>
        </div>
      </Setting>
    </div>
  );
}
