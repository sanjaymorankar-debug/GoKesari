#!/usr/bin/env bash
# Production database, pull request into main: may this PR migrate production?
# (docs/staging-queue/README.md, "One PR from CI to production", 12-Dec-2026.)
#
# Since 12-Dec-2026 every PR opens into main and stays open while the staging
# queue tests it on test.gokesari.com, so "a PR into main" no longer means
# "about to be released". Production is migrated only for a PR that
#   - carries the label staging-verified (the queue adds it),
#   - does not carry not-for-production (testing only; never merged into main),
#   - and whose head commit is the one the queue verified: the commit status
#     staging-queue/verified is success on exactly that commit (or, while the
#     queue's token cannot write statuses, the queue's last "verified" comment
#     names exactly that commit), so a commit pushed after the test has to go
#     through staging again.
# Otherwise it exits 1. On a PR, gate-decision.sh runs it first: then the
# prod-db job is skipped and the required check stays missing, which keeps the
# PR from being merged (ruleset "main: production database migrated before
# merge" requires it); only when that commit already had a green prod-db does
# the job run this again and fail red.
# The queue's staging-verified label runs the check again by itself.
#
# Old-flow release PRs (head staging or release/*) keep the old behaviour
# until none is left: they were tested on staging before they were opened.
#
# Env: GH_TOKEN, GITHUB_REPOSITORY, PR, HEAD_SHA, HEAD_REF; CONTEXT (optional).
set -euo pipefail

: "${PR:?}" "${HEAD_SHA:?}" "${HEAD_REF:?}" "${GITHUB_REPOSITORY:?}"
CONTEXT="${CONTEXT:-staging-queue/verified}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
say() { echo "$1" | tee -a "$summary"; }
stop() { # $1 = heading, $2 = what to do
  echo "::error::$1 — $2"
  { echo "### Production database: not for this PR yet — $1"; echo; echo "$2"; } >> "$summary"
  exit 1
}

case "$HEAD_REF" in
  staging|release/*)
    say "Old-flow release PR (\`$HEAD_REF\` → main): tested on staging before it was opened; the other guards apply."
    exit 0 ;;
esac

labels="$(gh api "repos/$GITHUB_REPOSITORY/issues/$PR/labels?per_page=100" --jq '.[].name')"
if grep -qxF not-for-production <<<"$labels"; then
  stop "PR #$PR is labelled not-for-production" \
    "It is for testing on test.gokesari.com only and must never be merged into main. When the owner approves it for production, remove the label; this check then runs again."
fi
if ! grep -qxF staging-verified <<<"$labels"; then
  stop "PR #$PR is not verified on test.gokesari.com yet" \
    "Add the label ready-for-staging. The staging queue merges it into staging, tests it and adds staging-verified, which runs this check again. Nothing was changed on production."
fi
state="$(gh api "repos/$GITHUB_REPOSITORY/commits/$HEAD_SHA/status" \
  --jq "[.statuses[] | select(.context == \"$CONTEXT\")][0].state // \"missing\"")"
if [ "$state" != success ]; then
  # Fallback while the queue's token cannot write commit statuses: the marker
  # its "verified" comment ends with, for exactly this commit.
  marked="$(gh api --paginate "repos/$GITHUB_REPOSITORY/issues/$PR/comments?per_page=100" --jq '.[].body' |
    grep -o 'staging-queue:verified sha=[0-9a-f]*' | tail -1 || true)"
  [ "${marked##*=}" != "$HEAD_SHA" ] || state=success
fi
if [ "$state" != success ]; then
  stop "commit ${HEAD_SHA:0:7} is not the one verified on staging" \
    "The staging queue verified an earlier commit of PR #$PR (status $CONTEXT on ${HEAD_SHA:0:7}: $state). Commits pushed after the test go through staging again: add ready-for-staging."
fi
say "PR #$PR: verified on test.gokesari.com at ${HEAD_SHA:0:7} (status $CONTEXT), not labelled not-for-production."
