#!/usr/bin/env bash
# Tests of scripts/ci/scope.sh in throwaway repositories with a fake `gh`.
# The fake answers with real GitHub JSON and runs the script's own --jq filter,
# so the filter is tested too. Needs jq. CI runs this in the "scope" job.
set -uo pipefail
command -v jq >/dev/null || { echo "needs jq (macOS: brew install jq)"; exit 2; }
SCRIPT="$(cd "$(dirname "$0")" && pwd)/scope.sh"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@example.com GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@example.com
mkdir "$T/bin"
cat >"$T/bin/gh" <<'GH'
#!/usr/bin/env bash
# FAKE_PUSH_OK: the commit passed on a push. FAKE_ARTIFACTS: the API's answer
# ("fail" = HTTP error), given only when asked about the tree FAKE_TREE.
if [ "$1 $2" = "run list" ]; then echo "${FAKE_PUSH_OK:-0}"; exit 0; fi
[ "${FAKE_ARTIFACTS:-}" = fail ] && { echo '{"message":"Server Error"}'; exit 1; }
body='{"artifacts":[]}'
case "$2" in *"name=ci-passed-${FAKE_TREE:-none}&"*) body="$FAKE_ARTIFACTS" ;; esac
while [ $# -gt 0 ]; do [ "$1" = --jq ] && filter="$2"; shift; done
jq -r "$filter" <<<"$body"
GH
chmod +x "$T/bin/gh"; export PATH="$T/bin:$PATH" GITHUB_REPOSITORY=acme/shop

# A base, and a PR changing $1 merged into it with --no-ff; main gained a
# commit of its own first when $2 = moved.
repo() {
  R="$T/r$RANDOM$RANDOM"; git init -q -b main "$R"; cd "$R" || exit 1
  echo 1 >a.ts; git add .; git commit -qm base
  git checkout -qb pr; mkdir -p "$(dirname "$1")"; echo 2 >"$1"; git add .; git commit -qm change
  git checkout -q main; [ "${2:-}" = moved ] && { echo 3 >other.ts; git add .; git commit -qm other; }
  BEFORE="$(git rev-parse HEAD)"; git merge -q --no-ff --no-edit pr
  TREE="$(git rev-parse 'HEAD^{tree}')"
}
fails=0
check() { # name, expected "app mobile", then VAR=value …
  local name="$1" want="$2" out got; shift 2
  : >"$T/out"
  out="$(env EVENT=push BEFORE="$BEFORE" GITHUB_OUTPUT="$T/out" "$@" bash "$SCRIPT" 2>&1)"
  got="$(sed -n 's/^app=//p' "$T/out") $(sed -n 's/^mobile=//p' "$T/out")"
  if [ "$got" = "$want" ]; then echo "ok   $name"; else echo "FAIL $name: wanted '$want', got '$got' ($out)"; fails=$((fails + 1)); fi
}
art() { echo "{\"artifacts\":[{\"expired\":$1,\"workflow_run\":{\"id\":77,\"repository_id\":1,\"head_repository_id\":$2}}]}"; }

repo src/x.ts
check "no earlier pass: app runs" "yes no"
check "passed on a push" "no no" FAKE_PUSH_OK=1
check "same files passed on the PR" "no no" FAKE_TREE="$TREE" FAKE_ARTIFACTS="$(art false 1)"
check "same files, on a pull request event" "no no" EVENT=pull_request FAKE_TREE="$TREE" FAKE_ARTIFACTS="$(art false 1)"
check "a pass of other files does not count" "yes no" FAKE_TREE=1234 FAKE_ARTIFACTS="$(art false 1)"
check "a fork's pass does not count" "yes no" FAKE_TREE="$TREE" FAKE_ARTIFACTS="$(art false 2)"
check "a pass with no repository does not count" "yes no" FAKE_TREE="$TREE" FAKE_ARTIFACTS='{"artifacts":[{"expired":false,"workflow_run":null}]}'
check "an expired record does not count" "yes no" FAKE_TREE="$TREE" FAKE_ARTIFACTS="$(art true 1)"
check "GitHub does not answer: app runs" "yes no" FAKE_ARTIFACTS=fail
grep -qx "tree=$TREE" "$T/out" && echo "ok   hands the tree to the passed job" || { echo "FAIL tree output"; fails=$((fails + 1)); }

repo src/x.ts moved
check "main moved on: the PR's own files are not the merge's" "yes no" FAKE_TREE="$(git rev-parse 'pr^{tree}')" FAKE_ARTIFACTS="$(art false 1)"
repo docs/x.md;            check "documentation only" "no no"
repo mobile/x.ts;          check "mobile only" "no yes"
repo scripts/ci/x.sh;      check "CI itself changed" "yes yes"
repo src/x.ts;             check "unknown event" "yes yes" EVENT=schedule

[ "$fails" = 0 ] && echo "All scope tests passed." || { echo "$fails failed."; exit 1; }
