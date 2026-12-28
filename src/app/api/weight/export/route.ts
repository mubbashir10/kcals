import { db } from "@/lib/db";
import { kgToLb } from "@/lib/bmr";
import { dayKeyInTz } from "@/lib/clock";
import { csvResponse } from "@/lib/csv";
import { requireUserId } from "@/lib/session";
import { round1 } from "@/lib/utils";

export const dynamic = "force-dynamic";

export async function GET() {
  const userId = await requireUserId();
  const [profile, logs] = await Promise.all([
    db.profile.findUnique({
      where: { userId },
      select: { units: true, timezone: true },
    }),
    db.weightLog.findMany({ where: { userId }, orderBy: { loggedAt: "desc" } }),
  ]);
  const unit = profile?.units === "imperial" ? "lb" : "kg";
  const tz = profile?.timezone || "UTC";

  const rows = logs.map((l) => {
    const weight = unit === "lb" ? kgToLb(l.weightKg) : l.weightKg;
    return `${dayKeyInTz(tz, l.loggedAt)},${round1(weight)},${unit}`;
  });

  return csvResponse(["date,weight,unit", ...rows], `weight-${dayKeyInTz(tz)}.csv`);
}
