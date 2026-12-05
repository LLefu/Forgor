import * as React from "react";
import { Tooltip as T } from "radix-ui";
import { usePortalContainer } from "./popover";

export const TooltipProvider = T.Provider;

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
          className="z-50 max-w-xs rounded-sm bg-foreground px-2 py-1 text-xs text-background shadow"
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
          className="z-50 max-w-sm rounded-sm bg-foreground px-2 py-1 text-xs whitespace-pre-wrap break-words text-background shadow"
          data-testid="full-text"
        >
          {text}
        </T.Content>
      </T.Portal>
    </T.Root>
  );
}
