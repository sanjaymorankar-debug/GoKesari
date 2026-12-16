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
# A migration production ALREADY RAN is not late. One PR starts this workflow
# more than once (each label the queue adds or removes does): the first run
# migrates production, and the next finds the PR's own migration recorded. On
# 15-Dec-2026 that second run failed #871, whose migration the first had just
# applied, and nothing could be merged into main. "Already ran" means production
# recorded the same timestamp AND the same SHA-256 of the .sql file; the same
# timestamp with another hash is a migration edited afterwards, and still stops.
#
#   PROD_DATABASE_URL=… NEWEST=… newer-than-prod.sh <main's journal> <the PR's journal>
set -euo pipefail
main_journal=${1:?usage: newer-than-prod.sh <main journal> <release journal>}
release_journal=${2:?usage: newer-than-prod.sh <main journal> <release journal>}
: "${NEWEST:?NEWEST is not set: the newest migration production has, from state.sh}"
: "${PROD_DATABASE_URL:?PROD_DATABASE_URL is not set: what production already ran cannot be read}"

# Every migration production recorded: "<when> <sha256 of the .sql file>". Read-only.
recorded=$(psql "$PROD_DATABASE_URL" -X -v ON_ERROR_STOP=1 -tAc "select created_at || ' ' || hash from drizzle.__drizzle_migrations")

# One line per new migration that is not newer than production's newest:
#   applied <tag>   production ran exactly this file
#   edited <tag>    production ran another version of it
#   late <tag>      production never ran it, and the migrator would skip it
found=$(RECORDED="$recorded" node -e '
  const read = (f) => require(require("path").resolve(f)).entries;
  const fs = require("fs"), path = require("path");
  const onMain = new Set(read(process.argv[1]).map((e) => e.tag));
  const newest = BigInt(process.argv[3]);
  const dir = path.resolve(path.dirname(process.argv[2]), "..");
  const superseded = (tag) => { try { return /superseded-by:/.test(fs.readFileSync(path.join(dir, tag + ".sql"), "utf8")); } catch { return false; } };
  const ran = new Map();
  for (const line of process.env.RECORDED.split("\n").filter(Boolean)) {
    const [when, hash] = line.trim().split(" ");
    ran.set(when, (ran.get(when) ?? new Set()).add(hash));
  }
  const sha256 = (tag) => require("crypto").createHash("sha256").update(fs.readFileSync(path.join(dir, tag + ".sql"))).digest("hex");
  for (const e of read(process.argv[2])) {
    if (onMain.has(e.tag) || BigInt(e.when) > newest) continue;
    const hashes = ran.get(String(e.when));
    const name = e.tag + " (" + e.when + ")";
    if (hashes?.has(sha256(e.tag))) console.log("applied " + name);
    else if (superseded(e.tag)) continue;
    else console.log((hashes ? "edited " : "late ") + name);
  }
' "$main_journal" "$release_journal" "$NEWEST")

pick() { sed -n "s/^$1 //p" <<< "$found" | paste -sd ',' - | sed 's/,/, /g'; }
applied=$(pick applied) edited=$(pick edited) list=$(pick late)

if [ -n "$edited" ]; then
  msg="Production recorded another migration, or an earlier version of this PR's, under the timestamp of $edited, so the migrator would skip the PR's file. Put that file back as production ran it and make the change in a new migration past staging's newest (or, if it is another PR's migration, renumber yours: docs/staging-queue/README.md, \"Migration numbers\"). Nothing was changed on production."
  echo "::error::$msg"
  echo "❌ $msg" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 1
fi

if [ -n "$list" ]; then
  msg="This PR's migration(s) $list are older than production's newest ($NEWEST), so the migrator would skip them. They waited on staging while newer work was released. Keep them, add a new idempotent migration past staging's newest that does the same, mark each old one \"-- superseded-by: <new tag>\", push and add ready-for-staging (docs/staging-queue/README.md, \"A migration that waited on staging\"). Nothing was changed on production."
  echo "::error::$msg"
  echo "❌ $msg" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  exit 1
fi
[ -z "$applied" ] || echo "Already on production, the same file byte for byte: $applied." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
echo "The PR's ${applied:+other }new migrations, if any, come after production's newest ($NEWEST)." | tee -a "${GITHUB_STEP_SUMMARY:-/dev/null}"
