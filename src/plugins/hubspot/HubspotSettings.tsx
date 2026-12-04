import { FolderPlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { showError } from "@/components/Toasts";
import { Setting } from "../ui";
import { accountLabel } from "./scripts";
import { addRoot, removeRoot, setSandbox, useHubspot } from "./state";

/** The Hubspot plugin's settings: the folders its projects are found in, and the sandbox every project shares. */
export function HubspotSettings() {
  const roots = useHubspot((s) => s.roots);
  const count = useHubspot((s) => s.projects.length);
  const sandbox = useHubspot((s) => s.sandbox);
  const accounts = useHubspot((s) => s.globalAccounts);
  return (
    <div className="space-y-5">
      <Setting
        label="Projects folders"
        hint={`Forgor looks in these folders (and the folders directly in them) for HubSpot projects: CMS React projects (hsproject.json) and HubL themes (hs watch / hs upload scripts). ${count === 1 ? "1 project" : `${count} projects`} found.`}
      >
        <div className="space-y-1.5">
          {roots.map((root) => (
            <div key={root} className="flex items-center gap-2 rounded border px-2 py-1 text-xs">
              <span className="min-w-0 flex-1 truncate" title={root}>
                {root}
              </span>
              <Button size="icon-sm" variant="ghost" aria-label={`Stop looking in ${root}`} onClick={() => void removeRoot(root).catch(showError)}>
                <X />
              </Button>
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => void addRoot()}>
            <FolderPlus /> Add folder
          </Button>
        </div>
      </Setting>
      <Setting label="Sandbox account" hint="The Sandbox environment of every project. Accept and Prod are picked per project (right-click the project in the Hubspot page's projects bar).">
        {accounts.length ? (
          <Select
            value={sandbox !== null ? String(sandbox) : ""}
            onChange={(v) => v && void setSandbox(Number(v)).catch(showError)}
            options={[...(sandbox === null ? [{ value: "", label: "Pick an account" }] : []), ...accounts.map((a) => ({ value: String(a.id), label: accountLabel(a) }))]}
            aria-label="Sandbox account"
          />
        ) : (
          <span className="text-xs text-muted-foreground">The HubSpot CLI has no accounts yet (hs account auth).</span>
        )}
      </Setting>
      <Setting
        label="Scripts"
        hint="The buttons run the project's own npm scripts in a terminal you can type in. Watch, upload and deploy to Accept or Prod ask first, and so do scripts that delete files in HubSpot or overwrite your local files. A dev server or watch stops when Forgor quits."
      />
    </div>
  );
}
