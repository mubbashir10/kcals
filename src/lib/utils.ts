import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/** Round to 1 decimal place. */
export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

// Search results carry synthetic negative fdcIds as display-only React keys:
// recipes and Open Food Facts from -1e9 down, Recent, Reference and AI rows
// further below, some past what a PostgreSQL `Int` can hold. None of them
// resolves back to a source. A real reference is a positive USDA id or a
// `-customFoodId`, which will never be anywhere near a billion.
const FIRST_SYNTHETIC_ID = -1_000_000_000;
const INT4_MAX = 2_147_483_647;

/**
 * Returns `fdcId` only when it's a real, storable reference; synthetic display
 * ids become null. Apply before persisting a logged food/ingredient.
 */
export function persistableFdcId(fdcId: number | null): number | null {
  if (fdcId == null || !Number.isInteger(fdcId)) return null;
  if (fdcId <= FIRST_SYNTHETIC_ID || fdcId > INT4_MAX) return null;
  return fdcId;
}

/**
 * True when `err` is the control-flow throw from a server action's
 * `redirect()` — i.e. the success path, not a failure. Use to skip
 * error-reporting on the happy path inside a server-action `catch`.
 */
export function isNextRedirectError(err: unknown): boolean {
  return err instanceof Error && err.message.includes("NEXT_REDIRECT");
}

/** Round to `dp` decimal places. */
export function roundN(n: number, dp: number): number {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}

/**
 * Progress toward a goal as a 0–100 percentage. Capped at 100 — going over is
 * real and the numbers say so, but a bar can't render past full.
 */
export function percentOfGoal(
  value: number,
  goal: number | null | undefined
): number {
  if (goal == null || goal <= 0) return 0;
  return Math.min((value / goal) * 100, 100);
}

/** Sum `rows.map(r => r[key])`, treating null/undefined as 0. */
export function sumBy<K extends string>(
  rows: ReadonlyArray<{ [P in K]?: number | null }>,
  key: K
): number {
  return rows.reduce((acc, r) => acc + (r[key] ?? 0), 0);
}

/**
 * Read a number the way people type them, or null if it isn't one.
 *
 * The one parser for form fields. `parseFloat` and `parseInt` stop at the
 * first character they don't know and return what they have, so "8,000" saved
 * as 8 and "72,5" as 72. Here a comma is a thousands separator when it groups
 * digits in threes ("8,000", "1,234.5") and a decimal comma otherwise
 * ("72,5"), and anything left over rejects the whole string.
 */
export function parseNumber(s: string): number | null {
  let t = s.trim().replace(/(\d)[\s\u00a0\u202f](?=\d{3}(?!\d))/g, "$1");
  if (/^[+-]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/.test(t)) t = t.replaceAll(",", "");
  else if (/^[+-]?\d*,\d*$/.test(t)) t = t.replace(",", ".");
  // Bare "." and "" have no digits; "1." is someone mid-keystroke and reads as 1.
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return null;
  return Number(t);
}

/**
 * Parse an optional non-negative integer from form input. Empty → null (a
 * valid "left blank"); a number outside [0, max] → "invalid" so the caller
 * can surface an error. Distinguishing the two is why this isn't
 * `parseFiniteNumber`.
 */
export function parseOptionalInt(
  v: string,
  max: number
): number | null | "invalid" {
  if (v.trim() === "") return null;
  const n = parseNumber(v);
  if (n === null || n < 0 || n > max) return "invalid";
  return Math.round(n);
}

/**
 * Lenient read of a numeric field — anything unusable reads as blank.
 *
 * For the places a number is *used* rather than validated: a live estimate has
 * to survive half-typed input without throwing an error at someone mid-
 * keystroke, and a field the current form mode doesn't show can't be validated
 * with a message, because there's nothing on screen to fix. Submit validates
 * what's visible; this handles the rest.
 */
export function looseInt(value: string, min: number, max: number): number | null {
  const n = parseNumber(value);
  if (n === null || n < min || n > max) return null;
  return Math.round(n);
}

/** The value if it's a finite number, else null — for JSON-shape guards. */
export function finiteNumberOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** `parseNumber`, optionally bounded: null when out of range. */
export function parseFiniteNumber(
  s: string,
  opts?: { min?: number; max?: number }
): number | null {
  const n = parseNumber(s);
  if (n === null) return null;
  if (opts?.min != null && n < opts.min) return null;
  if (opts?.max != null && n > opts.max) return null;
  return n;
}
