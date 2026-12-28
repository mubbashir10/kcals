"use client";

import { formatShortDateInTz, noonOnDayInTz } from "@/lib/clock";

export type CaloriesPoint = {
  dayKey: string; // "YYYY-MM-DD"
  consumed: number;
  /** Null on a day with nothing logged, which wasn't measured against one. */
  goal: number | null;
};

type Props = {
  /** One per calendar day, oldest first, gaps included. */
  points: CaloriesPoint[];
  timezone: string;
};

// The plot's own units. It's stretched to the card's width, so everything that
// stretching would distort (text, the dash pattern) is kept out of the SVG or
// marked non-scaling.
const W = 800;
const H = 160;

// Daily consumed kcal as thin bars, tinted by whether the day went over its own
// goal, with the latest goal as the reference line. Days with no food are a
// faint tick.
export function CaloriesChart({ points, timezone }: Props) {
  const eaten = points.filter((p) => p.consumed > 0);
  if (eaten.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-2xl border border-dashed border-border/60 bg-card/40 text-xs text-muted-foreground">
        No calories logged yet
      </div>
    );
  }

  const goal = [...points].reverse().find((p) => p.goal != null)?.goal ?? 0;
  const peak = Math.max(goal, ...points.map((p) => p.consumed));
  // A little headroom, rounded to a figure worth printing.
  const yMax = Math.ceil((peak * 1.1) / 100) * 100;
  const yAt = (kcal: number) => H - (kcal / yMax) * H;

  const slotW = W / points.length;
  const barW = Math.min(Math.max(slotW * 0.6, 2), 16);

  const dateFmt = (k: string) => formatShortDateInTz(noonOnDayInTz(timezone, k), timezone);
  const first = dateFmt(points[0].dayKey);
  const last = dateFmt(points[points.length - 1].dayKey);
  const average = Math.round(eaten.reduce((sum, p) => sum + p.consumed, 0) / eaten.length);
  const over = eaten.filter(isOverGoal).length;

  return (
    <div className="rounded-2xl border border-border/60 bg-card p-4 shadow-card">
      <div className="mb-3 flex items-center justify-between text-xs font-medium tabular-nums text-muted-foreground">
        <span>
          {eaten.length} {eaten.length === 1 ? "day" : "days"} logged
        </span>
        {goal > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="w-4 border-t border-dashed border-current" />
            goal {goal.toLocaleString()}
          </span>
        )}
      </div>

      <div className="relative">
        <span className="absolute left-0 top-0 text-[10px] tabular-nums text-muted-foreground">
          {yMax.toLocaleString()}
        </span>
        <svg
          role="img"
          aria-label={`Calories eaten per day, ${first} to ${last}: ${eaten.length} days logged, averaging ${average.toLocaleString()} kcal, ${over} over goal`}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-40 w-full"
        >
          {goal > 0 && (
            <line
              x1={0}
              x2={W}
              y1={yAt(goal)}
              y2={yAt(goal)}
              stroke="currentColor"
              strokeWidth="1"
              strokeDasharray="3 4"
              vectorEffect="non-scaling-stroke"
              className="text-muted-foreground"
            />
          )}

          {points.map((p, i) => {
            const empty = p.consumed <= 0;
            const y = empty ? H - 2 : yAt(p.consumed);
            return (
              <rect
                key={p.dayKey}
                x={slotW * (i + 0.5) - barW / 2}
                y={y}
                width={barW}
                height={H - y}
                className={
                  empty
                    ? "fill-muted-foreground/30"
                    : isOverGoal(p)
                      ? "fill-[var(--destructive)]"
                      : "fill-[var(--primary)]"
                }
              />
            );
          })}
        </svg>
      </div>

      <div className="mt-2 flex justify-between text-[10px] tabular-nums text-muted-foreground">
        <span>{first}</span>
        {points.length > 2 && (
          <span>{dateFmt(points[Math.floor(points.length / 2)].dayKey)}</span>
        )}
        {points.length > 1 && <span>{last}</span>}
      </div>
    </div>
  );
}

function isOverGoal(p: CaloriesPoint): boolean {
  return p.goal != null && p.goal > 0 && p.consumed > p.goal;
}
