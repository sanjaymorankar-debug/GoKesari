#!/usr/bin/env bash
# Tests for scripts/prod-db/gate-decision.sh (and through it staging-gate.sh)
# against a fake `gh`: go, wait or block, and never a failure exit.
# CI runs this in the "scope" job (.github/workflows/ci.yml).
#
#   bash scripts/prod-db/gate-decision.test.sh
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/gate-decision.XXXXXX")" && [ -d "$WORK" ] || { echo "cannot make a temporary folder" >&2; exit 2; }; trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"
# The fake gh answers from $LABELS (one per line), $STATUS (the queue's commit
# status on the head), $COMMENTS (PR comment bodies) and $GREEN (green prod-db
# check runs on the head; "err" = the API refuses).
cat > "$WORK/bin/gh" <<'EOF'
#!/usr/bin/env bash
args="$*"
case "$args" in
  *"/labels"*) printf '%s' "${LABELS:-}"; [ -z "${LABELS:-}" ] || echo ;;
  *"/status"*) echo "${STATUS:-missing}" ;;
  *"/comments"*) printf '%s\n' "${COMMENTS:-}" ;;
  *"/check-runs"*)
    case "${GREEN:-0}" in err) echo "HTTP 403" >&2; exit 1 ;; *) echo "${GREEN:-0}" ;; esac ;;
  *) echo "fake gh: unexpected call: $args" >&2; exit 64 ;;
esac
EOF
chmod +x "$WORK/bin/gh"; export PATH="$WORK/bin:$PATH"
export GITHUB_REPOSITORY=acme/shop PR=7 HEAD_SHA=abc1234def HEAD_REF=feat/x GH_TOKEN=x

count=0; failed=0
# case <expected decision> <what> [VAR=value …]
case_() {
  local want="$1" what="$2"; shift 2
  local out="$WORK/out" got rc
  : > "$out"
  ( unset LABELS STATUS COMMENTS GREEN; export "$@" GITHUB_OUTPUT="$out" GITHUB_STEP_SUMMARY="$WORK/summary"
    bash "$HERE/gate-decision.sh" >/dev/null 2>&1 ); rc=$?
  got="$(sed -n 's/^decision=//p' "$out" | tail -1)"
  count=$((count + 1))
  if [ "$rc" = 0 ] && [ "$got" = "$want" ]; then echo "ok   $what"
  else failed=$((failed + 1)); echo "FAIL $what: wanted $want (exit 0), got '${got}' (exit $rc)"; fi
}

case_ wait  "a new PR, not tested yet"                       LABELS=ready-for-staging
case_ wait  "staging-blocked, never verified"                LABELS=$'ready-for-staging\nstaging-blocked'
case_ wait  "not-for-production, never green"                LABELS=$'staging-verified\nnot-for-production' STATUS=success
case_ wait  "verified an older commit; new push"             LABELS=staging-verified STATUS=missing COMMENTS="staging-queue:verified sha=0000000"
case_ go    "verified on exactly this commit"                LABELS=staging-verified STATUS=success
case_ go    "verified, marker comment names this commit"     LABELS=staging-verified STATUS=missing COMMENTS="… staging-queue:verified sha=abc1234def"
case_ go    "old-flow release PR (head staging)"             HEAD_REF=staging
case_ block "not-for-production after a green prod-db"       LABELS=$'staging-verified\nnot-for-production' STATUS=success GREEN=1
case_ block "staging-verified removed after a green prod-db" LABELS=ready-for-staging GREEN=2
case_ block "check runs cannot be read"                      LABELS=ready-for-staging GREEN=err

echo; echo "$((count - failed)) of $count passed"
[ "$failed" = 0 ]
