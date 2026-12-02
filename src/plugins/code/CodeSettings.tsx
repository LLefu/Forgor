import { Switch } from "@/components/ui/switch";
import { useUI } from "@/app/store";

/** The T3 Code plugin's settings. */
export function CodeSettings() {
  const on = useUI((s) => s.settings.codeMatchTheme);
  const update = useUI((s) => s.updateSetting);
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <div className="text-[13px] font-medium">Match Forgor&apos;s theme</div>
        <p className="mt-0.5 text-xs text-muted-foreground">
          T3 Code takes Forgor&apos;s colors and light or dark mode, and follows along when you change them. Switch it off to use T3 Code&apos;s own theme again.
        </p>
      </div>
      <Switch checked={on} onCheckedChange={(v) => void update("codeMatchTheme", v)} aria-label="Match Forgor's theme" data-testid="code-match-theme" />
    </div>
  );
}
