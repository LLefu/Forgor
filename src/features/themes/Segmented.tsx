import { cn } from "@/lib/utils";

/** A row of mutually exclusive buttons (radio group), for short choices like Light / Dark. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  testId,
  disabled,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; icon?: React.ReactNode; disabled?: boolean }[];
  testId?: string;
  disabled?: boolean;
}) {
  return (
    <div role="radiogroup" aria-label={label} aria-disabled={disabled || undefined} className={cn("inline-flex rounded border bg-muted/50 p-0.5", disabled && "opacity-50")} data-testid={testId}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          disabled={disabled || o.disabled}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex h-6 items-center gap-1.5 rounded-sm px-2.5 text-xs disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:size-3.5",
            value === o.value ? "bg-background font-medium text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}
