import type { Metadata } from "next";

import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">
        Page not found
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        It may have been deleted, or the link is wrong.
      </p>
      <Button
        nativeButton={false}
        render={<AppLink href="/" direction="back" />}
        className="mt-6 h-10 rounded-full px-5"
      >
        Go home
      </Button>
    </main>
  );
}
