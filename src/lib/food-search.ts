// The food search ladder — every source the app knows about, in the order
// the UI groups them. Extracted from /api/foods/search so the AI meal
// parser resolves its items against exactly the same rows the search box
// would have shown, instead of a second, quietly-different lookup.
//
// Server-side only (touches the DB, USDA and Open Food Facts).

import { after } from "next/server";

import type { CustomFood } from "@/generated/prisma/client";
import { db } from "@/lib/db";
import { areFriends, friendRecipesOf } from "@/lib/friends";
import { searchLocalFoods } from "@/lib/local-foods";
import { searchOpenFoodFacts } from "@/lib/openfoodfacts";
import { computeRecipeTotals } from "@/lib/recipe-totals";
import { searchFoods, type UsdaFood } from "@/lib/usda";
import { round1 } from "@/lib/utils";
import { per100gOf, roundNutrients } from "@/lib/nutrition";

// Synthetic fdcId offset for Recipe rows in the search response. The
// client uses fdcId as a React key, so each source has a range of its own
// (see openfoodfacts.ts). The actual recipeId is carried in the separate
// `recipeId` field — the fdcId here is display-only, below int4's minimum so
// persistableFdcId() nulls it on any write.
const RECIPE_FDC_OFFSET = -8_000_000_000;

// Synthetic fdcId floor for "Recently logged" rows (the user's own diary
// history). Sits below int4's minimum so persistableFdcId() nulls it on
// any write — these are logged as plain snapshots, never as a reference
// back to the diary row they were derived from. Kept clear of the local
// Reference floor (-3e9) to avoid React-key collisions.
const RECENT_FDC_FLOOR = -4_000_000_000;

// How many distinct recently-logged foods to surface. Small — this is a
// "pick what you usually eat" shortcut, not a second search results list.
const RECENT_TAKE = 8;

// Recipe rows are augmented with an explicit recipeId so the log path
// knows to set Food.recipeId rather than treating the synthetic fdcId
// as a USDA reference. A friend's recipe instead carries `ownerName` and
// no recipeId — it's logged as a snapshot, not linked back to their row —
// and its id in `friendRecipeId`, which nothing writes to the diary.
export type FoodSearchResult = UsdaFood & {
  recipeId?: number;
  ownerName?: string;
  friendRecipeId?: number;
  /** The serving is the whole recipe, because it has no `servings` set. */
  servingIsWhole?: boolean;
};

// Map a recipe (own or a friend's) to the shared Food row shape.
// per-100g is derived from ingredient snapshots + the recipe's
// effective total weight. `ownerName` set → it's a friend's recipe:
// read-only, logged as a snapshot (no recipeId link-back), and its id
// rides in friendRecipeId instead, for "Describe a meal" to remember.
export function recipeToResult(
  r: {
    id: number;
    name: string;
    totalWeightG: number | null;
    servings: number | null;
    createdAt: Date;
    ingredients: Parameters<typeof computeRecipeTotals>[0]["ingredients"];
  },
  ownerName?: string
): FoodSearchResult {
  const totals = computeRecipeTotals(r);
  // Default a recipe with no explicit `servings` to "1 serving = whole
  // recipe" so logging it from /add lands one diary row of the full
  // composed weight, instead of falling back to a 100g portion.
  const defaultServingG =
    totals.servingG ??
    (totals.effectiveTotalWeightG > 0 ? totals.effectiveTotalWeightG : null);
  return {
    fdcId: RECIPE_FDC_OFFSET - r.id,
    ...(ownerName ? { ownerName, friendRecipeId: r.id } : { recipeId: r.id }),
    name: r.name,
    brand: null,
    dataType: "Recipe",
    per100g: {
      kcal: totals.per100Kcal,
      proteinG: totals.per100ProteinG,
      carbsG: totals.per100CarbsG,
      fatG: totals.per100FatG,
    },
    servingSizeG: defaultServingG,
    servingLabel: defaultServingG != null ? "1 serving" : null,
    ...(totals.servingG == null ? { servingIsWhole: true } : {}),
    createdAtIso: r.createdAt.toISOString(),
  };
}

/** A recipe as a search result, if this user may see it: their own, or a
 *  confirmed friend's (logged as a snapshot). Null otherwise. */
export async function visibleRecipeResult(
  userId: string,
  recipeId: number
): Promise<FoodSearchResult | null> {
  const recipe = await db.recipe.findUnique({
    where: { id: recipeId },
    include: {
      ingredients: true,
      user: { select: { name: true, email: true } },
    },
  });
  if (!recipe) return null;
  if (recipe.userId === userId) return recipeToResult(recipe);
  if (!(await areFriends(userId, recipe.userId))) return null;
  return recipeToResult(
    recipe,
    recipe.user.name ?? recipe.user.email.split("@")[0]
  );
}

// A custom food in the same shape as a USDA result, so the UI renders one
// row type. Negative fdcId so it never collides with a real USDA id, and
// labelled by provenance:
//   • "MyFood"  — a USER food this person saved themselves; ranked up
//     near their own stuff (their "saved foods").
//   • "Custom"  — a USER food someone else contributed (community).
//   • "AI"      — any AI-generated row, regardless of who approved it,
//     so the sparkles badge persists for everyone and these stay the
//     last-resort tier.
export function customFoodToResult(c: CustomFood, userId: string): UsdaFood {
  return {
    fdcId: -c.id,
    name: c.name,
    brand: c.brand,
    dataType:
      c.source === "AI" ? "AI" : c.createdById === userId ? "MyFood" : "Custom",
    per100g: {
      kcal: c.kcal,
      proteinG: c.proteinG ?? 0,
      carbsG: c.carbsG ?? 0,
      fatG: c.fatG ?? 0,
    },
    servingSizeG: c.servingSizeG,
    servingLabel: c.servingLabel,
    createdAtIso: c.createdAt.toISOString(),
  };
}

// How long the external databases get. With hits of the user's own on hand the
// wait is short: re-logging a food they eat every day shouldn't hang on USDA.
// A late answer still lands in the cache, so the same search finds it next time.
const EXTERNAL_WAIT_MS = 8_000;
const EXTERNAL_WAIT_WITH_OWN_MS = 2_500;

async function within(
  rows: Promise<UsdaFood[]>,
  deadline: number
): Promise<UsdaFood[]> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.max(0, deadline - Date.now()));
  });
  const result = await Promise.race([rows, late]);
  clearTimeout(timer);
  if (result) return result;
  after(() => rows.then(() => {}));
  return [];
}

/** Longest search worth running; anything past it isn't a food name. */
export const MAX_QUERY_CHARS = 100;

/**
 * Every source, ranked "closest to the user first": foods they've logged
 * before → foods they saved → their recipes → friends' recipes → the
 * shared databases (curated local reference, then community customs, then
 * branded USDA/OFF) → AI-generated rows last.
 *
 * The two external sources degrade to [], whether they fail or are only slow,
 * so a throw out of here means our own database is down.
 */
export async function searchFoodLadder(
  userId: string,
  query: string
): Promise<FoodSearchResult[]> {
  const q = query.trim().slice(0, MAX_QUERY_CHARS);
  const startedAt = Date.now();
  // Split the query on whitespace and AND-match each token against the
  // name. A plain `contains: q` was too rigid for local rows — "haleem
  // oat" would never match a recipe named "Oat Haleem" (USDA/OFF tolerate
  // word order because they're real search engines; Postgres `contains`
  // is just a substring match). All tokens must appear, in any order.
  const tokens = q.split(/\s+/).filter((t) => t.length > 0);
  const nameTokensAnd = tokens.map((t) => ({
    name: { contains: t, mode: "insensitive" as const },
  }));
  // Foods carry a brand, and people type it: "Dawn multigrain bread" is name
  // "Multigrain bread", brand "Dawn".
  const foodTokensAnd = tokens.map((t) => ({
    OR: [
      { name: { contains: t, mode: "insensitive" as const } },
      { brand: { contains: t, mode: "insensitive" as const } },
    ],
  }));

  // Curated local rows (whole foods + South Asian dishes) — synchronous,
  // zero-latency, brand-free. Surfaced ahead of USDA so a search for
  // "apple" or "biryani" lands a clean reference hit instead of a wall
  // of branded products.
  const localFoods = searchLocalFoods(q);

  // Both external sources are best-effort: each has its own uptime (USDA was
  // misrouting ~40% of calls in Aug 2026), and letting one reject would take
  // down the rows we own outright. Losing branded rows degrades search; losing
  // the user's own food breaks it.
  const degrade = (source: string) => (err: unknown) => {
    console.error(`${source} search failed (degrading)`, err);
    return [];
  };
  const usda = searchFoods(q, { pageSize: 20 }).catch(degrade("USDA"));
  const off = searchOpenFoodFacts(q, { pageSize: 15 }).catch(
    degrade("Open Food Facts")
  );

  // The user's own diary history + recipes + Custom foods (community) +
  // friends' recipes, alongside the external two. Recent diary rows lead the
  // result ladder so re-logging a food you already eat is the first,
  // zero-friction hit. OFF fills the gap for regional packaged brands
  // (e.g. Dawn, Olper's) that USDA doesn't carry. The AI fallback is not
  // part of this ladder — callers reach for it only once this comes back
  // empty (see /api/foods/search/ai and lib/ai-meal.ts).
  const [recentLogged, customFoods, recipes, friendRecipes] =
    await Promise.all([
      // Foods this user has logged before. Exclude recipe-logged rows
      // (recipeId set — they resurface in the recipe group) and quick
      // calorie-only adds (grams 0 — no per-gram profile to rescale).
      // Ordered newest-first; deduped by name and brand below so each food shows
      // once with its most-recent portion as the default serving.
      db.food.findMany({
        where: {
          meal: { userId },
          recipeId: null,
          grams: { gt: 0 },
          AND: foodTokensAnd,
        },
        orderBy: { loggedAt: "desc" },
        take: 80,
        select: {
          id: true,
          name: true,
          brand: true,
          grams: true,
          kcal: true,
          proteinG: true,
          carbsG: true,
          fatG: true,
          loggedAt: true,
        },
      }),
      db.customFood.findMany({
        where: { AND: foodTokensAnd },
        orderBy: { createdAt: "desc" },
        take: 20,
      }),
      db.recipe.findMany({
        where: { userId, AND: nameTokensAnd },
        orderBy: { createdAt: "desc" },
        take: 20,
        include: { ingredients: true },
      }),
      friendRecipesOf(userId, { nameTokensAnd, take: 20 }),
    ]);

  // Collapse the diary history to one row per food (by name, case-
  // insensitive), keeping the most-recent occurrence. Nutrients were
  // stored already scaled to the logged portion, so divide back out to
  // per-100g; the logged grams becomes the suggested serving so the
  // portion dialog opens pre-filled to what the user usually eats.
  const recentResults: UsdaFood[] = [];
  const seenRecent = new Set<string>();
  for (const f of recentLogged) {
    // Two brands of the same thing are two foods.
    const key = `${f.name.trim()}|${f.brand?.trim() ?? ""}`.toLowerCase();
    if (seenRecent.has(key)) continue;
    seenRecent.add(key);
    // The query filters `grams: { gt: 0 }`, so a basis always exists.
    const basis = roundNutrients(per100gOf(f, f.grams)!);
    recentResults.push({
      fdcId: RECENT_FDC_FLOOR - f.id,
      name: f.name,
      brand: f.brand,
      dataType: "Recent",
      per100g: basis,
      servingSizeG: round1(f.grams),
      servingLabel: null,
      createdAtIso: f.loggedAt.toISOString(),
    });
    if (recentResults.length >= RECENT_TAKE) break;
  }

  const recipeAsResults = recipes.map((r) => recipeToResult(r));
  const friendRecipeResults = friendRecipes.map((r) =>
    recipeToResult(r, r.ownerName)
  );

  // Custom foods split into three tiers by provenance (see
  // customFoodToResult): their own saved foods rank up with their stuff,
  // community rows sit with the databases, AI rows come last.
  const myFoodResults: UsdaFood[] = [];
  const communityCustomResults: UsdaFood[] = [];
  const aiCustomResults: UsdaFood[] = [];
  for (const c of customFoods) {
    const mapped = customFoodToResult(c, userId);
    if (mapped.dataType === "AI") aiCustomResults.push(mapped);
    else if (mapped.dataType === "MyFood") myFoodResults.push(mapped);
    else communityCustomResults.push(mapped);
  }

  const hasOwn =
    recentResults.length +
      myFoodResults.length +
      recipeAsResults.length +
      friendRecipeResults.length >
    0;
  const deadline =
    startedAt + (hasOwn ? EXTERNAL_WAIT_WITH_OWN_MS : EXTERNAL_WAIT_MS);
  const [usdaFoods, offFoods] = await Promise.all([
    within(usda, deadline),
    within(off, deadline),
  ]);

  return [
    ...recentResults,
    ...myFoodResults,
    ...recipeAsResults,
    ...friendRecipeResults,
    ...localFoods,
    ...communityCustomResults,
    ...usdaFoods,
    ...offFoods,
    ...aiCustomResults,
  ];
}
