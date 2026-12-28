// Reads the nutrition label in a photo, for "Scan a label" on /add.
//
// The model only copies what is printed. Anything that takes arithmetic —
// kJ to kcal, salt to sodium, per-serving to per-100 g — is done in code or
// by the custom-food form, so what the user checks against the pack is the
// same column of numbers they can see on it.
//
// Server-side only. Requires GOOGLE_GENERATIVE_AI_API_KEY.

import { generateObject } from "ai";
import { google } from "@ai-sdk/google";
import { z } from "zod";

import { modelDeadline } from "@/lib/ai-food";
import type { CustomFoodDraft } from "@/lib/custom-food";
import { cleanLine } from "@/lib/food-format";
import { roundN } from "@/lib/utils";

const AI_LABEL_MODEL_ID = "gemini-3.1-flash-lite";

const KJ_PER_KCAL = 4.184;
// Salt is 40% sodium by weight, the conversion EU labels use.
const SODIUM_MG_PER_SALT_G = 400;

const figure = (what: string) =>
  z
    .number()
    .nullable()
    .describe(`${what}, from the column named in \`basis\`. Null if not printed.`);

const LabelSchema = z.object({
  found: z
    .boolean()
    .describe(
      "true only when the photo shows a nutrition table or panel whose calories or energy figure you can read."
    ),
  name: z
    .string()
    .nullable()
    .describe(
      "The product's name as printed on the pack, without the brand and in normal capitalisation ('Multigrain bread', not 'MULTIGRAIN BREAD'). Null when the photo doesn't show it."
    ),
  brand: z
    .string()
    .nullable()
    .describe("The brand, only if the photo shows it. Null otherwise."),
  basis: z
    .enum(["per100", "perServing"])
    .describe(
      "Which column every figure below was read from. 'per100' when the label has a per 100 g or per 100 ml column, 'perServing' when it only has per serving."
    ),
  servingSizeG: z
    .number()
    .nullable()
    .describe(
      "Weight of one serving in grams as printed; a size in ml counts as the same number of grams. Null when the label gives none."
    ),
  servingLabel: z
    .string()
    .nullable()
    .describe(
      "One serving in household terms as printed, without the weight: '1 slice', '2 biscuits', '1 cup'. Null when the label gives none."
    ),
  energyKcal: figure("Energy in kcal (US labels call it Calories)"),
  energyKj: figure("Energy in kJ"),
  proteinG: figure("Protein in grams"),
  carbsG: figure("Total carbohydrate in grams"),
  fatG: figure("Total fat in grams"),
  fiberG: figure("Dietary fibre in grams"),
  sugarG: figure("Total sugars in grams"),
  saturatedFatG: figure("Saturated fat in grams"),
  sodiumMg: figure("Sodium in milligrams"),
  saltG: figure("Salt in grams"),
  cholesterolMg: figure("Cholesterol in milligrams"),
});

/**
 * Read a photographed nutrition label into a draft for the custom-food form.
 * Null when there is no readable label in the photo. Throws when the model
 * can't be reached, which is a different thing to tell the user.
 */
export async function readLabel(
  image: Uint8Array,
  mediaType: string,
  signal?: AbortSignal
): Promise<CustomFoodDraft | null> {
  const { object } = await generateObject({
    abortSignal: modelDeadline(45_000, signal),
    model: google(AI_LABEL_MODEL_ID),
    schema: LabelSchema,
    schemaName: "NutritionLabel",
    schemaDescription: "The figures printed on a food's nutrition label.",
    system: [
      "You copy the figures off a photographed nutrition label.",
      "You are a reader, not a nutritionist: every number you return must be printed on the label. Never estimate, convert or calculate one, and never fill a gap from what you know about the product.",
      "",
      "Rules:",
      "- Read every figure from one column. With both a per 100 g (or 100 ml) and a per serving column, use per 100 g.",
      "- With both 'as sold' and 'as prepared' (or 'with milk') columns, use as sold.",
      "- Percentages are daily values (% DV, % RI, % NRV). Never return one as a figure.",
      "- A comma between digits is a decimal point: '3,5 g' is 3.5.",
      "- 'Less than' a figure is that figure: '<1 g' is 1, '<0.5 g' is 0.5. 'Trace' and 'nil' are 0.",
      "- Labels may be in any language. Return the name in Latin script.",
    ].join("\n"),
    messages: [
      {
        role: "user",
        content: [
          { type: "image", image, mediaType },
          { type: "text", text: "Read this nutrition label." },
        ],
      },
    ],
  });

  const kcal =
    printed(object.energyKcal) ?? scaled(object.energyKj, 1 / KJ_PER_KCAL);
  if (!object.found || kcal == null) return null;

  const name = cleanLine(object.name, 120);
  const brand = cleanLine(object.brand, 120) || null;
  return {
    name,
    // A pack that is only its brand ("Cheerios") gets it back twice.
    brand: brand?.toLowerCase() === name.toLowerCase() ? null : brand,
    basis: object.basis,
    servingSizeG: printed(object.servingSizeG) || null,
    servingLabel: servingName(object.servingLabel),
    kcal,
    proteinG: printed(object.proteinG),
    carbsG: printed(object.carbsG),
    fatG: printed(object.fatG),
    fiberG: printed(object.fiberG),
    sugarG: printed(object.sugarG),
    saturatedFatG: printed(object.saturatedFatG),
    sodiumMg:
      printed(object.sodiumMg) ?? scaled(object.saltG, SODIUM_MG_PER_SALT_G),
    cholesterolMg: printed(object.cholesterolMg),
  };
}

/** Drops a serving "name" that is only a number or a weight ("330ml"): the
 *  portion sheet would read "1 330ml = 330g". */
function servingName(raw: string | null): string | null {
  const label = cleanLine(raw, 60);
  return label && !/^[\d.,\s]*(g|ml)?$/i.test(label) ? label : null;
}

function printed(n: number | null): number | null {
  return n != null && Number.isFinite(n) && n >= 0 ? n : null;
}

function scaled(n: number | null, factor: number): number | null {
  const value = printed(n);
  return value == null ? null : roundN(value * factor, 1);
}
