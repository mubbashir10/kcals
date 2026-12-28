// What a recipe and its ingredients must look like before they're stored.
//
// Out of app/actions/recipes.ts because that file is "use server" and may
// only export async functions, and "Describe a meal" saves recipes inside
// its own transaction, so it needs these checks without the actions'
// one-write-per-call shape.

import {
  clampMacroG,
  MAX_KCAL_PER_100G,
  MAX_MACRO_PER_100G,
  type Nutrients,
  type Per100Basis,
} from "@/lib/nutrition";
import { cleanLine } from "@/lib/food-format";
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
export const MAX_RECIPE_INGREDIENTS = 200;
export const UNTITLED_RECIPE = "Untitled recipe";

/** A recipe's servings, total weight or ingredient weight as it would be stored: rounded to
 *  0.1, above 0 and at most `max`. Null for anything else, including null. */
export function recipeFigure(n: number | null, max: number): number | null {
  if (n == null || !Number.isFinite(n)) return null;
  const r = round1(n);
  return r > 0 && r <= max ? r : null;
}

export function validateRecipeMeta(input: RecipeMetaInput): RecipeMetaInput {
  const name = cleanLine(input.name, MAX_RECIPE_NAME + 1);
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

/** A food's per-100 g numbers as a snapshot stores them (a recipe
 *  ingredient, a remembered food), or null when no food has them. */
export function per100Snapshot(n: Nutrients): Per100Basis | null {
  const kcal = round1(n.kcal);
  if (!Number.isFinite(kcal) || kcal < 0 || kcal > MAX_KCAL_PER_100G) return null;
  return {
    per100Kcal: kcal,
    per100ProteinG: clampMacroPer100(n.proteinG),
    per100CarbsG: clampMacroPer100(n.carbsG),
    per100FatG: clampMacroPer100(n.fatG),
  };
}

export function validateRecipeIngredient(
  input: RecipeIngredientInput
): RecipeIngredientInput {
  const name = cleanLine(input.name, 200);
  if (name.length === 0) throw new Error("Ingredient name is required");
  const grams = recipeFigure(input.grams, MAX_RECIPE_GRAMS);
  if (grams == null) throw new Error("Invalid ingredient grams");
  const per100 = per100Snapshot({
    kcal: input.per100Kcal,
    proteinG: input.per100ProteinG,
    carbsG: input.per100CarbsG,
    fatG: input.per100FatG,
  });
  if (!per100) throw new Error("Invalid kcal/100g");
  return {
    // Synthetic display-only ids (local "Reference" rows) fall below int4's
    // minimum and would throw on insert — keep only real, storable refs.
    fdcId: persistableFdcId(input.fdcId),
    name,
    brand: cleanLine(input.brand, 120) || null,
    ...per100,
    grams,
  };
}
