"use client";

import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";

// The strip the "get the app" and "update available" prompts sit in. On a phone
// the day screens float their Add food button along the bottom edge (see
// day-dashboard.tsx), so there the strip moves up to clear it.
export function BottomBanner({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const hasAddButton = pathname === "/" || pathname.startsWith("/day/");
  return (
    <div
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]",
        hasAddButton &&
          "pb-[calc(env(safe-area-inset-bottom)+4.75rem)] lg:pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
      )}
    >
      <div
        className={cn(
          "pointer-events-auto mx-auto flex max-w-md items-center gap-3 rounded-2xl border bg-card/95 px-4 py-2.5 shadow-card-lg backdrop-blur",
          className
        )}
      >
        {children}
      </div>
    </div>
  );
}
