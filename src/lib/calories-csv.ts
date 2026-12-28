// Small CSV parser for the calorie-import dialog. Pairs with the template
// route at /api/calories/template/route.ts (which writes the same shape this
// reads). Import is deliberately coarse — one daily total per row — because a
// bulk import from another tracker has no food behind the numbers. Each row
// becomes one "Imported" meal holding a single quick-add (see
// importCalorieDays). Export is the rich, food-level counterpart.

import { csvDataRows, parseCsvDate } from "@/lib/csv";
import { clampMacroG, MAX_LOGGED_KCAL } from "@/lib/nutrition";
import { parseNumber } from "@/lib/utils";

export type CaloriesCsvRow = {
  /** As written; the server resolves it in the user's timezone. */
  date: string;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
};

export type ParseCaloriesCsvResult = {
  rows: CaloriesCsvRow[];
  invalidCount: number;
};

/** A day's total that can be imported. It lands as one diary entry, so it's
 *  held to what the diary can then edit. */
export function isImportableKcal(kcal: number): boolean {
  return Number.isFinite(kcal) && kcal > 0 && kcal <= MAX_LOGGED_KCAL;
}

// A macro cell is optional: blank, missing, or unparseable all mean "unknown",
// which we record as 0 (we don't know them, and 0 is honest).
const parseMacroCell = (cell: string | undefined) =>
  clampMacroG(parseNumber(cell ?? "") ?? 0);

// Accepts:
//   date,kcal                          (macros default to 0)
//   date,kcal,protein_g,carbs_g,fat_g  (any trailing macro may be blank)
// First row may be a header (auto-detected).
export function parseCaloriesCsv(text: string): ParseCaloriesCsvResult {
  const rows: CaloriesCsvRow[] = [];
  let invalidCount = 0;

  for (const [date, kcalCell, protein, carbs, fat] of csvDataRows(text)) {
    const kcal = parseNumber(kcalCell ?? "");
    if (kcal === null || !isImportableKcal(kcal) || !parseCsvDate(date)) {
      invalidCount++;
      continue;
    }
    rows.push({
      date,
      kcal,
      proteinG: parseMacroCell(protein),
      carbsG: parseMacroCell(carbs),
      fatG: parseMacroCell(fat),
    });
  }

  return { rows, invalidCount };
}
