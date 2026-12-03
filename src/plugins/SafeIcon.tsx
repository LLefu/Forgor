import { Puzzle } from "lucide-react";
import { useUI } from "@/app/store";
import { cn } from "@/lib/utils";
import type { Plugin } from "./types";
import { PluginBoundary } from "./Boundary";

type IconPlugin = Pick<Plugin, "id" | "name" | "icon" | "builtIn" | "favicon">;

/**
 * A plugin's icon, drawn by the app (sidebar, tabs, cards, panel): its own
 * logo (`favicon`) when Settings → Appearance → Plugin icons says "Original"
 * and it has one, else its Forgor-style icon. A plugin whose icon throws gets
 * the puzzle piece and is switched off, instead of taking the screen down.
 */
export function SafeIcon({ plugin, className }: { plugin: IconPlugin; className?: string }) {
  const original = useUI((s) => s.settings.pluginIcons === "original");
  if (original && plugin.favicon) {
    return <img src={plugin.favicon} alt="" draggable={false} className={cn("size-4 shrink-0 rounded-[3px] object-contain", className)} data-testid="plugin-favicon" />;
  }
  const Icon = plugin.icon;
  return (
    <PluginBoundary id={plugin.builtIn ? undefined : plugin.id} plugin={plugin.name} quiet fallback={<Puzzle className={className} />}>
      <Icon className={className} />
    </PluginBoundary>
  );
}
