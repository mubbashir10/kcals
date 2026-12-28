// AI fallback for food search. Runs only when USDA + OFF + community
// queries all return zero rows — see /api/foods/search/ai.
//
// Uses Gemini Flash via the Google Generative AI API directly, in two
// steps:
//   1. generateText with the built-in googleSearch tool, grounded → a
//      free-form answer plus source URLs.
//   2. generateObject on that answer to extract typed per-100g macros.
//
// Why two calls: Gemini does not allow the built-in `googleSearch` tool
// in the same request as a response schema or function tool. Asking for
// both at once 400s, so we split: ground first, then structure. Costs a
// second small call but is the only reliable shape today.
//
// Server-side only — never import from a client component. Requires
// GOOGLE_GENERATIVE_AI_API_KEY (get one at https://aistudio.google.com).

import {
  clampMacroG,
  MAX_MACRO_PER_100G,
  plausiblePer100g,
  type Nutrients,
} from "@/lib/nutrition";
import { db } from "@/lib/db";
import { cleanLine, titleCase } from "@/lib/food-format";
import { lockForUser } from "@/lib/meal-target";
import { round1 } from "@/lib/utils";
import { generateObject, generateText } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";

const AI_FOOD_MODEL_ID = "gemini-3.1-flash-lite";

// Synthetic-id range for AI results that have NOT yet been saved to the
// DB. Below int4's minimum and clear of the other display-only ranges (see
// openfoodfacts.ts). Approval moves the row into CustomFood with a
// real id, and the result is then surfaced with `-customFood.id` like
// any other community entry.
const AI_PREVIEW_ID = -2_500_000_000;

/** When to give up on a model call: when the caller has gone, or after `ms`.
 *  A stalled call otherwise leaves a spinner nothing ever ends. */
export function modelDeadline(ms: number, signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(ms);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

const NutritionSchema = z.object({
  // The model's normalized, search-corroborated name for the food. We
  // store this instead of the raw query so "biryani" doesn't end up as
  // "biriyani" or "biryani recipe" in the DB.
  canonicalName: z
    .string()
    .describe("Plain, lowercase food name as it'd appear in a recipe book."),

  // Per-100g macros. Should match the values cited in the grounded text.
  kcal: z.number().describe("Energy per 100g, in kcal."),
  proteinG: z.number().describe("Protein per 100g, in grams."),
  carbsG: z.number().describe("Carbohydrates per 100g, in grams."),
  fatG: z.number().describe("Fat per 100g, in grams."),

  // Optional default serving. Helps the portion dialog default to "1
  // chapati" instead of always "100g" for foods that have a clear
  // single-portion convention.
  servingSizeG: z
    .number()
    .nullable()
    .describe(
      "Typical single-serving size in grams, or null if there is no obvious one (e.g. raw ingredients)."
    ),
  servingLabel: z
    .string()
    .nullable()
    .describe(
      "Human label for one serving, e.g. '1 chapati', '1 cup', '1 bowl'. Null if not applicable."
    ),

  confidence: z
    .enum(["low", "medium", "high"])
    .describe(
      "How confident the grounded text made you. 'low' if the numbers vary wildly across sources or the food is ambiguous."
    ),

  // Set when the grounded text says no reliable nutrition data was
  // found, or the query isn't a real food. The route then returns null
  // instead of showing a fabricated result.
  notFound: z
    .boolean()
    .describe(
      "true when the search returned no usable nutrition info for this food (e.g. obscure local brand with no online presence)."
    ),
});

export type AiFoodNutrition = z.infer<typeof NutritionSchema>;

export type AiFoodResult = {
  /** Stable synthetic id for this preview row. Negative, never collides. */
  fdcId: number;
  name: string;
  brand: null;
  /** Tag used by the client to render the AI badge. */
  dataType: "AI";
  per100g: Nutrients;
  servingSizeG: number | null;
  servingLabel: string | null;
  /** Model id we used. Persisted onto the CustomFood row on approval. */
  aiModel: string;
  /** URLs the model grounded against. Persisted for provenance. */
  aiSources: string[];
  /** Forwarded so the UI can warn on low-confidence numbers. */
  aiConfidence: AiFoodNutrition["confidence"];
};

/**
 * Ask Gemini for per-100g nutrition for the given query, grounded with
 * Google Search. Returns a single AiFoodResult on success, or null when the
 * model found nothing believable. Throws when the model can't be reached,
 * which is a different thing to tell the user. The caller is responsible for
 * showing the result and only persisting it on explicit approval.
 */
export async function generateAiFood(
  query: string,
  signal?: AbortSignal
): Promise<AiFoodResult | null> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return null;

  const abortSignal = modelDeadline(45_000, signal);

  // Step 1 — grounded research. Free text + source URLs.
  const grounded = await generateText({
    model: google(AI_FOOD_MODEL_ID),
    tools: {
      google_search: google.tools.googleSearch({}),
    },
    system:
      "You research nutrition information for foods. Always call google_search to find authoritative per-100g nutrition data. Prefer USDA, official nutrition databases, and brand-published label values over recipe blogs. If the food appears to be a real product or dish, summarize: canonical name, per-100g kcal/protein/carbs/fat, typical serving size, and how confident the sources made you. If no reliable info exists (obscure local brand, made-up name, etc.), say so explicitly.",
    prompt: `Research per-100g nutrition for: ${trimmed}`,
    abortSignal,
  });

  const groundedText = grounded.text?.trim() ?? "";
  if (groundedText.length === 0) {
    console.warn("[ai-food] grounded step returned empty text", { query });
    return null;
  }

  const sources = (grounded.sources ?? [])
    .filter((s) => s.sourceType === "url")
    .map((s) => s.url)
    .filter((u): u is string => typeof u === "string" && u.length > 0)
    .slice(0, 10);

  // Step 2 — structure the grounded text. No tools, no search; just
  // schema-enforced extraction so we get clean numbers back.
  const { object: data } = await generateObject({
    model: google(AI_FOOD_MODEL_ID),
    schema: NutritionSchema,
    schemaName: "FoodNutrition",
    schemaDescription:
      "Per-100g nutrition for a single food item, extracted from grounded research.",
    system:
      "Extract per-100g nutrition values from the research notes. Use the numbers exactly as cited. If the notes say no reliable info was found, set notFound=true and leave numeric fields at 0.",
    prompt: `Research notes for "${trimmed}":\n\n${groundedText}`,
    abortSignal,
  });

  const per100g: Nutrients = {
    kcal: data.kcal,
    proteinG: clampMacroG(data.proteinG, MAX_MACRO_PER_100G),
    carbsG: clampMacroG(data.carbsG, MAX_MACRO_PER_100G),
    fatG: clampMacroG(data.fatG, MAX_MACRO_PER_100G),
  };
  // Same check saveAiFood makes, so nothing is offered that can't be saved.
  if (data.notFound || !plausiblePer100g(per100g)) return null;

  return {
    fdcId: AI_PREVIEW_ID,
    name: data.canonicalName || trimmed,
    brand: null,
    dataType: "AI",
    per100g,
    servingSizeG: data.servingSizeG,
    servingLabel: data.servingLabel,
    aiModel: AI_FOOD_MODEL_ID,
    aiSources: sources,
    aiConfidence: data.confidence,
  };
}

// ───────────────────────────────────────────────────────────────────────
// Persistence
// ───────────────────────────────────────────────────────────────────────

export type AiFoodDraft = {
  name: string;
  /** Per-100g, as generated. */
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  servingSizeG: number | null;
  servingLabel: string | null;
  aiModel: string;
  aiSources: string[];
};

/**
 * Persist an AI estimate into the shared food library as a CustomFood with
 * source='AI'. Shared by the two places a user can approve one — tapping an
 * AI search result, and confirming a described meal that fell through to
 * research — so the same guards apply to both.
 *
 * Approval means "yes, this lives in our library now". Whether the food is
 * then logged is a separate decision.
 */
export async function saveAiFood(
  userId: string,
  input: AiFoodDraft
): Promise<number> {
  // Title-case on the way in so AI foods live in the library looking like
  // the manually-entered ones ("Qalmi Date", not "qalmi date") — the model
  // is told to return a lowercase canonical name, so this is the gate that
  // normalizes it for storage.
  const name = titleCase(cleanLine(input.name, 121));
  if (name.length === 0 || name.length > 120) {
    throw new Error("Invalid name");
  }
  const figures = {
    kcal: round1(input.kcal),
    proteinG: clampMacroG(input.proteinG, MAX_MACRO_PER_100G),
    carbsG: clampMacroG(input.carbsG, MAX_MACRO_PER_100G),
    fatG: clampMacroG(input.fatG, MAX_MACRO_PER_100G),
  };
  if (!plausiblePer100g(figures)) throw new Error("Implausible kcal");

  return db.$transaction(async (tx) => {
    // Approving the same estimate again — a second tap, a retried save — is
    // the same food, not another copy in everyone's search.
    await lockForUser(tx, userId, `ai-food:${name}`);
    const same = await tx.customFood.findFirst({
      where: { createdById: userId, source: "AI", name, ...figures },
      select: { id: true },
    });
    if (same) return same.id;

    const food = await tx.customFood.create({
      data: {
        createdById: userId,
        name,
        brand: null,
        ...figures,
        servingSizeG:
          input.servingSizeG != null && input.servingSizeG > 0
            ? round1(Math.min(input.servingSizeG, 5000))
            : null,
        servingLabel: cleanLine(input.servingLabel, 60) || null,
        source: "AI",
        // The client hands the draft back, so neither of these is taken on
        // trust: the model is ours to name, and a source has to be a web link.
        aiModel: AI_FOOD_MODEL_ID,
        aiSources: Array.from(new Set(input.aiSources))
          .filter((s) => typeof s === "string" && /^https?:\/\/\S{1,1000}$/.test(s))
          .slice(0, 10),
      },
      select: { id: true },
    });
    return food.id;
  });
}
