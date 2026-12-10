import { useState } from "react";
import { AppWindow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TruncatedText } from "@/components/ui/tooltip";
import { hostOf, siteName } from "./address";
import { allowPopups, dismissPopups, openBlockedPopup, useBrowser, type BrowserTab } from "./state";

/**
 * The address bar's "Pop-up blocked" icon, like other browsers': shown once a page opened a
 * window without a click (WebKit blocked it). Open one anyway, or always allow the site.
 */
export function PopupBlockedButton({ id, tab }: { id: string; tab: BrowserTab }) {
  const blocked = useBrowser((s) => s.popups[id]);
  const [open, setOpen] = useState(false);
  // Gone once the tab is on another site (also before its page says so).
  if (!blocked || !blocked.urls.length || blocked.host !== hostOf(tab.url)) return null;
  const site = siteName(tab.url) || blocked.host;
  const label = blocked.urls.length === 1 ? "Pop-up blocked" : `${blocked.urls.length} pop-ups blocked`;
  const addresses = blocked.urls.filter(Boolean);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content="Click to open it or allow pop-ups on this site">
        <PopoverTrigger asChild>
          <button
            // A new one blocked: the chip pops again (a new element restarts the animation).
            key={blocked.urls.length}
            type="button"
            className="flex shrink-0 animate-[popup-blocked_1.4s_ease-out] items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 hover:bg-amber-500/25 motion-reduce:animate-none dark:text-amber-400"
            aria-label={label}
            data-testid="browser-popup-blocked"
          >
            <AppWindow className="size-3.5" />
            <span className="whitespace-nowrap">{label}</span>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent align="end" className="w-72 p-3 text-[13px]" data-testid="browser-popup-popover">
        <div className="font-medium">{label}</div>
        <p className="mb-2 text-xs text-muted-foreground">{site} tried to open {blocked.urls.length === 1 ? "a window" : "windows"} by itself.</p>
        {addresses.length > 0 && (
          <div className="mb-2 flex flex-col">
            {addresses.map((url) => (
              <button
                key={url}
                type="button"
                className="rounded-md px-1.5 py-1 text-left text-xs text-primary hover:bg-foreground/[0.04]"
                onClick={() => {
                  openBlockedPopup(id, url);
                  setOpen(false);
                }}
                data-testid="browser-popup-open"
              >
                <TruncatedText text={url} />
              </button>
            ))}
          </div>
        )}
        <div className="flex flex-col gap-1">
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => {
              allowPopups(id, blocked.host);
              setOpen(false);
            }}
            data-testid="browser-popup-allow"
          >
            Always allow pop-ups on {site}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="justify-start"
            onClick={() => {
              dismissPopups(id);
              setOpen(false);
            }}
            data-testid="browser-popup-dismiss"
          >
            Keep blocking
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
