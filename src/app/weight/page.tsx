import type { Metadata } from "next";
import { ArrowLeft, TrendingDown, TrendingUp, Minus } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { StatFigure } from "@/components/stat-figure";
import { db } from "@/lib/db";
import { requireProfile } from "@/lib/session";
import { displayWeight, formatWeightDelta, type Units } from "@/lib/bmr";
import { dayKeyInTz, formatShortDateInTz, shiftDayKey } from "@/lib/clock";
import { loadDailyHistory } from "@/lib/daily-history";
import { resolveGoal } from "@/lib/day-energy";
import { weightChangeTone, type GoalType } from "@/lib/goal";
import { weightDelta7dKg } from "@/lib/weight";
import {
  dailyWeights,
  expectedSeries,
  trendSeries,
} from "@/lib/weight-trend";
import { WeightChart } from "@/components/weight-chart";
import {
  WeightHistory,
  type WeightHistoryEntry,
} from "@/components/weight-history";

export const metadata: Metadata = { title: "Weight" };
export const dynamic = "force-dynamic";

const HISTORY_DAYS = 365;

export default async function WeightPage() {
  const { userId, profile } = await requireProfile();
  const units = profile.units as Units;
  const tz = profile.timezone || "UTC";

  const now = new Date();
  const todayKey = dayKeyInTz(tz, now);
  const { goalType } = resolveGoal(profile);

  // Independent — run together. loadDailyHistory (used only for the expected
  // line) parallelizes its own queries internally.
  const [logs, history] = await Promise.all([
    db.weightLog.findMany({
      where: { userId },
      orderBy: { loggedAt: "desc" },
    }),
    loadDailyHistory(userId, HISTORY_DAYS, now),
  ]);

  const latest = logs[0] ?? null;
  const current = latest && displayWeight(latest.weightKg, units);

  // Deltas vs N days ago — find the closest log on/before that date.
  function deltaSince(daysAgo: number): number | null {
    const cutoff = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
    return weightDelta7dKg(latest, logs.find((l) => l.loggedAt <= cutoff) ?? null);
  }

  const delta7d = deltaSince(7);
  const delta30d = deltaSince(30);
  const deltaAll =
    latest && logs.length > 1
      ? latest.weightKg - logs[logs.length - 1].weightKg
      : null;

  // Oldest→newest for all the series math.
  const ascLogs = logs.slice().reverse();

  // Scale: every raw weigh-in. Trend: EWMA over one value per day.
  const scalePoints = ascLogs.map((l) => ({
    date: l.loggedAt.toISOString(),
    weightKg: l.weightKg,
  }));
  const daily = dailyWeights(
    ascLogs.map((l) => ({
      dayKey: dayKeyInTz(tz, l.loggedAt),
      weightKg: l.weightKg,
    }))
  );
  const trendPoints = trendSeries(daily, tz);

  // Expected: project from a weigh-in using each logged day's energy balance
  // (consumed − maintenance). Anchor at the earliest weigh-in that falls
  // INSIDE the history window — anchoring older would drop the energy balance
  // of the days before the window and skew the whole projection's baseline.
  const historyStartKey = shiftDayKey(todayKey, -HISTORY_DAYS);
  const anchor = daily.find((d) => d.dayKey >= historyStartKey) ?? null;
  const expectedPoints =
    anchor && history
      ? expectedSeries({
          anchorDayKey: anchor.dayKey,
          anchorWeightKg: anchor.weightKg,
          tz,
          // Not today: a morning's food against a whole day's burn would dip
          // the line every day until dinner.
          netByDay: history.entries
            .filter((e) => e.hasFood && e.dayKey < todayKey)
            .map((e) => ({
              dayKey: e.dayKey,
              netKcal: e.consumed.kcal - e.tdeeKcal,
            })),
        })
      : [];

  const historyEntries: WeightHistoryEntry[] = logs.map((l) => ({
    id: l.id,
    weightKg: l.weightKg,
    loggedAt: l.loggedAt.toISOString(),
  }));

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
          <h1 className="text-sm font-semibold tracking-tight">Weight</h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <div className="mb-2">
          <h2 className="text-xs font-medium text-muted-foreground">
            Current
          </h2>
          <div className="mt-1 flex items-baseline gap-3">
            <StatFigure
              size="5xl"
              value={current?.value ?? "—"}
              unit={current?.unit}
            />
          </div>
          {latest && (
            <p className="mt-2 text-xs text-muted-foreground">
              Last logged {formatTimeAgo(latest.loggedAt.toISOString(), tz)}
            </p>
          )}
        </div>

        {/* Deltas */}
        <div className="mt-6 grid grid-cols-3 gap-3">
          <DeltaCard label="7-day" deltaKg={delta7d} units={units} goalType={goalType} />
          <DeltaCard label="30-day" deltaKg={delta30d} units={units} goalType={goalType} />
          <DeltaCard label="All time" deltaKg={deltaAll} units={units} goalType={goalType} />
        </div>

        {/* Chart */}
        <section className="mt-8">
          <h2 className="mb-3 px-1 text-xs text-muted-foreground">
            Trend
          </h2>
          <WeightChart
            scale={scalePoints}
            trend={trendPoints}
            expected={expectedPoints}
            units={units}
            timezone={tz}
          />
          {expectedPoints.length > 1 && (
            <p className="mt-2 px-1 text-[11px] leading-relaxed text-muted-foreground">
              <span className="font-medium text-foreground/70">Expected</span>{" "}
              projects your logged calories against estimated maintenance
              (7700 kcal/kg). It assumes every day is logged and that the
              estimates are right — treat it as a directional guide, not a
              second scale.
            </p>
          )}
        </section>

        {/* History */}
        <section className="mt-8">
          <div className="mb-3 flex items-baseline justify-between px-1">
            <h2 className="text-xs text-muted-foreground">
              History
            </h2>
            <span className="text-[10px] tabular-nums text-muted-foreground">
              {logs.length} {logs.length === 1 ? "entry" : "entries"}
            </span>
          </div>
          <WeightHistory entries={historyEntries} units={units} timezone={tz} />
        </section>
      </main>
    </div>
  );
}

const TONE_CLASS = {
  good: "text-success",
  bad: "text-destructive",
  neutral: "text-muted-foreground",
} as const;

function DeltaCard({
  label,
  deltaKg,
  units,
  goalType,
}: {
  label: string;
  deltaKg: number | null;
  units: Units;
  goalType: GoalType;
}) {
  const delta = deltaKg == null ? null : formatWeightDelta(deltaKg, units);
  const tone =
    deltaKg == null || delta?.direction === "flat"
      ? "neutral"
      : weightChangeTone(deltaKg, goalType);

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-sm">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className={`mt-2 flex items-center gap-1.5 ${TONE_CLASS[tone]}`}>
        {delta == null ? (
          <span className="text-base">—</span>
        ) : (
          <>
            {delta.direction === "down" && <TrendingDown aria-hidden className="h-3.5 w-3.5" />}
            {delta.direction === "up" && <TrendingUp aria-hidden className="h-3.5 w-3.5" />}
            {delta.direction === "flat" && <Minus aria-hidden className="h-3.5 w-3.5" />}
            <span className="text-base font-semibold tabular-nums tracking-tight">
              {delta.signed}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

function formatTimeAgo(iso: string, tz: string) {
  const date = new Date(iso);
  const minutes = Math.floor((Date.now() - date.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return formatShortDateInTz(date, tz);
}

