#!/usr/bin/env bash
# Tests for post-deploy-check.sh against a fake site (curl) and a fake GitHub
# (gh): nothing goes out. CI runs this in the "scope" job.
#
#   bash scripts/release/post-deploy-check.test.sh
set -uo pipefail

SCRIPT="$(cd "$(dirname "$0")" && pwd)/post-deploy-check.sh"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
mkdir -p "$WORK/bin"

# /sw.js serves the lines of $FAKE_VERSIONS one after another (the last one
# stays); pages answer $FAKE_CODE.
cat > "$WORK/bin/curl" <<'EOF'
#!/usr/bin/env bash
case "$*" in
  */sw.js*)
    n=$(( $(cat "$FAKE_DIR/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$FAKE_DIR/n"
    total=$(wc -l < "$FAKE_DIR/versions"); [ "$n" -le "$total" ] || n=$total
    v="$(sed -n "${n}p" "$FAKE_DIR/versions")"
    [ "$v" != down ] || exit 7
    echo "const VERSION = \"$v\";" ;;
  *) echo "$FAKE_CODE 0.1" ;;
esac
EOF
# compare/<base>...<head>: "ahead" only for the head in $FAKE_AHEAD.
cat > "$WORK/bin/gh" <<'EOF'
#!/usr/bin/env bash
echo "$2" >> "$FAKE_DIR/gh"
[ "$FAKE_AHEAD" != error ] || { echo '{"message":"Not Found"}'; exit 1; }
[ "${2##*...}" = "$FAKE_AHEAD" ] && echo ahead || echo diverged
EOF
printf '#!/usr/bin/env bash\nexit 0\n' > "$WORK/bin/sleep"
chmod +x "$WORK/bin/"*

WANT=cd48ed667f94aaaabbbbccccddddeeeeffff0000 NEWER=8e9c4a6a5935 OLD=0478e13a1111
bad=0
t() { # name, expected exit, text expected, versions (space separated), AHEAD, page code, args…
  local name="$1" rc="$2" text="$3" versions="$4" ahead="$5" code="$6" got out; shift 6
  # A healthy case ends by itself after its rounds, so it gets a roomy deadline:
  # with 1 s the clock can tick over between two rounds (staging CI, 17-Dec-2026).
  local limit=1; [ "$rc" != 0 ] || limit=60
  local d="$WORK/$name"; mkdir -p "$d"; tr ' ' '\n' <<<"$versions" > "$d/versions"
  out="$(env -u GITHUB_STEP_SUMMARY PATH="$WORK/bin:$PATH" FAKE_DIR="$d" FAKE_AHEAD="$ahead" FAKE_CODE="$code" \
    bash "$SCRIPT" https://test.example --rounds 2 --every 0 --deadline "$limit" --version-wait 1 "$@" 2>&1)"; got=$?
  if [ "$got" = "$rc" ] && grep -qF -- "$text" <<<"$out"; then echo "ok   $name"; return; fi
  bad=1; printf 'FAIL %s: exit %s (wanted %s, saying "%s")\n%s\n' "$name" "$got" "$rc" "$text" "$out" >&2
}
t exact-commit        0 "serving cd48ed667f94"   cd48ed667f94          none     200 --version "$WANT"
t goes-live-late      0 "last seen: $OLD"        "$OLD down cd48ed667f94" none  200 --version "$WANT" --version-wait 60
t newer-contains-it   0 "newer, contains cd48ed667f94" "$NEWER"        "$NEWER" 200 --version "$WANT"
t old-still-serving   3 "last seen: $OLD"         "$OLD"                none     200 --version "$WANT"
t github-unreachable  3 "is not live"            "$NEWER"              error    200 --version "$WANT"
t no-answer           4 "No answer from https://test.example" down     none     000 --version "$WANT" --no-answer 0
t no-answer-at-limit  4 "No answer from https://test.example" down     none     000 --version "$WANT"
t no-answer-in-rounds 4 "No answer from https://test.example" "cd48ed667f94 down" none 000 --version "$WANT" --no-answer 1 --deadline 60
t no-answer-no-version 4 "Run this check again"  down                  none     000 --no-answer 0
t error-is-an-answer  1 "is NOT healthy"         down                  none     500 --no-answer 3 --deadline 5
t version-not-commit  3 "last seen: dev"          dev                   none     200 --version "$WANT"
t live-but-failing    1 "is NOT healthy"         cd48ed667f94          none     500 --version "$WANT"
t rolled-back-midway  1 "is NOT healthy"         "cd48ed667f94 cd48ed667f94 $OLD" none 200 --version "$WANT"
t no-version-asked    0 "OK: https://test.example" "$OLD"              none     200
t bad-version         2 "not a commit id"        "$OLD"                none     200 --version latest
[ "$(wc -l < "$WORK/newer-contains-it/gh" | tr -d ' ')" = 1 ] || { echo "FAIL newer-contains-it: GitHub asked more than once" >&2; bad=1; }
exit "$bad"
