"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { requireUserId } from "@/lib/session";
import { persistableFdcId, round1 } from "@/lib/utils";
import { cleanLine } from "@/lib/food-format";
import { lockForUser } from "@/lib/meal-target";
import {
  MAX_KCAL_PER_100G,
  MAX_MACRO_PER_100G,
  per100gOf,
  roundNutrients,
  type Nutrients,
} from "@/lib/nutrition";
import {
  MAX_RECIPE_GRAMS,
  MAX_RECIPE_INGREDIENTS,
  MAX_RECIPE_NAME,
  recipeFigure,
  UNTITLED_RECIPE,
  validateRecipeIngredient,
  validateRecipeMeta,
  type RecipeIngredientInput,
  type RecipeMetaInput,
} from "@/lib/recipe-validate";

// The same new recipe twice within this long is a double tap.
const REPEAT_WINDOW_MS = 10_000;

function validateIngredients(inputs: RecipeIngredientInput[]) {
  if (inputs.length > MAX_RECIPE_INGREDIENTS) {
    throw new Error("Too many ingredients");
  }
  return inputs.map(validateRecipeIngredient);
}

/** Create a recipe with its ingredients, all or nothing. */
export async function createRecipe(
  input: RecipeMetaInput,
  ingredients: RecipeIngredientInput[] = []
): Promise<number> {
  const userId = await requireUserId();
  const meta = validateRecipeMeta(input);
  const rows = validateIngredients(ingredients);
  const recipe = await db.recipe.create({
    data: {
      userId,
      ...meta,
      ingredients: {
        create: rows.map((row, position) => ({ ...row, position })),
      },
    },
    select: { id: true },
  });
  revalidatePath("/recipes");
  return recipe.id;
}

/**
 * Create a blank draft recipe and redirect to its builder. Used by the
 * "New recipe" button so the user lands on a single editable page
 * instead of going through a name-and-weight gate first. The default
 * name is intentionally a placeholder — the builder's inline name input
 * pre-selects it so the user can type over immediately.
 */
export async function createBlankRecipe(): Promise<never> {
  const userId = await requireUserId();
  const recipe = await db.$transaction(async (tx) => {
    await lockForUser(tx, userId, "recipes");
    const repeat = await tx.recipe.findFirst({
      where: {
        userId,
        name: UNTITLED_RECIPE,
        ingredients: { none: {} },
        createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
      },
      select: { id: true },
    });
    return (
      repeat ??
      tx.recipe.create({
        data: { userId, name: UNTITLED_RECIPE, totalWeightG: null },
        select: { id: true },
      })
    );
  });
  revalidatePath("/recipes");
  redirect(`/recipes/${recipe.id}`);
}

/**
 * Update just the name. Used by the builder's inline-editable header so
 * a single rename doesn't have to round-trip every other field.
 */
export async function renameRecipe(id: number, name: string) {
  const userId = await requireUserId();
  const cleaned = cleanLine(name, MAX_RECIPE_NAME + 1);
  if (cleaned.length === 0) throw new Error("Recipe name is required");
  if (cleaned.length > MAX_RECIPE_NAME) throw new Error("Recipe name is too long");
  const { count } = await db.recipe.updateMany({
    where: { id, userId },
    data: { name: cleaned },
  });
  if (count === 0) throw new Error("Recipe not found");
  revalidatePath("/recipes");
  revalidatePath(`/recipes/${id}`);
}

export async function updateRecipe(id: number, input: RecipeMetaInput) {
  const userId = await requireUserId();
  const meta = validateRecipeMeta(input);
  const { count } = await db.recipe.updateMany({
    where: { id, userId },
    data: meta,
  });
  if (count === 0) throw new Error("Recipe not found");
  revalidatePath("/recipes");
  revalidatePath(`/recipes/${id}`);
}

export async function deleteRecipe(id: number) {
  const userId = await requireUserId();
  await db.recipe.deleteMany({ where: { id, userId } });
  revalidatePath("/recipes");
}

/** The grams an entry logged with no weight stands for: 100, or more when that
 *  would make it denser than any food can be. Its totals are kept either way. */
function weightlessBasis(n: Nutrients): number {
  const densest = Math.max(
    n.kcal / MAX_KCAL_PER_100G,
    Math.max(n.proteinG, n.carbsG, n.fatG) / MAX_MACRO_PER_100G
  );
  return Math.ceil(Math.max(1, densest) * 1000) / 10;
}

/**
 * Build a recipe from already-logged diary foods and open its builder.
 * Used by the meal card to turn a selection of foods — or a whole meal —
 * into a reusable recipe. Each food's logged nutrients (already scaled to
 * its portion) are converted back to a per-100g snapshot so the recipe
 * builder's portion math works the same as any other ingredient.
 *
 * `foodIds` order is preserved as the ingredient display order. `name`
 * is the source meal's name (falls back to a placeholder), so the recipe
 * lands pre-named and editable in the builder.
 */
export async function createRecipeFromFoods(
  foodIds: number[],
  name: string | null
): Promise<never> {
  const userId = await requireUserId();
  if (foodIds.length === 0) throw new Error("Select at least one food");

  const foods = await db.food.findMany({
    where: { id: { in: foodIds }, meal: { userId } },
    select: {
      id: true,
      fdcId: true,
      name: true,
      brand: true,
      grams: true,
      kcal: true,
      proteinG: true,
      carbsG: true,
      fatG: true,
    },
  });
  if (foods.length === 0) throw new Error("No foods found");

  // findMany doesn't guarantee order; restore the order the caller passed.
  const rank = new Map(foodIds.map((id, i) => [id, i]));
  foods.sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));

  const recipeName = cleanLine(name, MAX_RECIPE_NAME) || UNTITLED_RECIPE;

  // One transaction so a failed ingredient insert doesn't leave an orphan
  // empty recipe in the user's list.
  const recipe = await db.$transaction(async (tx) => {
    await lockForUser(tx, userId, "recipes");
    const recent = await tx.recipe.findFirst({
      where: {
        userId,
        name: recipeName,
        createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true, ingredients: { select: { name: true } } },
    });
    const names = (list: { name: string }[]) =>
      JSON.stringify(list.map((x) => x.name).sort());
    if (recent && names(recent.ingredients) === names(foods)) return recent;

    const created = await tx.recipe.create({
      data: { userId, name: recipeName, totalWeightG: null },
    });
    await tx.recipeIngredient.createMany({
      data: foods.map((f, i) => {
        // Quick-add rows (grams = 0) carry no real weight, so they get a
        // stand-in one. We skip validateRecipeIngredient's input-sanity caps here:
        // these values come from real logged data, not free-form entry.
        const basis = f.grams > 0 ? f.grams : weightlessBasis(f);
        const per100 = roundNutrients(per100gOf(f, basis)!);
        return {
          recipeId: created.id,
          fdcId: persistableFdcId(f.fdcId),
          name: f.name,
          brand: f.brand,
          per100Kcal: per100.kcal,
          per100ProteinG: per100.proteinG,
          per100CarbsG: per100.carbsG,
          per100FatG: per100.fatG,
          grams: Math.max(0.1, round1(basis)),
          position: i,
        };
      }),
    });
    return created;
  });

  revalidatePath("/recipes");
  // Outside the transaction: redirect() throws a control-flow signal that
  // would otherwise abort the tx.
  redirect(`/recipes/${recipe.id}`);
}

export async function addRecipeIngredient(
  recipeId: number,
  input: RecipeIngredientInput
): Promise<number> {
  const [id] = await addRecipeIngredients(recipeId, [input]);
  return id;
}

/** Append several ingredients in order — a whole recipe in one insert. */
export async function addRecipeIngredients(
  recipeId: number,
  inputs: RecipeIngredientInput[]
): Promise<number[]> {
  const userId = await requireUserId();
  // Ownership check on the parent recipe before touching ingredients.
  const owned = await db.recipe.findFirst({
    where: { id: recipeId, userId },
    select: { id: true },
  });
  if (!owned) throw new Error("Recipe not found");

  const data = validateIngredients(inputs);
  // Append at the end. We use a simple max+1; the builder UI is single-user
  // and one-at-a-time so no race to design around.
  const last = await db.recipeIngredient.findFirst({
    where: { recipeId },
    orderBy: { position: "desc" },
    select: { position: true },
  });
  const first = (last?.position ?? -1) + 1;

  const rows = await db.recipeIngredient.createManyAndReturn({
    data: data.map((d, i) => ({ recipeId, position: first + i, ...d })),
    select: { id: true },
  });
  revalidatePath(`/recipes/${recipeId}`);
  return rows.map((r) => r.id);
}

export async function updateRecipeIngredientGrams(
  ingredientId: number,
  grams: number
) {
  const userId = await requireUserId();
  const rounded = recipeFigure(grams, MAX_RECIPE_GRAMS);
  if (rounded == null) throw new Error("Invalid grams");
  // Ownership check via the parent recipe.
  const ing = await db.recipeIngredient.findFirst({
    where: { id: ingredientId, recipe: { userId } },
    select: { id: true, recipeId: true },
  });
  if (!ing) throw new Error("Ingredient not found");
  await db.recipeIngredient.update({
    where: { id: ingredientId },
    data: { grams: rounded },
  });
  revalidatePath(`/recipes/${ing.recipeId}`);
}

export async function removeRecipeIngredient(ingredientId: number) {
  const userId = await requireUserId();
  const ing = await db.recipeIngredient.findFirst({
    where: { id: ingredientId, recipe: { userId } },
    select: { id: true, recipeId: true },
  });
  if (!ing) return;
  await db.recipeIngredient.delete({ where: { id: ingredientId } });
  revalidatePath(`/recipes/${ing.recipeId}`);
}
