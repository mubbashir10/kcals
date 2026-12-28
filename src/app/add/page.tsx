import type { Metadata } from "next";

import { db } from "@/lib/db";
import { requireProfile } from "@/lib/session";
import { AddFoodClient, type MealOption } from "./add-food-client";
import type { SearchFood } from "@/lib/use-food-search";
import { customFoodToResult, visibleRecipeResult } from "@/lib/food-search";
import { joinableMealWindow } from "@/lib/meal-target";
import {
  autoMealNameInTz,
  dayKeyInTz,
  dayRange,
  isDayKey,
  isHhmm,
} from "@/lib/clock";

export const metadata: Metadata = { title: "Add food" };

export const dynamic = "force-dynamic";

// Build the preselected food for an "Add to meal" deep-link (?recipeId= or
// ?customFoodId=), so the portion sheet opens straight away. Returns null
// when the id is missing or doesn't resolve to one of the user's items.
async function loadPreselected(
  userId: string,
  recipeId: number | null,
  customFoodId: number | null
): Promise<SearchFood | null> {
  // Own recipe → link back via recipeId. A friend's recipe → allowed if
  // confirmed friends, but logged as a snapshot (ownerName, no recipeId).
  if (recipeId != null) return visibleRecipeResult(userId, recipeId);
  if (customFoodId != null) {
    const c = await db.customFood.findUnique({ where: { id: customFoodId } });
    return c && customFoodToResult(c, userId);
  }
  return null;
}

export default async function AddPage({
  searchParams,
}: {
  searchParams: Promise<{
    meal?: string;
    day?: string;
    recipeId?: string;
    customFoodId?: string;
    newMeal?: string;
    time?: string;
  }>;
}) {
  const { userId, profile } = await requireProfile();
  const tz = profile.timezone || "UTC";
  const now = new Date();

  const sp = await searchParams;
  const requestedMealId = sp.meal ? parseInt(sp.meal, 10) : null;
  const recipeId = sp.recipeId ? parseInt(sp.recipeId, 10) : null;
  const customFoodId = sp.customFoodId ? parseInt(sp.customFoodId, 10) : null;

  // Default-meal placeholder deep-link: pre-target a new meal at its time.
  const initialNewMeal =
    sp.newMeal && sp.newMeal.trim() && sp.time && isHhmm(sp.time)
      ? { name: sp.newMeal.trim().slice(0, 60), time: sp.time }
      : null;

  // Which day are we adding to? A `?day=` in the past scopes the whole flow to
  // it; anything else (a future or impossible date) means today.
  const todayKey = dayKeyInTz(tz, now);
  const dayParam =
    sp.day && isDayKey(sp.day) && sp.day < todayKey ? sp.day : null;

  const { start, end } = dayRange(tz, dayParam ?? todayKey);

  const [preselected, meals] = await Promise.all([
    loadPreselected(
      userId,
      Number.isFinite(recipeId) ? recipeId : null,
      Number.isFinite(customFoodId) ? customFoodId : null
    ),
    db.meal.findMany({
      where: { userId, loggedAt: { gte: start, lt: end } },
      orderBy: { loggedAt: "desc" },
      include: { foods: { select: { kcal: true } } },
    }),
  ]);

  // Pick the default target:
  //   1. ?meal=<id> if it exists in the day's meals
  //   2. (today only) most recent meal within the join window
  //   3. otherwise null (creates a new meal)
  const requestedExists =
    requestedMealId != null && meals.some((m) => m.id === requestedMealId);
  const joinable = joinableMealWindow(tz, todayKey, now);
  const autoTargetId = requestedExists
    ? requestedMealId
    : dayParam
    ? null
    : meals.find(
        (m) => m.loggedAt >= joinable.gte && m.loggedAt <= joinable.lte
      )?.id ?? null;

  const mealOptions: MealOption[] = meals.map((m) => ({
    id: m.id,
    name: m.name,
    loggedAt: m.loggedAt.toISOString(),
    foodCount: m.foods.length,
    kcal: m.foods.reduce((a, f) => a + f.kcal, 0),
  }));

  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden
        className="ambient pointer-events-none absolute inset-x-0 top-0 -z-10 h-[480px]"
      />
      <AddFoodClient
        meals={mealOptions}
        autoTargetId={autoTargetId}
        suggestedNewMealName={autoMealNameInTz(now, tz)}
        timezone={tz}
        dayKey={dayParam}
        preselected={preselected}
        initialNewMeal={initialNewMeal}
      />
    </div>
  );
}
