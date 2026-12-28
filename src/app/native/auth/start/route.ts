import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

import { signIn, signOut } from "@/auth";
import { safePath } from "@/lib/safe-path";
import { getSiteUrl } from "@/lib/site";

import { CHALLENGE_COOKIE, CHALLENGE_COOKIE_PATH } from "../challenge-cookie";

// Entry point for native sign-in, opened in the SYSTEM browser by the native
// bridge (Google blocks OAuth inside embedded WebViews). We carry the client's
// PKCE-style challenge (`ch`) and optional post-login destination (`from`)
// through to /native/auth/finish via the OAuth callbackUrl, so the session can
// only be redeemed by the WebView that holds the matching verifier.
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const ch = req.nextUrl.searchParams.get("ch") ?? "";
  const from = safePath(req.nextUrl.searchParams.get("from"));
  // A SHA-256 in base64url; anything else didn't come from the app.
  if (!/^[\w-]{43}$/.test(ch)) {
    return NextResponse.redirect(`${getSiteUrl()}/signin`);
  }

  // This browser may still be signed in as whoever used the app last: signing
  // out of the app clears only the WebView's cookie. Auth.js would then link
  // the Google account chosen next to THAT kcals user, merging two people. So
  // every native sign-in starts from a signed-out browser.
  await signOut({ redirect: false });

  (await cookies()).set(CHALLENGE_COOKIE, ch, {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax", // sent on the top-level redirect back from Google
    path: CHALLENGE_COOKIE_PATH,
    maxAge: 15 * 60,
  });

  const finish = new URLSearchParams({ ch });
  if (from !== "/") finish.set("from", from);

  // signIn throws a NEXT_REDIRECT to Google; on success Auth.js redirects to
  // this (same-origin) callbackUrl, preserving its query string.
  await signIn("google", {
    redirectTo: `/native/auth/finish?${finish.toString()}`,
  });
}
