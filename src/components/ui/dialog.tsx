import * as React from "react";
import { Dialog as D } from "radix-ui";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PortalContainerContext, usePortalContainer } from "./popover";

export const Dialog = D.Root;
export const DialogTrigger = D.Trigger;
export const DialogClose = D.Close;

export function DialogContent({
  className,
  children,
  title,
  ...props
}: React.ComponentProps<typeof D.Content> & { title: string }) {
  const [el, setEl] = React.useState<HTMLDivElement | null>(null);
  const container = usePortalContainer();
  return (
    <D.Portal container={container}>
      <D.Overlay className="fixed inset-0 z-50 bg-black/30" />
      <D.Content
        ref={setEl}
        className={cn(
          "fixed left-1/2 top-[12%] z-50 w-[520px] max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-xl bg-popover p-5 shadow-float outline-none",
          className,
        )}
        aria-describedby={undefined}
        {...props}
      >
        <div className="mb-3 flex items-center justify-between">
          <D.Title className="text-sm font-semibold">{title}</D.Title>
          <D.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground" aria-label="Close">
            <X className="size-4" />
          </D.Close>
        </div>
        <PortalContainerContext.Provider value={el}>{children}</PortalContainerContext.Provider>
      </D.Content>
    </D.Portal>
  );
}
