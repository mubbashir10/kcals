// Pure timezone helpers — safe to import from client OR server.
// Anything that needs the DB (e.g. resolving the user's stored tz) lives in
// `clock.server.ts` instead.

// Calendar arithmetic on day keys, in UTC so no clock change can skip a day.
export function shiftDayKey(dayKey: string, deltaDays: number): string {
  const { year, month, day } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, day + deltaDays))
    .toISOString()
    .slice(0, 10);
}

// True for a timezone this runtime can actually format in. The stored zone
// drives every date in the app, so a name that merely looks right would make
// each page that reads it throw.
export function isTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length === 0 || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// 00:00 *local* time in `tz` on the calendar day containing `ref`, as the
// equivalent UTC instant. Used to filter "today's" rows from the DB, where
// loggedAt is stored as UTC.
export function startOfDayInTz(tz: string, ref: Date = new Date()): Date {
  return startOfDayForDayKey(tz, dayKeyInTz(tz, ref));
}

// The half-open [start, end) range covering `dayKey` in `tz`. The end is the
// next day's own start, not start + 24h: a clock-change day is 23 or 25 hours.
export function dayRange(tz: string, dayKey: string): { start: Date; end: Date } {
  return {
    start: startOfDayForDayKey(tz, dayKey),
    end: startOfDayForDayKey(tz, shiftDayKey(dayKey, 1)),
  };
}

// Hour-of-day (0–23) at `date` in the given timezone.
export function hourInTz(date: Date, tz: string): number {
  return getDateParts(date, tz).hour;
}

// "YYYY-MM-DD" for the calendar day that contains `date` in `tz`. Used as a
// stable per-day key (unique in ActivityLog).
export function dayKeyInTz(tz: string, ref: Date = new Date()): string {
  const { year, month, day } = getDateParts(ref, tz);
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

// Strict "YYYY-MM-DD". Guards untrusted input (route params, POST bodies) so a
// value like "2026-5-1" can't resolve to different days under different
// timezones. Everything else here assumes an already-valid key.
export function isDayKey(value: string): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  // A well-formed but impossible date ("2026-11-31") rolls over to another day.
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

// Parse a "YYYY-MM-DD" key into its parts. Throws on malformed input.
export function parseDayKey(key: string): { year: number; month: number; day: number } {
  const [y, m, d] = key.split("-").map((s) => parseInt(s, 10));
  return { year: y, month: m, day: d };
}

// True when `dayKey` is a calendar day after "today" in `tz`. Used to reject
// logging into the future. Relies on "YYYY-MM-DD" sorting lexicographically.
export function isFutureDayKey(
  tz: string,
  dayKey: string,
  ref: Date = new Date()
): boolean {
  return dayKey > dayKeyInTz(tz, ref);
}

// A UTC instant that lands inside `dayKey`'s calendar day in `tz`, using the
// current wall-clock time-of-day. So a meal or weigh-in logged *for* a past
// day still sorts and auto-names by the moment it was entered, just pinned to
// the chosen date.
export function instantWithinDayInTz(
  tz: string,
  dayKey: string,
  ref: Date = new Date()
): Date {
  const { hour, minute } = getDateParts(ref, tz);
  return localToUtc(tz, dayKey, hour, minute);
}

// UTC instant of 00:00 local time in `tz` for the calendar day `dayKey`.
export function startOfDayForDayKey(tz: string, dayKey: string): Date {
  return localToUtc(tz, dayKey, 0, 0);
}

// Day key → local Date at 00:00 (local-time, not tz-aware). Use this for
// chart x-axis math and "is same calendar day" comparisons; for absolute
// instants in a specific tz use `startOfDayInTz` instead. For day-key
// arithmetic use `shiftDayKey`.
export function dayKeyToLocalDate(key: string): Date {
  const { year, month, day } = parseDayKey(key);
  return new Date(year, month - 1, day);
}

export function formatTimeInTz(date: Date | string, tz: string): string {
  return new Date(date).toLocaleTimeString("en-US", {
    timeZone: tz,
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatLongDateInTz(date: Date | string, tz: string): string {
  return new Date(date).toLocaleDateString("en-US", {
    timeZone: tz,
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function formatShortDateInTz(date: Date | string, tz: string): string {
  return new Date(date).toLocaleDateString("en-US", {
    timeZone: tz,
    month: "short",
    day: "numeric",
  });
}

// Calendar year (in `tz`) that `date` falls in. Useful when deciding
// whether to render a year label or omit it.
export function yearInTz(date: Date, tz: string): number {
  return getDateParts(date, tz).year;
}

/**
 * How a logged entry's date reads in a history list: "Today", "Yesterday", the
 * weekday name within the past week, then a short date. The year is appended
 * only once it differs from the current one, so recent entries stay compact.
 *
 * `weekday` keeps the weekday name on the dated form too ("Tuesday, Mar 4") —
 * what a day-grouped heading wants, where the row is a whole day rather than
 * one entry among several.
 */
export function formatRelativeDateInTz(
  date: Date,
  tz: string,
  opts: { weekday?: boolean } = {}
): string {
  const now = new Date();
  const dayKey = dayKeyInTz(tz, date);
  const todayKey = dayKeyInTz(tz, now);
  if (dayKey >= todayKey) return "Today";
  if (dayKey === shiftDayKey(todayKey, -1)) return "Yesterday";
  if (dayKey > shiftDayKey(todayKey, -7)) return weekdayFormatter(tz).format(date);

  const sameYear = yearInTz(date, tz) === yearInTz(now, tz);
  return datedFormatter(tz, !!opts.weekday, sameYear).format(date);
}

// Same reason getDateParts caches: constructing a DateTimeFormat is one of the
// slowest hot-path JS APIs, and /calories formats up to 365 rows in one render.
const relativeFormatters = new Map<string, Intl.DateTimeFormat>();
function cachedFormat(
  key: string,
  make: () => Intl.DateTimeFormat
): Intl.DateTimeFormat {
  let f = relativeFormatters.get(key);
  if (!f) {
    f = make();
    relativeFormatters.set(key, f);
  }
  return f;
}

function weekdayFormatter(tz: string): Intl.DateTimeFormat {
  return cachedFormat(`wd:${tz}`, () =>
    new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "long" })
  );
}

function datedFormatter(
  tz: string,
  weekday: boolean,
  sameYear: boolean
): Intl.DateTimeFormat {
  return cachedFormat(`dt:${tz}:${weekday}:${sameYear}`, () =>
    new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: weekday ? "long" : undefined,
      month: "short",
      day: "numeric",
      year: sameYear ? undefined : "numeric",
    })
  );
}

/** Noon local time on `dayKey` — for formatting a day key as a date in `tz`. */
export function noonOnDayInTz(tz: string, dayKey: string): Date {
  return localToUtc(tz, dayKey, 12, 0);
}

export function greetingInTz(tz: string, ref: Date = new Date()): string {
  const h = hourInTz(ref, tz);
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

// Return "HH:mm" (24-hour) for `date` rendered in `tz` — suitable for an
// <input type="time"> value.
export function timeInputValueInTz(date: Date | string, tz: string): string {
  const { hour, minute } = getDateParts(new Date(date), tz);
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

// True for a 24-hour "HH:MM" string — the value shape of <input type="time">
// and the format meals/default-meals store and parse.
const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export function isHhmm(s: string): boolean {
  return HHMM_RE.test(s);
}

// UTC instant that lands on the calendar day `dayKey` at local time `hhmm`
// in `tz`. The building block for moving/copying a meal to an explicit
// date + time.
export function instantOnDayInTz(
  tz: string,
  dayKey: string,
  hhmm: string
): Date {
  const [hStr, mStr] = hhmm.split(":");
  const hour = Math.max(0, Math.min(23, parseInt(hStr ?? "0", 10) || 0));
  const minute = Math.max(0, Math.min(59, parseInt(mStr ?? "0", 10) || 0));
  return localToUtc(tz, dayKey, hour, minute);
}

// Given a reference date (whose calendar day in `tz` we want to keep) and an
// "HH:mm" string, return the UTC Date that lands on that local day at that
// local time.
export function setTimeOnDateInTz(
  ref: Date | string,
  tz: string,
  hhmm: string
): Date {
  return instantOnDayInTz(tz, dayKeyInTz(tz, new Date(ref)), hhmm);
}

export function autoMealNameInTz(d: Date, tz: string): string {
  const h = hourInTz(d, tz);
  if (h >= 5 && h < 11) return "Breakfast";
  if (h >= 11 && h < 15) return "Lunch";
  if (h >= 15 && h < 17) return "Snack";
  if (h >= 17 && h < 22) return "Dinner";
  return "Late snack";
}

// Cache one DateTimeFormat per tz — these are non-trivially expensive to
// construct (one of the slowest hot-path JS APIs on V8), and we call
// getDateParts in tight per-row loops in loadDailyHistory and friends.
const datePartsFormatters = new Map<string, Intl.DateTimeFormat>();
function getDatePartsFormatter(tz: string): Intl.DateTimeFormat {
  let f = datePartsFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    datePartsFormatters.set(tz, f);
  }
  return f;
}

// Internal: pull discrete Y/M/D/H/M parts of `date` as seen in `tz`.
function getDateParts(date: Date, tz: string) {
  const parts = getDatePartsFormatter(tz).formatToParts(date);

  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parseInt(parts.find((p) => p.type === type)?.value ?? "0", 10);

  // Intl returns hour 24 for midnight on some implementations; normalize.
  const hour = get("hour") % 24;
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour,
    minute: get("minute"),
  };
}

// How many ms ahead of UTC is `tz` at `date`? Positive for east of UTC.
function tzOffsetMs(date: Date, tz: string): number {
  const { year, month, day, hour, minute } = getDateParts(date, tz);
  const asIfUtc = Date.UTC(year, month - 1, day, hour, minute);
  // Floor to the minute on the actual instant so subtraction is clean.
  const actual = Math.floor(date.getTime() / 60000) * 60000;
  return asIfUtc - actual;
}

// The instant when clocks in `tz` read `hour:minute` on `dayKey`.
//
// The offset has to be the one in force at that instant, which isn't known
// until it's been found — so try the offsets on either side of it and keep the
// one that reads back as the time asked for. A time the clocks skip (spring
// forward, which in some zones happens at midnight) has no such instant; the
// later candidate is the first moment after the gap, or as near as makes no
// difference, and is always on the right day.
function localToUtc(tz: string, dayKey: string, hour: number, minute: number): Date {
  const { year, month, day } = parseDayKey(dayKey);
  const asUtc = Date.UTC(year, month - 1, day, hour, minute);
  const first = asUtc - tzOffsetMs(new Date(asUtc), tz);
  const second = asUtc - tzOffsetMs(new Date(first), tz);
  if (first === second) return new Date(first);
  const readsBack = [first, second].filter(
    (ms) => ms + tzOffsetMs(new Date(ms), tz) === asUtc
  );
  return new Date(readsBack.length ? Math.min(...readsBack) : Math.max(first, second));
}
