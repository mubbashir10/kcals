// Open Food Facts client. Server-side only.
// Docs: https://openfoodfacts.github.io/openfoodfacts-server/api/
//
// OFF is a crowdsourced packaged-food database with strong coverage of
// regional brands (incl. Pakistan/India) that USDA misses entirely.

import { unstable_cache } from "next/cache";

import { fetchWithTimeout } from "@/lib/fetch-timeout";
import { plausiblePer100g } from "@/lib/nutrition";

import type { UsdaFood } from "./usda";

// Note: OFF's v2 /api/v2/search ignores `search_terms` and returns popular
// products regardless of the query. The legacy /cgi/search.pl endpoint is
// the one that actually does relevance-based text search.
const SEARCH_URL = "https://world.openfoodfacts.org/cgi/search.pl";

// OFF asks API consumers to identify themselves with a descriptive UA.
const USER_AGENT = "kcals/1.0 (https://kcals.app)";

// Synthetic-id range for OFF results: display-only React keys. Below int4's
// minimum, so persistableFdcId() nulls one on any write, and clear of the
// other sources' ranges (reference -3e9, recent -4e9, memory -5e9, recipes
// -8e9). Ids fold to 9 digits, so this one spans -6e9 to -7e9.
const OFF_ID_FLOOR = -6_000_000_000;
const OFF_TIMEOUT_MS = 6_000;

type OffProduct = {
  code?: string;
  product_name?: string;
  product_name_en?: string;
  generic_name?: string;
  brands?: string;
  serving_size?: string;
  serving_quantity?: number | string;
  nutriments?: Record<string, number | string | undefined>;
};

type OffSearchResponse = {
  products?: OffProduct[];
  count?: number;
};

/** A stated figure, or null when the entry doesn't give one. */
function stated(v: number | string | undefined): number | null {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

const num = (v: number | string | undefined) => stated(v) ?? 0;

// Turn a barcode (string of digits) into a stable id below OFF_ID_FLOOR.
function syntheticIdFromBarcode(code: string | undefined, fallback: number): number {
  const digits = (code ?? "").replace(/\D/g, "");
  if (!digits) return OFF_ID_FLOOR - fallback;
  const folded = parseInt(digits.slice(-9), 10) || fallback;
  return OFF_ID_FLOOR - folded;
}

// OFF responses are slow and change rarely; cache for 1 hour keyed on
// (query, pageSize) so popular queries don't re-hit OFF on every search.
// Throws when OFF is down, since a cached [] would hide it for the hour;
// searchFoodLadder does the degrading.
export const searchOpenFoodFacts = unstable_cache(
  searchOpenFoodFactsUncached,
  ["off-search-v2"],
  { revalidate: 3600, tags: ["off-search"] }
);

async function searchOpenFoodFactsUncached(
  query: string,
  { pageSize = 15 }: { pageSize?: number } = {}
): Promise<UsdaFood[]> {
  if (!query.trim()) return [];

  const url = new URL(SEARCH_URL);
  url.searchParams.set("search_terms", query);
  url.searchParams.set("search_simple", "1");
  url.searchParams.set("action", "process");
  url.searchParams.set("json", "1");
  url.searchParams.set("page_size", String(pageSize));
  url.searchParams.set(
    "fields",
    [
      "code",
      "product_name",
      "product_name_en",
      "generic_name",
      "brands",
      "serving_size",
      "serving_quantity",
      "nutriments",
    ].join(",")
  );

  const res = await fetchWithTimeout(url, OFF_TIMEOUT_MS, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`OFF search error ${res.status}`);
  const data = (await res.json()) as OffSearchResponse;

  const products = data.products ?? [];

  return products
    .map((p, i): UsdaFood | null => {
      const n = p.nutriments ?? {};

      // OFF stores kcal under "energy-kcal_100g". Some entries only have
      // kJ ("energy_100g" in kJ) — fall back to that, converted.
      const kj = stated(n["energy_100g"]);
      const kcal = stated(n["energy-kcal_100g"]) ?? (kj == null ? null : kj / 4.184);
      if (kcal == null) return null;
      const per100g = {
        kcal,
        proteinG: num(n["proteins_100g"]),
        carbsG: num(n["carbohydrates_100g"]),
        fatG: num(n["fat_100g"]),
      };
      if (!plausiblePer100g(per100g)) return null;

      const name =
        p.product_name?.trim() ||
        p.product_name_en?.trim() ||
        p.generic_name?.trim() ||
        "";
      if (!name) return null;

      const servingG = (() => {
        const q = num(p.serving_quantity);
        return q > 0 ? q : null;
      })();

      return {
        fdcId: syntheticIdFromBarcode(p.code, i + 1),
        name,
        brand: p.brands?.split(",")[0]?.trim() || null,
        dataType: "OpenFoodFacts",
        per100g,
        servingSizeG: servingG,
        servingLabel: p.serving_size?.trim() || null,
      };
    })
    .filter((f): f is UsdaFood => f !== null);
}
