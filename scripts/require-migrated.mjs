// Stops a production build whose code is ahead of the database. Prisma selects
// every column it knows about, so deploying a new one before its migration
// breaks every query on that table, sign-in included. Runs as part of
// `pnpm build`; does nothing outside Vercel's production builds.
import { spawnSync } from "node:child_process";

if (process.env.VERCEL_ENV === "production") {
  const { status } = spawnSync("pnpm", ["exec", "prisma", "migrate", "status"], {
    stdio: "inherit",
  });
  if (status !== 0) {
    console.error("\nThe database is behind this code. Run `pnpm db:deploy`, then redeploy.");
    process.exit(1);
  }
}
