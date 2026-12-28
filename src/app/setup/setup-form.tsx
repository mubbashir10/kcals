"use client";

import { useState, useTransition } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Activity,
  Baby,
  CalendarDays,
  Dumbbell,
  Flame,
  Footprints,
  HeartPulse,
  Mars,
  Percent,
  Ruler,
  Venus,
  Weight,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  cn,
  isNextRedirectError,
  looseInt,
  parseNumber,
  round1,
} from "@/lib/utils";
import {
  BODY_FAT_MAX_PCT,
  BODY_FAT_MIN_PCT,
  cmToIn,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  inToCm,
  kgToLb,
  lbToKg,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  type Sex,
  type Units,
} from "@/lib/bmr";
import {
  lactationKcal,
  type LactationStatus,
  type LactationStage,
  type LactationBasis,
} from "@/lib/lactation";
import { nudgeMeasurementSync } from "@/lib/native";
import { typicalDayActiveKcal } from "@/lib/tdee";
import { saveProfile } from "./actions";

// Where the typical day's active burn comes from. The two are alternatives,
// not layers: a total replaces the movement estimate rather than adding to it,
// so the form asks which before it asks for numbers.
type ActiveSource = "activity" | "total";

export type InitialProfile = {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  bodyFatPct: number | null;
  units: Units;
  timezone: string;
  stepsPerDay: number | null;
  liftingSessionsPerWeek: number | null;
  liftingMinutesPerSession: number | null;
  cardioSessionsPerWeek: number | null;
  cardioMinutesPerSession: number | null;
  activeKcalOverride: number | null;
  lactationStatus: string;
  lactationStage: string | null;
  lactationBasis: string;
} | null;

// Measurements as this form shows them. Showing rounds, so the exact figure is
// kept beside the text and used whenever the text is still what it rendered:
// opening the form, or switching units and back, never shifts a stored value.
function heightFields(cm: number) {
  const totalIn = Math.round(cmToIn(cm));
  return {
    cm: String(round1(cm)),
    ft: String(Math.floor(totalIn / 12)),
    in: String(totalIn % 12),
  };
}
function weightField(kg: number, units: Units): string {
  return String(round1(units === "metric" ? kg : kgToLb(kg)));
}

function deviceTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function SetupForm({ initial }: { initial: InitialProfile }) {
  const [units, setUnits] = useState<Units>(initial?.units ?? "metric");
  const [sex, setSex] = useState<Sex>(initial?.sex ?? "male");
  const [age, setAge] = useState<string>(
    initial?.age != null ? String(initial.age) : ""
  );

  // store as strings while editing so we don't fight the user mid-type
  const [exactCm, setExactCm] = useState(initial?.heightCm ?? null);
  const [height, setHeight] = useState(() =>
    exactCm == null ? { cm: "", ft: "", in: "" } : heightFields(exactCm)
  );
  const [exactKg, setExactKg] = useState(initial?.weightKg ?? null);
  const [weight, setWeight] = useState(() =>
    exactKg == null ? "" : weightField(exactKg, units)
  );
  const [bodyFat, setBodyFat] = useState<string>(
    initial?.bodyFatPct != null ? String(initial.bodyFatPct) : ""
  );

  const [stepsPerDay, setStepsPerDay] = useState<string>(
    initial?.stepsPerDay != null ? String(initial.stepsPerDay) : ""
  );
  const [liftingPerWeek, setLiftingPerWeek] = useState<string>(
    initial?.liftingSessionsPerWeek != null
      ? String(initial.liftingSessionsPerWeek)
      : ""
  );
  const [liftingMin, setLiftingMin] = useState<string>(
    initial?.liftingMinutesPerSession != null
      ? String(initial.liftingMinutesPerSession)
      : ""
  );
  const [cardioPerWeek, setCardioPerWeek] = useState<string>(
    initial?.cardioSessionsPerWeek != null
      ? String(initial.cardioSessionsPerWeek)
      : ""
  );
  const [cardioMin, setCardioMin] = useState<string>(
    initial?.cardioMinutesPerSession != null
      ? String(initial.cardioMinutesPerSession)
      : ""
  );
  const [activeKcal, setActiveKcal] = useState<string>(
    initial?.activeKcalOverride != null
      ? String(initial.activeKcalOverride)
      : ""
  );
  const [activeSource, setActiveSource] = useState<ActiveSource>(
    initial?.activeKcalOverride != null ? "total" : "activity"
  );

  const [lactationStatus, setLactationStatus] = useState<LactationStatus>(
    (initial?.lactationStatus as LactationStatus) ?? "none"
  );
  const [lactationStage, setLactationStage] = useState<LactationStage>(
    (initial?.lactationStage as LactationStage) ?? "0-6mo"
  );
  const [lactationBasis, setLactationBasis] = useState<LactationBasis>(
    (initial?.lactationBasis as LactationBasis) ?? "maintain"
  );

  const [error, setError] = useState<{ field: string; message: string } | null>(
    null
  );
  const [pending, startTransition] = useTransition();

  // The height on screen in cm, or null if it isn't a height yet.
  function readHeightCm(): number | null {
    if (exactCm != null) {
      const shown = heightFields(exactCm);
      const untouched =
        units === "metric"
          ? height.cm === shown.cm
          : height.ft === shown.ft && height.in === shown.in;
      if (untouched) return exactCm;
    }
    if (units === "metric") return parseNumber(height.cm);
    const ft = parseNumber(height.ft);
    const inches = height.in.trim() === "" ? 0 : parseNumber(height.in);
    if (ft == null || ft < 0 || inches == null || inches < 0 || inches >= 12) {
      return null;
    }
    return inToCm(ft * 12 + inches);
  }

  function readWeightKg(): number | null {
    if (exactKg != null && weight === weightField(exactKg, units)) return exactKg;
    const n = parseNumber(weight);
    if (n == null || n <= 0) return null;
    return units === "metric" ? n : lbToKg(n);
  }

  function onUnitsChange(next: Units) {
    if (next === units) return;
    // Carry what's on screen over to the new units.
    const cm = readHeightCm();
    if (cm != null) {
      setExactCm(cm);
      setHeight(heightFields(cm));
    }
    const kg = readWeightKg();
    if (kg != null) {
      setExactKg(kg);
      setWeight(weightField(kg, next));
    }
    setUnits(next);
  }

  // Say what's wrong and put the user on the field to fix.
  function fail(field: string, message: string) {
    setError({ field, message });
    document.getElementById(field)?.focus();
  }

  function fieldProps(id: string) {
    const invalid = error?.field === id;
    return {
      id,
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? "setup-error" : undefined,
    };
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    const ageNum = looseInt(age, 13, 120);
    if (ageNum == null) {
      fail("age", "Please enter a valid age (13–120).");
      return;
    }

    const cm = readHeightCm();
    if (cm == null || cm < HEIGHT_MIN_CM || cm > HEIGHT_MAX_CM) {
      if (units === "metric") {
        fail("height", "Please enter a valid height (100–250 cm).");
      } else {
        fail(
          "height-ft",
          "Please enter a valid height (3 ft 4 in to 8 ft 2 in, with inches under 12)."
        );
      }
      return;
    }

    const kg = readWeightKg();
    if (kg == null || kg < WEIGHT_MIN_KG || kg > WEIGHT_MAX_KG) {
      fail(
        "weight",
        units === "metric"
          ? "Please enter a valid weight (30–300 kg)."
          : "Please enter a valid weight (67–661 lb)."
      );
      return;
    }

    let bf: number | null = null;
    if (bodyFat.trim() !== "") {
      const bfNum = parseNumber(bodyFat);
      if (
        bfNum == null ||
        bfNum < BODY_FAT_MIN_PCT ||
        bfNum > BODY_FAT_MAX_PCT
      ) {
        fail("bf", "Please enter a valid body-fat % (1–75) or leave it blank.");
        return;
      }
      bf = bfNum;
    }

    function parseIntField(
      field: string,
      value: string,
      min: number,
      max: number,
      label: string
    ): number | null | "INVALID" {
      if (value.trim() === "") return null;
      const n = looseInt(value, min, max);
      if (n == null) {
        fail(
          field,
          `Please enter a valid ${label} (${min}–${max.toLocaleString()}) or leave it blank.`
        );
        return "INVALID";
      }
      return n;
    }

    // The typical day, read from whichever source is on screen. Returns null
    // once a message is set, so the caller just bails.
    function readTypicalDay() {
      if (activeSource === "total") {
        const total = parseIntField("active-kcal", activeKcal, 0, 4000, "active-calorie value");
        if (total === "INVALID") return null;
        // Blank used to mean "fall back to the estimate", which made the
        // choice above a lie. On this side of the toggle the number is the
        // whole answer, so it has to be there.
        if (total == null) {
          fail(
            "active-kcal",
            "Enter your daily active calories, or switch to From activity."
          );
          return null;
        }
        // The movement fields ride along as they are rather than being
        // validated: they're off screen on this side, and an error pointing at
        // a field the user can't see is a dead end. They're kept, not cleared,
        // so a week you've already described survives a spell on your watch's
        // number.
        return {
          activeKcalOverride: total,
          stepsPerDay: looseInt(stepsPerDay, 0, 100000),
          liftingSessionsPerWeek: looseInt(liftingPerWeek, 0, 21),
          liftingMinutesPerSession: looseInt(liftingMin, 1, 300),
          cardioSessionsPerWeek: looseInt(cardioPerWeek, 0, 21),
          cardioMinutesPerSession: looseInt(cardioMin, 1, 300),
        };
      }

      // Every field here is optional, and every one is read.
      const steps = parseIntField("steps", stepsPerDay, 0, 100000, "step count");
      if (steps === "INVALID") return null;

      const lifting = parseIntField("lifting-freq", liftingPerWeek, 0, 21, "session count");
      if (lifting === "INVALID") return null;

      const liftingMinNum = parseIntField(
        "lifting-min",
        liftingMin,
        1,
        300,
        "lifting duration in minutes"
      );
      if (liftingMinNum === "INVALID") return null;

      const cardio = parseIntField("cardio-freq", cardioPerWeek, 0, 21, "cardio session count");
      if (cardio === "INVALID") return null;

      const cardioMinNum = parseIntField(
        "cardio-min",
        cardioMin,
        1,
        300,
        "cardio duration in minutes"
      );
      if (cardioMinNum === "INVALID") return null;

      return {
        activeKcalOverride: null,
        stepsPerDay: steps,
        liftingSessionsPerWeek: lifting,
        liftingMinutesPerSession: liftingMinNum,
        cardioSessionsPerWeek: cardio,
        cardioMinutesPerSession: cardioMinNum,
      };
    }

    const typicalDay = readTypicalDay();
    if (!typicalDay) return;

    startTransition(async () => {
      try {
        await saveProfile({
          sex,
          age: ageNum,
          heightCm: cm,
          weightKg: kg,
          bodyFatPct: bf,
          units,
          // The device's own zone, as TimezoneSync keeps it. The one this page
          // loaded with can be stale after travelling.
          timezone: deviceTimezone(),
          ...typicalDay,
          // Lactation only applies to female profiles; otherwise force "none".
          lactationStatus: sex === "female" ? lactationStatus : "none",
          lactationStage:
            sex === "female" && lactationStatus !== "none"
              ? lactationStage
              : null,
          lactationBasis: sex === "female" ? lactationBasis : "maintain",
        });
      } catch (err) {
        // redirect() throws on success — ignore it, surface real failures.
        if (!isNextRedirectError(err)) {
          setError({
            field: "",
            message: "Couldn't save. Check your connection and try again.",
          });
          return;
        }
        // Saved — if height/body fat actually changed, push them to Health
        // Connect right away. Other profile edits don't need the full pass.
        if (
          !initial ||
          round1(cm) !== round1(initial.heightCm) ||
          bf !== initial.bodyFatPct
        ) {
          nudgeMeasurementSync();
        }
      }
    });
  }

  // What the week on screen works out to, live. Derived with the very function
  // the server uses, so the preview can't promise one number and save another.
  const weightKgLive = readWeightKg();
  const typicalActive =
    weightKgLive == null
      ? null
      : typicalDayActiveKcal({
          weightKg: weightKgLive,
          activeKcalOverride: null,
          stepsPerDay: looseInt(stepsPerDay, 0, 100000),
          liftingSessionsPerWeek: looseInt(liftingPerWeek, 0, 21),
          liftingMinutesPerSession: looseInt(liftingMin, 1, 300),
          cardioSessionsPerWeek: looseInt(cardioPerWeek, 0, 21),
          cardioMinutesPerSession: looseInt(cardioMin, 1, 300),
        });

  return (
    <form onSubmit={onSubmit} className="space-y-8">
      {/* Units */}
      <div className="flex items-center justify-between">
        <FieldLabel>Units</FieldLabel>
        <SegmentedToggle<Units>
          label="Units"
          value={units}
          onChange={onUnitsChange}
          options={[
            { value: "metric", label: "Metric" },
            { value: "imperial", label: "Imperial" },
          ]}
        />
      </div>

      {/* Sex */}
      <div className="space-y-2">
        <FieldLabel>Sex</FieldLabel>
        <SegmentedToggle<Sex>
          label="Sex"
          value={sex}
          onChange={setSex}
          fullWidth
          options={[
            {
              value: "male",
              label: "Male",
              icon: Mars,
              accent: "text-sky-600 dark:text-sky-400",
            },
            {
              value: "female",
              label: "Female",
              icon: Venus,
              accent: "text-rose-600 dark:text-rose-400",
            },
          ]}
        />
      </div>

      {/* Age */}
      <Field label="Age" icon={CalendarDays} htmlFor="age" suffix="years">
        <Input
          {...fieldProps("age")}
          inputMode="numeric"
          pattern="\d*"
          placeholder="28"
          value={age}
          onChange={(e) => setAge(e.target.value)}
          required
        />
      </Field>

      {/* Height */}
      {units === "metric" ? (
        <Field label="Height" icon={Ruler} htmlFor="height" suffix="cm">
          <Input
            {...fieldProps("height")}
            inputMode="decimal"
            placeholder="178"
            value={height.cm}
            onChange={(e) => setHeight({ ...height, cm: e.target.value })}
            required
          />
        </Field>
      ) : (
        <div className="space-y-2">
          <FieldLabel icon={Ruler} htmlFor="height-ft">
            Height
          </FieldLabel>
          <div className="grid grid-cols-2 gap-3">
            <div className="relative">
              <Input
                {...fieldProps("height-ft")}
                inputMode="numeric"
                placeholder="5"
                value={height.ft}
                onChange={(e) => setHeight({ ...height, ft: e.target.value })}
                required
                className="pr-10"
              />
              <Suffix>ft</Suffix>
            </div>
            <div className="relative">
              <Input
                aria-label="Height, inches"
                inputMode="numeric"
                placeholder="10"
                value={height.in}
                onChange={(e) => setHeight({ ...height, in: e.target.value })}
                className="pr-10"
              />
              <Suffix>in</Suffix>
            </div>
          </div>
        </div>
      )}

      {/* Weight */}
      <Field
        label="Weight"
        icon={Weight}
        htmlFor="weight"
        suffix={units === "metric" ? "kg" : "lb"}
      >
        <Input
          {...fieldProps("weight")}
          inputMode="decimal"
          placeholder={units === "metric" ? "72" : "160"}
          value={weight}
          onChange={(e) => setWeight(e.target.value)}
          required
        />
      </Field>

      {/* Body Fat */}
      <Field label="Body fat" icon={Percent} htmlFor="bf" suffix="%" optional>
        <Input
          {...fieldProps("bf")}
          inputMode="decimal"
          placeholder="18"
          value={bodyFat}
          onChange={(e) => setBodyFat(e.target.value)}
        />
      </Field>

      {/* Adds the energy cost of making milk to maintenance. */}
      {sex === "female" && (
        <div className="space-y-5 pt-2">
          <SectionHeader icon={Baby}>Breastfeeding</SectionHeader>

          <div className="space-y-2">
            <FieldLabel>Are you nursing?</FieldLabel>
            <SegmentedToggle<LactationStatus>
              label="Are you nursing?"
              value={lactationStatus}
              onChange={setLactationStatus}
              fullWidth
              options={[
                { value: "none", label: "No" },
                { value: "exclusive", label: "Exclusively" },
                { value: "partial", label: "Partially" },
              ]}
            />
            <p className="text-[11px] text-muted-foreground">
              {lactationStatus === "none"
                ? "Making milk burns extra energy — turn this on and we'll add it to your maintenance calories."
                : lactationStatus === "exclusive"
                ? "Breast milk only — no formula or solids yet."
                : "Combo-feeding (breast + formula/solids) — roughly half the milk, so half the calories."}
            </p>
          </div>

          {lactationStatus !== "none" && (
            <>
              <div className="space-y-2">
                <FieldLabel>Baby&rsquo;s age</FieldLabel>
                <SegmentedToggle<LactationStage>
                  label="Baby’s age"
                  value={lactationStage}
                  onChange={setLactationStage}
                  fullWidth
                  options={[
                    { value: "0-6mo", label: "0–6 mo" },
                    { value: "6-12mo", label: "6–12 mo" },
                    { value: "12mo+", label: "12+ mo" },
                  ]}
                />
                <p className="text-[11px] text-muted-foreground">
                  Milk production — and the calories it costs — tapers as your
                  baby grows and starts solids.
                </p>
              </div>

              <div className="space-y-2">
                <FieldLabel>What&rsquo;s your aim?</FieldLabel>
                <SegmentedToggle<LactationBasis>
                  label="What’s your aim?"
                  value={lactationBasis}
                  onChange={setLactationBasis}
                  fullWidth
                  options={[
                    { value: "maintain", label: "Hold weight" },
                    { value: "iom", label: "Gentle loss" },
                  ]}
                />
                <p className="text-[11px] text-muted-foreground">
                  {lactationBasis === "maintain"
                    ? "Covers the full cost of making milk so your weight stays steady. Pick a Lose goal later if you want a deficit."
                    : "Follows the IOM guideline — assumes you gently use up pregnancy fat stores, so it builds in a small daily deficit (first 6 months)."}
                </p>
              </div>

              <p className="flex items-center gap-2.5 rounded-2xl bg-muted/60 px-4 py-3 text-xs text-muted-foreground">
                <Flame className="h-4 w-4 shrink-0 text-primary" />
                <span>
                  We&rsquo;ll add{" "}
                  <span className="font-semibold text-foreground tabular-nums">
                    +
                    {lactationKcal({
                      sex,
                      lactationStatus,
                      lactationStage,
                      lactationBasis,
                    }).toLocaleString()}{" "}
                    kcal/day
                  </span>{" "}
                  to your maintenance calories.
                </span>
              </p>
            </>
          )}
        </div>
      )}

      {/* Activity — the typical day every day starts on */}
      <div className="space-y-5 pt-2">
        <SectionHeader icon={Activity}>Activity</SectionHeader>
        <p className="-mt-2 text-[11px] text-muted-foreground">
          Your ordinary week. Every day starts here, and a day only moves off it
          when your watch or your own entry says otherwise.
        </p>

        {/* Two ways to answer the same question, so it's a choice rather than
            a field that silently outranks the ones above it. */}
        <div className="space-y-2">
          <FieldLabel>Active burn</FieldLabel>
          <SegmentedToggle<ActiveSource>
            label="Active burn"
            value={activeSource}
            onChange={setActiveSource}
            fullWidth
            options={[
              { value: "activity", label: "From activity" },
              { value: "total", label: "Enter a total" },
            ]}
          />
        </div>

        {activeSource === "activity" ? (
          <>
            <Field
              label="Daily steps"
              icon={Footprints}
              htmlFor="steps"
              suffix="steps"
              optional
            >
              <Input
                {...fieldProps("steps")}
                inputMode="numeric"
                placeholder="8,000"
                value={stepsPerDay}
                onChange={(e) => setStepsPerDay(e.target.value)}
              />
            </Field>

            <SessionGroup
              label="Weight training"
              icon={Dumbbell}
              freqProps={fieldProps("lifting-freq")}
              freqValue={liftingPerWeek}
              onFreqChange={setLiftingPerWeek}
              freqPlaceholder="3"
              durProps={fieldProps("lifting-min")}
              durValue={liftingMin}
              onDurChange={setLiftingMin}
              durPlaceholder="60"
            />

            <SessionGroup
              label="Cardio"
              icon={HeartPulse}
              freqProps={fieldProps("cardio-freq")}
              freqValue={cardioPerWeek}
              onFreqChange={setCardioPerWeek}
              freqPlaceholder="2"
              durProps={fieldProps("cardio-min")}
              durValue={cardioMin}
              onDurChange={setCardioMin}
              durPlaceholder="30"
            />

            <p className="flex items-center gap-2.5 rounded-2xl bg-muted/60 px-4 py-3 text-xs text-muted-foreground">
              <Flame className="h-4 w-4 shrink-0 text-primary" />
              <span>
                {typicalActive == null ? (
                  "Fill in your weight above and we'll work out what this burns."
                ) : typicalActive.kcal === 0 ? (
                  "Nothing to burn yet — add your steps or weekly sessions."
                ) : (
                  <>
                    That&rsquo;s about{" "}
                    <span className="font-semibold text-foreground tabular-nums">
                      {typicalActive.kcal.toLocaleString()} kcal/day
                    </span>{" "}
                    on top of your resting burn.
                  </>
                )}
              </span>
            </p>
          </>
        ) : (
          <>
            <Field
              label="Active calories"
              icon={Flame}
              htmlFor="active-kcal"
              suffix="kcal/day"
            >
              <Input
                {...fieldProps("active-kcal")}
                inputMode="numeric"
                placeholder="450"
                value={activeKcal}
                onChange={(e) => setActiveKcal(e.target.value)}
              />
            </Field>
            <p className="text-[11px] text-muted-foreground">
              The daily average your watch gives you, used as-is — nothing is
              estimated on top of it.
            </p>
          </>
        )}
      </div>

      {error && (
        <p id="setup-error" className="text-sm text-destructive" role="alert">
          {error.message}
        </p>
      )}

      <Button
        type="submit"
        size="lg"
        disabled={pending}
        className="w-full rounded-full shadow-sm"
      >
        {pending ? "Saving…" : initial ? "Save" : "Continue"}
      </Button>
    </form>
  );
}

function SessionGroup({
  label,
  icon,
  freqProps,
  freqValue,
  onFreqChange,
  freqPlaceholder,
  durProps,
  durValue,
  onDurChange,
  durPlaceholder,
}: {
  label: string;
  icon: LucideIcon;
  freqProps: { id: string };
  freqValue: string;
  onFreqChange: (v: string) => void;
  freqPlaceholder: string;
  durProps: { id: string };
  durValue: string;
  onDurChange: (v: string) => void;
  durPlaceholder: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <FieldLabel icon={icon} htmlFor={freqProps.id}>
          {label}
        </FieldLabel>
        <OptionalTag />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="relative">
          <Input
            {...freqProps}
            inputMode="numeric"
            placeholder={freqPlaceholder}
            value={freqValue}
            onChange={(e) => onFreqChange(e.target.value)}
            className="pr-14"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
            × / week
          </span>
        </div>
        <div className="relative">
          <Input
            {...durProps}
            aria-label={`${label}, minutes per session`}
            inputMode="numeric"
            placeholder={durPlaceholder}
            value={durValue}
            onChange={(e) => onDurChange(e.target.value)}
            className="pr-14"
          />
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs font-medium text-muted-foreground">
            min
          </span>
        </div>
      </div>
    </div>
  );
}

/** The caption used above every control on this form. */
function FieldLabel({
  icon: Icon,
  htmlFor,
  children,
}: {
  icon?: LucideIcon;
  htmlFor?: string;
  children: React.ReactNode;
}) {
  return (
    <Label
      htmlFor={htmlFor}
      className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"
    >
      {Icon && <Icon className="h-3.5 w-3.5 text-primary/70" />}
      {children}
    </Label>
  );
}

function OptionalTag() {
  return (
    <span className="text-xs font-medium text-muted-foreground">
      Optional
    </span>
  );
}

/** A titled rule that splits the form into sections. */
function SectionHeader({
  icon: Icon,
  children,
}: {
  icon: LucideIcon;
  children: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
        <Icon className="h-4 w-4 text-primary" />
        {children}
      </span>
      <div className="h-px flex-1 bg-border/60" />
    </div>
  );
}

function Field({
  label,
  icon,
  htmlFor,
  suffix,
  optional,
  children,
}: {
  label: string;
  icon?: LucideIcon;
  htmlFor: string;
  suffix?: string;
  optional?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline justify-between">
        <FieldLabel icon={icon} htmlFor={htmlFor}>
          {label}
        </FieldLabel>
        {optional && <OptionalTag />}
      </div>
      <div className="relative">
        {children}
        {suffix && <Suffix>{suffix}</Suffix>}
      </div>
    </div>
  );
}

function Suffix({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-xs text-muted-foreground">
      {children}
    </span>
  );
}

type ToggleOption<T extends string> = {
  value: T;
  label: string;
  icon?: LucideIcon;
  /** Text/icon colour once this option is selected. Defaults to `text-foreground`. */
  accent?: string;
};

function SegmentedToggle<T extends string>({
  label,
  value,
  onChange,
  options,
  fullWidth,
}: {
  /** Names the group for a screen reader. */
  label: string;
  value: T;
  onChange: (next: T) => void;
  options: ToggleOption<T>[];
  fullWidth?: boolean;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "inline-flex rounded-full bg-muted p-1",
        fullWidth && "w-full"
      )}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const Icon = opt.icon;
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1.5 rounded-full",
              "px-4 py-1.5 text-xs font-medium transition-all",
              active
                ? cn("bg-background shadow-sm", opt.accent ?? "text-foreground")
                : "text-muted-foreground hover:text-foreground"
            )}
          >
            {Icon && <Icon className="h-3.5 w-3.5" />}
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}


