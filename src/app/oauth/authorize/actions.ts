"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { signOut } from "@/auth";
import {
  clientRedirect,
  issueAuthorizationCode,
  mayApprove,
  validateAuthorizeRequest,
} from "@/lib/oauth";
import { requireUserId } from "@/lib/session";
import { getRequestOrigin } from "@/lib/site";

// The consent form posts back the original authorize query untouched, and
// both actions validate it from scratch — the page having rendered it says
// nothing about what arrives here.
async function validated(formData: FormData) {
  const query = new URLSearchParams(String(formData.get("query") ?? ""));
  const origin = getRequestOrigin(await headers());
  const result = await validateAuthorizeRequest(Object.fromEntries(query), origin);
  if (!result.ok) {
    if ("redirectTo" in result) redirect(result.redirectTo);
    throw new Error(result.message);
  }
  return { request: result.request, origin, query };
}

export async function approveAuthorization(formData: FormData) {
  const userId = await requireUserId();
  const { request, origin, query } = await validated(formData);
  // Signed in as someone else since the page rendered: show it again, and it
  // will say so.
  if (!(await mayApprove(userId, request))) redirect(`/oauth/authorize?${query}`);
  redirect(await issueAuthorizationCode(userId, request, origin));
}

export async function denyAuthorization(formData: FormData) {
  await requireUserId();
  const { request, origin } = await validated(formData);
  redirect(
    clientRedirect(request.redirectUri, origin, {
      error: "access_denied",
      state: request.state,
    })
  );
}

// Back to this same request as another Google account. Signing out first
// matters: signing in on top of a live session would try to link the second
// Google account to the first kcals user instead of switching.
export async function switchAccount(formData: FormData) {
  const query = new URLSearchParams(String(formData.get("query") ?? ""));
  const from = `/oauth/authorize?${query}`;
  await signOut({ redirectTo: `/signin?from=${encodeURIComponent(from)}` });
}
