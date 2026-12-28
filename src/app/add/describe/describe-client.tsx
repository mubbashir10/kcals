"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Check,
  ChefHat,
  Dumbbell,
  Flame,
  Footprints,
  HeartPulse,
  Loader2,
  Sparkles,
  Trash2,
  TriangleAlert,
  Weight,
  type LucideIcon,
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
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/search-input";
import type { listMealsOnDay } from "@/app/actions/meals";
import {
  kgToLb,
  lbToKg,
  unitLabel,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  type Units,
} from "@/lib/bmr";
import { formatTimeInTz } from "@/lib/clock";
import {
  sanitizeActivity,
  statedActivity,
  type ActivityLogInput,
} from "@/lib/activity-log";
import type { DayActivityInput } from "@/lib/daily-snapshot";
import {
  dataTypeLabel,
  displayFoodName,
  extractUnitName,
  formatGrams,
  formatQty,
} from "@/lib/food-format";
import { metricColor } from "@/lib/metric-colors";
import { MAX_PORTION_GRAMS, scaleFrom100g } from "@/lib/nutrition";
import { resolveGrams, type GramsBasis } from "@/lib/portion";
import {
  MAX_RECIPE_GRAMS,
  MAX_RECIPE_NAME,
  MAX_RECIPE_SERVINGS,
  recipeFigure,
} from "@/lib/recipe-validate";
import {
  foodSearchStatus,
  useFoodSearch,
  type SearchFood,
} from "@/lib/use-food-search";
import { useSave } from "@/lib/use-save";
import { toast } from "@/lib/toast";
import { cn, parseFiniteNumber } from "@/lib/utils";

import { logDescribedMeals } from "./actions";
import {
  MAX_DUMP_CHARS,
  type DescribedItem,
  type DescribedMeal,
  type DescribedRecipe,
} from "./types";

// Type-only: the parser's output shape. Erased at compile time, so none of
// ai-meal.ts's server-side imports reach the browser.
import type {
  ParsedDump,
  ParsedItem,
  ParsedMeal,
  ParsedRecipe,
} from "@/lib/ai-meal";

// A meal already on the day, or a default-meal placeholder waiting to
// become one. Derived from the server action's return type — the action
// file is "use server" and can't export the type itself.
type MealOption = Awaited<ReturnType<typeof listMealsOnDay>>[number];

type Phase = "compose" | "parsing" | "review";

type Row = {
  id: string;
  parsed: ParsedItem;
  status: "resolving" | "ready";
  /** Ladder rows the matcher chose between — offered for switching. */
  candidates: SearchFood[];
  /** AI-researched fallback, kept even when unselected so it stays one
   *  tap away. Reference-equal to `chosen` when it's the pick, which is
   *  how the commit path knows this food still needs saving. */
  aiPreview: SearchFood | null;
  chosen: SearchFood | null;
  grams: number;
  gramsBasis: GramsBasis;
  gramsDetail: string | null;
  /** Once the user types a weight, no match change may overwrite it. */
  gramsEdited: boolean;
  /** The food the user picked for these words before, when the match came
   *  from that memory. Reference-equal to `chosen` while it's the pick. */
  remembered: SearchFood | null;
  /** The user picked `chosen` themselves, so saving remembers it. */
  picked: boolean;
  /** The lookup itself failed, as opposed to finding nothing. */
  failed: boolean;
};

/** A recipe's optional figures, kept as typed like the weight. */
type RecipeDraft = { servingsText: string; totalWeightText: string };

type RecipeIssue = { field: "name" | "servings" | "totalWeight"; message: string };

type Group = {
  id: string;
  /** Name for a meal we'd create, ignored when targeting an existing one;
   *  or the recipe's name. */
  name: string;
  timeHhmm: string | null;
  /** The MealOption key this group targets — "meal:<id>" for a meal that
   *  exists, "default:<name>" for a placeholder — or "new". Everything but
   *  a real meal is resolved by name at save time. */
  targetKey: string;
  /** Set when this group is a recipe to save, not a meal eaten. Its rows
   *  are ingredients, and the meal fields above go unused. */
  recipe: RecipeDraft | null;
  rows: Row[];
};

/** A stated body weight, kept as typed so the field can hold "69." mid-edit.
 *  In the unit the text used — a metric user who says "152 lb" sees lb. */
type WeightDraft = { text: string; unit: "kg" | "lb" };

type ActivityKey = keyof DayActivityInput;

/** One string per stated figure; a key that's absent is a row not shown. */
type ActivityDraft = Partial<Record<ActivityKey, string>>;

const ACTIVITY_FIELDS: {
  key: ActivityKey;
  label: string;
  unit: string;
  icon: LucideIcon;
  color: string;
}[] = [
  { key: "steps", label: "Steps", unit: "steps", icon: Footprints, color: metricColor.activity },
  { key: "liftingMin", label: "Lifting", unit: "min", icon: Dumbbell, color: metricColor.energy },
  { key: "cardioMin", label: "Cardio", unit: "min", icon: HeartPulse, color: metricColor.calendar },
  { key: "activeKcal", label: "Active calories", unit: "kcal", icon: Flame, color: metricColor.energy },
];

/** The draft as kg, or null when it isn't a weight we'd accept. */
function weightKgOf(w: WeightDraft | null): number | null {
  if (!w) return null;
  const v = parseFiniteNumber(w.text, { min: 0 });
  if (v == null) return null;
  const kg = w.unit === "lb" ? lbToKg(v) : v;
  return kg >= WEIGHT_MIN_KG && kg <= WEIGHT_MAX_KG ? kg : null;
}

/** The draft's text as numbers, for the same range checks the server
 *  applies. */
function draftNumbers(a: ActivityDraft): ActivityLogInput {
  return {
    steps: parseFiniteNumber(a.steps ?? ""),
    liftingMin: parseFiniteNumber(a.liftingMin ?? ""),
    cardioMin: parseFiniteNumber(a.cardioMin ?? ""),
    activeKcal: parseFiniteNumber(a.activeKcal ?? ""),
  };
}

/** The parsed figures as editable rows — one per figure the text stated. */
function toActivityDraft(a: DayActivityInput | null): ActivityDraft | null {
  if (!a) return null;
  const draft: ActivityDraft = {};
  for (const { key } of ACTIVITY_FIELDS) {
    if (a[key] != null) draft[key] = String(a[key]);
  }
  return Object.keys(draft).length > 0 ? draft : null;
}

// How many items resolve at once. Each one can hit USDA, Open Food Facts
// and a model call, so this is politeness to those APIs as much as pacing.
const RESOLVE_CONCURRENCY = 4;

const EXAMPLE =
  "Peanut butter 16g, Dawn multigrain bread 2 slices and a teaspoon of honey for breakfast.\nChicken biryani, about a plate, for lunch.\nWeighed 69.2 this morning, 9k steps and 45 min at the gym.";

/** The recipe's figures as they'd be stored, and the first thing wrong
 *  with them: a figure on screen that the server would drop or refuse holds
 *  the save instead. */
function recipeMetaOf(
  name: string,
  recipe: RecipeDraft
): {
  servings: number | null;
  totalWeightG: number | null;
  issue: RecipeIssue | null;
} {
  const servings = recipeFigure(
    parseFiniteNumber(recipe.servingsText),
    MAX_RECIPE_SERVINGS
  );
  const totalWeightG = recipeFigure(
    parseFiniteNumber(recipe.totalWeightText),
    MAX_RECIPE_GRAMS
  );
  let issue: RecipeIssue | null = null;
  if (!name.trim()) {
    issue = { field: "name", message: "Give the recipe a name" };
  } else if (recipe.servingsText.trim() && servings == null) {
    issue = {
      field: "servings",
      message: `Servings must be more than 0, up to ${MAX_RECIPE_SERVINGS}`,
    };
  } else if (recipe.totalWeightText.trim() && totalWeightG == null) {
    issue = {
      field: "totalWeight",
      message: `Total weight must be more than 0, up to ${MAX_RECIPE_GRAMS} g`,
    };
  }
  return { servings, totalWeightG, issue };
}

/** A row that can be written: matched, with a weight. */
function isSaveable(row: Row): boolean {
  return row.chosen != null && row.grams > 0;
}

/** What's wrong with a matched row's weight, or null. A row on screen that
 *  can't be saved holds the save: skipping it would quietly drop a food the
 *  user can see. */
function gramsIssue(row: Row, maxGrams: number): string | null {
  if (!row.chosen) return null;
  if (!(row.grams > 0)) return "Enter a weight, or remove it";
  if (row.grams > maxGrams) return `Up to ${maxGrams.toLocaleString()} g`;
  return null;
}

/** The heaviest one row can be: a portion, or an ingredient of a whole pot. */
const maxGramsIn = (g: Group) => (g.recipe ? MAX_RECIPE_GRAMS : MAX_PORTION_GRAMS);

function kcalOf(row: Row): number {
  if (!row.chosen) return 0;
  return scaleFrom100g(row.chosen.per100g, row.grams).kcal;
}

function groupKcal(group: Group): number {
  return group.rows.reduce((a, r) => a + kcalOf(r), 0);
}

/** The item as the user wrote it — shown while a row is still resolving,
 *  and as the subtitle of one that found nothing. */
function rawLabel(item: ParsedItem): string {
  const qty =
    item.unit === "serving"
      ? item.quantity > 1
        ? `${formatQty(item.quantity)} × `
        : ""
      : `${formatQty(item.quantity)} ${item.unit} `;
  return `${qty}${item.query}${item.brand ? ` (${item.brand})` : ""}`;
}

/** Fresh review rows for parsed items, all waiting on /resolve. */
function toRows(groupId: string, items: ParsedItem[]): Row[] {
  return items.map((item, i) => ({
    id: `${groupId}i${i}`,
    parsed: item,
    status: "resolving",
    candidates: [],
    aiPreview: null,
    chosen: null,
    grams: 0,
    gramsBasis: "estimated",
    gramsDetail: null,
    gramsEdited: false,
    remembered: null,
    picked: false,
    failed: false,
  }));
}

/** A saveable row as the server takes it, a food eaten or an ingredient. */
function toDescribedItem(r: Row): DescribedItem {
  const food = r.chosen!;
  // Reference equality: this row picked the AI estimate, which has no
  // library row behind it yet.
  const isUnsavedAi = food === r.aiPreview;
  return {
    fdcId: isUnsavedAi ? null : food.fdcId,
    recipeId: food.recipeId ?? null,
    name: food.name,
    verbatimName: food.dataType === "Recipe",
    brand: food.brand,
    grams: r.grams,
    per100g: food.per100g,
    ai: isUnsavedAi
      ? {
          aiModel: food.aiModel ?? "unknown",
          aiSources: food.aiSources ?? [],
          servingSizeG: food.servingSizeG,
          servingLabel: food.servingLabel,
        }
      : null,
    remember: r.picked
      ? {
          query: r.parsed.query,
          brand: r.parsed.brand,
          dataType: food.dataType,
          servingSizeG: food.servingSizeG,
          servingLabel: food.servingLabel,
          friendRecipeId: food.friendRecipeId ?? null,
        }
      : null,
  };
}

export function DescribeClient({
  mealOptions,
  dayKey,
  isToday,
  timezone,
  suggestedMealName,
  units,
}: {
  mealOptions: MealOption[];
  dayKey: string;
  isToday: boolean;
  timezone: string;
  suggestedMealName: string;
  units: Units;
}) {
  const router = useRouter();
  const backHref = isToday ? "/" : `/day/${dayKey}`;

  const [phase, setPhase] = useState<Phase>("compose");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [groups, setGroups] = useState<Group[]>([]);
  const [weight, setWeight] = useState<WeightDraft | null>(null);
  const [activity, setActivity] = useState<ActivityDraft | null>(null);
  // Spoken when a removal takes the focused button with it.
  const [removed, setRemoved] = useState("");
  const [saving, save] = useSave();
  // Stays set until the next page replaces this one. The save finishes before
  // that navigation does, and a second tap in the gap would log it all twice.
  const [saved, setSaved] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Reading replaces the whole step, textarea and button included, so the
  // focus has to be put somewhere: the heading of what to check.
  useEffect(() => {
    if (phase === "review") headingRef.current?.focus();
  }, [phase]);

  // Bumped on every read, so results from an abandoned parse can't land in
  // a newer one's rows.
  const runId = useRef(0);
  // Cancels that read's requests, so leaving doesn't leave model calls running.
  const requests = useRef<AbortController | null>(null);
  useEffect(() => () => requests.current?.abort(), []);

  function updateRow(groupId: string, rowId: string, patch: Partial<Row>) {
    setGroups((gs) =>
      gs.map((g) =>
        g.id !== groupId
          ? g
          : {
              ...g,
              rows: g.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
            }
      )
    );
  }

  function updateGroup(groupId: string, patch: Partial<Group>) {
    setGroups((gs) =>
      gs.map((g) => (g.id !== groupId ? g : { ...g, ...patch }))
    );
  }

  /** Turn a parsed meal into a review group, pointing it at the meal it
   *  named: an existing card, an unfilled placeholder, or a new meal. */
  function toGroup(meal: ParsedMeal, index: number): Group {
    const named = meal.mealName?.trim().toLowerCase();
    const match = named
      ? mealOptions.find((m) => m.name?.trim().toLowerCase() === named)
      : undefined;

    return {
      id: `g${index}`,
      // A placeholder has no row yet, so it's targeted by name — filling it
      // is what turns it into a real meal, at its own scheduled time.
      name: match?.name ?? meal.mealName?.trim() ?? suggestedMealName,
      // A time the user stated beats the placeholder's usual one.
      timeHhmm: meal.timeHhmm ?? match?.timeHhmm ?? null,
      targetKey: match?.key ?? "new",
      recipe: null,
      rows: toRows(`g${index}`, meal.items),
    };
  }

  function toRecipeGroup(recipe: ParsedRecipe, index: number): Group {
    return {
      id: `r${index}`,
      name: recipe.name,
      timeHhmm: null,
      targetKey: "new",
      recipe: {
        servingsText: recipe.servings != null ? String(recipe.servings) : "",
        totalWeightText:
          recipe.totalWeightG != null ? String(recipe.totalWeightG) : "",
      },
      rows: toRows(`r${index}`, recipe.items),
    };
  }

  async function resolveAll(
    initial: Group[],
    token: number,
    signal: AbortSignal
  ) {
    const queue = initial.flatMap((g) =>
      g.rows.map((r) => ({
        groupId: g.id,
        rowId: r.id,
        item: r.parsed,
        inRecipe: g.recipe != null,
      }))
    );

    await Promise.all(
      Array.from({ length: RESOLVE_CONCURRENCY }, async () => {
        while (queue.length > 0) {
          const job = queue.shift()!;
          let data: {
            candidates?: SearchFood[];
            matchIndex?: number | null;
            ai?: SearchFood | null;
            remembered?: boolean;
          } | null = null;
          try {
            const res = await fetch("/api/meals/resolve", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ item: job.item, inRecipe: job.inRecipe }),
              signal,
            });
            const json = await res.json();
            if (res.ok) data = json;
            // A daily limit, which would otherwise read as "couldn't find it".
            else if (res.status === 429 && token === runId.current && json.error) {
              setError(json.error);
            }
          } catch {
            // Leave the row unmatched. It says the lookup failed, and the user
            // can search for the food themselves or drop it.
          }
          if (token !== runId.current || signal.aborted) return;

          const candidates = data?.candidates ?? [];
          const aiPreview = data?.ai ?? null;
          const matched =
            data?.matchIndex != null ? candidates[data.matchIndex] ?? null : null;
          // With real candidates on the table the choice is the user's; an
          // estimate only stands in when the databases had nothing.
          const chosen = matched ?? (candidates.length === 0 ? aiPreview : null);
          const g = resolveGrams(job.item, chosen);

          updateRow(job.groupId, job.rowId, {
            status: "ready",
            candidates,
            aiPreview,
            chosen,
            remembered: data?.remembered ? matched : null,
            grams: g.grams,
            gramsBasis: g.basis,
            gramsDetail: g.detail,
            failed: data == null,
          });
        }
      })
    );
  }

  async function onRead() {
    const trimmed = text.trim();
    if (trimmed.length < 3 || phase === "parsing") return;
    const token = ++runId.current;
    requests.current?.abort();
    const { signal } = (requests.current = new AbortController());

    setError(null);
    setPhase("parsing");
    try {
      const res = await fetch("/api/meals/parse", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: trimmed, dayKey }),
        signal,
      });
      const json = await res.json();
      if (token !== runId.current) return;
      if (!res.ok) {
        setError(json.error ?? "Couldn't read that.");
        setPhase("compose");
        return;
      }
      const dump: ParsedDump = {
        meals: json.meals ?? [],
        recipes: json.recipes ?? [],
        weight: json.weight ?? null,
        activity: json.activity ?? null,
      };
      if (
        dump.meals.length === 0 &&
        dump.recipes.length === 0 &&
        !dump.weight &&
        !dump.activity
      ) {
        setError(
          "I couldn't find any food, recipe, weight or activity in that. Name the foods and roughly how much."
        );
        setPhase("compose");
        return;
      }
      const next = [
        ...dump.meals.map(toGroup),
        ...dump.recipes.map(toRecipeGroup),
      ];
      setGroups(next);
      setWeight(
        dump.weight && {
          text: String(dump.weight.value),
          unit: dump.weight.unit ?? unitLabel(units),
        }
      );
      setActivity(toActivityDraft(dump.activity));
      setPhase("review");
      void resolveAll(next, token, signal);
    } catch {
      if (token !== runId.current) return;
      setError("Couldn't read that. Check your connection and try again.");
      setPhase("compose");
    }
  }

  /** Swap a row's match, re-deriving the weight unless the user set it. */
  function onPickMatch(groupId: string, row: Row, food: SearchFood | null) {
    const patch: Partial<Row> = { chosen: food, picked: food != null };
    // An AI estimate found by searching in the dialog has no library row
    // yet either. Making it the row's preview is what gets it saved.
    if (food?.aiModel != null) patch.aiPreview = food;
    if (!row.gramsEdited) {
      const g = resolveGrams(row.parsed, food);
      patch.grams = g.grams;
      patch.gramsBasis = g.basis;
      patch.gramsDetail = g.detail;
    }
    updateRow(groupId, row.id, patch);
  }

  /** Say what went, and move the focus off the button that's going with it. */
  function afterRemoval(label: string, focusId?: string) {
    setRemoved(`Removed ${label}`);
    const next = focusId ? document.getElementById(focusId) : null;
    (next ?? headingRef.current)?.focus();
  }

  function onRemoveRow(groupId: string, rowId: string) {
    const rows = groups.find((g) => g.id === groupId)?.rows ?? [];
    const row = rows.find((r) => r.id === rowId);
    if (row) {
      afterRemoval(
        row.chosen ? displayFoodName(row.chosen) : row.parsed.query,
        rows.length > 1 ? `items-${groupId}` : undefined
      );
    }
    setGroups((gs) =>
      gs
        .map((g) =>
          g.id !== groupId ? g : { ...g, rows: g.rows.filter((r) => r.id !== rowId) }
        )
        .filter((g) => g.rows.length > 0)
    );
  }

  function startOver() {
    runId.current += 1;
    requests.current?.abort();
    setRemoved("");
    setGroups([]);
    setWeight(null);
    setActivity(null);
    setError(null);
    setPhase("compose");
  }

  // Only matched rows with a weight can be logged; the rest are shown but
  // sit out. Rows still resolving hold the button until they land.
  const mealGroups = groups.filter((g) => !g.recipe);
  const loggable = mealGroups.flatMap((g) => g.rows.filter(isSaveable));
  const recipesToSave = groups.filter(
    (g): g is Group & { recipe: RecipeDraft } =>
      g.recipe != null && g.rows.some(isSaveable)
  );
  const stillResolving = groups.some((g) =>
    g.rows.some((r) => r.status === "resolving")
  );
  // What's eaten. A recipe's energy is the whole pot, so it stays out.
  const totalKcal = mealGroups.reduce((a, g) => a + groupKcal(g), 0);
  const weightKg = weightKgOf(weight);
  const activityNumbers = activity ? draftNumbers(activity) : null;
  const activityToLog = activityNumbers && statedActivity(activityNumbers);
  // A shown row that the range checks turn to null is one to fix.
  const activityDay = activityNumbers && sanitizeActivity(activityNumbers);
  // A row that's on screen but unreadable holds the button: saving would
  // quietly drop a number the user can see.
  const weightInvalid = weight != null && weightKg == null;
  const invalidActivity = new Set(
    ACTIVITY_FIELDS.filter(
      ({ key }) => activity?.[key] != null && activityDay?.[key] == null
    ).map(({ key }) => key)
  );
  const recipeInvalid = recipesToSave.some(
    (g) => recipeMetaOf(g.name, g.recipe).issue
  );
  const gramsInvalid = groups.some((g) =>
    g.rows.some((r) => gramsIssue(r, maxGramsIn(g)))
  );
  const blocked =
    weightInvalid || invalidActivity.size > 0 || recipeInvalid || gramsInvalid;
  const diaryEmpty =
    loggable.length === 0 && weightKg == null && activityToLog == null;
  const nothingToLog = diaryEmpty && recipesToSave.length === 0;
  // The save only files recipes away, so it says so and lands on them.
  const onlyRecipes = diaryEmpty && !nothingToLog;
  const saveLabel = onlyRecipes
    ? recipesToSave.length === 1 ? "Save recipe" : "Save recipes"
    : "Log it";

  const summary = [
    loggable.length > 0 &&
      `${loggable.length} ${loggable.length === 1 ? "food" : "foods"} · ${mealGroups.length} ${mealGroups.length === 1 ? "meal" : "meals"}`,
    recipesToSave.length > 0 &&
      `${recipesToSave.length} ${recipesToSave.length === 1 ? "recipe" : "recipes"} to save`,
    weightKg != null && "weight",
    activityToLog != null && "activity",
  ]
    .filter(Boolean)
    .join(" · ");

  let status = "";
  if (phase === "parsing") status = "Reading what you ate";
  else if (phase === "review") {
    status = stillResolving ? "Looking up foods" : summary || "Nothing to log";
  }

  function onSave() {
    const meals: DescribedMeal[] = mealGroups
      .map((g) => {
        const existingId = /^meal:(\d+)$/.exec(g.targetKey)?.[1];
        return {
          // A placeholder target has no row yet, so it resolves by name at
          // save time exactly as a new meal does.
          mealId: existingId ? Number(existingId) : null,
          name: g.name,
          timeHhmm: g.timeHhmm,
          items: g.rows.filter(isSaveable).map(toDescribedItem),
        };
      })
      .filter((m) => m.items.length > 0);
    const recipes: DescribedRecipe[] = recipesToSave.map((g) => {
      const { servings, totalWeightG } = recipeMetaOf(g.name, g.recipe);
      return {
        name: g.name.trim(),
        servings,
        totalWeightG,
        items: g.rows.filter(isSaveable).map(toDescribedItem),
      };
    });

    if (nothingToLog || blocked || saving || saved) return;

    // A save that only filed recipes lands on the recipe, where its portions
    // get logged; anything for the diary lands on the day.
    let next = backHref;
    save(
      async () => {
        const { recipeIds } = await logDescribedMeals({
          dayKey,
          meals,
          recipes,
          weightKg,
          activity: activityToLog,
        });
        if (onlyRecipes) {
          next = recipeIds.length === 1 ? `/recipes/${recipeIds[0]}` : "/recipes";
        }
      },
      {
        onSuccess: () => {
          setSaved(true);
          toast(onlyRecipes ? "Recipe saved" : "Logged");
          router.push(next);
          router.refresh();
        },
        error: "Couldn't save that. Check your connection and try again.",
      }
    );
  }

  return (
    <>
      <header className="sticky top-0 z-10 border-b border-border/60 bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center gap-3 px-6">
          <AppLink
            href={backHref}
            direction="back"
            aria-label="Back"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </AppLink>
          <span className="text-sm font-semibold tracking-tight">
            Describe a meal
          </span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8 pb-32">
        <p role="status" className="sr-only">
          {status}
        </p>
        <p role="status" className="sr-only">
          {removed}
        </p>
        {phase !== "review" && (
          <ComposeStep
            text={text}
            onTextChange={setText}
            onRead={onRead}
            parsing={phase === "parsing"}
            error={error}
          />
        )}

        {phase === "review" && (
          <div className="space-y-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1
                  ref={headingRef}
                  tabIndex={-1}
                  className="text-lg font-semibold tracking-tight outline-none"
                >
                  Check this over
                </h1>
                <p className="mt-1 text-xs text-muted-foreground">
                  {groups.length > 0
                    ? "Portions are estimates unless you gave a weight. Tap a food to swap the match, and I'll remember your pick."
                    : "Nothing is saved until you log it."}
                </p>
              </div>
              <button
                type="button"
                onClick={startOver}
                className="shrink-0 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                Start over
              </button>
            </div>

            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}

            {groups.map((group) => {
              const rows = (
                <ItemList
                  id={`items-${group.id}`}
                  rows={group.rows}
                  maxGrams={maxGramsIn(group)}
                  onPickMatch={(row, food) => onPickMatch(group.id, row, food)}
                  onEditGrams={(row, grams) =>
                    updateRow(group.id, row.id, { grams, gramsEdited: true })
                  }
                  onRemoveRow={(rowId) => onRemoveRow(group.id, rowId)}
                />
              );
              return group.recipe ? (
                <RecipeCard
                  key={group.id}
                  name={group.name}
                  recipe={group.recipe}
                  kcal={groupKcal(group)}
                  onChangeGroup={(patch) => updateGroup(group.id, patch)}
                >
                  {rows}
                </RecipeCard>
              ) : (
                <GroupCard
                  key={group.id}
                  group={group}
                  mealOptions={mealOptions}
                  timezone={timezone}
                  onChangeGroup={(patch) => updateGroup(group.id, patch)}
                >
                  {rows}
                </GroupCard>
              );
            })}

            {(weight || activity) && (
              <BodyCard
                weight={weight}
                weightInvalid={weightInvalid}
                activity={activity}
                invalidActivity={invalidActivity}
                onWeightChange={setWeight}
                onActivityChange={(next) =>
                  setActivity(Object.keys(next).length > 0 ? next : null)
                }
                onRemoved={afterRemoval}
              />
            )}
          </div>
        )}
      </main>

      {phase === "review" && (
        <div className="sticky bottom-0 z-10 border-t border-border/60 bg-background/80 backdrop-blur-xl">
          <div className="mx-auto flex w-full max-w-2xl items-center justify-between gap-4 px-6 py-4">
            <div className="min-w-0">
              <div className="text-sm font-semibold tabular-nums">
                {loggable.length > 0
                  ? `${Math.round(totalKcal)} kcal`
                  : "No food"}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">
                {summary || "Nothing to log"}
              </div>
            </div>
            <Button
              onClick={onSave}
              disabled={saving || saved || stillResolving || nothingToLog || blocked}
              className="rounded-full px-6"
            >
              {saving ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {onlyRecipes ? "Saving…" : "Logging…"}
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5" />
                  {saveLabel}
                </>
              )}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

/** What the description said about the body rather than the plate. Every
 *  figure stays editable and removable, like a food row. */
function BodyCard({
  weight,
  weightInvalid,
  activity,
  invalidActivity,
  onWeightChange,
  onActivityChange,
  onRemoved,
}: {
  weight: WeightDraft | null;
  weightInvalid: boolean;
  activity: ActivityDraft | null;
  invalidActivity: Set<ActivityKey>;
  onWeightChange: (next: WeightDraft | null) => void;
  onActivityChange: (next: ActivityDraft) => void;
  onRemoved: (label: string) => void;
}) {
  const weightRange =
    weight?.unit === "lb"
      ? `${Math.round(kgToLb(WEIGHT_MIN_KG))}–${Math.round(kgToLb(WEIGHT_MAX_KG))} lb`
      : `${WEIGHT_MIN_KG}–${WEIGHT_MAX_KG} kg`;

  return (
    <Card className="overflow-hidden rounded-2xl border-border/60 p-0 shadow-none">
      <header className="border-b border-border/60 bg-muted/20 px-5 py-3">
        <h2 className="text-sm font-semibold tracking-tight">
          {weight && activity
            ? "Weight & activity"
            : weight
              ? "Weight"
              : "Activity"}
        </h2>
        {activity && (
          <p className="mt-1 text-[11px] text-muted-foreground">
            Sets these on the day. Anything you didn&apos;t mention stays as
            it is.
          </p>
        )}
      </header>

      <ul className="divide-y divide-border/60">
        {weight && (
          <BodyRow
            icon={Weight}
            color={metricColor.weight}
            label="Weight"
            hint={weightInvalid ? `Between ${weightRange}` : null}
            value={weight.text}
            unit={weight.unit}
            onChange={(text) => onWeightChange({ ...weight, text })}
            onRemove={() => {
              onRemoved("weight");
              onWeightChange(null);
            }}
          />
        )}
        {activity &&
          ACTIVITY_FIELDS.filter(({ key }) => activity[key] != null).map(
            ({ key, label, unit, icon, color }) => (
              <BodyRow
                key={key}
                icon={icon}
                color={color}
                label={label}
                hint={invalidActivity.has(key) ? "Check this number" : null}
                value={activity[key]!}
                unit={unit}
                onChange={(text) => onActivityChange({ ...activity, [key]: text })}
                onRemove={() => {
                  onRemoved(label.toLowerCase());
                  const next = { ...activity };
                  delete next[key];
                  onActivityChange(next);
                }}
              />
            )
          )}
      </ul>
    </Card>
  );
}

function BodyRow({
  icon: Icon,
  color,
  label,
  hint,
  value,
  unit,
  onChange,
  onRemove,
}: {
  icon: LucideIcon;
  color: string;
  label: string;
  /** Shown in place of nothing when the value can't be saved as typed. */
  hint: string | null;
  value: string;
  unit: string;
  onChange: (text: string) => void;
  onRemove: () => void;
}) {
  const hintId = useId();
  return (
    <li className="flex items-center gap-2 px-5 py-3">
      <Icon className="h-4 w-4 shrink-0" style={{ color }} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{label}</p>
        {hint && (
          <p id={hintId} className="mt-0.5 text-[11px] text-destructive">
            {hint}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <Input
          value={value}
          inputMode="decimal"
          aria-label={label}
          aria-invalid={hint ? true : undefined}
          aria-describedby={hint ? hintId : undefined}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-16 rounded-lg px-1.5 text-right text-sm tabular-nums"
        />
        <span className="w-8 text-[11px] text-muted-foreground">{unit}</span>
      </div>
      <button
        type="button"
        onClick={onRemove}
        aria-label={`Don't log ${label.toLowerCase()}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </li>
  );
}

function ComposeStep({
  text,
  onTextChange,
  onRead,
  parsing,
  error,
}: {
  text: string;
  onTextChange: (v: string) => void;
  onRead: () => void;
  parsing: boolean;
  error: string | null;
}) {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">
          Tell me what you ate
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Plain words. Give grams where you know them and I&apos;ll estimate
          the rest. Your weight and the day&apos;s steps or workout can go in
          too, or ask me to save a recipe. You check it all before anything is
          logged.
        </p>
      </div>

      <textarea
        autoFocus
        aria-label="What you ate"
        value={text}
        onChange={(e) => onTextChange(e.target.value)}
        onKeyDown={(e) => {
          // ⌘/Ctrl+Enter submits; plain Enter is a newline, because a dump
          // is naturally multi-line.
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onRead();
          }
        }}
        rows={6}
        maxLength={MAX_DUMP_CHARS}
        placeholder={EXAMPLE}
        // Not disabled, which would drop the focus mid-read.
        readOnly={parsing}
        className="w-full resize-none rounded-2xl border border-border/60 bg-card p-4 text-base leading-relaxed shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 read-only:opacity-60 md:text-sm"
      />

      {error && (
        <p role="alert" className="px-1 text-sm text-destructive">
          {error}
        </p>
      )}

      <Button
        onClick={onRead}
        disabled={parsing || text.trim().length < 3}
        focusableWhenDisabled={parsing}
        className="w-full rounded-full aria-disabled:pointer-events-none aria-disabled:opacity-50"
        size="lg"
      >
        {parsing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" />
            Reading what you ate…
          </>
        ) : (
          <>
            <Sparkles className="h-4 w-4" />
            Read it
          </>
        )}
      </Button>

      <p className="px-1 text-center text-[11px] text-muted-foreground">
        Foods you&apos;ve corrected before come back as you picked them. The
        rest are matched against your own log first, then your saved foods,
        your recipes and your friends&apos;, then the food databases.
      </p>
    </div>
  );
}

function GroupCard({
  group,
  mealOptions,
  timezone,
  onChangeGroup,
  children,
}: {
  group: Group;
  mealOptions: MealOption[];
  timezone: string;
  onChangeGroup: (patch: Partial<Group>) => void;
  /** The group's rows, an ItemList. */
  children: React.ReactNode;
}) {
  const [editingTarget, setEditingTarget] = useState(false);
  // A placeholder target is still a meal we have to create, so only a
  // target with a real row counts as "adds to".
  const target = mealOptions.find((m) => m.key === group.targetKey);
  const existing = target?.id != null ? target : null;

  return (
    <Card className="overflow-hidden rounded-2xl border-border/60 p-0 shadow-none">
      <header className="border-b border-border/60 bg-muted/20 px-5 py-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="truncate text-sm font-semibold tracking-tight">
            {existing ? existing.name ?? "Meal" : group.name || "New meal"}
          </h2>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {Math.round(groupKcal(group))} kcal
          </span>
        </div>
        <div className="mt-1 flex items-center gap-2">
          <p className="min-w-0 truncate text-[11px] text-muted-foreground">
            {existing
              ? `Adds to your ${existing.name ?? "meal"} at ${formatTimeInTz(
                  existing.loggedAt,
                  timezone
                )}`
              : `Creates ${group.name || "a meal"}${
                  group.timeHhmm ? ` at ${group.timeHhmm}` : ""
                }`}
          </p>
          <button
            type="button"
            onClick={() => setEditingTarget((v) => !v)}
            aria-expanded={editingTarget}
            className="shrink-0 text-[11px] font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
          >
            {editingTarget ? "Done" : "Change"}
          </button>
        </div>

        {editingTarget && (
          <div className="mt-3 space-y-2">
            <div
              role="group"
              aria-label="Meal to add to"
              className="flex flex-wrap gap-2"
            >
              {mealOptions.map((m) => {
                const active = group.targetKey === m.key;
                return (
                  <button
                    key={m.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() =>
                      onChangeGroup({
                        targetKey: m.key,
                        // A placeholder has no row yet: it's created by
                        // name at its scheduled time when food lands in it.
                        ...(m.id == null
                          ? { name: m.name ?? group.name, timeHhmm: m.timeHhmm }
                          : {}),
                      })
                    }
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-medium transition-all",
                      active
                        ? "border-transparent bg-grad-primary text-white shadow-glow"
                        : m.id == null
                          ? "border-dashed border-border bg-transparent text-foreground/80 hover:border-foreground/40"
                          : "border-border/60 bg-card text-foreground/80 hover:border-border"
                    )}
                  >
                    <span>{m.name ?? "Meal"}</span>
                    <span
                      className={cn(
                        "tabular-nums",
                        active ? "text-white/90" : "text-muted-foreground"
                      )}
                    >
                      {formatTimeInTz(m.loggedAt, timezone)}
                    </span>
                  </button>
                );
              })}
              <button
                type="button"
                aria-pressed={group.targetKey === "new"}
                onClick={() => onChangeGroup({ targetKey: "new" })}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-all",
                  group.targetKey === "new"
                    ? "border-transparent bg-grad-primary text-white shadow-glow"
                    : "border-dashed border-border bg-transparent text-foreground/80 hover:border-foreground/40"
                )}
              >
                <Sparkles className="h-3 w-3" />
                New meal
              </button>
            </div>

            {!existing && (
              <Input
                value={group.name}
                onChange={(e) =>
                  // Renaming a placeholder target means it is no longer that
                  // placeholder — the name is what links the two.
                  onChangeGroup({ name: e.target.value, targetKey: "new" })
                }
                aria-label="Meal name"
                placeholder="Meal name"
                className="h-9 rounded-full border-border/60 bg-card text-sm"
              />
            )}
          </div>
        )}
      </header>

      {children}
    </Card>
  );
}

/** A recipe to save: its name and optional figures in the header, the
 *  ingredients below. Its energy is the whole dish, never counted as eaten. */
function RecipeCard({
  name,
  recipe,
  kcal,
  onChangeGroup,
  children,
}: {
  name: string;
  recipe: RecipeDraft;
  /** The whole dish. */
  kcal: number;
  onChangeGroup: (patch: Partial<Group>) => void;
  /** The ingredient rows, an ItemList. */
  children: React.ReactNode;
}) {
  const { servings, issue } = recipeMetaOf(name, recipe);
  const issueId = useId();

  return (
    <Card className="overflow-hidden rounded-2xl border-border/60 p-0 shadow-none">
      <header className="space-y-2 border-b border-border/60 bg-muted/20 px-5 py-3">
        <div className="flex items-center justify-between gap-3">
          <ChefHat className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            value={name}
            maxLength={MAX_RECIPE_NAME}
            aria-label="Recipe name"
            aria-invalid={issue?.field === "name" || undefined}
            aria-describedby={issue?.field === "name" ? issueId : undefined}
            placeholder="Recipe name"
            onChange={(e) => onChangeGroup({ name: e.target.value })}
            className="min-w-0 flex-1 rounded-md bg-transparent text-sm font-semibold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50 placeholder:text-muted-foreground"
          />
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
            {Math.round(kcal)} kcal
          </span>
        </div>
        <p className="truncate text-[11px] text-muted-foreground">
          Saves to your recipes, not logged as eaten
          {servings != null
            ? ` · ${Math.round(kcal / servings)} kcal a serving`
            : ""}
        </p>
        <div className="flex gap-4">
          <RecipeField
            label="Servings"
            unit={null}
            value={recipe.servingsText}
            placeholder="optional"
            issueId={issue?.field === "servings" ? issueId : undefined}
            onChange={(servingsText) =>
              onChangeGroup({ recipe: { ...recipe, servingsText } })
            }
          />
          <RecipeField
            label="Total weight"
            unit="g"
            value={recipe.totalWeightText}
            placeholder="auto"
            issueId={issue?.field === "totalWeight" ? issueId : undefined}
            onChange={(totalWeightText) =>
              onChangeGroup({ recipe: { ...recipe, totalWeightText } })
            }
          />
        </div>
        {issue && (
          <p id={issueId} className="text-[11px] text-destructive">
            {issue.message}
          </p>
        )}
      </header>

      {children}
    </Card>
  );
}

/** One optional recipe figure, laid out like the weight and activity rows. */
function RecipeField({
  label,
  unit,
  value,
  placeholder,
  issueId,
  onChange,
}: {
  label: string;
  unit: string | null;
  value: string;
  placeholder: string;
  /** The message saying what's wrong with this field, when something is. */
  issueId: string | undefined;
  onChange: (text: string) => void;
}) {
  return (
    <label className="flex min-w-0 flex-1 items-center justify-between gap-2">
      <span className="truncate text-[11px] text-muted-foreground">{label}</span>
      <span className="flex shrink-0 items-center gap-1">
        <Input
          value={value}
          inputMode="decimal"
          placeholder={placeholder}
          aria-invalid={issueId ? true : undefined}
          aria-describedby={issueId}
          onChange={(e) => onChange(e.target.value)}
          className="h-8 w-20 rounded-lg px-1.5 text-right text-sm tabular-nums"
        />
        {unit && <span className="text-[11px] text-muted-foreground">{unit}</span>}
      </span>
    </label>
  );
}

function ItemList({
  id,
  rows,
  maxGrams,
  onPickMatch,
  onEditGrams,
  onRemoveRow,
}: {
  id: string;
  rows: Row[];
  maxGrams: number;
  onPickMatch: (row: Row, food: SearchFood | null) => void;
  onEditGrams: (row: Row, grams: number) => void;
  onRemoveRow: (rowId: string) => void;
}) {
  return (
    // Focusable so the focus has somewhere to go when one of its rows is removed.
    <ul id={id} tabIndex={-1} className="divide-y divide-border/60 outline-none">
      {rows.map((row) => (
        <ItemRow
          key={row.id}
          row={row}
          maxGrams={maxGrams}
          onPickMatch={(food) => onPickMatch(row, food)}
          onEditGrams={(grams) => onEditGrams(row, grams)}
          onRemove={() => onRemoveRow(row.id)}
        />
      ))}
    </ul>
  );
}

function ItemRow({
  row,
  maxGrams,
  onPickMatch,
  onEditGrams,
  onRemove,
}: {
  row: Row;
  maxGrams: number;
  onPickMatch: (food: SearchFood | null) => void;
  onEditGrams: (grams: number) => void;
  onRemove: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [gramsText, setGramsText] = useState(() => String(row.grams));
  const issue = gramsIssue(row, maxGrams);
  const issueId = useId();

  if (row.status === "resolving") {
    return (
      <li className="flex items-center gap-3 px-5 py-4">
        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />
        <span className="truncate text-sm text-muted-foreground">
          {rawLabel(row.parsed)}
        </span>
      </li>
    );
  }

  const food = row.chosen;
  // The resolver owns the weight until the user takes it over.
  const shown = row.gramsEdited ? gramsText : String(row.grams);

  return (
    <li className="flex items-center gap-2 px-5 py-3">
      <button
        type="button"
        onClick={() => setPicking(true)}
        className="min-w-0 flex-1 text-left"
      >
        {food ? (
          <>
            <div className="flex items-center gap-1.5">
              {food.dataType === "AI" && (
                <Sparkles className="h-3 w-3 shrink-0 text-foreground/60" />
              )}
              <p className="truncate text-sm font-medium">
                {displayFoodName(food)}
              </p>
            </div>
            <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
              {food === row.remembered ? "Remembered · " : ""}
              {food.brand ? `${food.brand} · ` : ""}
              {dataTypeLabel(food.dataType)}
              {row.gramsDetail && !row.gramsEdited ? ` · ${row.gramsDetail}` : ""}
            </p>
            {issue && (
              <p id={issueId} className="mt-0.5 text-[11px] text-destructive">
                {issue}
              </p>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center gap-1.5">
              <TriangleAlert className="h-3 w-3 shrink-0 text-muted-foreground" />
              <p className="truncate text-sm font-medium text-foreground/70">
                {rawLabel(row.parsed)}
              </p>
            </div>
            <p className="mt-0.5 text-[11px] text-muted-foreground">
              {row.candidates.length > 0
                ? "Not sure which food this is. Tap to pick one."
                : `Couldn't ${row.failed ? "look this up" : "find this food"}. Tap to search, or it won't be saved.`}
            </p>
          </>
        )}
      </button>

      {food && (
        <>
          <div className="flex shrink-0 items-center gap-0.5">
            <Input
              value={shown}
              inputMode="decimal"
              aria-label={`Grams of ${food.name}`}
              aria-invalid={issue ? true : undefined}
              aria-describedby={issue ? issueId : undefined}
              onChange={(e) => {
                setGramsText(e.target.value);
                onEditGrams(
                  parseFiniteNumber(e.target.value, { min: 0 }) ?? 0
                );
              }}
              className="h-8 w-14 rounded-lg px-1.5 text-right text-sm tabular-nums"
            />
            <span className="text-[11px] text-muted-foreground">g</span>
          </div>

          <div className="w-10 shrink-0 text-right">
            <div className="text-sm font-semibold tabular-nums">
              {Math.round(kcalOf(row))}
            </div>
            <div className="text-xs text-muted-foreground">
              kcal
            </div>
          </div>
        </>
      )}

      <button
        type="button"
        onClick={onRemove}
        aria-label={`Remove ${food ? displayFoodName(food) : row.parsed.query}`}
        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>

      {/* Mounted only while open — a closed dialog still builds its whole
          element tree, and there is one of these per row. */}
      {picking && (
        <MatchDialog
          open
          onOpenChange={setPicking}
          row={row}
          onPick={(f) => {
            onPickMatch(f);
            setPicking(false);
          }}
        />
      )}
    </li>
  );
}

function MatchDialog({
  open,
  onOpenChange,
  row,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  row: Row;
  onPick: (food: SearchFood | null) => void;
}) {
  // Searching replaces the list, for when the food isn't among the rows
  // the description found: "roti" can be taught to mean a recipe called
  // Chapati. The AI estimate sits last either way, as it does everywhere
  // else in the app — it's the answer when the databases have none.
  const search = useFoodSearch();
  const searching = search.query.trim().length >= 2;
  const options: SearchFood[] = searching
    ? [...search.results, ...(search.aiResult ? [search.aiResult] : [])]
    : [...row.candidates, ...(row.aiPreview ? [row.aiPreview] : [])];
  const busy = searching && (search.loading || search.aiLoading);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[80vh] overflow-y-auto rounded-2xl sm:max-w-md">
        <DialogTitle className="text-base font-semibold">
          Which one is it?
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          You wrote &ldquo;{rawLabel(row.parsed)}&rdquo;. Whatever you pick is
          remembered for next time.
        </DialogDescription>

        <div className="mt-4">
          <SearchInput
            compact
            value={search.query}
            onChange={search.setQuery}
            placeholder="Search for another food"
          />
        </div>

        <p role="status" className="sr-only">
          {foodSearchStatus(search)}
        </p>
        {searching && (search.error ?? search.aiError) && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {search.error ?? search.aiError}
          </p>
        )}

        <ul className="mt-3 space-y-2">
          {options.map((f, i) => {
            const active = f === row.chosen;
            return (
              <li key={`${f.fdcId}-${i}`}>
                <button
                  type="button"
                  onClick={() => onPick(f)}
                  aria-pressed={active}
                  className={cn(
                    "flex w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors",
                    active
                      ? "border-foreground bg-accent/40"
                      : "border-border/60 hover:border-border"
                  )}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {displayFoodName(f)}
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                      {f.brand ? `${f.brand} · ` : ""}
                      {dataTypeLabel(f.dataType)}
                      {f.servingSizeG
                        ? ` · ${formatGrams(f.servingSizeG)} g ${
                            f.servingLabel
                              ? extractUnitName(f.servingLabel)
                              : "serving"
                          }`
                        : ""}
                    </p>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className="text-sm font-semibold tabular-nums">
                      {Math.round(f.per100g.kcal)}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      /100g
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>

        {options.length === 0 && !(searching && (search.error ?? search.aiError)) && (
          <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {busy
              ? search.aiLoading
                ? "Not in our databases. Asking AI…"
                : "Searching…"
              : searching
                ? "Nothing found. Try other words."
                : "Nothing to choose from. Search for it above."}
          </p>
        )}

        <div className="mt-4 flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Close
          </DialogClose>
          {row.chosen && (
            <Button
              variant="ghost"
              onClick={() => onPick(null)}
              className="flex-1 rounded-full text-muted-foreground"
            >
              None of these
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
