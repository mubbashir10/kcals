import type { Metadata } from "next";
import { headers } from "next/headers";
import { ArrowLeft } from "lucide-react";

import { AppLink } from "@/components/app-link";
import { Card } from "@/components/ui/card";
import { requireProfile } from "@/lib/session";
import type { Units } from "@/lib/bmr";
import { formatRelativeDateInTz } from "@/lib/clock";
import { db } from "@/lib/db";
import { ensureMcpHandle } from "@/lib/mcp/handle";
import { mcpResourceUrl } from "@/lib/oauth";
import { getRequestOrigin } from "@/lib/site";
import { AssistantSettings } from "@/components/assistant-settings";
import { parseWidgetStates } from "@/lib/widget-order";
import { ThemeSettings } from "@/components/theme-settings";
import { UnitsSettings } from "@/components/units-settings";
import { WeekStartSettings } from "@/components/week-start-settings";
import { WidgetsSettings } from "@/components/widgets-settings";
import { DefaultMealsSettings } from "@/components/default-meals-settings";
import { HealthConnectSettings } from "@/components/health-connect-settings";
import { ShareWeightSettings } from "@/components/share-weight-settings";
import { FoodMemorySettings } from "@/components/food-memory-settings";
import { VersionBadge } from "@/components/version-badge";
import { listDefaultMeals } from "@/app/actions/default-meals";

export const metadata: Metadata = { title: "Settings" };

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const { userId, profile } = await requireProfile();
  const [defaultMeals, grants, memories, mcpHandle, requestHeaders] = await Promise.all([
    listDefaultMeals(),
    db.oAuthGrant.findMany({
      where: { userId, refreshExpiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: "desc" },
      select: { id: true, clientName: true, lastUsedAt: true },
    }),
    db.foodMemory.findMany({
      where: { userId },
      orderBy: { updatedAt: "desc" },
      select: { id: true, phrase: true, name: true, recipe: { select: { name: true } } },
    }),
    ensureMcpHandle(userId),
    headers(),
  ]);
  const tz = profile.timezone || "UTC";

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
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-6 py-8">
        <div className="mb-8">
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Settings</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            How kcals looks, syncs and shares.
          </p>
        </div>

        <section className="mb-8 space-y-3">
          <h2 className="px-1 text-xs font-medium text-muted-foreground">
            Preferences
          </h2>
          <Card className="divide-y divide-border/60 rounded-2xl border-border/60 p-4 shadow-card">
            <ThemeSettings />
            <UnitsSettings initial={profile.units as Units} />
            <WeekStartSettings initial={profile.weekStartDay} />
          </Card>
          <DefaultMealsSettings initial={defaultMeals} />
          <HealthConnectSettings enabled={profile.healthSync} />
          <ShareWeightSettings initial={profile.shareWeight} />
          <FoodMemorySettings
            foods={memories.map((m) => ({
              id: m.id,
              phrase: m.phrase,
              food: m.recipe?.name ?? m.name,
            }))}
          />
          <AssistantSettings
            mcpUrl={mcpResourceUrl(getRequestOrigin(requestHeaders), mcpHandle)}
            connections={grants.map((g) => ({
              id: g.id,
              name: g.clientName,
              lastActive: formatRelativeDateInTz(g.lastUsedAt, tz),
            }))}
          />
        </section>

        <section className="space-y-3">
          <h2 className="px-1 text-xs font-medium text-muted-foreground">
            Widgets
          </h2>
          <WidgetsSettings
            initial={{
              states: parseWidgetStates(profile.widgetStates),
              calorieDisplay: profile.calorieDisplay as
                | "remaining"
                | "consumed",
            }}
          />
        </section>

        <VersionBadge />
      </main>
    </div>
  );
}
