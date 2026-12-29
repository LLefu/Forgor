import { cn } from "@/lib/utils";

/** Lucide's chevron-down in a grey that reads on light and dark: the browser's own arrow sits against the edge and looks different per system. */
const CHEVRON = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#85858f" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>')}")`;

/** Native select styled to match: reliable keyboard behaviour, zero overhead. */
export function Select<T extends string>({
  value,
  onChange,
  options,
  className,
  ...rest
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
  disabled?: boolean;
}) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value as T)}
      style={{ backgroundImage: CHEVRON }}
      className={cn(
        "h-8 appearance-none truncate rounded-md border border-input bg-background bg-[position:right_8px_center] bg-no-repeat pl-2.5 pr-7 text-[13px] outline-none focus-visible:border-primary/60 focus-visible:ring-[3px] focus-visible:ring-primary/15 disabled:opacity-60",
        className,
      )}
      {...rest}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}
