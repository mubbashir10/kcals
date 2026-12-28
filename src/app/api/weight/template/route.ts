import { db } from "@/lib/db";
import { dayKeyInTz, shiftDayKey } from "@/lib/clock";
import { csvResponse } from "@/lib/csv";
import { requireUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await requireUserId();
  const profile = await db.profile.findUnique({
    where: { userId },
    select: { units: true, timezone: true },
  });
  const unit = profile?.units === "imperial" ? "lb" : "kg";
  const todayKey = dayKeyInTz(profile?.timezone || "UTC");

  // Three example rows ending today, in the user's preferred unit.
  const base = unit === "lb" ? 154.0 : 69.8;
  const rows = [2, 1, 0].map(
    (daysAgo, i) =>
      `${shiftDayKey(todayKey, -daysAgo)},${(base - 0.2 * i).toFixed(1)},${unit}`
  );

  return csvResponse(["date,weight,unit", ...rows], "weight-template.csv");
}
