"use server";

import { db } from "@/lib/db";
import {
  autoMealNameInTz,
  dayKeyInTz,
  dayRange,
  instantOnDayInTz,
  instantWithinDayInTz,
  isDayKey,
  isHhmm,
  timeInputValueInTz,
} from "@/lib/clock";
import { getProfileTimezone } from "@/lib/clock.server";
import { placeholderMealsForDay } from "@/lib/default-meals";
import {
  assertLoggableDay,
  cleanMealName,
  lockForUser,
  resolveMealOnDay,
} from "@/lib/meal-target";
import { requireUserId } from "@/lib/session";
import { revalidateDiary } from "@/lib/revalidate";

function revalidateMeals() {
  revalidateDiary("/diary");
}

// The same request twice within this long is a double tap, or a retry of one
// whose answer got lost — not a second meal.
const REPEAT_WINDOW_MS = 10_000;

export async function createMeal(name?: string, dayKey?: string | null) {
  const userId = await requireUserId();
  const typed = cleanMealName(name);

  let tz: string | undefined;
  let loggedAt: Date | undefined;
  if (dayKey) {
    tz = await getProfileTimezone(userId);
    assertLoggableDay(tz, dayKey);
    loggedAt = instantWithinDayInTz(tz, dayKey);
  }

  let resolved = typed;
  if (resolved.length === 0) {
    tz ??= await getProfileTimezone(userId);
    resolved = autoMealNameInTz(loggedAt ?? new Date(), tz);
  }
  await db.$transaction(async (tx) => {
    await lockForUser(tx, userId, "meals");
    const at = loggedAt ?? new Date();
    const repeat = await tx.meal.findFirst({
      where: {
        userId,
        name: resolved,
        foods: { none: {} },
        createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
        // On this day, not merely just now: the same name on another day is
        // another meal. (Past-day meals land on the current minute.)
        loggedAt: {
          gte: new Date(at.getTime() - 60_000 - REPEAT_WINDOW_MS),
          lte: new Date(at.getTime() + 60_000),
        },
      },
      select: { id: true },
    });
    if (!repeat) {
      await tx.meal.create({ data: { userId, name: resolved, loggedAt } });
    }
  });
  revalidateMeals();
}

// MealOption isn't exported; consumers derive it from the action's return type.
type MealOption = {
  /** Stable identity for React keys + selection, real or not. */
  key: string;
  /** null for a default-meal placeholder — no row exists until it's used. */
  id: number | null;
  name: string | null;
  /** Set only on placeholders: the template time to create the meal at. */
  timeHhmm: string | null;
  loggedAt: string;
  kcal: number;
  foodCount: number;
};

/**
 * Meals on a given calendar day (in the user's tz), for the "move/copy a food
 * into a meal" picker.
 *
 * Today's unused default meals are included as placeholders. They have no row
 * yet — the day list renders them as empty cards — but you must still be able
 * to move food into one, so they're offered here and materialized on use via
 * `ensureMealOnDay`.
 */
export async function listMealsOnDay(dayKey: string): Promise<MealOption[]> {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);
  if (!isDayKey(dayKey)) throw new Error("Invalid date");
  const { start, end } = dayRange(tz, dayKey);

  const todayKey = dayKeyInTz(tz);
  const [meals, defaults] = await Promise.all([
    db.meal.findMany({
      where: { userId, loggedAt: { gte: start, lt: end } },
      orderBy: { loggedAt: "asc" },
      select: {
        id: true,
        name: true,
        loggedAt: true,
        foods: { select: { kcal: true } },
      },
    }),
    dayKey === todayKey
      ? db.defaultMeal.findMany({
          where: { userId },
          orderBy: { position: "asc" },
          select: { name: true, timeHhmm: true },
        })
      : Promise.resolve([]),
  ]);

  const placeholders = placeholderMealsForDay({
    defaults,
    realMealNames: meals.map((m) => m.name),
    dayKey,
    todayKey,
    tz,
  });

  const options: MealOption[] = [
    ...meals.map((m) => ({
      key: `meal:${m.id}`,
      id: m.id as number | null,
      name: m.name,
      timeHhmm: null,
      loggedAt: m.loggedAt.toISOString(),
      kcal: Math.round(m.foods.reduce((a, f) => a + f.kcal, 0)),
      foodCount: m.foods.length,
    })),
    ...placeholders.map((p) => ({
      key: `default:${p.name}`,
      id: null,
      name: p.name,
      timeHhmm: p.timeHhmm,
      loggedAt: p.loggedAt.toISOString(),
      kcal: 0,
      foodCount: 0,
    })),
  ];
  options.sort((a, b) => a.loggedAt.localeCompare(b.loggedAt));
  return options;
}

/**
 * Resolve a default-meal placeholder to a real meal id, creating the row on
 * first use. Matches on name (case-insensitive), the same rule that decides
 * whether a placeholder is already "satisfied" — so this is idempotent, and
 * resolveMealOnDay's lock keeps a double-click from producing two meals.
 *
 * Without a `timeHhmm`, a meal that has to be created goes at the user's usual
 * time for it — their default meal of that name — or else now.
 */
export async function ensureMealOnDay(
  dayKey: string,
  name: string,
  timeHhmm?: string
): Promise<number> {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);
  assertLoggableDay(tz, dayKey);
  if (timeHhmm && !isHhmm(timeHhmm)) throw new Error("Invalid time");

  const usual = timeHhmm
    ? null
    : await db.defaultMeal.findFirst({
        where: { userId, name: { equals: cleanMealName(name), mode: "insensitive" } },
        select: { timeHhmm: true },
      });
  const { id, created } = await db.$transaction((tx) =>
    resolveMealOnDay(tx, {
      userId,
      tz,
      dayKey,
      name,
      timeHhmm: timeHhmm ?? usual?.timeHhmm ?? timeInputValueInTz(new Date(), tz),
    })
  );
  if (created) revalidateMeals();
  return id;
}

export async function updateMeal(
  id: number,
  patch: { name?: string; loggedAt?: Date }
) {
  const userId = await requireUserId();
  const data: { name?: string | null; loggedAt?: Date } = {};
  if (patch.name !== undefined) {
    data.name = cleanMealName(patch.name) || null;
  }
  if (patch.loggedAt) {
    const at = new Date(patch.loggedAt);
    if (Number.isNaN(at.getTime())) throw new Error("Invalid time");
    const tz = await getProfileTimezone(userId);
    // By day, like moveMeal: later today is fine, tomorrow isn't.
    assertLoggableDay(tz, dayKeyInTz(tz, at));
    data.loggedAt = at;
  }
  const { count } = await db.meal.updateMany({ where: { id, userId }, data });
  if (count === 0) throw new Error("Meal not found");
  revalidateMeals();
}

// Wipe a day back to empty: delete every meal logged on `dayKey` (in the
// user's timezone), taking their foods with them by cascade. A food belongs
// to its meal's day, never its own timestamp (see lib/food-day.ts), so the
// day's meals ARE the day's food — a food stamped after midnight goes with
// the meal it sits in, and nothing logged against another day is touched.
// Activity, weight and the day's defaults are left alone; the untouched
// default meals reappear as placeholders, which is what makes it a reset.
// Returns how many meals went.
export async function resetDay(dayKey: string): Promise<number> {
  const userId = await requireUserId();
  if (!isDayKey(dayKey)) throw new Error("Invalid date");
  const tz = await getProfileTimezone(userId);
  const { start, end } = dayRange(tz, dayKey);
  const { count } = await db.meal.deleteMany({
    where: { userId, loggedAt: { gte: start, lt: end } },
  });
  revalidateMeals();
  return count;
}

/** Whether there was a meal to delete. Already gone isn't an error here — it's
 *  what the user asked for — but an assistant needs to know (see mcp/). */
export async function deleteMeal(id: number): Promise<boolean> {
  const userId = await requireUserId();
  const { count } = await db.meal.deleteMany({ where: { id, userId } });
  revalidateMeals();
  return count > 0;
}

// Move a meal to another calendar day and/or time. `dayKey` is "YYYY-MM-DD"
// and `hhmm` is "HH:mm", both interpreted in the user's timezone. The foods are
// re-stamped a millisecond apart to keep their order within the meal; which day
// they count towards follows the meal (see lib/food-day.ts).
export async function moveMeal(id: number, dayKey: string, hhmm: string) {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);
  assertLoggableDay(tz, dayKey);
  if (!isHhmm(hhmm)) throw new Error("Invalid time");
  const loggedAt = instantOnDayInTz(tz, dayKey, hhmm);

  const meal = await db.meal.findFirst({
    where: { id, userId },
    select: { id: true, foods: { orderBy: { loggedAt: "asc" }, select: { id: true } } },
  });
  if (!meal) throw new Error("Meal not found");

  await db.meal.update({
    where: { id: meal.id },
    data: {
      loggedAt,
      foods: {
        update: meal.foods.map((f, i) => ({
          where: { id: f.id },
          data: { loggedAt: new Date(loggedAt.getTime() + i) },
        })),
      },
    },
  });
  revalidateMeals();
}

// Duplicate a meal (and all its foods) onto `dayKey` at `hhmm`. The same day
// is allowed — that's how you clone a meal you eat regularly. Food nutrient
// values are stored as snapshots, so a straight copy stays correct.
export async function copyMeal(id: number, dayKey: string, hhmm: string) {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);
  assertLoggableDay(tz, dayKey);
  if (!isHhmm(hhmm)) throw new Error("Invalid time");
  const loggedAt = instantOnDayInTz(tz, dayKey, hhmm);

  const source = await db.meal.findFirst({
    where: { id, userId },
    include: { foods: { orderBy: { loggedAt: "asc" } } },
  });
  if (!source) throw new Error("Meal not found");

  // Stamp the copied foods at the new time, nudged a millisecond apart so they
  // keep their original order.
  await db.$transaction(async (tx) => {
    await lockForUser(tx, userId, "meals");
    const repeat = await tx.meal.findFirst({
      where: {
        userId,
        name: source.name,
        loggedAt,
        createdAt: { gte: new Date(Date.now() - REPEAT_WINDOW_MS) },
        id: { not: source.id },
      },
      select: { id: true },
    });
    if (repeat) return;
    await tx.meal.create({
      data: {
        userId,
        name: source.name,
        loggedAt,
        foods: {
          create: source.foods.map((f, i) => ({
            fdcId: f.fdcId,
            recipeId: f.recipeId,
            name: f.name,
            brand: f.brand,
            grams: f.grams,
            kcal: f.kcal,
            proteinG: f.proteinG,
            carbsG: f.carbsG,
            fatG: f.fatG,
            loggedAt: new Date(loggedAt.getTime() + i),
          })),
        },
      },
    });
  });
  revalidateMeals();
}
