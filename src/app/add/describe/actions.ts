"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";

import { activityLogFields, statedActivity } from "@/lib/activity-log";
import { WEIGHT_MAX_KG, WEIGHT_MIN_KG } from "@/lib/bmr";
import type { DayActivityInput } from "@/lib/daily-snapshot";
import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import {
  autoMealNameInTz,
  dayKeyInTz,
  instantWithinDayInTz,
  isDayKey,
  isHhmm,
  timeInputValueInTz,
} from "@/lib/clock";
import { getProfileTimezone } from "@/lib/clock.server";
import { saveAiFood } from "@/lib/ai-food";
import { rememberFoods } from "@/lib/food-memory";
import {
  MAX_PARSED_ITEMS,
  MAX_PARSED_MEALS,
  MAX_PARSED_RECIPES,
} from "@/lib/ai-meal";
import { cleanLine, titleCase } from "@/lib/food-format";
import {
  assertLoggableDay,
  cleanMealName,
  resolveMealOnDay,
} from "@/lib/meal-target";
import {
  MAX_PORTION_GRAMS,
  scaleFrom100g,
  storedNutrients,
} from "@/lib/nutrition";
import { ownedRecipeIds } from "@/lib/recipe-link";
import {
  validateRecipeIngredient,
  validateRecipeMeta,
} from "@/lib/recipe-validate";
import { requireUserId } from "@/lib/session";
import { revalidateDiary } from "@/lib/revalidate";
import { persistableFdcId, round1 } from "@/lib/utils";
import { syncProfileWeightToLatest } from "@/lib/weight";
import type { DescribedItem, LogDescribedInput } from "./types";

/**
 * Write a reviewed free-form dump into the diary, along with any weight and
 * activity it stated, and save any recipe it asked for. Returns the ids of
 * the recipes saved, so the caller can open one.
 *
 * The meal each group lands in is resolved by name on the day, so a group
 * called "Breakfast" fills the user's Breakfast placeholder rather than
 * opening a second card next to it — the placeholder becomes a real meal
 * at its scheduled time the moment food goes into it.
 *
 * Nutrients are recomputed here from `per100g × grams`. The client's
 * displayed kcal never reaches the database.
 *
 * The meals, recipes, weight and activity are one transaction, so a failure
 * part-way can't leave the meals saved and the retry doubling them.
 *
 * Any food the user picked themselves is remembered for next time (see
 * lib/food-memory.ts), last and best-effort.
 */
export async function logDescribedMeals(
  input: LogDescribedInput
): Promise<{ recipeIds: number[] }> {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);

  const dayKey =
    typeof input.dayKey === "string" && isDayKey(input.dayKey)
      ? input.dayKey
      : dayKeyInTz(tz);
  assertLoggableDay(tz, dayKey);

  const weightKg = input.weightKg ?? null;
  if (
    weightKg != null &&
    (!Number.isFinite(weightKg) ||
      weightKg < WEIGHT_MIN_KG ||
      weightKg > WEIGHT_MAX_KG)
  ) {
    throw new Error("Invalid weight");
  }

  const nowHhmm = timeInputValueInTz(new Date(), tz);

  // Trim to the same caps the parser emits under, so the two can't disagree
  // about how much one dump may write.
  let remaining = MAX_PARSED_ITEMS;
  const take = (items: DescribedItem[] | undefined) => {
    const kept = (items ?? []).slice(0, remaining);
    remaining -= kept.length;
    return kept;
  };
  const groups = (input.meals ?? [])
    .slice(0, MAX_PARSED_MEALS)
    .map((m) => ({ ...m, items: take(m.items) }))
    .filter((m) => m.items.length > 0);

  // Validated up front, like the weight. The items are kept beside their
  // ingredients because an AI food's library id is only known after the
  // save below, and that map is keyed by the item.
  const recipes = (input.recipes ?? [])
    .slice(0, MAX_PARSED_RECIPES)
    .map((r) => ({ ...r, items: take(r.items) }))
    .filter((r) => r.items.length > 0)
    .map((r) => ({
      meta: validateRecipeMeta({
        name: r.name ?? "",
        totalWeightG: r.totalWeightG ?? null,
        servings: r.servings ?? null,
      }),
      items: r.items.map((item) => ({
        item,
        ingredient: validateRecipeIngredient({
          fdcId: item.fdcId,
          name: foodNameOf(item),
          brand: item.brand,
          per100Kcal: item.per100g.kcal,
          per100ProteinG: item.per100g.proteinG,
          per100CarbsG: item.per100g.carbsG,
          per100FatG: item.per100g.fatG,
          grams: item.grams,
        }),
      })),
    }));

  const mealItems = groups.flatMap((g) => g.items);
  const allItems = [
    ...mealItems,
    ...recipes.flatMap((r) => r.items.map((i) => i.item)),
  ];

  // Everything that only reads runs first, off the transaction and in
  // parallel: the two ownership checks, and the AI foods that need a
  // library row before a diary row can point at one. Holding a transaction
  // open across model-latency inserts would be far worse than the harmless
  // orphan an interrupted commit can leave behind.
  const [ownedMealIds, ownedRecipes, savedAiIds] = await Promise.all([
    ownedMealIdSet(
      userId,
      groups.map((g) => g.mealId)
    ),
    ownedRecipeIds(
      db,
      userId,
      mealItems.map((i) => i.recipeId)
    ),
    saveAiFoods(userId, allItems),
  ]);
  // Where a food's row points: a just-saved AI food now has a real library
  // row, and synthetic display ids point nowhere.
  const storedFdcId = (item: DescribedItem) => {
    const savedId = savedAiIds.get(item);
    return savedId != null ? -savedId : persistableFdcId(item.fdcId);
  };

  // One transaction for the whole dump: a half-written breakfast is worse
  // than a failed one, and the retry is a single tap.
  const recipeIds: number[] = [];
  await db.$transaction(async (tx) => {
    // Stamped in order so foods keep the sequence they were described in.
    // Which day a food belongs to comes from its meal, never from this
    // (see lib/food-day.ts), so "now" is safe on a backfilled day.
    let stamp = Date.now();

    for (const meal of groups) {
      let mealId: number;
      if (meal.mealId != null) {
        if (!ownedMealIds.has(meal.mealId)) throw new Error("Meal not found");
        mealId = meal.mealId;
      } else {
        const name =
          cleanMealName(meal.name) || autoMealNameInTz(new Date(), tz);
        const resolved = await resolveMealOnDay(tx, {
          userId,
          tz,
          dayKey,
          name,
          timeHhmm:
            typeof meal.timeHhmm === "string" && isHhmm(meal.timeHhmm)
              ? meal.timeHhmm
              : nowHhmm,
        });
        mealId = resolved.id;
      }

      const rows = meal.items
        .map((item) => {
          const name = foodNameOf(item);
          if (!name) return null;

          const grams = Math.min(
            MAX_PORTION_GRAMS,
            Math.max(0, round1(Number(item.grams) || 0))
          );

          return {
            mealId,
            fdcId: storedFdcId(item),
            // A back-link is only valid for the user's own recipe; a
            // friend's is logged as a snapshot.
            recipeId:
              item.recipeId != null && ownedRecipes.has(item.recipeId)
                ? item.recipeId
                : null,
            name,
            brand: cleanLine(item.brand, 120) || null,
            grams,
            ...storedNutrients(scaleFrom100g(item.per100g, grams)),
            loggedAt: new Date(stamp++),
          };
        })
        .filter((r) => r !== null);

      // One INSERT per meal rather than one per food — nothing reads the
      // created rows back, and a 40-item dump was 40 round-trips inside a
      // transaction with a 5s budget.
      if (rows.length > 0) await tx.food.createMany({ data: rows });
    }

    for (const recipe of recipes) {
      const { id } = await tx.recipe.create({
        data: { userId, ...recipe.meta },
        select: { id: true },
      });
      await tx.recipeIngredient.createMany({
        data: recipe.items.map(({ item, ingredient }, position) => ({
          ...ingredient,
          fdcId: storedFdcId(item),
          recipeId: id,
          position,
        })),
      });
      recipeIds.push(id);
    }

    if (weightKg != null) {
      await tx.weightLog.create({
        data: {
          userId,
          weightKg: round1(weightKg),
          loggedAt: instantWithinDayInTz(tz, dayKey),
        },
      });
    }
    if (input.activity) {
      await saveStatedActivity(tx, userId, tz, dayKey, input.activity);
    }
  });

  // Saved by now, so nothing below may fail the action: the user would press
  // Save again and log it all twice.
  if (weightKg != null) {
    await syncProfileWeightToLatest(userId).catch((err) =>
      console.error("[describe] couldn't update the profile's weight", err)
    );
  }

  // After the response, and never fatal: the save is done, and a pick that
  // isn't remembered only costs the user a tap next time.
  const picks = allItems.flatMap((item) => {
    const r = item.remember;
    if (!r) return [];
    return [
      {
        query: r.query,
        brand: r.brand,
        food: {
          fdcId: storedFdcId(item),
          recipeId: item.recipeId ?? r.friendRecipeId,
          name: foodNameOf(item),
          brand: item.brand,
          dataType: r.dataType,
          per100g: item.per100g,
          servingSizeG: r.servingSizeG,
          servingLabel: r.servingLabel,
        },
      },
    ];
  });
  if (picks.length > 0) {
    after(() =>
      rememberFoods(userId, picks).catch((err) =>
        console.error("[describe] couldn't remember picks", err)
      )
    );
  }

  revalidateDiary("/diary", "/add", "/weight");
  if (recipeIds.length > 0) revalidatePath("/recipes");
  return { recipeIds };
}

/** A food's name as stored, the same in a meal and in a recipe: title-cased
 *  so the diary reads consistently, except a recipe's own name, whose
 *  capitalisation the user chose. Empty when there's no name at all. */
function foodNameOf(item: DescribedItem): string {
  const raw = cleanLine(item.name, 200);
  return raw && !item.verbatimName ? titleCase(raw) : raw;
}

/**
 * Lay the stated figures over the day's existing ones. Writing them alone
 * would wipe the rest: "lifted 45 min" mustn't cost the steps already there.
 */
async function saveStatedActivity(
  tx: Prisma.TransactionClient,
  userId: string,
  tz: string,
  dayKey: string,
  input: DayActivityInput
): Promise<void> {
  const stated = statedActivity(input);
  if (!stated) return;

  const profile = await tx.profile.findUnique({ where: { userId } });
  if (!profile) return;
  const current = await tx.activityLog.findUnique({
    where: { userId_dayKey: { userId, dayKey } },
  });

  // `manual` stops the watch's sync from rewriting the day (lib/health-sync.ts).
  // When the watch is already sending this day's total, a stated workout is
  // inside that total, so the day stays the watch's: fencing it off at noon
  // would lose the afternoon. Only a stated total replaces the watch's.
  const watchCounts =
    profile.healthSync &&
    current?.manual === false &&
    current.activeKcal != null &&
    stated.activeKcal == null;

  const fields = {
    ...activityLogFields(
      profile,
      {
        steps: stated.steps ?? current?.steps,
        liftingMin: stated.liftingMin ?? current?.liftingMin,
        cardioMin: stated.cardioMin ?? current?.cardioMin,
        activeKcal: stated.activeKcal ?? current?.activeKcal,
      },
      dayKey < dayKeyInTz(tz) ? current?.bmrKcal : null
    ),
    manual: !watchCounts,
    source: watchCounts ? current.source : null,
  };
  await tx.activityLog.upsert({
    where: { userId_dayKey: { userId, dayKey } },
    create: { userId, dayKey, ...fields },
    update: fields,
  });
}

/** Which of the named meals this user actually owns. */
async function ownedMealIdSet(
  userId: string,
  ids: (number | null)[]
): Promise<Set<number>> {
  const wanted = Array.from(
    new Set(ids.filter((id): id is number => id != null))
  );
  if (wanted.length === 0) return new Set();
  const rows = await db.meal.findMany({
    where: { id: { in: wanted }, userId },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
}

/**
 * Save every AI-researched food in the dump to the shared library, keyed by
 * the item it came from. Concurrent — these are independent inserts.
 *
 * A food whose numbers the guards reject is skipped rather than failing the
 * dump: it still gets logged, just as an unlinked snapshot.
 */
async function saveAiFoods(
  userId: string,
  items: DescribedItem[]
): Promise<Map<DescribedItem, number>> {
  const aiItems = items.filter((i) => i.ai != null);
  const results = await Promise.allSettled(
    aiItems.map((item) =>
      saveAiFood(userId, {
        name: item.name,
        kcal: item.per100g.kcal,
        proteinG: item.per100g.proteinG,
        carbsG: item.per100g.carbsG,
        fatG: item.per100g.fatG,
        servingSizeG: item.ai!.servingSizeG,
        servingLabel: item.ai!.servingLabel,
        aiModel: item.ai!.aiModel,
        aiSources: item.ai!.aiSources,
      })
    )
  );

  const saved = new Map<DescribedItem, number>();
  results.forEach((result, i) => {
    if (result.status === "fulfilled") saved.set(aiItems[i], result.value);
    else console.error("[describe] couldn't save AI food", aiItems[i].name, result.reason);
  });
  return saved;
}
