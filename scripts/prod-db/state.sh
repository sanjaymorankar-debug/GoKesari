#!/usr/bin/env bash
# Production-database workflow: reports which migrations production has and
# which of the release's it still lacks, to the job summary. Read-only.
# With --expect-latest it fails unless production has the release's newest. It
# may have newer ones too: a PR verified on staging is migrated BEFORE it is
# merged, so until then production is ahead of main and of every other PR (on
# 15-Dec-2026 this failed main's own run for #870 while #871 waited).
# In GitHub Actions it also sets PENDING (the number still to apply) for later steps.
# Usage: state.sh <path to the release's drizzle/meta/_journal.json> [--expect-latest]
set -euo pipefail

journal=${1:?usage: state.sh <journal.json> [--expect-latest]}

recorded=$(psql "$PROD_DATABASE_URL" -X -v ON_ERROR_STOP=1 -tAc "select case when to_regclass('drizzle.__drizzle_migrations') is null then '0 0'
  else (select count(*) || ' ' || coalesce(max(created_at), 0) from drizzle.__drizzle_migrations) end")
count=${recorded%% *}
newest=${recorded#* }

# Release migrations newer than production's newest, oldest first.
pending=$(node -e '
  const j = require(require("path").resolve(process.argv[1]));
  const newest = BigInt(process.argv[2]);
  for (const e of j.entries) if (BigInt(e.when) > newest) console.log(e.tag);
' "$journal" "$newest")
release=$(node -e 'const e = require(require("path").resolve(process.argv[1])).entries.at(-1); console.log(e.when + " " + e.tag)' "$journal")
release_when=${release%% *}
release_tag=${release#* }

{
  echo "### Production database state"
  echo "| Check | Value |"
  echo "|---|---|"
  echo "| Migrations recorded | $count |"
  echo "| Newest applied | \`$newest\` |"
  echo "| Newest in the release (${SOURCE:-release}) | \`$release_when\` ($release_tag) |"
  if [ -n "$pending" ]; then
    echo "| Not yet on production | $(echo "$pending" | paste -sd ' ' - | sed 's/ /, /g') |"
  else
    echo "| Not yet on production | none |"
  fi
} | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"

# For the workflow's later steps: how many release migrations production lacks.
if [ -n "${GITHUB_ENV:-}" ]; then
  echo "PENDING=$(printf '%s' "$pending" | grep -c . || true)" >> "$GITHUB_ENV"
  echo "NEWEST=$newest" >> "$GITHUB_ENV" # newer-than-prod.sh
fi

if [ "${2:-}" = "--expect-latest" ]; then
  # Recorded, not just "older than production's newest": the migrator skips an
  # older one without an error, and that must not pass.
  has=0
  [ "$newest" = 0 ] || has=$(psql "$PROD_DATABASE_URL" -X -v ON_ERROR_STOP=1 -tAc "select count(*) from drizzle.__drizzle_migrations where created_at = $release_when")
  if [ "$has" = 0 ]; then
    echo "::error::Production does not have the release's newest migration, $release_when ($release_tag); its own newest is $newest."
    exit 1
  fi
  if [ "$newest" != "$release_when" ]; then
    echo "Production has $release_tag and is ahead of this release (newest there: $newest): a verified PR was migrated and is not merged yet." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
  fi
fi
