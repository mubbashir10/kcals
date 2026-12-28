// Small CSV parser for the weight-log import dialog. Pairs with the
// template route at /api/weight/template/route.ts (which writes the
// same shape this reads).

import { lbToKg, WEIGHT_MAX_KG, WEIGHT_MIN_KG } from "@/lib/bmr";
import { csvDataRows, parseCsvDate } from "@/lib/csv";
import { parseNumber } from "@/lib/utils";

/** `date` stays as written; the server resolves it in the user's timezone. */
export type WeightCsvRow = { date: string; weightKg: number };

export type ParseWeightCsvResult = {
  rows: WeightCsvRow[];
  invalidCount: number;
};

// Accepts:
//   date,weight             (uses defaultUnit)
//   date,weight,unit        (unit per row: kg or lb)
// First row may be a header (auto-detected).
export function parseWeightCsv(
  text: string,
  defaultUnit: "kg" | "lb"
): ParseWeightCsvResult {
  const rows: WeightCsvRow[] = [];
  let invalidCount = 0;

  for (const [date, weightCell, unitCell] of csvDataRows(text)) {
    const weight = parseNumber(weightCell ?? "");
    const unit = parseUnit(unitCell, defaultUnit);
    if (weight === null || unit === null || !parseCsvDate(date)) {
      invalidCount++;
      continue;
    }
    const weightKg = unit === "lb" ? lbToKg(weight) : weight;
    if (weightKg < WEIGHT_MIN_KG || weightKg > WEIGHT_MAX_KG) {
      invalidCount++;
      continue;
    }
    rows.push({ date, weightKg });
  }

  return { rows, invalidCount };
}

// A unit we don't know ("st") must not be read as the default one.
function parseUnit(
  cell: string | undefined,
  defaultUnit: "kg" | "lb"
): "kg" | "lb" | null {
  if (!cell) return defaultUnit;
  if (/^(kgs?|kilograms?)$/i.test(cell)) return "kg";
  if (/^(lbs?|pounds?)$/i.test(cell)) return "lb";
  return null;
}
