// What a recipe and its ingredients must look like before they're stored.
//
// Out of app/actions/recipes.ts because that file is "use server" and may
// only export async functions, and "Describe a meal" saves recipes inside
// its own transaction, so it needs these checks without the actions'
// one-write-per-call shape.

import { clampMacroG, MAX_MACRO_PER_100G } from "@/lib/nutrition";
import { persistableFdcId, round1 } from "@/lib/utils";

/** Recipe ingredients are stored per 100 g, so macros cap at 100 g. */
const clampMacroPer100 = (n: number) => clampMacroG(n, MAX_MACRO_PER_100G);

export type RecipeIngredientInput = {
  // Positive = USDA fdcId, negative = -customFoodId, null = manual.
  fdcId: number | null;
  name: string;
  brand: string | null;
  per100Kcal: number;
  per100ProteinG: number;
  per100CarbsG: number;
  per100FatG: number;
  grams: number;
};

export type RecipeMetaInput = {
  name: string;
  // Null = "derive from ingredient grams". Set this when cooking changes
  // the weight (reduction, added liquid, etc.).
  totalWeightG: number | null;
  servings: number | null;
};

export const MAX_RECIPE_NAME = 120;
export const MAX_RECIPE_GRAMS = 50000;
export const MAX_RECIPE_SERVINGS = 100;
export const UNTITLED_RECIPE = "Untitled recipe";

/** A recipe's servings or total weight as it would be stored: rounded to
 *  0.1, above 0 and at most `max`. Null for anything else, including null. */
export function recipeFigure(n: number | null, max: number): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const r = round1(n);
  return r > 0 && r <= max ? r : null;
}

export function validateRecipeMeta(input: RecipeMetaInput): RecipeMetaInput {
  const name = input.name.trim();
  if (name.length === 0) throw new Error("Recipe name is required");
  if (name.length > MAX_RECIPE_NAME) throw new Error("Recipe name is too long");
  const totalWeightG = recipeFigure(input.totalWeightG, MAX_RECIPE_GRAMS);
  if (input.totalWeightG != null && totalWeightG == null) {
    throw new Error(`Total weight must be 1–${MAX_RECIPE_GRAMS}g`);
  }
  // An unusable servings figure is dropped rather than refused.
  const servings = recipeFigure(input.servings, MAX_RECIPE_SERVINGS);
  return { name, totalWeightG, servings };
}

export function validateRecipeIngredient(
  input: RecipeIngredientInput
): RecipeIngredientInput {
  const name = input.name.trim();
  if (name.length === 0) throw new Error("Ingredient name is required");
  if (
    !Number.isFinite(input.grams) ||
    input.grams <= 0 ||
    input.grams > MAX_RECIPE_GRAMS
  ) {
    throw new Error("Invalid ingredient grams");
  }
  if (!Number.isFinite(input.per100Kcal) || input.per100Kcal < 0 || input.per100Kcal > 1000) {
    throw new Error("Invalid kcal/100g");
  }
  return {
    // Synthetic display-only ids (local "Reference" rows) fall below int4's
    // minimum and would throw on insert — keep only real, storable refs.
    fdcId: persistableFdcId(input.fdcId),
    name,
    brand: input.brand?.trim() || null,
    per100Kcal: round1(input.per100Kcal),
    per100ProteinG: clampMacroPer100(input.per100ProteinG),
    per100CarbsG: clampMacroPer100(input.per100CarbsG),
    per100FatG: clampMacroPer100(input.per100FatG),
    grams: round1(input.grams),
  };
}
