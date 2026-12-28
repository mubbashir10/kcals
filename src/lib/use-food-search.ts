"use client";

import { useEffect, useRef, useState } from "react";

import type { Nutrients } from "@/lib/nutrition";

// The shape /api/foods/search returns. Recipe rows carry an extra
// `recipeId`; community-contributed rows carry `createdAtIso`. The AI
// route adds `aiModel`, `aiSources`, `aiConfidence` for in-progress
// previews before approval.
export type SearchFood = {
  fdcId: number;
  name: string;
  brand: string | null;
  dataType: string;
  per100g: Nutrients;
  servingSizeG: number | null;
  servingLabel: string | null;
  createdAtIso?: string;
  recipeId?: number;
  /** Set on a friend's recipe (read-only) — the owner's display name.
   *  Friend recipes carry no recipeId; they're logged as a snapshot. */
  ownerName?: string;
  /** A friend's recipe's own id, which only food memory uses. */
  friendRecipeId?: number;
  aiModel?: string;
  aiSources?: string[];
  aiConfidence?: "low" | "medium" | "high";
};

export type UseFoodSearchOptions = {
  /** Drop the row for this recipe id. Set in the recipe builder to the
   *  recipe being edited so it can't be added as an ingredient of itself.
   *  Other recipes still surface — they're added as frozen snapshots, so
   *  there's no recursion (e.g. a gravy recipe inside a biryani recipe). */
  excludeRecipeId?: number;
};

export type UseFoodSearchState = {
  query: string;
  setQuery: (next: string) => void;
  results: SearchFood[];
  /** The databases are being searched. False again before the AI starts. */
  loading: boolean;
  error: string | null;
  /** Set by the AI fallback when conventional search returns empty. */
  aiResult: SearchFood | null;
  aiLoading: boolean;
  /** Why the AI fallback gave nothing, when it failed rather than found
   *  nothing — a daily limit, or no connection. */
  aiError: string | null;
};

/** One line on where the search stands, for a screen-reader status region.
 *  Errors are left out: they're shown with role="alert". */
export function foodSearchStatus(s: UseFoodSearchState): string {
  if (s.query.trim().length < 2) return "";
  if (s.loading) return "Searching";
  if (s.error) return "";
  if (s.results.length > 0) {
    return `${s.results.length} ${s.results.length === 1 ? "result" : "results"}`;
  }
  if (s.aiLoading) return "Not in our databases. Asking AI";
  if (s.aiResult) return "Found one AI estimate";
  return s.aiError ? "" : "No matches";
}

/**
 * Debounced food search with a second-stage AI fallback. The `setQuery`
 * setter resets transient state synchronously so the UI never shows
 * stale results from a previous query while the next fetch is in flight.
 */
export function useFoodSearch(
  opts: UseFoodSearchOptions = {}
): UseFoodSearchState {
  const { excludeRecipeId } = opts;

  const [query, setQueryState] = useState("");
  const [results, setResults] = useState<SearchFood[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiResult, setAiResult] = useState<SearchFood | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const reqId = useRef(0);

  function setQuery(next: string) {
    // Same text means no new fetch, so nothing would clear `loading` again.
    if (next === query) return;
    setQueryState(next);
    setResults([]);
    setError(null);
    setAiResult(null);
    setAiLoading(false);
    setAiError(null);
    setLoading(next.trim().length >= 2);
  }

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;

    const myId = ++reqId.current;
    // AbortController cancels both the debounced fetch and the AI
    // follow-up when the query changes or the component unmounts.
    const controller = new AbortController();
    // Checked after every await: an answer to an older query is dropped.
    const current = () => myId === reqId.current && !controller.signal.aborted;

    /** The AI fallback, once the databases have come back empty. */
    async function askAi() {
      setAiLoading(true);
      try {
        const res = await fetch(
          `/api/foods/search/ai?q=${encodeURIComponent(q)}`,
          { signal: controller.signal }
        );
        const json: { food?: SearchFood | null; error?: string } =
          await res.json();
        if (!current()) return;
        if (res.ok) setAiResult(json.food ?? null);
        else setAiError(json.error ?? "The AI search failed. Try again.");
      } catch {
        if (current()) setAiError("The AI search failed. Try again.");
      } finally {
        if (current()) setAiLoading(false);
      }
    }

    const t = setTimeout(async () => {
      let foods: SearchFood[] = [];
      let failure: string | null = null;
      try {
        const res = await fetch(
          `/api/foods/search?q=${encodeURIComponent(q)}`,
          { signal: controller.signal }
        );
        const json: { foods?: SearchFood[]; error?: string } =
          await res.json();
        if (res.ok) foods = json.foods ?? [];
        else failure = json.error ?? "Search failed. Try again.";
      } catch {
        failure = "Couldn't reach the server. Check your connection.";
      }
      if (!current()) return;
      if (excludeRecipeId != null) {
        foods = foods.filter((f) => f.recipeId !== excludeRecipeId);
      }
      setResults(foods);
      setError(failure);
      setLoading(false);
      if (!failure && foods.length === 0) await askAi();
    }, 300);

    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [query, excludeRecipeId]);

  return {
    query,
    setQuery,
    results,
    loading,
    error,
    aiResult,
    aiLoading,
    aiError,
  };
}
