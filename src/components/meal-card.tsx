"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  Copy,
  CornerUpRight,
  MoreHorizontal,
  Pencil,
  Plus,
  Split,
  Trash2,
  Utensils,
} from "lucide-react";

import { AppLink } from "@/components/app-link";
import { Button, buttonVariants } from "@/components/ui/button";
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
import { MacroFigures, MacroStripe } from "@/components/macro-figures";
import {
  FoodSummary,
  KcalColumn,
  MealTitle,
  Stat,
} from "@/components/meal-card-parts";
import { useLongPress } from "@/lib/use-long-press";
import { cn, parseNumber, round1 } from "@/lib/utils";
import { useSave } from "@/lib/use-save";
import {
  MAX_PORTION_GRAMS,
  parseMacroInput,
  per100gOf,
  scaleFrom100g,
  sumNutrients,
} from "@/lib/nutrition";
import {
  dayKeyInTz,
  formatTimeInTz,
  isDayKey,
  isHhmm,
  setTimeOnDateInTz,
  timeInputValueInTz,
} from "@/lib/clock";
import {
  updateMeal,
  deleteMeal,
  moveMeal,
  copyMeal,
  listMealsOnDay,
  ensureMealOnDay,
} from "@/app/actions/meals";
import {
  deleteFood,
  deleteFoods,
  updateFoodGrams,
  updateFoodQuickAdd,
  moveFoods,
  copyFoods,
  explodeRecipeFood,
} from "@/app/actions/foods";
import { createRecipeFromFoods } from "@/app/actions/recipes";

// Derived from the server action's return type — the action file is
// "use server" and can't export the type itself.
type MealOption = Awaited<ReturnType<typeof listMealsOnDay>>[number];

export type MealCardFood = {
  id: number;
  name: string;
  brand: string | null;
  grams: number;
  kcal: number;
  proteinG: number;
  carbsG: number;
  fatG: number;
  // Set when this row was logged from a recipe — enables "Break into
  // ingredients" on the row menu.
  recipeId: number | null;
};

export type MealCardData = {
  id: number;
  name: string | null;
  loggedAt: Date | string;
  foods: MealCardFood[];
};

export function MealCard({
  meal,
  timezone,
}: {
  meal: MealCardData;
  timezone: string;
}) {
  const [renameOpen, setRenameOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [transferMode, setTransferMode] = useState<"move" | "copy" | null>(null);
  const [editingFood, setEditingFood] = useState<MealCardFood | null>(null);
  // Move/copy of one-or-more foods. `label` is what the dialog shows ("foo"
  // for a single row, "3 foods" in bulk).
  const [transfer, setTransfer] = useState<{
    mode: "move" | "copy";
    foodIds: number[];
    label: string;
  } | null>(null);
  // Selection mode: tick a subset of foods to run a bulk action on. Empty set
  // and `selecting === false` means the card behaves normally.
  const [selecting, setSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [pending, save] = useSave();

  const selectedFoodIds = [...selectedIds];
  const allSelected =
    meal.foods.length > 0 && selectedIds.size === meal.foods.length;

  function stopSelecting() {
    setSelecting(false);
    setSelectedIds(new Set());
  }

  function toggleSelected(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setSelectedIds(allSelected ? new Set() : new Set(meal.foods.map((f) => f.id)));
  }

  function startTransfer(mode: "move" | "copy", foodIds: number[], label: string) {
    if (foodIds.length > 0) setTransfer({ mode, foodIds, label });
  }

  // Enter selection mode seeded with `ids` (used by both the meal menu's
  // "Select foods…" and a single food row's "Select").
  function startSelecting(ids: number[]) {
    setSelectedIds(new Set(ids));
    setSelecting(true);
  }

  // The server action redirects, so this navigates away on success.
  function makeRecipe(foodIds: number[]) {
    if (foodIds.length === 0 || pending) return;
    save(() => createRecipeFromFoods(foodIds, meal.name), {
      error: "Couldn't save the recipe. Check your connection and try again.",
    });
  }

  function bulkDelete() {
    save(() => deleteFoods(selectedFoodIds), {
      success: `Deleted ${foodCountLabel(selectedFoodIds.length)}`,
      onSuccess: () => {
        stopSelecting();
        setBulkDeleteOpen(false);
      },
    });
  }

  const totals = sumNutrients(meal.foods);
  const time = formatTimeInTz(meal.loggedAt, timezone);
  const mealName = meal.name ?? "Meal";
  // Carry the meal's own day so "Add food" lands on the right date (and the
  // add flow redirects back here), not whatever "today" is.
  const addHref = `/add?meal=${meal.id}&day=${dayKeyInTz(
    timezone,
    new Date(meal.loggedAt)
  )}`;

  return (
    <Card
      aria-busy={pending || undefined}
      className={cn(
        "gap-0 overflow-hidden rounded-3xl border-border/60 p-0 shadow-none transition-opacity",
        pending && "opacity-60"
      )}
    >
      <header className="px-5 pb-1.5 pt-4">
        <div className="flex items-center justify-between gap-3">
          {/* The heading wraps the button, not the other way round: a button's
              contents are flattened to its name, which would drop the meal out
              of heading navigation. */}
          <h3 className="flex min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setRenameOpen(true)}
              className="group flex min-w-0 flex-1 items-baseline gap-2 rounded text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <MealTitle
                as="span"
                name={mealName}
                time={time}
                className="transition-colors group-hover:text-foreground/70"
              />
            </button>
          </h3>

          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${mealName} options`}
              className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-expanded:bg-muted"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-xl p-1.5">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => setRenameOpen(true)}
                >
                  <Pencil className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => setTransferMode("move")}
                >
                  <CornerUpRight className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Move to…
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => setTransferMode("copy")}
                >
                  <Copy className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Copy to…
                </DropdownMenuItem>
                {meal.foods.length > 0 && (
                  <>
                    <DropdownMenuItem
                      disabled={pending}
                      className="cursor-pointer rounded-lg text-sm"
                      onClick={() => makeRecipe(meal.foods.map((f) => f.id))}
                    >
                      <Utensils className="mr-2 h-3.5 w-3.5 opacity-70" />
                      Save as recipe
                    </DropdownMenuItem>
                    {meal.foods.length > 1 && (
                      <DropdownMenuItem
                        className="cursor-pointer rounded-lg text-sm"
                        onClick={() => startSelecting([])}
                      >
                        <Check className="mr-2 h-3.5 w-3.5 opacity-70" />
                        Select foods…
                      </DropdownMenuItem>
                    )}
                  </>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {/* Laid out like a FoodRow so the total sits directly above the rows'
            kcal column. The spacer stands in for the row's menu button, which
            selecting hides. */}
        <div className="mt-1 flex items-baseline gap-3">
          <MacroFigures
            strong
            {...totals}
            className="min-w-0 flex-1 flex-wrap gap-y-0.5 text-xs text-muted-foreground"
          />
          <KcalColumn kcal={totals.kcal} strong />
          <div aria-hidden className={cn("w-8 shrink-0", selecting && "hidden")} />
        </div>
        <MacroStripe {...totals} className="mt-3" />
      </header>

      {meal.foods.length === 0 && (
        <div className="px-5 py-8 text-center">
          <p className="mb-3 text-xs text-muted-foreground">No food yet</p>
          <AppLink
            href={addHref}
            className={cn(buttonVariants(), "rounded-full")}
          >
            <Plus className="h-3 w-3" />
            Add food
          </AppLink>
        </div>
      )}

      <ul className="divide-y divide-border/60">
        {meal.foods.map((f) => (
          <FoodRow
            key={f.id}
            food={f}
            selecting={selecting}
            selected={selectedIds.has(f.id)}
            onToggleSelect={() => toggleSelected(f.id)}
            onEdit={() => setEditingFood(f)}
            onSelect={() => startSelecting([f.id])}
            onMove={() => startTransfer("move", [f.id], f.name)}
            onCopy={() => startTransfer("copy", [f.id], f.name)}
          />
        ))}
      </ul>

      {selecting && (
        <div className="flex items-center gap-2 border-t border-border/60 px-3 py-2">
          <button
            type="button"
            role="checkbox"
            aria-checked={
              allSelected ? true : selectedIds.size > 0 ? "mixed" : false
            }
            aria-label="Select all foods"
            onClick={toggleAll}
            className="flex items-center gap-2 rounded-full px-1.5 py-1 text-[11px] font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <Checkbox checked={allSelected} />
            {selectedIds.size > 0 ? `${selectedIds.size} selected` : "Select all"}
          </button>
          <div className="flex-1" />
          <Button
            variant="ghost"
            onClick={stopSelecting}
            disabled={pending}
            className="rounded-full text-xs"
          >
            Cancel
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              disabled={selectedIds.size === 0 || pending}
              className="inline-flex h-9 items-center justify-center gap-1 rounded-full bg-grad-primary px-4 text-xs font-medium text-white outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-40"
            >
              Actions
              <ChevronDown className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-xl p-1.5">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => startTransfer("move", selectedFoodIds, foodCountLabel(selectedIds.size))}
                >
                  <CornerUpRight className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Move to…
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => startTransfer("copy", selectedFoodIds, foodCountLabel(selectedIds.size))}
                >
                  <Copy className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Copy to…
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => makeRecipe(selectedFoodIds)}
                >
                  <Utensils className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Save as recipe
                </DropdownMenuItem>
                <DropdownMenuItem
                  variant="destructive"
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={() => setBulkDeleteOpen(true)}
                >
                  <Trash2 className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}

      {!selecting && meal.foods.length > 0 && (
        <AppLink
          href={addHref}
          className="flex items-center justify-center gap-1.5 border-t border-border/60 px-5 py-2.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Plus className="h-3 w-3" />
          Add food
        </AppLink>
      )}

      <EditMealDialog
        open={renameOpen}
        onOpenChange={setRenameOpen}
        meal={meal}
        timezone={timezone}
      />
      <DeleteDialog
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        meal={meal}
      />
      <TransferMealDialog
        mode={transferMode}
        onClose={() => setTransferMode(null)}
        meal={meal}
        timezone={timezone}
      />
      <FoodEditDialog
        food={editingFood}
        onClose={() => setEditingFood(null)}
      />
      <FoodTransferDialog
        transfer={transfer}
        currentMealId={meal.id}
        currentDayKey={dayKeyInTz(timezone, new Date(meal.loggedAt))}
        timezone={timezone}
        onClose={() => setTransfer(null)}
        onSuccess={stopSelecting}
      />
      <BulkDeleteDialog
        open={bulkDeleteOpen}
        onOpenChange={setBulkDeleteOpen}
        count={selectedIds.size}
        pending={pending}
        onConfirm={bulkDelete}
      />
    </Card>
  );
}

// Small ticked-box used by the selection checkboxes (food rows + select-all).
function Checkbox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors",
        checked
          ? "border-transparent bg-grad-primary text-white shadow-glow"
          : "border-border/70"
      )}
    >
      {checked && <Check className="h-3 w-3" />}
    </span>
  );
}

function foodCountLabel(n: number): string {
  return `${n} ${n === 1 ? "food" : "foods"}`;
}

function FoodRow({
  food: f,
  selecting,
  selected,
  onToggleSelect,
  onEdit,
  onSelect,
  onMove,
  onCopy,
}: {
  food: MealCardFood;
  selecting: boolean;
  selected: boolean;
  onToggleSelect: () => void;
  onEdit: () => void;
  onSelect: () => void;
  onMove: () => void;
  onCopy: () => void;
}) {
  const [pending, save] = useSave();
  const rowRef = useRef<HTMLLIElement>(null);

  function handleDelete() {
    if (pending) return;
    // Found now, while the row is still there: once it's gone, focus would
    // fall back to the top of the page.
    const row = rowRef.current;
    const neighbour = row?.nextElementSibling ?? row?.previousElementSibling;
    save(() => deleteFood(f.id), {
      success: `Deleted ${f.name}`,
      onSuccess: () => neighbour?.querySelector("button")?.focus(),
    });
  }

  function handleExplode() {
    if (pending) return;
    save(() => explodeRecipeFood(f.id));
  }

  // In selecting mode the row is a checkbox toggle; otherwise it opens edit.
  const onActivate = selecting ? onToggleSelect : onEdit;

  // Press and hold to start selecting with this row ticked — the same thing the
  // row menu's "Select" does. Off once selecting: a hold would then reset the
  // selection to this one row, which is never what the finger meant.
  const longPress = useLongPress(onSelect, { enabled: !selecting });

  return (
    <li
      ref={rowRef}
      className={cn(
        "group flex items-center gap-3 pr-5 transition-colors hover:bg-accent/40",
        selecting && selected && "bg-accent/40",
        pending && "opacity-50"
      )}
    >
      {/* The row's own button and its menu are siblings: nested, a screen
          reader wouldn't expose the menu at all. */}
      <button
        type="button"
        role={selecting ? "checkbox" : undefined}
        aria-checked={selecting ? selected : undefined}
        {...longPress}
        onClick={onActivate}
        // select-none / touch-callout: on the web a press-and-hold would
        // otherwise raise the browser's text-selection UI over the row.
        // (The native shell already disables both — see globals.css.)
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3 pl-5 text-left outline-none select-none [-webkit-touch-callout:none] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
      >
        {selecting && <Checkbox checked={selected} />}
        <FoodSummary food={f} />

        <KcalColumn kcal={f.kcal} />
      </button>

        {!selecting && (
          <DropdownMenu>
            <DropdownMenuTrigger
              aria-label={`${f.name} options`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40 aria-expanded:bg-muted"
            >
              <MoreHorizontal className="h-3.5 w-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-xl p-1.5">
              <DropdownMenuGroup>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={onEdit}
                >
                  <Pencil className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={onSelect}
                >
                  <Check className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Select
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={onMove}
                >
                  <CornerUpRight className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Move to…
                </DropdownMenuItem>
                <DropdownMenuItem
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={onCopy}
                >
                  <Copy className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Copy to…
                </DropdownMenuItem>
                {f.recipeId != null && (
                  <DropdownMenuItem
                    className="cursor-pointer rounded-lg text-sm"
                    onClick={handleExplode}
                  >
                    <Split className="mr-2 h-3.5 w-3.5 opacity-70" />
                    Break into ingredients
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem
                  variant="destructive"
                  disabled={pending}
                  className="cursor-pointer rounded-lg text-sm"
                  onClick={handleDelete}
                >
                  <Trash2 className="mr-2 h-3.5 w-3.5 opacity-70" />
                  Delete
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
    </li>
  );
}

function EditMealDialog({
  open,
  onOpenChange,
  meal,
  timezone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meal: MealCardData;
  timezone: string;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        {/* Mounted only while the dialog is open, so it always starts from the
            meal as it is now rather than from an abandoned edit. */}
        <EditMealForm
          meal={meal}
          timezone={timezone}
          onDone={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function EditMealForm({
  meal,
  timezone,
  onDone,
}: {
  meal: MealCardData;
  timezone: string;
  onDone: () => void;
}) {
  const [name, setName] = useState(meal.name ?? "");
  const [original] = useState(() => timeInputValueInTz(meal.loggedAt, timezone));
  const [time, setTime] = useState(original);
  const [pending, save] = useSave();

  function onSave() {
    if (pending) return;
    const loggedAt =
      isHhmm(time) && time !== original
        ? setTimeOnDateInTz(meal.loggedAt, timezone, time)
        : undefined;
    save(() => updateMeal(meal.id, { name, loggedAt }), { onSuccess: onDone });
  }

  return (
    <>
        <DialogTitle className="text-base font-semibold">Edit meal</DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          Leave the name empty to use the default label.
        </DialogDescription>

        <div className="mt-4 space-y-4">
          <div className="space-y-2">
            <Label
              htmlFor="meal-name"
              className="text-xs font-medium text-muted-foreground"
            >
              Name
            </Label>
            <Input
              id="meal-name"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Breakfast"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  onSave();
                }
              }}
            />
          </div>

          <div className="space-y-2">
            <Label
              htmlFor="meal-time"
              className="text-xs font-medium text-muted-foreground"
            >
              Time
            </Label>
            <Input
              id="meal-time"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="tabular-nums"
            />
          </div>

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

function TransferMealDialog({
  mode,
  onClose,
  meal,
  timezone,
}: {
  mode: "move" | "copy" | null;
  onClose: () => void;
  meal: MealCardData;
  timezone: string;
}) {
  return (
    <Dialog open={mode !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        {mode && (
          <TransferMealForm
            key={mode}
            mode={mode}
            meal={meal}
            timezone={timezone}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TransferMealForm({
  mode,
  meal,
  timezone,
  onClose,
}: {
  mode: "move" | "copy";
  meal: MealCardData;
  timezone: string;
  onClose: () => void;
}) {
  const [date, setDate] = useState(() => dayKeyInTz(timezone, new Date(meal.loggedAt)));
  const [time, setTime] = useState(() => timeInputValueInTz(meal.loggedAt, timezone));
  const [pending, save] = useSave();

  // Can't log into the future — clamp the date picker to today.
  const todayKey = dayKeyInTz(timezone, new Date());
  const valid = isDayKey(date) && date <= todayKey && isHhmm(time);
  const isCopy = mode === "copy";
  const label = meal.name ?? "Meal";
  const submitLabel = pending
    ? isCopy
      ? "Copying…"
      : "Moving…"
    : isCopy
      ? "Copy"
      : "Move";

  function onSubmit() {
    if (!valid || pending) return;
    save(
      () =>
        isCopy
          ? copyMeal(meal.id, date, time)
          : moveMeal(meal.id, date, time),
      { success: `${isCopy ? "Copied" : "Moved"} ${label}`, onSuccess: onClose }
    );
  }

  return (
    <>
      <DialogTitle className="text-base font-semibold">
        {isCopy ? "Copy meal" : "Move meal"}
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        {isCopy
          ? `Duplicate “${label}” and its food to another day and time.`
          : `Move “${label}” to another day and time.`}
      </DialogDescription>

      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-2">
            <Label
              htmlFor="transfer-date"
              className="text-xs font-medium text-muted-foreground"
            >
              Date
            </Label>
            <Input
              id="transfer-date"
              type="date"
              value={date}
              max={todayKey}
              onChange={(e) => setDate(e.target.value)}
              className="tabular-nums"
            />
          </div>
          <div className="space-y-2">
            <Label
              htmlFor="transfer-time"
              className="text-xs font-medium text-muted-foreground"
            >
              Time
            </Label>
            <Input
              id="transfer-time"
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="tabular-nums"
            />
          </div>
        </div>

        <div className="flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onSubmit}
            disabled={pending || !valid}
            className="flex-1 rounded-full"
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </>
  );
}

function FoodTransferDialog({
  transfer,
  currentMealId,
  currentDayKey,
  timezone,
  onClose,
  onSuccess,
}: {
  transfer: { mode: "move" | "copy"; foodIds: number[]; label: string } | null;
  currentMealId: number;
  currentDayKey: string;
  timezone: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  return (
    <Dialog open={transfer !== null} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        {transfer && (
          <FoodTransferForm
            key={`${transfer.mode}-${transfer.foodIds.join(",")}`}
            mode={transfer.mode}
            foodIds={transfer.foodIds}
            label={transfer.label}
            currentMealId={currentMealId}
            currentDayKey={currentDayKey}
            timezone={timezone}
            onClose={onClose}
            onSuccess={onSuccess}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FoodTransferForm({
  mode,
  foodIds,
  label,
  currentMealId,
  currentDayKey,
  timezone,
  onClose,
  onSuccess,
}: {
  mode: "move" | "copy";
  foodIds: number[];
  label: string;
  currentMealId: number;
  currentDayKey: string;
  timezone: string;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const [date, setDate] = useState(currentDayKey);
  const [meals, setMeals] = useState<MealOption[] | null>(null);
  // Keyed by MealOption.key, not by id — a default-meal placeholder has no id
  // until it's picked.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [pending, save] = useSave();

  const dateValid = isDayKey(date);
  const todayKey = dayKeyInTz(timezone, new Date());
  const isCopy = mode === "copy";
  const submitLabel = pending
    ? isCopy
      ? "Copying…"
      : "Moving…"
    : isCopy
      ? "Copy"
      : "Move";

  // Load the chosen day's meals to pick a destination. Re-runs when the date
  // changes; the cancelled flag drops a stale response if the user flips dates
  // quickly. The "loading" reset lives in changeDate (the event handler) so we
  // don't call setState synchronously inside the effect.
  useEffect(() => {
    if (!dateValid) return;
    let cancelled = false;
    listMealsOnDay(date).then(
      (list) => {
        if (!cancelled) setMeals(list);
      },
      (err) => {
        console.error(err);
        if (!cancelled) setLoadFailed(true);
      }
    );
    return () => {
      cancelled = true;
    };
  }, [date, dateValid, attempt]);

  function retry() {
    setLoadFailed(false);
    setAttempt((n) => n + 1);
  }

  function changeDate(next: string) {
    setMeals(null);
    setLoadFailed(false);
    setSelectedKey(null);
    setDate(next);
  }

  // Moving into the foods' own meal is a no-op, so it can't be a target.
  function isDisabled(option: MealOption) {
    return !isCopy && option.id === currentMealId;
  }

  function onSubmit() {
    const target = meals?.find((m) => m.key === selectedKey);
    if (!target || pending) return;
    save(
      async () => {
        // A placeholder has no row yet — create it the moment it's used as a
        // destination.
        const mealId =
          target.id ??
          (await ensureMealOnDay(date, target.name ?? "", target.timeHhmm ?? "00:00"));
        if (isCopy) await copyFoods(foodIds, mealId);
        else await moveFoods(foodIds, mealId);
      },
      {
        success: `${isCopy ? "Copied" : "Moved"} ${label} to ${target.name ?? "Meal"}`,
        onSuccess: () => {
          onSuccess();
          onClose();
        },
      }
    );
  }

  return (
    <>
      <DialogTitle className="text-base font-semibold">
        {isCopy ? "Copy food" : "Move food"}
      </DialogTitle>
      <DialogDescription className="text-xs text-muted-foreground">
        {isCopy ? "Duplicate" : "Move"} “{label}” into another meal.
      </DialogDescription>

      <div className="mt-4 space-y-4">
        <div className="space-y-2">
          <Label
            htmlFor="food-transfer-date"
            className="text-xs font-medium text-muted-foreground"
          >
            Day
          </Label>
          <Input
            id="food-transfer-date"
            type="date"
            value={date}
            max={todayKey}
            onChange={(e) => changeDate(e.target.value)}
            className="tabular-nums"
          />
        </div>

        <div className="space-y-2">
          <div
            id="food-transfer-meal"
            className="text-xs font-medium text-muted-foreground"
          >
            Meal
          </div>
          {!dateValid ? (
            <p className="py-3 text-center text-xs text-muted-foreground">
              Pick a day.
            </p>
          ) : loadFailed ? (
            <div role="alert" className="py-3 text-center text-xs text-destructive">
              Couldn&apos;t load this day&apos;s meals.{" "}
              <button
                type="button"
                onClick={retry}
                className="font-medium underline underline-offset-2"
              >
                Try again
              </button>
            </div>
          ) : meals === null ? (
            <p role="status" className="py-3 text-center text-xs text-muted-foreground">
              Loading…
            </p>
          ) : meals.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/60 py-6 text-center text-xs text-muted-foreground">
              No meals on this day. Pick another day.
            </p>
          ) : (
            <div
              role="group"
              aria-labelledby="food-transfer-meal"
              className="max-h-56 space-y-1.5 overflow-y-auto"
            >
              {meals.map((m) => {
                const disabled = isDisabled(m);
                const selected = m.key === selectedKey;
                return (
                  <button
                    key={m.key}
                    type="button"
                    disabled={disabled}
                    aria-pressed={selected}
                    onClick={() => setSelectedKey(m.key)}
                    className={cn(
                      "flex w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left transition-colors",
                      selected
                        ? "border-foreground/40 bg-accent/40"
                        : "border-border/60 hover:bg-accent/30",
                      disabled && "cursor-not-allowed opacity-40 hover:bg-transparent"
                    )}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">
                        {m.name ?? "Meal"}
                        {disabled && (
                          <span className="ml-1.5 text-[11px] font-normal text-muted-foreground">
                            (current)
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-muted-foreground tabular-nums">
                        {formatTimeInTz(m.loggedAt, timezone)} ·{" "}
                        {m.id == null
                          ? "not started yet"
                          : `${m.kcal} kcal · ${m.foodCount} ${m.foodCount === 1 ? "food" : "foods"}`}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onSubmit}
            disabled={pending || selectedKey == null}
            className="flex-1 rounded-full"
          >
            {submitLabel}
          </Button>
        </div>
      </div>
    </>
  );
}

function DeleteDialog({
  open,
  onOpenChange,
  meal,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  meal: MealCardData;
}) {
  const [pending, save] = useSave();

  function onDelete() {
    save(() => deleteMeal(meal.id), {
      success: `Deleted ${meal.name ?? "meal"}`,
      onSuccess: () => onOpenChange(false),
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        <DialogTitle className="text-base font-semibold">
          Delete this meal?
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          This removes the meal and all {meal.foods.length} food
          {meal.foods.length === 1 ? "" : "s"} inside it. Can&apos;t be undone.
        </DialogDescription>

        <div className="mt-4 flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onDelete}
            disabled={pending}
            variant="destructive"
            className="flex-1 rounded-full"
          >
            {pending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function BulkDeleteDialog({
  open,
  onOpenChange,
  count,
  pending,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  count: number;
  pending: boolean;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="rounded-2xl sm:max-w-sm">
        <DialogTitle className="text-base font-semibold">
          Delete {foodCountLabel(count)}?
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          This removes the selected food{count === 1 ? "" : "s"} from this meal.
          Can&apos;t be undone.
        </DialogDescription>

        <div className="mt-4 flex gap-2">
          <DialogClose
            render={<Button variant="ghost" className="flex-1 rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onConfirm}
            disabled={pending}
            variant="destructive"
            className="flex-1 rounded-full"
          >
            {pending ? "Deleting…" : "Delete"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function FoodEditDialog({
  food,
  onClose,
}: {
  food: MealCardFood | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!food} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="rounded-2xl sm:max-w-md">
        {food && (
          <FoodEditForm key={food.id} food={food} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function FoodEditForm({
  food,
  onClose,
}: {
  food: MealCardFood;
  onClose: () => void;
}) {
  const isQuickAdd = food.grams === 0;

  const [grams, setGrams] = useState<string>(() => String(round1(food.grams)));
  const [kcalInput, setKcalInput] = useState<string>(() =>
    String(Math.round(food.kcal))
  );
  const [proteinInput, setProteinInput] = useState<string>(() =>
    macroInitial(food.proteinG)
  );
  const [carbsInput, setCarbsInput] = useState<string>(() =>
    macroInitial(food.carbsG)
  );
  const [fatInput, setFatInput] = useState<string>(() =>
    macroInitial(food.fatG)
  );
  const [savePending, save] = useSave();
  const [deletePending, remove] = useSave();

  // Branch 1: quick-add row — edit kcal + macros directly, no portion math.
  // Branch 2: scanned food — edit grams, derive kcal/macros from per-100g.
  const g = parseNumber(grams) ?? 0;
  const validGrams = round1(g) > 0 && g <= MAX_PORTION_GRAMS;

  const kVal = parseNumber(kcalInput) ?? -1;
  const validKcal = kVal >= 0 && kVal < 10000;

  const valid = isQuickAdd ? validKcal : validGrams;

  // Null for quick-adds — see per100gOf.
  const per100g = per100gOf(food, food.grams);
  const computed = per100g ? scaleFrom100g(per100g, validGrams ? g : 0) : null;

  function onSave() {
    if (!valid || savePending || deletePending) return;
    save(
      () =>
        isQuickAdd
          ? updateFoodQuickAdd(food.id, {
              kcal: round1(kVal),
              proteinG: parseMacroInput(proteinInput),
              carbsG: parseMacroInput(carbsInput),
              fatG: parseMacroInput(fatInput),
            })
          : updateFoodGrams(food.id, round1(g)),
      { onSuccess: onClose }
    );
  }

  function onDelete() {
    remove(() => deleteFood(food.id), {
      success: `Deleted ${food.name}`,
      onSuccess: onClose,
    });
  }

  return (
    <>
      <DialogTitle className="pr-6 text-base font-semibold leading-tight">
        {food.name}
      </DialogTitle>
      {food.brand && (
        <DialogDescription className="text-xs text-muted-foreground">
          {food.brand}
        </DialogDescription>
      )}

      <div className="mt-4 space-y-5">
        {isQuickAdd ? (
          <>
            <div className="space-y-2">
              <Label
                htmlFor="edit-kcal"
                className="text-xs font-medium text-muted-foreground"
              >
                Calories
              </Label>
              <div className="relative">
                <Input
                  id="edit-kcal"
                  inputMode="numeric"
                  autoFocus
                  value={kcalInput}
                  onChange={(e) => setKcalInput(e.target.value)}
                  className="pr-14 text-lg"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onSave();
                    }
                  }}
                />
                <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
                  kcal
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <div className="text-xs font-medium text-muted-foreground">
                Macros
                <span className="ml-1 text-muted-foreground">
                  (optional)
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <MacroEditInput
                  id="edit-protein"
                  label="P"
                  name="Protein"
                  value={proteinInput}
                  onChange={setProteinInput}
                />
                <MacroEditInput
                  id="edit-carbs"
                  label="C"
                  name="Carbs"
                  value={carbsInput}
                  onChange={setCarbsInput}
                />
                <MacroEditInput
                  id="edit-fat"
                  label="F"
                  name="Fat"
                  value={fatInput}
                  onChange={setFatInput}
                />
              </div>
            </div>
          </>
        ) : (
          <>
            <div className="space-y-2">
              <Label
                htmlFor="edit-grams"
                className="text-xs font-medium text-muted-foreground"
              >
                Serving
              </Label>
              <div className="relative">
                <Input
                  id="edit-grams"
                  inputMode="decimal"
                  autoFocus
                  value={grams}
                  onChange={(e) => setGrams(e.target.value)}
                  aria-invalid={(grams.trim() !== "" && !validGrams) || undefined}
                  aria-describedby="edit-grams-hint"
                  className="pr-12 text-lg"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      onSave();
                    }
                  }}
                />
                <span className="pointer-events-none absolute inset-y-0 right-4 flex items-center text-sm text-muted-foreground">
                  g
                </span>
              </div>
              {grams.trim() !== "" && !validGrams && (
                <p id="edit-grams-hint" className="text-xs text-destructive">
                  Enter up to {MAX_PORTION_GRAMS.toLocaleString()} g.
                </p>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2 rounded-xl bg-muted/40 p-3">
              <Stat
                label="kcal"
                value={computed ? Math.round(computed.kcal) : 0}
                emphasis
              />
              <Stat
                label="P"
                value={computed ? round1(computed.proteinG) : 0}
                unit="g"
              />
              <Stat
                label="C"
                value={computed ? round1(computed.carbsG) : 0}
                unit="g"
              />
              <Stat
                label="F"
                value={computed ? round1(computed.fatG) : 0}
                unit="g"
              />
            </div>
          </>
        )}

        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            onClick={onDelete}
            disabled={deletePending || savePending}
            className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="mr-1 h-3.5 w-3.5" />
            {deletePending ? "Deleting…" : "Delete"}
          </Button>
          <div className="flex-1" />
          <DialogClose
            render={<Button variant="ghost" className="rounded-full" />}
          >
            Cancel
          </DialogClose>
          <Button
            onClick={onSave}
            disabled={!valid || savePending || deletePending}
            className="rounded-full"
          >
            {savePending ? "Saving…" : "Save"}
          </Button>
        </div>
      </div>
    </>
  );
}

// Show the existing macro value when editing a quick-add row, but leave the
// field blank if it's zero so the placeholder ("0") guides the user.
function macroInitial(g: number): string {
  return g > 0 ? String(round1(g)) : "";
}

function MacroEditInput({
  id,
  label,
  name,
  value,
  onChange,
}: {
  id: string;
  label: string;
  /** What the one-letter label stands for, for screen readers. */
  name: string;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="relative">
      <Input
        id={id}
        aria-label={`${name}, grams`}
        inputMode="decimal"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="0"
        className="pl-7 pr-8 tabular-nums"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-xs font-medium text-muted-foreground">
        {label}
      </span>
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
        g
      </span>
    </div>
  );
}
