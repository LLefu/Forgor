import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { confirmDialog } from "@/components/ConfirmDialog";
import { showError } from "@/components/Toasts";
import { addKeeperAccount, loadKeeperAccounts, REGIONS, removeKeeperAccount, updateKeeperAccount, useKeeper, type KeeperAccount } from "./accounts";

/** The Keeper plugin's settings: its accounts (name and data center), each signed in in the browser's Keeper panel. */
export function KeeperSettings() {
  const accounts = useKeeper((s) => s.accounts);
  useEffect(() => void loadKeeperAccounts(), []);
  return (
    <div className="space-y-3" data-testid="keeper-settings">
      <p className="text-xs text-muted-foreground">
        Each account opens in the Keeper panel of the browser&apos;s toolbar and signs in there on Keeper&apos;s own page (two-factor and company sign-in included). Accounts keep their sign-ins apart, so your own vault and a client&apos;s
        stay signed in side by side. Pick the data center the account lives in.
      </p>
      <div className="space-y-2">
        {accounts.map((a) => (
          <AccountRow key={a.id} account={a} only={accounts.length === 1} />
        ))}
      </div>
      <Button size="sm" variant="outline" onClick={() => addKeeperAccount(`Keeper ${accounts.length + 1}`, accounts[accounts.length - 1]?.region ?? "us")} data-testid="keeper-add">
        <Plus /> Add account
      </Button>
    </div>
  );
}

function AccountRow({ account, only }: { account: KeeperAccount; only: boolean }) {
  const [name, setName] = useState(account.name);
  useEffect(() => setName(account.name), [account.name]);
  const saveName = () => {
    const next = name.trim();
    if (next && next !== account.name) updateKeeperAccount(account.id, { name: next.slice(0, 60) });
    else setName(account.name);
  };
  return (
    <div className="flex items-center gap-2" data-testid="keeper-account">
      <Input value={name} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} aria-label="Account name" className="h-8 flex-1" />
      <Select value={account.region} onChange={(region) => updateKeeperAccount(account.id, { region })} options={REGIONS} aria-label="Data center" />
      <Button
        size="icon"
        variant="ghost"
        aria-label={only ? "Sign out and forget this account" : "Remove this account"}
        title={only ? "Sign out and forget this account" : "Remove this account"}
        onClick={async () => {
          const ok = await confirmDialog({
            title: `Remove ${account.name}?`,
            message: "Its sign-in and site data in Forgor are deleted. Nothing changes in Keeper itself.",
            confirmLabel: "Remove",
            destructive: true,
          });
          if (ok) await removeKeeperAccount(account.id).catch(showError);
        }}
      >
        <Trash2 />
      </Button>
    </div>
  );
}
