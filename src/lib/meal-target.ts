// "Which meal on this day is called X?" — one definition, because the answer
// is what makes default-meal placeholders work.
//
// A placeholder is not a row: it's a template with no meal behind it yet.
// So the rule is name-based — the meal on this day whose name matches,
// case-insensitively, or a new one at the template's time. That is exactly
// the rule placeholderMealsForDay uses to decide a placeholder is spent, so
// the two can't disagree and a double-submit can't produce two Breakfasts.

import type { Prisma } from "@/generated/prisma/client";
import { dayRange, instantOnDayInTz, isDayKey, isFutureDayKey } from "@/lib/clock";
import { cleanLine } from "@/lib/food-format";

/** The transaction handle: the lock below only means anything inside one. */
type Tx = Pick<Prisma.TransactionClient, "meal" | "$executeRaw">;

/**
 * Hold everyone else doing `what` for this user until the transaction ends.
 * Find-then-create isn't atomic, so without it two requests arriving together
 * both find nothing and both create.
 */
export async function lockForUser(
  tx: Pick<Prisma.TransactionClient, "$executeRaw">,
  userId: string,
  what: string
): Promise<void> {
  const key = `${userId}:${what}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
}

export const MAX_MEAL_NAME = 60;

/** A meal's name as stored. Empty when there's nothing usable in it. */
export function cleanMealName(name: string | null | undefined): string {
  return cleanLine(name, MAX_MEAL_NAME);
}

/** Refuse a day that isn't a real date, or hasn't come yet. */
export function assertLoggableDay(tz: string, dayKey: string): void {
  if (!isDayKey(dayKey)) throw new Error("Invalid date");
  if (isFutureDayKey(tz, dayKey)) throw new Error("Cannot log a future date");
}

const MEAL_JOIN_WINDOW_MS = 2 * 60 * 60 * 1000;

/**
 * When a meal must have been eaten for more food to join it without asking:
 * in the last two hours, and today. A dinner logged ahead of time isn't
 * recent, and at half past midnight last night's snack is another day's.
 */
export function joinableMealWindow(tz: string, todayKey: string, now: Date) {
  const { start } = dayRange(tz, todayKey);
  return {
    gte: new Date(Math.max(start.getTime(), now.getTime() - MEAL_JOIN_WINDOW_MS)),
    lte: now,
  };
}

/**
 * Find the meal named `name` on `dayKey`, creating it at `timeHhmm` if it
 * isn't there yet. Idempotent by name — call it twice and you get the same
 * meal back.
 */
export async function resolveMealOnDay(
  tx: Tx,
  opts: {
    userId: string;
    tz: string;
    dayKey: string;
    name: string;
    timeHhmm: string;
  }
): Promise<{ id: number; created: boolean }> {
  const name = cleanMealName(opts.name);
  if (!name) throw new Error("Meal name is required");
  const { start, end } = dayRange(opts.tz, opts.dayKey);
  await lockForUser(tx, opts.userId, "meals");

  const existing = await tx.meal.findFirst({
    where: {
      userId: opts.userId,
      loggedAt: { gte: start, lt: end },
      name: { equals: name, mode: "insensitive" },
    },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };

  const meal = await tx.meal.create({
    data: {
      userId: opts.userId,
      name,
      loggedAt: instantOnDayInTz(opts.tz, opts.dayKey, opts.timeHhmm),
    },
    select: { id: true },
  });
  return { id: meal.id, created: true };
}
