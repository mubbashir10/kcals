import { cache } from "react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { RecipeBuilder } from "@/components/recipe-builder";
import { db } from "@/lib/db";
import { requireUserId } from "@/lib/session";

export const dynamic = "force-dynamic";

// Shared by the title and the page, so naming the tab costs no second query.
const loadRecipe = cache(async (rawId: string) => {
  const id = /^\d{1,10}$/.test(rawId) ? Number(rawId) : NaN;
  // Ids are int4; a larger one makes the query throw rather than find nothing.
  if (!(id > 0 && id <= 2_147_483_647)) return null;
  const userId = await requireUserId();
  return db.recipe.findFirst({
    where: { id, userId },
    include: { ingredients: { orderBy: { position: "asc" } } },
  });
});

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const recipe = await loadRecipe((await params).id);
  return { title: recipe?.name ?? "Recipe" };
}

export default async function RecipeEditPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const recipe = await loadRecipe((await params).id);
  if (!recipe) notFound();

  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden
        className="ambient pointer-events-none absolute inset-x-0 top-0 -z-10 h-[480px]"
      />

      <header className="sticky top-0 z-10 border-b border-border/60 bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center gap-3 px-6">
          <AppLink
            href="/recipes"
            direction="back"
            aria-label="Back"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </AppLink>
          <h1 className="text-sm font-semibold tracking-tight">Recipe</h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <RecipeBuilder
          recipe={{
            id: recipe.id,
            name: recipe.name,
            totalWeightG: recipe.totalWeightG,
            servings: recipe.servings,
            ingredients: recipe.ingredients.map((i) => ({
              id: i.id,
              fdcId: i.fdcId,
              name: i.name,
              brand: i.brand,
              per100Kcal: i.per100Kcal,
              per100ProteinG: i.per100ProteinG,
              per100CarbsG: i.per100CarbsG,
              per100FatG: i.per100FatG,
              grams: i.grams,
            })),
          }}
        />
      </main>
    </div>
  );
}
