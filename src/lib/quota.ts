// Daily ceilings on what costs money (the AI model) or reaches other people
// (invite emails). Sign-in is open to any Google account, so without these one
// account could run up the bill or send mail in kcals' name all day. Set far
// above what a person would do by hand.
//
// Server-side only.

import { db } from "@/lib/db";

const DAILY_LIMIT = {
  ai: 200,
  invite: 20,
} as const;

export type QuotaKind = keyof typeof DAILY_LIMIT;

/**
 * Count one use and say whether it's allowed. Call it before doing the work.
 * One statement, so parallel requests can't all read the same count.
 */
export async function takeQuota(userId: string, kind: QuotaKind): Promise<boolean> {
  const day = new Date().toISOString().slice(0, 10);
  const [row] = await db.$queryRaw<{ count: number }[]>`
    INSERT INTO "UsageCounter" ("userId", "kind", "day", "count")
    VALUES (${userId}, ${kind}, ${day}, 1)
    ON CONFLICT ("userId", "kind") DO UPDATE SET
      "count" = CASE WHEN "UsageCounter"."day" = EXCLUDED."day"
                     THEN "UsageCounter"."count" + 1 ELSE 1 END,
      "day" = EXCLUDED."day"
    RETURNING "count"`;
  return row.count <= DAILY_LIMIT[kind];
}
