import { useQuery } from "@tanstack/react-query";
import { AudioLines, Users } from "lucide-react";
import { useUI } from "@/app/store";
import { NavItem } from "@/components/NavItem";
import { Button } from "@/components/ui/button";
import { getMeetingByNote, hasSpeakers } from "@/data/meetings";
import { isMeetingsPath } from "@/lib/paths";
import { formatTimestamp } from "@/lib/meetingNote";
import type { NoteHeaderProps, Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { startMeetings, toggleRecording, useMeetingsStore } from "./state";
import { MeetingsPage } from "./MeetingsPage";
import { MeetingsSettings } from "./MeetingsSettings";
import { NameRecordingDialogHost } from "./NameRecordingDialog";
import { SpeakersDialogHost } from "./SpeakersDialog";
import { useElapsed } from "./RecordButton";

/** Record meetings (mic + computer sound), transcribe and summarize them on this computer. */
export const meetingsPlugin: Plugin = {
  id: "meetings",
  name: "Meeting recordings",
  description: "Record meetings and get a transcript and summary in a note, made on this computer: nothing is uploaded.",
  version: "1.0.3",
  author: "Forgor",
  icon: AudioLines,
  builtIn: true,
  models: [
    { id: "speech", for: "recording and the transcript" },
    { id: "speakers", optional: true, for: "telling the other participants apart" },
    { id: "language", optional: true, for: "the summary and action items" },
  ],
  settings: MeetingsSettings,
  sidebar: MeetingsNavItem,
  pages: { list: { useTab: () => ({ label: "Meetings", icon: AudioLines }), component: () => <MeetingsPage /> } },
  noteHeader: { breadcrumb: UnassignedBreadcrumb, actions: SpeakersButton },
  hosts: [NameRecordingDialogHost, SpeakersDialogHost],
  start: startMeetings,
  disableBlocked: () => (useMeetingsStore.getState().current ? "Stop the recording first." : null),
  shortcuts: [{ id: "record", label: "Start or stop recording", keys: ["Mod+Shift+R"], run: toggleRecording }],
};

/** "Meetings", with a red dot and the running time while recording. */
function MeetingsNavItem() {
  const startedAt = useMeetingsStore((s) => s.current?.startedAt ?? null);
  const elapsed = useElapsed(startedAt);
  return (
    <NavItem
      icon={pluginIcon("meetings")}
      label="Meetings"
      target={pluginView("meetings", "list")}
      testId="nav-meetings"
      badge={
        elapsed !== null && (
          <span className="flex items-center gap-1 text-xs tabular-nums text-destructive" data-testid="recording-indicator">
            <span className="size-2 animate-pulse rounded-full bg-destructive" /> {formatTimestamp(elapsed)}
          </span>
        )
      }
    />
  );
}

/** Recordings without a folder live in a hidden folder: say so where the folder path would be. */
function UnassignedBreadcrumb({ note }: NoteHeaderProps) {
  if (!isMeetingsPath(note.path)) return null;
  return (
    <button className="flex items-center gap-1 hover:text-foreground" onClick={() => useUI.getState().setView(pluginView("meetings", "list"))}>
      <AudioLines className="size-3.5" /> Meetings (unassigned)
    </button>
  );
}

function SpeakersButton({ note }: NoteHeaderProps) {
  const { data: meeting } = useQuery({ queryKey: ["meetingByNote", note.id], queryFn: () => getMeetingByNote(note.id) });
  if (!meeting || !hasSpeakers(meeting)) return null;
  return (
    <Button variant="ghost" size="sm" onClick={() => useMeetingsStore.getState().setSpeakersOf(meeting.id)} data-testid="note-speakers">
      <Users /> Speakers
    </Button>
  );
}
