#!/usr/bin/env bash
# Production database, pull request into main: the PR's new migrations must
# come after the newest one production has recorded (NEWEST, from state.sh).
#
# The migrator applies only migrations newer than the newest a database has
# recorded, and skips older ones WITHOUT an error (D-99, 24 Oct 2026). Since
# 12-Dec-2026 PRs reach main in any order, and work tested on staging can wait
# there (not-for-production) while newer work is released. A migration that
# waited would be skipped on production. This stops the run instead.
#
# The way out (docs/staging-queue/README.md, "A migration that waited on
# staging"): keep the old migration, add a NEW one past staging's newest that
# does the same work idempotently (IF NOT EXISTS …), and put
#   -- superseded-by: <new tag>
# in the old one's SQL. Production then skips the old one harmlessly (this
# check lets it pass) and runs the new one; staging, which has the old one,
# runs the new one as a no-op.
#
#   newer-than-prod.sh <main's journal> <the PR's journal>
set -euo pipefail
main_journal=${1:?usage: newer-than-prod.sh <main journal> <release journal>}
release_journal=${2:?usage: newer-than-prod.sh <main journal> <release journal>}
: "${NEWEST:?NEWEST is not set: the newest migration production has, from state.sh}"

late=$(node -e '
  const read = (f) => require(require("path").resolve(f)).entries;
  const fs = require("fs"), path = require("path");
  const onMain = new Set(read(process.argv[1]).map((e) => e.tag));
  const newest = BigInt(process.argv[3]);
  const dir = path.resolve(path.dirname(process.argv[2]), "..");
  const superseded = (tag) => { try { return /superseded-by:/.test(fs.readFileSync(path.join(dir, tag + ".sql"), "utf8")); } catch { return false; } };
  for (const e of read(process.argv[2])) {
    if (!onMain.has(e.tag) && BigInt(e.when) <= newest && !superseded(e.tag)) console.log(e.tag + " (" + e.when + ")");
  }
' "$main_journal" "$release_journal" "$NEWEST")

if [ -n "$late" ]; then
  list=$(echo "$late" | paste -sd ',' - | sed 's/,/, /g')
  msg="This PR's migration(s) $list are older than production's newest ($NEWEST), so the migrator would skip them. They waited on staging while newer work was released. Keep them, add a new idempotent migration past staging's newest that does the same, mark each old one \"-- superseded-by: <new tag>\", push and add ready-for-staging (docs/staging-queue/README.md, \"A migration that waited on staging\"). Nothing was changed on production."
  echo "::error::$msg"
  echo "❌ $msg" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 1
fi
echo "The PR's new migrations all come after production's newest ($NEWEST)." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
