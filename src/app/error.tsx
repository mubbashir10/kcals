"use client";

import { useEffect } from "react";

import { AppLink } from "@/components/app-link";
import { Button } from "@/components/ui/button";

export default function ErrorPage({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center px-6 py-16 text-center">
      <h1 className="font-heading text-2xl font-semibold tracking-tight">
        Something went wrong
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        This page couldn&apos;t load. Check your connection and try again. What
        you&apos;ve already logged is safe.
      </p>
      <div className="mt-6 flex gap-2">
        <Button onClick={() => unstable_retry()} className="h-10 rounded-full px-5">
          Try again
        </Button>
        <Button
          variant="outline"
          nativeButton={false}
          render={<AppLink href="/" direction="back" />}
          className="h-10 rounded-full px-5"
        >
          Go home
        </Button>
      </div>
    </main>
  );
}
