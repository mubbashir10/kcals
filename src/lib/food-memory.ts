// What "Describe a meal" has learned from a user's corrections.
//
// When someone swaps a match on the review screen ("roti" → their own
// Homemade roti recipe) and saves, that pick is remembered under what they
// wrote. Next time the same words resolve straight to it, ahead of the
// search ladder and without asking the model. That is what lets their own
// recipe beat a generic roti they once logged, which the ladder ranks first.
//
// Server-side only (touches the DB).

import { db } from "@/lib/db";
import {
  customFoodToResult,
  visibleRecipeResult,
  type FoodSearchResult,
} from "@/lib/food-search";
import { cleanLine } from "@/lib/food-format";
import { ingredientBasis, type Nutrients } from "@/lib/nutrition";
import { normalizeUnit } from "@/lib/portion";
import { visibleRecipeIds } from "@/lib/recipe-link";
import { per100Snapshot } from "@/lib/recipe-validate";
import { persistableFdcId, round1 } from "@/lib/utils";

// Synthetic fdcId floor for a remembered snapshot with no storable source.
// Below int4's minimum so persistableFdcId() nulls it on any write, and
// clear of the other display-only ranges (see openfoodfacts.ts) so
// it can't collide with a ladder row's React key.
const MEMORY_FDC_FLOOR = -5_000_000_000;

const MAX_PHRASE = 160;

// The search ladder's labels for a row of the shared CustomFood library,
// whose fdcId is then -customFoodId. Other negative ids (Open Food Facts)
// are synthetic and point at nothing.
const CUSTOM_FOOD_TYPES = new Set(["MyFood", "Custom", "AI"]);

/** The key a parsed item is remembered under: brand and food, lowercased,
 *  each word de-pluralised, so "2 Rotis" and "roti" are one memory. Empty
 *  when there are no words to remember. */
export function memoryKey(item: { query: string; brand: string | null }): string {
  return [item.brand, item.query]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map(normalizeUnit)
    .join(" ")
    .slice(0, MAX_PHRASE);
}

/**
 * The food this user taught us `key` means, or null. A recipe or custom
 * food is read fresh, so edits to it carry through; a recipe they can no
 * longer see (a friend's, since unfriended) is forgotten on the spot.
 */
export async function recallFood(
  userId: string,
  key: string
): Promise<FoodSearchResult | null> {
  if (!key) return null;
  const m = await db.foodMemory.findUnique({
    where: { userId_phrase: { userId, phrase: key } },
  });
  if (!m) return null;

  if (m.recipeId != null) {
    const live = await visibleRecipeResult(userId, m.recipeId);
    if (!live) await db.foodMemory.deleteMany({ where: { id: m.id } });
    return live;
  }

  // A deleted custom food leaves the snapshot to stand in for it.
  if (CUSTOM_FOOD_TYPES.has(m.dataType) && m.fdcId != null && m.fdcId < 0) {
    const c = await db.customFood.findUnique({ where: { id: -m.fdcId } });
    if (c) return customFoodToResult(c, userId);
  }

  return {
    fdcId: m.fdcId ?? MEMORY_FDC_FLOOR - m.id,
    name: m.name,
    brand: m.brand,
    dataType: m.dataType,
    per100g: ingredientBasis(m),
    servingSizeG: m.servingSizeG,
    servingLabel: m.servingLabel,
  };
}

/** A food the user picked for some words, ready to remember. */
export type FoodPick = {
  /** What they wrote, as parsed. */
  query: string;
  brand: string | null;
  food: {
    /** Storable source pointer, or anything persistableFdcId() drops. */
    fdcId: number | null;
    /** Their own recipe or a friend's. */
    recipeId: number | null;
    name: string;
    brand: string | null;
    dataType: string;
    per100g: Nutrients;
    servingSizeG: number | null;
    servingLabel: string | null;
  };
};

/**
 * Remember each pick under its words, replacing whatever those words meant
 * before. A pick of a recipe the user can't see, or with numbers no food
 * has, is skipped.
 */
export async function rememberFoods(
  userId: string,
  picks: FoodPick[]
): Promise<void> {
  // One memory per phrase: a later pick of the same words wins.
  const byPhrase = new Map<string, FoodPick["food"]>();
  for (const p of picks) {
    const phrase = memoryKey(p);
    if (phrase && p.food.name.trim()) byPhrase.set(phrase, p.food);
  }
  if (byPhrase.size === 0) return;

  const visible = await visibleRecipeIds(
    db,
    userId,
    [...byPhrase.values()].map((f) => f.recipeId)
  );

  await Promise.all(
    [...byPhrase].map(([phrase, f]) => {
      if (f.recipeId != null && !visible.has(f.recipeId)) return null;
      const per100 = per100Snapshot(f.per100g);
      if (!per100) return null;
      const data = {
        recipeId: f.recipeId,
        // A recipe's fdcId is a display-only offset; the recipe is the pointer.
        fdcId: f.recipeId != null ? null : persistableFdcId(f.fdcId),
        name: cleanLine(f.name, 200),
        brand: cleanLine(f.brand, 120) || null,
        dataType: f.dataType.slice(0, 40),
        ...per100,
        servingSizeG:
          f.servingSizeG != null && f.servingSizeG > 0
            ? round1(f.servingSizeG)
            : null,
        servingLabel: cleanLine(f.servingLabel, 60) || null,
      };
      return db.foodMemory.upsert({
        where: { userId_phrase: { userId, phrase } },
        create: { userId, phrase, ...data },
        update: data,
      });
    })
  );
}
