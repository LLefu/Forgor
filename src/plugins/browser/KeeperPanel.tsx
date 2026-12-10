import { useEffect, useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/features/themes/Segmented";
import { hideKeeperView, placeKeeperView, reloadKeeperView, searchKeeperView } from "@/platform/browser";
import { loadKeeperAccounts, useKeeper, type KeeperAccount } from "../keeper/accounts";
import { pluginIcon, usePluginEnabled } from "../host";

const KeeperIcon = pluginIcon("keeper");
import { mainDomain } from "./address";
import { VaultView } from "./VaultView";

/**
 * The Keeper button in the browser's toolbar (while the Keeper plugin is on): Keeper's own web
 * vault in a panel under it (src-tauri/src/keeper_view.rs), one per account with a switch at the
 * top, each keeping its own sign-in. No autofill for Keeper: the person's choice.
 */
export function KeeperButton({ url }: { url: string }) {
  return usePluginEnabled("keeper") ? <KeeperMenu url={url} /> : null;
}

const PICKED = "forgor.keeper.account";

function readPicked(): string | null {
  try {
    return localStorage.getItem(PICKED);
  } catch {
    return null;
  }
}

function KeeperMenu({ url }: { url: string }) {
  const accounts = useKeeper((s) => s.accounts);
  useEffect(() => void loadKeeperAccounts(), []);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState(readPicked);
  const account = accounts.find((a) => a.id === picked) ?? accounts[0];
  // Opened on a site: the vault's search shows its logins.
  const search = (a: KeeperAccount) => {
    const domain = mainDomain(url);
    if (domain) void searchKeeperView(a.id, a.region, domain).catch(() => {});
  };
  const show = (on: boolean) => {
    setOpen(on);
    if (on) search(account);
  };
  const pick = (id: string) => {
    setPicked(id);
    try {
      localStorage.setItem(PICKED, id);
    } catch {
      // only a convenience
    }
    const next = accounts.find((a) => a.id === id);
    if (next) search(next);
  };
  return (
    <Popover open={open} onOpenChange={show}>
      <Tooltip content="Keeper">
        <PopoverTrigger asChild>
          <Button size="icon" variant="ghost" aria-label="Keeper" className="shrink-0" data-testid="browser-keeper">
            <KeeperIcon className="size-4" />
          </Button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        align="end"
        className="flex w-[760px] max-w-[calc(100vw-24px)] flex-col overflow-hidden p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        data-testid="browser-keeper-panel"
      >
        <VaultView
          key={account.id}
          label={`keeper-${account.id}`}
          name="Keeper"
          title={
            accounts.length > 1 ? (
              <div className="min-w-0 overflow-x-auto">
                <Segmented label="Keeper account" value={account.id} onChange={pick} options={accounts.map((a) => ({ value: a.id, label: a.name }))} testId="browser-keeper-accounts" />
              </div>
            ) : undefined
          }
          place={(rect, zoom) => placeKeeperView(account.id, account.region, rect, zoom)}
          hide={() => hideKeeperView(account.id)}
          reload={() => reloadKeeperView(account.id)}
          testId="browser-keeper-view"
          defaultHeight={520}
        />
      </PopoverContent>
    </Popover>
  );
}
