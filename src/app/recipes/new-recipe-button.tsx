"use client";

import { Plus } from "lucide-react";

import { createBlankRecipe } from "@/app/actions/recipes";
import { Button } from "@/components/ui/button";
import { useSave } from "@/lib/use-save";

// Creates a blank recipe and opens it (the action redirects there). Disabled
// while it runs: each call makes a new recipe, so a second tap on a slow
// connection would leave a spare one behind.
export function NewRecipeButton({ size }: { size?: "lg" }) {
  const [pending, save] = useSave();
  return (
    <Button
      size={size}
      disabled={pending}
      onClick={() =>
        save(createBlankRecipe, {
          error: "Couldn't start a recipe. Check your connection and try again.",
        })
      }
      className="rounded-full"
    >
      <Plus className={size === "lg" ? "h-3.5 w-3.5" : "h-3 w-3"} />
      {pending ? "Creating…" : "New recipe"}
    </Button>
  );
}
