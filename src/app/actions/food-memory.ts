"use server";

import { revalidatePath } from "next/cache";

import { db } from "@/lib/db";
import { requireUserId } from "@/lib/session";

// Forget one food "Describe a meal" learned from a correction (see
// lib/food-memory.ts). The words go back to being matched the usual way.
export async function forgetFood(memoryId: number) {
  const userId = await requireUserId();
  await db.foodMemory.deleteMany({ where: { id: memoryId, userId } });
  revalidatePath("/settings");
}
