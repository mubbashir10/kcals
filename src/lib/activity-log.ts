// Pure helpers for turning one day's activity inputs into the exact column set
// an ActivityLog row stores. Shared by the manual editor
// (app/actions/activity.ts) and the Health Connect sync (lib/health-sync.ts) so
// a hand-logged day and a synced day are shaped identically in the DB.

import {
  buildDailySnapshot,
  type DayActivityInput,
  type SnapshotProfile,
} from "@/lib/daily-snapshot";

export type ActivityLogInput = {
  steps?: number | null;
  liftingMin?: number | null;
  cardioMin?: number | null;
  /** A supplied active-calorie total — wins over the three fields above. */
  activeKcal?: number | null;
};

/** The most a day may hold of each input. The one place these are stated. */
export const ACTIVITY_MAX = {
  steps: 200_000,
  liftingMin: 600,
  cardioMin: 600,
  activeKcal: 10_000,
} as const;

function sanitizeInt(value: number | null | undefined, max: number): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  const v = Math.round(value);
  return v >= 0 && v <= max ? v : null;
}

/** The four inputs as whole numbers inside their accepted ranges; anything
 *  else becomes null. */
export function sanitizeActivity(input: ActivityLogInput): DayActivityInput {
  return {
    steps: sanitizeInt(input.steps, ACTIVITY_MAX.steps),
    liftingMin: sanitizeInt(input.liftingMin, ACTIVITY_MAX.liftingMin),
    cardioMin: sanitizeInt(input.cardioMin, ACTIVITY_MAX.cardioMin),
    activeKcal: sanitizeInt(input.activeKcal, ACTIVITY_MAX.activeKcal),
  };
}

/** The figures that survive the range checks, or null when none does —
 *  what a free-text "9k steps" leaves to write. */
export function statedActivity(input: ActivityLogInput): DayActivityInput | null {
  const day = sanitizeActivity(input);
  return Object.values(day).some((v) => v != null) ? day : null;
}

/**
 * `storedBmrKcal` is the BMR already written for a PAST day. That day's resting
 * burn was the body it happened to, so changing its activity later keeps it
 * rather than restating it from today's weight.
 */
export function activityLogFields(
  profile: SnapshotProfile,
  input: ActivityLogInput,
  storedBmrKcal?: number | null
) {
  // Steps are worth keeping even alongside a supplied total: the sync sends
  // both so the app can say "N steps · M kcal". They simply don't drive the
  // burn while the total is there — see activeKcal in lib/tdee.ts.
  const day = sanitizeActivity(input);
  const { columns } = buildDailySnapshot(profile, day);
  if (storedBmrKcal == null) return { ...day, ...columns };
  const activeKcal = columns.tdeeKcal - columns.bmrKcal;
  return { ...day, bmrKcal: storedBmrKcal, tdeeKcal: storedBmrKcal + activeKcal };
}
