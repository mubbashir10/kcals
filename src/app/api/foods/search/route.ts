import {
  apiUserId,
  privateJson,
  signedOut,
} from "@/lib/api-route";
import { searchFoodLadder } from "@/lib/food-search";

export async function GET(req: Request) {
  const userId = await apiUserId();
  if (!userId) return signedOut();
  const { searchParams } = new URL(req.url);
  const q = (searchParams.get("q") ?? "").trim();

  if (q.length < 2) {
    return privateJson({ foods: [] });
  }

  try {
    // The client re-groups by dataType, but the ladder's order also sets
    // the within-group sequence (e.g. local reference rows lead whole
    // foods), so it's passed through as-is.
    return privateJson({ foods: await searchFoodLadder(userId, q) });
  } catch (err) {
    // Only our own database can reach here — both external sources
    // degrade to [] inside the ladder. A throw here is a real outage.
    console.error("Food search failed", err);
    return privateJson(
      { error: "Search failed", foods: [] },
      502
    );
  }
}
