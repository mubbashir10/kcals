"use client";

import { useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  createCustomFood,
  updateCustomFood,
  type CustomFoodInput,
} from "@/app/actions/custom-foods";
import { draftOfSaved, type CustomFoodDraft } from "@/lib/custom-food";
import { MAX_MACRO_PER_100G } from "@/lib/nutrition";
import { useSave } from "@/lib/use-save";
import { parseFiniteNumber, roundN } from "@/lib/utils";

// An existing custom food being edited. Macros are per-100g (as stored).
export type EditableCustomFood = {
  id: number;
  name: string;
  brand: string | null;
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

export function CustomFoodDialog({
  open,
  onOpenChange,
  initialName,
  editing,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialName?: string;
  /** When set, the dialog edits this food instead of creating a new one. */
  editing?: EditableCustomFood;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto rounded-2xl sm:max-w-md">
        <DialogTitle className="text-base font-semibold">
          {editing ? "Edit food" : "Save a custom food"}
        </DialogTitle>
        <DialogDescription className="text-xs text-muted-foreground">
          Visible to everyone — share food that USDA doesn&apos;t have.
        </DialogDescription>

        {/* key forces a remount each time the dialog opens, so all the
            local field state resets cleanly without an effect. */}
        <CustomFoodForm
          key={open ? `open:${editing?.id ?? initialName ?? ""}` : "closed"}
          initialName={initialName}
          editing={editing}
          onSaved={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

// Stringify a figure for an input ("" for null/absent).
function fieldValue(n: number | null | undefined): string {
  return n == null ? "" : String(n);
}

export function CustomFoodForm({
  initialName,
  editing,
  draft,
  saveLabel = "Save food",
  onSaved,
}: {
  initialName?: string;
  editing?: EditableCustomFood;
  /** Figures to open a new food with, read from a label. */
  draft?: CustomFoodDraft;
  saveLabel?: string;
  onSaved: (id: number, saved: CustomFoodInput) => void;
}) {
  const start = editing ? draftOfSaved(editing) : draft;

  const [name, setName] = useState(start?.name || initialName || "");
  const [brand, setBrand] = useState(start?.brand ?? "");
  // A blank form starts per serving: most labels are.
  const [mode, setMode] = useState(start?.basis ?? "perServing");
  const [servingG, setServingG] = useState(fieldValue(start?.servingSizeG));
  const [servingLabel, setServingLabel] = useState(start?.servingLabel ?? "");

  const [kcal, setKcal] = useState(fieldValue(start?.kcal));
  const [protein, setProtein] = useState(fieldValue(start?.proteinG));
  const [carbs, setCarbs] = useState(fieldValue(start?.carbsG));
  const [fat, setFat] = useState(fieldValue(start?.fatG));

  // Optional, collapsed by default
  const [moreOpen, setMoreOpen] = useState(false);
  const [fiber, setFiber] = useState(fieldValue(start?.fiberG));
  const [sugar, setSugar] = useState(fieldValue(start?.sugarG));
  const [satFat, setSatFat] = useState(fieldValue(start?.saturatedFatG));
  const [sodium, setSodium] = useState(fieldValue(start?.sodiumMg));
  const [cholesterol, setCholesterol] = useState(
    fieldValue(start?.cholesterolMg)
  );

  // Said on the collapsed section, so figures that arrived filled in aren't
  // saved without anyone knowing they're there.
  const moreFilled = [fiber, sugar, satFat, sodium, cholesterol].filter(
    (v) => v.trim() !== ""
  ).length;

  const [error, setError] = useState<string | null>(null);
  const [pending, save] = useSave();

  // Switching mode rescales the displayed values so their meaning is preserved
  // (per-serving 309 ⇄ per-100g 386). Without a valid serving size there's
  // nothing to scale by, so the toggle just relabels.
  function changeMode(next: CustomFoodDraft["basis"]) {
    if (next === mode) return;
    const grams = parseFiniteNumber(servingG);
    if (grams != null && grams > 0) {
      const factor = next === "perServing" ? grams / 100 : 100 / grams;
      setKcal((v) => convertField(v, factor));
      setProtein((v) => convertField(v, factor));
      setCarbs((v) => convertField(v, factor));
      setFat((v) => convertField(v, factor));
      setFiber((v) => convertField(v, factor));
      setSugar((v) => convertField(v, factor));
      setSatFat((v) => convertField(v, factor));
      setSodium((v) => convertField(v, factor));
      setCholesterol((v) => convertField(v, factor));
    }
    setMode(next);
  }

  function onSave() {
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError("Give your food a name.");
      return;
    }

    // Zero is a real answer: water, diet drinks, black coffee.
    const k = parseFiniteNumber(kcal, { min: 0 });
    if (k == null) {
      setError(
        kcal.trim() === ""
          ? "Calories is required. Enter 0 if it has none."
          : "Calories must be a number."
      );
      return;
    }

    let scale = 1;
    let savedServingG: number | null = null;
    if (mode === "perServing") {
      const grams = parseFiniteNumber(servingG);
      if (grams == null || grams <= 0) {
        setError("Serving size in grams is required when entering per-serving values.");
        return;
      }
      scale = 100 / grams;
      savedServingG = grams;
    } else {
      // Per-100g entry needs no scaling, but preserve an existing serving
      // size (prefilled when editing) so saving doesn't wipe it.
      const grams = parseFiniteNumber(servingG);
      savedServingG = grams != null && grams > 0 ? grams : null;
    }

    // Checked here because the server's own message never reaches the browser.
    for (const [label, text, max] of [
      ["Protein", protein, MAX_MACRO_PER_100G],
      ["Carbs", carbs, MAX_MACRO_PER_100G],
      ["Fat", fat, MAX_MACRO_PER_100G],
      ["Fiber", fiber, MAX_MACRO_PER_100G],
      ["Sugar", sugar, MAX_MACRO_PER_100G],
      ["Saturated fat", satFat, MAX_MACRO_PER_100G],
      ["Sodium", sodium, Infinity],
      ["Cholesterol", cholesterol, Infinity],
    ] as const) {
      if (text.trim() === "") continue;
      const n = parseFiniteNumber(text, { min: 0 });
      if (n == null) {
        setError(`${label} must be a number, or left blank.`);
        return;
      }
      if (n * scale > max + 0.05) {
        setError(
          `${label} works out to more than ${max} g per 100 g. Check it against the serving size.`
        );
        return;
      }
    }

    const per100 = {
      kcal: k * scale,
      proteinG: scaledOrNull(protein, scale),
      carbsG: scaledOrNull(carbs, scale),
      fatG: scaledOrNull(fat, scale),
      fiberG: scaledOrNull(fiber, scale),
      sugarG: scaledOrNull(sugar, scale),
      saturatedFatG: scaledOrNull(satFat, scale),
      sodiumMg: scaledOrNull(sodium, scale),
      cholesterolMg: scaledOrNull(cholesterol, scale),
    };

    if (per100.kcal > 900) {
      setError("That works out to more than 900 kcal per 100 g. Check the serving size.");
      return;
    }

    const input = {
      name: trimmedName,
      brand: brand.trim() || null,
      ...per100,
      servingSizeG: savedServingG,
      servingLabel: servingLabel.trim() || null,
    };
    save(
      async () => {
        let id: number;
        if (editing) {
          id = editing.id;
          await updateCustomFood(id, input);
        } else {
          id = await createCustomFood(input);
        }
        onSaved(id, input);
      },
      { onError: () => setError("Couldn't save. Try again.") }
    );
  }

  return (
    <div className="mt-4 space-y-4">
      {/* Identity */}
      <Row>
        <Field id="cf-name" label="Name" required>
          <Input
            id="cf-name"
            // With the name already read off the pack, focusing it would only
            // raise the keyboard over the figures to check.
            autoFocus={!draft || name === ""}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Mom's lasagna"
          />
        </Field>
      </Row>

      <Row>
        <Field id="cf-brand" label="Brand" optional>
          <Input
            id="cf-brand"
            value={brand}
            onChange={(e) => setBrand(e.target.value)}
            placeholder="Dawn Foods"
          />
        </Field>
      </Row>

      {/* Mode toggle */}
      <div className="space-y-2">
        <Label className="text-xs font-medium text-muted-foreground">
          Values are
        </Label>
        <div
          role="group"
          aria-label="Values are"
          className="inline-flex w-full rounded-full bg-muted p-1"
        >
          {(
            [
              { v: "perServing", label: "Per serving" },
              { v: "per100", label: "Per 100g" },
            ] as const
          ).map((opt) => {
            const active = mode === opt.v;
            return (
              <button
                key={opt.v}
                type="button"
                aria-pressed={active}
                onClick={() => changeMode(opt.v)}
                className={
                  "flex-1 rounded-full px-3 py-1.5 text-[11px] font-medium transition-all " +
                  (active
                    ? "bg-background text-foreground shadow-card"
                    : "text-muted-foreground hover:text-foreground")
                }
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {mode === "perServing" && (
        <div className="grid grid-cols-2 gap-3">
          <NutrientField
            id="cf-serving-g"
            label="Serving size"
            suffix="g"
            value={servingG}
            onChange={setServingG}
            placeholder="100"
          />
          <Field id="cf-serving-label" label="Label" optional>
            <Input
              id="cf-serving-label"
              value={servingLabel}
              onChange={(e) => setServingLabel(e.target.value)}
              placeholder="1 slice"
            />
          </Field>
        </div>
      )}

      {/* Macros */}
      <div className="grid grid-cols-2 gap-3">
        <NutrientField
          id="cf-kcal"
          label="Calories"
          suffix="kcal"
          value={kcal}
          onChange={setKcal}
          placeholder="250"
          required
        />
        <NutrientField
          id="cf-protein"
          label="Protein"
          suffix="g"
          value={protein}
          onChange={setProtein}
          placeholder="20"
        />
        <NutrientField
          id="cf-carbs"
          label="Carbs"
          suffix="g"
          value={carbs}
          onChange={setCarbs}
          placeholder="30"
        />
        <NutrientField
          id="cf-fat"
          label="Fat"
          suffix="g"
          value={fat}
          onChange={setFat}
          placeholder="8"
        />
      </div>

      {/* Optional details */}
      <button
        type="button"
        aria-expanded={moreOpen}
        onClick={() => setMoreOpen((v) => !v)}
        className="flex w-full items-center justify-between rounded-lg px-1 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <span>
          More nutrients{" "}
          {moreFilled > 0 ? `(${moreFilled} filled in)` : "(optional)"}
        </span>
        {moreOpen ? (
          <ChevronUp className="h-3.5 w-3.5" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" />
        )}
      </button>

      {moreOpen && (
        <div className="grid grid-cols-2 gap-3 pt-1">
          <NutrientField
            id="cf-fiber"
            label="Fiber"
            suffix="g"
            value={fiber}
            onChange={setFiber}
          />
          <NutrientField
            id="cf-sugar"
            label="Sugar"
            suffix="g"
            value={sugar}
            onChange={setSugar}
          />
          <NutrientField
            id="cf-satfat"
            label="Sat. fat"
            suffix="g"
            value={satFat}
            onChange={setSatFat}
          />
          <NutrientField
            id="cf-sodium"
            label="Sodium"
            suffix="mg"
            value={sodium}
            onChange={setSodium}
          />
          <NutrientField
            id="cf-cholesterol"
            label="Cholesterol"
            suffix="mg"
            value={cholesterol}
            onChange={setCholesterol}
          />
        </div>
      )}

      {error && (
        <p className="text-xs text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex gap-2 pt-2">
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
          {pending ? "Saving…" : editing ? "Save changes" : saveLabel}
        </Button>
      </div>
    </div>
  );
}

function Row({ children }: { children: React.ReactNode }) {
  return <div>{children}</div>;
}

function Field({
  id,
  label,
  optional,
  required,
  children,
}: {
  id: string;
  label: string;
  optional?: boolean;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <Label
          htmlFor={id}
          className="text-xs font-medium text-muted-foreground"
        >
          {label}
        </Label>
        {optional && (
          <span className="text-xs font-medium text-muted-foreground">
            Optional
          </span>
        )}
        {required && (
          <span className="text-xs font-medium text-muted-foreground">
            Required
          </span>
        )}
      </div>
      {children}
    </div>
  );
}

function NutrientField({
  id,
  label,
  suffix,
  value,
  onChange,
  placeholder,
  required,
}: {
  id: string;
  label: string;
  suffix: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <Field id={id} label={label} required={required}>
      <div className="relative">
        <Input
          id={id}
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="pr-12"
        />
        <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
          {suffix}
        </span>
      </div>
    </Field>
  );
}

// Rescale a field's displayed value when toggling modes. Empty/invalid as-is.
function convertField(s: string, factor: number): string {
  if (s.trim() === "") return "";
  const n = parseFiniteNumber(s);
  if (n == null) return s;
  return String(roundN(n * factor, 2));
}

function scaledOrNull(s: string, scale: number): number | null {
  if (s.trim() === "") return null;
  const n = parseFiniteNumber(s, { min: 0 });
  return n == null ? null : n * scale;
}
