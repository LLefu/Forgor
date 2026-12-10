import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { showError, showNotice } from "@/components/Toasts";
import { browserOwnStore } from "@/platform/browser";
import { clearData, closeClearData, useBrowser } from "./state";

type Range = "hour" | "day" | "week" | "month" | "all";

const RANGES: { value: Range; label: string }[] = [
  { value: "hour", label: "Last hour" },
  { value: "day", label: "Last 24 hours" },
  { value: "week", label: "Last 7 days" },
  { value: "month", label: "Last 4 weeks" },
  { value: "all", label: "All time" },
];

const HOUR = 3_600_000;
const SPAN: Record<Range, number> = { hour: HOUR, day: 24 * HOUR, week: 7 * 24 * HOUR, month: 28 * 24 * HOUR, all: 0 };

/**
 * Clear browsing data (⇧⌘⌫, the toolbar menu): history, cookies and site data,
 * cached files, over a time range. Cookies only go from the browser tabs' own
 * store (macOS 14+): before that they share Slack's, Gmail's… and aren't offered.
 * Mounted once (the plugin's `hosts`).
 */
export function ClearDataDialog() {
  const open = useBrowser((s) => s.clearOpen);
  return (
    <Dialog open={open} onOpenChange={(o) => !o && closeClearData()}>
      {open && (
        <DialogContent title="Clear browsing data" className="w-[420px]" data-testid="browser-clear-dialog">
          <Form />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Form() {
  const [range, setRange] = useState<Range>("hour");
  const [history, setHistory] = useState(true);
  const [cookies, setCookies] = useState(true);
  const [cache, setCache] = useState(true);
  const [own, setOwn] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void browserOwnStore()
      .then(setOwn)
      .catch(() => setOwn(false));
  }, []);
  const siteData = own === true;
  const picked = history || (siteData && (cookies || cache));
  const clear = async () => {
    setBusy(true);
    try {
      await clearData(range === "all" ? 0 : Date.now() - SPAN[range], { history, cookies: siteData && cookies, cache: siteData && cache });
      closeClearData();
      showNotice("Browsing data cleared", RANGES.find((r) => r.value === range)!.label);
    } catch (e) {
      showError(e, "Couldn't clear browsing data");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-4 text-[13px]">
      <label className="flex items-center justify-between gap-3">
        <span>Time range</span>
        <Select value={range} onChange={setRange} options={RANGES} aria-label="Time range" data-testid="browser-clear-range" />
      </label>
      <div className="flex flex-col gap-2.5">
        <Option checked={history} onChange={setHistory} label="Browsing history" detail="Pages visited in Forgor's browser (also the new tab page's tiles)." testId="browser-clear-history" />
        <Option checked={siteData && cookies} disabled={!siteData} onChange={setCookies} label="Cookies and other site data" detail="Signs you out of most sites. Slack, Gmail, Calendar and HubSpot tabs keep theirs." testId="browser-clear-cookies" />
        <Option checked={siteData && cache} disabled={!siteData} onChange={setCache} label="Cached images and files" detail="Sites load a little slower the next time." testId="browser-clear-cache" />
        {own === false && <p className="text-xs text-muted-foreground">Cookies and cache can only be cleared on macOS 14 or newer: before that, browser tabs share them with the Slack, Gmail, Calendar and HubSpot tabs.</p>}
      </div>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={closeClearData}>
          Cancel
        </Button>
        <Button onClick={() => void clear()} disabled={!picked || busy} data-testid="browser-clear-confirm">
          {busy ? "Clearing…" : "Clear data"}
        </Button>
      </div>
    </div>
  );
}

function Option({ checked, onChange, label, detail, disabled, testId }: { checked: boolean; onChange: (v: boolean) => void; label: string; detail: string; disabled?: boolean; testId: string }) {
  return (
    <label className={disabled ? "flex items-start gap-2.5 opacity-50" : "flex cursor-pointer items-start gap-2.5"}>
      <input type="checkbox" className="mt-0.5 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  );
}
