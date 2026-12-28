#!/usr/bin/env bash
# Tests for the staging queue's error handling (staging-queue.sh), against a
# fake `gh`: nothing goes to GitHub. Each case gives the fake GitHub its
# answers, runs the queue, and checks its exit status, the calls it made and
# what it printed. CI runs this in the "scope" job (.github/workflows/ci.yml).
#
#   bash scripts/release/staging-queue.test.sh
#
# Needs bash 4+ and jq, as the queue itself does (macOS: brew install bash jq).
set -uo pipefail

if [ "${BASH_VERSINFO[0]}" -lt 4 ] || ! command -v jq >/dev/null; then
  echo "staging-queue.test.sh needs bash 4+ and jq (macOS: brew install bash jq)" >&2; exit 2
fi

QUEUE="$(cd "$(dirname "$0")" && pwd)/staging-queue.sh"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"

# ---------------------------------------------------------------- fake gh
# Answers from $FAKE_ROUTES: lines "METHOD path-glob HTTP-status body", first
# match wins; anything else is a 404. Logs each call to $FAKE_CALLS as
# "METHOD path field…". On an error it behaves like gh: the body on stdout,
# "gh: <message> (HTTP <status>)" on stderr, exit 1.
cat > "$WORK/bin/gh" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = api ] || { echo "fake gh: only 'gh api' is supported" >&2; exit 64; }
shift
method="" path="" filter="" fields=()
while [ $# -gt 0 ]; do
  case "$1" in
    -X) method="$2"; shift 2 ;;
    -H) shift 2 ;;
    -f|-F) fields+=("$2"); shift 2 ;;
    --jq) filter="$2"; shift 2 ;;
    *) path="$1"; shift ;;
  esac
done
[ -n "$method" ] || { [ ${#fields[@]} -gt 0 ] && method=POST || method=GET; }
echo "$method $path ${fields[*]//$'\n'/ }" >> "$FAKE_CALLS"
status=404 body='{"message":"Not Found"}'
while read -r m p s b; do
  if [ "$m" = "$method" ] && [[ "$path" == $p ]]; then status="$s" body="$b"; break; fi
done < "$FAKE_ROUTES"
if [ "$status" -ge 400 ]; then
  echo "$body"
  echo "gh: $(jq -r '.message // "error"' <<<"$body") (HTTP $status)" >&2
  exit 1
fi
if [ -n "$filter" ]; then jq -r "$filter" <<<"$body"; else echo "$body"; fi
EOF
# The test site: /sw.js serves $FAKE_VERSION (a value, or "staging of <repo>":
# whatever that repository's staging is now) and every page answers 200. Not
# set = the site does not answer.
cat > "$WORK/bin/curl" <<'EOF'
#!/usr/bin/env bash
v="${FAKE_VERSION:-}"; [ -n "$v" ] || exit 7
case "$v" in "staging of "*) v="$(git -C "${v#staging of }" rev-parse staging)"; v="${v:0:12}" ;; esac
case "$*" in
  */sw.js*) echo "const VERSION = \"$v\";" ;;
  *) echo "200 0.1" ;;
esac
EOF
chmod +x "$WORK/bin/gh" "$WORK/bin/curl"

# A GitHub that accepts everything, with PR #7 (labelled ready-for-staging,
# 2 commits behind staging) open. Cases put their own answers in front.
read -r -d '' GITHUB <<'EOF'
GET repos/acme/shop 200 {"permissions":{"admin":false,"push":true,"pull":true}}
POST repos/acme/shop/labels 422 {"message":"Validation Failed","errors":[{"resource":"Label","code":"already_exists","field":"name"}]}
GET repos/acme/shop/labels/* 200 {"name":"label"}
GET repos/acme/shop/issues?state=open&labels=staging-queue-paused* 200 []
GET repos/acme/shop/issues?state=open&labels=staging-queue-tracker* 200 [{"number":340}]
GET repos/acme/shop/issues?state=closed* 200 []
GET repos/acme/shop/pulls?state=open* 200 [{"number":7,"draft":false,"title":"Feature x","head":{"sha":"aaaa111","ref":"feature/x"},"updated_at":"2026-11-03T12:00:00Z","labels":[{"name":"ready-for-staging"}]}]
GET repos/acme/shop/pulls/7 200 {"number":7,"state":"open","head":{"sha":"aaaa111","ref":"feature/x"},"mergeable":true}
GET repos/acme/shop/compare/staging...aaaa111 200 {"behind_by":2}
GET repos/acme/shop/commits/aaaa111/check-runs* 200 {"check_runs":[{"id":1,"name":"test","status":"completed","conclusion":"success","app":{"slug":"github-actions"}}]}
GET repos/acme/shop/actions/runs?branch=staging* 200 {"workflow_runs":[]}
PUT repos/acme/shop/pulls/7/update-branch 202 {"message":"Updating pull request branch."}
PATCH repos/acme/shop/issues/* 200 {}
POST repos/acme/shop/issues/*/labels 200 []
DELETE repos/acme/shop/issues/*/labels/* 200 []
POST repos/acme/shop/issues/*/comments 201 {}
EOF
UP_TO_DATE='GET repos/acme/shop/compare/staging...aaaa111 200 {"behind_by":0}'
NOTHING_OPEN='GET repos/acme/shop/pulls?state=open* 200 []'
FORBIDDEN='{"message":"Resource not accessible by personal access token","documentation_url":"https://docs.github.com/rest","status":"403"}'

# ---------------------------------------------------------------- runner
CASE="" STATUS=0 OUT="" CALLS="" passed=0 failed=0 case_failed=0
run_case() { # $1 = name, $2 = answers in front of $GITHUB, then VAR=value… for the queue
  CASE="$1" case_failed=0
  local dir="$WORK/$1" t=()
  mkdir -p "$dir"; : > "$dir/calls"; : > "$dir/summary"
  printf '%s\n%s\n' "$2" "$GITHUB" > "$dir/routes"
  shift 2
  command -v timeout >/dev/null && t=(timeout 120)
  ${t[@]+"${t[@]}"} env PATH="$WORK/bin:$PATH" FAKE_ROUTES="$dir/routes" FAKE_CALLS="$dir/calls" \
    GH_TOKEN=fake GITHUB_REPOSITORY=acme/shop GITHUB_STEP_SUMMARY="$dir/summary" DRY_RUN=0 \
    QUEUE_SITE=http://127.0.0.1:9 QUEUE_QA_SCRIPT= QUEUE_RUN_URL= QUEUE_CI_WAIT=5 \
    QUEUE_RUNS_WAIT=5 QUEUE_DEPLOY_WAIT=5 QUEUE_CHECK_EVERY=0 "$@" bash "$QUEUE" > "$dir/out" 2>&1
  STATUS=$?
  OUT="$(cat "$dir/out" "$dir/summary")" CALLS="$(cat "$dir/calls")"
}
check() { # $1 = what, then a command that must succeed
  local what="$1"; shift
  if "$@"; then passed=$((passed + 1)); return; fi
  failed=$((failed + 1)) case_failed=1
  echo "FAIL [$CASE] $what" >&2
}
end_case() {
  [ "$case_failed" = 0 ] && { echo "ok   $CASE"; return; }
  printf '%s\n' "--- exit $STATUS; output:" "$OUT" "--- calls:" "$CALLS" "---" >&2
}
exits() { [ "$STATUS" = "$1" ]; }
said() { grep -qF -- "$1" <<<"$OUT"; }
called() { grep -qE -- "$1" <<<"$CALLS"; }
not_called() { ! called "$1"; }
WRITES='^(POST|PUT|PATCH|DELETE) '

# ---------------------------------------------------------------- cases
run_case idle "$NOTHING_OPEN"
check "exits 0" exits 0
check "updates the tracker issue" called '^PATCH repos/acme/shop/issues/340 '
end_case

# Q-2: the token's user cannot push.
run_case no-push 'GET repos/acme/shop 200 {"permissions":{"admin":false,"push":false,"pull":true}}'
check "exits 1" exits 1
check "says why" said "STAGING_QUEUE_TOKEN has no write access to acme/shop"
check "writes nothing" not_called "$WRITES"
end_case

# Q-2, 3 Nov 2026: the token can read, but GitHub refuses every write.
run_case read-only-token "POST repos/acme/shop/labels 403 $FORBIDDEN
POST repos/acme/shop/issues* 403 $FORBIDDEN
PATCH repos/acme/shop/issues/* 403 $FORBIDDEN
DELETE repos/acme/shop/issues/* 403 $FORBIDDEN
PUT repos/acme/shop/pulls/* 403 $FORBIDDEN"
check "exits 1" exits 1
check "says why" said "STAGING_QUEUE_TOKEN cannot write to acme/shop (HTTP 403: Resource not accessible by personal access token)"
check "stops after the write check" not_called '^(PUT|PATCH|DELETE) |^POST repos/acme/shop/issues'
end_case

# Q-2: the write check passes, then GitHub refuses a write: the run fails and
# no PR is started.
run_case write-refused "PATCH repos/acme/shop/issues/* 403 $FORBIDDEN"
check "exits 1" exits 1
check "reports the refused write" said "GitHub refused a write: gh api -X PATCH repos/acme/shop/issues/340 → HTTP 403: Resource not accessible by personal access token"
check "starts no PR" not_called '^(PUT|DELETE) |^POST repos/acme/shop/issues/7/'
end_case

# Q-3: no tracker issue yet, and GitHub refuses to open one.
run_case tracker-not-opened "$NOTHING_OPEN
GET repos/acme/shop/issues?state=open&labels=staging-queue-tracker* 200 []
POST repos/acme/shop/issues 403 $FORBIDDEN"
check "exits 1" exits 1
check "reports it" said "could not find or open the issue labelled staging-queue-tracker"
check "never patches an issue" not_called '^PATCH '
end_case

# Q-4: GitHub refuses to update the branch (403): #7 stays queued, run fails.
run_case update-branch-403 "PUT repos/acme/shop/pulls/7/update-branch 403 $FORBIDDEN"
check "exits 1" exits 1
check "logs the error" said "#7 left queued: could not update its branch (HTTP 403: Resource not accessible by personal access token)"
check "does not block #7" not_called 'labels\[\]=staging-blocked'
check "keeps ready-for-staging" not_called '^DELETE repos/acme/shop/issues/7/labels/ready-for-staging'
check "does not comment on #7" not_called '^POST repos/acme/shop/issues/7/comments'
end_case

# Q-4: the branch moved since it was read (422, no conflict): the same.
run_case update-branch-stale "PUT repos/acme/shop/pulls/7/update-branch 422 {\"message\":\"expected head sha didn't match current head ref.\"}"
check "exits 1" exits 1
check "logs the error" said "#7 left queued: could not update its branch (HTTP 422: expected head sha didn't match current head ref.)"
check "does not block #7" not_called 'labels\[\]=staging-blocked'
check "keeps ready-for-staging" not_called '^DELETE repos/acme/shop/issues/7/labels/ready-for-staging'
end_case

# Q-4: a real merge conflict blocks #7, and the run still succeeds.
run_case update-branch-conflict 'PUT repos/acme/shop/pulls/7/update-branch 422 {"message":"merge conflict between base and head"}'
check "exits 0" exits 0
check "blocks #7" called '^POST repos/acme/shop/issues/7/labels labels\[\]=staging-blocked'
check "removes ready-for-staging" called '^DELETE repos/acme/shop/issues/7/labels/ready-for-staging'
check "asks its session to resolve the conflict" called '^POST repos/acme/shop/issues/7/comments body=.*\(merge conflict\)'
end_case

# Q-4: other wording, but GitHub says #7 cannot merge: also a conflict.
run_case update-branch-unmergeable 'PUT repos/acme/shop/pulls/7/update-branch 422 {"message":"Validation Failed"}
GET repos/acme/shop/pulls/7 200 {"number":7,"state":"open","head":{"sha":"aaaa111","ref":"feature/x"},"mergeable":false}'
check "exits 0" exits 0
check "blocks #7" called '^POST repos/acme/shop/issues/7/labels labels\[\]=staging-blocked'
end_case

# Migration numbers: a conflict in drizzle/meta/_journal.json alone is
# renumbered and pushed by the queue (README, "Migration numbers"). A local
# bare repository stands in for GitHub's git side (QUEUE_GIT_URL).
REMOTE="$WORK/remote.git" SEED="$WORK/seed"
git init -q --bare "$REMOTE"
git init -q -b staging "$SEED"
sg() { git -C "$SEED" -c user.name=t -c user.email=t@t "$@"; }
journal() { # tags… → drizzle/meta/_journal.json in the seed repo
  mkdir -p "$SEED/drizzle/meta"
  jq -n '{version:"7",dialect:"postgresql",entries:[$ARGS.positional|to_entries[]|{idx:.key,version:"7",when:(1000+.key),tag:.value,breakpoints:true}]}' \
    --args "$@" > "$SEED/drizzle/meta/_journal.json"
}
journal 0000_init; echo init > "$SEED/drizzle/0000_init.sql"; echo base > "$SEED/app.txt"
sg add -A; sg commit -qm base
sg switch -qc feature/x; journal 0000_init 0001_topups; echo '-- 0001_topups' > "$SEED/drizzle/0001_topups.sql"
sg add -A; sg commit -qm feature
sg switch -qc feature/y staging; journal 0000_init 0001_other; echo x > "$SEED/drizzle/0001_other.sql"; echo theirs > "$SEED/app.txt"
sg add -A; sg commit -qm other
sg switch -q staging; journal 0000_init 0001_tax; echo tax > "$SEED/drizzle/0001_tax.sql"; echo ours > "$SEED/app.txt"
sg add -A; sg commit -qm tax
sg push -q "$REMOTE" staging feature/x feature/y
X_SHA="$(sg rev-parse feature/x)" Y_SHA="$(sg rev-parse feature/y)"
own_pr() { # $1 ref, $2 sha: #7 as a branch of this repository
  echo "GET repos/acme/shop/pulls/7 200 {\"number\":7,\"state\":\"open\",\"head\":{\"sha\":\"$2\",\"ref\":\"$1\",\"repo\":{\"full_name\":\"acme/shop\"}},\"mergeable\":true}
GET repos/acme/shop/compare/staging...$2 200 {\"behind_by\":1}
PUT repos/acme/shop/pulls/7/update-branch 422 {\"message\":\"merge conflict between base and head\"}
GET repos/acme/shop/commits/*/check-runs* 200 {\"check_runs\":[{\"id\":1,\"name\":\"test\",\"status\":\"completed\",\"conclusion\":\"success\",\"app\":{\"slug\":\"github-actions\"}}]}
PUT repos/acme/shop/pulls/7/merge 405 {\"message\":\"Pull Request is not mergeable\"}"
}

run_case renumber-journal-only "$(own_pr feature/x "$X_SHA")" QUEUE_GIT_URL="$REMOTE"
NEW_SHA="$(git -C "$REMOTE" rev-parse feature/x)"
check "exits 0" exits 0
check "pushes a merge onto the branch" [ "$(git -C "$REMOTE" rev-parse "$NEW_SHA^1")" = "$X_SHA" ]
check "the migration follows staging's" eval '[ "$(git -C "$REMOTE" show feature/x:drizzle/0002_topups.sql)" = "-- 0002_topups" ]'
check "journal is contiguous" eval '[ "$(git -C "$REMOTE" show feature/x:drizzle/meta/_journal.json | jq -c "[.entries[]|.tag]")" = "[\"0000_init\",\"0001_tax\",\"0002_topups\"]" ]'
check "tells the PR" called '^POST repos/acme/shop/issues/7/comments body=.*migrations renumbered|^POST repos/acme/shop/issues/7/comments body=.*renumbered this PR'
check "does not block #7" not_called 'labels\[\]=staging-blocked'
check "goes on to merge the new head" called "^PUT repos/acme/shop/pulls/7/merge merge_method=merge sha=$NEW_SHA"
end_case

run_case renumber-other-conflict "$(own_pr feature/y "$Y_SHA")" QUEUE_GIT_URL="$REMOTE"
check "exits 0" exits 0
check "pushes nothing" [ "$(git -C "$REMOTE" rev-parse feature/y)" = "$Y_SHA" ]
check "blocks #7" called '^POST repos/acme/shop/issues/7/labels labels\[\]=staging-blocked'
check "names the conflicting files" said "conflicts beyond the migration journal: app.txt"
end_case

# GitHub refuses the merge with 403: not labelled testing, run fails.
run_case merge-403 "$UP_TO_DATE
PUT repos/acme/shop/pulls/7/merge 403 $FORBIDDEN"
check "exits 1" exits 1
check "reports the refused merge" said "GitHub refused a write: gh api -X PUT repos/acme/shop/pulls/7/merge → HTTP 403"
check "does not label #7 testing" not_called 'labels\[\]=staging-testing'
check "keeps ready-for-staging" not_called '^DELETE repos/acme/shop/issues/7/labels/ready-for-staging'
end_case

# 405 (not mergeable right now) is retried on the next trigger, as before.
run_case merge-405 "$UP_TO_DATE
PUT repos/acme/shop/pulls/7/merge 405 {\"message\":\"Pull Request is not mergeable\"}"
check "exits 0" exits 0
check "comments the refusal" called '^POST repos/acme/shop/issues/7/comments body=.*GitHub refused the merge \(HTTP 405: Pull Request is not mergeable\)'
end_case

# DRY_RUN=1 writes nothing and reports what it would do.
run_case dry-run-behind "" DRY_RUN=1
check "exits 0" exits 0
check "writes nothing" not_called "$WRITES"
check "reports the branch update" said "DRY RUN: gh api -X PUT repos/acme/shop/pulls/7/update-branch -f expected_head_sha=aaaa111"
end_case

run_case dry-run-up-to-date "$UP_TO_DATE" DRY_RUN=1
check "exits 0" exits 0
check "writes nothing" not_called "$WRITES"
check "reports the merge" said "DRY RUN: would merge #7 at aaaa111"
end_case

# 7 Nov 2026 (#363): the merge's push CI had passed, but the release PR
# (staging → main) ran its CI on the same sha and was still running. Only push
# runs count, in "staging busy" and in the merge's runs: the queue goes on to
# the deploy step instead of timing out on step 4.
RUNS_F971899="$(jq -c . "$(dirname "$QUEUE")/fixtures/actions-runs-f971899.json")"
MERGED_F971899='PUT repos/acme/shop/pulls/7/merge 200 {"sha":"f971899b7d74979fbe58d6d14b6ad5b2bdfb583c","merged":true}'
run_case release-pr-ci-running "$UP_TO_DATE
$MERGED_F971899
GET repos/acme/shop/actions/runs?branch=staging* 200 $RUNS_F971899
GET repos/acme/shop/actions/runs?head_sha=f971899b7d74979fbe58d6d14b6ad5b2bdfb583c* 200 $RUNS_F971899"
check "staging not busy with release-PR CI" eval '! said "staging busy"'
check "passes the merge's push runs" said "staging runs passed: CI, Sandbox payment"
check "does not wait on the release PR" eval '! said "staging runs still running"'
check "goes on to the deploy step" said "no answer from"
end_case

# A push run of the merge still running is still waited for.
PUSH_CI_RUNNING="$(jq -c '.workflow_runs |= map(if .event == "push" and .name == "CI" then .status = "in_progress" | .conclusion = null else . end)' <<<"$RUNS_F971899")"
run_case push-ci-running "$UP_TO_DATE
$MERGED_F971899
GET repos/acme/shop/actions/runs?head_sha=f971899b7d74979fbe58d6d14b6ad5b2bdfb583c* 200 $PUSH_CI_RUNNING"
check "times out on step 4" said "staging runs: staging runs still running after"
end_case

# Option A (owner, 20 Nov 2026): #7 is 2 commits behind staging (head
# bbbb222, whose push runs passed); staging's new commits change other files
# than #7 does. #7 is merged as it is, without updating its branch.
OPTION_A='GET repos/acme/shop/branches/staging 200 {"commit":{"sha":"bbbb222"}}
GET repos/acme/shop/actions/runs?head_sha=bbbb222* 200 {"workflow_runs":[{"id":11,"name":"CI","event":"push","status":"completed","conclusion":"success"},{"id":12,"name":"Test database","event":"push","status":"completed","conclusion":"skipped"},{"id":13,"name":"CI","event":"pull_request","status":"in_progress","conclusion":null}]}
GET repos/acme/shop/compare/staging...aaaa111 200 {"behind_by":2,"files":[{"filename":"src/feature-x.ts"},{"filename":"src/new-name.ts","previous_filename":"src/old-name.ts"},{"filename":"drizzle/0079_x.sql"}]}
GET repos/acme/shop/compare/aaaa111...bbbb222 200 {"files":[{"filename":"src/other.ts"},{"filename":"docs/other.md"}]}'
theirs() { echo "GET repos/acme/shop/compare/aaaa111...bbbb222 200 $1"; }

run_case behind-merged-as-is "$OPTION_A
$MERGED_F971899
GET repos/acme/shop/actions/runs?head_sha=f971899b7d74979fbe58d6d14b6ad5b2bdfb583c* 200 $RUNS_F971899"
check "says why" said "merging it as it is, without updating the branch (option A)"
check "does not update the branch" not_called 'update-branch'
check "merges the head that passed CI" called '^PUT repos/acme/shop/pulls/7/merge merge_method=merge sha=aaaa111'
check "tells the PR it was merged as it was" called '^POST repos/acme/shop/issues/7/comments body=.*merged as it was, without updating the branch'
check "then tests the merge as usual" said "staging runs passed: CI, Sandbox payment"
end_case

run_case dry-run-as-is "$OPTION_A" DRY_RUN=1
check "exits 0" exits 0
check "writes nothing" not_called "$WRITES"
check "would merge the head as it is" said "DRY RUN: would merge #7 at aaaa111"
end_case

# Each of these sends #7 the old way: update the branch, wait for CI again.
# (Dry runs, so the update is reported instead of waited for.)
updates_branch() {
  check "updates the branch" said "DRY RUN: gh api -X PUT repos/acme/shop/pulls/7/update-branch -f expected_head_sha=aaaa111"
  check "does not merge as it is" eval '! said "merging it as it is"'
}

run_case as-is-same-file "$(theirs '{"files":[{"filename":"src/other.ts"},{"filename":"src/feature-x.ts"}]}')
$OPTION_A" DRY_RUN=1
updates_branch
check "names the shared file" said "staging changed files this PR changes too (src/feature-x.ts)"
end_case

run_case as-is-renamed-file "$(theirs '{"files":[{"filename":"src/old-name.ts"}]}')
$OPTION_A" DRY_RUN=1
updates_branch
check "counts the old name of a renamed file" said "(src/old-name.ts)"
end_case

run_case as-is-both-migrations "$(theirs '{"files":[{"filename":"drizzle/0079_y.sql"},{"filename":"drizzle/meta/0079_snapshot.json"}]}')
$OPTION_A" DRY_RUN=1
updates_branch
check "says why" said "staging and this PR both change drizzle/ (migrations)"
end_case

run_case as-is-staging-ci-failed 'GET repos/acme/shop/actions/runs?head_sha=bbbb222* 200 {"workflow_runs":[{"id":11,"name":"CI","event":"push","status":"completed","conclusion":"failure"}]}
'"$OPTION_A" DRY_RUN=1
updates_branch
check "says why" said "staging's push runs on bbbb222: failed"
end_case

run_case as-is-staging-ci-running 'GET repos/acme/shop/actions/runs?head_sha=bbbb222* 200 {"workflow_runs":[{"id":11,"name":"CI","event":"push","status":"in_progress","conclusion":null}]}
'"$OPTION_A" DRY_RUN=1
updates_branch
check "says why" said "staging's push runs on bbbb222: still running"
end_case

run_case as-is-no-staging-ci 'GET repos/acme/shop/actions/runs?head_sha=bbbb222* 200 {"workflow_runs":[{"id":13,"name":"CI","event":"pull_request","status":"completed","conclusion":"success"}]}
'"$OPTION_A" DRY_RUN=1
updates_branch
check "says why" said "staging's push runs on bbbb222: no CI run"
end_case

run_case as-is-300-files "$(theirs "$(jq -nc '{files: [range(300) | {filename: "src/f\(.).ts"}]}')")
$OPTION_A" DRY_RUN=1
updates_branch
end_case

run_case as-is-api-error "GET repos/acme/shop/compare/aaaa111...bbbb222 500 {\"message\":\"Server Error\"}
$OPTION_A" DRY_RUN=1
updates_branch
end_case

run_case as-is-switched-off "$OPTION_A" DRY_RUN=1 QUEUE_SKIP_UPDATE=0
updates_branch
check "does not look at staging" not_called 'branches/staging'
end_case

# 20 Nov 2026: GitHub stopped a run at 350 min during #420's guest QA, so #420
# never got a verdict. A run past its time budget starts no new PR and hands
# the queue over to the next run.
run_case run-budget-used "" QUEUE_RUN_BUDGET=0
check "exits 0" exits 0
check "says why" said "run time budget reached"
check "starts no PR" not_called 'repos/acme/shop/(pulls/7|compare/|issues/7/)'
check "tells the tracker" called '^PATCH repos/acme/shop/issues/340 body=.*handing over — #7 is next'
end_case

run_case run-budget-left "$UP_TO_DATE" DRY_RUN=1 QUEUE_RUN_BUDGET=3600
check "still takes the PR" said "DRY RUN: would merge #7 at aaaa111"
check "does not hand over" eval '! said "run time budget reached"'
end_case

# Batches (README, "Batches"): with QUEUE_BATCH_SIZE > 1, two queued PRs whose
# checks passed are merged onto staging in one branch, tested as one PR (#90),
# and that PR is merged. The fake site never answers, so the batch fails at the
# deploy step: that also shows the pause path.
sg switch -q staging; S_SHA="$(sg rev-parse staging)"
sg switch -qc feature/b1 staging; echo one > "$SEED/b1.txt"; sg add -A; sg commit -qm b1
sg switch -qc feature/b2 staging; echo two > "$SEED/b2.txt"; sg add -A; sg commit -qm b2
sg switch -q staging; sg push -q "$REMOTE" feature/b1 feature/b2
B1="$(sg rev-parse feature/b1)" B2="$(sg rev-parse feature/b2)"
pr_json() { echo "{\"number\":$1,\"state\":\"open\",\"draft\":false,\"title\":\"B$1\",\"updated_at\":\"2026-11-25T09:00:00Z\",\"labels\":[{\"name\":\"ready-for-staging\"}],\"head\":{\"sha\":\"$2\",\"ref\":\"$3\",\"repo\":{\"full_name\":\"acme/shop\"}},\"mergeable\":true}"; }
BATCH="GET repos/acme/shop/pulls?state=open* 200 [$(pr_json 7 "$B1" feature/b1),$(pr_json 8 "$B2" feature/b2)]
GET repos/acme/shop/pulls/7 200 $(pr_json 7 "$B1" feature/b1)
GET repos/acme/shop/pulls/8 200 $(pr_json 8 "$B2" feature/b2)
GET repos/acme/shop/compare/staging...* 200 {\"behind_by\":0}
GET repos/acme/shop/branches/staging 200 {\"commit\":{\"sha\":\"$S_SHA\"}}
GET repos/acme/shop/commits/$B1/check-runs* 200 {\"check_runs\":[{\"id\":1,\"name\":\"test\",\"status\":\"completed\",\"conclusion\":\"success\",\"app\":{\"slug\":\"github-actions\"}}]}
GET repos/acme/shop/commits/$B2/check-runs* 200 {\"check_runs\":[{\"id\":1,\"name\":\"test\",\"status\":\"completed\",\"conclusion\":\"success\",\"app\":{\"slug\":\"github-actions\"}}]}
POST repos/acme/shop/pulls 201 {\"number\":90}
PATCH repos/acme/shop/pulls/90 200 {}
DELETE repos/acme/shop/git/refs/heads/* 204 {}
GET repos/acme/shop/pulls/90 200 {\"number\":90,\"merge_commit_sha\":\"tttt000\"}
GET repos/acme/shop/git/commits/tttt000 200 {\"tree\":{\"sha\":\"tree1\"}}
GET repos/acme/shop/git/commits/abcd999 200 {\"tree\":{\"sha\":\"tree1\"}}
PUT repos/acme/shop/pulls/90/merge 200 {\"sha\":\"abcd999\"}
GET repos/acme/shop/actions/runs?head_sha=abcd999* 200 {\"workflow_runs\":[{\"id\":21,\"name\":\"Test database\",\"event\":\"push\",\"status\":\"completed\",\"conclusion\":\"success\"},{\"id\":22,\"name\":\"CI\",\"event\":\"push\",\"status\":\"in_progress\",\"conclusion\":null}]}
PUT repos/acme/shop/pulls/7/merge 405 {\"message\":\"Pull Request is not mergeable\"}
PUT repos/acme/shop/pulls/8/merge 405 {\"message\":\"Pull Request is not mergeable\"}"
BATCH_CI_OK='GET repos/acme/shop/commits/*/check-runs* 200 {"check_runs":[{"id":2,"name":"test","status":"completed","conclusion":"success","app":{"slug":"github-actions"}}]}'
BATCH_CI_RED='GET repos/acme/shop/commits/*/check-runs* 200 {"check_runs":[{"id":2,"name":"test","status":"completed","conclusion":"failure","app":{"slug":"github-actions"}}]}'

run_case batch-merged-then-deploy-fails "$BATCH
$BATCH_CI_OK" QUEUE_GIT_URL="$REMOTE" QUEUE_BATCH_SIZE=4
BATCH_REF="$(git -C "$REMOTE" for-each-ref --format='%(refname:short)' 'refs/heads/queue/batch-*' | head -1)"
check "exits 1 (paused)" exits 1
check "pushes a batch branch" [ -n "$BATCH_REF" ]
check "the batch has both PRs" eval '[ "$(git -C "$REMOTE" show "$BATCH_REF:b1.txt")$(git -C "$REMOTE" show "$BATCH_REF:b2.txt")" = onetwo ]'
check "opens one batch PR into staging" called '^POST repos/acme/shop/pulls title=Staging queue batch: #7, #8 head=queue/batch-.* base=staging'
check "merges the batch PR, not #7 or #8" called '^PUT repos/acme/shop/pulls/90/merge merge_method=merge'
check "does not merge #7 on its own" not_called '^PUT repos/acme/shop/pulls/7/merge'
check "skips staging's CI on the tested tree" said "not waiting for staging's CI again"
check "fails at the deploy, not at the runs" said "no answer from"
check "labels #7 failed" called '^POST repos/acme/shop/issues/7/labels labels\[\]=staging-failed'
check "labels #8 failed" called '^POST repos/acme/shop/issues/8/labels labels\[\]=staging-failed'
check "pauses the queue" called '^POST repos/acme/shop/issues title=Staging queue paused — batch failed'
end_case

run_case batch-ci-fails "$BATCH
$BATCH_CI_RED" QUEUE_GIT_URL="$REMOTE" QUEUE_BATCH_SIZE=4
check "exits 0 (nothing paused)" exits 0
check "closes the batch PR" called '^PATCH repos/acme/shop/pulls/90 state=closed'
check "does not merge the batch" not_called '^PUT repos/acme/shop/pulls/90/merge'
check "then tries #7 on its own" called '^PUT repos/acme/shop/pulls/7/merge'
check "and #8 on its own" called '^PUT repos/acme/shop/pulls/8/merge'
check "no pause issue" not_called '^POST repos/acme/shop/issues title='
end_case

run_case batch-dry-run "$BATCH
$BATCH_CI_OK" QUEUE_GIT_URL="$REMOTE" QUEUE_BATCH_SIZE=4 DRY_RUN=1
check "exits 0" exits 0
check "writes nothing" not_called "$WRITES"
check "reports the batch" said "DRY RUN: would test #7, #8 together"
end_case

run_case batch-off-by-default "$BATCH
$BATCH_CI_OK" QUEUE_GIT_URL="$REMOTE" DRY_RUN=1
check "no batch" eval '! said "batch:"'
check "one at a time" said "DRY RUN: would merge #7"
end_case

# Known failures: with QUEUE_CONTINUE_ON_FAIL=1 a failure on staging opens the
# issue "(queue continues)" and the run goes on instead of stopping.
run_case continue-on-fail "$UP_TO_DATE
PUT repos/acme/shop/pulls/7/merge 200 {\"sha\":\"abcd111\"}
GET repos/acme/shop/actions/runs?head_sha=abcd111* 200 {\"workflow_runs\":[{\"id\":1,\"name\":\"CI\",\"event\":\"push\",\"status\":\"completed\",\"conclusion\":\"success\"}]}
POST repos/acme/shop/issues 201 {\"number\":77}" QUEUE_CONTINUE_ON_FAIL=1
check "labels #7 failed" called '^POST repos/acme/shop/issues/7/labels labels\[\]=staging-failed'
check "opens the issue, saying the queue continues" called '^POST repos/acme/shop/issues title=Staging queue: #7 failed on test.gokesari.com \(queue continues\)'
check "tells #7 the queue goes on" called 'issues/7/comments body=.*The queue goes on testing the next PRs'
check "does not say paused" eval '! said "PAUSED — #7"'
end_case

# One PR from CI to production (owner, 12-Dec-2026): PRs into main stay open;
# the queue merges their head into staging by a push, never staging into them.
# REMOTE1: main has 0000_init; staging = main + 0001_tax (not released) + app.txt "staging".
REMOTE1="$WORK/one.git" SEED1="$WORK/seed1"
git init -q --bare "$REMOTE1"; git init -q -b main "$SEED1"
s1() { git -C "$SEED1" -c user.name=t -c user.email=t@t "$@"; }
j1() { mkdir -p "$SEED1/drizzle/meta"
  jq -n '{version:"7",dialect:"postgresql",entries:[$ARGS.positional|to_entries[]|{idx:(.value[0:4]|tonumber),version:"7",when:(1000+(.value[0:4]|tonumber)),tag:.value,breakpoints:true}]}' \
    --args "$@" > "$SEED1/drizzle/meta/_journal.json"; }
j1 0000_init; echo init > "$SEED1/drizzle/0000_init.sql"; echo base > "$SEED1/app.txt"; echo a > "$SEED1/a.txt"
s1 add -A; s1 commit -qm base
s1 switch -qc staging; j1 0000_init 0001_tax; echo tax > "$SEED1/drizzle/0001_tax.sql"; echo staging > "$SEED1/app.txt"
s1 add -A; s1 commit -qm "not released yet"
s1 switch -qc feature/m main; j1 0000_init 0001_topups; echo '-- 0001_topups' > "$SEED1/drizzle/0001_topups.sql"
s1 add -A; s1 commit -qm "feature with a migration"
s1 switch -qc feature/n main; echo n > "$SEED1/n.txt"; s1 add -A; s1 commit -qm "feature without one"
s1 switch -qc feature/c main; echo mine > "$SEED1/app.txt"; s1 commit -qam "conflicts with staging"
s1 push -q "$REMOTE1" main staging feature/m feature/n feature/c
M_SHA="$(s1 rev-parse feature/m)" N_SHA="$(s1 rev-parse feature/n)" C_SHA="$(s1 rev-parse feature/c)" ST1="$(s1 rev-parse staging)"
one_pr() { # $1 PR, $2 branch, $3 sha → routes for one PR into main
  echo "GET repos/acme/shop/pulls?state=open* 200 [{\"number\":$1,\"draft\":false,\"title\":\"One $1\",\"base\":{\"ref\":\"main\"},\"head\":{\"sha\":\"$3\",\"ref\":\"$2\"},\"updated_at\":\"2026-12-12T12:00:00Z\",\"labels\":[{\"name\":\"ready-for-staging\"}]}]
GET repos/acme/shop/pulls/$1 200 {\"number\":$1,\"state\":\"open\",\"base\":{\"ref\":\"main\"},\"head\":{\"sha\":\"$3\",\"ref\":\"$2\",\"repo\":{\"full_name\":\"acme/shop\"}},\"labels\":[{\"name\":\"ready-for-staging\"}],\"mergeable\":true}
GET repos/acme/shop/commits/$3/check-runs* 200 {\"check_runs\":[{\"id\":1,\"name\":\"test\",\"status\":\"completed\",\"conclusion\":\"success\",\"app\":{\"slug\":\"github-actions\"}},{\"id\":2,\"name\":\"prod-db\",\"status\":\"completed\",\"conclusion\":\"failure\",\"app\":{\"slug\":\"github-actions\"}}]}"
}

run_case one-pr-renumbers-own-branch "$(one_pr 11 feature/m "$M_SHA")" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1
check "exits 0" exits 0
check "ignores the red prod-db check" eval '! said "blocked"'
check "pushes the renumbering to the PR's branch" eval '[ "$(git -C "$REMOTE1" rev-parse feature/m)" != "$M_SHA" ]'
check "numbers it past staging" eval 'git -C "$REMOTE1" show feature/m:drizzle/0002_topups.sql >/dev/null 2>&1'
check "takes nothing of staging" eval '! git -C "$REMOTE1" show feature/m:drizzle/0001_tax.sql >/dev/null 2>&1'
check "journal has a gap, not staging's entry" eval '[ "$(git -C "$REMOTE1" show feature/m:drizzle/meta/_journal.json | jq -r "[.entries[].tag]|join(\",\")")" = 0000_init,0002_topups ]'
check "does not touch staging" eval '[ "$(git -C "$REMOTE1" rev-parse staging)" = "$ST1" ]'
check "tells the PR" called '^POST repos/acme/shop/issues/11/comments body=.*renumbered them past `staging`.s \*\*on this branch\*\*'
check "leaves it queued" not_called '^DELETE repos/acme/shop/issues/11/labels/ready-for-staging'
end_case

run_case one-pr-merged-then-fails "$(one_pr 12 feature/n "$N_SHA")
GET repos/acme/shop/actions/runs?head_sha=* 200 {\"workflow_runs\":[{\"id\":1,\"name\":\"CI\",\"event\":\"push\",\"status\":\"completed\",\"conclusion\":\"success\"}]}" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1
check "exits 1 (paused)" exits 1
check "pushes a merge onto staging" eval '[ "$(git -C "$REMOTE1" rev-parse staging^1)" = "$ST1" ] && [ "$(git -C "$REMOTE1" rev-parse staging^2)" = "$N_SHA" ]'
check "names the PR in the merge" eval 'git -C "$REMOTE1" log -1 --format=%s staging | grep -q "Merge pull request #12 from feature/n into staging"'
check "leaves the PR branch alone" eval '[ "$(git -C "$REMOTE1" rev-parse feature/n)" = "$N_SHA" ]'
check "never merges the PR through GitHub" not_called '^PUT repos/acme/shop/pulls/12/merge'
check "never closes it" not_called '^PATCH repos/acme/shop/pulls/12'
check "labels it testing" called '^POST repos/acme/shop/issues/12/labels labels\[\]=staging-testing'
check "says it stays open" called '^POST repos/acme/shop/issues/12/comments body=.*This PR stays open'
check "labels it failed" called '^POST repos/acme/shop/issues/12/labels labels\[\]=staging-failed'
check "asks for the fix on the same branch" called '^POST repos/acme/shop/issues/12/comments body=.*on this same branch'
check "sets no verified status" not_called '^POST repos/acme/shop/statuses/'
end_case

# #885 (17-Dec-2026): git refused a merge with no file left unmerged, and the queue only
# said "git could not merge it". merge_reason gives git's own words (credentials hidden).
eval "$(sed -n '/^merge_reason() {/,/^}/p' "$QUEUE")"
mr_case() { # $1 what, $2 expected, $3 git output, $4 mode
  local got; got="$(merge_reason "$3" "${4:-}")"
  if [ "$got" = "$2" ]; then echo "ok   merge_reason: $1"; passed=$((passed + 1))
  else echo "FAIL merge_reason: $1 — got: $got" >&2; failed=$((failed + 1)); fi
}
mr_case "picks git's error line" "fatal: refusing to merge unrelated histories" $'\nhint: x\nfatal: refusing to merge unrelated histories'
mr_case "first error wins" "error: Your local changes to the following files would be overwritten by merge:" $'error: Your local changes to the following files would be overwritten by merge:\n\tsrc/a.ts\nfatal: x'
mr_case "hides a token in a URL" "fatal: unable to access 'https://[hidden]@github.com/x/': 403" "fatal: unable to access 'https://x-access-token:ghs_abc123@github.com/x/': 403"
mr_case "hides an auth header" "fatal: AUTHORIZATION: [hidden] rejected" "fatal: AUTHORIZATION: basic eDpTRUNSRVQ= rejected"
mr_case "says when git printed nothing" "git printed nothing" ""
mr_case "full: every line, indented" $'    hint: a\n    fatal: b' $'hint: a\n\nfatal: b' full

# The version check (17-Dec-2026): /sw.js serves the merge commit → verified. (A
# commit id was read as a date, which failed #876 on a good build.)
git -C "$REMOTE1" update-ref refs/heads/staging "$ST1"
RUNS_OK='GET repos/acme/shop/actions/runs?head_sha=* 200 {"workflow_runs":[{"id":1,"name":"CI","event":"push","status":"completed","conclusion":"success"}]}'
run_case one-pr-verified "$(one_pr 12 feature/n "$N_SHA")
$RUNS_OK" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1 FAKE_VERSION="staging of $REMOTE1"
check "exits 0" exits 0
check "labels it verified" called '^POST repos/acme/shop/issues/12/labels labels\[\]=staging-verified'
check "does not fail it" not_called 'labels\[\]=staging-failed'
end_case

# The site answers, with another build: a new version that is not this merge
# (nor contains it) is not a deploy of it.
git -C "$REMOTE1" update-ref refs/heads/staging "$ST1"
run_case one-pr-other-build "$(one_pr 12 feature/n "$N_SHA")
$RUNS_OK" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1 FAKE_VERSION=cd48ed667f94
check "exits 1 (paused)" exits 1
check "fails it at the deploy" said "did not serve the merge"
check "not verified" not_called 'labels\[\]=staging-verified'
end_case

# Nothing answers: it says so, not that another build is serving.
git -C "$REMOTE1" update-ref refs/heads/staging "$ST1"
run_case one-pr-no-answer "$(one_pr 12 feature/n "$N_SHA")
$RUNS_OK" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1 FAKE_VERSION=
check "exits 1 (paused)" exits 1
check "says nothing answered" said "no answer from"
check "not verified" not_called 'labels\[\]=staging-verified'
end_case

# Already on staging and tested again: the site must still be serving it.
s1 fetch -q "$REMOTE1" staging; s1 switch -q --detach "$ST1"; s1 merge -q --no-ff -m "n on staging" feature/n
s1 push -q -f "$REMOTE1" HEAD:staging
run_case one-pr-again-not-deployed "$(one_pr 12 feature/n "$N_SHA")
$RUNS_OK" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1 FAKE_VERSION="${ST1:0:12}"
check "tests it without a new merge" called 'is already on `staging`'
check "fails it at the deploy" said "did not serve the merge"
end_case
run_case one-pr-again "$(one_pr 12 feature/n "$N_SHA")
$RUNS_OK" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1 FAKE_VERSION="staging of $REMOTE1"
check "exits 0" exits 0
check "labels it verified" called '^POST repos/acme/shop/issues/12/labels labels\[\]=staging-verified'
end_case

run_case one-pr-conflict "$(one_pr 13 feature/c "$C_SHA")" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1
check "exits 0" exits 0
check "blocks it" called '^POST repos/acme/shop/issues/13/labels labels\[\]=staging-blocked'
check "says not to merge staging in" called '^POST repos/acme/shop/issues/13/comments body=.*do \*\*not\*\* merge `staging` into this branch'
check "names the file" called 'conflict in: app.txt'
check "pushes nothing" eval '[ "$(git -C "$REMOTE1" rev-parse feature/c)" = "$C_SHA" ]'
end_case

git -C "$REMOTE1" update-ref refs/heads/staging "$ST1" # undo one-pr-merged-then-fails' push
run_case one-pr-dry-run "$(one_pr 12 feature/n "$N_SHA")" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1 DRY_RUN=1
check "exits 0" exits 0
check "writes nothing" not_called "$WRITES"
check "reports the clean merge" said "DRY RUN: #12 (${N_SHA:0:7}) merges cleanly into staging"
check "pushes nothing" eval '[ "$(git -C "$REMOTE1" rev-parse staging)" = "$ST1" ]'
end_case

# 17-Dec-2026 (#883): GitHub refused the push because the PR changes a workflow file and the token had no
# Workflows permission; the queue said "staging moved while it was merged" on every run.
printf '%s\n' '#!/bin/sh' 'echo "refusing to allow a Personal Access Token to create or update workflow \`.github/workflows/ci.yml\` without \`workflow\` scope" >&2' 'exit 1' >"$REMOTE1/hooks/pre-receive"
chmod +x "$REMOTE1/hooks/pre-receive"
run_case one-pr-push-needs-workflow-scope "$(one_pr 12 feature/n "$N_SHA")" QUEUE_GIT_URL="$REMOTE1" QUEUE_ONE_PR=1
check "exits 0" exits 0
check "names the missing permission" said "STAGING_QUEUE_TOKEN lacks the Workflows (read and write) permission"
check "does not blame staging moving" eval '! said "moved while it was merged"'
check "pushes nothing" eval '[ "$(git -C "$REMOTE1" rev-parse staging)" = "$ST1" ]'
check "leaves it queued" not_called '^DELETE repos/acme/shop/issues/12/labels/ready-for-staging'
end_case
mv "$REMOTE1/hooks/pre-receive" "$REMOTE1/hooks/pre-receive.off"

run_case one-pr-not-live-yet "$(one_pr 12 feature/n "$N_SHA")" QUEUE_GIT_URL="$REMOTE1" DRY_RUN=1
check "says main lacks the gate" said "not yet — main has no scripts/prod-db/staging-gate.sh"
check "does not take the PR into main" eval '! said "DRY RUN: #12"'
end_case

echo "$passed passed, $failed failed"
[ "$failed" = 0 ]
