// What the weight and calorie CSV imports share: splitting the file into rows,
// and reading a date the way the file's author meant it. Pure — the browser
// uses it to preview a file, the server to check what it's sent.

import {
  dayKeyInTz,
  instantOnDayInTz,
  isDayKey,
  isHhmm,
} from "@/lib/clock";
import { formatYMD } from "@/lib/calendar-build";
import { parseNumber } from "@/lib/utils";

/** The most rows one import takes — some 27 years of daily entries. */
export const MAX_IMPORT_ROWS = 10_000;

/**
 * Non-empty, non-comment lines split into trimmed cells, header dropped. The
 * second column is always a number here, so a first row without one is a
 * header. Quotes aren't supported: every cell is a number, a date or a unit.
 */
export function csvDataRows(text: string): string[][] {
  const rows = text
    .replace(/^\uFEFF/, "") // Excel's byte-order mark
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith("#"))
    .map((l) => l.split(",").map((c) => c.trim()));
  const [first] = rows;
  const hasHeader =
    first != null &&
    first.length >= 2 &&
    (first[0].toLowerCase() === "date" || parseNumber(first[1]) === null);
  return hasHeader ? rows.slice(1) : rows;
}

export type CsvDate =
  /** A calendar date, with a wall-clock time if the file gave one. */
  | { dayKey: string; time: string | null }
  /** A timestamp that names its own offset. */
  | { instant: Date };

/**
 * Read a date cell. "2026-05-01" means that day wherever the reader is, so a
 * date with no offset stays a calendar date: `new Date()` would turn it into
 * UTC midnight, which is the evening before in the Americas.
 */
export function parseCsvDate(cell: string): CsvDate | null {
  const s = cell.trim();
  if (isDayKey(s)) return { dayKey: s, time: null };

  const iso = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(.*)$/.exec(s);
  if (iso) {
    const [, dayKey, time, offset] = iso;
    if (!isDayKey(dayKey) || !isHhmm(time)) return null;
    if (offset === "") return { dayKey, time };
    const instant = new Date(s);
    return Number.isNaN(instant.getTime()) ? null : { instant };
  }
  // Year-first but neither shape above: an impossible or half-written date.
  if (/^\d{4}-\d/.test(s)) return null;

  // "5/1/2026", "May 1, 2026": the runtime reads these as local wall-clock
  // time, so its local fields are the date as written. It also rolls "2/31"
  // over into March, so the day has to be a number the cell contains.
  // A cell without all three parts ("May 2026", "5/1") would have one made up.
  const numbers = s.match(/\d+/g)?.map(Number) ?? [];
  const parts = numbers.length + (/[a-z]{3}/i.test(s) ? 1 : 0);
  const d = new Date(s);
  if (parts < 3 || Number.isNaN(d.getTime())) return null;
  const dayKey = formatYMD(d);
  if (!numbers.includes(d.getDate()) || !isDayKey(dayKey)) return null;
  const time = /\d:\d{2}/.test(s)
    ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`
    : null;
  return { dayKey, time };
}

/** The day a CSV date falls on and an instant inside it, in the user's zone. */
export function resolveCsvDate(
  tz: string,
  cell: string
): { dayKey: string; at: Date } | null {
  const date = parseCsvDate(cell);
  if (!date) return null;
  if ("instant" in date) {
    return { dayKey: dayKeyInTz(tz, date.instant), at: date.instant };
  }
  return {
    dayKey: date.dayKey,
    at: instantOnDayInTz(tz, date.dayKey, date.time ?? "12:00"),
  };
}

/**
 * Quote a cell for export when it holds a comma, quote or newline, doubling
 * quotes per RFC 4180. Names come from other people's foods and recipes, and a
 * spreadsheet runs a cell that opens with one of these characters as a formula,
 * so those get a leading apostrophe.
 */
export function csvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A CSV download. Personal data, so nothing along the way may keep a copy. */
export function csvResponse(lines: string[], filename: string): Response {
  return new Response(lines.join("\n") + "\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
