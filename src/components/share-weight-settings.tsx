"use client";

import { useState } from "react";
import { Users } from "lucide-react";

import { Card } from "@/components/ui/card";
import { setShareWeight } from "@/app/actions/widgets";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";

export function ShareWeightSettings({ initial }: { initial: boolean }) {
  const [shared, setShared] = useState(initial);
  const [pending, save] = useSave();

  function toggle() {
    const next = !shared;
    setShared(next);
    save(() => setShareWeight(next), { onError: () => setShared(!next) });
  }

  return (
    <Card className="rounded-2xl border-border/60 p-4 shadow-card">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="h-3.5 w-3.5 text-muted-foreground" />
          <span id="share-weight" className="text-sm font-medium">
            Share my weight with friends
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={shared}
          aria-labelledby="share-weight"
          aria-describedby="share-weight-note"
          onClick={toggle}
          disabled={pending}
          className={cn(
            "relative h-6 w-10 shrink-0 rounded-full outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/40",
            shared ? "bg-primary" : "bg-muted"
          )}
        >
          <span
            className={cn(
              "absolute top-0.5 h-5 w-5 rounded-full bg-background shadow-sm transition-[left]",
              shared ? "left-[18px]" : "left-0.5"
            )}
          />
        </button>
      </div>
      <p
        id="share-weight-note"
        className="mt-3 text-[11px] leading-relaxed text-muted-foreground"
      >
        Friends always see your meals and recipes. Turn this on to also show
        them your weight and your maintenance calories, which are worked out
        from it.
      </p>
    </Card>
  );
}
