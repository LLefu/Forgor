import { cn } from "@/lib/utils";
import * as React from "react";
import { Tooltip as T } from "radix-ui";
import { usePortalContainer } from "./popover";

/** Always dark (also in dark mode, where a light tooltip glared), with a faint ring to lift it off dark pages. */
const TOOLTIP = "z-50 max-w-xs rounded-md bg-[#1f2023] px-2 py-1 text-xs text-[#e6e6e9] shadow-[0_0_0_1px_rgb(255_255_255/0.06),0_4px_12px_rgb(0_0_0/0.25)]";

/**
 * Tooltips close when the pointer leaves their trigger. Radix's "hoverable content" tracks the pointer
 * with a listener on the global `document`, which is the main window's: in a window of its own the
 * tooltip then never closed, and a tooltip over a child webview (macOS) kept it a frozen picture.
 */
export function TooltipProvider(props: React.ComponentProps<typeof T.Provider>) {
  return <T.Provider disableHoverableContent {...props} />;
}

export function Tooltip({ content, children, side }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "right" | "bottom" | "left" }) {
  return (
    <T.Root delayDuration={400}>
      <TooltipPortalled content={content} side={side}>
        {children}
      </TooltipPortalled>
    </T.Root>
  );
}

function TooltipPortalled({ content, children, side }: { content: React.ReactNode; children: React.ReactNode; side?: "top" | "right" | "bottom" | "left" }) {
  const container = usePortalContainer();
  return (
    <>
      <T.Trigger asChild>{children}</T.Trigger>
      <T.Portal container={container}>
        <T.Content
          sideOffset={4}
          side={side}
          className={TOOLTIP}
        >
          {content}
        </T.Content>
      </T.Portal>
    </>
  );
}

/** One line of text, cut off with "…" where it doesn't fit; hovering it then shows the whole text. */
export function TruncatedText({ text, className, testId }: { text: string; className?: string; testId?: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  const [open, setOpen] = React.useState(false);
  const container = usePortalContainer();
  const cutOff = () => !!ref.current && ref.current.scrollWidth > ref.current.clientWidth + 1;
  return (
    <T.Root delayDuration={400} open={open} onOpenChange={(o) => setOpen(o && cutOff())}>
      <T.Trigger asChild>
        <div ref={ref} className={`truncate ${className ?? ""}`} data-testid={testId}>
          {text}
        </div>
      </T.Trigger>
      <T.Portal container={container}>
        <T.Content
          side="bottom"
          align="start"
          sideOffset={4}
          className={cn(TOOLTIP, "max-w-sm whitespace-pre-wrap break-words")}
          data-testid="full-text"
        >
          {text}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
