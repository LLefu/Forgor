import { X } from "lucide-react";
import { useUI } from "@/app/store";
import { setAppLinkAllowed } from "@/app/appLinks";
import { showError } from "@/components/Toasts";
import { Row } from "./Row";

/** Sites in Slack, Gmail, Calendar… allowed to open another app's links without asking (× = ask again). Hidden while there are none. */
export function AppLinksRow() {
  const allowed = useUI((s) => s.settings.appLinksAllowed);
  const rows = Object.entries(allowed ?? {}).flatMap(([site, schemes]) => schemes.map((scheme) => ({ site, scheme })));
  if (!rows.length) return null;
  return (
    <Row label="Apps sites may open" hint="Pages in Slack, Gmail, Calendar, Meet, T3 Code, Hubspot, Proton Pass and Keeper you let open these apps' links without asking. Browser tabs keep theirs in the address bar's lock.">
      <ul className="flex flex-col gap-1 text-[13px]" data-testid="app-links-allowed">
        {rows.map(({ site, scheme }) => (
          <li key={`${site} ${scheme}`} className="flex items-center justify-between gap-2" data-testid="app-link-allowed">
            <span className="min-w-0 truncate">
              <span className="font-medium">{site}</span> <span className="text-muted-foreground">opens {scheme}: links</span>
            </span>
            <button
              type="button"
              className="rounded p-0.5 text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
              aria-label={`Ask again before ${site} opens ${scheme} links`}
              onClick={() => void setAppLinkAllowed(site, scheme, false).catch((e) => showError(e, "Couldn't change it"))}
              data-testid="app-link-forget"
            >
              <X className="size-3.5" />
            </button>
          </li>
        ))}
      </ul>
    </Row>
  );
}
