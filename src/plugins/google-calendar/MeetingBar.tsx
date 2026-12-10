import { useEffect, useState } from "react";
import { CalendarDays, ExternalLink, Video } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { useNavCompact } from "@/components/NavItem";
import { showError } from "@/components/Toasts";
import { useUI } from "@/app/store";
import { openLink } from "@/app/links";
import { openInCalendar } from "@/platform/calendar";
import { cn } from "@/lib/utils";
import { barMeeting, barState, timeText, untilText, wasIn, type Meeting } from "./meetings";
import { PLUGIN, openMeet, showMeetTab, useCalendar } from "./state";

/** The time now, again every 15 s (the countdown). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

/**
 * Above the sidebar's buttons: the meeting going on now (highlighted) or the next one today, and
 * how long until it starts. A click shows today's meetings with Join buttons; during a call in
 * the Meet tab, a click goes to that tab. Nothing when no meeting is left today.
 */
export function MeetingBar() {
  const now = useNow();
  const meetings = useCalendar((s) => s.meetings);
  const inCall = useCalendar((s) => s.inCall);
  const joined = useCalendar((s) => s.joined);
  const callTitle = useCalendar((s) => s.meet?.title);
  const compact = useNavCompact();
  const [open, setOpen] = useState(false);
  const shown = barMeeting(meetings, now);
  if (!shown && !inCall) return null;

  const title = inCall ? (callTitle ?? shown?.meeting.title ?? "Google Meet") : shown!.meeting.title;
  const when = inCall ? "in the call" : shown!.now ? `now · until ${timeText(shown!.meeting.end)}` : untilText(shown!.meeting.start - now);
  // Green: you're in the call. Red: a call has started and you're not in it (yet). Else plain (barState).
  const state = barState(shown, { inCall, joined, now });
  const live = state.live;
  // Only a declined meeting is left to show: struck through and muted, never red.
  const declined = !inCall && !!shown?.meeting.declined;
  const label = `${title} · ${when}${declined ? " · declined" : ""}`;
  // A call you're missing: Join right on the bar (Meet in its tab, Teams/Zoom the usual way).
  const joinUrl = !compact ? (state.join?.url ?? null) : null;
  const join = () => void joinCall(state.join!, shown!.meeting.title);

  const button = (
    <button
      type="button"
      onClick={inCall ? showMeetTab : undefined}
      className={cn(
        // Like the AI activity row above it: no box, the state only in the icon's dot and the time.
        "flex items-center rounded-md text-[13px] font-medium text-foreground/80 hover:bg-foreground/[0.04]",
        compact ? "relative size-9 justify-center" : "w-full gap-2 px-2",
        // With Join on it, the title gets its own row (the time goes under it).
        !compact && (joinUrl ? "items-start py-1 pr-12" : "h-7"),
      )}
      aria-label={compact ? label : undefined}
      data-testid="meeting-bar"
      data-live={live ?? undefined}
      data-declined={declined || undefined}
    >
      <span className={cn("relative flex shrink-0", !compact && "size-4 items-center justify-center", joinUrl && "mt-0.5")}>
        <Video className={cn(compact ? "size-[18px]" : "size-4", "text-muted-foreground")} />
        {live && (
          <span
            className={cn(
              "absolute -right-0.5 -top-0.5 size-[7px] rounded-full ring-2 ring-sidebar",
              live === "call" ? "bg-emerald-500" : "animate-pulse bg-red-500",
            )}
          />
        )}
      </span>
      {!compact && (
        <span className={cn("flex min-w-0 flex-1", joinUrl ? "flex-col items-start" : "items-center gap-2")}>
          <span className={cn("min-w-0 truncate text-left", joinUrl ? "max-w-full leading-5" : "flex-1", declined && "text-muted-foreground line-through")}>{title}</span>
          <span
            className={cn(
              "shrink-0 text-xs font-normal tabular-nums",
              joinUrl && "leading-4",
              live === "call" ? "text-emerald-600 dark:text-emerald-400" : live === "started" ? "text-red-600 dark:text-red-400" : "text-muted-foreground",
            )}
            data-testid="meeting-bar-when"
          >
            {when}
          </span>
        </span>
      )}
    </button>
  );

  // In a call: the bar is a way back to it.
  if (inCall) return compact ? <Tooltip content={label} side="right">{button}</Tooltip> : button;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {compact ? (
        <Tooltip content={label} side="right">
          <PopoverTrigger asChild>{button}</PopoverTrigger>
        </Tooltip>
      ) : (
        <div className="relative">
          <PopoverTrigger asChild>{button}</PopoverTrigger>
          {joinUrl && (
            <Button
              size="sm"
              variant="ghost"
              className="absolute right-1 top-1/2 h-5 -translate-y-1/2 rounded bg-red-500/12 px-1.5 text-[11.5px] font-medium text-red-600 hover:bg-red-500/20 hover:text-red-600 dark:text-red-400 dark:hover:text-red-400"
              onClick={join}
              data-testid="meeting-bar-join"
            >
              Join
            </Button>
          )}
        </div>
      )}
      <PopoverContent side={compact ? "right" : "top"} align="start" className="w-80 p-1" data-testid="meeting-list">
        <TodayList now={now} close={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

/** Today's meetings, with Join for the ones with a Meet link; a click on one shows it in Calendar. */
function TodayList({ now, close }: { now: number; close: () => void }) {
  const meetings = useCalendar((s) => s.meetings);
  const several = new Set(meetings.map((m) => m.email)).size > 1;
  const joined = useCalendar((s) => s.joined);
  const inCall = useCalendar((s) => s.inCall);
  const join = (m: Meeting) => {
    close();
    void joinCall(m.meet ? { url: m.meet, meet: true } : { url: m.call!, meet: false }, m.title);
  };
  const show = (m: Meeting) => {
    close();
    useUI.getState().setView({ kind: "plugin", plugin: PLUGIN, page: "main" });
    if (m.link) void openInCalendar(m.link).catch(showError);
  };
  return (
    <div>
      <div className="flex items-center gap-1.5 px-2 pb-1 pt-1.5 text-xs font-medium text-muted-foreground">
        <CalendarDays className="size-3.5" /> Today
      </div>
      <div className="max-h-80 overflow-y-auto">
        {meetings.map((m) => {
          const done = m.end <= now;
          const going = m.start <= now && now < m.end;
          // Red only for a call you're missing (barState), like the bar; never for one you declined.
          const missing = going && barState({ meeting: m, now: true }, { inCall, joined, now }).live === "started";
          const callUrl = m.meet ?? m.call ?? null;
          return (
            <div
              key={`${m.email}:${m.id}`}
              className={cn(
                "group flex items-center gap-2 rounded-sm px-2 py-1.5",
                missing ? "bg-red-500/10" : going && "bg-foreground/[0.04]",
                (done || m.declined) && "opacity-50",
              )}
              data-testid="meeting-row"
              data-now={going || undefined}
              data-declined={m.declined || undefined}
            >
              <button type="button" onClick={() => show(m)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <span className="w-[86px] shrink-0 text-[11.5px] tabular-nums text-muted-foreground">
                  {timeText(m.start)}–{timeText(m.end)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn("block truncate text-[13px]", m.declined && "line-through")} title={m.declined ? "You declined" : undefined}>
                    {m.title}
                  </span>
                  {several && <span className="block truncate text-[11px] text-muted-foreground">{m.email}</span>}
                </span>
                {m.link && <ExternalLink className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100" />}
              </button>
              {callUrl && !done && (
                <Button size="sm" variant={missing ? "default" : "outline"} className="h-6 px-2 text-xs" onClick={() => join(m)} data-testid="meeting-join">
                  {wasIn(m, joined) ? "Rejoin" : "Join"}
                </Button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** Joins a call: Meet in Forgor's Meet tab, Teams or Zoom the usual way (the browser, or their app). */
function joinCall(call: { url: string; meet: boolean }, title: string) {
  const opened = call.meet ? openMeet(call.url, title) : openLink(call.url);
  return opened.catch((e) => showError(e, "Couldn't open the call"));
}
