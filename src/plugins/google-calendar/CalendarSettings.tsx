import { useState } from "react";
import { Switch } from "@/components/ui/switch";
import { useUI } from "@/app/store";
import { AlertTriangle, CheckCircle2, KeyRound, Loader2 } from "lucide-react";
import { Setting } from "../ui";
import { Button } from "@/components/ui/button";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { connectGoogle, disconnectGoogle, useGoogle } from "@/app/google";
import { isTauri } from "@/platform/env";
import { readableServiceError } from "@/lib/serviceError";
import { Select } from "@/components/ui/select";
import { isNotificationOn } from "@/app/notifications";
import { REMIND_CHOICES, remindLabel, type RemindBefore } from "./meetings";
import { PLUGIN, REMINDER, recheckAllow, setRemind, useCalendar } from "./state";

function Remind() {
  const remind = useCalendar((s) => s.remind);
  // Re-read when notifications are switched on or off (the kind's switch on the plugin's card, or Settings).
  useUI((s) => s.settings.notificationsMuted);
  useUI((s) => s.settings.notificationsEnabled);
  const off = !isNotificationOn(PLUGIN, REMINDER);
  return (
    <Setting
      label="Remind me"
      hint={`A notification before each meeting you're going to today (not declined ones), with Join when Forgor is in front.${off && remind !== "off" ? " Meeting reminders are switched off under Notifications." : ""}`}
    >
      <Select
        value={String(remind)}
        onChange={(v) => void setRemind((v === "off" ? "off" : Number(v)) as RemindBefore).catch((e) => showError(e, "Couldn't save"))}
        options={REMIND_CHOICES.map((r) => ({ value: String(r), label: remindLabel(r) }))}
        aria-label="Remind me"
        data-testid="calendar-remind"
      />
    </Setting>
  );
}

function MatchTheme() {
  const on = useUI((s) => s.settings.calendarMatchTheme);
  const update = useUI((s) => s.updateSetting);
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <div className="text-[13px] font-medium">Match Forgor&apos;s theme</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Calendar follows Forgor&apos;s light or dark mode and takes its background color. Only inside Forgor: Calendar on other devices keeps its own setting.
        </p>
      </div>
      <Switch checked={on} onCheckedChange={(v) => void update("calendarMatchTheme", v)} aria-label="Match Forgor's theme" data-testid="calendar-match-theme" />
    </div>
  );
}

/** The Google accounts (the same ones as Gmail Forgor's), and which still have to allow their calendar. */
export function CalendarSettings() {
  const accounts = useGoogle((s) => s.accounts);
  const needsAllow = useCalendar((s) => s.needsAllow);
  const problems = useCalendar((s) => s.problems);
  const [busy, setBusy] = useState<string | null>(null);
  const connect = async (hint?: string) => {
    setBusy(hint ?? "new");
    try {
      await connectGoogle(hint);
      await recheckAllow();
    } catch (e) {
      showError(e, "Couldn't connect Google");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-5">
      <Setting
        label={accounts.length > 1 ? "Accounts" : "Account"}
        hint={`For the meeting bar, Forgor reads today's meetings through Google (read-only): times, titles and Meet links. The same Google accounts as Gmail Forgor's: one added or disconnected here is in both. Google Calendar's own tab signs in on its own.${isTauri() ? "" : " (The browser build uses a demo calendar.)"}`}
      >
        <div className="divide-y rounded border" data-testid="calendar-accounts">
          {accounts.map((email) => {
            const allow = needsAllow.includes(email);
            const problem = problems[email] && readableServiceError(problems[email], "Google Calendar", { log: false });
            return (
              <div key={email} className="flex items-center gap-2 px-3 py-2" data-testid="calendar-account-row">
                {allow || problem ? <AlertTriangle className="size-4 shrink-0 text-warning" /> : <CheckCircle2 className="size-4 shrink-0 text-success" />}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">{email}</div>
                  {allow && <div className="text-xs text-muted-foreground">Forgor may not read this calendar yet.</div>}
                  {!allow && problem && <div className="truncate text-xs text-muted-foreground">{problem}</div>}
                </div>
                {allow && (
                  <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void connect(email)} data-testid="calendar-allow">
                    {busy === email ? <Loader2 className="animate-spin" /> : <KeyRound />} Allow in Google
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    const ok = await confirmDialog({
                      title: `Disconnect ${email}?`,
                      message: "Forgor forgets this account's sign-in, for Google Calendar and Gmail Forgor both: its meetings leave the meeting bar and its mail leaves your items. The Calendar and Gmail tabs stay signed in.",
                      confirmLabel: "Disconnect",
                    });
                    if (ok) await disconnectGoogle(email).catch((e) => showError(e, "Couldn't disconnect"));
                  }}
                >
                  Disconnect
                </Button>
              </div>
            );
          })}
          <div className="flex items-center gap-2 px-3 py-2">
            <span className="flex-1 text-sm text-muted-foreground">{accounts.length ? "" : "Not connected"}</span>
            <Button size="sm" variant={accounts.length ? "outline" : "default"} disabled={!!busy} onClick={() => void connect()} data-testid="calendar-add-account">
              {busy === "new" ? <Loader2 className="animate-spin" /> : <KeyRound />} {accounts.length ? "Add account" : "Connect account"}
            </Button>
          </div>
        </div>
      </Setting>
      <Remind />
      <MatchTheme />
      <Setting label="Meeting bar" hint="Above the sidebar's buttons: your next meeting today and how long until it starts, highlighted while one is going on. Click it for today's meetings, with Join for those with a Google Meet link. Calls open in a Meet tab, which is highlighted while you're in the call; closing that tab leaves the call." />
    </div>
  );
}
