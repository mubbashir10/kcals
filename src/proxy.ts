import NextAuth from "next-auth";
import { NextResponse } from "next/server";

import authConfig from "@/auth.config";
import { safePath } from "@/lib/safe-path";

// Runs before every page, so it uses the lightweight config (no Prisma).
const { auth } = NextAuth(authConfig);

const PUBLIC_PATHS = ["/signin"];

export default auth((req) => {
  const { pathname } = req.nextUrl;
  const isPublic = PUBLIC_PATHS.some((p) => pathname.startsWith(p));

  if (!req.auth && !isPublic) {
    // A fetch would follow the redirect and get the sign-in page's HTML.
    if (pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
    }
    const signInUrl = new URL("/signin", req.nextUrl);
    // Keep the query: the OAuth consent screen is nothing without its params.
    if (pathname !== "/") {
      signInUrl.searchParams.set("from", pathname + req.nextUrl.search);
    }
    return NextResponse.redirect(signInUrl);
  }

  if (req.auth && isPublic) {
    // Already signed in (in another tab, say): carry on to where they were
    // headed, or connecting an assistant would end on the home page.
    const from = safePath(req.nextUrl.searchParams.get("from"));
    const dest = from.startsWith("/signin") ? "/" : from;
    return NextResponse.redirect(new URL(dest, req.nextUrl));
  }

  return NextResponse.next();
});

export const config = {
  // Exclude paths that should be reachable without auth: Next internals,
  // static assets, the auth API, social-card metadata files (Slack /
  // Twitter / iMessage crawlers can't sign in), and PWA install assets
  // (manifest + icons + screenshots must be fetchable from the signin page
  // itself so the browser can show the install prompt before the user logs
  // in). `\.well-known` covers the Android Digital Asset Links check, which
  // Chrome fetches unauthenticated to verify a TWA — redirecting it to
  // /signin would silently break full-screen APK verification. Prefix tokens
  // cover their whole family so the manifest and this list can't drift:
  // `screenshot-` matches every form factor, `icon` matches `icon-maskable`.
  // `native/auth` covers the Capacitor OAuth handoff: /start and /finish run
  // in the system browser and /consume runs in the WebView before its session
  // cookie exists, so none of them can sit behind the auth redirect.
  // `api/mcp` and `api/oauth` are for AI assistants, which carry a bearer
  // token instead of a cookie and check it themselves (see src/lib/oauth.ts);
  // only the human-facing /oauth/authorize consent page stays behind sign-in.
  // `api/push/unregister` runs precisely when the user has signed out.
  matcher: [
    "/((?!api/auth|api/app-version|api/mcp|api/oauth/|api/push/unregister|native/auth/|install|download|_next/static|_next/image|favicon.ico|icon|apple-icon|manifest.webmanifest|screenshot-|\\.well-known|sw.js|opengraph-image|twitter-image|robots.txt|sitemap.xml).*)",
  ],
};
