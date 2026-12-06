import { Fragment } from "react";
import { cn } from "@/lib/utils";

/** A row of mutually exclusive buttons (radio group), for short choices like Light / Dark. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  testId,
  disabled,
  accent,
  itemClassName,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ReactNode; disabled?: boolean; /** Tooltip (and the name for screen readers when `label` is empty: an icon-only option). */ title?: string }[];
  testId?: string;
  disabled?: boolean;
  /** The chosen option in the primary color (blue) instead of a raised white one, for a switch that must stand out. */
  accent?: boolean;
  /** Extra classes per option (e.g. a fixed width so changing labels don't move things). */
  itemClassName?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn("inline-flex rounded border bg-muted/50 p-0.5", disabled && "opacity-50")} data-testid={testId}>
      {options.map((o, i) => (
        <Fragment key={o.value}>
          {/* A thin line between two options, so they read apart; hidden next to the chosen one. */}
          {i > 0 && <span aria-hidden className={cn("my-1 w-px shrink-0 bg-border", (value === o.value || value === options[i - 1].value) && "invisible")} />}
          <button
            type="button"
            role="radio"
            aria-checked={value === o.value}
            disabled={disabled || o.disabled}
            onClick={() => onChange(o.value)}
            title={o.title}
            aria-label={o.label ? undefined : o.title}
            className={cn(
              "flex h-6 items-center gap-1.5 rounded-sm px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5",
              itemClassName,
              value === o.value
                ? accent
                  ? "bg-primary font-medium text-primary-foreground shadow-sm"
                  : "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {o.icon}
            {o.label}
          </button>
        </Fragment>
      ))}
    </div>
  );
}
