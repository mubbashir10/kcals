"use client";

import { BookmarkCheck } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { forgetFood } from "@/app/actions/food-memory";
import { useSave } from "@/lib/use-save";

export type RememberedFood = {
  id: number;
  /** The words, as remembered: lowercased, singular. */
  phrase: string;
  /** What they now mean: a recipe's current name, or the food as picked. */
  food: string;
};

// The matches "Describe a meal" learned from the user's corrections, each
// one forgettable. Shown even when empty, since this is where the feature
// explains itself.
export function FoodMemorySettings({ foods }: { foods: RememberedFood[] }) {
  const [pending, save] = useSave();

  return (
    <Card className="rounded-2xl border-border/60 p-4 shadow-card">
      <div className="flex items-center gap-2">
        <BookmarkCheck className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-sm font-medium">Remembered foods</span>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        When you swap a match in Describe a meal, it&apos;s remembered here
        and used the next time you write the same words.
      </p>

      {foods.length > 0 && (
        <ul className="mt-3 divide-y divide-border/60">
          {foods.map((f) => (
            <li key={f.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">&ldquo;{f.phrase}&rdquo;</div>
                <div className="truncate text-xs text-muted-foreground">
                  {f.food}
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={pending}
                aria-label={`Forget “${f.phrase}”`}
                onClick={() =>
                  save(() => forgetFood(f.id), {
                    success: `Forgot “${f.phrase}”`,
                  })
                }
                className="h-7 rounded-full px-3 text-xs"
              >
                Forget
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
