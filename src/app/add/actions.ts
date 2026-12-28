"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import {
  autoMealNameInTz,
  dayKeyInTz,
  instantOnDayInTz,
  instantWithinDayInTz,
  isHhmm,
} from "@/lib/clock";
import { getProfileTimezone } from "@/lib/clock.server";
import { saveAiFood, type AiFoodDraft } from "@/lib/ai-food";
import { cleanLine } from "@/lib/food-format";
import {
  assertLoggableDay,
  cleanMealName,
  joinableMealWindow,
  lockForUser,
  resolveMealOnDay,
} from "@/lib/meal-target";
import {
  MAX_LOGGED_KCAL,
  MAX_MACRO_G,
  MAX_PORTION_GRAMS,
  storedNutrients,
} from "@/lib/nutrition";
import { ownedRecipeIds } from "@/lib/recipe-link";
import { requireUserId } from "@/lib/session";
import { persistableFdcId } from "@/lib/utils";
import { revalidateDiary } from "@/lib/revalidate";

/** One meal's worth, and then some. */
const MAX_FOODS_PER_LOG = 100;

/**
 * One food as it may be stored: named columns only, every figure in range.
 * This is a public endpoint and the types above aren't enforced at runtime —
 * spreading the input would let a caller choose the row's id, and claim the
 * ones everybody else's next foods are about to be given.
 */
function foodRow(input: LogFoodInput) {
  const name = cleanLine(input.name, 200);
  if (!name) throw new Error("Food name is required");
  const inRange = (n: number, max: number) =>
    typeof n === "number" && n >= 0 && n <= max;
  if (!inRange(input.grams, MAX_PORTION_GRAMS)) {
    throw new Error("Invalid serving size");
  }
  if (
    !inRange(input.kcal, MAX_LOGGED_KCAL) ||
    ![input.proteinG, input.carbsG, input.fatG].every((g) =>
      inRange(g, MAX_MACRO_G)
    )
  ) {
    throw new Error("Invalid nutrition");
  }
  return {
    // Synthetic display-only ids are stored as null: no real reference.
    fdcId: persistableFdcId(input.fdcId),
    name,
    brand: cleanLine(input.brand, 120) || null,
    grams: input.grams,
    ...storedNutrients(input),
  };
}

export type LogFoodInput = {
  fdcId: number | null;
  /** Set when this row was logged via a Recipe — links the diary back. */
  recipeId?: number | null;
  name: string;
  brand: string | null;
  grams: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
};

export type LogFoodOptions = {
  /** Append to this existing meal. */
  mealId?: number | null;
  /** Create a brand-new meal with this name (only used when mealId is null/undefined). */
  newMealName?: string | null;
  /**
   * Local time (HH:MM) to pin a newly-created meal at — used when logging into
   * a default-meal placeholder so the meal lands at its scheduled time rather
   * than the current wall-clock. Ignored unless a new meal is created.
   */
  newMealTime?: string | null;
  /**
   * Calendar day (YYYY-MM-DD) for a newly-created meal. `null`/omitted means
   * today. Ignored when appending to an existing meal — that meal already has
   * its day.
   */
  dayKey?: string | null;
};

/**
 * Adds a food to the user's log.
 * - If `mealId` is provided, the food joins that meal (validated to belong
 *   to the signed-in user).
 * - Else if `newMealName` is provided, a new meal opens with that name. With
 *   `newMealTime` too it's a default meal's placeholder, which fills the meal
 *   of that name if the day has gained one since the page rendered.
 * - Else auto-grouping kicks in: join a meal from the last 2 hours of today,
 *   or open a new auto-named one.
 */
export async function logFood(
  input: LogFoodInput,
  options: LogFoodOptions = {}
): Promise<{ mealId: number; createdMeal: boolean }> {
  return logFoods([input], options);
}

/**
 * `logFood` for several foods eaten together: one meal, one transaction —
 * a half-written meal is worse than a failed one, since retrying it would
 * log the first half twice. Used by the MCP log_foods tool.
 */
export async function logFoods(
  inputs: LogFoodInput[],
  options: LogFoodOptions = {}
): Promise<{ mealId: number; createdMeal: boolean }> {
  if (inputs.length === 0) throw new Error("Nothing to log");
  if (inputs.length > MAX_FOODS_PER_LOG) throw new Error("Too many foods at once");
  const rows = inputs.map(foodRow);
  const userId = await requireUserId();
  const dayKey = options.dayKey ?? null;

  // Everything a new meal needs — timezone, the future-date guard, the
  // pinned instant, the name — is resolved up front. These are reads that
  // don't depend on the mutation, so keeping them out of the transaction
  // below keeps it short and off a second connection. Only needed when we
  // might open a meal (appending to an existing one carries its own day).
  const tz = options.mealId ? null : await getProfileTimezone(userId);
  if (tz && dayKey) assertLoggableDay(tz, dayKey);
  // A scheduled time (from a default-meal placeholder) pins the new meal at
  // HH:MM on its day; otherwise a past day lands at the current time-of-day,
  // and "today" falls back to now().
  const newMealTime =
    typeof options.newMealTime === "string" && isHhmm(options.newMealTime)
      ? options.newMealTime
      : null;
  let loggedAt: Date | undefined;
  if (tz && newMealTime) {
    loggedAt = instantOnDayInTz(tz, dayKey ?? dayKeyInTz(tz, new Date()), newMealTime);
  } else if (tz && dayKey) {
    loggedAt = instantWithinDayInTz(tz, dayKey);
  }
  const typedName = cleanMealName(options.newMealName);
  const mealName = tz
    ? typedName || autoMealNameInTz(loggedAt ?? new Date(), tz)
    : "";

  // Resolving/creating the meal and inserting the food run in one transaction
  // so a failed food insert can never leave behind an empty orphan meal — the
  // exact failure mode that, with a silent client error, made retries pile up
  // duplicate empty meals.
  const result = await db.$transaction(async (tx) => {
    let mealId: number;
    let createdMeal = false;

    if (options.mealId) {
      // Confirm the meal belongs to this user.
      const owned = await tx.meal.findFirst({
        where: { id: options.mealId, userId },
        select: { id: true },
      });
      if (!owned) {
        throw new Error("Meal not found");
      }
      mealId = owned.id;
    } else if (tz && typedName && newMealTime) {
      const meal = await resolveMealOnDay(tx, {
        userId,
        tz,
        dayKey: dayKey ?? dayKeyInTz(tz),
        name: typedName,
        timeHhmm: newMealTime,
      });
      mealId = meal.id;
      createdMeal = meal.created;
    } else if (typeof options.newMealName === "string") {
      const meal = await tx.meal.create({
        data: { userId, name: mealName, loggedAt },
      });
      mealId = meal.id;
      createdMeal = true;
    } else {
      // auto-grouping (default). Only joins a recent meal when logging "today" —
      // the 2h window is relative to now, so a past day never matches and we
      // open a fresh meal pinned to that day instead. Locked, so foods logged
      // side by side land in one meal rather than opening one each.
      await lockForUser(tx, userId, "meals");
      let meal =
        dayKey || !tz
          ? null
          : await tx.meal.findFirst({
              where: {
                userId,
                loggedAt: joinableMealWindow(tz, dayKeyInTz(tz), new Date()),
              },
              orderBy: { loggedAt: "desc" },
            });
      if (!meal) {
        meal = await tx.meal.create({
          data: { userId, name: mealName, loggedAt },
        });
        createdMeal = true;
      }
      mealId = meal.id;
    }

    const owned = await ownedRecipeIds(
      tx,
      userId,
      inputs.map((i) => i.recipeId)
    );
    const ownedRecipe = (id: number | null | undefined) =>
      id != null && owned.has(id) ? id : null;
    const base = Date.now();
    await tx.food.createMany({
      data: rows.map((row, i) => ({
        ...row,
        recipeId: ownedRecipe(inputs[i].recipeId),
        mealId,
        // A millisecond apart, so a batch keeps its order within the meal.
        loggedAt: new Date(base + i),
      })),
    });

    return { mealId, createdMeal };
  });

  revalidateDiary("/diary");
  // No redirect: the user often logs several foods in a row, so the client
  // keeps them on the search page and just closes the dialog. We hand back the
  // meal id so a follow-up add can append to this same meal instead of opening
  // a duplicate one — and whether a meal was created, so the client only
  // refetches the meal picker when there's actually a new chip to show.
  return result;
}

/** The payload saveAiFood takes — named for its caller, defined once. */
export type ApproveAiFoodInput = AiFoodDraft;

/**
 * Persists an AI-generated food estimate as a CustomFood with
 * source='AI'. Called when the user taps an AI search result — the tap
 * itself is the approval gate. Returns the new row's id so the client
 * can immediately drive the portion dialog against a real DB record.
 */
export async function approveAiFood(input: ApproveAiFoodInput): Promise<number> {
  const userId = await requireUserId();
  const id = await saveAiFood(userId, input);
  revalidatePath("/add");
  return id;
}
