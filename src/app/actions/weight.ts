"use server";

import { db } from "@/lib/db";
import { getProfileTimezone } from "@/lib/clock.server";
import {
  dayKeyInTz,
  instantWithinDayInTz,
  isDayKey,
  isFutureDayKey,
} from "@/lib/clock";
import { MAX_IMPORT_ROWS, resolveCsvDate } from "@/lib/csv";
import { requireUserId } from "@/lib/session";
import { roundN } from "@/lib/utils";
import { revalidateDiary } from "@/lib/revalidate";
import { WEIGHT_MAX_KG, WEIGHT_MIN_KG } from "@/lib/bmr";
import { syncProfileWeightToLatest } from "@/lib/weight";
import type { WeightCsvRow } from "@/lib/weight-csv";

function revalidateWeight() {
  revalidateDiary("/weight");
}

// Two decimals, not one: 0.1 kg is 0.22 lb, so a weight typed in pounds came
// back a tenth off once it had been through kilograms.
function storedKg(weightKg: number): number | null {
  if (typeof weightKg !== "number") return null;
  const kg = roundN(weightKg, 2);
  return kg >= WEIGHT_MIN_KG && kg <= WEIGHT_MAX_KG ? kg : null;
}

export async function logWeight(weightKg: number, dayKey?: string | null) {
  const kg = storedKg(weightKg);
  if (kg === null) throw new Error("Invalid weight");
  const userId = await requireUserId();

  let loggedAt: Date | undefined;
  if (dayKey) {
    if (!isDayKey(dayKey)) throw new Error("Invalid date");
    const tz = await getProfileTimezone(userId);
    if (isFutureDayKey(tz, dayKey)) throw new Error("Cannot log a future date");
    loggedAt = instantWithinDayInTz(tz, dayKey);
  }

  await db.weightLog.create({ data: { userId, weightKg: kg, loggedAt } });
  await syncProfileWeightToLatest(userId);
  revalidateWeight();
}

/** Returns how many were deleted: 0 when there's no such weigh-in. */
export async function deleteWeightLog(id: number): Promise<number> {
  const userId = await requireUserId();
  const { count } = await db.weightLog.deleteMany({ where: { id, userId } });
  await syncProfileWeightToLatest(userId);
  revalidateWeight();
  return count;
}

/** Returns how many were changed: 0 when there's no such weigh-in. */
export async function updateWeightLog(
  id: number,
  weightKg: number
): Promise<number> {
  const kg = storedKg(weightKg);
  if (kg === null) throw new Error("Invalid weight");
  const userId = await requireUserId();

  const { count } = await db.weightLog.updateMany({
    where: { id, userId },
    data: { weightKg: kg },
  });
  await syncProfileWeightToLatest(userId);
  revalidateWeight();
  return count;
}

// Weights this close on one day are the same weigh-in: an export rounds to a
// tenth, so a re-imported file is off by up to half of one.
const SAME_WEIGHT_KG = 0.051;

/** Skipped rows are invalid, in the future, or already in the log. */
export async function importWeightLogs(
  rows: WeightCsvRow[]
): Promise<{ imported: number; skipped: number }> {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);

  const now = new Date();
  const valid = rows.slice(0, MAX_IMPORT_ROWS).flatMap((r) => {
    const date = typeof r.date === "string" ? resolveCsvDate(tz, r.date) : null;
    const kg = storedKg(r.weightKg);
    if (!date || kg === null || isFutureDayKey(tz, date.dayKey)) return [];
    // A date alone lands at noon. For today that can still be ahead, where it
    // would outrank a weigh-in logged before then as the latest.
    const at = date.at > now ? now : date.at;
    return [{ dayKey: date.dayKey, at, kg }];
  });

  const imported = await db.$transaction(
    async (tx) => {
      // One import at a time per person, so a double tap can't add it twice.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;

      const kgsByDay = new Map<string, number[]>();
      const existing = await tx.weightLog.findMany({
        where: { userId },
        select: { weightKg: true, loggedAt: true },
      });
      const remember = (dayKey: string, kg: number) => {
        const kgs = kgsByDay.get(dayKey);
        if (kgs) kgs.push(kg);
        else kgsByDay.set(dayKey, [kg]);
      };
      for (const w of existing) remember(dayKeyInTz(tz, w.loggedAt), w.weightKg);

      const fresh = valid.filter((r) => {
        const known = kgsByDay.get(r.dayKey) ?? [];
        if (known.some((kg) => Math.abs(kg - r.kg) < SAME_WEIGHT_KG)) return false;
        remember(r.dayKey, r.kg);
        return true;
      });
      if (fresh.length > 0) {
        await tx.weightLog.createMany({
          data: fresh.map((r) => ({ userId, weightKg: r.kg, loggedAt: r.at })),
        });
      }
      return fresh.length;
    },
    { timeout: 30_000 }
  );

  if (imported > 0) {
    await syncProfileWeightToLatest(userId);
    revalidateWeight();
  }
  return { imported, skipped: rows.length - imported };
}
