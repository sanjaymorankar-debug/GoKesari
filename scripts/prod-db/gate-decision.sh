#!/usr/bin/env bash
# Production database, pull request into main: run the job, or wait quietly?
# (18-Dec-2026, owner: every push to a PR that was not yet tested on staging
# sent a "Run failed: Production database" e-mail, about 70 in two days.)
#
# Runs staging-gate.sh and writes one of three answers to $GITHUB_OUTPUT as
# decision=...:
#   go    the PR may migrate production (verified on staging, or an old-flow
#         release PR). The prod-db job runs as before.
#   wait  not for production yet, and no green prod-db check exists on this
#         commit. The prod-db job is skipped under another name, so the
#         required check "prod-db" is simply missing ("Expected — waiting for
#         status to be reported"): main still refuses the merge, and nothing
#         fails, so no e-mail.
#   block not for production yet, but this commit already has a green prod-db
#         check (verified earlier, then labelled not-for-production or the label
#         removed), or the check runs could not be read. The prod-db job runs,
#         its gate fails red, and that newer result replaces the green one.
# This job itself never fails: any error ends in "block", the old red check.
#
# Env: GH_TOKEN, GITHUB_REPOSITORY, PR, HEAD_SHA, HEAD_REF; CHECK (optional).
set -uo pipefail

: "${PR:?}" "${HEAD_SHA:?}" "${HEAD_REF:?}" "${GITHUB_REPOSITORY:?}"
CHECK="${CHECK:-prod-db}"
out="${GITHUB_OUTPUT:-/dev/stdout}"
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
here="$(cd "$(dirname "$0")" && pwd)"

decide() { # $1 = decision, $2 = sentence for the run summary
  echo "decision=$1" >> "$out"
  echo "$2"
  { echo "### Production database: $1"; echo; echo "$2"; } >> "$summary"
  exit 0
}

if gate="$(GITHUB_STEP_SUMMARY=/dev/null bash "$here/staging-gate.sh" 2>&1)"; then
  decide go "PR #$PR may go to production: ${gate##*$'\n'}"
fi
reason="$(sed -n 's/^::error:://p' <<<"$gate" | head -1)"
reason="${reason:-staging-gate.sh stopped: ${gate##*$'\n'}}"

green="$(gh api "repos/$GITHUB_REPOSITORY/commits/$HEAD_SHA/check-runs?check_name=$CHECK&per_page=100" \
  --jq '[.check_runs[] | select(.conclusion == "success")] | length' 2>/dev/null)" || green=""
case "$green" in
  0) decide wait "Waiting for staging, nothing to do yet: $reason. The required check \`$CHECK\` stays missing until then, so main refuses the merge; it runs by itself when the staging queue adds staging-verified." ;;
  [1-9]*) decide block "$reason. Commit ${HEAD_SHA:0:7} already has a green \`$CHECK\` check, so \`$CHECK\` runs and fails to replace it." ;;
  *) decide block "$reason. The check runs of ${HEAD_SHA:0:7} could not be read, so \`$CHECK\` runs and fails as before." ;;
esac
