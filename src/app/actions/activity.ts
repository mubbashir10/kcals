"use server";

import { db } from "@/lib/db";
import {
  activityLogFields,
  sanitizeActivity,
  type ActivityLogInput,
} from "@/lib/activity-log";
import { dayKeyInTz, isDayKey } from "@/lib/clock";
import { dayHasOwnActivity } from "@/lib/daily-snapshot";
import { revalidateDiary } from "@/lib/revalidate";
import { requireUserId } from "@/lib/session";

/**
 * Save a day's activity. `dayKey === null` means "today" (computed
 * server-side). A save that says nothing (every field blank) is a clear: kept
 * as a hand entry, it would fence an empty day off from the Health Connect
 * sync for good.
 */
export async function upsertActivity(
  dayKey: string | null,
  input: ActivityLogInput
) {
  await writeActivity(dayKey, input);
}

/**
 * "Clear" a day's log: back to the typical day, and back in the hands of the
 * Health Connect sync. The row persists so the daily TDEE history stays
 * complete. `dayKey === null` means "today".
 */
export async function clearActivity(dayKey: string | null) {
  await writeActivity(dayKey, {});
}

async function writeActivity(dayKey: string | null, input: ActivityLogInput) {
  const userId = await requireUserId();
  const profile = await db.profile.findUnique({ where: { userId } });
  if (!profile) return;

  const todayKey = dayKeyInTz(profile.timezone || "UTC");
  const key = dayKey ?? todayKey;
  if (!isDayKey(key)) throw new Error("Invalid date");
  if (key > todayKey) throw new Error("Cannot log a future date");

  const where = { userId_dayKey: { userId, dayKey: key } };
  const stored =
    key < todayKey
      ? await db.activityLog.findUnique({ where, select: { bmrKcal: true } })
      : null;

  const day = sanitizeActivity(input);
  const own = dayHasOwnActivity(day);
  const fields = {
    ...activityLogFields(profile, own ? day : {}, stored?.bmrKcal),
    // `manual` fences the day off from the Health Connect backfill, which
    // otherwise rewrites the last week on every app launch. These numbers came
    // from a person, so no sync source applies.
    manual: own,
    source: null,
  };

  await db.activityLog.upsert({
    where,
    create: { userId, dayKey: key, ...fields },
    update: fields,
  });

  revalidateDiary();
}
