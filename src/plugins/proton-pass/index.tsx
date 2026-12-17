import protonFavicon from "./favicon.png";
import { KeyRound } from "lucide-react";
import type { Plugin } from "../types";
import { protonStatus, setProtonPasswords } from "@/platform/passwords";
import { ProtonSettings } from "./ProtonSettings";

/**
 * Proton Pass (plugin id `proton-pass`): fills sign-in fields in the Browser's tabs, and in the
 * Slack, Gmail, Calendar, Meet, HubSpot and Keeper tabs, from Proton Pass, like its extension
 * (the popup under a field: src-tauri/src/browser_fill.rs, logins
 * through Proton's command line: passwords.rs), and adds its web app in a panel to the
 * browser's toolbar. Passwords never pass through Forgor's page.
 */
export const protonPassPlugin: Plugin = {
  id: "proton-pass",
  name: "Proton Pass",
  description: "Fills sign-in fields in the Browser's tabs from your Proton Pass logins, like its extension: pick a login in the popup under the field. One-time codes and passkeys too, also in the Slack, Gmail, Calendar, Meet, HubSpot and Keeper tabs. Adds Proton Pass to the browser's toolbar. Needs Proton Pass's command line (pass-cli).",
  version: "1.1.0",
  author: "Forgor",
  icon: KeyRound,
  favicon: protonFavicon,
  builtIn: true,
  requires: ["browser"],
  settings: ProtonSettings,
  start: () => {
    void setProtonPasswords(true);
    return () => void setProtonPasswords(false);
  },
  apps: [
    {
      name: "Proton Pass CLI",
      for: "reading your logins (brew install protonpass/tap/pass-cli)",
      url: "https://proton.me/support/pass-cli",
      check: async () => (await protonStatus()).installed,
    },
  ],
};
