import type { Metadata } from "next";
import { ArrowLeft, ChevronRight, Utensils } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { Card } from "@/components/ui/card";
import { MealCard } from "@/components/meal-card";
import { db } from "@/lib/db";
import {
  dayKeyInTz,
  formatRelativeDateInTz,
  noonOnDayInTz,
  shiftDayKey,
  startOfDayForDayKey,
} from "@/lib/clock";
import { normalizeMealSort } from "@/lib/widget-order";
import { requireProfile } from "@/lib/session";

export const metadata: Metadata = { title: "Food diary" };
export const dynamic = "force-dynamic";

// How far back to show: a month, then a month more per "Show older". Each meal
// card carries its own menus and dialogs, so six months at once was thousands
// of components to start up on a phone.
const STEP_DAYS = 30;
const MAX_DAYS = 180;

export default async function DiaryPage({
  searchParams,
}: {
  searchParams: Promise<{ days?: string }>;
}) {
  const asked = Number((await searchParams).days);
  const days =
    Number.isInteger(asked) && asked >= STEP_DAYS ? Math.min(asked, MAX_DAYS) : STEP_DAYS;

  const { userId, profile } = await requireProfile();
  const tz = profile.timezone || "UTC";
  // Whole days only, or the oldest one would show just its evening.
  const since = startOfDayForDayKey(tz, shiftDayKey(dayKeyInTz(tz), -days));

  const meals = await db.meal.findMany({
    where: { userId, loggedAt: { gte: since } },
    orderBy: { loggedAt: normalizeMealSort(profile.mealSortDir) },
    include: { foods: { orderBy: { loggedAt: "asc" } } },
  });

  // Group meals by the user-tz day they were logged in.
  type DayGroup = {
    dayKey: string;
    meals: typeof meals;
    kcal: number;
    foodCount: number;
  };
  const byDay = new Map<string, DayGroup>();
  for (const meal of meals) {
    const key = dayKeyInTz(tz, meal.loggedAt);
    const existing =
      byDay.get(key) ?? { dayKey: key, meals: [], kcal: 0, foodCount: 0 };
    existing.meals.push(meal);
    existing.kcal += meal.foods.reduce((acc, f) => acc + f.kcal, 0);
    existing.foodCount += meal.foods.length;
    byDay.set(key, existing);
  }

  const dayGroups = Array.from(byDay.values()).sort((a, b) =>
    b.dayKey.localeCompare(a.dayKey)
  );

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
            Food diary
          </h1>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        {dayGroups.length === 0 ? (
          <Card className="rounded-2xl border-dashed border-border/60 bg-card/40 px-6 py-16 text-center shadow-none">
            <Utensils className="mx-auto h-6 w-6 text-muted-foreground" />
            <p className="mt-4 text-sm text-muted-foreground">
              No meals logged in the last {days} days.
            </p>
          </Card>
        ) : (
          <div className="space-y-10">
            {dayGroups.map((group) => (
              <DaySection key={group.dayKey} group={group} timezone={tz} />
            ))}
          </div>
        )}
        {days < MAX_DAYS && (
          <div className="mt-10 text-center">
            <AppLink
              href={`/diary?days=${days + STEP_DAYS}`}
              direction="none"
              scroll={false}
              prefetch={false}
              className="text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              Show older
            </AppLink>
          </div>
        )}
      </main>
    </div>
  );
}

function DaySection({
  group,
  timezone,
}: {
  group: {
    dayKey: string;
    meals: {
      id: number;
      name: string | null;
      loggedAt: Date;
      foods: {
        id: number;
        name: string;
        brand: string | null;
        grams: number;
        kcal: number;
        proteinG: number;
        carbsG: number;
        fatG: number;
        recipeId: number | null;
      }[];
    }[];
    kcal: number;
    foodCount: number;
  };
  timezone: string;
}) {
  const dateLabel = formatDayHeading(group.dayKey, timezone);

  return (
    <section>
      <div className="mb-3 flex items-baseline justify-between px-1">
        <AppLink
          href={`/day/${group.dayKey}`}
          prefetch={false} // one per listed day
          aria-label={`Open ${dateLabel}`}
          className="group inline-flex items-baseline gap-1.5 rounded outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
        >
          <h2 className="text-sm font-semibold tracking-tight transition-colors group-hover:text-foreground">
            {dateLabel}
          </h2>
          <ChevronRight className="h-3 w-3 self-center text-muted-foreground/40 transition-colors group-hover:text-muted-foreground" />
        </AppLink>
        <span className="text-[11px] tabular-nums text-muted-foreground">
          <span className="font-semibold text-foreground/80">
            {Math.round(group.kcal).toLocaleString()}
          </span>{" "}
          kcal · {group.meals.length}{" "}
          {group.meals.length === 1 ? "meal" : "meals"} · {group.foodCount}{" "}
          {group.foodCount === 1 ? "food" : "foods"}
        </span>
      </div>
      <div className="space-y-3">
        {group.meals.map((meal) => (
          <MealCard key={meal.id} meal={meal} timezone={timezone} />
        ))}
      </div>
    </section>
  );
}

function formatDayHeading(dayKey: string, tz: string): string {
  return formatRelativeDateInTz(noonOnDayInTz(tz, dayKey), tz, { weekday: true });
}

