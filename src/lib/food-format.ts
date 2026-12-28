// Formatting helpers for food/recipe rows. Pure functions, no DB access —
// used in the UI for display and server-side to normalize names on write.

/**
 * One line of someone's typing, safe to store and show: control characters,
 * text-direction overrides and line breaks become spaces, and it stops at `max`. Foods are shared with every
 * user and read by AI assistants, so a name or brand must stay a short label,
 * never a paragraph.
 */
export function cleanLine(s: string | null | undefined, max: number): string {
  return (s ?? "")
    .replace(/[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069\s]+/gu, " ")
    .trim()
    .slice(0, max)
    .trim();
}

export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/**
 * How a food row's name is shown. Recipes keep the user's own capitalization
 * — titleCase mangles the brand-y or stylized names people type — while
 * everything else is normalized so mixed-case database rows line up.
 */
export function displayFoodName(f: { name: string; dataType: string }): string {
  return f.dataType === "Recipe" ? f.name : titleCase(f.name);
}

export function dataTypeLabel(t: string): string {
  if (t === "Branded") return "Branded";
  if (t === "OpenFoodFacts") return "Branded";
  if (t === "Foundation") return "Whole food";
  if (t === "SR Legacy") return "Reference";
  if (t === "Reference") return "Reference";
  if (t === "Custom") return "Community";
  if (t === "MyFood") return "Saved food";
  if (t === "Recent") return "Recently logged";
  if (t === "AI") return "AI estimate";
  if (t === "Recipe") return "Recipe";
  return t;
}

export function formatGrams(n: number): string {
  return String(Math.round(n));
}

// Up to 2 decimals, trailing zeros trimmed: 1.5, 0.63, 80
export function formatQty(n: number): string {
  if (!Number.isFinite(n)) return "";
  return String(Math.round(n * 100) / 100);
}

// "1 paratha" → "paratha"; "1 scoop (30g protein)" → "scoop";
// falls back to the raw label if nothing strippable is found.
export function extractUnitName(label: string): string {
  const stripped = label
    .replace(/^\s*1\s+/, "")
    .replace(/\s*\(.+\)\s*$/, "")
    .trim();
  return stripped.length > 0 ? stripped : label;
}
