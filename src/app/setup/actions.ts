"use server";

import { redirect } from "next/navigation";

import { db } from "@/lib/db";
import { requireUserId } from "@/lib/session";
import { revalidateDiary } from "@/lib/revalidate";
import {
  BODY_FAT_MAX_PCT,
  BODY_FAT_MIN_PCT,
  HEIGHT_MAX_CM,
  HEIGHT_MIN_CM,
  WEIGHT_MAX_KG,
  WEIGHT_MIN_KG,
  isSex,
  isUnits,
  type Sex,
  type Units,
} from "@/lib/bmr";
import { isTimeZone } from "@/lib/clock";
import {
  isLactationBasis,
  isLactationStage,
  isLactationStatus,
} from "@/lib/lactation";
import { round1, roundN } from "@/lib/utils";

// Profile setup covers body data, timezone, and activity. Macros and
// goal type/pace fall back to schema defaults; both are editable in
// /settings after onboarding.
export type SaveProfileInput = {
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
};

// The setup form's bounds for each field a partial edit may touch. Height and
// body fat are the only fractional ones; age and height can't be cleared.
const PATCH_BOUNDS = {
  age: [13, 120],
  heightCm: [HEIGHT_MIN_CM, HEIGHT_MAX_CM],
  bodyFatPct: [BODY_FAT_MIN_PCT, BODY_FAT_MAX_PCT],
  stepsPerDay: [0, 100000],
  liftingSessionsPerWeek: [0, 21],
  liftingMinutesPerSession: [1, 300],
  cardioSessionsPerWeek: [0, 21],
  cardioMinutesPerSession: [1, 300],
  activeKcalOverride: [0, 4000],
} as const;
const FRACTIONAL = new Set(["heightCm", "bodyFatPct"]);
const REQUIRED = new Set(["age", "heightCm"]);

/**
 * One bounded field, validated and at storage precision. Every profile write
 * goes through here: server actions are public endpoints, so a value the form
 * could never produce still has to be refused.
 */
function boundedField(
  key: keyof typeof PATCH_BOUNDS,
  value: unknown
): number | null {
  if (value === null) {
    if (REQUIRED.has(key)) throw new Error(`${key} can't be cleared`);
    return null;
  }
  const [min, max] = PATCH_BOUNDS[key];
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    value < min ||
    value > max
  ) {
    throw new Error(`${key} must be ${min}–${max}`);
  }
  return FRACTIONAL.has(key) ? round1(value) : Math.round(value);
}

export async function saveProfile(input: SaveProfileInput) {
  const userId = await requireUserId();

  if (!isSex(input.sex)) throw new Error("Invalid sex");
  if (!isUnits(input.units)) throw new Error("Invalid units");
  if (!isTimeZone(input.timezone)) throw new Error("Invalid timezone");
  // Two decimals, like every weigh-in (see storedKg in actions/weight.ts).
  const weightKg =
    typeof input.weightKg === "number" ? roundN(input.weightKg, 2) : NaN;
  if (!(weightKg >= WEIGHT_MIN_KG && weightKg <= WEIGHT_MAX_KG)) {
    throw new Error("Invalid weight");
  }

  // Lactation only means anything for a female profile, and the settings card
  // that would clear it is hidden for everyone else.
  const status =
    input.sex === "female" && isLactationStatus(input.lactationStatus)
      ? input.lactationStatus
      : "none";

  // Named one by one, never spread: Prisma accepts nested writes, so a spread
  // of client input could reach through `user` into anybody's rows.
  const data = {
    sex: input.sex,
    age: boundedField("age", input.age)!,
    heightCm: boundedField("heightCm", input.heightCm)!,
    weightKg,
    bodyFatPct: boundedField("bodyFatPct", input.bodyFatPct),
    units: input.units,
    timezone: input.timezone,
    stepsPerDay: boundedField("stepsPerDay", input.stepsPerDay),
    liftingSessionsPerWeek: boundedField(
      "liftingSessionsPerWeek",
      input.liftingSessionsPerWeek
    ),
    liftingMinutesPerSession: boundedField(
      "liftingMinutesPerSession",
      input.liftingMinutesPerSession
    ),
    cardioSessionsPerWeek: boundedField(
      "cardioSessionsPerWeek",
      input.cardioSessionsPerWeek
    ),
    cardioMinutesPerSession: boundedField(
      "cardioMinutesPerSession",
      input.cardioMinutesPerSession
    ),
    activeKcalOverride: boundedField(
      "activeKcalOverride",
      input.activeKcalOverride
    ),
    lactationStatus: status,
    lactationStage:
      status === "none"
        ? null
        : isLactationStage(input.lactationStage)
          ? input.lactationStage
          : "0-6mo",
    lactationBasis:
      status !== "none" && isLactationBasis(input.lactationBasis)
        ? input.lactationBasis
        : "maintain",
  };

  // The profile's weight and the weigh-in history describe the same thing, so
  // a weight changed here is a weigh-in too.
  const latest = await db.weightLog.findFirst({
    where: { userId },
    orderBy: { loggedAt: "desc" },
    select: { weightKg: true },
  });
  const current =
    latest ??
    (await db.profile.findUnique({
      where: { userId },
      select: { weightKg: true },
    }));
  const weightChanged =
    !current || roundN(current.weightKg, 2) !== weightKg;

  await db.$transaction([
    db.profile.upsert({
      where: { userId },
      create: { ...data, userId },
      update: data,
    }),
    ...(weightChanged
      ? [db.weightLog.create({ data: { userId, weightKg } })]
      : []),
  ]);

  revalidateDiary("/weight", "/settings", "/goal");
  redirect("/");
}

type ProfilePatch = { sex?: Sex } & {
  [K in keyof typeof PATCH_BOUNDS]?: number | null;
};

/**
 * Change any subset of the body and typical-day fields without going through
 * the whole setup form — what an assistant does over MCP. Fields left out
 * stay as they are; null clears an optional one.
 */
export async function updateProfile(patch: ProfilePatch) {
  // Built field by field from the known keys: this is a public endpoint, so
  // whatever else the object carries must never reach the row.
  const data: Record<string, unknown> = {};
  if (patch.sex !== undefined) {
    if (!isSex(patch.sex)) throw new Error("Invalid sex");
    data.sex = patch.sex;
    if (patch.sex !== "female") {
      data.lactationStatus = "none";
      data.lactationStage = null;
    }
  }
  for (const key of Object.keys(PATCH_BOUNDS) as (keyof typeof PATCH_BOUNDS)[]) {
    const value = patch[key];
    if (value !== undefined) data[key] = boundedField(key, value);
  }
  if (Object.keys(data).length === 0) return;

  const userId = await requireUserId();
  await db.profile.update({ where: { userId }, data });
  revalidateDiary("/settings", "/goal");
}
