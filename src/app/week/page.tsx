import type { Metadata } from "next";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Minus,
  TrendingDown,
  TrendingUp,
} from "lucide-react";

import { AppLink } from "@/components/app-link";
import { EqDayBalance } from "@/components/energy-equation";
import { Card } from "@/components/ui/card";
import { requireProfile } from "@/lib/session";
import { displayWeight, type Units } from "@/lib/bmr";
import { formatShortDateInTz, noonOnDayInTz } from "@/lib/clock";
import {
  goalPaceLabel,
  KCAL_PER_KG,
  weightChangeTone,
  type GoalType,
} from "@/lib/goal";
import { loadWeekSummary, type WeekDay, type WeekSummary } from "@/lib/week";

export const metadata: Metadata = { title: "Week" };
export const dynamic = "force-dynamic";

// Below this the energy-balance prediction is just noise — call it maintenance.
const NOISE_FLOOR_KG = 0.05;
// How close to the goal-pace target still counts as "on track" (±15%).
const ON_TRACK_BAND = 0.15;

type Verdict = {
  direction: "down" | "up" | "flat";
  tone: "good" | "bad" | "neutral";
  text: string;
};

export default async function WeekPage({
  searchParams,
}: {
  searchParams: Promise<{ w?: string }>;
}) {
  const { w } = await searchParams;
  const { userId, profile } = await requireProfile();
  const units = profile.units as Units;

  // loadWeekSummary validates + snaps any week param, so pass it through raw.
  const summary = await loadWeekSummary(
    userId,
    profile,
    typeof w === "string" ? w : null
  );

  const rangeLabel = formatRange(summary.startKey, summary.endKey);

  // The loader decided what the week is measured against; the page only picks
  // its copy by that. Track reads against the goal, the rest as an energy
  // balance → weight.
  const { balance } = summary;
  const onGoal = balance.against === "goal";
  const verdict = onGoal ? goalVerdict(summary) : weightVerdict(summary, units);
  const goalLine = goalComparison(summary, units);

  // The net deficit/surplus expressed as body weight, in the user's unit.
  const netWeight = displayWeight(Math.abs(summary.predictedWeightKg), units);

  return (
    <div className="relative flex flex-1 flex-col">
      <div
        aria-hidden
        className="ambient pointer-events-none absolute inset-x-0 top-0 -z-10 h-[480px]"
      />

      <header className="sticky top-0 z-10 border-b border-border/60 bg-background/70 backdrop-blur-xl">
        <div className="mx-auto flex h-14 w-full max-w-2xl items-center px-6">
          <AppLink
            href="/"
            direction="back"
            aria-label="Back"
            className="inline-flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" />
          </AppLink>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <div className="mb-8 flex items-center gap-0.5 rounded-full bg-primary/10 py-0.5 pl-0.5 pr-1 text-primary w-fit">
          <AppLink
            href={`/week?w=${summary.prevStartKey}`}
            direction="back"
            aria-label="Previous week"
            className="inline-flex h-7 w-7 items-center justify-center rounded-full outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            <ChevronLeft className="h-4 w-4" />
          </AppLink>
          <h1 className="px-1.5 text-sm font-semibold tracking-tight tabular-nums">
            {rangeLabel}
          </h1>
          {summary.canGoNext ? (
            <AppLink
              href={`/week?w=${summary.nextStartKey}`}
              direction="forward"
              aria-label="Next week"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full outline-none transition-colors hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring/40"
            >
              <ChevronRight className="h-4 w-4" />
            </AppLink>
          ) : (
            <span
              aria-hidden
              className="inline-flex h-7 w-7 items-center justify-center text-primary/25"
            >
              <ChevronRight className="h-4 w-4" />
            </span>
          )}
        </div>

        {/* Hero — the week's balance + its verdict */}
        <section>
          <h2 className="text-xs font-medium text-muted-foreground">
            {onGoal ? "Against your goal" : "Net energy balance"}
          </h2>
          {summary.loggedDays === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {summary.todayLogged
                ? "Today counts once it's over. Your balance starts tomorrow."
                : "Nothing logged this week yet. Log a day to see your balance."}
            </p>
          ) : (
            <>
              <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <div className="font-heading text-5xl font-semibold leading-none tabular-nums tracking-tight">
                  {Math.abs(balance.kcal).toLocaleString()}
                </div>
                <span className="text-base font-normal text-muted-foreground">
                  kcal {balance.word}
                </span>
                {!onGoal && (
                  <span className="text-base font-normal text-muted-foreground tabular-nums">
                    ≈{" "}
                    <span className="font-medium text-foreground/80">
                      {netWeight.value} {netWeight.unit}
                    </span>
                  </span>
                )}
              </div>
              <div className="mt-3 flex items-center gap-2">
                <VerdictIcon verdict={verdict} />
                <p className="text-sm text-foreground/90">{verdict.text}</p>
              </div>
              {goalLine && (
                <p className="mt-1 text-xs text-muted-foreground">{goalLine}</p>
              )}
            </>
          )}
        </section>

        {/* The week's totals as the same equation each day prints. */}
        {summary.loggedDays > 0 && (
          <div className="mt-6 flex flex-wrap items-center gap-x-2.5 gap-y-1.5 rounded-2xl bg-muted/40 px-4 py-3 text-[13px]">
            <EqDayBalance
              bmr={summary.bmrKcal}
              burned={summary.burnedKcal - summary.bmrKcal}
              eaten={summary.consumedKcal}
              goal={summary.goalKcal}
              goalType={summary.goalType}
            />
          </div>
        )}
        <p className="mt-3 px-1 text-[11px] text-muted-foreground">
          Based on{" "}
          <span className="font-medium text-foreground/80">
            {summary.loggedDays} of 7 days
          </span>{" "}
          you logged
          {onGoal
            ? ", each against that day's goal. Unlogged days are left out."
            : ". Unlogged days are assumed at maintenance and left out of the balance."}
          {summary.todayLogged && " Today is left out until it ends."}
        </p>

        {/* Daily breakdown */}
        <section className="mt-8">
          <h2 className="mb-3 px-1 text-xs text-muted-foreground">
            Daily breakdown
          </h2>
          <Card className="divide-y divide-border/60 overflow-hidden rounded-2xl border-border/60 p-0 shadow-none">
            {summary.days.map((d) => (
              <DayRow key={d.dayKey} day={d} goalType={summary.goalType} />
            ))}
          </Card>
        </section>
      </main>
    </div>
  );
}

function DayRow({ day, goalType }: { day: WeekDay; goalType: GoalType }) {
  const { weekday, date } = formatDayParts(day.dayKey);

  const inner = (
    <div className="px-5 py-3.5">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="w-9 shrink-0 text-sm font-semibold tracking-tight">
            {weekday}
          </span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {date}
          </span>
          {day.isToday && (
            <span className="rounded-full bg-foreground/10 px-1.5 py-0.5 text-[10px] font-medium text-foreground/70">
              Today
            </span>
          )}
        </div>
        {day.isFuture && (
          <span className="text-[11px] text-muted-foreground">—</span>
        )}
        {!day.isFuture && !day.hasFood && (
          <span className="text-[11px] text-muted-foreground">
            Not logged
          </span>
        )}
      </div>

      {/* The day's own equation, exactly as its page prints it. */}
      {day.hasFood && (
        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px]">
          <EqDayBalance
            bmr={day.bmrKcal}
            burned={day.tdeeKcal - day.bmrKcal}
            eaten={day.consumedKcal}
            goal={day.goalKcal}
            goalType={goalType}
          />
        </div>
      )}
    </div>
  );

  if (day.isFuture) return inner;

  return (
    <AppLink
      href={`/day/${day.dayKey}`}
      className="block outline-none transition-colors hover:bg-accent/40 focus-visible:bg-accent/40"
    >
      {inner}
    </AppLink>
  );
}

const TONE_CLASS = {
  good: "text-success",
  bad: "text-destructive",
  neutral: "text-muted-foreground",
} as const;

function VerdictIcon({ verdict }: { verdict: Verdict }) {
  const Icon = { down: TrendingDown, up: TrendingUp, flat: Minus }[verdict.direction];
  return <Icon aria-hidden className={`h-4 w-4 shrink-0 ${TONE_CLASS[verdict.tone]}`} />;
}

function weightVerdict(s: WeekSummary, units: Units): Verdict {
  if (s.loggedDays === 0) {
    return { direction: "flat", tone: "neutral", text: "No days logged yet." };
  }
  const kg = Math.abs(s.predictedWeightKg);
  if (kg < NOISE_FLOOR_KG) {
    return {
      direction: "flat",
      tone: "neutral",
      text: "Right around maintenance — no real weight change expected.",
    };
  }
  const { value, unit } = displayWeight(kg, units);
  const lost = s.netKcal < 0;
  return {
    direction: lost ? "down" : "up",
    tone: weightChangeTone(s.predictedWeightKg, s.goalType),
    text: `At this balance you'd have ${lost ? "lost" : "gained"} about ${value} ${unit}.`,
  };
}

// Track's verdict: the goal is the user's own number, so the week is simply
// how the logged days landed against it, added up.
function goalVerdict(s: WeekSummary): Verdict {
  const days = `The ${s.loggedDays} day${s.loggedDays === 1 ? "" : "s"} you logged`;
  if (s.remainingKcal === 0) {
    return { direction: "flat", tone: "neutral", text: `${days} land right on your goal.` };
  }
  const under = s.remainingKcal > 0;
  return {
    direction: under ? "down" : "up",
    tone: under ? "good" : "bad",
    text: `${days} add up to ${under ? "under" : "over"} your goal.`,
  };
}

// Optional comparison against the user's loss/gain goal pace.
function goalComparison(s: WeekSummary, units: Units): string | null {
  if ((s.goalType !== "loss" && s.goalType !== "gain") || !s.goalPace) {
    return null;
  }
  if (s.loggedDays === 0) return null;

  const targetKg = Math.abs(s.targetNetKcal) / KCAL_PER_KG;
  // The breastfeeding minimum can lift the target all the way to maintenance,
  // and then there's no pace to compare with.
  if (targetKg < NOISE_FLOOR_KG) return null;
  const { value, unit } = displayWeight(targetKg, units);
  const paceLabel = goalPaceLabel(s.goalPace).toLowerCase();

  // How does actual net compare to the target net? Same sign expected.
  const diff = s.netKcal - s.targetNetKcal; // for loss, more-negative actual = ahead
  const ahead = s.goalType === "loss" ? diff < 0 : diff > 0;
  const close = Math.abs(diff) < ON_TRACK_BAND * Math.abs(s.targetNetKcal);

  const base = `Your ${paceLabel} ${s.goalType} pace targets ~${value} ${unit} over these ${s.loggedDays} day${s.loggedDays === 1 ? "" : "s"}`;
  if (close) return `${base} — you're on track.`;
  return `${base} — you're ${ahead ? "ahead of" : "behind"} pace.`;
}

// "May 25 – 31" or "May 28 – Jun 3".
function formatRange(startKey: string, endKey: string): string {
  const start = noonUTC(startKey);
  const end = noonUTC(endKey);
  const from = formatShortDateInTz(start, "UTC");
  return start.getUTCMonth() === end.getUTCMonth()
    ? `${from} – ${end.getUTCDate()}`
    : `${from} – ${formatShortDateInTz(end, "UTC")}`;
}

function formatDayParts(dayKey: string): { weekday: string; date: string } {
  const d = noonUTC(dayKey);
  return {
    weekday: d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" }),
    date: formatShortDateInTz(d, "UTC"),
  };
}

// A day key is already a calendar date, so it's formatted in UTC throughout.
const noonUTC = (dayKey: string) => noonOnDayInTz("UTC", dayKey);
