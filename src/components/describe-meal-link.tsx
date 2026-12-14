import { Sparkles } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { buttonVariants } from "@/components/ui/button";
import { dashedPill } from "@/lib/pill";
import { cn } from "@/lib/utils";

// Entry points to free-form logging — "peanut butter 16g, two slices of
// bread and honey for breakfast" instead of five trips through search.
// Two shapes, one href rule: an inline pill where it sits among other
// actions (the /add chip row, the empty day), and a round button beside the
// dashboard's Add food, where it's the standing shortcut.

function describeHref(dayKey?: string | null): string {
  return dayKey ? `/add/describe?day=${dayKey}` : "/add/describe";
}

export function DescribeMealLink({
  dayKey,
  size = "lg",
  label = "Describe a meal",
}: {
  /** Day to log onto. Omitted means today. */
  dayKey?: string | null;
  size?: "sm" | "lg";
  label?: string;
}) {
  return (
    <AppLink href={describeHref(dayKey)} className={dashedPill(size)}>
      <Sparkles className={size === "lg" ? "h-3.5 w-3.5" : "h-3 w-3"} />
      {label}
    </AppLink>
  );
}

/**
 * The round version, riding beside the dashboard's Add food button — floating
 * on a phone, parked under the hero on a big screen. Its parent row is
 * `pointer-events-none` so the empty space around the buttons stays
 * clickable; this button opts back in.
 */
export function DescribeMealButton({ dayKey }: { dayKey?: string | null }) {
  return (
    <AppLink
      href={describeHref(dayKey)}
      aria-label="Describe a meal"
      title="Describe a meal"
      className={cn(
        buttonVariants({ variant: "outline", size: "lg" }),
        "pointer-events-auto h-12 w-12 shrink-0 rounded-full bg-card p-0 text-primary shadow-card-lg dark:bg-card"
      )}
    >
      <Sparkles className="h-5 w-5" />
    </AppLink>
  );
}
