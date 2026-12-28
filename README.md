# kcals

A small calorie and macro tracker for a family: log food, weight and activity,
see what's left for the day, and share progress with friends. It runs as a web
app at [kcals.app](https://kcals.app), an Android app (see
[`native/`](native/README.md)), and an MCP server that lets AI assistants log
for you.

Next.js App Router, React, Prisma on Postgres (Neon), Auth.js with Google,
Tailwind and Base UI. Food data comes from USDA, Open Food Facts, a curated
local list and foods people add; Gemini fills the gaps.

## Running it

Needs Node 22 (see `.nvmrc`) and pnpm.

```bash
pnpm install
cp .env.example .env.local   # then fill it in
pnpm dev
```

**`.env.local` on the maintainer's machine points at the production database.**
Anything saved in local dev is saved for real. To work on writes, use a local
Postgres; the migrations reproduce production from empty:

```bash
createdb kcals_dev
export DATABASE_URL=postgresql://localhost/kcals_dev DATABASE_URL_UNPOOLED=postgresql://localhost/kcals_dev
pnpm db:deploy && pnpm dev
```

## Changing the database

1. Edit `prisma/schema.prisma`.
2. With the two variables above pointing at a local database, run
   `pnpm db:migrate --name what_changed`. It refuses to run against a remote
   one.
3. Read the SQL it wrote, and commit it.
4. **Before** the code that needs it is deployed, run `pnpm db:deploy` with the
   production settings. The production build fails if this was missed.

## Checks

There's no test suite. Before pushing:

```bash
npx tsc --noEmit
pnpm lint
pnpm build
```

Pushing to `main` deploys to production.

## Where things are

| Path | What's there |
| --- | --- |
| `src/app` | Pages, server actions and API routes |
| `src/lib` | The logic: energy maths (`tdee`, `goal`, `day-energy`), dates (`clock`), food search, health sync |
| `src/lib/mcp`, `src/lib/oauth.ts` | The MCP server and the OAuth server in front of it |
| `src/proxy.ts` | Sends signed-out visitors to sign-in; lists the public paths |
| `prisma` | Schema and migrations |
| `native` | The Android app |
