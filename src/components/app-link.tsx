"use client";

import Link from "next/link";
import type { ComponentProps } from "react";

type LinkProps = ComponentProps<typeof Link>;

interface AppLinkProps extends Omit<LinkProps, "prefetch" | "transitionTypes"> {
  /**
   * Direction the navigation moves in. Drives the slide animation
   * registered in globals.css:
   *   • forward — pushing deeper (home → add, settings → goal). Slides L.
   *   • back    — popping up. Slides R.
   *   • none    — disable directional animation, fall back to the layout's
   *               default crossfade. Use for tabs / same-route navigation.
   *
   * Defaults to "forward" since most links push deeper.
   */
  direction?: "forward" | "back" | "none";
  /**
   * Left unset, Next prefetches a route down to its loading.tsx: the skeleton
   * is instant and the data loads on the tap. `true` renders the whole page on
   * the server as soon as the link is visible — a screen of day links is a
   * screen of database-backed renders, and the copy can be five minutes old by
   * the time it's opened. `false` skips prefetching.
   */
  prefetch?: boolean;
}

export function AppLink({
  direction = "forward",
  prefetch,
  onNavigate,
  ...props
}: AppLinkProps) {
  const transitionTypes =
    direction === "none"
      ? undefined
      : direction === "back"
        ? ["nav-back"]
        : ["nav-forward"];

  return (
    <Link
      {...props}
      prefetch={prefetch}
      transitionTypes={transitionTypes}
      onNavigate={(e) => {
        // Tell <NavProgress /> a navigation is starting. It debounces 100ms
        // so the bar never shows for cache-hit-instant transitions. A link to
        // the page we're on never commits a new route, so nothing would end it.
        const { href } = props;
        const samePage =
          typeof href === "string" &&
          new URL(href, window.location.href).href === window.location.href;
        if (!samePage) window.dispatchEvent(new Event("kcals:nav-start"));
        onNavigate?.(e);
      }}
    />
  );
}
