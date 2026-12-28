import { ChevronRight, Infinity as InfinityIcon } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { formatRelativeDateInTz, noonOnDayInTz } from "@/lib/clock";
import type { MacroGoal, MacroGoals } from "@/lib/macros";
import { metricColor } from "@/lib/metric-colors";

export type CaloriesHistoryEntry = {
  dayKey: string;
  consumed: { kcal: number; protein: number; carbs: number; fat: number };
  calorieGoal: number;
  macroGoals: MacroGoals;
};

export function CaloriesHistory({
  entries,
  timezone,
}: {
  entries: CaloriesHistoryEntry[];
  timezone: string;
}) {
  if (entries.length === 0) {
    return (
      <Card className="rounded-2xl border-dashed border-border/60 bg-card/40 px-6 py-10 text-center shadow-none">
        <p className="text-sm text-muted-foreground">No daily totals yet.</p>
      </Card>
    );
  }

  return (
    <Card className="overflow-hidden rounded-2xl border-border/60 p-0 shadow-card">
      <ul className="divide-y divide-border/60">
        {entries.map((entry) => (
          <CaloriesHistoryRow
            key={entry.dayKey}
            entry={entry}
            timezone={timezone}
          />
        ))}
      </ul>
    </Card>
  );
}

function CaloriesHistoryRow({
  entry,
  timezone,
}: {
  entry: CaloriesHistoryEntry;
  timezone: string;
}) {
  const consumed = Math.round(entry.consumed.kcal);
  const goal = entry.calorieGoal;
  const delta = consumed - goal;
  const overGoal = delta > 0;
  const empty = consumed === 0;

  const dateStr = formatRelativeDateInTz(noonOnDayInTz(timezone, entry.dayKey), timezone);

  return (
    <li>
      <AppLink
        href={`/day/${entry.dayKey}`}
        prefetch={false} // one per listed day
        className="group flex items-center justify-between gap-3 px-5 py-3 transition-colors hover:bg-accent/40"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">{dateStr}</span>
          </div>
          <div className="mt-1 flex items-center gap-3 text-[11px] tabular-nums text-muted-foreground">
            <Macro
              label="P"
              accent={metricColor.protein}
              value={Math.round(entry.consumed.protein)}
              goal={entry.macroGoals.protein}
            />
            <Macro
              label="C"
              accent={metricColor.carbs}
              value={Math.round(entry.consumed.carbs)}
              goal={entry.macroGoals.carbs}
            />
            <Macro
              label="F"
              accent={metricColor.fat}
              value={Math.round(entry.consumed.fat)}
              goal={entry.macroGoals.fat}
            />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="text-right">
            <div className="text-sm font-semibold tabular-nums">
              {empty ? (
                <span className="text-muted-foreground">—</span>
              ) : (
                <>
                  {consumed.toLocaleString()}
                  <span className="ml-1 text-xs font-normal text-muted-foreground">
                    / {goal.toLocaleString()}
                  </span>
                </>
              )}
            </div>
            {!empty && Math.abs(delta) >= 1 && (
              <div
                className={cn(
                  "text-[10px] font-medium tabular-nums",
                  overGoal ? "text-destructive" : "text-success"
                )}
              >
                {overGoal ? "+" : "−"}
                {Math.abs(delta).toLocaleString()} kcal
              </div>
            )}
          </div>
          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground/40 transition-colors group-hover:text-muted-foreground" />
        </div>
      </AppLink>
    </li>
  );
}

function Macro({
  label,
  accent,
  value,
  goal,
}: {
  label: string;
  accent: string;
  value: number;
  goal: MacroGoal;
}) {
  const tracked = goal.kind !== "off";
  return (
    <span className="inline-flex items-center gap-1">
      <span
        className="h-1 w-1 shrink-0 rounded-full"
        style={{ backgroundColor: accent }}
        aria-hidden
      />
      <span className="font-medium">{label}</span>
      <span className="font-semibold text-foreground/80">{value}</span>
      {tracked ? (
        <span className="text-muted-foreground">/{goal.g}</span>
      ) : (
        <span className="inline-flex items-center text-muted-foreground">
          /<InfinityIcon className="ml-0.5 h-2.5 w-2.5" aria-label="not tracked" />
        </span>
      )}
    </span>
  );
}
