"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookmarkPlus,
  Loader2,
  Plus,
  ScanLine,
  Sparkles,
  Zap,
} from "lucide-react";
import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dashedPill } from "@/lib/pill";
import { cn, parseNumber, round1 } from "@/lib/utils";
import {
  MAX_PORTION_GRAMS,
  parseMacroInput,
  roundNutrients,
  scaleFrom100g,
} from "@/lib/nutrition";
import {
  dataTypeLabel,
  displayFoodName,
  extractUnitName,
  formatQty,
  titleCase,
} from "@/lib/food-format";
import {
  foodSearchStatus,
  useFoodSearch,
  type SearchFood,
} from "@/lib/use-food-search";
import { toast } from "@/lib/toast";
import { formatTimeInTz } from "@/lib/clock";
import { CustomFoodDialog } from "@/components/custom-food-dialog";
import { DescribeMealLink } from "@/components/describe-meal-link";
import { ScanLabelDialog } from "@/components/scan-label-dialog";
import { SearchInput } from "@/components/search-input";
import type { CustomFoodInput } from "@/app/actions/custom-foods";
import { approveAiFood, logFood } from "./actions";

type Food = SearchFood;

type LoggedResult = Awaited<ReturnType<typeof logFood>>;

export type MealOption = {
  id: number;
  name: string | null;
  loggedAt: string; // ISO
  foodCount: number;
  kcal: number;
};

type Target =
  | { kind: "existing"; mealId: number }
  // `time` (HH:MM) pins the new meal at a scheduled time — set when the
  // target came from a default-meal placeholder.
  | { kind: "new"; name: string; time?: string };

// Map the picker's target + edited day into logFood's options shape.
function logOptions(target: Target, dayKey: string | null) {
  return target.kind === "existing"
    ? { mealId: target.mealId, dayKey }
    : { newMealName: target.name, newMealTime: target.time ?? null, dayKey };
}

// The search groups, "closest to the user" first: foods they've logged before,
// then their saved foods, their recipes, friends' recipes, the shared databases
// (reference → community → branded), and AI rows last — AI is the last resort
// even once it's been saved. Always labelled, so the source of a hit is plain.
const GROUP_LABELS = [
  "Recently logged",
  "My foods",
  "My recipes",
  "Friends' recipes",
  "Reference",
  "Community",
  "Branded",
  "AI-added",
] as const;

function groupLabelOf(f: Food): (typeof GROUP_LABELS)[number] {
  switch (f.dataType) {
    case "Recent":
      return "Recently logged";
    case "MyFood":
      return "My foods";
    case "Recipe":
      return f.ownerName ? "Friends' recipes" : "My recipes";
    case "Custom":
      return "Community";
    case "Branded":
    case "OpenFoodFacts":
      return "Branded";
    case "AI":
      return "AI-added";
    default:
      return "Reference";
  }
}

export function AddFoodClient({
  meals,
  autoTargetId,
  suggestedNewMealName,
  timezone,
  dayKey = null,
  preselected = null,
  initialNewMeal = null,
}: {
  meals: MealOption[];
  autoTargetId: number | null;
  suggestedNewMealName: string;
  timezone: string;
  /** Past day being edited. `null` means today. */
  dayKey?: string | null;
  /** Food to open the portion sheet for on mount (an "Add to meal"
   *  deep-link from a recipe or custom food). */
  preselected?: Food | null;
  /** Pre-target a new meal at a scheduled time — set when arriving from a
   *  default-meal placeholder's "Add food". */
  initialNewMeal?: { name: string; time: string } | null;
}) {
  const backHref = dayKey ? `/day/${dayKey}` : "/";
  const router = useRouter();
  const search = useFoodSearch();
  const { query, results, loading, error: searchError } = search;
  // The query as of the last keystroke, for work that outlives a render.
  const latestQuery = useRef("");
  function updateQuery(next: string) {
    latestQuery.current = next;
    search.setQuery(next);
  }
  const [selected, setSelected] = useState<Food | null>(null);

  // Deep-link "Add to meal" preselect. Open the portion sheet via an effect
  // (a closed→open transition) rather than initial state — a dialog mounted
  // already-open doesn't reliably appear. The ref opens it once per mount so
  // a later router.refresh() (after logging) doesn't reopen it.
  const didPreselect = useRef(false);
  useEffect(() => {
    if (preselected && !didPreselect.current) {
      didPreselect.current = true;
      setSelected(preselected);
    }
  }, [preselected]);

  const [target, setTarget] = useState<Target>(() =>
    initialNewMeal
      ? { kind: "new", name: initialNewMeal.name, time: initialNewMeal.time }
      : autoTargetId != null
        ? { kind: "existing", mealId: autoTargetId }
        : { kind: "new", name: suggestedNewMealName }
  );

  const [quickOpen, setQuickOpen] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);

  // Which AI preview is mid-approval — keeps a spinner on just that row
  // while we persist it to CustomFood.
  const [approvingAiId, setApprovingAiId] = useState<number | null>(null);
  // Previews already saved this visit → their row. Tapping one again, after
  // cancelling the portion sheet, must not publish a second copy.
  const approvedAi = useRef(new Map<Food, number>());

  // A food was logged. Close whatever dialog was open and stay put so the user
  // can keep adding. Point the target at the meal we just wrote to — for a
  // brand-new meal that means the *next* food appends here instead of opening
  // another meal with the same name. Only refetch the server-rendered meal list
  // when a meal was actually created (the picker shows a chip per meal but no
  // per-meal totals, so appends leave it unchanged).
  function handleLogged({ mealId, createdMeal }: LoggedResult, name: string) {
    toast(`Added ${name}`);
    setSelected(null);
    setQuickOpen(false);
    setTarget({ kind: "existing", mealId });
    if (createdMeal) router.refresh();
  }

  // A scanned label was saved as a food: go straight to how much of it was
  // eaten, against the row just written.
  function handleLabelSaved(id: number, saved: CustomFoodInput) {
    setScanOpen(false);
    setSelected({
      fdcId: -id,
      name: saved.name,
      brand: saved.brand,
      dataType: "MyFood",
      per100g: {
        kcal: saved.kcal,
        proteinG: saved.proteinG ?? 0,
        carbsG: saved.carbsG ?? 0,
        fatG: saved.fatG ?? 0,
      },
      servingSizeG: saved.servingSizeG,
      servingLabel: saved.servingLabel,
    });
  }

  async function onResultSelect(food: Food) {
    if (food.dataType !== "AI" || food.aiModel == null) {
      setSelected(food);
      return;
    }
    // Approve = persist to CustomFood (source='AI'), then drive the
    // portion dialog against the real DB row. Logging or canceling
    // afterwards is independent — the entry is saved either way.
    if (approvingAiId != null) return;
    const askedFor = latestQuery.current;
    setApprovingAiId(food.fdcId);
    try {
      const newId = approvedAi.current.get(food) ?? await approveAiFood({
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
      approvedAi.current.set(food, newId);
      // Typing on moved past this food; don't open a sheet over the new search.
      if (latestQuery.current !== askedFor) return;
      setSelected({
        ...food,
        fdcId: -newId,
        // Keep the AI badge in the portion dialog so the user is still
        // reminded these are estimates as they pick a serving.
        dataType: "AI",
      });
    } catch (err) {
      console.error("AI approval failed", err);
      toast("Couldn't save that estimate. Please try again.", "error");
    } finally {
      setApprovingAiId(null);
    }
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
          <h1 className="font-sans text-sm font-semibold tracking-tight">
            Add food
          </h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <MealTargetPicker
          meals={meals}
          target={target}
          onChange={setTarget}
          suggestedNewMealName={suggestedNewMealName}
          timezone={timezone}
        />

        <div className="mt-6">
          <SearchInput
            autoFocus
            value={query}
            onChange={updateQuery}
            placeholder="Search foods (e.g. chicken breast, banana)"
          />
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => setQuickOpen(true)}
            className={dashedPill("sm")}
          >
            <Zap className="h-3 w-3" />
            Just add calories
          </button>
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            className={dashedPill("sm")}
          >
            <ScanLine className="h-3 w-3" />
            Scan a label
          </button>
          <button
            type="button"
            onClick={() => setCustomOpen(true)}
            className={dashedPill("sm")}
          >
            <BookmarkPlus className="h-3 w-3" />
            Save a custom food
          </button>
          <DescribeMealLink
            dayKey={dayKey}
            size="sm"
            label="Describe a whole meal"
          />
        </div>

        <p role="status" className="sr-only">
          {foodSearchStatus(search)}
        </p>

        <div className="mt-6">
          {loading && <SourceLadder />}

          {!loading && searchError && (
            <p role="alert" className="px-1 text-sm text-destructive">
              {searchError}
            </p>
          )}

          {!loading && !searchError && query.trim().length >= 2 && results.length === 0 && (
            <NoMatchesBlock
              query={query.trim()}
              aiLoading={search.aiLoading}
              aiResult={search.aiResult}
              aiError={search.aiError}
              approvingAiId={approvingAiId}
              onSelectAi={onResultSelect}
              onQuickAdd={() => setQuickOpen(true)}
            />
          )}

          {!loading && results.length > 0 && (
            <div className="space-y-6">
              {GROUP_LABELS.map((label) => {
                const foods = results.filter((f) => groupLabelOf(f) === label);
                return (
                  foods.length > 0 && (
                    <ResultGroup
                      key={label}
                      label={label}
                      foods={foods}
                      onSelect={onResultSelect}
                    />
                  )
                );
              })}
            </div>
          )}

          {query.trim().length < 2 && <EmptyState />}
        </div>
      </main>

      <PortionDialog
        food={selected}
        target={target}
        dayKey={dayKey}
        onClose={() => setSelected(null)}
        onLogged={handleLogged}
        // When the sheet was opened from an "Add to meal" deep-link, the
        // page's meal picker is hidden behind it — surface one inside so the
        // user can still pick or create the destination meal.
        mealPicker={
          selected != null && selected === preselected
            ? { meals, onChange: setTarget, suggestedNewMealName, timezone }
            : null
        }
      />

      <QuickAddDialog
        open={quickOpen}
        target={target}
        dayKey={dayKey}
        onClose={() => setQuickOpen(false)}
        onLogged={handleLogged}
      />

      <CustomFoodDialog
        open={customOpen}
        onOpenChange={setCustomOpen}
        initialName={query.trim()}
      />

      <ScanLabelDialog
        open={scanOpen}
        onOpenChange={setScanOpen}
        initialName={query.trim()}
        onSaved={handleLabelSaved}
      />
    </>
  );
}

function MealTargetPicker({
  meals,
  target,
  onChange,
  suggestedNewMealName,
  timezone,
}: {
  meals: MealOption[];
  target: Target;
  onChange: (t: Target) => void;
  suggestedNewMealName: string;
  timezone: string;
}) {
  const isNew = target.kind === "new";

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2 px-1">
        <span className="text-xs font-medium text-muted-foreground">
          Adding to
        </span>
        <div className="h-px flex-1 bg-border/60" />
      </div>

      <div
        role="group"
        aria-label="Meal to add to"
        className="-mx-2 flex flex-wrap gap-2 px-2"
      >
        {meals.map((m) => {
          const active = target.kind === "existing" && target.mealId === m.id;
          const time = formatTimeInTz(m.loggedAt, timezone);
          return (
            <button
              key={m.id}
              type="button"
              aria-pressed={active}
              onClick={() => onChange({ kind: "existing", mealId: m.id })}
              className={cn(
                "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all",
                active
                  ? "border-transparent bg-grad-primary text-white shadow-glow"
                  : "border-border/60 bg-card text-foreground/80 hover:border-border hover:text-foreground"
              )}
            >
              <span>{m.name ?? "Meal"}</span>
              <span
                className={cn(
                  "tabular-nums",
                  active ? "text-white/90" : "text-muted-foreground"
                )}
              >
                {time}
              </span>
            </button>
          );
        })}
        <button
          type="button"
          aria-pressed={isNew}
          onClick={() =>
            onChange(
              target.kind === "new"
                ? target
                : { kind: "new", name: suggestedNewMealName }
            )
          }
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-medium transition-all",
            isNew
              ? "border-transparent bg-grad-primary text-white shadow-glow"
              : "border-dashed border-border bg-transparent text-foreground/80 hover:border-foreground/40 hover:text-foreground"
          )}
        >
          <Sparkles className="h-3 w-3" />
          New meal
        </button>
      </div>

      {isNew && (
        <div className="pt-1">
          <Input
            value={target.name}
            aria-label="New meal name"
            onChange={(e) => onChange({ ...target, name: e.target.value })}
            placeholder={suggestedNewMealName}
            className="h-9 rounded-full border-border/60 bg-card text-sm"
          />
        </div>
      )}
    </section>
  );
}

function ResultGroup({
  label,
  foods,
  onSelect,
}: {
  label: string;
  foods: Food[];
  onSelect: (f: Food) => void;
}) {
  return (
    <section>
      <div className="mb-2 flex items-center gap-2 px-1">
        <h2 className="font-sans text-xs font-medium text-muted-foreground">
          {label}
        </h2>
        <span className="text-[10px] tabular-nums text-muted-foreground">
          {foods.length}
        </span>
        <div className="h-px flex-1 bg-border/60" />
      </div>
      <ul className="space-y-2">
        {foods.map((f) => (
          <ResultRow key={f.fdcId} food={f} onSelect={onSelect} />
        ))}
      </ul>
    </section>
  );
}

function ResultRow({
  food: f,
  onSelect,
}: {
  food: Food;
  onSelect: (f: Food) => void;
}) {
  const isAi = f.dataType === "AI";
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(f)}
        className="group flex w-full items-center justify-between rounded-2xl border border-border/60 bg-card p-4 text-left transition-all hover:border-border hover:shadow-sm"
      >
        <div className="min-w-0 flex-1 pr-4">
          <div className="flex items-center gap-1.5">
            {isAi && (
              <Sparkles className="h-3 w-3 shrink-0 text-foreground/60" />
            )}
            <p className="truncate text-sm font-medium">
              {displayFoodName(f)}
            </p>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {f.ownerName ? `${f.ownerName} · ` : f.brand ? `${f.brand} · ` : ""}
            {dataTypeLabel(f.dataType)}
            {f.createdAtIso && (f.dataType === "Custom" || f.dataType === "AI") && (
              <> · added {formatAddedAt(f.createdAtIso)}</>
            )}
            {f.createdAtIso && f.dataType === "Recent" && (
              <> · last logged {formatAddedAt(f.createdAtIso)}</>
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
            <Plus className="h-3.5 w-3.5" />
          </div>
        </div>
      </button>
    </li>
  );
}

function NoMatchesBlock({
  query,
  aiLoading,
  aiResult,
  aiError,
  approvingAiId,
  onSelectAi,
  onQuickAdd,
}: {
  query: string;
  aiLoading: boolean;
  aiResult: Food | null;
  aiError: string | null;
  approvingAiId: number | null;
  onSelectAi: (f: Food) => void;
  onQuickAdd: () => void;
}) {
  // Three branches: AI still working, AI returned a result, or AI gave
  // up too. The "Just log calories" escape hatch is always available
  // once we've exhausted the search options.
  return (
    <div className="space-y-3 px-1 text-sm">
      {aiLoading && (
        // Combined "not in DB → trying web AI" indicator. One block so
        // the user reads it as a single narrative — "not in our stuff,
        // checking the web" — rather than two separate failures.
        <div className="flex items-start gap-3 rounded-2xl border border-dashed border-foreground/30 bg-card/40 p-4">
          <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-foreground/60" />
          <div className="min-w-0 space-y-1">
            <p className="text-sm font-medium">
              Not in our databases — searching the web with AI…
            </p>
            <p className="text-[11px] text-muted-foreground">
              Asking Gemini to estimate nutrition for &ldquo;{query}&rdquo;
              from public sources.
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
          <AiResultRow
            food={aiResult}
            pending={approvingAiId === aiResult.fdcId}
            onSelect={onSelectAi}
          />
          <p className="px-1 text-[11px] leading-relaxed text-muted-foreground">
            Generated from web search. Tap to save to the community library and
            log a portion — double-check the numbers before relying on them.
          </p>
        </div>
      )}

      {!aiLoading && !aiResult && (
        <div className="space-y-2">
          {aiError ? (
            <p role="alert" className="text-destructive">
              Nothing in our databases for &ldquo;{query}&rdquo;. {aiError}
            </p>
          ) : (
            <p className="text-muted-foreground">
              Couldn&rsquo;t find &ldquo;{query}&rdquo; in our databases or via
              web search.
            </p>
          )}
          <button
            type="button"
            onClick={onQuickAdd}
            className="inline-flex items-center gap-1 text-xs font-medium text-foreground underline-offset-4 hover:underline"
          >
            <Zap className="h-3 w-3" />
            Just log the calories
          </button>
        </div>
      )}
    </div>
  );
}

function AiResultRow({
  food: f,
  pending,
  onSelect,
}: {
  food: Food;
  pending: boolean;
  onSelect: (f: Food) => void;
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

/**
 * Visible source ladder shown while the local search is in flight.
 * Surfaces the order we check, closest-to-the-user first: recently logged
 * → saved foods → recipes → reference → community → USDA → Open Food
 * Facts. The AI fallback gets its own block (NoMatchesBlock) because it
 * only runs after these return empty, and it's the only tier with
 * non-local latency worth a distinct UX.
 */
function SourceLadder() {
  const sources = [
    "Recently logged",
    "My foods",
    "My recipes",
    "Reference",
    "Community",
    "USDA",
    "Open Food Facts",
  ];
  return (
    <div className="space-y-2 px-1">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Searching
      </div>
      <div className="flex flex-wrap gap-1.5">
        {sources.map((s) => (
          <span
            key={s}
            className="inline-flex items-center rounded-full border border-border/60 bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground"
          >
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}

function EmptyState() {
  return (
    <Card className="rounded-2xl border-dashed border-border/60 bg-card/40 px-6 py-12 text-center shadow-none">
      <p className="text-sm text-muted-foreground">
        Search foods
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Your recent foods, saved foods, and recipes first — then whole
        foods, USDA, Open Food Facts, and community-added foods.
      </p>
    </Card>
  );
}

/** Grams as shown in the field: one decimal, the precision we store. A whole
 *  number would open a 0.4 g pinch as "0" and log a 2.5 g one as 3. */
const gramsText = (n: number) => String(round1(n));

type MealPicker = {
  meals: MealOption[];
  onChange: (t: Target) => void;
  suggestedNewMealName: string;
  timezone: string;
};

function PortionDialog({
  food,
  target,
  dayKey,
  onClose,
  onLogged,
  mealPicker,
}: {
  food: Food | null;
  target: Target;
  dayKey: string | null;
  onClose: () => void;
  onLogged: (result: LoggedResult, name: string) => void;
  mealPicker?: MealPicker | null;
}) {
  return (
    <Dialog open={!!food} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        {food && (
          <PortionForm
            key={food.fdcId}
            food={food}
            target={target}
            dayKey={dayKey}
            onLogged={onLogged}
            mealPicker={mealPicker}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function PortionForm({
  food,
  target,
  dayKey,
  onLogged,
  mealPicker,
}: {
  food: Food;
  target: Target;
  dayKey: string | null;
  onLogged: (result: LoggedResult, name: string) => void;
  mealPicker?: MealPicker | null;
}) {
  const servingG =
    food.servingSizeG && food.servingSizeG > 0 ? food.servingSizeG : null;
  const unitLabel = food.servingLabel ? extractUnitName(food.servingLabel) : null;

  // Canonical state is grams. `qtyStr` is a display-only string that the user
  // can type into; we mirror it back to grams on change. We keep both as
  // separate strings so partial inputs like "1." don't get clobbered.
  const [grams, setGrams] = useState<string>(() =>
    servingG ? gramsText(servingG) : "100"
  );
  const [qtyStr, setQtyStr] = useState<string>(() => (servingG ? "1" : ""));
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function onGramsChange(s: string) {
    setGrams(s);
    if (!servingG) return;
    const n = parseNumber(s);
    setQtyStr(n != null && n >= 0 ? formatQty(n / servingG) : "");
  }

  function onQtyChange(s: string) {
    setQtyStr(s);
    if (!servingG) return;
    const n = parseNumber(s);
    // Blank grams, not the last ones: those would be logged under a quantity
    // that no longer says so.
    setGrams(n != null && n >= 0 ? gramsText(n * servingG) : "");
  }

  const g = round1(parseNumber(grams) ?? 0);
  const valid = g > 0 && g <= MAX_PORTION_GRAMS;
  const hint =
    grams.trim() === "" || valid
      ? null
      : `Enter a weight up to ${MAX_PORTION_GRAMS.toLocaleString()} g.`;
  const computed = scaleFrom100g(food.per100g, valid ? g : 0);

  function onLog() {
    if (!valid || pending) return;
    const isRecipe = food.dataType === "Recipe";
    const name = displayFoodName(food);
    setError(null);
    startTransition(async () => {
      try {
        const result = await logFood(
          {
            // Recipes use a synthetic display-only fdcId; the real link
            // back is the separate recipeId field.
            fdcId: isRecipe ? null : food.fdcId,
            recipeId: isRecipe ? food.recipeId ?? null : null,
            name,
            brand: food.brand,
            grams: g,
            ...roundNutrients(computed),
          },
          logOptions(target, dayKey)
        );
        onLogged(result, name);
      } catch (err) {
        // A failed log means the food didn't save; show it so the user doesn't
        // retry blindly and pile up empty meals.
        console.error(err);
        setError("Couldn't log that food. Please try again.");
      }
    });
  }

  return (
    <>
      <DialogTitle className="pr-6 text-base font-semibold leading-tight">
        {displayFoodName(food)}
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
        {mealPicker && (
          <MealTargetPicker
            meals={mealPicker.meals}
            target={target}
            onChange={mealPicker.onChange}
            suggestedNewMealName={mealPicker.suggestedNewMealName}
            timezone={mealPicker.timezone}
          />
        )}

        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <Label
              htmlFor="grams"
              className="text-xs font-medium text-muted-foreground"
            >
              Serving
            </Label>
            {servingG && unitLabel && (
              <span className="text-[10px] text-muted-foreground">
                1 {unitLabel} = {gramsText(servingG)}g
              </span>
            )}
          </div>
          {servingG && unitLabel ? (
            <div className="grid grid-cols-2 gap-2">
              <div className="relative">
                <Input
                  id="qty"
                  aria-label={`Quantity in ${unitLabel}`}
                  inputMode="decimal"
                  value={qtyStr}
                  onChange={(e) => onQtyChange(e.target.value)}
                  className="pr-16 text-lg"
                />
                <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
                  {unitLabel}
                </span>
              </div>
              <div className="relative">
                <Input
                  id="grams"
                  inputMode="decimal"
                  value={grams}
                  aria-label="Weight in grams"
                  aria-invalid={hint ? true : undefined}
                  aria-describedby={hint ? "grams-hint" : undefined}
                  onChange={(e) => onGramsChange(e.target.value)}
                  className="pr-8 text-lg"
                />
                <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
                  g
                </span>
              </div>
            </div>
          ) : (
            <div className="relative">
              <Input
                id="grams"
                inputMode="decimal"
                value={grams}
                aria-label="Weight in grams"
                aria-invalid={hint ? true : undefined}
                aria-describedby={hint ? "grams-hint" : undefined}
                onChange={(e) => onGramsChange(e.target.value)}
                className="pr-12 text-lg"
              />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
                g
              </span>
            </div>
          )}
          {hint && (
            <p id="grams-hint" className="text-xs text-destructive">
              {hint}
            </p>
          )}
        </div>

        <div className="grid grid-cols-4 gap-2 rounded-xl bg-muted/40 p-3">
          <Stat label="kcal" value={Math.round(computed.kcal)} emphasis />
          <Stat label="P" value={round1(computed.proteinG)} unit="g" />
          <Stat label="C" value={round1(computed.carbsG)} unit="g" />
          <Stat label="F" value={round1(computed.fatG)} unit="g" />
        </div>

        {error && (
          <p role="alert" className="text-center text-xs text-destructive">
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
            onClick={onLog}
            disabled={!valid || pending}
            className="flex-1 rounded-full"
          >
            {pending ? "Logging…" : "Log food"}
          </Button>
        </div>
      </div>
    </>
  );
}

function QuickAddDialog({
  open,
  target,
  dayKey,
  onClose,
  onLogged,
}: {
  open: boolean;
  target: Target;
  dayKey: string | null;
  onClose: () => void;
  onLogged: (result: LoggedResult, name: string) => void;
}) {
  const [kcal, setKcal] = useState("");
  const [label, setLabel] = useState("");
  const [protein, setProtein] = useState("");
  const [carbs, setCarbs] = useState("");
  const [fat, setFat] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Zero counts: a black coffee or a diet drink is worth writing down.
  const k = parseNumber(kcal);
  const validKcal = k != null && k >= 0 && k < 10000;
  const kcalHint =
    kcal.trim() === "" || validKcal ? null : "Enter a number from 0 to 9,999.";

  function reset() {
    setKcal("");
    setLabel("");
    setProtein("");
    setCarbs("");
    setFat("");
    setError(null);
  }

  function onOpenChange(next: boolean) {
    if (!next) {
      onClose();
      reset();
    }
  }

  function submit() {
    if (!validKcal || pending) return;
    // The generic name keeps the meal-card row reading cleanly.
    const name = label.trim() || "Quick add";
    setError(null);
    startTransition(async () => {
      try {
        const result = await logFood(
          {
            fdcId: null,
            name,
            brand: null,
            grams: 0, // sentinel: "kcal-only, no portion"
            kcal: round1(k),
            proteinG: parseMacroInput(protein),
            carbsG: parseMacroInput(carbs),
            fatG: parseMacroInput(fat),
          },
          logOptions(target, dayKey)
        );
        // Closing via the open prop doesn't fire onOpenChange, so clear the
        // fields here — otherwise the next "quick add" reopens pre-filled with
        // what was just logged.
        reset();
        onLogged(result, name);
      } catch (err) {
        // Surface a failed add so it isn't mistaken for "nothing happened."
        console.error(err);
        setError("Couldn't add that. Please try again.");
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        <DialogTitle className="text-base font-semibold">
          Quick add calories
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          For when you know roughly how many calories but not the food. Macros
          are optional.
        </DialogDescription>

        <div className="mt-4 space-y-5">
          <div className="space-y-2">
            <Label
              htmlFor="qa-kcal"
              className="text-xs font-medium text-muted-foreground"
            >
              Calories
            </Label>
            <div className="relative">
              <Input
                id="qa-kcal"
                inputMode="decimal"
                aria-invalid={kcalHint ? true : undefined}
                aria-describedby={kcalHint ? "qa-kcal-hint" : undefined}
                autoFocus
                value={kcal}
                onChange={(e) => setKcal(e.target.value)}
                placeholder="350"
                className="pr-14 text-lg"
                onKeyDown={(e) => {
                  if (e.key === "Enter" && validKcal) {
                    e.preventDefault();
                    submit();
                  }
                }}
              />
              <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
                kcal
              </span>
            </div>
            {kcalHint && (
              <p id="qa-kcal-hint" className="text-xs text-destructive">
                {kcalHint}
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label
              htmlFor="qa-label"
              className="text-xs font-medium text-muted-foreground"
            >
              Label
              <span className="ml-1 text-muted-foreground">
                (optional)
              </span>
            </Label>
            <Input
              id="qa-label"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Coffee, restaurant meal, …"
            />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              Macros
              <span className="ml-1 text-muted-foreground">
                (optional)
              </span>
            </p>
            <div className="grid grid-cols-3 gap-2">
              <MacroInput
                id="qa-protein"
                label="P"
                name="Protein"
                value={protein}
                onChange={setProtein}
              />
              <MacroInput
                id="qa-carbs"
                label="C"
                name="Carbs"
                value={carbs}
                onChange={setCarbs}
              />
              <MacroInput
                id="qa-fat"
                label="F"
                name="Fat"
                value={fat}
                onChange={setFat}
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-center text-xs text-destructive">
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
              onClick={submit}
              disabled={!validKcal || pending}
              className="flex-1 rounded-full"
            >
              {pending ? "Adding…" : "Add"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function MacroInput({
  id,
  label,
  name,
  value,
  onChange,
}: {
  id: string;
  label: string;
  /** What the letter stands for, for screen readers. */
  name: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <Input
        id={id}
        aria-label={`${name} in grams`}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0"
        className="pl-7 pr-8 tabular-nums"
      />
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
        g
      </span>
    </div>
  );
}

function Stat({
  label,
  value,
  unit,
  emphasis,
}: {
  label: string;
  value: number;
  unit?: string;
  emphasis?: boolean;
}) {
  return (
    <div className="text-center">
      <div
        className={cn(
          "tabular-nums tracking-tight",
          emphasis ? "text-xl font-semibold" : "text-base font-medium"
        )}
      >
        {value}
        {unit && (
          <span className="ml-0.5 text-xs font-normal text-muted-foreground">
            {unit}
          </span>
        )}
      </div>
      <div className="text-xs font-medium text-muted-foreground">
        {label}
      </div>
    </div>
  );
}

function formatAddedAt(iso: string) {
  // Calendar days, not 24-hour ones: last night was yesterday.
  const midnight = (d: Date) => new Date(d).setHours(0, 0, 0, 0);
  const days = Math.round(
    (midnight(new Date()) - midnight(new Date(iso))) / (24 * 60 * 60 * 1000)
  );
  if (days < 1) return "today";
  if (days < 2) return "yesterday";
  if (days < 30) return `${days}d ago`;
  if (days < 365) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

