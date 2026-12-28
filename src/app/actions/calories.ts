"use server";

import { db } from "@/lib/db";
import type { Prisma } from "@/generated/prisma/client";
import {
  instantOnDayInTz,
  isFutureDayKey,
  shiftDayKey,
  startOfDayForDayKey,
} from "@/lib/clock";
import {
  FOOD_MEAL_DAY_SELECT,
  foodDayKey,
  foodsOfMealsInRange,
} from "@/lib/food-day";
import { getProfileTimezone } from "@/lib/clock.server";
import { requireUserId } from "@/lib/session";
import { round1 } from "@/lib/utils";
import { revalidateDiary } from "@/lib/revalidate";
import { isImportableKcal, type CaloriesCsvRow } from "@/lib/calories-csv";
import { MAX_IMPORT_ROWS, resolveCsvDate } from "@/lib/csv";
import { clampMacroG } from "@/lib/nutrition";

// NOTE: this file is "use server" — it may only export async functions. The
// client derives the result types via `Awaited<ReturnType<...>>`.

type ClassifiedDay = {
  dayKey: string;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
};

type Classification = {
  // Days clear to import: valid, not in the future, no existing food.
  toCreate: ClassifiedDay[];
  // Days skipped because they already have logged food — never overwritten.
  existingDays: string[];
  // Rows dropped: bad date, unusable kcal, future date, a second row for a day
  // already claimed earlier in the same file, or past the row limit.
  invalid: number;
};

// Shared by preview and import so the numbers the user confirms are the numbers
// that get written. Import re-runs this (not the cached preview) so a day that
// gained food between preview and confirm is still protected.
async function classify(
  client: Pick<Prisma.TransactionClient, "food">,
  userId: string,
  tz: string,
  rows: CaloriesCsvRow[]
): Promise<Classification> {
  const byDay = new Map<string, ClassifiedDay>();
  let invalid = Math.max(0, rows.length - MAX_IMPORT_ROWS);

  for (const r of rows.slice(0, MAX_IMPORT_ROWS)) {
    const date = typeof r.date === "string" ? resolveCsvDate(tz, r.date) : null;
    const kcal = round1(r.kcal);
    if (!date || !isImportableKcal(kcal)) {
      invalid++;
      continue;
    }
    const { dayKey } = date;
    if (isFutureDayKey(tz, dayKey) || byDay.has(dayKey)) {
      invalid++; // future day, or a duplicate row for a day already taken
      continue;
    }
    byDay.set(dayKey, {
      dayKey,
      kcal,
      proteinG: clampMacroG(r.proteinG),
      carbsG: clampMacroG(r.carbsG),
      fatG: clampMacroG(r.fatG),
    });
  }

  const candidates = [...byDay.values()];
  if (candidates.length === 0) return { toCreate: [], existingDays: [], invalid };

  // Which candidate days already have food? One range query over the span,
  // then bucket the hits by day. A day with any Food is off-limits. The end of
  // the range is the *start of the day after* the last candidate — shifting the
  // day key (not adding 24h) so a DST-long day doesn't clip its final hour.
  const dayKeys = candidates.map((c) => c.dayKey).sort();
  const rangeStart = startOfDayForDayKey(tz, dayKeys[0]);
  const rangeEnd = startOfDayForDayKey(
    tz,
    shiftDayKey(dayKeys[dayKeys.length - 1], 1)
  );
  const existing = await client.food.findMany({
    where: foodsOfMealsInRange(userId, rangeStart, rangeEnd),
    select: FOOD_MEAL_DAY_SELECT,
  });
  const daysWithFood = new Set(existing.map((f) => foodDayKey(tz, f)));

  const toCreate: ClassifiedDay[] = [];
  const existingDays: string[] = [];
  for (const c of candidates) {
    if (daysWithFood.has(c.dayKey)) existingDays.push(c.dayKey);
    else toCreate.push(c);
  }
  return { toCreate, existingDays, invalid };
}

// Dry-run for the dialog: classify without writing, so the user sees the three
// buckets (importable / already-have-entries / invalid) before confirming.
export async function previewCalorieImport(rows: CaloriesCsvRow[]) {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);
  const { toCreate, existingDays, invalid } = await classify(db, userId, tz, rows);
  return {
    importable: toCreate.length,
    existing: existingDays.length,
    invalid,
    // A short sample of protected days, for the "skipped" hint in the dialog.
    existingDays: existingDays.sort().slice(0, 8),
  };
}

// Each importable day becomes one "Imported" meal holding a single quick-add
// (grams: 0 — kcal-only, no portion math), pinned to noon local so it buckets
// onto the right calendar day. Days with existing food are skipped, never
// merged, so totals stay trustworthy.
export async function importCalorieDays(rows: CaloriesCsvRow[]) {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);

  const result = await db.$transaction(
    async (tx) => {
      // One import at a time per person, with the "does this day have food?"
      // check inside the lock, so a double tap can't import a file twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
      const { toCreate, existingDays, invalid } = await classify(tx, userId, tz, rows);

      if (toCreate.length > 0) {
        const dayByTime = new Map(
          toCreate.map((day) => [
            instantOnDayInTz(tz, day.dayKey, "12:00").getTime(),
            day,
          ])
        );
        const times = [...dayByTime.keys()].map((ms) => new Date(ms));

        // Deleting an imported day's food leaves its empty meal behind; without
        // this, importing the day again would put a second one beside it.
        await tx.meal.deleteMany({
          where: { userId, name: "Imported", loggedAt: { in: times }, foods: { none: {} } },
        });

        // One statement per table, not a create per day: a year of days is ~365
        // round-trips, which blows past the transaction timeout.
        const meals = await tx.meal.createManyAndReturn({
          data: times.map((loggedAt) => ({ userId, name: "Imported", loggedAt })),
          select: { id: true, loggedAt: true },
        });
        await tx.food.createMany({
          data: meals.map((meal) => {
            const day = dayByTime.get(meal.loggedAt.getTime())!;
            return {
              mealId: meal.id,
              fdcId: null,
              name: "Imported",
              grams: 0,
              kcal: day.kcal,
              proteinG: day.proteinG,
              carbsG: day.carbsG,
              fatG: day.fatG,
              loggedAt: meal.loggedAt,
            };
          }),
        });
      }
      return {
        imported: toCreate.length,
        skipped: existingDays.length + invalid,
      };
    },
    { timeout: 30_000 }
  );

  if (result.imported > 0) revalidateDiary("/calories", "/diary");
  return result;
}
