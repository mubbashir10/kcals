"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { cleanLine } from "@/lib/food-format";
import { MAX_KCAL_PER_100G } from "@/lib/nutrition";
import { requireUserId } from "@/lib/session";
import { round1 } from "@/lib/utils";

export type CustomFoodInput = {
  name: string;
  brand: string | null;

  // Per-100g — kcal required, the rest optional
  kcal: number;
  proteinG: number | null;
  carbsG: number | null;
  fatG: number | null;
  fiberG: number | null;
  sugarG: number | null;
  saturatedFatG: number | null;
  sodiumMg: number | null;
  cholesterolMg: number | null;

  servingSizeG: number | null;
  servingLabel: string | null;
};

function bound(
  value: number | null,
  min: number,
  max: number,
  label: string
): number | null {
  if (value == null) return null;
  const v = round1(value);
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new Error(`Invalid ${label}`);
  }
  return v;
}

function validate(input: CustomFoodInput) {
  const name = cleanLine(input.name, 121);
  if (name.length === 0) throw new Error("Name is required");
  if (name.length > 120) throw new Error("Name is too long");

  // Zero is a real answer: water, black coffee, diet drinks.
  const kcal = round1(input.kcal);
  if (!Number.isFinite(kcal) || kcal < 0 || kcal > MAX_KCAL_PER_100G) {
    throw new Error(`Calories must be 0–${MAX_KCAL_PER_100G} kcal/100g`);
  }

  return {
    name,
    brand: cleanLine(input.brand, 120) || null,
    kcal,
    proteinG: bound(input.proteinG, 0, 100, "protein"),
    carbsG: bound(input.carbsG, 0, 100, "carbs"),
    fatG: bound(input.fatG, 0, 100, "fat"),
    fiberG: bound(input.fiberG, 0, 100, "fiber"),
    sugarG: bound(input.sugarG, 0, 100, "sugar"),
    saturatedFatG: bound(input.saturatedFatG, 0, 100, "saturated fat"),
    sodiumMg: bound(input.sodiumMg, 0, 100000, "sodium"),
    cholesterolMg: bound(input.cholesterolMg, 0, 5000, "cholesterol"),
    servingSizeG: bound(input.servingSizeG, 0.1, 5000, "serving size"),
    servingLabel: cleanLine(input.servingLabel, 60) || null,
  };
}

export async function createCustomFood(input: CustomFoodInput) {
  const createdById = await requireUserId();
  const data = validate(input);
  const food = await db.customFood.create({
    data: { createdById, ...data },
  });
  revalidatePath("/");
  revalidatePath("/add");
  return food.id;
}

/** Only the contributor can edit their own entry. */
export async function updateCustomFood(id: number, input: CustomFoodInput) {
  const createdById = await requireUserId();
  const data = validate(input);
  const { count } = await db.customFood.updateMany({
    where: { id, createdById },
    data,
  });
  if (count === 0) throw new Error("Food not found");
  revalidatePath("/");
  revalidatePath("/add");
}

/** Only the contributor can delete their own entry. */
export async function deleteCustomFood(id: number) {
  const createdById = await requireUserId();
  await db.customFood.deleteMany({ where: { id, createdById } });
  revalidatePath("/");
  revalidatePath("/add");
}

