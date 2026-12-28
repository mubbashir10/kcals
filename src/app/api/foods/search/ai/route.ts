// AI fallback for /api/foods/search. The client calls this only after
// the conventional search returns zero rows — keeping it on its own
// route means we can show a distinct "searching the web with AI…"
// indicator and we don't pay the latency on every keystroke.

import {
  aiLimitReached,
  apiUserId,
  privateJson,
  signedOut,
} from "@/lib/api-route";
import { generateAiFood } from "@/lib/ai-food";
import { MAX_QUERY_CHARS } from "@/lib/food-search";
import { takeQuota } from "@/lib/quota";

export async function GET(req: Request) {
  const userId = await apiUserId();
  if (!userId) return signedOut();
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_CHARS);

  if (q.length < 2) {
    return privateJson({ food: null });
  }

  if (!(await takeQuota(userId, "ai"))) return aiLimitReached();
  try {
    return privateJson({ food: await generateAiFood(q, req.signal) });
  } catch (err) {
    console.error("[foods/search/ai] failed", err);
    return privateJson({ error: "The AI search failed. Try again." }, 502);
  }
}
