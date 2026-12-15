// What the custom-food form opens with: figures as its fields show them, on
// the basis they were stated in. Two things make one — a saved food being
// edited (draftOfSaved) and a label read from a photo (lib/ai-label.ts).

import { roundN } from "@/lib/utils";

export type CustomFoodDraft = {
  name: string;
  brand: string | null;
  /** What the figures below are for: one serving, or 100 g. */
  basis: "perServing" | "per100";
  servingSizeG: number | null;
  servingLabel: string | null;
  kcal: number | null;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  fiberG: number | null;
  sugarG: number | null;
  saturatedFatG: number | null;
  sodiumMg: number | null;
  cholesterolMg: number | null;
};

/**
 * A saved food is stored per 100 g. One with a serving size reads back per
 * serving, the way it was most likely entered (386 kcal/100 g → 309 kcal for
 * an 80 g serving); one without has only its per-100 g figures to show.
 */
export function draftOfSaved(
  food: Omit<CustomFoodDraft, "basis">
): CustomFoodDraft {
  const servingG =
    food.servingSizeG != null && food.servingSizeG > 0
      ? food.servingSizeG
      : null;
  const factor = servingG != null ? servingG / 100 : 1;
  const shown = (n: number | null) => (n == null ? null : roundN(n * factor, 2));
  return {
    name: food.name,
    brand: food.brand,
    basis: servingG != null ? "perServing" : "per100",
    servingSizeG: food.servingSizeG,
    servingLabel: food.servingLabel,
    kcal: shown(food.kcal),
    proteinG: shown(food.proteinG),
    carbsG: shown(food.carbsG),
    fatG: shown(food.fatG),
    fiberG: shown(food.fiberG),
    sugarG: shown(food.sugarG),
    saturatedFatG: shown(food.saturatedFatG),
    sodiumMg: shown(food.sodiumMg),
    cholesterolMg: shown(food.cholesterolMg),
  };
}
