"use client";

import { useSyncExternalStore } from "react";
import { AlertCircle, Check } from "lucide-react";

import { toastStore } from "@/lib/toast";

// The live regions are always in the DOM: a screen reader only announces a
// change to one it already knows about, not one that arrives with its text.
export function Toaster() {
  const toast = useSyncExternalStore(
    toastStore.subscribe,
    toastStore.get,
    toastStore.getServer
  );
  const pill = toast && (
    <span
      key={toast.id}
      className="inline-flex items-center gap-2 rounded-full bg-foreground px-4 py-2 text-sm font-medium text-background shadow-card-lg"
    >
      {toast.tone === "error" ? (
        <AlertCircle className="h-4 w-4 shrink-0" aria-hidden />
      ) : (
        <Check className="h-4 w-4 shrink-0" aria-hidden />
      )}
      {toast.message}
    </span>
  );
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex justify-center px-4 pb-[calc(env(safe-area-inset-bottom)+5.5rem)]">
      <div role="status">{toast?.tone === "info" && pill}</div>
      <div role="alert">{toast?.tone === "error" && pill}</div>
    </div>
  );
}
