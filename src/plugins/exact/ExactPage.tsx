import { useEffect, useRef, useState } from "react";
import { ArrowUp, ExternalLink, CalendarDays, CalendarRange, Check, Clock, FilePen, FileUp, Loader2, MessageSquarePlus, Send, Settings2, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { DatePicker } from "@/components/DateTimePickers";
import { Markdown } from "@/components/Markdown";
import { PageHeader } from "@/features/todos/TodosPage";
import { friendlyDate, todayStr } from "@/lib/dates";
import { isoWeek } from "./context";
import { cn } from "@/lib/utils";
import { openExternal } from "@/platform/os";
import { groupEntries, skillConnectors } from "./stream";
import { ExactSettings } from "./ExactSettings";
import { answer, canDraft, clearConversation, draftPeriod, period, setScope, submitPeriod, importSkill, loadExact, proposeDay, proposeWeek, refreshStatus, stopRun, useExact, dayLabel } from "./state";

/**
 * Hours for Exact: Claude Code runs the user's hours skill (with their
 * claude.ai connectors) and Forgor adds what it knows; proposals, Claude's
 * questions and the booking happen here.
 */
/** Exact Online (the Netherlands), where draft lines can be changed by hand: the connector can't change them. */
const EXACT_URL = "https://start.exactonline.nl";

export function ExactPage() {
  const s = useExact();
  const [date, setDate] = useState(todayStr());
  const [settingsOpen, setSettingsOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => void loadExact(), []);
  useEffect(() => {
    const onFocus = () => void refreshStatus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const last = s.entries[s.entries.length - 1];
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [s.entries.length, last, s.busy]);

  const ready = s.status?.claude && s.status.skill;
  const target = period(s.scope, date);
  const draftable = canDraft(s, target);
  const label = s.scope === "day" ? friendlyDate(date) : `week ${isoWeek(date)}`;


  return (
    // The header and buttons stay put; only the conversation scrolls.
    <div className="flex h-full min-h-0 flex-col" data-testid="exact-page">
      <div
        className="mx-auto w-full max-w-3xl shrink-0"
        // Any button up here (proposals, booking, new conversation…) closes the settings, so you see what it does.
        onClickCapture={(e) => {
          const button = (e.target as HTMLElement).closest("button");
          if (button && !button.closest("[data-testid=exact-settings-toggle]")) setSettingsOpen(false);
        }}
      >
      <PageHeader title="Exact" subtitle="Day and week proposals for Exact, made by Claude with your hours skill." icon={<Clock className="size-5 text-muted-foreground" />}>
        <div className="flex items-center gap-2">
        <Button variant={settingsOpen ? "secondary" : "outline"} size="sm" onClick={() => setSettingsOpen((o) => !o)} aria-pressed={settingsOpen} data-testid="exact-settings-toggle">
          <Settings2 /> Settings
        </Button>
        {s.entries.length > 0 && (
          <Button variant="outline" size="sm" onClick={clearConversation} disabled={s.busy} data-testid="exact-new">
            <MessageSquarePlus /> New conversation
          </Button>
        )}
        </div>
      </PageHeader>

      <div className="space-y-3 border-b px-8 pb-3">
        {s.status && !ready && <Setup claude={s.status.claude} skill={s.status.skill} />}
        {ready && (
          <div className="flex flex-wrap items-center gap-2" data-testid="exact-actions">
            <DatePicker value={date} onChange={(v) => v && setDate(v)} allowClear={false} aria-label="Date" testId="exact-date" className="rounded-md border-input px-2 hover:bg-accent" format={(d) => { const l = dayLabel(d); return l[0].toUpperCase() + l.slice(1); }} />
            <div role="radiogroup" aria-label="Day or week" className="inline-flex gap-0.5 rounded-md border bg-muted/50 p-0.5">
              {(["day", "week"] as const).map((v) => (
                <button
                  key={v}
                  role="radio"
                  aria-checked={s.scope === v}
                  onClick={() => setScope(v)}
                  className={cn(
                    "h-6 rounded px-2.5 text-xs transition-colors",
                    s.scope === v ? "bg-background text-foreground shadow-sm ring-1 ring-border" : "text-muted-foreground hover:text-foreground",
                  )}
                  data-testid={`exact-scope-${v}`}
                >
                  {v === "day" ? "Day" : "Week"}
                </button>
              ))}
            </div>
            <Button size="sm" variant="outline" onClick={() => void (s.scope === "day" ? proposeDay(date) : proposeWeek(date))} disabled={s.busy} data-testid="exact-propose">
              {s.scope === "day" ? <CalendarDays /> : <CalendarRange />} Proposal
            </Button>
            <Tooltip content={draftable ? `Creates ${label} from the last proposal as draft lines in Exact, without submitting` : `Make a proposal for ${label} first`}>
              <span>
                <Button size="sm" variant="outline" onClick={() => void draftPeriod(s.scope, date)} disabled={!draftable || s.busy} data-testid="exact-draft">
                  <FilePen /> Save as draft
                </Button>
              </span>
            </Tooltip>
            <Tooltip content={s.scope === "day" ? "Submits the draft lines from that week's Monday through this date (days already submitted are skipped). For the end of a month, pick its last day." : "Submits the week's draft lines."}>
              <span>
                <Button size="sm" onClick={() => void submitPeriod(s.scope, date)} disabled={s.busy} data-testid="exact-submit">
                  <Send /> Submit {s.scope === "day" ? `up to ${friendlyDate(date)}` : `week ${isoWeek(date)}`}
                </Button>
              </span>
            </Tooltip>
            <Tooltip content="Opens Exact Online in your browser, to check or change lines by hand">
              <Button size="sm" variant="ghost" onClick={() => void openExternal(EXACT_URL)} data-testid="exact-open">
                <ExternalLink /> Open Exact
              </Button>
            </Tooltip>
            <span className="ml-auto text-xs text-muted-foreground">
              Skill: {s.status!.skill}{" "}
              <button className="underline-offset-2 hover:underline" onClick={() => void importSkill()} disabled={s.busy}>
                (replace)
              </button>
            </span>
          </div>
        )}
        {s.connectors && <Connectors />}
      </div>
      </div>

      <div className="relative flex min-h-0 flex-1 flex-col">
      {settingsOpen && (
        // Over the conversation (and composer), not above it: the chat stays where it was.
        <div className="absolute inset-0 z-20 overflow-y-auto bg-background" data-testid="exact-settings-overlay">
          <div className="mx-auto max-w-3xl px-8 py-5">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-sm font-semibold">Your Exact settings</h2>
              <Button variant="ghost" size="icon" onClick={() => setSettingsOpen(false)} aria-label="Close settings" data-testid="exact-settings-close">
                <X />
              </Button>
            </div>
            <ExactSettings />
          </div>
        </div>
      )}
      <div className={cn("min-h-0 flex-1 overflow-y-auto", settingsOpen && "invisible")} data-testid="exact-conversation">
      <div className="mx-auto max-w-3xl space-y-4 px-8 py-4">
        {groupEntries(s.entries).map((e, i, all) => {
          switch (e.kind) {
            case "divider":
              return (
                <div key={i} className="flex items-center gap-3 pt-2 text-xs font-medium text-muted-foreground">
                  <div className="h-px flex-1 bg-border" /> {e.text} <div className="h-px flex-1 bg-border" />
                </div>
              );
            case "user":
              return (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[80%] whitespace-pre-wrap rounded-lg bg-muted px-3 py-2 text-sm">{e.text}</div>
                </div>
              );
            case "text":
              return <Markdown key={i} text={e.text} className="text-sm" />;
            case "tools": {
              const running = s.busy && i === all.length - 1;
              return (
                <Tooltip key={i} content={<div className="max-w-sm space-y-0.5">{e.labels.slice(-12).map((l, j) => <div key={j}>{l}</div>)}</div>}>
                  <p className="flex w-fit items-center gap-1.5 text-xs text-muted-foreground">
                    {running ? <Loader2 className="size-3 animate-spin" /> : <Check className="size-3" />}
                    {e.labels[e.labels.length - 1]}
                    {e.labels.length > 1 && ` (+${e.labels.length - 1})`}
                  </p>
                </Tooltip>
              );
            }
            case "error":
              return (
                <p key={i} className="whitespace-pre-wrap text-sm text-destructive" data-testid="exact-error">
                  {e.text}
                </p>
              );
          }
        })}
        {s.busy && last?.kind !== "tool" && (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" /> Claude is working… (a day can take a few minutes)
          </p>
        )}
        <div ref={end} />
      </div>
      </div>

      {ready && s.entries.length > 0 && (
        <div className={cn("mx-auto w-full max-w-3xl shrink-0 px-8 pb-6 pt-2", settingsOpen && "invisible")}>
          <Composer busy={s.busy} onSend={(t) => void answer(t, date)} />
        </div>
      )}
      </div>
    </div>
  );
}

function Setup({ claude, skill }: { claude: boolean; skill: string | null }) {
  return (
    <div className="space-y-3 rounded border bg-muted/30 p-4 text-sm" data-testid="exact-setup">
      <p>Exact runs your hours skill in Claude Code, with the connectors you use on claude.ai. It needs:</p>
      <div className="flex items-center gap-2">
        {claude ? <Check className="size-4 text-green-600" /> : <X className="size-4 text-destructive" />}
        <span className="flex-1">Claude Code on this computer, signed in with your company account</span>
        {!claude && (
          <Button size="sm" variant="outline" onClick={() => void openExternal("https://claude.com/claude-code")}>
            Get it
          </Button>
        )}
      </div>
      <div className="flex items-center gap-2">
        {skill ? <Check className="size-4 text-green-600" /> : <X className="size-4 text-destructive" />}
        <span className="flex-1">Your hours skill (the .skill file a colleague sent you)</span>
        {!skill && (
          <Button size="sm" variant="outline" onClick={() => void importSkill()} data-testid="exact-import">
            <FileUp /> Import skill…
          </Button>
        )}
      </div>
      <p className="text-muted-foreground" data-testid="exact-connectors-needed">
        And on claude.ai, under Customize → Connectors: <b>Bikkelhart Finance Power</b> (not Staging), <b>Google Calendar</b>, <b>Slack</b>, <b>Gmail</b>, <b>Google Drive</b> and <b>Atlassian</b>.
      </p>
    </div>
  );
}

function Connectors() {
  const connectors = useExact((s) => s.connectors);
  const list = skillConnectors(connectors ?? []);
  const missing = list.filter((c) => !c.ok);
  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="exact-connectors">
      {list.map((c) => (
        <span key={c.label} className={cn("flex items-center gap-1 rounded-full border px-2 py-0.5", c.ok ? "text-muted-foreground" : "border-amber-500/50 text-amber-700 dark:text-amber-400")}>
          {c.ok ? <Check className="size-3" /> : <X className="size-3" />} {c.label}
        </span>
      ))}
      {missing.length > 0 && (
        <button className="text-muted-foreground underline-offset-2 hover:underline" onClick={() => void openExternal("https://claude.ai/settings/connectors")}>
          Connect on claude.ai
        </button>
      )}
    </div>
  );
}

function Composer({ busy, onSend }: { busy: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState("");
  const send = () => {
    if (busy || !text.trim()) return;
    onSend(text);
    setText("");
  };
  return (
    <div className="flex items-end gap-1 rounded-lg border bg-background p-2 shadow-sm focus-within:ring-1 focus-within:ring-ring" data-testid="exact-composer">
      <textarea
        value={text}
        rows={1}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
        placeholder="Answer Claude's questions or correct the proposal…"
        className="max-h-[200px] min-h-8 flex-1 resize-none overflow-x-hidden bg-transparent px-1.5 py-1 text-[14px] outline-none placeholder:text-muted-foreground"
        aria-label="Your answer"
      />
      {busy ? (
        <Tooltip content="Stop">
          <Button size="icon" variant="outline" onClick={stopRun} aria-label="Stop" data-testid="exact-stop">
            <Square className="fill-current" />
          </Button>
        </Tooltip>
      ) : (
        <Button size="icon" onClick={send} disabled={!text.trim()} aria-label="Send" data-testid="exact-send">
          <ArrowUp />
        </Button>
      )}
    </div>
  );
}
