import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ArrowLeft, Flame } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { StatFigure } from "@/components/stat-figure";
import { metricColor } from "@/lib/metric-colors";
import { CaloriesChart, type CaloriesPoint } from "@/components/calories-chart";
import { CaloriesHistory } from "@/components/calories-history";
import { CaloriesImportExport } from "@/components/calories-import-export";
import { loadDailyHistory } from "@/lib/daily-history";
import { dayKeyInTz, shiftDayKey } from "@/lib/clock";
import { requireUserId } from "@/lib/session";

export const metadata: Metadata = { title: "Calories & macros" };
export const dynamic = "force-dynamic";

const CHART_DAYS = 90;

export default async function CaloriesPage() {
  const userId = await requireUserId();
  const now = new Date();
  const data = await loadDailyHistory(userId, 365, now);
  if (!data) redirect("/setup");

  const { tz, entries } = data;
  const todayKey = dayKeyInTz(tz, now);

  // Days with at least one logged food — drives the "current" hero and the
  // averages, which a day nobody logged would otherwise drag down.
  const eaten = entries.filter((e) => e.hasFood);
  const todayEntry = entries.find((e) => e.dayKey === todayKey) ?? null;
  const latestEaten = eaten[0] ?? null;
  const hero = todayEntry?.hasFood ? todayEntry : latestEaten;

  // The calendar days before today, not the last N logged ones: someone back
  // from a month off would otherwise read last month as this week. Today isn't
  // over, so it isn't averaged in.
  const finished = eaten.filter((e) => e.dayKey < todayKey);
  const avgOfLast = (days: number) => {
    const from = shiftDayKey(todayKey, -days);
    return avgConsumed(finished.filter((e) => e.dayKey >= from));
  };

  const chartPoints = lastDays(entries, todayKey, CHART_DAYS);

  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden
        className="ambient pointer-events-none absolute inset-x-0 top-0 -z-10 h-[480px]"
      />

      <header className="sticky top-0 z-10 border-b border-border/60 bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center gap-3 px-6">
          <AppLink
            href="/"
            direction="back"
            aria-label="Back"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </AppLink>
          <h1 className="text-sm font-semibold tracking-tight">
            Calories & macros
          </h1>
          <div className="ml-auto">
            <CaloriesImportExport />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <div className="mb-2">
          <h2 className="text-xs font-medium text-muted-foreground">
            {todayEntry?.hasFood
              ? "Today"
              : hero
                ? "Latest"
                : "Today"}
          </h2>
          <div className="mt-1 flex items-baseline gap-3">
            <StatFigure
              size="5xl"
              value={hero ? Math.round(hero.consumed.kcal).toLocaleString() : "—"}
              unit={hero ? "kcal" : undefined}
            />
          </div>
          {hero && (
            <p className="mt-2 text-xs text-muted-foreground tabular-nums">
              of {hero.calorieGoal.toLocaleString()} goal
              {formatDeltaHint(hero.consumed.kcal, hero.calorieGoal)}
            </p>
          )}
        </div>

        {/* Averages */}
        <div className="mt-6 grid grid-cols-3 gap-3">
          <AverageCard label="7-day avg" avg={avgOfLast(7)} />
          <AverageCard label="30-day avg" avg={avgOfLast(30)} />
          <AverageCard label="1-year avg" avg={avgOfLast(365)} />
        </div>

        {/* Chart */}
        <section className="mt-8">
          <h2 className="mb-3 px-1 text-xs text-muted-foreground">
            Trend
          </h2>
          <CaloriesChart points={chartPoints} timezone={tz} />
        </section>

        {/* History */}
        <section className="mt-8">
          <div className="mb-3 flex items-baseline justify-between px-1">
            <h2 className="text-xs text-muted-foreground">
              History
            </h2>
            <span className="text-[10px] tabular-nums text-muted-foreground">
              {entries.length} {entries.length === 1 ? "day" : "days"}
            </span>
          </div>
          <CaloriesHistory entries={entries} timezone={tz} />
        </section>
      </main>
    </div>
  );
}

// One chart point per calendar day up to today, so a gap in logging shows as a
// gap. Starts at the first logged day when that's more recent.
function lastDays(
  entries: { dayKey: string; consumed: { kcal: number }; calorieGoal: number; hasFood: boolean }[],
  todayKey: string,
  days: number
): CaloriesPoint[] {
  const byDay = new Map(entries.filter((e) => e.hasFood).map((e) => [e.dayKey, e]));
  const points: CaloriesPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const dayKey = shiftDayKey(todayKey, -i);
    const entry = byDay.get(dayKey);
    if (!entry && points.length === 0) continue;
    points.push({
      dayKey,
      consumed: entry?.consumed.kcal ?? 0,
      goal: entry?.calorieGoal ?? null,
    });
  }
  return points;
}

function avgConsumed(
  entries: { consumed: { kcal: number } }[]
): number | null {
  if (entries.length === 0) return null;
  const total = entries.reduce((acc, e) => acc + e.consumed.kcal, 0);
  return total / entries.length;
}

function formatDeltaHint(consumed: number, goal: number): string {
  if (goal <= 0) return "";
  const delta = Math.round(consumed - goal);
  if (Math.abs(delta) < 1) return " · on target";
  return delta > 0
    ? ` · +${delta.toLocaleString()} over`
    : ` · ${Math.abs(delta).toLocaleString()} under`;
}

function AverageCard({
  label,
  avg,
}: {
  label: string;
  avg: number | null;
}) {
  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
      <div className="text-xs font-medium text-muted-foreground">
        {label}
      </div>
      <div className="mt-2 flex items-baseline gap-1">
        {avg == null ? (
          <span className="text-base text-muted-foreground">—</span>
        ) : (
          <>
            <Flame className="h-3 w-3" style={{ color: metricColor.energy }} />
            <span className="text-base font-semibold tabular-nums tracking-tight">
              {Math.round(avg).toLocaleString()}
              <span className="ml-0.5 text-xs font-normal text-muted-foreground">
                kcal
              </span>
            </span>
          </>
        )}
      </div>
    </div>
  );
}

