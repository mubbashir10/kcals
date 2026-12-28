"use client";

import { useCallback, useTransition } from "react";

import { toast } from "@/lib/toast";
import { isNextRedirectError } from "@/lib/utils";

export const SAVE_FAILED = "Couldn't save. Check your connection and try again.";

/** The throw behind requireUserId()'s redirect("/signin"). */
function isSignInRedirect(err: unknown): boolean {
  const digest = (err as { digest?: unknown } | null)?.digest;
  return typeof digest === "string" && /^NEXT_REDIRECT;[^;]*;\/signin/.test(digest);
}

type SaveOptions = {
  /** Runs only once the action has succeeded — close the dialog here. */
  onSuccess?: () => void;
  /** Runs only on failure — undo an optimistic change here. */
  onError?: () => void;
  /** Shown on success. */
  success?: string;
  /** Shown on failure instead of the default. */
  error?: string;
};

/**
 * `useTransition` for calling a server action. A bare `await action()` inside
 * startTransition hands any failure to the nearest error boundary, so losing
 * signal on one tap replaced the whole page; here it's a message, and what the
 * user was doing stays on screen.
 *
 * A server action's own error text never reaches the browser in production, so
 * validate what the user can fix before calling.
 */
export function useSave(): [
  pending: boolean,
  save: (action: () => Promise<unknown>, options?: SaveOptions) => void,
] {
  const [pending, startTransition] = useTransition();
  const save = useCallback(
    (action: () => Promise<unknown>, options: SaveOptions = {}) => {
      startTransition(async () => {
        try {
          await action();
        } catch (err) {
          // The session ran out: nothing was saved, and the router is already on
          // its way to the sign-in page.
          if (isSignInRedirect(err)) {
            options.onError?.();
            return;
          }
          // Any other redirect() is how an action reports success.
          if (!isNextRedirectError(err)) {
            console.error(err);
            options.onError?.();
            toast(options.error ?? SAVE_FAILED, "error");
            return;
          }
        }
        options.onSuccess?.();
        if (options.success) toast(options.success);
      });
    },
    []
  );
  return [pending, save];
}
