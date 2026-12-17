import codeFavicon from "./favicon.png";
import { SquareCode } from "lucide-react";
import { NavItem } from "@/components/NavItem";
import { Tooltip } from "@/components/ui/tooltip";
import type { Plugin } from "../types";
import { pluginIcon, pluginView } from "../host";
import { CodePage } from "./CodePage";
import { runShortcutById } from "@/app/shortcuts";
import { codeStatus, onCodeShortcut } from "@/platform/codeView";
import { startAgentWatch, useAgentCounts, useCodeWorkSubject } from "./agents";
import { startThemeSync } from "./theme";
import { startMemoryWatch } from "./memory";
import { CodeSettings } from "./CodeSettings";

/**
 * T3 Code (plugin id `code`): T3 Code (https://t3.codes, a local app for coding agents) inside
 * Forgor. Its UI runs in a separate webview laid over the page (see
 * src-tauri/src/code_view.rs for why that is safe); Forgor starts its server
 * when it isn't running and pairs the webview with it, and lists working
 * agents in the AI activity list (agents.ts), keeps T3 in Forgor's theme (theme.ts), and reloads its
 * page when it grew heavy (memory.ts).
 */
/** Working agents as a count; agents waiting for an approval or answer as a pulsing badge. */
function CodeNavItem() {
  const { working, needsYou } = useAgentCounts();
  return (
    <NavItem
      icon={pluginIcon("code")}
      label="T3 Code"
      target={pluginView("code", "main")}
      testId="nav-code"
      count={working}
      badge={
        needsYou > 0 && (
          <Tooltip content={needsYou === 1 ? "An agent needs you" : `${needsYou} agents need you`}>
            <span className="flex h-4 min-w-4 animate-pulse items-center justify-center gap-0.5 rounded-full bg-amber-500 px-1 text-[10px] font-semibold text-white tabular-nums" data-testid="code-needs-you">
              !{needsYou > 1 ? needsYou : ""}
            </span>
          </Tooltip>
        )
      }
    />
  );
}

export const codePlugin: Plugin = {
  id: "code",
  name: "T3 Code",
  description: "Your coding agents (Claude Code, Codex…) inside Forgor, through T3 Code. Needs T3 Code installed on this computer.",
  version: "1.5.0",
  author: "Forgor",
  icon: SquareCode,
  favicon: codeFavicon,
  builtIn: true,
  sidebar: () => <CodeNavItem />,
  settings: CodeSettings,
  pages: {
    main: {
      useTab: () => ({ label: "T3 Code", icon: SquareCode }),
      // Opened with a thread id as param: shows that thread.
      component: ({ param }) => <CodePage thread={param} />,
      useWorkSubject: useCodeWorkSubject,
    },
  },
  start: () => {
    const stopWatch = startAgentWatch();
    const stopTheme = startThemeSync();
    // T3's page grows over days: a chip in the Code bar, and a reload while nobody looks (memory.ts).
    const stopMemory = startMemoryWatch();
    // The Forgor shortcuts T3 doesn't use, pressed inside its page (Ctrl+Tab…).
    let stopKeys: (() => void) | null = null;
    let stopped = false;
    void onCodeShortcut((id) => void runShortcutById(id)).then((un) => (stopped ? un() : (stopKeys = un)));
    return () => {
      stopped = true;
      stopWatch();
      stopTheme();
      stopMemory();
      stopKeys?.();
    };
  },
  apps: [
    {
      name: "T3 Code",
      for: "the chats with your coding agents (free, from t3.codes)",
      url: "https://t3.codes",
      check: async () => {
        const s = await codeStatus({ light: true });
        return s.installed || s.running;
      },
    },
  ],
};
