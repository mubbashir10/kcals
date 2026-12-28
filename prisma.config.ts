// Prisma 7 config — datasource URLs live here, not in schema.prisma.
// See https://pris.ly/d/config-datasource
import "dotenv/config";
import { config as loadDotenv } from "dotenv";
import { defineConfig } from "prisma/config";

// Match Next.js's load order: .env.local overrides .env for local dev.
// `dotenv/config` above already loaded .env (if present); this picks up
// .env.local without re-overriding anything that's already set in the
// real environment (CI, Vercel build, etc.).
loadDotenv({ path: ".env.local", override: false });

// Prisma CLI (migrate, introspect, push) needs a direct, unpooled URL.
// At runtime the app uses the pooled DATABASE_URL via the @prisma/adapter-pg
// driver adapter (src/lib/db.ts) — that path doesn't read this file.
const url =
  process.env["DATABASE_URL_UNPOOLED"] || process.env["DATABASE_URL"];

// .env.local holds the production database, and these commands rewrite or empty
// whatever they're pointed at. Point them at a local one instead:
//   DATABASE_URL_UNPOOLED=postgresql://localhost/kcals_dev pnpm db:migrate
// Production only ever gets reviewed migrations, through `pnpm db:deploy`.
const command = process.argv.slice(2).join(" ");
if (/\bmigrate (dev|reset)\b|\bdb push\b/.test(command)) {
  const host = url ? new URL(url).hostname : "";
  if (!["localhost", "127.0.0.1", "[::1]", ""].includes(host)) {
    throw new Error(
      `Refusing to run "prisma ${command}" against ${host}. ` +
        "Set DATABASE_URL_UNPOOLED to a local database for this command."
    );
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: { url },
});
