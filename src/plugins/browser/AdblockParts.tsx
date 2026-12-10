import { useState } from "react";
import { RefreshCw, Shield, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { ADBLOCK_LISTS } from "@/platform/browser";
import { Setting } from "../ui";
import { openPluginSettings } from "../host";
import { isSiteAllowed, setAdblockList, setAdblockOn, setSiteAllowed, siteOf, updateAdblockNow, useAdblock } from "./adblock";
import { hostOf } from "./address";
import { go, type BrowserTab } from "./state";

/** The address bar's shield: how much was blocked on this page, and blocking off/on for the site. */
export function AdblockButton({ id, tab }: { id: string; tab: BrowserTab }) {
  const settings = useAdblock((s) => s.settings);
  const supported = useAdblock((s) => s.status.supported);
  const [open, setOpen] = useState(false);
  const host = hostOf(tab.url);
  if (!supported || !settings.on || !host || !/^https?:/i.test(tab.url)) return null;
  const allowed = isSiteAllowed(settings, host);
  const blocked = tab.blocked ?? 0;
  const label = allowed ? `Ad blocker off on ${siteOf(host)}` : blocked ? `${blocked} blocked on this page` : "Ad blocker on";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={label}>
        <PopoverTrigger asChild>
          <button type="button" className="flex shrink-0 items-center gap-0.5 rounded p-0.5 text-muted-foreground hover:bg-foreground/[0.06]" aria-label="Ad blocker" data-testid="browser-adblock">
            {allowed ? <ShieldOff className="size-3.5" /> : <Shield className={cn("size-3.5", blocked > 0 && "text-primary")} />}
            {!allowed && blocked > 0 && (
              <span className="min-w-3 text-[10px] font-medium tabular-nums" data-testid="browser-adblock-count">
                {blocked > 99 ? "99+" : blocked}
              </span>
            )}
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-64 p-3 text-[13px]" data-testid="browser-adblock-popover">
        <label className="flex items-center justify-between gap-2">
          <span className="min-w-0">
            <span className="block truncate font-medium">Block ads on {siteOf(host)}</span>
            <span className="block text-xs text-muted-foreground">{allowed ? "Off for this site." : `${blocked} blocked on this page.`}</span>
          </span>
          <Switch
            checked={!allowed}
            onCheckedChange={(v) => {
              setSiteAllowed(host, !v);
              // The page loads again with or without the rules.
              setTimeout(() => go(id, "reload"), 150);
            }}
            aria-label={`Block ads on ${siteOf(host)}`}
            data-testid="browser-adblock-site"
          />
        </label>
        <Button
          size="sm"
          variant="ghost"
          className="mt-2 w-full justify-start"
          onClick={() => {
            setOpen(false);
            openPluginSettings("browser");
          }}
        >
          Ad blocker settings
        </Button>
      </PopoverContent>
    </Popover>
  );
}

const dateTime = (ms: number) => new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The ad blocker's part of the Browser's settings. */
export function AdblockSettings() {
  const { settings, status } = useAdblock();
  if (!status.supported) {
    return (
      <Setting label="Block ads" hint="The ad blocker works on macOS only.">
        <Switch checked={false} disabled aria-label="Block ads" />
      </Setting>
    );
  }
  const state =
    status.state === "updating"
      ? "Updating the filter lists…"
      : status.state === "error"
        ? `Couldn't update: ${status.error ?? "unknown error"}`
        : status.state === "ready"
          ? `${status.rules.toLocaleString()} rules${status.updatedAt ? ` · updated ${dateTime(status.updatedAt)}` : ""}`
          : "";
  return (
    <div className="space-y-3" data-testid="browser-adblock-settings">
      <Setting label="Block ads" hint="AdGuard's filter lists, YouTube's video ads included. Updated every day. Turn it off for one site with the shield in the address bar.">
        <Switch checked={settings.on} onCheckedChange={setAdblockOn} aria-label="Block ads" data-testid="browser-adblock-on" />
      </Setting>
      {settings.on && (
        <>
          <div className="space-y-2 pl-1">
            {ADBLOCK_LISTS.map((l) => (
              <label key={l.id} className="flex items-start gap-2 text-[13px]">
                <input type="checkbox" className="mt-0.5" checked={settings.lists.includes(l.id)} onChange={(e) => setAdblockList(l.id, e.target.checked)} data-testid={`browser-adblock-list-${l.id}`} />
                <span>
                  {l.name}
                  <span className="block text-xs text-muted-foreground">{l.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className={cn(status.state === "error" && "text-destructive")} data-testid="browser-adblock-status">
              {state}
            </span>
            <Button size="sm" variant="ghost" disabled={status.state === "updating"} onClick={updateAdblockNow} data-testid="browser-adblock-update">
              <RefreshCw className={cn("size-3.5", status.state === "updating" && "animate-spin")} />
              Update now
            </Button>
          </div>
          {settings.allowed.length > 0 && (
            <div className="text-xs">
              <div className="mb-1 font-medium text-muted-foreground">Off on these sites</div>
              <div className="flex flex-wrap gap-1">
                {settings.allowed.map((site) => (
                  <button key={site} type="button" className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5 hover:bg-foreground/[0.09]" onClick={() => setSiteAllowed(site, false)} title="Block ads here again">
                    {site} ×
                  </button>
                ))}
              </div>
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Uses AdGuard&apos;s filter lists and code (GPL-3.0,{" "}
            <a className="underline" href="https://github.com/AdguardTeam" target="_blank" rel="noreferrer">
              github.com/AdguardTeam
            </a>
            ).
          </p>
        </>
      )}
    </div>
  );
}
