import { FLAME_PATH } from "@/lib/brand";
import { cn } from "@/lib/utils";

// kcals mark — the flame, inline so it fills with the text colour: ink on the
// light theme, near-white on the dark one. Pass a text-* class to recolour it.
export function Logo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 26 26"
      role="img"
      aria-label="kcals"
      className={cn("shrink-0 text-foreground", className)}
    >
      <path d={FLAME_PATH} fill="currentColor" />
    </svg>
  );
}
