#!/usr/bin/env bash
# Tests for the two "Production database" checks that decide whether production
# has a release's migrations: newer-than-prod.sh and state.sh --expect-latest.
# No real database by default: a fake `psql` answers from a file. CI runs this
# in the "scope" job (.github/workflows/ci.yml).
#
#   bash scripts/prod-db/checks.test.sh
#   REAL_PG=postgresql://localhost/<empty scratch database> bash scripts/prod-db/checks.test.sh
#     the same cases on a real PostgreSQL (its "drizzle" schema is dropped and recreated)
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
CHECKS="${CHECKS:-$HERE}" # another copy of the scripts, to compare
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
export GITHUB_STEP_SUMMARY="$WORK/summary" ROWS="$WORK/rows"
unset GITHUB_ENV SOURCE
case "${REAL_PG:-}" in
  ""|postgresql://localhost/*|postgresql://localhost:*) ;;
  *) echo "REAL_PG must be on localhost: its drizzle schema is dropped" >&2; exit 2 ;;
esac

if [ -z "${REAL_PG:-}" ]; then
  mkdir -p "$WORK/bin"
  # $ROWS: one "<created_at> <hash>" per line, what production recorded.
  cat > "$WORK/bin/psql" <<'EOF'
#!/usr/bin/env bash
q="${!#}"
case "$q" in
  *"created_at || ' ' || hash"*) cat "$ROWS" ;;
  *"where created_at = "*) awk -v w="${q##*= }" '$1 == w { n++ } END { print n + 0 }' "$ROWS" ;;
  *"count(*) || ' ' || coalesce(max(created_at), 0)"*) awk '{ n++; if ($1 + 0 > m) m = $1 + 0 } END { printf "%d %d\n", n, m }' "$ROWS" ;;
  *) echo "fake psql: unexpected query: $q" >&2; exit 64 ;;
esac
EOF
  chmod +x "$WORK/bin/psql"; export PATH="$WORK/bin:$PATH"
fi
export PROD_DATABASE_URL="${REAL_PG:-postgresql://fake/prod}"

sha() { node -e 'console.log(require("crypto").createHash("sha256").update(require("fs").readFileSync(process.argv[1])).digest("hex"))' "$1"; }
# release <name> <when:tag:sql>… → a drizzle folder with those migrations
release() {
  local d="$WORK/$1/drizzle" m when tag sql list=""; shift
  rm -rf "$d"; mkdir -p "$d/meta"
  for m in "$@"; do
    when=${m%%:*}; m=${m#*:}; tag=${m%%:*}; sql=${m#*:}
    printf '%s\n' "$sql" > "$d/$tag.sql"
    list="${list:+$list,}{\"when\":$when,\"tag\":\"$tag\"}"
  done
  echo "{\"entries\":[$list]}" > "$d/meta/_journal.json"
}
# production <release>/<tag>@<when>… → what production has recorded
production() {
  local r; : > "$ROWS"
  for r in "$@"; do echo "${r##*@} $(sha "$WORK/${r%%/*}/drizzle/$(basename "${r%@*}").sql")" >> "$ROWS"; done
  NEWEST=$(awk '$1 + 0 > m { m = $1 + 0 } END { printf "%d", m }' "$ROWS"); export NEWEST
  [ -n "${REAL_PG:-}" ] || return 0
  {
    echo "drop schema if exists drizzle cascade; create schema drizzle; create table drizzle.__drizzle_migrations (id serial primary key, hash text not null, created_at bigint);"
    awk '{ printf "insert into drizzle.__drizzle_migrations (hash, created_at) values (\x27%s\x27, %s);\n", $2, $1 }' "$ROWS"
  } | psql "$REAL_PG" -X -q -v ON_ERROR_STOP=1 2>/dev/null
}
gate() { bash "$CHECKS/newer-than-prod.sh" "$WORK/main/drizzle/meta/_journal.json" "$WORK/$1/drizzle/meta/_journal.json"; }
after() { bash "$CHECKS/state.sh" "$WORK/$1/drizzle/meta/_journal.json" --expect-latest; }

failed=0 count=0
# check <pass|stop> <text it must print> <what> <command…>
check() {
  local want=$1 text=$2 what=$3 out got; shift 3
  out=$("$@" 2>&1) && got=pass || got=stop
  count=$((count + 1))
  if [ "$got" = "$want" ] && grep -qF -- "$text" <<< "$out"; then echo "ok   $what"
  else failed=$((failed + 1)); echo "FAIL $what (wanted $want + \"$text\", got $got)"; sed 's/^/     /' <<< "$out"; fi
}

release main "100:0001_a:select 1;" "200:0002_b:select 2;"
release pr "100:0001_a:select 1;" "200:0002_b:select 2;" "300:0003_c:select 3;"
release edited "100:0001_a:select 1;" "200:0002_b:select 2;" "300:0003_c:select 33;"
release other "100:0001_a:select 1;" "200:0002_b:select 2;" "400:0004_d:select 4;"
release two "100:0001_a:select 1;" "200:0002_b:select 2;" "300:0003_c:select 3;" "350:0003_x:select 35;"
release replaced "100:0001_a:select 1;" "200:0002_b:select 2;" "300:0003_c:-- superseded-by: 0005_c2" "500:0005_c2:select 5;"

echo "== newer-than-prod.sh"
production main/0001_a@100 main/0002_b@200
check pass "come after production's newest" "a PR's new migration, not on production yet" gate pr
check pass "come after production's newest" "a PR without migrations" gate main
production main/0001_a@100 main/0002_b@200 pr/0003_c@300
check pass "Already on production, the same file byte for byte: 0003_c (300)" "second run: the first run applied this PR's migration (#871)" gate pr
check pass "come after production's newest" "a PR without migrations while another's waits on production" gate main
check stop "earlier version" "the migration was edited after production ran it" gate edited
production main/0001_a@100 main/0002_b@200 other/0004_d@400
check stop "0003_c (300) are older than production's newest" "it waited on staging and production never ran it" gate pr
check pass "come after production's newest" "it waited, and a new migration replaces it" gate replaced
production main/0001_a@100 main/0002_b@200 pr/0003_c@300 other/0004_d@400
check pass "Already on production" "applied earlier; production has moved on since" gate pr
check stop "0003_x (350) are older" "one of two was applied, the other would be skipped" gate two

echo "== state.sh --expect-latest"
production main/0001_a@100 main/0002_b@200
check pass "Not yet on production | none" "production is on the release's newest" after main
check stop "does not have the release's newest" "the release's newest was not applied" after pr
production main/0001_a@100 main/0002_b@200 pr/0003_c@300
check pass "ahead of this release" "main's run while a verified PR waits for its merge (#870)" after main
production main/0001_a@100 main/0002_b@200 other/0004_d@400
check stop "does not have the release's newest" "the release's newest was skipped: production is newer, without it" after pr

echo; echo "$((count - failed)) of $count passed"
[ "$failed" = 0 ]
