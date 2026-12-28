// What the food and meal route handlers share. The client reads JSON from all
// of them, so signed out has to be an answer it can parse: requireUserId()
// redirects to a sign-in page, which fetch() follows and then chokes on.

import { NextResponse } from "next/server";

import { getSession } from "@/lib/session";

/** One user's data: never kept by the browser or anything in between. */
export function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

/** The signed-in user's id, or null. */
export async function apiUserId(): Promise<string | null> {
  return (await getSession())?.user?.id ?? null;
}

export const signedOut = () =>
  privateJson({ error: "You're signed out. Sign in and try again." }, 401);

export const aiLimitReached = () =>
  privateJson({ error: "You've reached today's AI limit. Try again tomorrow." }, 429);
