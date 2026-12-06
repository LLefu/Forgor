import { createContext, forwardRef, useContext, useState } from "react";
import { Check, Flag, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import type { TokenMap } from "@/lib/builtinThemes";
import type { ThemeToken } from "@/lib/themeTokens";
import { tokenStyle } from "./catalog";

/** What each token is called in the editor, and what it colors. */
export const TOKEN_LABELS: Record<ThemeToken, string> = {
  background: "Background",
  foreground: "Text",
  sidebar: "Sidebar",
  muted: "Muted surface",
  "muted-foreground": "Secondary text",
  border: "Borders",
  input: "Input borders",
  ring: "Focus ring",
  accent: "Selection",
  "accent-foreground": "Selection text",
  primary: "Highlight",
  "primary-foreground": "Text on highlight",
  destructive: "Danger",
  success: "Success",
  warning: "Warning",
  popover: "Menus & popovers",
  p1: "Priority 1",
  p2: "Priority 2",
  p3: "Priority 3",
  p4: "Priority 4",
};

export const TOKEN_GROUPS: { label: string; tokens: ThemeToken[] }[] = [
  { label: "Surfaces", tokens: ["background", "sidebar", "popover", "muted"] },
  { label: "Text", tokens: ["foreground", "muted-foreground"] },
  { label: "Highlight", tokens: ["primary", "primary-foreground", "accent", "accent-foreground"] },
  { label: "Lines", tokens: ["border", "input", "ring"] },
  { label: "Status", tokens: ["destructive", "success", "warning"] },
  { label: "Priorities", tokens: ["p1", "p2", "p3", "p4"] },
];

// ---------------------------------------------------------------- card preview

/** A tiny, text-free sketch of Forgor in a theme's colors, for the theme cards. */
export function MiniPreview({ tokens, mode, className }: { tokens: TokenMap; mode: "light" | "dark"; className?: string }) {
  const bar = "h-1 rounded-full";
  return (
    <div
      style={tokenStyle(tokens, mode)}
      className={cn("flex aspect-[16/10] w-full overflow-hidden rounded-[3px] border bg-background", className)}
      aria-hidden
    >
      <div className="flex w-[32%] flex-col gap-1 border-r bg-sidebar p-1.5">
        <div className={cn(bar, "mb-0.5 h-1.5 w-1/2 bg-foreground/80")} />
        <div className="rounded-[2px] bg-accent px-1 py-[3px]">
          <div className={cn(bar, "w-3/4 bg-accent-foreground")} />
        </div>
        <div className={cn(bar, "mx-1 w-2/3 bg-muted-foreground/50")} />
        <div className={cn(bar, "mx-1 w-1/2 bg-muted-foreground/50")} />
        <div className={cn(bar, "mx-1 w-3/5 bg-muted-foreground/50")} />
      </div>
      <div className="relative flex flex-1 flex-col gap-1.5 p-2">
        <div className={cn(bar, "h-1.5 w-1/2 bg-foreground")} />
        <div className={cn(bar, "w-full bg-muted-foreground/45")} />
        <div className={cn(bar, "w-4/5 bg-muted-foreground/45")} />
        <div className="flex items-center gap-1">
          <div className="size-1.5 rounded-full bg-p1" />
          <div className={cn(bar, "w-2/5 bg-foreground/70")} />
        </div>
        <div className="flex items-center gap-1">
          <div className="size-1.5 rounded-full bg-p3" />
          <div className={cn(bar, "w-1/3 bg-foreground/70")} />
        </div>
        <div className="mt-auto flex items-center gap-1">
          <div className="h-2.5 w-7 rounded-[2px] bg-primary" />
          <div className="h-2.5 w-5 rounded-[2px] border bg-muted" />
        </div>
        <div className="absolute bottom-1.5 right-1.5 w-[34%] space-y-1 rounded-[2px] border bg-popover p-1 shadow-sm">
          <div className={cn(bar, "w-3/4 bg-foreground/60")} />
          <div className={cn(bar, "w-1/2 bg-destructive")} />
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- editor preview

interface PickState {
  selected: ThemeToken;
  hovered: ThemeToken | null;
  setHovered: (t: ThemeToken | null) => void;
  pick: (t: ThemeToken) => void;
}
const PickContext = createContext<PickState | null>(null);

const OUTLINE = "#0ea5e9";

/** A part of the preview that stands for one token: hover outlines it, a click picks it (innermost wins). */
function Part({ t, className, children, title }: { t: ThemeToken; className?: string; children?: React.ReactNode; title?: string }) {
  const ctx = useContext(PickContext)!;
  const selected = ctx.selected === t;
  const hovered = ctx.hovered === t;
  return (
    <div
      data-token={t}
      title={title}
      className={cn("cursor-pointer", className)}
      style={
        selected
          ? { outline: `2px solid ${OUTLINE}`, outlineOffset: 1, boxShadow: `0 0 0 5px ${OUTLINE}33` }
          : hovered
            ? { outline: `2px dashed ${OUTLINE}`, outlineOffset: 1 }
            : undefined
      }
      onPointerOver={(e) => {
        e.stopPropagation();
        ctx.setHovered(t);
      }}
      onClick={(e) => {
        e.stopPropagation();
        ctx.pick(t);
      }}
    >
      {children}
    </div>
  );
}

/** Text that stands for a text token, inline. */
function Text({ t, className, children }: { t: ThemeToken; className?: string; children: React.ReactNode }) {
  return (
    <Part t={t} className={cn("inline-block rounded-[2px]", className)}>
      {children}
    </Part>
  );
}

/**
 * A small Forgor window in the draft's colors where every part can be clicked
 * to pick the token that colors it (the theme editor).
 */
export const EditablePreview = forwardRef<
  HTMLDivElement,
  { tokens: TokenMap; mode: "light" | "dark"; selected: ThemeToken; onPick: (t: ThemeToken) => void }
>(function EditablePreview({ tokens, mode, selected, onPick }, ref) {
  const [hovered, setHovered] = useState<ThemeToken | null>(null);
  return (
    <PickContext.Provider value={{ selected, hovered, setHovered, pick: onPick }}>
      <div className="relative" onPointerLeave={() => setHovered(null)}>
        <div ref={ref} style={tokenStyle(tokens, mode)} className="overflow-hidden rounded border text-[12px] text-foreground" data-testid="theme-editor-preview">
          <Part t="background" className="flex h-[400px] bg-background">
            {/* Sidebar */}
            <Part t="sidebar" className="relative flex w-[150px] shrink-0 flex-col gap-0.5 bg-sidebar p-2">
              <div className="mb-2 px-1.5 pt-0.5">
                <Text t="foreground" className="text-[13px] font-semibold">
                  Forgor
                </Text>
              </div>
              <Part t="accent" className="flex items-center rounded-sm bg-accent px-1.5 py-1">
                <Text t="accent-foreground" className="font-medium text-accent-foreground">
                  Overview
                </Text>
              </Part>
              {["Todos", "Search", "Plugins"].map((n) => (
                <div key={n} className="px-1.5 py-1">
                  <Text t="muted-foreground" className="text-muted-foreground">
                    {n}
                  </Text>
                </div>
              ))}
              <div className="mt-3 px-1.5 pb-1">
                <Text t="muted-foreground" className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Notes
                </Text>
              </div>
              {["Acme", "Weekly plan", "Ideas"].map((n) => (
                <div key={n} className="px-1.5 py-1">
                  <Text t="foreground">{n}</Text>
                </div>
              ))}
              {/* The sidebar's edge, wide enough to click */}
              <Part t="border" title="Borders" className="absolute inset-y-0 -right-[3px] z-10 flex w-[7px] justify-center">
                <div className="h-full w-px bg-border" />
              </Part>
            </Part>

            {/* Page */}
            <div className="relative flex min-w-0 flex-1 flex-col">
              <div className="flex items-center gap-2 px-5 pb-2 pt-4">
                <Text t="foreground" className="text-[17px] font-semibold">
                  Weekly plan
                </Text>
                <Part t="muted" className="rounded-sm bg-muted px-1.5 py-0.5">
                  <Text t="muted-foreground" className="text-[11px] text-muted-foreground">
                    Acme
                  </Text>
                </Part>
              </div>
              <div className="px-5">
                <Text t="foreground" className="leading-relaxed">
                  Ship the new themes, then plan the release.
                </Text>
                <div>
                  <Text t="muted-foreground" className="text-[11px] text-muted-foreground">
                    Edited 2 minutes ago
                  </Text>
                </div>
              </div>

              <Part t="border" title="Borders" className="mx-5 my-2.5 py-[3px]">
                <div className="h-px bg-border" />
              </Part>

              <div className="space-y-1.5 px-5">
                {(
                  [
                    ["p1", "Fix the login bug", true],
                    ["p2", "Review Joa's pull request", false],
                    ["p3", "Write the changelog", false],
                    ["p4", "Tidy the backlog", false],
                  ] as const
                ).map(([p, label, done]) => (
                  <div key={p} className="flex items-center gap-2">
                    <Part
                      t={done ? "primary" : "input"}
                      className={cn("flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border", done ? "border-primary bg-primary" : "border-input")}
                    >
                      {done && <Check className="size-2.5 text-primary-foreground" strokeWidth={3} />}
                    </Part>
                    <Text t={done ? "muted-foreground" : "foreground"} className={cn(done && "text-muted-foreground line-through")}>
                      {label}
                    </Text>
                    <Part t={p} title={TOKEN_LABELS[p]} className="ml-auto rounded-[2px] p-0.5">
                      <Flag className="size-3" style={{ color: `var(--${p})`, fill: `var(--${p})` }} />
                    </Part>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex items-center gap-2 px-5">
                <Part t="input" className="flex h-7 w-36 items-center gap-1.5 rounded-sm border border-input px-2">
                  <Search className="size-3 text-muted-foreground" />
                  <Text t="muted-foreground" className="text-muted-foreground">
                    Search…
                  </Text>
                </Part>
                <Part t="ring" className="flex h-7 w-28 items-center rounded-sm border border-ring px-2 ring-2 ring-ring/30">
                  <Text t="foreground">Typing|</Text>
                </Part>
              </div>

              <div className="mt-3 flex items-center gap-2 px-5">
                <Part t="primary" className="flex h-7 items-center rounded-sm bg-primary px-3">
                  <Text t="primary-foreground" className="font-medium text-primary-foreground">
                    Save
                  </Text>
                </Part>
                <div className="flex h-7 items-center rounded-sm border px-3">
                  <Text t="foreground">Cancel</Text>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-3 px-5 text-[11px] font-medium">
                <Text t="destructive" className="text-destructive">
                  ● Overdue
                </Text>
                <Text t="warning" className="text-warning">
                  ● Due soon
                </Text>
                <Text t="success" className="text-success">
                  ● Done
                </Text>
              </div>

              {/* A menu, as it floats over the page */}
              <Part t="popover" className="absolute right-4 top-14 w-36 rounded border bg-popover p-1 shadow-lg">
                {["Rename", "Move to…"].map((n) => (
                  <div key={n} className="rounded-sm px-2 py-1">
                    <Text t="foreground">{n}</Text>
                  </div>
                ))}
                <div className="rounded-sm px-2 py-1">
                  <Text t="destructive" className="text-destructive">
                    Delete
                  </Text>
                </div>
              </Part>
            </div>
          </Part>
        </div>
        {hovered && (
          <div className="pointer-events-none absolute bottom-2 left-2 rounded-sm bg-black/75 px-1.5 py-0.5 text-[11px] text-white" data-testid="theme-editor-hover">
            {TOKEN_LABELS[hovered]}
          </div>
        )}
      </div>
    </PickContext.Provider>
  );
});
