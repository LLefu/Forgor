import { Switch } from "@/components/ui/switch";
import { useUI } from "@/app/store";
import { SlackTodoSettings } from "./SlackTodos";

/** The Slack Forgor plugin's settings. */
export function SlackSettings() {
  const on = useUI((s) => s.settings.slackMatchTheme);
  const update = useUI((s) => s.updateSetting);
  return (
    <div className="space-y-5">
    <div className="flex items-start justify-between gap-4">
      <div>
        <div className="text-[13px] font-medium">Match Forgor&apos;s theme</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Slack takes Forgor&apos;s colors and light or dark mode, and follows along when you change them. Only inside Forgor: your Slack theme on other devices stays as it is. Switch it off to see Slack&apos;s own theme again.
        </p>
      </div>
      <Switch checked={on} onCheckedChange={(v) => void update("slackMatchTheme", v)} aria-label="Match Forgor's theme" data-testid="slack-match-theme" />
    </div>
    <SlackTodoSettings />
    </div>
  );
}
