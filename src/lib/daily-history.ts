// Per-day historical aggregates for the user. Powers /calories, the projection
// on /weight, and the assistant's get_history.
//
// Goal handling: goalType / goalPace / trackKcal live on Profile and are
// NOT snapshotted per day (see day-energy.ts). For each historical day we
// reuse the day's stored TDEE/BMR snapshot when present and fall back to a
// freshly computed estimate from the current profile when not. The resulting
// goal/macro targets are therefore "what today's settings would have meant
// for that day" — accurate forward but not retroactive across goal changes.

import { db } from "@/lib/db";
import { dayKeyInTz, shiftDayKey, startOfDayForDayKey } from "@/lib/clock";
import {
  ACTIVITY_BURN_SELECT,
  ACTIVITY_INPUT_SELECT,
  dayBurnColumns,
  dayHasOwnActivity,
} from "@/lib/daily-snapshot";
import {
  FOOD_MEAL_DAY_SELECT,
  foodDayKey,
  foodsOfMealsInRange,
} from "@/lib/food-day";
import type { MacroGoals } from "@/lib/macros";
import { dayTargetsFor, resolveGoal } from "@/lib/day-energy";
import type { GoalPace, GoalType } from "@/lib/goal";

export type DayConsumed = {
  kcal: number;
  protein: number;
  carbs: number;
  fat: number;
};

export type DailyHistoryEntry = {
  dayKey: string; // "YYYY-MM-DD" in the user's timezone
  consumed: DayConsumed;
  foodCount: number;
  calorieGoal: number;
  macroGoals: MacroGoals;
  bmrKcal: number;
  tdeeKcal: number;
  weightKg: number | null;
  hasFood: boolean;
  hasActivity: boolean;
  hasWeight: boolean;
};

export type DailyHistoryResult = {
  profile: Awaited<ReturnType<typeof db.profile.findUnique>>;
  tz: string;
  entries: DailyHistoryEntry[];
  goalType: GoalType;
  goalPace: GoalPace | null;
  kcalOffset: number;
};

// Today plus the `sinceDays` calendar days before it, whole days only. Defaults
// to ~1 year — chart + list want a reasonable window without paging. Only days
// with something logged appear.
export async function loadDailyHistory(
  userId: string,
  sinceDays: number = 365,
  now: Date = new Date()
): Promise<DailyHistoryResult | null> {
  const profile = await db.profile.findUnique({ where: { userId } });
  if (!profile) return null;

  const tz = profile.timezone || "UTC";
  const todayKey = dayKeyInTz(tz, now);
  const startKey = shiftDayKey(todayKey, -sinceDays);
  const since = startOfDayForDayKey(tz, startKey);

  const [foods, activityLogs, weightLogs] = await Promise.all([
    db.food.findMany({
      where: foodsOfMealsInRange(userId, since),
      select: {
        kcal: true,
        proteinG: true,
        carbsG: true,
        fatG: true,
        ...FOOD_MEAL_DAY_SELECT,
      },
    }),
    db.activityLog.findMany({
      where: { userId, dayKey: { gte: startKey } },
      select: { dayKey: true, ...ACTIVITY_BURN_SELECT, ...ACTIVITY_INPUT_SELECT },
    }),
    db.weightLog.findMany({
      where: { userId, loggedAt: { gte: since } },
      orderBy: { loggedAt: "asc" },
      select: { weightKg: true, loggedAt: true },
    }),
  ]);

  const foodByDay = new Map<string, DayConsumed & { count: number }>();
  for (const f of foods) {
    const key = foodDayKey(tz, f);
    const ex =
      foodByDay.get(key) ??
      { kcal: 0, protein: 0, carbs: 0, fat: 0, count: 0 };
    ex.kcal += f.kcal;
    ex.protein += f.proteinG;
    ex.carbs += f.carbsG;
    ex.fat += f.fatG;
    ex.count += 1;
    foodByDay.set(key, ex);
  }

  const activityByDay = new Map(activityLogs.map((a) => [a.dayKey, a]));

  // Keep the latest weigh-in on each day (loggedAt asc above means later
  // entries overwrite earlier ones).
  const weightByDay = new Map<string, number>();
  for (const w of weightLogs) {
    const key = dayKeyInTz(tz, w.loggedAt);
    weightByDay.set(key, w.weightKg);
  }

  const goal = resolveGoal(profile);
  // Profile-level settings bound once; the per-day call only takes the day's
  // own BMR/TDEE.
  const targetsForDay = dayTargetsFor(profile);

  // Opening the app writes a row just to hold the day's burn, so a row alone
  // isn't something logged.
  const allKeys = new Set<string>([
    ...foodByDay.keys(),
    ...activityLogs.filter(dayHasOwnActivity).map((a) => a.dayKey),
    ...weightByDay.keys(),
  ]);

  const entries: DailyHistoryEntry[] = Array.from(allKeys)
    .sort((a, b) => b.localeCompare(a))
    .map((dayKey) => {
      const f = foodByDay.get(dayKey);
      const consumed: DayConsumed = f
        ? { kcal: f.kcal, protein: f.protein, carbs: f.carbs, fat: f.fat }
        : { kcal: 0, protein: 0, carbs: 0, fat: 0 };
      const foodCount = f?.count ?? 0;

      const activity = activityByDay.get(dayKey) ?? null;
      const burn = dayBurnColumns(profile, activity, dayKey === todayKey);
      const targets = targetsForDay(burn.bmrKcal, burn.tdeeKcal);
      const weightKg = weightByDay.get(dayKey) ?? null;

      return {
        dayKey,
        consumed,
        foodCount,
        calorieGoal: targets.calorieGoal,
        macroGoals: targets.macroGoals,
        bmrKcal: targets.bmrKcal,
        tdeeKcal: targets.tdeeKcal,
        weightKg,
        hasFood: !!f,
        hasActivity: dayHasOwnActivity(activity),
        hasWeight: weightByDay.has(dayKey),
      };
    });

  return { profile, tz, entries, ...goal };
}
