#!/usr/bin/env bash
# Post-deploy check for a GoKesari site (incident 25 Oct 2026, E-02:
# docs/gokesari-audit/INCIDENT_2026-10-25_production_hang.md). After a deploy
# the site must answer, and keep answering, before the release counts as done.
#
#   scripts/release/post-deploy-check.sh [site] [options]
#     site            default https://gokesari.com
#     --wait  S       seconds to wait before the first round (default 0)
#     --rounds N      healthy rounds in a row needed (default 5)
#     --every S       seconds between rounds (default 60)
#     --deadline S    give up after S seconds of checking (default 900)
#     --version SHA   the commit that must be live. First waits until /sw.js
#                     serves it, or a newer commit that contains it; a round is
#                     then healthy only while that stays true. Without it, only
#                     the pages are checked, whatever release they come from.
#     --version-wait S  how long to wait for that version (default 1800)
#     --no-answer S   give up once nothing at all has answered for S seconds
#                     (default 300): the site is down, or this machine cannot
#                     reach it. An error page (500) is an answer.
#
# /sw.js names the build by its commit (gk-deploy: the first 12 characters), so
# the version is compared as a commit, never as a date or as "something else
# than before": on 17-Dec-2026 `date -d cd48ed667f94` failed a good staging
# build (#876), and "Live" was reported for #877 while the old release was
# still serving. "Newer" is asked of GitHub (`gh`, GH_TOKEN); without gh only
# the exact commit counts.
#
# A round is healthy when every page below answers 200 within 20 s. The
# defaults need five minutes of answers in a row: on 25 Oct the site came up
# after the restart and then stopped answering a minute later.
#
# It only reads public pages (guest-safe on production) and changes nothing.
# Exit 0 = healthy; 1 = not healthy by the deadline (the remedy is printed);
# 2 = bad arguments; 3 = the version never went live (an older release serves);
# 4 = no answer at all, so nothing is known about the release. On 17-Dec-2026
# one GitHub runner could not reach gokesari.com for 30 minutes while visitors
# could, and #883 was told that an older release was still serving.
set -euo pipefail

site="https://gokesari.com"
wait=0 rounds=5 every=60 deadline=900 want="" want_wait=1800 no_answer=300
while [ $# -gt 0 ]; do
  case "$1" in
    --wait) wait="$2"; shift 2 ;;
    --rounds) rounds="$2"; shift 2 ;;
    --every) every="$2"; shift 2 ;;
    --deadline) deadline="$2"; shift 2 ;;
    --version) want="$2"; shift 2 ;;
    --version-wait) want_wait="$2"; shift 2 ;;
    --no-answer) no_answer="$2"; shift 2 ;;
    http*://*) site="${1%/}"; shift ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

# Set but empty or not a commit: refuse, or the check would quietly prove nothing.
is_commit() { [[ "$1" =~ ^[0-9a-f]{7,40}$ ]]; }
if [ -n "$want" ] && ! is_commit "$want"; then echo "--version: not a commit id: $want" >&2; exit 2; fi

paths=(/ /shops /robots.txt)
slot=gokesari-prod; case "$site" in *//test.*) slot=gokesari-staging ;; esac
summary="${GITHUB_STEP_SUMMARY:-/dev/null}"
jar="$(mktemp)"
trap 'rm -f "$jar"' EXIT

log() { echo "$(date -u +%H:%M:%S) $*"; }

# One page: the final status after redirects (the host's firewall sometimes
# answers a request itself with a 307 to the same page — E-01) and the time.
probe() {
  curl -sS -L -o /dev/null -m 20 -b "$jar" -c "$jar" \
    -A "GoKesari post-deploy check" -w "%{http_code} %{time_total}\n" "$site$1" 2>/dev/null || echo "000 20"
}

site_version() { # the build in /sw.js (GK_BUILD_VERSION)
  curl -sS -m 20 -A "GoKesari post-deploy check" "$site/sw.js" 2>/dev/null |
    sed -n 's/^const VERSION = "\(.*\)";$/\1/p' | head -1
}
# Is the wanted commit live? Sets `served`, and `heard` when the site answered
# (curl fails only without an HTTP answer). $newer remembers a newer commit
# already confirmed to contain it, so GitHub is asked once per version.
served="" newer=""
version_live() {
  local v
  if v="$(site_version)"; then heard=$(date +%s); served="${v:-no version}"; else served="no answer"; fi
  is_commit "$v" || return 1
  case "$want" in "$v"*) return 0 ;; esac
  case "$v" in "$want"*) return 0 ;; esac
  [ "$v" != "$newer" ] || return 0
  case "$(gh api "repos/${GITHUB_REPOSITORY:-sanjaymorankar-debug/GoKesari}/compare/$want...$v" --jq .status 2>/dev/null || true)" in
    ahead|identical) newer="$v"; return 0 ;;
  esac
  return 1
}

# Stops the check when the site has been silent for $1 seconds.
heard=$(date +%s)
stop_if_silent() {
  local silent=$(( $(date +%s) - heard ))
  [ "$silent" -ge "$1" ] || return 0
  cat <<EOF | tee -a "$summary"
❌ No answer from $site for ${silent}s, so this check says nothing about the release.

Either the site is down, or this machine cannot reach it (a GitHub runner
sometimes cannot). Find out which: open $site from another network.
1. It opens: nothing is wrong with the site. Run this check again.
2. It does not open: the site is down. On the server:
   sudo gk-deploy restart $slot (DEPLOYMENT.md §3).
EOF
  exit 4
}

if [ "$wait" -gt 0 ]; then
  log "waiting ${wait}s for the deploy to finish"
  sleep "$wait"
  heard=$(date +%s)
fi

if [ -n "$want" ]; then
  log "waiting up to $((want_wait / 60)) min for $site to serve ${want:0:12}"
  t0=$(date +%s) last=""
  while ! version_live; do
    [ "$served" = "$last" ] || { log "not live yet; last seen: $served"; last="$served"; }
    stop_if_silent "$no_answer"
    left=$(( want_wait - $(date +%s) + t0 ))
    if [ "$left" -le 0 ]; then
      [ "$served" != "no answer" ] || stop_if_silent 0
      cat <<EOF | tee -a "$summary"
❌ ${want:0:12} is not live on $site after $((want_wait / 60)) minutes (last seen: $served).

The site itself was not checked: an older release may be answering normally.
Restarting it does not help. On the server (gk-db-1):
1. \`sudo gk-deploy status\` and \`journalctl -u gk-deploy\`: is the build still
   running or queued behind the other site, or did it fail? (A failed build
   changes nothing; the old release keeps serving.)
2. When the build is live, run this check again.
EOF
      exit 3
    fi
    sleep $(( left < 15 ? left : 15 ))
  done
  log "$site serves $served$([ -z "$newer" ] || echo " (newer, contains ${want:0:12})")"
fi

start=$(date +%s) streak=0
while :; do
  ok=1 line=""
  for p in "${paths[@]}"; do
    read -r code secs < <(probe "$p")
    line+=" $p=$code(${secs%.*}s)"
    [ "$code" = 200 ] || ok=0
    [ "$code" = 000 ] || heard=$(date +%s)
  done
  if [ -n "$want" ]; then version_live || ok=0; line+=" version=$served"; fi
  if [ "$ok" = 1 ]; then streak=$((streak + 1)); else streak=0; fi
  log "round:$line → healthy rounds in a row: $streak/$rounds"
  if [ "$streak" -ge "$rounds" ]; then
    log "OK: $site answered $rounds rounds in a row${want:+, serving $served}."
    echo "✅ $site healthy${want:+ on $served}: $rounds rounds in a row, ${every}s apart ($(date -u +%H:%M) UTC)." >> "$summary"
    exit 0
  fi
  stop_if_silent "$no_answer"
  if [ $(( $(date +%s) - start )) -ge "$deadline" ]; then break; fi
  sleep "$every"
done

cat <<EOF | tee -a "$summary"
❌ $site is NOT healthy $((deadline / 60)) minutes after the deploy (last round:$line).

Do this now (DEPLOYMENT.md §3, "After every production deploy"):
1. On the server: sudo gk-deploy restart $slot
   A restart does not rebuild or change data.
2. Run this check again. If it still fails, read the logs (sudo gk-site status
   $slot, journalctl -u gk-deploy) and roll back:
   sudo gk-deploy rollback $slot (DEPLOYMENT.md §9).
3. Record what happened (see docs/gokesari-audit/INCIDENT_2026-10-25_production_hang.md).
EOF
exit 1
