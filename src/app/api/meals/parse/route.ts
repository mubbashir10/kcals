// Step 1 of free-form meal logging: read the text — meals, plus any body
// weight or activity it states.
//
// A route handler rather than a Server Action because /resolve, which the
// client fires once per parsed item, has to run in parallel — Server
// Actions are queued one at a time per client. The two stay together.

import {
  aiLimitReached,
  apiUserId,
  privateJson,
  signedOut,
} from "@/lib/api-route";
import { listMealsOnDay } from "@/app/actions/meals";
import { dayKeyInTz, isDayKey, timeInputValueInTz } from "@/lib/clock";
import { getProfileTimezone } from "@/lib/clock.server";
import { parseMealDump } from "@/lib/ai-meal";
import { takeQuota } from "@/lib/quota";

export async function POST(req: Request) {
  const userId = await apiUserId();
  if (!userId) return signedOut();

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return privateJson({ error: "Bad request" }, 400);
  }
  const { text, dayKey } = (body ?? {}) as { text?: unknown; dayKey?: unknown };
  if (typeof text !== "string" || text.trim().length < 3) {
    return privateJson(
      { error: "Tell me what you ate first." },
      400
    );
  }

  if (!(await takeQuota(userId, "ai"))) return aiLimitReached();

  const tz = await getProfileTimezone(userId);
  const day =
    typeof dayKey === "string" && isDayKey(dayKey) ? dayKey : dayKeyInTz(tz);

  // The names the parser should snap onto are exactly the ones the review
  // screen can target — the day's meals plus its unspent default-meal
  // placeholders. Same call the page makes, so the two can't disagree.
  const options = await listMealsOnDay(day);
  const knownMealNames = Array.from(
    new Set(
      options
        .map((m) => m.name?.trim())
        .filter((n): n is string => !!n)
    )
  );

  try {
    const dump = await parseMealDump(
      text,
      { knownMealNames, nowHhmm: timeInputValueInTz(new Date(), tz) },
      req.signal
    );
    return privateJson({ ...dump, dayKey: day });
  } catch (err) {
    console.error("[meals/parse] failed", err);
    return privateJson(
      { error: "Couldn't read that. Try rewording it." },
      502
    );
  }
}
