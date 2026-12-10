import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Setting } from "../ui";
import { ENGINES, type EngineId } from "./address";
import { setBrowserSetting, useBrowser } from "./state";
import { AdblockSettings } from "./AdblockParts";

/** The Browser plugin's settings: the search engine, and whether web links clicked in Forgor open in it. */
export function BrowserSettings() {
  const settings = useBrowser((s) => s.settings);
  return (
    <div className="space-y-5">
      <Setting label="Search engine" hint="Where words typed in the address bar are searched.">
        <Select<EngineId> value={settings.engine} onChange={(v) => setBrowserSetting("engine", v)} options={ENGINES.map((e) => ({ value: e.id, label: e.name }))} aria-label="Search engine" />
      </Setting>
      <Setting
        label="Open web links in Forgor"
        hint="Links clicked in notes, todos and elsewhere in Forgor open in a browser tab here instead of your default browser. Slack and Gmail links still go to their own tabs. Needs Settings → General → Open links in Forgor."
      >
        <Switch checked={settings.openLinks} onCheckedChange={(v) => setBrowserSetting("openLinks", v)} aria-label="Open web links in Forgor" data-testid="browser-open-links" />
      </Setting>
      <AdblockSettings />
    </div>
  );
}
