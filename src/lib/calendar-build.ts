// Pure date helpers shared by the calendar surfaces (widget + /calendar
// page + MarkerCalendar). No DB access — safe to import client-side.

export function shiftMonth(monthKey: string, deltaMonths: number): string {
  const [y, m] = monthKey.split("-").map((s) => parseInt(s, 10));
  const total = y * 12 + (m - 1) + deltaMonths;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  return `${ny}-${String(nm).padStart(2, "0")}`;
}

// Date → "YYYY-MM-DD" using the date's *local* calendar fields. Pair this
// with Dates constructed via `new Date(y, m-1, d)` (also local) — e.g. the
// Date instances react-day-picker hands to a custom DayButton.
export function formatYMD(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

// "May 2026". A month key names a month outright, so it's formatted in UTC: no
// timezone can move it.
export function formatMonthLabel(monthKey: string): string {
  const [y, m] = monthKey.split("-").map((s) => parseInt(s, 10));
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    year: "numeric",
  });
}
