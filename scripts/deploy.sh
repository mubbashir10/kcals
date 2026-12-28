#!/usr/bin/env bash
#
# Provision Neon + deploy to Vercel in one go.
#
# Prereqs (one-time):
#   brew install neonctl
#   npm i -g vercel
#   neonctl auth          # opens browser
#   vercel login          # opens browser
#
# Required env vars (set them before running, or pass via prompts):
#   USDA_API_KEY          your FoodData Central key
#
# Re-running is safe: the existing Neon project, Vercel link and AUTH_SECRET are
# reused. The optional variables in .env.example (Gemini, Resend, Firebase,
# NEXT_PUBLIC_APP_URL) aren't set here; add them in the Vercel dashboard.

set -euo pipefail

# ──────────────────────────────────────────────────────────────────────
# Config
# ──────────────────────────────────────────────────────────────────────
PROJECT_NAME="${PROJECT_NAME:-kcals}"
NEON_BRANCH="${NEON_BRANCH:-main}"
NEON_ROLE="${NEON_ROLE:-neondb_owner}"
NEON_DATABASE="${NEON_DATABASE:-neondb}"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

# ──────────────────────────────────────────────────────────────────────
# Helpers
# ──────────────────────────────────────────────────────────────────────
red()    { printf "\033[31m%s\033[0m\n" "$*"; }
green()  { printf "\033[32m%s\033[0m\n" "$*"; }
yellow() { printf "\033[33m%s\033[0m\n" "$*"; }
step()   { printf "\n\033[1;36m→ %s\033[0m\n" "$*"; }

require() {
  command -v "$1" >/dev/null 2>&1 || {
    red "Missing CLI: $1"
    red "Install it and re-run: $2"
    exit 1
  }
}

# ──────────────────────────────────────────────────────────────────────
# 1. Preflight — required CLIs + auth
# ──────────────────────────────────────────────────────────────────────
step "Preflight"
require neonctl   "brew install neonctl"
require vercel    "npm i -g vercel"
require pnpm      "npm i -g pnpm"

neonctl me >/dev/null 2>&1 || {
  red "neonctl is not authenticated."
  yellow "Run: neonctl auth"
  exit 1
}

vercel whoami >/dev/null 2>&1 || {
  red "vercel is not logged in."
  yellow "Run: vercel login"
  exit 1
}

green "All CLIs present + authenticated."

# ──────────────────────────────────────────────────────────────────────
# 2. Neon — find or create project, capture DATABASE_URL
# ──────────────────────────────────────────────────────────────────────
step "Neon: provisioning"

# Look for an existing project with this name first.
PROJECT_ID="$(neonctl projects list --output json \
  | jq -r --arg n "$PROJECT_NAME" '.projects[] | select(.name == $n) | .id' \
  | head -n1)"

if [ -n "$PROJECT_ID" ]; then
  green "Reusing existing Neon project: $PROJECT_NAME ($PROJECT_ID)"
else
  yellow "Creating Neon project: $PROJECT_NAME"
  PROJECT_ID="$(neonctl projects create \
    --name "$PROJECT_NAME" \
    --output json \
    | jq -r '.project.id')"
  green "Created Neon project: $PROJECT_ID"
fi

# Pooled URL — best for serverless (Vercel)
DATABASE_URL="$(neonctl connection-string "$NEON_BRANCH" \
  --project-id "$PROJECT_ID" \
  --role-name "$NEON_ROLE" \
  --database-name "$NEON_DATABASE" \
  --pooled)"

# Direct (unpooled) URL — Prisma needs this for migrations + introspection
DATABASE_URL_UNPOOLED="$(neonctl connection-string "$NEON_BRANCH" \
  --project-id "$PROJECT_ID" \
  --role-name "$NEON_ROLE" \
  --database-name "$NEON_DATABASE")"

green "Got connection strings (pooled + direct)."

# ──────────────────────────────────────────────────────────────────────
# 3. Prisma — apply migrations
# ──────────────────────────────────────────────────────────────────────
step "Prisma: migrate"

# prisma.config.ts reads DATABASE_URL_UNPOOLED. DATABASE_URL has to stay the
# pooled one: it's uploaded below as what the running app connects with.
DATABASE_URL_UNPOOLED="$DATABASE_URL_UNPOOLED" pnpm exec prisma migrate deploy

pnpm exec prisma generate >/dev/null

# ──────────────────────────────────────────────────────────────────────
# 4. Vercel — link, set env vars, deploy
# ──────────────────────────────────────────────────────────────────────
step "Vercel: link + env"

# Link the project. `vercel link` is idempotent — re-running just confirms.
if [ ! -f "$ROOT/.vercel/project.json" ]; then
  vercel link --project "$PROJECT_NAME" --yes
else
  green "Already linked to Vercel project."
fi

# Set an env var on production (Vercel CLI 54.x has a bug where preview
# env adds require interactive confirmation even with --yes --force).
# Add preview/development later via the dashboard if needed.
set_vercel_env() {
  local key="$1" value="$2"
  # On stdin, not as an argument: arguments are visible to every process.
  printf '%s' "$value" | vercel env add "$key" production --force >/dev/null
}

yellow "Setting DATABASE_URL (pooled) on Vercel"
set_vercel_env "DATABASE_URL" "$DATABASE_URL"

yellow "Setting DATABASE_URL_UNPOOLED on Vercel (for migrations)"
set_vercel_env "DATABASE_URL_UNPOOLED" "$DATABASE_URL_UNPOOLED"

# A variable from .env.local, without the quotes dotenv files allow around it.
from_env_local() {
  [ -f "$ROOT/.env.local" ] || return 0
  sed -n "s/^$1=//p" "$ROOT/.env.local" | head -1 | sed -E "s/^\"(.*)\"$/\1/; s/^'(.*)'$/\1/"
}

# Resolve a value from env, then .env.local, then prompt.
resolve_env() {
  local var="$1"
  local current="${!var:-}"
  if [ -n "$current" ]; then
    echo "$current"
    return
  fi
  current="$(from_env_local "$var")"
  if [ -n "$current" ]; then
    yellow "Using $var from .env.local" >&2
    echo "$current"
    return
  fi
  read -r -p "$var: " value </dev/tty
  echo "$value"
}

USDA_API_KEY="$(resolve_env USDA_API_KEY)"
set_vercel_env "USDA_API_KEY" "$USDA_API_KEY"

# Auth.js — every session is signed with AUTH_SECRET, so replacing it signs
# everyone out. Set it only when production has none.
if vercel env ls production 2>/dev/null | grep -qw AUTH_SECRET; then
  green "Keeping the AUTH_SECRET already on Vercel."
else
  AUTH_SECRET="${AUTH_SECRET:-$(from_env_local AUTH_SECRET)}"
  if [ -z "$AUTH_SECRET" ]; then
    yellow "Generating new AUTH_SECRET"
    AUTH_SECRET="$(openssl rand -base64 32)"
  fi
  set_vercel_env "AUTH_SECRET" "$AUTH_SECRET"
fi

AUTH_GOOGLE_ID="$(resolve_env AUTH_GOOGLE_ID)"
set_vercel_env "AUTH_GOOGLE_ID" "$AUTH_GOOGLE_ID"

AUTH_GOOGLE_SECRET="$(resolve_env AUTH_GOOGLE_SECRET)"
set_vercel_env "AUTH_GOOGLE_SECRET" "$AUTH_GOOGLE_SECRET"

# ──────────────────────────────────────────────────────────────────────
# 5. Deploy
# ──────────────────────────────────────────────────────────────────────
step "Vercel: deploy --prod"
vercel --prod --yes

green "
✓ Done.
  Neon project:    $PROJECT_NAME ($PROJECT_ID)
  Vercel project:  $PROJECT_NAME

Next time, just run: ./scripts/deploy.sh
"
