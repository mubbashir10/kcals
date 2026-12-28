import { dayKeyInTz, shiftDayKey } from "@/lib/clock";
import { getProfileTimezone } from "@/lib/clock.server";
import { csvResponse } from "@/lib/csv";
import { requireUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

// The template matches the IMPORT shape (date,kcal,macros) — that's the file
// you upload. Export is a different, richer shape. Macros are optional; the
// third example row shows a kcal-only day.
export async function GET() {
  const userId = await requireUserId();
  const todayKey = dayKeyInTz(await getProfileTimezone(userId));

  return csvResponse(
    [
      "date,kcal,protein_g,carbs_g,fat_g",
      `${shiftDayKey(todayKey, -2)},2100,150,180,70`,
      `${shiftDayKey(todayKey, -1)},1950,140,170,65`,
      `${todayKey},2200`,
    ],
    "calories-template.csv"
  );
}
