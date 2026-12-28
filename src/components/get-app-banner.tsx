"use client";

import { useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Download, X } from "lucide-react";

import { BottomBanner } from "@/components/bottom-banner";
import { isNative } from "@/lib/native";
import { useNativeReady } from "@/lib/use-native";

const DISMISS_KEY = "kcals.getapp-dismissed";

// Only nudge people who'd actually benefit: Android, in a real browser (not the
// native shell, not an already-installed PWA), and not after they've dismissed it.
function shouldShow(): boolean {
  if (typeof window === "undefined") return false;
  if (isNative()) return false;
  if (window.matchMedia?.("(display-mode: standalone)").matches) return false;
  if ((navigator as Navigator & { standalone?: boolean }).standalone) {
    return false;
  }
  if (!/Android/i.test(navigator.userAgent)) return false;
  try {
    if (localStorage.getItem(DISMISS_KEY)) return false;
  } catch {
    // localStorage blocked — err on showing it.
  }
  return true;
}

// Eligibility is derived from user-agent / display-mode / storage, which don't
// change during a session — so a no-op subscription + null server snapshot lets
// us compute it client-side without a setState-in-effect.
const noSubscribe = () => () => {};

// Subtle bottom banner pointing web users at the native Android app.
export function GetAppBanner() {
  // If the Capacitor bridge injects late, this flips true and hides the banner —
  // so the native app never shows a "get the app" nudge to itself.
  const native = useNativeReady();
  const eligible = useSyncExternalStore(noSubscribe, shouldShow, () => false);
  const [dismissed, setDismissed] = useState(false);

  const pathname = usePathname();
  // These already link to /install.
  const linksToInstall = pathname === "/signin" || pathname.startsWith("/install");

  if (native || !eligible || dismissed || linksToInstall) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
    setDismissed(true);
  };

  return (
    <BottomBanner className="border-border/60">
      <div className="min-w-0 flex-1 text-xs leading-tight">
        <p className="font-medium">Get the kcals app</p>
        <p className="truncate text-muted-foreground">
          Reminders, activity sync &amp; a faster, full-screen experience.
        </p>
      </div>
      <a
        href="/install"
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-grad-primary px-3 py-1.5 text-[11px] font-semibold text-white shadow-glow transition-transform active:translate-y-px"
      >
        <Download className="h-3 w-3" />
        Get app
      </a>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss"
        className="shrink-0 rounded-full p-2 text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </BottomBanner>
  );
}
