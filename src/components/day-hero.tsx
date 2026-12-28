// The dashboard's hero: one card, three bands. A tinted app-bar header carries
// the week summary and the day strip; the calorie ring sits in the body; the
// macros run along the foot. Server component — only the ring's
// remaining/consumed toggle is a nested client island.

import { CalendarDays } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { Card } from "@/components/ui/card";
import { MacroCard } from "@/components/macro-card";
import { WeekStrip } from "@/components/week-strip";
import { CalorieRingBlock } from "@/components/calorie-ring-block";
import type { CalorieDisplayMode } from "@/components/calorie-ring";
import { metricColor } from "@/lib/metric-colors";
import { displayWeight, type Units } from "@/lib/bmr";
import { weekStartKeyFor, type WeekSummary as LoadedWeekSummary } from "@/lib/week";
import type { GoalType } from "@/lib/goal";
import type { MacroGoals } from "@/lib/macros";

// The slice of the week the app bar prints, cut from the loader's own type so
// the two can't drift.
export type WeekSummary = Pick<
  LoadedWeekSummary,
  "loggedDays" | "todayLogged" | "balance" | "predictedWeightKg"
>;

export function DayHero({
  activeDayKey,
  todayKey,
  weekStartDay,
  consumed,
  goal,
  tdeeKcal,
  bmrKcal,
  goalType,
  kcalOffset,
  initialMode,
  macros,
  macroGoals,
  weekSummary,
  units,
}: {
  activeDayKey: string;
  todayKey: string;
  weekStartDay: number;
  consumed: number;
  goal: number;
  tdeeKcal?: number;
  bmrKcal?: number;
  goalType: GoalType;
  kcalOffset: number;
  initialMode: CalorieDisplayMode;
  macros: { protein: number; carbs: number; fat: number };
  macroGoals: MacroGoals;
  weekSummary: WeekSummary | null;
  units: Units;
}) {
  return (
    <Card className="gap-0 overflow-hidden rounded-3xl border-border/60 py-0 shadow-card-lg">
      <div className="vivid px-3 pb-3.5 pt-3 dark:border-b dark:border-border sm:px-4">
        <div className="mb-2.5 flex items-center justify-between gap-3 px-1">
          <WeekSummaryLine
            summary={weekSummary}
            units={units}
            pastWeekOf={
              weekStartKeyFor(activeDayKey, weekStartDay) ===
              weekStartKeyFor(todayKey, weekStartDay)
                ? null
                : activeDayKey
            }
          />
          {/* The strip is quick access to this week; the calendar opens the
              full historical view. */}
          <AppLink
            href="/calendar"
            aria-label="Open calendar"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-accent-foreground outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <CalendarDays className="h-4 w-4" />
          </AppLink>
        </div>
        <WeekStrip
          activeDayKey={activeDayKey}
          todayKey={todayKey}
          weekStartDay={weekStartDay}
        />
      </div>

      <div className="px-5 pb-6 pt-4 sm:px-6">
        <CalorieRingBlock
          consumed={consumed}
          goal={goal}
          tdeeKcal={tdeeKcal}
          bmrKcal={bmrKcal}
          goalType={goalType}
          kcalOffset={kcalOffset}
          initialMode={initialMode}
          macros={{
            proteinG: macros.protein,
            carbsG: macros.carbs,
            fatG: macros.fat,
          }}
        />
      </div>

      <div className="grid grid-cols-3 divide-x divide-border/60 border-t border-border/60">
        <div className="px-4 py-4 sm:px-5">
          <MacroCard
            flat
            label="Protein"
            value={Math.round(macros.protein)}
            goal={macroGoals.protein}
            color={metricColor.protein}
          />
        </div>
        <div className="px-4 py-4 sm:px-5">
          <MacroCard
            flat
            label="Carbs"
            value={Math.round(macros.carbs)}
            goal={macroGoals.carbs}
            color={metricColor.carbs}
          />
        </div>
        <div className="px-4 py-4 sm:px-5">
          <MacroCard
            flat
            label="Fat"
            value={Math.round(macros.fat)}
            goal={macroGoals.fat}
            color={metricColor.fat}
          />
        </div>
      </div>
    </Card>
  );
}

// The week's running balance, inline in the app bar. Links to the full /week
// breakdown. The loader already decided what the week is measured against, so
// this prints its number and word, and the ≈ weight only where the reading is
// an energy balance.
function WeekSummaryLine({
  summary,
  units,
  pastWeekOf,
}: {
  summary: WeekSummary | null;
  units: Units;
  /** The day in view when it falls in an earlier week; null for this one. */
  pastWeekOf: string | null;
}) {
  return (
    <AppLink
      href={pastWeekOf ? `/week?w=${pastWeekOf}` : "/week"}
      className="group flex min-w-0 items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
    >
      <span className="shrink-0 text-xs font-medium text-muted-foreground transition-colors group-hover:text-foreground">
        {pastWeekOf ? "That week" : "This week"}
      </span>
      {summary && summary.loggedDays > 0 ? (
        <WeekBalanceLine summary={summary} units={units} />
      ) : (
        <span className="truncate text-xs text-muted-foreground">
          {/* The totals cover finished days, so the first day has none. */}
          {summary?.todayLogged ? "Adds up from tomorrow" : "Nothing logged yet"}
        </span>
      )}
    </AppLink>
  );
}

function WeekBalanceLine({
  summary,
  units,
}: {
  summary: WeekSummary;
  units: Units;
}) {
  const { balance } = summary;
  const weight = displayWeight(Math.abs(summary.predictedWeightKg), units);
  return (
    <span className="truncate text-xs">
      <span className="font-semibold tabular-nums">
        {Math.abs(balance.kcal).toLocaleString()}
      </span>
      <span className="text-muted-foreground"> kcal {balance.word}</span>
      {balance.against === "maintenance" && (
        <span className="tabular-nums text-muted-foreground">
          {" "}
          ≈ {weight.value} {weight.unit}
        </span>
      )}
    </span>
  );
}
