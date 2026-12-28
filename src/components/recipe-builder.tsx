"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";

import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchInput } from "@/components/search-input";
import { Stat } from "@/components/meal-card-parts";
import { formatServings } from "@/components/recipe-list-item";
import { cn, parseNumber, round1 } from "@/lib/utils";
import { scaleFrom100g } from "@/lib/nutrition";
import { dataTypeLabel, titleCase } from "@/lib/food-format";
import {
  MAX_RECIPE_GRAMS,
  MAX_RECIPE_NAME,
  MAX_RECIPE_SERVINGS,
  UNTITLED_RECIPE,
} from "@/lib/recipe-validate";
import { toast } from "@/lib/toast";
import { useSave } from "@/lib/use-save";
import { useFoodSearch, type SearchFood } from "@/lib/use-food-search";
import { computeRecipeTotals } from "@/lib/recipe-totals";
import { approveAiFood } from "@/app/add/actions";
import {
  addRecipeIngredient,
  deleteRecipe,
  removeRecipeIngredient,
  renameRecipe,
  updateRecipe,
  updateRecipeIngredientGrams,
} from "@/app/actions/recipes";

/** A recipe keeps its own name as typed; every other source is title-cased. */
function foodTitle(food: SearchFood): string {
  return food.dataType === "Recipe" ? food.name : titleCase(food.name);
}

/** A gram weight, or null when the field doesn't hold a usable one. */
function parseRecipeGrams(text: string): number | null {
  const g = parseNumber(text);
  return g !== null && round1(g) > 0 && g <= MAX_RECIPE_GRAMS ? g : null;
}

export type RecipeBuilderIngredient = {
  id: number;
  fdcId: number | null;
  name: string;
  brand: string | null;
  per100Kcal: number;
  per100ProteinG: number;
  per100CarbsG: number;
  per100FatG: number;
  grams: number;
};

export type RecipeBuilderData = {
  id: number;
  name: string;
  /** Null = derive from sum of ingredient grams. */
  totalWeightG: number | null;
  servings: number | null;
  ingredients: RecipeBuilderIngredient[];
};

export function RecipeBuilder({ recipe }: { recipe: RecipeBuilderData }) {
  const router = useRouter();
  const [editMetaOpen, setEditMetaOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [selected, setSelected] = useState<SearchFood | null>(null);
  // Which AI preview row is currently being approved — used to show a
  // spinner on just that row while we persist it to CustomFood.
  const [approvingAiId, setApprovingAiId] = useState<number | null>(null);
  const [editingIng, setEditingIng] = useState<RecipeBuilderIngredient | null>(
    null
  );
  const [removing, remove] = useSave();
  // The name as last typed here. The inline field saves on blur, so tapping
  // "Set weight" opens the details dialog before that save has come back; it
  // has to start from this name, not from the one still in `recipe`.
  const [name, setName] = useState(recipe.name);
  // Approving an AI row adds it to the shared library, so each is approved
  // once however many times it's tapped. Keyed by what it says, not by fdcId:
  // every AI preview has the same one.
  const approvedIds = useRef(new Map<string, number>());
  const latestSelect = useRef(0);

  const totals = computeRecipeTotals(recipe);

  // Search-result tap → portion dialog. AI previews are approved first
  // (persisted as a CustomFood with source='AI'), so the ingredient gets
  // a stable fdcId pointer (-customFoodId) instead of the transient
  // preview id. Mirrors /add's onResultSelect.
  async function onSearchSelect(food: SearchFood) {
    const selectId = ++latestSelect.current;
    if (food.dataType !== "AI" || food.aiModel == null) {
      setSelected(food);
      return;
    }
    if (approvingAiId !== null) return;
    const key = JSON.stringify([food.name, food.per100g, food.servingSizeG]);
    setApprovingAiId(food.fdcId);
    try {
      let newId = approvedIds.current.get(key);
      if (newId === undefined) {
        newId = await approveAiFood({
          name: food.name,
          kcal: food.per100g.kcal,
          proteinG: food.per100g.proteinG,
          carbsG: food.per100g.carbsG,
          fatG: food.per100g.fatG,
          servingSizeG: food.servingSizeG,
          servingLabel: food.servingLabel,
          aiModel: food.aiModel,
          aiSources: food.aiSources ?? [],
        });
        approvedIds.current.set(key, newId);
      }
      // Something else was picked while this one was being saved.
      if (selectId !== latestSelect.current) return;
      setSelected({
        ...food,
        fdcId: -newId,
        // Keep the AI badge in the portion dialog so the user is still
        // reminded these are estimates as they pick a serving.
        dataType: "AI",
      });
    } catch (err) {
      console.error("AI approval failed", err);
      toast("Couldn't add that food. Check your connection and try again.", "error");
    } finally {
      setApprovingAiId(null);
    }
  }

  async function addIngredient(food: SearchFood, grams: number) {
    await addRecipeIngredient(recipe.id, {
      // A recipe's search id is display-only; it points at no stored food.
      fdcId: food.dataType === "Recipe" ? null : food.fdcId,
      name: foodTitle(food),
      brand: food.brand,
      per100Kcal: food.per100g.kcal,
      per100ProteinG: food.per100g.proteinG,
      per100CarbsG: food.per100g.carbsG,
      per100FatG: food.per100g.fatG,
      grams,
    });
  }

  function removeIngredient(i: RecipeBuilderIngredient, row: Element | null) {
    if (removing) return;
    // Found now, while the row is still there: once it's gone, focus would
    // fall back to the top of the page.
    const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
    remove(() => removeRecipeIngredient(i.id), {
      success: `Removed ${i.name}`,
      onSuccess: () => {
        neighbour?.querySelector("button")?.focus();
        router.refresh();
      },
    });
  }

  return (
    <>
      {/* Recipe header — inline-editable name, secondary weight/servings
          button that opens the details dialog, and the menu. */}
      <section className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <InlineRecipeName
            recipeId={recipe.id}
            initialName={recipe.name}
            onNameChange={setName}
          />
          <button
            type="button"
            onClick={() => setEditMetaOpen(true)}
            className="mt-1 inline-flex items-center gap-1 rounded text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            {totals.effectiveTotalWeightG > 0 ? (
              <>
                {Math.round(totals.effectiveTotalWeightG)}g
                {totals.weightIsDerived ? " (from ingredients)" : " total"}
              </>
            ) : (
              <>Set weight</>
            )}
            {recipe.servings != null && (
              <> · {formatServings(recipe.servings)}</>
            )}
            {totals.servingG != null && (
              <> ({Math.round(totals.servingG)}g each)</>
            )}
          </button>
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            aria-label="Recipe options"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground aria-expanded:bg-muted"
          >
            <MoreHorizontal className="h-4 w-4" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="rounded-xl p-1.5">
            <DropdownMenuGroup>
              <DropdownMenuItem
                render={
                  <AppLink
                    href={`/add?recipeId=${recipe.id}`}
                    className="cursor-pointer rounded-lg text-sm"
                  />
                }
              >
                <Plus className="mr-2 h-3.5 w-3.5" />
                Add to meal
              </DropdownMenuItem>
              <DropdownMenuItem
                className="cursor-pointer rounded-lg text-sm"
                // setTimeout 0 defers the dialog open until after Base UI
                // finishes closing the menu + restoring focus, or the
                // dialog mount loses the race and never appears.
                onClick={() => setTimeout(() => setEditMetaOpen(true), 0)}
              >
                <Pencil className="mr-2 h-3.5 w-3.5" />
                Edit details
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                className="cursor-pointer rounded-lg text-sm"
                onClick={() => setTimeout(() => setDeleteOpen(true), 0)}
              >
                <Trash2 className="mr-2 h-3.5 w-3.5" />
                Delete recipe
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </section>

      {/* Derived totals — what your composition currently yields. */}
      <section className="mt-6 rounded-2xl border border-border/60 bg-card p-5 shadow-sm">
        <div className="flex items-baseline justify-between">
          <span className="text-xs font-medium text-muted-foreground">
            Per 100g
          </span>
          {totals.perServingKcal != null && (
            <span className="text-[11px] text-muted-foreground">
              <span className="font-semibold text-foreground/80 tabular-nums">
                {Math.round(totals.perServingKcal)}
              </span>{" "}
              kcal / serving
            </span>
          )}
        </div>
        <div className="mt-3 grid grid-cols-4 gap-2">
          <Stat label="kcal" value={Math.round(totals.per100Kcal)} emphasis />
          <Stat label="P" value={round1(totals.per100ProteinG)} unit="g" />
          <Stat label="C" value={round1(totals.per100CarbsG)} unit="g" />
          <Stat label="F" value={round1(totals.per100FatG)} unit="g" />
        </div>
      </section>

      {/* Ingredients list. */}
      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2 px-1">
          <span className="text-xs font-medium text-muted-foreground">
            Ingredients
          </span>
          <span className="text-[10px] tabular-nums text-muted-foreground">
            {recipe.ingredients.length}
          </span>
          <div className="h-px flex-1 bg-border/60" />
        </div>

        {recipe.ingredients.length === 0 ? (
          <Card className="rounded-2xl border-dashed border-border/60 bg-card/40 px-6 py-10 text-center shadow-none">
            <p className="text-sm text-muted-foreground">No ingredients yet.</p>
            <p className="mt-1 text-xs text-muted-foreground">
              Search for a food below to add one.
            </p>
          </Card>
        ) : (
          <ul className="space-y-2">
            {recipe.ingredients.map((i) => {
              const kcal = i.per100Kcal * (i.grams / 100);
              return (
                <li
                  key={i.id}
                  className="flex items-center justify-between rounded-2xl border border-border/60 bg-card p-4"
                >
                  <button
                    type="button"
                    onClick={() => setEditingIng(i)}
                    className="min-w-0 flex-1 pr-4 text-left"
                  >
                    <p className="truncate text-sm font-medium">{i.name}</p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {i.brand ? `${i.brand} · ` : ""}
                      {round1(i.grams)}g · {Math.round(kcal)} kcal
                    </p>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove ${i.name}`}
                    disabled={removing}
                    onClick={(e) => removeIngredient(i, e.currentTarget.closest("li"))}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Search — same data as /add, but tap appends as ingredient. */}
      <section className="mt-8">
        <div className="mb-3 flex items-center gap-2 px-1">
          <span className="text-xs font-medium text-muted-foreground">
            Add ingredient
          </span>
          <div className="h-px flex-1 bg-border/60" />
        </div>
        <IngredientSearch
          onSelect={onSearchSelect}
          approvingAiId={approvingAiId}
          currentRecipeId={recipe.id}
        />
      </section>

      {/* Dialogs */}
      <IngredientPortionDialog
        food={selected}
        // Only this food: a slow add that finishes late mustn't close a dialog
        // since opened on another.
        onClose={(food) => setSelected((cur) => (cur === food ? null : cur))}
        onAdd={addIngredient}
        onAdded={() => router.refresh()}
      />
      <EditIngredientDialog
        ingredient={editingIng}
        onClose={() => setEditingIng(null)}
        onSaved={() => router.refresh()}
      />
      <EditRecipeMetaDialog
        open={editMetaOpen}
        recipe={{ ...recipe, name }}
        onSaved={setName}
        onClose={() => setEditMetaOpen(false)}
      />
      <DeleteRecipeDialog
        open={deleteOpen}
        recipeId={recipe.id}
        onClose={() => setDeleteOpen(false)}
      />
    </>
  );
}

/**
 * Inline-editable recipe name. Saves on blur (or Enter) when changed.
 * When the value still equals the draft placeholder, we auto-select the
 * text on mount so the user can immediately type over it.
 */
function InlineRecipeName({
  recipeId,
  initialName,
  onNameChange,
}: {
  recipeId: number;
  initialName: string;
  /** The name as committed here, before the server has confirmed it. */
  onNameChange: (name: string) => void;
}) {
  const [value, setValue] = useState(initialName);
  const [, save] = useSave();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  // Track the last persisted value so blur with no change skips the round-trip.
  const lastSaved = useRef(initialName);

  useEffect(() => {
    // Re-sync when the name changes server-side (e.g. via the Edit recipe
    // dialog → router.refresh). Skip this component's own saves — lastSaved
    // already matches — so we don't clobber in-progress typing.
    if (initialName !== lastSaved.current) {
      setValue(initialName);
      lastSaved.current = initialName;
      onNameChange(initialName);
    }
    // Auto-focus & select for fresh drafts so typing over works
    // immediately.
    if (initialName === UNTITLED_RECIPE && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [initialName, onNameChange]);

  function commit() {
    const trimmed = value.trim();
    if (trimmed.length === 0) {
      // Empty name is invalid — snap back to the last saved value.
      setValue(lastSaved.current);
      return;
    }
    if (trimmed === lastSaved.current) return;
    const previous = lastSaved.current;
    lastSaved.current = trimmed;
    onNameChange(trimmed);
    save(() => renameRecipe(recipeId, trimmed), {
      onSuccess: () => router.refresh(),
      // Nothing was saved, so leave the text and let the next blur try again.
      onError: () => {
        if (lastSaved.current === trimmed) lastSaved.current = previous;
      },
    });
  }

  return (
    <input
      ref={inputRef}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
      aria-label="Recipe name"
      placeholder="Recipe name"
      maxLength={MAX_RECIPE_NAME}
      className={cn(
        "w-full truncate rounded-md border border-transparent bg-transparent px-1 py-0.5 -ml-1",
        "text-2xl font-semibold tracking-tight outline-none",
        "transition-colors hover:border-border/60 focus:border-border focus:bg-card focus-visible:ring-2 focus-visible:ring-ring/40"
      )}
    />
  );
}

function IngredientSearch({
  onSelect,
  approvingAiId,
  currentRecipeId,
}: {
  onSelect: (food: SearchFood) => void;
  approvingAiId: number | null;
  currentRecipeId: number;
}) {
  const { query, setQuery, results, loading, error, aiError, aiResult, aiLoading } =
    useFoodSearch({ excludeRecipeId: currentRecipeId });
  const searched = query.trim().length >= 2;
  // What a sighted user reads off the list as it changes, in a sentence.
  const status = !searched
    ? ""
    : aiLoading
      ? "Not in our databases. Searching the web with AI."
      : loading
        ? "Searching"
        : (error ?? aiError)
          ? (error ?? aiError)
          : results.length > 0
            ? `${results.length} ${results.length === 1 ? "result" : "results"}`
            : aiResult
              ? "1 AI estimate"
              : "No results";

  return (
    <div>
      <SearchInput
        compact
        value={query}
        onChange={setQuery}
        placeholder="Search foods to add"
      />
      <div role="status" className="sr-only">
        {status}
      </div>

      <div className="mt-4">
        {loading && (
          // Source ladder for the ingredient search. Same as /add — other
          // recipes show too (added as frozen snapshots, e.g. a gravy
          // recipe inside a biryani); only the recipe being edited is
          // filtered out so it can't reference itself.
          <div className="space-y-2 px-1">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              Searching
            </div>
            <div className="flex flex-wrap gap-1.5">
              {["Recently logged", "My foods", "My recipes", "Reference", "Community", "USDA", "Open Food Facts"].map((s) => (
                <span
                  key={s}
                  className="inline-flex items-center rounded-full border border-border/60 bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground"
                >
                  {s}
                </span>
              ))}
            </div>
          </div>
        )}

        {!loading && error && (
          <p className="px-1 text-sm text-destructive">{error}</p>
        )}

        {!loading && !error && searched && results.length === 0 && (
          <div className="space-y-3 px-1 text-sm">
            {aiLoading && (
              // Combined "not in DB → trying web AI" indicator. One block
              // so the user reads it as a single narrative — "not in our
              // stuff, checking the web" — instead of two separate misses.
              <div className="flex items-start gap-3 rounded-2xl border border-dashed border-foreground/30 bg-card/40 p-4">
                <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-foreground/60" />
                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-medium">
                    Not in our databases — searching the web with AI…
                  </p>
                  <p className="text-[11px] text-muted-foreground">
                    Asking Gemini to estimate nutrition for &ldquo;
                    {query.trim()}&rdquo; from public sources.
                  </p>
                </div>
              </div>
            )}

            {!aiLoading && aiResult && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 px-1">
                  <Sparkles className="h-3 w-3 text-foreground/60" />
                  <span className="text-xs font-medium text-muted-foreground">
                    AI estimate
                  </span>
                  <div className="h-px flex-1 bg-border/60" />
                </div>
                <AiIngredientRow
                  food={aiResult}
                  pending={approvingAiId === aiResult.fdcId}
                  onSelect={onSelect}
                />
                <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
                  Generated from web search. Tap to save to the community
                  library and add as an ingredient — double-check the numbers
                  before relying on them.
                </p>
              </div>
            )}

            {!aiLoading && !aiResult && (
              <p className="text-muted-foreground">
                {aiError ? (
                  <>
                    Nothing in our databases for &ldquo;{query.trim()}&rdquo;.{" "}
                    {aiError}
                  </>
                ) : (
                  <>
                    Couldn&rsquo;t find &ldquo;{query.trim()}&rdquo; in our
                    databases or via web search.
                  </>
                )}
              </p>
            )}
          </div>
        )}

        {!loading && results.length > 0 && (
          <ul className="space-y-2">
            {results.map((f) => (
              <li key={f.fdcId}>
                <button
                  type="button"
                  onClick={() => onSelect(f)}
                  className="group flex w-full items-center justify-between rounded-2xl border border-border/60 bg-card p-3.5 text-left transition-all hover:border-border hover:shadow-sm"
                >
                  <div className="min-w-0 flex-1 pr-4">
                    <p className="truncate text-sm font-medium">
                      {foodTitle(f)}
                    </p>
                    <p className="mt-0.5 truncate text-xs text-muted-foreground">
                      {f.brand ? `${f.brand} · ` : ""}
                      {dataTypeLabel(f.dataType)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <div className="text-right">
                      <div className="text-sm font-semibold tabular-nums">
                        {Math.round(f.per100g.kcal)}
                      </div>
                      <div className="text-xs font-medium text-muted-foreground">
                        kcal/100g
                      </div>
                    </div>
                    <div className="grid h-7 w-7 place-items-center rounded-full bg-muted transition-colors group-hover:bg-grad-primary group-hover:text-white">
                      <Plus className="h-3.5 w-3.5" />
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function AiIngredientRow({
  food: f,
  pending,
  onSelect,
}: {
  food: SearchFood;
  pending: boolean;
  onSelect: (f: SearchFood) => void;
}) {
  const confidence = f.aiConfidence;
  return (
    <button
      type="button"
      onClick={() => onSelect(f)}
      disabled={pending}
      className="group flex w-full items-center justify-between rounded-2xl border border-dashed border-foreground/30 bg-card p-4 text-left transition-all hover:border-foreground/60 hover:shadow-sm disabled:cursor-wait disabled:opacity-70"
    >
      <div className="min-w-0 flex-1 pr-4">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3 w-3 shrink-0 text-foreground/60" />
          <p className="truncate text-sm font-medium">{titleCase(f.name)}</p>
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          AI estimate
          {confidence && confidence !== "high" && (
            <> · {confidence} confidence</>
          )}
          {f.aiSources && f.aiSources.length > 0 && (
            <> · {f.aiSources.length} source{f.aiSources.length === 1 ? "" : "s"}</>
          )}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <div className="text-right">
          <div className="text-sm font-semibold tabular-nums">
            {Math.round(f.per100g.kcal)}
          </div>
          <div className="text-xs font-medium text-muted-foreground">
            kcal/100g
          </div>
        </div>
        <div className="grid h-7 w-7 place-items-center rounded-full bg-muted transition-colors group-hover:bg-grad-primary group-hover:text-white">
          {pending ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Plus className="h-3.5 w-3.5" />
          )}
        </div>
      </div>
    </button>
  );
}

function IngredientPortionDialog({
  food,
  onClose,
  onAdd,
  onAdded,
}: {
  food: SearchFood | null;
  onClose: (food: SearchFood) => void;
  onAdd: (food: SearchFood, grams: number) => Promise<void>;
  onAdded: () => void;
}) {
  return (
    <Dialog open={!!food} onOpenChange={(o) => !o && food && onClose(food)}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        {food && (
          <IngredientPortionForm
            key={food.fdcId}
            food={food}
            onClose={() => onClose(food)}
            onAdd={onAdd}
            onAdded={onAdded}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function IngredientPortionForm({
  food,
  onClose,
  onAdd,
  onAdded,
}: {
  food: SearchFood;
  onClose: () => void;
  onAdd: (food: SearchFood, grams: number) => Promise<void>;
  onAdded: () => void;
}) {
  const [grams, setGrams] = useState(() =>
    String(round1(food.servingSizeG && food.servingSizeG > 0 ? food.servingSizeG : 100))
  );
  const [pending, save] = useSave();

  const g = parseRecipeGrams(grams);
  const preview = scaleFrom100g(food.per100g, g ?? 0);

  function onSubmit() {
    if (g === null || pending) return;
    save(() => onAdd(food, g), {
      success: `Added ${foodTitle(food)}`,
      onSuccess: () => {
        onAdded();
        onClose();
      },
    });
  }

  return (
    <>
      <DialogTitle className="pr-6 text-base font-semibold leading-tight">
        {foodTitle(food)}
      </DialogTitle>
      {food.dataType === "AI" ? (
        <DialogDescription className="flex items-center gap-1 text-xs text-muted-foreground">
          <Sparkles className="h-3 w-3" />
          AI estimate — verify before relying on it
        </DialogDescription>
      ) : (
        food.brand && (
          <DialogDescription className="text-xs text-muted-foreground">
            {food.brand}
          </DialogDescription>
        )
      )}

      <div className="mt-4 space-y-5">
        <GramsField
          id="ing-grams"
          label="Amount in recipe"
          value={grams}
          invalid={g === null}
          onChange={setGrams}
          onEnter={onSubmit}
        />

        <div className="grid grid-cols-4 gap-2 rounded-xl bg-muted/40 p-3">
          <Stat label="kcal" value={Math.round(preview.kcal)} emphasis />
          <Stat label="P" value={round1(preview.proteinG)} unit="g" />
          <Stat label="C" value={round1(preview.carbsG)} unit="g" />
          <Stat label="F" value={round1(preview.fatG)} unit="g" />
        </div>

        <div className="flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onSubmit}
            disabled={g === null || pending}
            className="flex-1 rounded-full"
          >
            {pending ? "Adding…" : "Add to recipe"}
          </Button>
        </div>
      </div>
    </>
  );
}

function GramsField({
  id,
  label,
  value,
  invalid,
  onChange,
  onEnter,
}: {
  id: string;
  label: string;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
  onEnter: () => void;
}) {
  const showError = invalid && value.trim() !== "";
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      <div className="relative">
        <Input
          id={id}
          inputMode="decimal"
          autoFocus
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={showError || undefined}
          aria-describedby={showError ? `${id}-hint` : undefined}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onEnter();
            }
          }}
          className="pr-8 text-lg"
        />
        <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
          g
        </span>
      </div>
      {showError && (
        <p id={`${id}-hint`} className="text-xs text-destructive">
          Enter up to {MAX_RECIPE_GRAMS.toLocaleString()} g.
        </p>
      )}
    </div>
  );
}

function EditIngredientDialog({
  ingredient,
  onClose,
  onSaved,
}: {
  ingredient: RecipeBuilderIngredient | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  return (
    <Dialog open={!!ingredient} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        {ingredient && (
          <EditIngredientForm
            key={ingredient.id}
            ingredient={ingredient}
            onClose={onClose}
            onSaved={onSaved}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditIngredientForm({
  ingredient,
  onClose,
  onSaved,
}: {
  ingredient: RecipeBuilderIngredient;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [grams, setGrams] = useState(() => String(round1(ingredient.grams)));
  const [pending, save] = useSave();

  const g = parseRecipeGrams(grams);

  function onSave() {
    if (g === null || pending) return;
    save(() => updateRecipeIngredientGrams(ingredient.id, g), {
      onSuccess: () => {
        onSaved();
        onClose();
      },
    });
  }

  return (
    <>
      <DialogTitle className="text-base font-semibold leading-tight">
        {ingredient.name}
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        Update how much of this went into the recipe.
      </DialogDescription>

      <div className="mt-4 space-y-5">
        <GramsField
          id="edit-ing-grams"
          label="Amount"
          value={grams}
          invalid={g === null}
          onChange={setGrams}
          onEnter={onSave}
        />

        <div className="flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onSave}
            disabled={g === null || pending}
            className="flex-1 rounded-full"
          >
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </>
  );
}

function EditRecipeMetaDialog({
  open,
  ...form
}: {
  open: boolean;
  recipe: RecipeBuilderData;
  onSaved: (name: string) => void;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(o) => !o && form.onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        {/* Mounted only while the dialog is open: it starts from the recipe as
            it was then, and a refresh arriving mid-edit can't reset it. */}
        <EditRecipeMetaForm {...form} />
      </DialogContent>
    </Dialog>
  );
}

function EditRecipeMetaForm({
  recipe,
  onSaved,
  onClose,
}: {
  recipe: RecipeBuilderData;
  onSaved: (name: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(recipe.name);
  const [weight, setWeight] = useState(
    recipe.totalWeightG != null ? String(round1(recipe.totalWeightG)) : ""
  );
  const [servings, setServings] = useState(
    recipe.servings != null ? String(recipe.servings) : ""
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, save] = useSave();
  const router = useRouter();

  function onSave() {
    if (pending) return;
    setError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Name is required.");
      return;
    }
    // Blank weight means "derive from ingredient sum".
    const w = weight.trim() === "" ? null : parseRecipeGrams(weight);
    if (w === null && weight.trim() !== "") {
      setError(
        `Total weight must be a number up to ${MAX_RECIPE_GRAMS.toLocaleString()} g.`
      );
      return;
    }
    const s = servings.trim() === "" ? null : (parseNumber(servings) ?? NaN);
    if (s !== null && !(round1(s) > 0 && s <= MAX_RECIPE_SERVINGS)) {
      setError(`Servings must be a number up to ${MAX_RECIPE_SERVINGS}.`);
      return;
    }

    save(
      () =>
        updateRecipe(recipe.id, {
          name: trimmedName,
          totalWeightG: w,
          servings: s,
        }),
      {
        onSuccess: () => {
          onSaved(trimmedName);
          router.refresh();
          onClose();
        },
      }
    );
  }

  return (
    <>
        <DialogTitle className="text-base font-semibold">
          Edit recipe
        </DialogTitle>

        <div className="mt-4 space-y-5">
          <div className="space-y-2">
            <Label
              htmlFor="r-edit-name"
              className="text-xs font-medium text-muted-foreground"
            >
              Name
            </Label>
            <Input
              id="r-edit-name"
              maxLength={MAX_RECIPE_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label
                htmlFor="r-edit-weight"
                className="text-xs font-medium text-muted-foreground"
              >
                Total weight
              </Label>
              <div className="relative">
                <Input
                  id="r-edit-weight"
                  inputMode="decimal"
                  value={weight}
                  onChange={(e) => setWeight(e.target.value)}
                  placeholder="auto"
                  className="pr-8"
                />
                <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-xs text-muted-foreground">
                  g
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <Label
                htmlFor="r-edit-servings"
                className="text-xs font-medium text-muted-foreground"
              >
                Servings
              </Label>
              <Input
                id="r-edit-servings"
                inputMode="decimal"
                value={servings}
                onChange={(e) => setServings(e.target.value)}
                placeholder="optional"
              />
            </div>
          </div>

          {error && (
            <p className="text-xs text-destructive" role="alert">
              {error}
            </p>
          )}

          <div className="flex gap-2">
            <DialogClose
              render={
                <Button variant="ghost" className="flex-1 rounded-full" />
              }
            >
              Cancel
            </DialogClose>
            <Button
              onClick={onSave}
              disabled={pending}
              className="flex-1 rounded-full"
            >
              {pending ? "Saving…" : "Save"}
            </Button>
          </div>
        </div>
    </>
  );
}

function DeleteRecipeDialog({
  open,
  recipeId,
  onClose,
}: {
  open: boolean;
  recipeId: number;
  onClose: () => void;
}) {
  const [pending, save] = useSave();
  const router = useRouter();

  function onConfirm() {
    save(() => deleteRecipe(recipeId), {
      onSuccess: () => router.replace("/recipes"),
    });
  }

  return (
    <Dialog open={open} onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        <DialogTitle className="text-base font-semibold">
          Delete recipe?
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          Old diary rows logged from this recipe stay put — only the recipe
          itself is removed.
        </DialogDescription>
        <div className="mt-4 flex gap-2">
          <DialogClose
            render={
              <Button variant="ghost" className="flex-1 rounded-full" />
            }
          >
            Cancel
          </DialogClose>
          <Button
            variant="destructive"
            onClick={onConfirm}
            disabled={pending}
            className="flex-1 rounded-full"
          >
            {pending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
