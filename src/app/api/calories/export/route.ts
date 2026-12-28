import { db } from "@/lib/db";
import { dayKeyInTz, formatTimeInTz } from "@/lib/clock";
import { getProfileTimezone } from "@/lib/clock.server";
import { csvCell, csvResponse } from "@/lib/csv";
import { requireUserId } from "@/lib/session";
import { round1 } from "@/lib/utils";

export const dynamic = "force-dynamic";

// Rich, food-level export — one row per logged food, the full fidelity we have
// on disk. The counterpart import (date,kcal,...) is deliberately coarse; the
// two don't round-trip, and that's by design.
export async function GET() {
  const userId = await requireUserId();
  const tz = await getProfileTimezone(userId);

  const meals = await db.meal.findMany({
    where: { userId },
    orderBy: { loggedAt: "desc" },
    select: {
      name: true,
      loggedAt: true,
      foods: {
        orderBy: { loggedAt: "asc" },
        select: {
          name: true,
          brand: true,
          grams: true,
          kcal: true,
          proteinG: true,
          carbsG: true,
          fatG: true,
        },
      },
    },
  });

  const rows: string[] = [];
  for (const meal of meals) {
    // The meal's time, not the food row's: that one is when it was typed in,
    // which for a backfilled day is a different date (see lib/food-day.ts).
    const when = [
      dayKeyInTz(tz, meal.loggedAt),
      csvCell(formatTimeInTz(meal.loggedAt, tz)),
      csvCell(meal.name ?? ""),
    ];
    for (const f of meal.foods) {
      rows.push(
        [
          ...when,
          csvCell(f.name),
          csvCell(f.brand ?? ""),
          round1(f.grams),
          round1(f.kcal),
          round1(f.proteinG),
          round1(f.carbsG),
          round1(f.fatG),
        ].join(",")
      );
    }
  }

  const header = "date,time,meal,food,brand,grams,kcal,protein_g,carbs_g,fat_g";
  return csvResponse([header, ...rows], `calories-${dayKeyInTz(tz)}.csv`);
}
