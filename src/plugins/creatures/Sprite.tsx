import { useState } from "react";
import { cn } from "@/lib/utils";
import { FALLBACK_SPRITE } from "./dex/sprites";

/** A creature's picture; the fallback egg when there's none or it doesn't load. */
export function Sprite({ src, alt, className, smooth }: { src: string | null | undefined; alt: string; className?: string; smooth?: boolean }) {
  const [failed, setFailed] = useState<string | null>(null);
  const missing = !src || failed === src;
  return (
    <img
      src={missing ? FALLBACK_SPRITE : src}
      alt={alt}
      title={missing ? `${alt}: no picture${src ? ` at ${src}` : ""}` : undefined}
      draggable={false}
      onError={() => src && setFailed(src)}
      className={cn("shrink-0 object-contain", !smooth && !missing && "[image-rendering:pixelated]", className)}
      data-fallback={missing || undefined}
    />
  );
}
