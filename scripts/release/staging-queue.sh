#!/usr/bin/env bash
# Staging queue — test.gokesari.com (docs/staging-queue/README.md).
#
# ONE PR FROM CI TO PRODUCTION (owner, 12-Dec-2026). A change keeps one PR
# number end to end: the PR is opened into `main` and stays open. When it is
# labelled ready-for-staging, this queue merges the PR's head into `staging`
# itself (a push of a merge commit; no second PR), tests it on
# test.gokesari.com exactly as below, and labels the SAME PR staging-verified,
# with the commit status staging-queue/verified on the commit it tested (or
# staging-blocked / staging-failed with a comment). Production is that same PR
# merged into main later: the "Production database" check (prod-db.yml,
# scripts/prod-db/staging-gate.sh) only lets a staging-verified PR, not
# labelled not-for-production, migrate production. Nothing of staging is ever
# merged into a PR branch (staging holds work that may never be released):
# a PR's migrations are renumbered past staging's on its own branch instead.
# PRs into `staging` (the old flow below) are still handled the old way
# until none is left. Main-based PRs are taken only once main has
# scripts/prod-db/staging-gate.sh (the switch-over; README).
#
# Several Claude sessions (chat windows) finish work at different times. Each
# one opens a PR into `staging` and adds the label `ready-for-staging`; it
# does NOT merge it. This script, run by .github/workflows/staging-queue.yml,
# then promotes those PRs ONE AT A TIME, with no manual step in between:
#
#   1. pick the oldest PR labelled ready-for-staging (lowest number);
#   2. wait for its CI. When it is behind staging, bring it up to date (CI
#      then runs again on the new head) and wait again — unless nothing
#      staging gained since the PR branched off touches the PR's files and
#      staging's own runs passed: then it is merged as it is, and staging's CI
#      on the merge tests the two together (option A, 20 Nov 2026, README);
#   3. wait until nothing else is running on staging, then merge it;
#   4. wait for staging's own runs for that merge (CI, "Test database"
#      migration), for the server (gk-deploy) to deploy it to test.gokesari.com (the build
#      in /sw.js is the merge commit or a newer one), for the site to answer (post-deploy check)
#      and for the guest QA tier against test.gokesari.com;
#   5. passed → label staging-verified and go straight to the next PR, unless
#      the run is past its time budget (4 h): then the next run carries on;
#      failed → label staging-failed, open a "Staging queue paused" issue and
#      stop. While paused, only PRs labelled staging-fix are merged; when a fix
#      verifies, the pause issue is closed and the queue carries on by itself.
#
# A PR whose CI fails or that has a merge conflict is labelled staging-blocked
# and skipped (nothing was merged, so the queue does not pause). Re-add
# ready-for-staging after fixing it — the queue removes staging-blocked then.
#
# A write GitHub refuses fails the run (red X): each run first checks that the
# token can write and stops at once if not, and any later refused write ends
# the run once the PR in hand is dealt with. A PR is blocked only for its own
# fault (CI, merge conflict); anything else leaves it queued for the next run.
# On 3 Nov 2026 the token could read but not write for 5½ hours, and every run
# ended "success" while not one label, comment or merge went through.
#
# Status lives in one GitHub issue labelled staging-queue-tracker (times in
# IST), so no tracker commit ever triggers another deploy. Production (`main`)
# is never touched: staging → main stays the owner's approval gate (CLAUDE.md).
#
# Env: GH_TOKEN (required: a token whose actions trigger workflows — see the
# README), GITHUB_REPOSITORY, QUEUE_RUN_URL, QUEUE_QA_SCRIPT (optional),
# QUEUE_SKIP_UPDATE=0 (always update a PR that is behind: option A off),
# DRY_RUN=1 (print what would happen, write nothing).
set -euo pipefail

REPO="${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
BASE="${QUEUE_BASE:-staging}"
SITE="${QUEUE_SITE:-https://test.gokesari.com}"
SELF_JOB="${QUEUE_JOB_NAME:-staging-queue}"
SELF_WORKFLOW="${QUEUE_WORKFLOW_NAME:-Staging queue}"
CI_WAIT="${QUEUE_CI_WAIT:-5400}"         # s: PR checks must finish within
RUNS_WAIT="${QUEUE_RUNS_WAIT:-3600}"     # s: staging's own runs must finish within
DEPLOY_WAIT="${QUEUE_DEPLOY_WAIT:-1800}" # s: the server must deploy within
CHECK_EVERY="${QUEUE_CHECK_EVERY:-45}"   # s: between the site's healthy rounds
QA_SCRIPT="${QUEUE_QA_SCRIPT:-}"
RUN_URL="${QUEUE_RUN_URL:-}"
DRY_RUN="${DRY_RUN:-0}"
QUEUE_DIR="${QUEUE_DIR:-$(cd "$(dirname "$0")" && pwd)}" # holds post-deploy-check.sh
MAX_PRS="${QUEUE_MAX_PRS:-20}"           # per run; the next trigger carries on
RUN_BUDGET="${QUEUE_RUN_BUDGET:-14400}"  # s: start no new PR after 4 h (the job stops at 350 min)
SKIP_UPDATE="${QUEUE_SKIP_UPDATE:-1}"    # option A: merge a behind PR as it is when safe
CI_WORKFLOW="${QUEUE_CI_WORKFLOW:-CI}"   # staging's CI, which option A needs to have passed
GIT_URL="${QUEUE_GIT_URL:-https://github.com/$REPO.git}" # where renumber_migrations clones from and pushes to
BATCH_SIZE="${QUEUE_BATCH_SIZE:-1}"     # batch mode (README, "Batches"): up to this many PRs tested together; 1 = off
CONTINUE_ON_FAIL="${QUEUE_CONTINUE_ON_FAIL:-0}" # 1 = a failure does not stop the queue (README, "Known failures")
MAIN="${QUEUE_MAIN:-main}"               # one-PR flow: PRs into main, tested on $BASE
STATUS_CONTEXT="${QUEUE_STATUS_CONTEXT:-staging-queue/verified}" # what prod-db's gate reads
PROD_CHECK="${QUEUE_PROD_CHECK:-prod-db}" # missing (or red) until verified: not a CI result to wait for
ONE_PR="${QUEUE_ONE_PR:-auto}"           # auto = once main has the gate; 1 = always; 0 = never

READY=ready-for-staging FIX=staging-fix HOLD=staging-hold SOLO=staging-solo
TESTING=staging-testing VERIFIED=staging-verified
BLOCKED=staging-blocked FAILED=staging-failed
PAUSED=staging-queue-paused TRACKER=staging-queue-tracker
NFP=not-for-production LIVE=live-on-production

summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
ist() { TZ=Asia/Kolkata date "+%d %b %Y %I:%M %p IST"; }
log() { echo "[$(TZ=Asia/Kolkata date +%H:%M:%S) IST] $*" >&2; }
note() { log "$*"; echo "- $(TZ=Asia/Kolkata date +%H:%M) IST — $*" >> "$summary"; }
die() { echo "::error::$*" >&2; echo "❌ $*" >> "$summary"; exit 1; }

if [ -z "${GH_TOKEN:-}" ]; then
  msg="Secret STAGING_QUEUE_TOKEN is not set. The queue needs it to merge and so that the merge starts staging's CI and \"Test database\" runs (merges made with the default GITHUB_TOKEN start no workflows). Setup: docs/staging-queue/README.md."
  # Not a failure of the change that was pushed: warn once per run, no red X.
  echo "::warning::$msg"; echo "⚠️ $msg" >> "$summary"; exit 0
fi

api() { gh api -H "X-GitHub-Api-Version: 2022-11-28" "$@"; }

# try_write: a write whose failure the caller handles. Afterwards WRITE_OUT
# holds GitHub's answer; on failure (return 1) WRITE_STATUS the HTTP status
# (000 = no answer) and WRITE_ERROR GitHub's message. gh prints an error's
# JSON on stdout, so never read a failed call's output as a result.
# write: a write that must not fail; a refused one is counted (write_failed)
# and fails the run at the end, and no further PR is started after it.
write_errors=0 WRITE_CALL="" WRITE_OUT="" WRITE_STATUS="" WRITE_ERROR=""
try_write() { # write calls are skipped in a dry run
  local call="$*" err
  WRITE_CALL="${call%% -f *}" WRITE_OUT='{}' WRITE_STATUS="" WRITE_ERROR=""
  if [ "$DRY_RUN" = 1 ]; then log "DRY RUN: gh api $*"; echo "$WRITE_OUT"; return 0; fi
  err="$(mktemp)"
  if WRITE_OUT="$(api "$@" 2>"$err")"; then rm -f "$err"; echo "$WRITE_OUT"; return 0; fi
  WRITE_ERROR="$(sed -n '/^gh: /{s///p;q;}' "$err")"
  [ -n "$WRITE_ERROR" ] || WRITE_ERROR="$(head -1 "$err")"
  WRITE_STATUS="$(sed -n 's/.*(HTTP \([0-9][0-9][0-9]\))$/\1/p' <<<"$WRITE_ERROR")"
  WRITE_STATUS="${WRITE_STATUS:-000}" WRITE_ERROR="${WRITE_ERROR% \(HTTP [0-9][0-9][0-9]\)}"
  rm -f "$err"; return 1
}
write_failed() { # $1 = what failed (default: the last try_write)
  local msg="${1:-GitHub refused a write: gh api $WRITE_CALL → HTTP $WRITE_STATUS: $WRITE_ERROR}"
  [ -z "${1:-}" ] && [ "$WRITE_STATUS" = 403 ] &&
    msg="$msg — can STAGING_QUEUE_TOKEN still write? (docs/staging-queue/README.md, one-time setup)"
  write_errors=$((write_errors + 1))
  echo "::error::$msg" >&2; echo "- ❌ $msg" >> "$summary"
}
write() { try_write "$@" || write_failed; }

# Before anything else: can the token write? permissions.push is the user's
# right on the repository, but a fine-grained token can lack write permission
# of its own (3 Nov 2026), so also send a write GitHub refuses either way:
# re-creating an existing label gets 422 when the token may write, 403 if not.
check_write_access() {
  local push fix="Give STAGING_QUEUE_TOKEN read and write permissions (docs/staging-queue/README.md, one-time setup)."
  push="$(api "repos/$REPO" --jq .permissions.push)" ||
    die "could not read $REPO with STAGING_QUEUE_TOKEN (gh error above). $fix"
  [ "$push" = true ] ||
    die "STAGING_QUEUE_TOKEN has no write access to $REPO (permissions.push: ${push:-none}), so the queue can neither label, comment nor merge. $fix"
  [ "$DRY_RUN" = 1 ] && return 0
  try_write "repos/$REPO/labels" -f name="$READY" -f color=0e8a16 >/dev/null || [ "$WRITE_STATUS" = 422 ] ||
    die "STAGING_QUEUE_TOKEN cannot write to $REPO (HTTP $WRITE_STATUS: $WRITE_ERROR), so the queue can neither label, comment nor merge. $fix"
}

ensure_labels() {
  local spec name color
  for spec in "$READY:0e8a16" "$FIX:5319e7" "$HOLD:bfdadc" "$SOLO:bfdadc" "$TESTING:fbca04" "$VERIFIED:1d76db" \
              "$BLOCKED:d93f0b" "$FAILED:b60205" "$PAUSED:b60205" "$TRACKER:c5def5" "$NFP:e4e669" "$LIVE:0e8a16"; do
    name="${spec%%:*}" color="${spec##*:}"
    api "repos/$REPO/labels/$name" >/dev/null 2>&1 && continue
    # 422: it exists after all
    try_write "repos/$REPO/labels" -f name="$name" -f color="$color" >/dev/null ||
      [ "$WRITE_STATUS" = 422 ] || write_failed
  done
}
add_label() { write "repos/$REPO/issues/$1/labels" -f "labels[]=$2" >/dev/null; }
remove_label() { # 404: it did not carry the label
  try_write -X DELETE "repos/$REPO/issues/$1/labels/$2" >/dev/null || [ "$WRITE_STATUS" = 404 ] || write_failed
}
comment() { write "repos/$REPO/issues/$1/comments" -f body="$2" >/dev/null; }

# ---------------------------------------------------------------- the queue
# Known failures (owner, 25 Nov 2026; README, "Known failures"). With
# QUEUE_CONTINUE_ON_FAIL=1 a PR that fails on staging still opens the pause
# issue (fixes still go first, and production waits for the fix), but the queue
# goes on testing the next PRs. The guest QA checks that failed are kept in the
# issue's body; a later PR whose QA fails ONLY on those checks counts as passed.
# Any new failure, or a failure before QA (CI, migrations, deploy), still fails it.
KNOWN="" IGNORED_KNOWN=0 FAILS_OUT=""
qa_titles() { # failing-check lines → test titles, one per line
  sed -E 's/^[[:space:]]*[0-9]+\) //; s/^\[[a-z]+\] › //; s/.* › //; s/[[:space:]]+$//' | grep . | sort -u
}
load_known() { # $1 = open pause issue (or empty)
  KNOWN=""; [ -n "$1" ] || return 0
  KNOWN="$(api "repos/$REPO/issues/$1" --jq .body | sed -n '/^<!-- known-failures$/,/^-->$/p' | sed '1d;$d' | grep . || true)"
}
only_known() { # stdin = failing-check lines; 0 if every one is already known
  local t; t="$(qa_titles)"
  [ -n "$t" ] && [ -n "$KNOWN" ] && [ -z "$(grep -vxF -f <(printf '%s\n' "$KNOWN") <<<"$t" || true)" ]
}
known_block() { # $1 = failing-check lines to add to KNOWN → the issue body block
  printf '<!-- known-failures\n%s\n-->' "$( { printf '%s\n' "$KNOWN"; qa_titles <<<"$1"; } | grep . | sort -u)"
}
LAST_PAUSE="" # the pause issue this run opened or used (GitHub's issue list can lag a new issue)
pause_issue() { # number of the open pause issue, or empty
  local p
  p="$(api "repos/$REPO/issues?state=open&labels=$PAUSED&per_page=1" --jq '.[0].number // empty')"
  # 26 Nov 2026: two batches failed in one run; the list did not show the first
  # one's new issue yet, so the second batch's known failures were not counted
  # and a second pause issue was opened. Keep using ours while it is open.
  if [ -z "$p" ] && [ -n "$LAST_PAUSE" ] &&
     [ "$(api "repos/$REPO/issues/$LAST_PAUSE" --jq .state 2>/dev/null || true)" = open ]; then
    p="$LAST_PAUSE"
  fi
  printf '%s' "$p"
}
candidates() { # $1 = label to require; oldest first. PRs into $BASE (old flow) and into $MAIN (one PR).
  # A PR into $MAIN labelled staging-failed is still open: a fix pushed to it
  # and labelled again is taken (PRs into $BASE that failed are merged, closed).
  local q="[ .[] | select(.draft | not)
          | select(any(.labels[]; .name == \"$1\"))
          | select(all(.labels[]; .name != \"$HOLD\"))
          | select(.base.ref == \"$MAIN\" or all(.labels[]; .name != \"$FAILED\")) ]
    | .[].number"
  {
    api "repos/$REPO/pulls?state=open&base=$BASE&per_page=100" --jq "$q"
    [ "$(one_pr_live)" = 1 ] && api "repos/$REPO/pulls?state=open&base=$MAIN&per_page=100" --jq "$q"
  } | grep . | sort -n | uniq || true
}
# The one-PR flow is live once main has the production gate (staging-gate.sh):
# before that, main's "Production database" check would migrate production as
# soon as a PR into main is opened. Asked once per run.
ONE_PR_LIVE=""
one_pr_live() {
  if [ -z "$ONE_PR_LIVE" ]; then
    case "$ONE_PR" in
      1) ONE_PR_LIVE=1 ;;
      0) ONE_PR_LIVE=0 ;;
      *) if api "repos/$REPO/contents/scripts/prod-db/staging-gate.sh?ref=$MAIN" --jq .sha >/dev/null 2>&1; then ONE_PR_LIVE=1; else ONE_PR_LIVE=0; fi ;;
    esac
  fi
  echo "$ONE_PR_LIVE"
}

# Checks on a commit, GitHub Actions only (Hostinger's preview statuses are
# ignored), newest run per check name, this queue's own job left out.
# Prints: success | failure:<names> | pending | none
checks_state() {
  api "repos/$REPO/commits/$1/check-runs?per_page=100" --jq "
    [ .check_runs[] | select(.app.slug == \"github-actions\") | select(.name != \"$SELF_JOB\" and .name != \"$PROD_CHECK\") ]
    | group_by(.name) | map(max_by(.id))
    | if length == 0 then \"none\"
      elif any(.[]; .status != \"completed\") then \"pending\"
      elif any(.[]; (.conclusion | IN(\"success\",\"skipped\",\"neutral\")) | not)
        then \"failure:\" + ([ .[] | select((.conclusion | IN(\"success\",\"skipped\",\"neutral\")) | not) | .name ] | join(\", \"))
      else \"success\" end"
}
wait_checks() { # $1 sha → prints final state
  local start=$SECONDS state
  while :; do
    state="$(checks_state "$1")"
    case "$state" in
      success|failure:*) echo "$state"; return ;;
      none) [ $((SECONDS - start)) -ge 900 ] && { echo "failure:no CI run started within 15 min"; return; } ;;
    esac
    [ $((SECONDS - start)) -ge "$CI_WAIT" ] && { echo "failure:checks still running after $((CI_WAIT / 60)) min"; return; }
    sleep 30
  done
}
mergeable() { # $1 = PR → true | false | null (GitHub still working it out after 2 min)
  local m start=$SECONDS
  while m="$(api "repos/$REPO/pulls/$1" --jq .mergeable)"; [ "$m" = null ]; do
    [ $((SECONDS - start)) -ge 120 ] && break; sleep 5
  done
  echo "$m"
}

# Migration numbers (README, "Migration numbers"). Several PRs often take the
# same next migration number; whichever lands first keeps it and the rest
# conflict on drizzle/meta/_journal.json alone (24-25 Nov 2026: #531 was
# renumbered by hand five times). When that file is the ONLY conflict, the
# queue merges $BASE into the PR branch itself, renumbers the PR's own
# migrations past $BASE's (scripts/db/renumber-migrations.mjs) and pushes
# the merge to the PR branch. Its CI then runs on the new head as after any
# branch update.
# $1 = PR number, $2 = the PR's JSON. Prints the new head sha on the first
# line, then what the renumbering did.
# Returns 0 pushed, 1 not this kind of conflict (block the PR as before),
# 2 could not finish for another reason (leave the PR queued).
renumber_migrations() {
  local n="$1" pr="$2" ref sha dir auth out conflicts rc=2
  [ "$(jq -r .head.repo.full_name <<<"$pr")" = "$REPO" ] || return 1 # a fork: cannot push there
  ref="$(jq -r .head.ref <<<"$pr")"; sha="$(jq -r .head.sha <<<"$pr")"
  dir="$(mktemp -d)"
  auth="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"
  g() { git -C "$dir" -c http.extraheader="$auth" -c user.name="GoKesari staging queue" \
          -c user.email="staging-queue@users.noreply.github.com" "$@"; }
  {
    git -c http.extraheader="$auth" clone -q --no-checkout \
      "$GIT_URL" "$dir" 2>/dev/null &&
      g fetch -q origin "$BASE" "$ref" && g checkout -q -b queue-renumber "$sha"
  } || { log "#$n: could not fetch its branch to renumber migrations"; rm -rf "$dir"; return 2; }
  if g merge -q --no-edit "origin/$BASE" >/dev/null 2>&1; then
    # Merges cleanly here, so GitHub's conflict was something else: not ours.
    rm -rf "$dir"; return 1
  fi
  conflicts="$(g diff --name-only --diff-filter=U)"
  if [ "$conflicts" != drizzle/meta/_journal.json ]; then
    log "#$n: conflicts beyond the migration journal: $(tr '\n' ' ' <<<"$conflicts")"
    rm -rf "$dir"; return 1
  fi
  # The workflow copies the script next to this one; run from the repo it is in scripts/db.
  local tool="$QUEUE_DIR/renumber-migrations.mjs"
  [ -f "$tool" ] || tool="$QUEUE_DIR/../db/renumber-migrations.mjs"
  if out="$(cd "$dir" && node "$tool" "origin/$BASE" 2>&1)" &&
     [ -z "$(g diff --name-only --diff-filter=U)" ]; then
    if [ "$DRY_RUN" = 1 ]; then
      log "DRY RUN: would renumber #$n's migrations and push: $out"
    elif g commit -q -m "Merge $BASE into $ref; migrations renumbered by the staging queue" -m "$out" &&
         g push -q origin "HEAD:refs/heads/$ref"; then
      g rev-parse HEAD; printf '%s\n' "$out"; rc=0
    else
      log "#$n: could not push the renumbered merge (the branch may have moved)"
    fi
  else
    log "#$n: renumbering failed: $out"; rc=1
  fi
  rm -rf "$dir"; return "$rc"
}

# Only runs started by a push to staging count, here and in wait_merge_runs.
# A staging → main release PR runs its CI on staging's head commit (same
# head_sha, head_branch staging, event pull_request), and hand-dispatched
# tools (Sandbox payment…) run on ref staging too; neither is the merge's own
# test. On 7 Nov 2026 the release PR's newer, still-running CI hid the
# finished push CI of the merge and the queue timed out (issue #363).
PUSH_RUN='select(.event == "push")'

# Push runs on staging other than this queue.
busy_runs() {
  api "repos/$REPO/actions/runs?branch=$BASE&per_page=30" --jq "
    [ .workflow_runs[] | $PUSH_RUN | select(.status != \"completed\") | select(.name != \"$SELF_WORKFLOW\") | .name ] | unique | join(\", \")"
}
wait_staging_idle() {
  local start=$SECONDS busy
  while :; do
    busy="$(busy_runs || true)"
    [ -z "$busy" ] && return 0
    [ $((SECONDS - start)) -ge "$RUNS_WAIT" ] && { log "staging still busy ($busy); going ahead"; return 0; }
    log "staging busy: $busy — waiting"; sleep 60
  done
}

# Every run started by the push of the merge commit (CI, Test database,
# app builds…), not release-PR or hand-dispatched runs on the same sha.
# Prints success | failure:<names>
wait_merge_runs() { # $1 sha, $2 a workflow not to wait for (batch: CI already passed on this exact tree)
  local sha="$1" skip="${2:-}" start=$SECONDS out
  while :; do
    out="$(api "repos/$REPO/actions/runs?head_sha=$sha&per_page=50" --jq "
      [ .workflow_runs[] | $PUSH_RUN | select(.name != \"$SELF_WORKFLOW\") | select(.name != \"$skip\") ] | group_by(.name) | map(max_by(.id))
      | if length == 0 then \"none\"
        elif any(.[]; .status != \"completed\") then \"pending\"
        elif any(.[]; (.conclusion | IN(\"success\",\"skipped\",\"neutral\")) | not)
          then \"failure:\" + ([ .[] | select((.conclusion | IN(\"success\",\"skipped\",\"neutral\")) | not) | .name ] | join(\", \"))
        else \"success:\" + (map(.name) | join(\", \")) end")"
    case "$out" in
      success:*) log "staging runs passed: ${out#success:}"; echo success; return ;;
      failure:*) echo "$out"; return ;;
      none) if [ $((SECONDS - start)) -ge 240 ]; then
              echo "::warning::No workflow started for merge $sha — is STAGING_QUEUE_TOKEN a personal token? (README)" >&2
              echo success; return
            fi ;;
    esac
    [ $((SECONDS - start)) -ge "$RUNS_WAIT" ] && { echo "failure:staging runs still running after $((RUNS_WAIT / 60)) min"; return; }
    sleep 30
  done
}

# Option A (owner's choice, 20 Nov 2026; README, "Speed"). A PR that is behind
# staging is merged as it is — no branch update, so no second CI run of about
# 30 min on the updated branch — when all of these hold:
#   - staging's own push runs on its head (the previous merge) passed;
#   - nothing staging gained since the PR branched off changes a file the PR
#     changes (both names of a renamed file count);
#   - they don't both change drizzle/ (two new migrations can clash without
#     sharing a file).
# Staging's push CI on the merge commit is then the first test of the two
# together. A break between them (say, a function renamed on staging that the
# PR calls) fails the PR on staging and pauses the queue, where an updated
# branch would have been blocked before the merge. When in doubt (a file list
# cut off at 300, an API error), the branch is updated as before.
FILES='if (.files | length) >= 300 then error("file list cut off at 300")
       else .files[] | .filename, (.previous_filename // empty) end'
merge_as_is() { # $1 = PR head sha → prints staging's head; fails = update the branch
  local sha="$1" head runs mine theirs both
  [ "$SKIP_UPDATE" = 1 ] || return 1
  head="$(api "repos/$REPO/branches/$BASE" --jq .commit.sha)" && [ -n "$head" ] || return 1
  runs="$(api "repos/$REPO/actions/runs?head_sha=$head&per_page=50" --jq "
    [ .workflow_runs[] | $PUSH_RUN | select(.name != \"$SELF_WORKFLOW\") ] | group_by(.name) | map(max_by(.id))
    | if (any(.[]; .name == \"$CI_WORKFLOW\") | not) then \"no $CI_WORKFLOW run\"
      elif any(.[]; .status != \"completed\") then \"still running\"
      elif any(.[]; (.conclusion | IN(\"success\",\"skipped\",\"neutral\")) | not) then \"failed\"
      else \"passed\" end")" || return 1
  if [ "$runs" != passed ]; then log "$BASE's push runs on ${head:0:7}: $runs — updating the branch"; return 1; fi
  mine="$(api "repos/$REPO/compare/$BASE...$sha" --jq "$FILES")" && [ -n "$mine" ] || return 1
  theirs="$(api "repos/$REPO/compare/$sha...$head" --jq "$FILES")" || return 1
  if [ -n "$theirs" ]; then
    both="$(grep -Fx -f <(printf '%s\n' "$theirs") <<<"$mine" | head -3 | paste -sd ' ' - || true)"
    if [ -n "$both" ]; then log "$BASE changed files this PR changes too ($both) — updating the branch"; return 1; fi
    if grep -q '^drizzle/' <<<"$mine" && grep -q '^drizzle/' <<<"$theirs"; then
      log "$BASE and this PR both change drizzle/ (migrations) — updating the branch"; return 1
    fi
  fi
  echo "$head"
}

# The server's deploy and the site after a merge: $SITE must serve the merge
# commit $1 (or a newer staging that contains it), then keep answering.
# post-deploy-check.sh does both. Prints what went wrong; nothing = passed.
site_fail() {
  local rc=0
  bash "$QUEUE_DIR/post-deploy-check.sh" "$SITE" --version "$1" --version-wait "$DEPLOY_WAIT" \
    --rounds 3 --every "$CHECK_EVERY" --deadline 600 >&2 || rc=$?
  case "$rc" in
    0) ;;
    3) echo "$SITE did not serve the merge \`${1:0:7}\` within $((DEPLOY_WAIT / 60)) min (server deploy: gk-deploy status on gk-db-1)" ;;
    4) echo "no answer from $SITE: it is down, or this GitHub runner could not reach it. If the site opens elsewhere, queue the PR again" ;;
    2) echo "the post-deploy check could not run on \`$1\` (see the run log)" ;;
    *) echo "$SITE did not keep answering after the deploy (post-deploy check)" ;;
  esac
}

# ---------------------------------------------------------------- tracker
tracker_issue() { # its number, opened if missing (empty in a dry run); fails on a GitHub error
  local n
  n="$(api "repos/$REPO/issues?state=open&labels=$TRACKER&per_page=1" --jq '.[0].number // empty')" || return 1
  if [ -z "$n" ]; then
    [ "$DRY_RUN" = 1 ] && return 0
    n="$(api "repos/$REPO/issues" -f title="Staging queue — status (test.gokesari.com)" \
          -f body="Created by the staging queue." -f "labels[]=$TRACKER" --jq .number)" || return 1
  fi
  case "$n" in ''|*[!0-9]*) return 1 ;; esac
  echo "$n"
}
update_tracker() { # $1 = state line
  local n body rows done_rows live_rows defs q
  n="$(tracker_issue)" || { write_failed "could not find or open the issue labelled $TRACKER (gh error above)"; return 0; }
  [ -z "$n" ] && return 0
  # One row per open PR the queue knows: the PR number is the same from CI to
  # production, so the row shows where it is on staging AND on production.
  defs="
    def ist: (sub(\"\\\\.[0-9]+Z$\"; \"Z\") | fromdateiso8601 + 19800 | strftime(\"%d %b %I:%M %p\"));
    def st: [ .labels[].name ] as \$l
      | if (\$l | index(\"$TESTING\")) then \"🧪 merged, testing\"
        elif (\$l | index(\"$FAILED\")) and ((\$l | index(\"$FIX\")) or (\$l | index(\"$READY\"))) then \"🛠 fix queued (first)\"
        elif (\$l | index(\"$FAILED\")) then \"❌ failed\"
        elif (\$l | index(\"$BLOCKED\")) then \"⛔ blocked (CI / conflict)\"
        elif (\$l | index(\"$HOLD\")) then \"⏸ on hold\"
        elif (\$l | index(\"$FIX\")) then \"🛠 fix, queued first\"
        elif (\$l | index(\"$READY\")) then \"⏳ queued\"
        elif (\$l | index(\"$VERIFIED\")) then \"✅ verified\"
        else \"🚧 in progress (not labelled ready)\" end;
    def prod: [ .labels[].name ] as \$l
      | if .base.ref != \"$MAIN\" then \"old flow: via a release PR\"
        elif .head.ref == \"$BASE\" or (.head.ref | startswith(\"release/\")) then \"old-flow release PR\"
        elif (\$l | index(\"$NFP\")) then \"🚫 testing only — not for production\"
        elif (\$l | index(\"$VERIFIED\")) and ((\$l | index(\"$TESTING\")) | not) then \"🚀 ready: merge this PR (release window)\"
        else \"– waits for staging\" end;"
  q=".[] | \"| #\(.number) | \(.title | gsub(\"\\\\|\"; \"/\")) | \(.base.ref) | \(st) | \(prod) | \(.updated_at | ist) |\""
  rows="$( {
    api "repos/$REPO/pulls?state=open&base=$MAIN&per_page=100" --jq "$defs [ .[] | select(.draft | not) ] | sort_by(.number) | $q"
    api "repos/$REPO/pulls?state=open&base=$BASE&per_page=100" --jq "$defs sort_by(.number) | $q"
  } | grep . || true)"
  # Released: PRs merged into main lately (the post-deploy check comments the live time on each).
  live_rows="$(api "repos/$REPO/pulls?state=closed&base=$MAIN&sort=updated&direction=desc&per_page=30" --jq "
    def ist: (fromdateiso8601 + 19800 | strftime(\"%d %b %I:%M %p\"));
    [ .[] | select(.merged_at != null) ] | sort_by(.merged_at) | reverse | .[:10] | .[]
    | \"| #\(.number) | \(.title | gsub(\"\\\\|\"; \"/\")) | merged \(.merged_at | ist) IST |\"")" || live_rows=""
  done_rows="$(api "repos/$REPO/issues?state=closed&labels=$VERIFIED&sort=updated&direction=desc&per_page=10" --jq "
    def ist: (fromdateiso8601 + 19800 | strftime(\"%d %b %I:%M %p\"));
    .[] | \"| #\(.number) | \(.title | gsub(\"\\\\|\"; \"/\")) | ✅ verified on staging | \(.updated_at | ist) |\"")"
  body="## Staging queue — test.gokesari.com → gokesari.com

**State:** $1
**Updated:** $(ist)${RUN_URL:+ · [run]($RUN_URL)}

**One PR from CI to production** (since 12-Dec-2026): open the PR into \`$MAIN\` and add **\`$READY\`**; the queue merges it into \`$BASE\`, tests it on test.gokesari.com and labels the same PR \`$VERIFIED\`. Production = merging that same PR into \`$MAIN\` (\"Production database\" check green, one release at a time). Testing only? Label \`$NFP\`. A fix after \`$FAILED\`: push to the same branch, add **\`$FIX\`**. Rules: docs/staging-queue/README.md.

### Open PRs (merge order on staging = PR number)
| PR | Title | Into | Staging (test.gokesari.com) | Production (gokesari.com) | Last change (IST) |
|---|---|---|---|---|---|
${rows:-| – | nothing open | | | | |}

### Recently released to production (merged into \`$MAIN\`)
| PR | Title | Released |
|---|---|---|
${live_rows:-| – | none yet | |}

### Old flow: recently verified PRs into staging
| PR | Title | Status | When (IST) |
|---|---|---|---|
${done_rows:-| – | none yet | | |}"
  write -X PATCH "repos/$REPO/issues/$n" -f body="$body" >/dev/null
}

# ---------------------------------------------------------------- one PR into main
# (owner, 12-Dec-2026; README, "One PR from CI to production")
# Git work happens in a fresh full clone; qg runs git there with the token. Not a partial
# (--filter=blob:none) clone: git 2.56 on the runner then asked GitHub for the blob a
# merge was writing ("upload-pack: not our ref", #885, 18-Dec-2026) and the merge failed.
# A full clone takes a few seconds (about 140 MB).
QG_DIR="" QG_AUTH=""
qg() { git -C "$QG_DIR" -c http.extraheader="$QG_AUTH" -c user.name="GoKesari staging queue" \
         -c user.email="staging-queue@users.noreply.github.com" "$@"; }
qg_clone() { # → QG_DIR with origin/$BASE and origin/$MAIN; fails = could not
  QG_DIR="$(mktemp -d)"
  QG_AUTH="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"
  git -c http.extraheader="$QG_AUTH" clone -q --no-checkout "$GIT_URL" "$QG_DIR" 2>/dev/null &&
    qg fetch -q origin "$BASE" "$MAIN"
}
qg_done() { [ -z "$QG_DIR" ] || rm -rf "$QG_DIR"; QG_DIR=""; }
# Why `git push` was refused, from its output; "moved" when the branch moved under us. 17-Dec-2026: #883
# changed .github/workflows/ci.yml, GitHub refused the token without the Workflows permission, and the
# queue said "staging moved while it was merged" on every run.
push_refusal() {
  case "$1" in
    *"without \`workflow\` scope"* | *"without 'workflow' scope"* | *"without workflow scope"*)
      echo "the PR changes a file in .github/workflows/ and STAGING_QUEUE_TOKEN lacks the Workflows (read and write) permission (owner: docs/staging-queue/README.md, One-time setup)" ;;
    *"non-fast-forward"* | *"fetch first"* | *"stale info"* | *"cannot lock ref"*)
      echo "moved" ;;
    *) printf 'GitHub refused the push: %s\n' "$(grep -m1 -E 'remote rejected|error:|fatal:' <<<"$1" | sed 's/^[[:space:]]*//' || true)" ;;
  esac
}
renumber_tool() { # the workflow copies it next to this script; in the repo it is in scripts/db
  local t="$QUEUE_DIR/renumber-migrations.mjs"
  [ -f "$t" ] || t="$QUEUE_DIR/../db/renumber-migrations.mjs"
  echo "$t"
}

# bring_in <PR> <its branch> <target branch checked out in QG_DIR>: merges the
# PR's head into the target (staging, or a batch). The PR's own migrations must
# come after the target's: if not, they are renumbered ON THE PR'S BRANCH
# (renumber-migrations.mjs --past; nothing of staging goes into it), that
# commit is pushed there, and then merged. A conflict in the journal alone is
# the two lists of migrations meeting: joined (renumber-migrations.mjs in the
# merge). Sets BROUGHT_SHA (the PR commit merged), RENUMBERED (1 = pushed a
# renumbering; RENUMBER_OUT says what), CONFLICTS.
# Returns 0 merged (committed in QG_DIR), 4 conflict (nothing merged), 2 could not.
bring_in() {
  local n="$1" ref="$2" into="$3" tool out rc
  tool="$(renumber_tool)"; RENUMBERED=0 RENUMBER_OUT="" CONFLICTS="" BROUGHT_SHA=""
  qg fetch -q origin "$ref" || { log "#$n: could not fetch $ref"; return 2; }
  BROUGHT_SHA="$(qg rev-parse FETCH_HEAD)"
  out="$(cd "$QG_DIR" && node "$tool" --past HEAD --branch "$BROUGHT_SHA" --since "origin/$MAIN" --check 2>&1)"; rc=$?
  if [ "$rc" = 3 ]; then
    if ! qg checkout -q -B "pr-$n" "$BROUGHT_SHA" ||
       ! out="$(cd "$QG_DIR" && node "$tool" --past "$into" --since "origin/$MAIN" 2>&1)" ||
       ! qg commit -q -m "Renumber migrations past $BASE's (staging queue)" -m "$out"; then
      log "#$n: renumbering its migrations failed: $out"; qg checkout -q -f "$into"; CONFLICTS="drizzle/ (renumbering failed)"; return 4
    fi
    if [ "$DRY_RUN" = 1 ]; then log "DRY RUN: would push #$n's renumbered migrations to $ref: $out"
    elif ! push_err="$(qg push -q origin "HEAD:refs/heads/$ref" 2>&1)"; then
      printf '%s\n' "$push_err" >&2
      why="$(push_refusal "$push_err")"; [ "$why" = moved ] && why="its branch moved"
      log "#$n: could not push the renumbering: $why"; qg checkout -q -f "$into"; return 2
    fi
    BROUGHT_SHA="$(qg rev-parse HEAD)" RENUMBERED=1 RENUMBER_OUT="$out"
    qg checkout -q "$into"
  elif [ "$rc" != 0 ]; then
    log "#$n: could not check its migrations: $out"; return 2
  fi
  local merge_out
  if merge_out="$(qg merge -q --no-ff -m "Merge pull request #$n from $ref into $BASE (staging queue; the PR stays open for $MAIN)" \
       "$BROUGHT_SHA" 2>&1)"; then
    return 0
  fi
  CONFLICTS="$(qg diff --name-only --diff-filter=U | paste -sd ' ' -)"
  if [ "$CONFLICTS" = drizzle/meta/_journal.json ] &&
     (cd "$QG_DIR" && node "$tool" HEAD --branch MERGE_HEAD >/dev/null 2>&1) &&
     [ -z "$(qg diff --name-only --diff-filter=U)" ] && qg commit -q --no-edit; then
    return 0
  fi
  qg merge --abort 2>/dev/null || true
  if [ -z "$CONFLICTS" ]; then
    # No file left unmerged, so git refused for another reason (#885, 17-Dec-2026: three blocks
    # with no cause shown). Its own words go to the run log in full and, in short, to the PR.
    log "#$n: git merge failed without a conflicting file:"; merge_reason "$merge_out" full >&2
    CONFLICTS="(git could not merge it: $(merge_reason "$merge_out"))"
  fi
  return 4
}

# git's message from a failed merge, with anything that looks like a credential
# removed. $2 = full: every line (run log); otherwise the first error-like line,
# at most 300 characters (PR comment).
merge_reason() {
  local clean
  clean="$(printf '%s\n' "$1" | sed -E 's#(AUTHORIZATION|[Aa]uthorization)[^ ]*:? *[^ ]+ +[^ ]+#\1: [hidden]#g; s#(x-access-token|gh[pousr]_)[A-Za-z0-9_:-]+#[hidden]#g; s#://[^/@ ]+@#://[hidden]@#g' | grep -v '^[[:space:]]*$')"
  if [ "${2:-}" = full ]; then printf '%s\n' "${clean:-(git printed nothing)}" | sed 's/^/    /'; return; fi
  local line
  line="$(grep -m1 -iE '^(fatal|error):' <<<"$clean" || true)"
  [ -n "$line" ] || line="$(head -n1 <<<"$clean")"
  line="${line:-git printed nothing}"
  printf '%s' "${line:0:300}" | tr '`' "'"
}

# The test after a merge reached staging, as for the old flow: staging's own
# runs, the server's deploy, the post-deploy check, the guest QA tier.
# $1 merged sha (staging's head if the PR was already on it), $2 PR (QA results name).
# Sets TEST_FAIL (empty = passed) and TEST_FAILED (failing check lines).
test_on_site() {
  local merged_sha="$1" n="$2" runs qa_log
  TEST_FAIL="" TEST_FAILED=""
  runs="$(wait_merge_runs "$merged_sha")"
  [ "$runs" = success ] || TEST_FAIL="staging runs: ${runs#failure:}"
  [ -n "$TEST_FAIL" ] || TEST_FAIL="$(site_fail "$merged_sha")"
  if [ -z "$TEST_FAIL" ] && [ -n "$QA_SCRIPT" ]; then
    qa_log="$(mktemp)"
    if ! bash "$QA_SCRIPT" "$merged_sha" "$SITE" "$n" 2>&1 | tee "$qa_log" >&2; then
      TEST_FAILED="$(grep -E '✘|^\s+[0-9]+\) ' "$qa_log" | sed 's/^[[:space:]]*//' | sort -u | head -15)"
      TEST_FAIL="guest QA tier failed on $SITE ($(grep -oE '[0-9]+ failed' "$qa_log" | tail -1))"
      if [ "$CONTINUE_ON_FAIL" = 1 ] && only_known <<<"$TEST_FAILED"; then
        note "#$n: guest QA failed only on checks already failing on $BASE (known failures) — counted as passed"
        TEST_FAIL="" IGNORED_KNOWN=1
      fi
    fi
  fi
  [ -z "$FAILS_OUT" ] || printf '%s\n' "$TEST_FAILED" > "$FAILS_OUT"
}

# What a verified PR into main is told, and the commit status prod-db's gate reads.
mark_verified() { # $1 PR, $2 the commit tested, $3 extra line for the comment
  local n="$1" sha="$2" extra="${3:-}" nfp=""
  # The commit status needs "Commit statuses: read and write" on the token
  # (README, one-time setup). Without it the gate reads the marker that ends
  # the comment below instead, so a refusal here is only a warning.
  if ! try_write "repos/$REPO/statuses/$sha" -f state=success -f context="$STATUS_CONTEXT" \
       -f description="Verified on test.gokesari.com $(TZ=Asia/Kolkata date '+%d %b %H:%M IST')" ${RUN_URL:+-f target_url="$RUN_URL"} >/dev/null; then
    echo "::warning::#$n: could not set the commit status $STATUS_CONTEXT (HTTP $WRITE_STATUS: $WRITE_ERROR); the production gate uses the comment marker. Give STAGING_QUEUE_TOKEN Commit statuses: read and write." >&2
  fi
  add_label "$n" "$VERIFIED"
  api "repos/$REPO/issues/$n/labels" --jq '.[].name' 2>/dev/null | grep -qxF "$NFP" && nfp=1
  if [ -n "$nfp" ]; then
    comment "$n" "✅ **Staging queue** ($(ist)): verified on $SITE (\`${sha:0:7}\`) — staging CI and migrations passed, the deploy is live, the site kept answering and the guest QA tier passed.${extra:+ $extra}

🧪 **Testing only — not for production.** This PR is labelled \`$NFP\`: it stays on test.gokesari.com and must **not** be merged into \`$MAIN\`. If the owner later approves it, remove the label (the \"Production database\" check then runs) and release it like any other PR.
<!-- staging-queue:verified sha=$sha -->"
  else
    comment "$n" "✅ **Staging queue** ($(ist)): verified on $SITE (\`${sha:0:7}\`) — staging CI and migrations passed, the deploy is live, the site kept answering and the guest QA tier passed.${extra:+ $extra}

**This same PR is the one that goes to production.** Next: the \"Production database\" check (\`$PROD_CHECK\`) runs now and applies this PR's migrations to production, if it has any. Merge this PR into \`$MAIN\` only when that check is green, one release at a time, in the 23.00 IST window unless the owner says release now (CLAUDE.md, \"Production releases\"). Not approved for production? Add the label \`$NFP\` and say so in a comment. New commits on this branch go through staging again (add \`$READY\`).
<!-- staging-queue:verified sha=$sha -->"
  fi
}

# One PR into main. Same returns as process_pr: 0 verified, 1 failed on staging, 2 skipped.
process_main_pr() {
  local n="$1" pr="$2" sha ref labels state rc_b merged_sha same=0 fix=0
  sha="$(jq -r .head.sha <<<"$pr")"; ref="$(jq -r .head.ref <<<"$pr")"
  labels=" $(jq -r '[.labels[].name] | join(" ")' <<<"$pr") "
  note "#$n ($ref → $MAIN): checking — one PR: tested on $BASE now, released later by merging this same PR"
  remove_label "$n" "$BLOCKED"
  [[ "$labels" == *" $FIX "* ]] && fix=1
  if [ "$(jq -r .head.repo.full_name <<<"$pr")" != "$REPO" ]; then
    add_label "$n" "$BLOCKED"; remove_label "$n" "$READY"; remove_label "$n" "$FIX"
    comment "$n" "⛔ **Staging queue** ($(ist)): this PR's branch is in another repository; the queue can only test branches of \`$REPO\`. Push the branch here and open the PR from it."
    return 2
  fi

  state="$(wait_checks "$sha")"
  if [ "$state" != success ]; then
    add_label "$n" "$BLOCKED"; remove_label "$n" "$READY"; remove_label "$n" "$FIX"
    comment "$n" "⛔ **Staging queue** ($(ist)): not merged into \`$BASE\` — checks on \`${sha:0:7}\`: ${state#failure:}. **Session that owns this PR:** fix it on this branch, push, and add \`$READY\` again — no need to ask the owner."
    note "#$n blocked: ${state#failure:}"; return 2
  fi

  wait_staging_idle
  if ! qg_clone || ! qg checkout -q -b queue-merge "origin/$BASE"; then
    qg_done; note "#$n left queued: could not clone the repository"; return 2
  fi
  if qg merge-base --is-ancestor "$sha" "origin/$BASE" 2>/dev/null; then
    same=1 BROUGHT_SHA="$sha" RENUMBERED=0; rc_b=0
    note "#$n: ${sha:0:7} is already on $BASE (nothing new to merge) — testing $BASE as it is"
  else
    bring_in "$n" "$ref" queue-merge; rc_b=$?
  fi
  case "$rc_b" in
    0) ;;
    4)
      qg_done
      add_label "$n" "$BLOCKED"; remove_label "$n" "$READY"; remove_label "$n" "$FIX"
      comment "$n" "⛔ **Staging queue** ($(ist)): could not merge this PR into \`$BASE\` (conflict in: $CONFLICTS). Nothing was merged.

**Session that owns this PR:** do **not** merge \`$BASE\` into this branch (it holds work that is not released, which would then go to production with this PR). Instead:
- if the conflicting change is already on \`$MAIN\`: merge \`origin/$MAIN\` into this branch and resolve it there;
- if it is only on \`$BASE\` (another PR still in testing): wait until that PR reaches \`$MAIN\`, or build on that PR's branch (merge it into yours and say so here — this PR then carries it to production too);
- a conflict only in \`drizzle/meta/_journal.json\`: \`node scripts/db/renumber-migrations.mjs --past origin/$BASE --since origin/$MAIN\`.
Then run the tests, push, and add \`$READY\` again — no need to ask the owner."
      note "#$n blocked: conflict with $BASE ($CONFLICTS)"; return 2 ;;
    *) qg_done; note "#$n left queued: could not merge it into $BASE this time"; return 2 ;;
  esac
  if [ "$RENUMBERED" = 1 ]; then
    qg_done
    if [ "$DRY_RUN" = 1 ]; then note "DRY RUN: #$n would get its migrations renumbered past $BASE's (pushed to $ref) and wait for its CI"; return 2; fi
    comment "$n" "🔢 **Staging queue** ($(ist)): this PR's migrations took numbers \`$BASE\` already has, so the queue renumbered them past \`$BASE\`'s **on this branch** (\`${BROUGHT_SHA:0:7}\`; nothing of \`$BASE\` was merged into it):
\`\`\`
$RENUMBER_OUT
\`\`\`
It stays queued; its CI runs again and the next queue run merges it into \`$BASE\`. **Session that owns this PR:** pull before pushing again."
    note "#$n: migrations renumbered past $BASE's and pushed as ${BROUGHT_SHA:0:7}; left queued for its CI"
    return 2
  fi
  if [ "$BROUGHT_SHA" != "$sha" ]; then
    qg_done; note "#$n left queued: its branch moved after its checks were read"; return 2
  fi
  if [ "$DRY_RUN" = 1 ]; then
    qg_done; note "DRY RUN: #$n (${sha:0:7}) $([ "$same" = 1 ] && echo "is already on $BASE" || echo "merges cleanly into $BASE") — would push to $BASE, test $SITE and label it $VERIFIED (it stays open for $MAIN)"
    return 2
  fi
  [ "$write_errors" = 0 ] || { qg_done; return 2; }

  if [ "$same" = 1 ]; then
    merged_sha="$(qg rev-parse "origin/$BASE")"
  elif ! push_err="$(qg push -q origin "HEAD:refs/heads/$BASE" 2>&1)"; then
    printf '%s\n' "$push_err" >&2
    why="$(push_refusal "$push_err")"
    if [ "$why" = moved ]; then qg_done; note "#$n left queued: $BASE moved while it was merged; the next run looks again"; return 2; fi
    qg_done; note "#$n left queued: could not push it to $BASE — $why"; return 2
  else
    merged_sha="$(qg rev-parse HEAD)"
  fi
  qg_done
  # Not queued any more (it stays open, so the labels must say so).
  remove_label "$n" "$READY"; remove_label "$n" "$FIX"; remove_label "$n" "$VERIFIED"; remove_label "$n" "$FAILED"
  add_label "$n" "$TESTING"
  note "#$n merged into $BASE as ${merged_sha:0:7} (the PR stays open for $MAIN)"
  update_tracker "🧪 testing #$n on $SITE"
  comment "$n" "🧪 **Staging queue** ($(ist)): $([ "$same" = 1 ] && echo "\`${sha:0:7}\` is already on \`$BASE\`; testing \`$BASE\` (\`${merged_sha:0:7}\`) again" || echo "merged \`${sha:0:7}\` into \`$BASE\` as \`${merged_sha:0:7}\` (a merge commit pushed by the queue)"). **This PR stays open** — it is the one that later goes to production. Testing on $SITE now${RUN_URL:+ ([run]($RUN_URL))}."

  test_on_site "$merged_sha" "$n"
  remove_label "$n" "$TESTING"
  if [ -z "$TEST_FAIL" ]; then
    mark_verified "$n" "$sha" "$([ "$IGNORED_KNOWN" = 1 ] && echo "(Guest QA checks that were already failing on \`$BASE\` because of an earlier PR were not counted; production waits for that PR's fix.)")"
    note "#$n verified on $SITE"; return 0
  fi
  add_label "$n" "$FAILED"
  comment "$n" "❌ **Staging queue** ($(ist)): **failed on $SITE** — $TEST_FAIL
${TEST_FAILED:+
Failing checks:
\`\`\`
$TEST_FAILED
\`\`\`
}
$( [ "$CONTINUE_ON_FAIL" = 1 ] && echo "The queue goes on testing the next PRs; production waits until a fix for this passes." || echo "The queue is paused; nothing else is merged into \`$BASE\` until a fix passes.")

**Session that owns this PR — fix it now, no need to ask the owner:**
1. Fix it **on this same branch** (\`$ref\`; the PR is still open — no new PR), and run the tests locally. Reproduce with the details above${RUN_URL:+ and the [run log]($RUN_URL) (artifact \`staging-queue-qa-*\`)}.
2. Push, and add the label **\`$FIX\`** — do not merge anything. The queue merges the new commits into \`$BASE\` and tests them first, and resumes by itself when they pass.
3. If the failure was not caused by this change (site/host down), say so here and close the \`$PAUSED\` issue instead."
  note "#$n FAILED: $TEST_FAIL"
  echo "$TEST_FAIL"; return 1
}

# ---------------------------------------------------------------- one PR
# Returns 0 = verified, 1 = failed on staging (queue pauses), 2 = skipped.
process_pr() {
  local n="$1" pr head sha ref state behind as_is="" merged_sha runs qa_log renumbered rc_rn
  pr="$(api "repos/$REPO/pulls/$n")"
  [ "$(jq -r .state <<<"$pr")" = open ] || return 2
  # One PR from CI to production: a PR into main is merged into staging by push.
  if [ "$(jq -r '.base.ref // empty' <<<"$pr")" = "$MAIN" ]; then
    if [ "$ONE_PR_LIVE" != 1 ]; then note "#$n is a PR into $MAIN: not yet ($MAIN has no scripts/prod-db/staging-gate.sh); left as it is"; return 2; fi
    process_main_pr "$n" "$pr"; return
  fi
  sha="$(jq -r .head.sha <<<"$pr")"; ref="$(jq -r .head.ref <<<"$pr")"
  note "#$n ($ref): checking"
  # ready-for-staging is removed whenever a PR is blocked, so a PR carrying
  # both labels was queued again after a fix: clear the old block.
  remove_label "$n" "$BLOCKED"

  # Up to date with staging? (Only then do the checks cover what will land.)
  # Behind, but staging's changes touch none of its files: merge it as it is
  # and let staging's CI on the merge test the two together (option A).
  behind="$(api "repos/$REPO/compare/$BASE...$sha" --jq .behind_by)"
  if [ "$behind" -gt 0 ] && as_is="$(merge_as_is "$sha")"; then
    note "#$n is $behind commit(s) behind $BASE, but nothing $BASE gained since it branched off touches its files and $BASE's runs on ${as_is:0:7} passed — merging it as it is, without updating the branch (option A); $BASE's CI tests the merge"
  elif [ "$behind" -gt 0 ]; then
    as_is=""
    note "#$n is $behind commit(s) behind $BASE — updating the branch"
    if ! try_write -X PUT "repos/$REPO/pulls/$n/update-branch" -f expected_head_sha="$sha" >/dev/null; then
      # Only a merge conflict is for the PR's session to fix. Anything else (the
      # token cannot write, the branch moved since it was read, GitHub down)
      # leaves the PR queued and fails the run; the next trigger tries again.
      if [ "$WRITE_STATUS" != 422 ] || { [[ "$WRITE_ERROR" != *onflict* ]] && [ "$(mergeable "$n")" != false ]; }; then
        note "#$n left queued: could not update its branch (HTTP $WRITE_STATUS: $WRITE_ERROR)"
        write_failed; return 2
      fi
      # Only the migration journal? Then renumber and carry on (README).
      renumbered="$(renumber_migrations "$n" "$pr")"; rc_rn=$?
      case "$rc_rn" in
        0)
          sha="$(head -1 <<<"$renumbered")"
          comment "$n" "🔢 **Staging queue** ($(ist)): the only conflict with \`$BASE\` was the migration journal (another PR took the same migration number). The queue merged \`$BASE\` into this branch and renumbered this PR's migrations (\`${sha:0:7}\`):
\`\`\`
$(tail -n +2 <<<"$renumbered")
\`\`\`
Nothing for you to do unless a number is listed above as still mentioned in prose. **Session that owns this PR:** pull before pushing again."
          note "#$n: migrations renumbered past $BASE's and pushed as ${sha:0:7}"
          ;;
        2) note "#$n left queued: could not renumber its migrations this time"; return 2 ;;
        *)
          add_label "$n" "$BLOCKED"; remove_label "$n" "$READY"
          comment "$n" "⛔ **Staging queue** ($(ist)): could not bring this branch up to date with \`$BASE\` (merge conflict). **Session that owns this PR:** merge \`origin/$BASE\` into this branch, resolve the conflict, run the tests, push, and add \`$READY\` again — no need to ask the owner. (If only \`drizzle/meta/_journal.json\` conflicts, \`node scripts/db/renumber-migrations.mjs origin/$BASE\` resolves it.)"
          return 2
          ;;
      esac
    else
      [ "$DRY_RUN" = 1 ] && return 2
      local start=$SECONDS
      while head="$(api "repos/$REPO/pulls/$n" --jq .head.sha)"; [ "$head" = "$sha" ]; do
        [ $((SECONDS - start)) -ge 300 ] && break; sleep 10
      done
      sha="$head"
    fi
  fi

  state="$(wait_checks "$sha")"
  if [ "$state" != success ]; then
    add_label "$n" "$BLOCKED"; remove_label "$n" "$READY"
    comment "$n" "⛔ **Staging queue** ($(ist)): not merged — checks on \`${sha:0:7}\`: ${state#failure:}. **Session that owns this PR:** fix it on this branch, push, and add \`$READY\` again — no need to ask the owner."
    note "#$n blocked: ${state#failure:}"; return 2
  fi

  if [ "$(mergeable "$n")" = false ]; then
    # Staging moved while the checks ran. A journal-only conflict is renumbered;
    # its CI starts again, so the PR stays queued for the next run.
    renumbered="$(renumber_migrations "$n" "$(api "repos/$REPO/pulls/$n")")"; rc_rn=$?
    if [ "$rc_rn" = 2 ]; then note "#$n left queued: could not renumber its migrations this time"; return 2; fi
    if [ "$rc_rn" = 0 ]; then
      comment "$n" "🔢 **Staging queue** ($(ist)): \`$BASE\` moved while this PR's checks ran, and the only conflict was the migration journal. The queue renumbered this PR's migrations (\`$(head -1 <<<"$renumbered" | cut -c1-7)\`):
\`\`\`
$(tail -n +2 <<<"$renumbered")
\`\`\`
It stays queued; the next queue run merges it once its checks pass. **Session that owns this PR:** pull before pushing again."
      note "#$n: migrations renumbered after $BASE moved; left queued"
      return 2
    fi
    add_label "$n" "$BLOCKED"; remove_label "$n" "$READY"
    comment "$n" "⛔ **Staging queue** ($(ist)): merge conflict with \`$BASE\`. **Session that owns this PR:** merge \`origin/$BASE\` into this branch, resolve the conflict, run the tests, push, and add \`$READY\` again — no need to ask the owner."
    return 2
  fi

  wait_staging_idle
  # Merged as it is: only onto the staging head that was checked. If staging
  # moved meanwhile, its push starts another queue run, which looks again.
  if [ -n "$as_is" ] && [ "$(api "repos/$REPO/branches/$BASE" --jq .commit.sha)" != "$as_is" ]; then
    note "#$n left queued: $BASE moved after it was checked; the next run looks at it again"; return 2
  fi
  if [ "$DRY_RUN" = 1 ]; then note "DRY RUN: would merge #$n at ${sha:0:7} and test $SITE"; return 2; fi
  # Not while GitHub refuses this run's writes: the PR could not be labelled
  # or told how its test went.
  [ "$write_errors" = 0 ] || return 2

  if ! try_write -X PUT "repos/$REPO/pulls/$n/merge" -f merge_method=merge -f sha="$sha" --jq .sha >/dev/null; then
    # 405 not mergeable right now, 409 the branch moved: the next trigger
    # tries again. Anything else fails the run.
    case "$WRITE_STATUS" in
      405|409) comment "$n" "⛔ **Staging queue** ($(ist)): GitHub refused the merge (HTTP $WRITE_STATUS: $WRITE_ERROR). Will retry on the next trigger." ;;
      *) note "#$n left queued: GitHub refused the merge"; write_failed ;;
    esac
    return 2
  fi
  merged_sha="$WRITE_OUT"
  remove_label "$n" "$READY"; add_label "$n" "$TESTING"
  note "#$n merged into $BASE as ${merged_sha:0:7}"
  update_tracker "🧪 testing #$n on $SITE"
  comment "$n" "🧪 **Staging queue** ($(ist)): merged into \`$BASE\` as \`${merged_sha:0:7}\`.${as_is:+ It was behind \`$BASE\` and was merged as it was, without updating the branch, because nothing \`$BASE\` gained since it branched off changes its files (option A, docs/staging-queue/README.md). The CI of \`$BASE\` on the merge is the first test of the two together.} Testing on $SITE now${RUN_URL:+ ([run]($RUN_URL))}."

  local fail="" failed_tests=""
  runs="$(wait_merge_runs "$merged_sha")"
  [ "$runs" = success ] || fail="staging runs: ${runs#failure:}"
  [ -n "$fail" ] || fail="$(site_fail "$merged_sha")"
  if [ -z "$fail" ] && [ -n "$QA_SCRIPT" ]; then
    qa_log="$(mktemp)"
    if ! bash "$QA_SCRIPT" "$merged_sha" "$SITE" "$n" 2>&1 | tee "$qa_log" >&2; then
      failed_tests="$(grep -E '✘|^\s+[0-9]+\) ' "$qa_log" | sed 's/^[[:space:]]*//' | sort -u | head -15)"
      fail="guest QA tier failed on $SITE ($(grep -oE '[0-9]+ failed' "$qa_log" | tail -1))"
      if [ "$CONTINUE_ON_FAIL" = 1 ] && only_known <<<"$failed_tests"; then
        note "#$n: guest QA failed only on checks already failing on $BASE (known failures) — counted as passed"
        fail="" IGNORED_KNOWN=1
      fi
    fi
  fi
  [ -z "$FAILS_OUT" ] || printf '%s\n' "$failed_tests" > "$FAILS_OUT"

  remove_label "$n" "$TESTING"
  if [ -z "$fail" ]; then
    add_label "$n" "$VERIFIED"
    comment "$n" "✅ **Staging queue** ($(ist)): verified on $SITE — staging CI and migrations passed, the deploy is live, the site kept answering and the guest QA tier passed. Signed-in QA and production stay with the session/owner.$([ "$IGNORED_KNOWN" = 1 ] && echo " (Guest QA checks that were already failing on \`$BASE\` because of an earlier PR were not counted; production waits for that PR's fix.)")"
    note "#$n verified on $SITE"; return 0
  fi
  add_label "$n" "$FAILED"
  comment "$n" "❌ **Staging queue** ($(ist)): **failed on $SITE** — $fail
${failed_tests:+
Failing checks:
\`\`\`
$failed_tests
\`\`\`
}
$( [ "$CONTINUE_ON_FAIL" = 1 ] && echo "The queue goes on testing the next PRs; production waits until a fix for this passes." || echo "The queue is paused; nothing else is merged into \`$BASE\` until a fix passes.")

**Session that owns this PR — fix it now, no need to ask the owner:**
1. \`git fetch origin $BASE\` and branch from \`origin/$BASE\` (this PR is already merged, so don't reuse its branch).
2. Reproduce with the details above${RUN_URL:+ and the [run log]($RUN_URL) (artifact \`staging-queue-qa-*\`)}, fix, and run the tests locally.
3. Open a PR into \`$BASE\` titled \`Repair for #$n: …\` (not \`Fix #$n\`: GitHub would close #$n when it merges) and add the label **\`$FIX\`** — do not merge it. The queue merges and tests fixes first and resumes by itself when one passes.
4. If the failure was not caused by this change (site/host down), say so here and close the \`$PAUSED\` issue instead."
  note "#$n FAILED: $fail"
  echo "$fail"; return 1
}

# ---------------------------------------------------------------- a batch
prs() { local n o=""; for n in "$@"; do [ -n "$n" ] && o="$o${o:+, }#$n"; done; echo "$o"; }
# GitHub marks a PR merged once its head is on the base; if one of a batch is
# still open (its branch moved meanwhile), close it with a pointer to the batch.
close_if_open() { # $1 = batch PR, then the batch's PRs
  local bpr="$1" n; shift
  for n in "$@"; do
    [ -z "${ISMAIN[$n]:-}" ] || continue # a PR into main stays open: it is the one released later
    [ "$(api "repos/$REPO/pulls/$n" --jq .state 2>/dev/null)" = open ] || continue
    comment "$n" "Merged into \`$BASE\` as part of batch #$bpr, so this PR is closed (its commits are on \`$BASE\`)."
    write -X PATCH "repos/$REPO/pulls/$n" -f state=closed >/dev/null
  done
}
# Batch mode (owner, 25 Nov 2026; README, "Batches"). Testing every PR on its
# own costs about 90 min each, mostly the same CI run twice. With
# QUEUE_BATCH_SIZE > 1 and the queue not paused, up to that many queued PRs
# whose own checks passed are tested TOGETHER:
#   1. a branch queue/batch-<time> = staging + each PR merged in order. A PR
#      whose only conflict is the migration journal gets the same renumbering
#      as above (pushed to its own branch, so GitHub sees it merged later); a
#      PR with any other conflict is left out and keeps its place;
#   2. that branch goes up as one PR into staging; its CI tests the
#      combination once. CI fails → the batch PR is closed and these PRs are
#      tested one at a time in this run (that finds the culprit; nothing on
#      staging changed);
#   3. CI passed → the batch PR is merged (one push to staging). Staging's CI
#      is not waited for again when the merge has the very tree that was
#      tested; "Test database" (migrations), the deploy, the post-deploy check
#      and the guest QA tier run once for the whole batch;
#   4. passed → every PR in it (and the batch PR) is staging-verified.
#      Failed → all of them are staging-failed and the queue pauses as for one
#      PR; the failing checks name the culprit and a fix PR goes first.
# A PR labelled staging-solo is never batched. Fixes (staging-fix) always go
# one at a time, first.
# $@ = candidate PR numbers, oldest first.
# Returns 0 verified, 1 failed on staging (pause), 2 no batch (fewer than two
# could go in, or staging moved: carry on one at a time), 3 the batch's CI
# failed (test its PRs one at a time). Writes the PRs it dealt with to
# $BATCH_OUT on the first line (0, 1, 3), then the reason (1).
declare -A ISMAIN=() BROUGHT=() # batch: PRs into main, and the commit of each that went in
process_batch() {
  local cands=("$@") picked=() n pr labels dir auth base stamp branch bpr bsha state tree_tested
  local merged_sha runs fail="" failed_tests="" qa_log list renum=() out
  for n in "${cands[@]}"; do
    [ "${#picked[@]}" -ge "$BATCH_SIZE" ] && break
    pr="$(api "repos/$REPO/pulls/$n")" || continue
    [ "$(jq -r .state <<<"$pr")" = open ] || continue
    [ "$(jq -r '.base.ref // empty' <<<"$pr")" != "$MAIN" ] || [ "$ONE_PR_LIVE" = 1 ] || continue
    labels="$(jq -r '[.labels[].name] | join(" ")' <<<"$pr")"
    case " $labels " in *" $SOLO "*|*" $FIX "*|*" $BLOCKED "*) continue ;; esac
    [ "$(jq -r .head.repo.full_name <<<"$pr")" = "$REPO" ] || continue # a fork: renumbering could not push there
    [ "$(checks_state "$(jq -r .head.sha <<<"$pr")")" = success ] || continue
    picked+=("$n")
  done
  [ "${#picked[@]}" -ge 2 ] || return 2
  note "batch: trying $(prs "${picked[@]}") together"

  base="$(api "repos/$REPO/branches/$BASE" --jq .commit.sha)" && [ -n "$base" ] || return 2
  dir="$(mktemp -d)"
  auth="AUTHORIZATION: basic $(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\n')"
  b() { git -C "$dir" -c http.extraheader="$auth" -c user.name="GoKesari staging queue" \
          -c user.email="staging-queue@users.noreply.github.com" "$@"; }
  local tool="$QUEUE_DIR/renumber-migrations.mjs"
  [ -f "$tool" ] || tool="$QUEUE_DIR/../db/renumber-migrations.mjs"
  if ! { git -c http.extraheader="$auth" clone -q --no-checkout "$GIT_URL" "$dir" 2>/dev/null &&
         b fetch -q origin "$BASE" && b checkout -q -b batch "$base"; }; then
    log "batch: could not clone"; rm -rf "$dir"; return 2
  fi
  local inb=() ref
  QG_DIR="$dir" QG_AUTH="$auth"; b fetch -q origin "$MAIN" || true # bring_in works in the same clone
  for n in "${picked[@]}"; do
    pr="$(api "repos/$REPO/pulls/$n")"; ref="$(jq -r .head.ref <<<"$pr")"
    if [ "$(jq -r '.base.ref // empty' <<<"$pr")" = "$MAIN" ]; then
      # One PR into main: merged into the batch as into staging (bring_in); it stays open.
      bring_in "$n" "$ref" batch; case $? in
        0) ISMAIN[$n]=1 BROUGHT[$n]="$BROUGHT_SHA"; inb+=("$n")
           if [ "$RENUMBERED" = 1 ]; then
             renum+=("$n")
             [ "$DRY_RUN" = 1 ] || comment "$n" "🔢 **Staging queue** ($(ist)): to test this PR in a batch, the queue renumbered its migrations past \`$BASE\`'s **on this branch** (\`${BROUGHT_SHA:0:7}\`; nothing of \`$BASE\` was merged into it):
\`\`\`
$RENUMBER_OUT
\`\`\`
**Session that owns this PR:** pull before pushing again."
           fi ;;
        4) note "batch: #$n left out (conflicts: $CONFLICTS); it keeps its place" ;;
        *) note "batch: #$n left out (could not merge it this time)" ;;
      esac
      continue
    fi
    b fetch -q origin "$ref" || { log "batch: #$n: could not fetch $ref"; continue; }
    if b merge -q --no-edit -m "Batch: merge #$n ($ref)" FETCH_HEAD >/dev/null 2>&1; then inb+=("$n"); continue; fi
    if [ "$(b diff --name-only --diff-filter=U)" != drizzle/meta/_journal.json ]; then
      b merge --abort; note "batch: #$n left out (conflicts with the PRs before it); it keeps its place"; continue
    fi
    # Only the journal: renumber on the PR's side (as renumber_migrations does),
    # push that to the PR's branch, and take it into the batch.
    b merge --abort
    b checkout -q -b "pr-$n" FETCH_HEAD
    if b merge -q --no-edit batch >/dev/null 2>&1 || [ "$(b diff --name-only --diff-filter=U)" != drizzle/meta/_journal.json ] ||
       ! out="$(cd "$dir" && node "$tool" batch 2>&1)" || [ -n "$(b diff --name-only --diff-filter=U)" ] ||
       ! b commit -q -m "Merge $BASE and the queue's batch into $ref; migrations renumbered by the staging queue" -m "$out"; then
      b merge --abort 2>/dev/null || true; b checkout -q batch
      note "batch: #$n left out (could not renumber its migrations here)"; continue
    fi
    if [ "$DRY_RUN" != 1 ] && ! b push -q origin "HEAD:refs/heads/$ref"; then
      b checkout -q batch; note "batch: #$n left out (its branch moved)"; continue
    fi
    b checkout -q batch && b merge -q --ff-only "pr-$n"
    inb+=("$n"); renum+=("$n")
    [ "$DRY_RUN" = 1 ] || comment "$n" "🔢 **Staging queue** ($(ist)): to test this PR in a batch, the queue merged \`$BASE\` (and the PRs before it in the batch) into this branch and renumbered its migrations:
\`\`\`
$out
\`\`\`
**Session that owns this PR:** pull before pushing again."
  done
  if [ "${#inb[@]}" -lt 2 ]; then rm -rf "$dir"; note "batch: fewer than two PRs went in — one at a time"; return 2; fi
  list="$(prs "${inb[@]}")"
  if [ "$DRY_RUN" = 1 ]; then note "DRY RUN: would test $list together on $SITE"; rm -rf "$dir"; return 2; fi
  [ "$write_errors" = 0 ] || { rm -rf "$dir"; return 2; }

  stamp="$(TZ=Asia/Kolkata date +%Y%m%d-%H%M%S)-$RANDOM"; branch="queue/batch-$stamp"
  b push -q origin "HEAD:refs/heads/$branch" || { rm -rf "$dir"; log "batch: could not push $branch"; return 2; }
  bsha="$(b rev-parse HEAD)"; rm -rf "$dir"
  local body="Staging queue batch ($(ist)): $list, tested together (docs/staging-queue/README.md, \"Batches\"). Opened and merged by the queue — do not edit.${RUN_URL:+ [Run]($RUN_URL).}"
  if ! try_write "repos/$REPO/pulls" -f title="Staging queue batch: $list" -f head="$branch" -f base="$BASE" -f body="$body" --jq .number >/dev/null; then
    write_failed; try_write -X DELETE "repos/$REPO/git/refs/heads/$branch" >/dev/null || true; return 2
  fi
  bpr="$WRITE_OUT"
  local m others
  for n in "${inb[@]}"; do
    others=(); for m in "${inb[@]}"; do [ "$m" = "$n" ] || others+=("$m"); done
    comment "$n" "📦 **Staging queue** ($(ist)): testing this PR together with $(prs "${others[@]}") in batch #$bpr (CI on the combination, then one deploy and QA on $SITE)."
  done
  update_tracker "📦 batch #$bpr: CI on $list"
  note "batch #$bpr ($list): waiting for CI on ${bsha:0:7}"

  state="$(wait_checks "$bsha")"
  if [ "$state" != success ]; then
    write -X PATCH "repos/$REPO/pulls/$bpr" -f state=closed >/dev/null
    try_write -X DELETE "repos/$REPO/git/refs/heads/$branch" >/dev/null || true
    comment "$bpr" "Batch CI failed (${state#failure:}); its PRs are tested one at a time instead."
    for n in "${inb[@]}"; do
      comment "$n" "📦 **Staging queue** ($(ist)): batch #$bpr's CI failed (${state#failure:}). Nothing was merged; the queue now tests this PR on its own."
    done
    note "batch #$bpr CI failed (${state#failure:}) — one at a time"
    echo "${inb[*]}" >>"$BATCH_OUT"; return 3
  fi

  wait_staging_idle
  if [ "$(api "repos/$REPO/branches/$BASE" --jq .commit.sha)" != "$base" ]; then
    write -X PATCH "repos/$REPO/pulls/$bpr" -f state=closed >/dev/null
    try_write -X DELETE "repos/$REPO/git/refs/heads/$branch" >/dev/null || true
    note "batch #$bpr dropped: $BASE moved while its CI ran"; return 2
  fi
  # The tree GitHub's CI tested: the PR's test merge onto this same staging head.
  tree_tested="$(api "repos/$REPO/pulls/$bpr" --jq .merge_commit_sha)" &&
    tree_tested="$(api "repos/$REPO/git/commits/$tree_tested" --jq .tree.sha)" || tree_tested=""
  if ! try_write -X PUT "repos/$REPO/pulls/$bpr/merge" -f merge_method=merge -f sha="$bsha" \
         -f commit_title="Merge pull request #$bpr: staging queue batch $list" --jq .sha >/dev/null; then
    write_failed; note "batch #$bpr: GitHub refused the merge"; return 2
  fi
  merged_sha="$WRITE_OUT"
  try_write -X DELETE "repos/$REPO/git/refs/heads/$branch" >/dev/null || true
  for n in "$bpr" "${inb[@]}"; do
    remove_label "$n" "$READY"
    # A PR into main stays open: no label may leave it queued or with an old verdict.
    [ -z "${ISMAIN[$n]:-}" ] || { remove_label "$n" "$FIX"; remove_label "$n" "$VERIFIED"; remove_label "$n" "$FAILED"; }
    add_label "$n" "$TESTING"
  done
  note "batch #$bpr ($list) merged into $BASE as ${merged_sha:0:7}"
  update_tracker "🧪 testing batch #$bpr ($list) on $SITE"

  local skip=""
  if [ -n "$tree_tested" ] && [ "$(api "repos/$REPO/git/commits/$merged_sha" --jq .tree.sha)" = "$tree_tested" ]; then
    skip="$CI_WORKFLOW"; log "merge has the tree batch CI tested: not waiting for $BASE's $CI_WORKFLOW again"
  fi
  runs="$(wait_merge_runs "$merged_sha" "$skip")"
  [ "$runs" = success ] || fail="staging runs: ${runs#failure:}"
  [ -n "$fail" ] || fail="$(site_fail "$merged_sha")"
  if [ -z "$fail" ] && [ -n "$QA_SCRIPT" ]; then
    qa_log="$(mktemp)"
    if ! bash "$QA_SCRIPT" "$merged_sha" "$SITE" "$bpr" 2>&1 | tee "$qa_log" >&2; then
      failed_tests="$(grep -E '✘|^\s+[0-9]+\) ' "$qa_log" | sed 's/^[[:space:]]*//' | sort -u | head -15)"
      fail="guest QA tier failed on $SITE ($(grep -oE '[0-9]+ failed' "$qa_log" | tail -1))"
      if [ "$CONTINUE_ON_FAIL" = 1 ] && only_known <<<"$failed_tests"; then
        note "batch #$bpr: guest QA failed only on checks already failing on $BASE (known failures) — counted as passed"
        fail="" IGNORED_KNOWN=1
      fi
    fi
  fi
  [ -z "$FAILS_OUT" ] || printf '%s\n' "$failed_tests" > "$FAILS_OUT"

  for n in "$bpr" "${inb[@]}"; do remove_label "$n" "$TESTING"; done
  if [ -z "$fail" ]; then
    add_label "$bpr" "$VERIFIED"
    for n in "${inb[@]}"; do
      if [ -n "${ISMAIN[$n]:-}" ]; then mark_verified "$n" "${BROUGHT[$n]}" "(Tested in batch #$bpr with $list.)"; continue; fi
      add_label "$n" "$VERIFIED"
      comment "$n" "✅ **Staging queue** ($(ist)): verified on $SITE in batch #$bpr ($list) — CI on the combination and migrations passed, the deploy is live, the site kept answering and the guest QA tier passed. Signed-in QA and production stay with the session/owner."
    done
    note "batch #$bpr ($list) verified on $SITE"
    close_if_open "$bpr" "${inb[@]}"
    echo "${inb[*]}" >>"$BATCH_OUT"; return 0
  fi
  for n in "$bpr" "${inb[@]}"; do add_label "$n" "$FAILED"; done
  for n in "${inb[@]}"; do
    comment "$n" "❌ **Staging queue** ($(ist)): **batch #$bpr ($list) failed on $SITE** — $fail
${failed_tests:+
Failing checks:
\`\`\`
$failed_tests
\`\`\`
}
$( [ "$CONTINUE_ON_FAIL" = 1 ] && echo "The queue goes on testing the next PRs; production waits for the fix." || echo "The queue is paused.") **Session whose change the failing checks point at:** $( [ -n "${ISMAIN[$n]:-}" ] && echo "fix it on this same branch (the PR is still open — no new PR), push, and add the label **\`$FIX\`**" || echo "branch from \`origin/$BASE\`, fix, and open a PR into \`$BASE\` titled \`Repair for #$n: …\` (not \`Fix #$n\`, which closes #$n) with the label **\`$FIX\`**"). If it is not this PR's, say so here."
  done
  note "batch #$bpr ($list) FAILED: $fail"
  close_if_open "$bpr" "${inb[@]}"
  { echo "${inb[*]}"; echo "batch #$bpr ($list): $fail"; } >>"$BATCH_OUT"; return 1
}

# Continue mode: a failure is recorded on the pause issue (opened if needed)
# with the failing guest QA checks as known failures, and the queue goes on.
# $1 = what failed ("#7" or "batch #90 (#7, #8)"), $2 = the reason.
record_failure() {
  local what="$1" why="$2" fails body
  fails="$(cat "$FAILS_OUT" 2>/dev/null || true)"
  if [ -z "$paused" ]; then
    write "repos/$REPO/issues" -f title="Staging queue: $what failed on test.gokesari.com (queue continues)" \
      -f "labels[]=$PAUSED" -f body="$what was merged into \`$BASE\` and failed on $SITE ($(ist)):

$why

The queue goes on testing the next PRs (README, \"Known failures\"): a later PR whose guest QA fails only on the checks below still passes; any new failure fails it. Fixes (\`$FIX\`) go first. **Production waits:** nothing after $what is released until a fix passes and closes this issue.
${RUN_URL:+
Run: $RUN_URL}

$(known_block "$fails")" >/dev/null
    paused="$(printf '%s' "${WRITE_OUT:-}" | jq -r '.number // empty' 2>/dev/null || true)"
    [ -n "$paused" ] || paused="$(pause_issue)"
  else
    body="$(api "repos/$REPO/issues/$paused" --jq .body | sed '/^<!-- known-failures$/,/^-->$/d')"
    load_known "$paused"
    write -X PATCH "repos/$REPO/issues/$paused" -f body="$body
$(known_block "$fails")" >/dev/null
    comment "$paused" "❌ $what also failed on $SITE ($(ist)): $why"
  fi
  LAST_PAUSE="$paused"
  load_known "$paused"
}

# ---------------------------------------------------------------- main
check_write_access
ensure_labels
ONE_PR_LIVE="$(one_pr_live)"
note "queue started (base $BASE, site $SITE$([ "$DRY_RUN" = 1 ] && echo ', DRY RUN'); PRs into $MAIN (one PR to production): $([ "$ONE_PR_LIVE" = 1 ] && echo taken || echo "not yet — $MAIN has no scripts/prod-db/staging-gate.sh"))"
processed=0 rc=0
while [ "$processed" -lt "$MAX_PRS" ]; do
  paused="$(pause_issue)"
  [ "$CONTINUE_ON_FAIL" = 1 ] && load_known "$paused"
  if [ -n "$paused" ] && [ "$CONTINUE_ON_FAIL" != 1 ]; then mapfile -t list < <(candidates "$FIX")
  else mapfile -t list < <(candidates "$FIX"; candidates "$READY"); fi
  # first one not seen in this run (a skipped PR stays labelled only if dry run)
  next=""
  for c in "${list[@]}"; do
    [ -n "$c" ] || continue
    case " ${seen:-} " in *" $c "*) continue ;; esac
    next="$c"; break
  done
  if [ -z "$next" ]; then
    [ -n "$paused" ] && update_tracker "⛔ PAUSED — see #$paused (waiting for a PR labelled \`$FIX\`)" || update_tracker "✅ idle — nothing queued"
    break
  fi
  # Start no PR this run may not finish. GitHub stops the job at 350 min
  # (staging-queue.yml) and one PR takes up to about 90 min. On 20 Nov 2026 a
  # run was stopped at 06.08 IST during #420's guest QA: #420 stayed merged
  # and labelled staging-testing, with no verdict. The next run (a push to
  # staging, a label, or the hourly schedule) carries on with the queue.
  if [ "$SECONDS" -ge "$RUN_BUDGET" ]; then
    note "run time budget reached ($((SECONDS / 60)) of $((RUN_BUDGET / 60)) min): #$next waits for the next run"
    update_tracker "⏭ handing over — #$next is next; the next run (a push to \`$BASE\`, a label, or the hourly check) carries on"
    break
  fi
  [ "$write_errors" = 0 ] || break # GitHub refused a write: start no PR (fails below)

  # Batch mode: not while paused, not for fixes, not after a batch's CI failed
  # in this run (its PRs then go one at a time).
  if [ "$BATCH_SIZE" -gt 1 ] && { [ -z "$paused" ] || [ "$CONTINUE_ON_FAIL" = 1 ]; } && [ "${batch_off:-0}" = 0 ] &&
     [ -z "$(candidates "$FIX" | grep -vxF -f <(tr ' ' '\n' <<<"${seen:-}" | grep .) || true)" ]; then
    pool=()
    for c in "${list[@]}"; do
      [ -n "$c" ] || continue
      case " ${seen:-} " in *" $c "*) continue ;; esac
      pool+=("$c")
    done
    if [ "${#pool[@]}" -ge 2 ]; then
      BATCH_OUT="$(mktemp)" FAILS_OUT="$(mktemp)" IGNORED_KNOWN=0
      set +e; process_batch "${pool[@]}" >&2; res=$?; set -e
      done_prs="$(head -1 "$BATCH_OUT")"; reason="$(tail -1 "$BATCH_OUT")"
      case "$res" in
        0) seen="${seen:-} $done_prs"; processed=$((processed + $(wc -w <<<"$done_prs"))); continue ;;
        3) batch_off=1; continue ;; # the same PRs now go one at a time
        1)
          if [ "$CONTINUE_ON_FAIL" = 1 ]; then
            seen="${seen:-} $done_prs"; processed=$((processed + $(wc -w <<<"$done_prs")))
            record_failure "a batch ($(prs $done_prs))" "$reason"
            update_tracker "⚠️ known failure on staging (see #$paused) — queue continues"
            rc=1; continue
          fi
          write "repos/$REPO/issues" -f title="Staging queue paused — batch failed on test.gokesari.com" \
            -f "labels[]=$PAUSED" -f body="A batch ($(prs $done_prs)) was merged into \`$BASE\` and failed on $SITE ($(ist)):

$reason

Nothing else is merged into staging until this is resolved. Open a fix PR into \`$BASE\` labelled \`$FIX\` (the failing checks in the PRs' comments name the culprit), or close this issue if the failure was not caused by the change.
${RUN_URL:+
Run: $RUN_URL}" >/dev/null
          update_tracker "⛔ PAUSED — a batch failed on staging"
          rc=1; break ;;
        *) : ;; # no batch this time: the next PR goes on its own, then batching is tried again
      esac
    fi
  fi

  seen="${seen:-} $next"
  update_tracker "▶️ running — checking #$next"
  [ "$write_errors" = 0 ] || break # GitHub refused a write: start no PR (fails below)
  # A verified PR closes the pause issue only if it is a fix (while paused,
  # only fixes ran before continue mode) and passed without known failures.
  # Decided before the PR runs: once merged it is no longer an open candidate
  # (26 Nov 2026: fix #598 passed but the pause issues stayed open).
  is_fix=1
  [ "$CONTINUE_ON_FAIL" = 1 ] && { candidates "$FIX" | grep -qxF "$next" || is_fix=0; }
  out="$(mktemp)" FAILS_OUT="$(mktemp)" IGNORED_KNOWN=0
  set +e; process_pr "$next" > "$out"; res=$?; set -e
  reason="$(tail -1 "$out")"
  processed=$((processed + 1))
  if [ "$res" = 0 ] && [ -n "$paused" ] && [ "$is_fix" = 1 ] && [ "$IGNORED_KNOWN" = 0 ]; then
    # Close every open pause issue (a run can have opened more than one).
    for p in $(api "repos/$REPO/issues?state=open&labels=$PAUSED&per_page=20" --jq '.[].number') $paused; do
      [ "$(api "repos/$REPO/issues/$p" --jq .state 2>/dev/null || true)" = open ] || continue
      write -X PATCH "repos/$REPO/issues/$p" -f state=closed >/dev/null
      comment "$p" "✅ Fix #$next verified on $SITE ($(ist)). Queue resumed."
    done
    paused="" LAST_PAUSE=""
  fi
  if [ "$res" = 1 ] && [ "$CONTINUE_ON_FAIL" = 1 ]; then
    record_failure "#$next" "$reason"
    update_tracker "⚠️ known failure on staging (see #$paused) — queue continues"
    rc=1; continue
  fi
  if [ "$res" = 1 ]; then
    if [ -z "$paused" ]; then
      write "repos/$REPO/issues" -f title="Staging queue paused — #$next failed on test.gokesari.com" \
        -f "labels[]=$PAUSED" -f body="PR #$next was merged into \`$BASE\` and failed on $SITE ($(ist)):

$reason

Nothing else is merged into staging until this is resolved. Either:
- open a fix PR into \`$BASE\` and label it \`$FIX\` — the queue merges and tests it first, and closes this issue when it passes; or
- if the failure was not caused by the change (e.g. the host was down), close this issue — the queue continues on its next trigger.
${RUN_URL:+
Run: $RUN_URL}" >/dev/null
    else
      comment "$paused" "❌ Fix attempt #$next also failed ($(ist)): $reason"
    fi
    update_tracker "⛔ PAUSED — #$next failed on staging"
    rc=1; break
  fi
done
if [ "$write_errors" -gt 0 ]; then
  note "run failed: GitHub refused $write_errors write(s) (errors above); PRs not dealt with stay queued"
  update_tracker "⛔ run failed — GitHub refused a write; queued PRs stay queued for the next run"
  rc=1
fi
exit "$rc"
