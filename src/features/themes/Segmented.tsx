import { cn } from "@/lib/utils";

/** The grey track of a segmented control (also for hand-made ones that need their own buttons). */
export const segmentedTrack = "inline-flex shrink-0 gap-0.5 rounded-[7px] bg-muted p-0.5";

/** One option of a segmented control: the chosen one is a raised white chip. */
export function segmentedItem(active: boolean, className?: string) {
  return cn(
    "flex h-6 items-center gap-1.5 rounded-[5px] px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5",
    active ? "bg-background text-foreground shadow-raised" : "text-muted-foreground hover:text-foreground",
    className,
  );
}

/** A row of mutually exclusive buttons (radio group), for short choices like Light / Dark. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  testId,
  disabled,
  itemClassName,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ReactNode; disabled?: boolean; /** Tooltip (and the name for screen readers when `label` is empty: an icon-only option). */ title?: string }[];
  testId?: string;
  disabled?: boolean;
  /** Extra classes per option (e.g. a fixed width so changing labels don't move things). */
  itemClassName?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn(segmentedTrack, disabled && "opacity-50")} data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
          title={o.title}
          aria-label={o.label ? undefined : o.title}
          className={segmentedItem(value === o.value, itemClassName)}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
