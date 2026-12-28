"use client";

import { useEffect } from "react";

// Replaces the root layout when the layout itself fails, so nothing it
// provides — styles, fonts, theme — can be relied on here.
export default function GlobalError({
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
    <html lang="en" style={{ colorScheme: "light dark" }}>
      <body
        style={{
          margin: 0,
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1rem",
          padding: "2rem",
          textAlign: "center",
          fontFamily: "system-ui, sans-serif",
        }}
      >
        <title>Something went wrong · kcals</title>
        <h1 style={{ margin: 0, fontSize: "1.5rem" }}>Something went wrong</h1>
        <p style={{ margin: 0 }}>Check your connection and try again.</p>
        <button
          onClick={() => unstable_retry()}
          style={{ font: "inherit", padding: "0.6rem 1.4rem" }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
