import { useEffect, useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { chooseDialog } from "@/components/ConfirmDialog";
import { openExternal } from "@/platform/os";
import { cn } from "@/lib/utils";
import type { Plugin, PluginAppNeed } from "@/plugins/types";

/** Whether an app a plugin needs is installed (null: still checking); checked again when the window gets focus (back from installing it). */
export function useAppInstalled(need: PluginAppNeed): boolean | null {
  const [installed, setInstalled] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    const check = () =>
      void need
        .check()
        .catch(() => false)
        .then((ok) => alive && setInstalled(ok));
    check();
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      window.removeEventListener("focus", check);
    };
  }, [need]);
  return installed;
}

/** On a plugin card, under "Needs" (like the models). */
export function AppNeedChip({ need }: { need: PluginAppNeed }) {
  const ok = useAppInstalled(need);
  return (
    <span
      className={cn("rounded border px-1.5 py-px", ok !== false ? "border-success/40 text-foreground/80" : "border-destructive/50 bg-destructive/10 text-destructive")}
      title={ok === false ? "Not installed (see the plugin's panel)" : "Installed"}
    >
      {need.name}
    </span>
  );
}

/** In a plugin's panel, under Requires. */
export function AppNeedLine({ need }: { need: PluginAppNeed }) {
  const ok = useAppInstalled(need);
  return (
    <div className="text-[13px]" data-testid="plugin-app-need">
      <div className="flex items-center gap-1.5">
        {need.name}
        {ok ? <CheckCircle2 className="size-3.5 text-success" aria-label="Installed" /> : ok === false && <span className="text-xs text-destructive">· not installed</span>}
      </div>
      {need.for && <p className="text-xs text-muted-foreground">For {need.for}</p>}
      {ok === false && (
        <Button size="sm" variant="outline" className="mt-1.5" onClick={() => void openExternal(need.url)}>
          Get {need.name}
        </Button>
      )}
    </div>
  );
}

/** Just switched on: offers to get the apps it needs that aren't installed. */
export async function offerMissingApps(plugin: Plugin) {
  for (const need of plugin.apps ?? []) {
    if (await need.check().catch(() => true)) continue;
    const choice = await chooseDialog({
      title: `${plugin.name} needs ${need.name}`,
      message: `${need.name} isn't installed on this computer${need.for ? `; it's for ${need.for}` : ""}. Install it and open it once, then ${plugin.name} works.`,
      choices: [{ id: "get", label: `Get ${need.name}` }],
      cancelLabel: "Later",
    });
    if (choice === "get") await openExternal(need.url);
  }
}
