// Turning "2 slices" or "1 tbsp" into grams.
//
// Free-form logging gives a quantity and a unit; the diary stores grams.
// Three ladders, tried in order, so the most trustworthy source wins:
//   1. The unit is already a weight or volume — pure arithmetic.
//   2. The matched food has a serving convention that fits the unit —
//      "1 slice = 30 g" from the label.
//   3. Whatever the parser estimated from the text alone.
//
// `basis` is carried alongside so the review UI can say where a number
// came from; a user who disagrees edits the grams directly.

import { extractUnitName } from "@/lib/food-format";
import { round1 } from "@/lib/utils";

/** Where a gram figure came from. Shown next to the number in review. */
export type GramsBasis = "stated" | "serving" | "estimated";

export type GramsResolution = {
  grams: number;
  basis: GramsBasis;
  /** Human explanation, e.g. "2 × 30 g slice". Null for a stated weight. */
  detail: string | null;
};

// Weight/volume units we can convert without knowing the food. Volume is
// treated as 1 g/ml — right for water, milk and most drinks, and close
// enough for the rest that the alternative (refusing to convert) is worse.
const UNIT_GRAMS: Record<string, number> = {
  g: 1,
  gram: 1,
  gm: 1,
  gramme: 1,
  kg: 1000,
  kilo: 1000,
  kilogram: 1000,
  mg: 0.001,
  oz: 28.35,
  ounce: 28.35,
  lb: 453.59,
  pound: 453.59,
  ml: 1,
  millilitre: 1,
  milliliter: 1,
  cc: 1,
  l: 1000,
  litre: 1000,
  liter: 1000,
};

// Units that carry no size of their own, so they only resolve against the
// food's own serving. A serving is all of it; a piece is one of however many
// the label counts ("6 pieces" = 85 g).
const SERVING_UNITS = new Set(["serving", "portion"]);
const PIECE_UNITS = new Set([
  "",
  "piece",
  "pc",
  "unit",
  "item",
  "each",
  "no",
]);

/** Lowercase, de-pluralise, strip punctuation: "Slices." → "slice". */
export function normalizeUnit(unit: string): string {
  const u = unit.trim().toLowerCase().replace(/[.\s]+$/, "");
  if (/(?:sh|ch|ss|x|z)es$/.test(u)) return u.slice(0, -2);
  // "glass" is already singular.
  if (u.length > 1 && u.endsWith("s") && !u.endsWith("ss")) return u.slice(0, -1);
  return u;
}

/** "6 pieces (85 g)" → 6 of "piece"; "1/2 cup" → 0.5 of "cup". A label that
 *  is only a weight ("30 g") counts nothing: it's one serving. */
function readServingLabel(label: string | null): { count: number; unit: string } {
  const m = /^\s*(\d+(?:[.,]\d+)?)(?:\s*\/\s*(\d+))?\s*(.*)$/.exec(label ?? "");
  const unit = normalizeUnit(extractUnitName(m ? m[3] : label ?? ""));
  const count = m ? Number(m[1].replace(",", ".")) / Number(m[2] ?? 1) : 1;
  if (UNIT_GRAMS[unit] != null || !Number.isFinite(count) || count <= 0) {
    return { count: 1, unit: "" };
  }
  return { count, unit };
}

/** What resolveGrams needs to know about the matched food. */
type PortionFood = {
  servingSizeG: number | null;
  servingLabel: string | null;
  /** "Recent" marks a diary row, whose serving is whatever was last logged. */
  dataType?: string;
  /** The serving is a whole recipe that nobody has split into portions. */
  servingIsWhole?: boolean;
};

/**
 * Resolve a quantity + unit against the food it was matched to.
 *
 * `estimateG` is the parser's own guess for the whole item (already
 * multiplied out by quantity) and is the floor of last resort — it's used
 * only when neither the unit nor the food says anything definite.
 */
export function resolveGrams(
  input: { quantity: number; unit: string; estimateG: number },
  food: PortionFood | null
): GramsResolution {
  const qty =
    Number.isFinite(input.quantity) && input.quantity > 0 ? input.quantity : 1;
  const unit = normalizeUnit(input.unit);

  const perUnit = UNIT_GRAMS[unit];
  if (perUnit != null) {
    return {
      grams: round1(qty * perUnit),
      basis: "stated",
      // Only worth explaining when a conversion actually happened.
      detail: perUnit === 1 ? null : `${qty} ${unit} → g`,
    };
  }

  const serving = food?.servingSizeG;
  // "Had karahi" is a plate of it, not the pot.
  if (food && serving != null && serving > 0 && !food.servingIsWhole) {
    // "Nuggets" is a serving of them; "4 nuggets" is four pieces.
    const isServing = SERVING_UNITS.has(unit) || (unit === "" && qty === 1);
    // A diary row's weight is a whole past portion, however many pieces that
    // was. Good for "the usual"; multiplying it would double it every time.
    if (food.dataType === "Recent") {
      if (isServing && qty === 1) {
        return { grams: round1(serving), basis: "serving", detail: "same as last time" };
      }
    } else {
      const label = readServingLabel(food.servingLabel);
      // A generic unit takes the food's serving whatever it's called; a named
      // one ("slice") has to agree with the label, or we'd silently call a
      // slice a cup.
      if (isServing || PIECE_UNITS.has(unit) || (label.unit !== "" && label.unit === unit)) {
        const each = isServing ? serving : serving / label.count;
        return {
          grams: round1(qty * each),
          basis: "serving",
          detail: `${qty} × ${round1(each)} g ${(!isServing && label.unit) || "serving"}`,
        };
      }
    }
  }

  const estimate =
    Number.isFinite(input.estimateG) && input.estimateG > 0
      ? input.estimateG
      : qty * 100;
  return {
    grams: round1(estimate),
    basis: "estimated",
    detail: unit ? `${qty} ${unit}, estimated` : "estimated",
  };
}
