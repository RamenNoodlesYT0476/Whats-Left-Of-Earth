#!/bin/bash
# Run by the whats-left-of-earth-sync watcher whenever the game's files change:
# check the game, log it in CHANGELOG.md, commit, push to GitHub, then update the Bloom server.
# Before saving a change, add an entry to PATCHES in index.html (see FRAMEWORK.md).
# Log: ~/.local/state/whats-left-of-earth/sync.log
set -uo pipefail
cd "$(dirname "$0")"
LOG="$HOME/.local/state/whats-left-of-earth/sync.log"
mkdir -p "$(dirname "$LOG")"
exec 9>"$(dirname "$LOG")/sync.lock"
flock -n 9 || exit 0                       # a sync is already running; it will pick this change up
exec >>"$LOG" 2>&1
fail() { echo "$(date '+%F %T') FAILED: $1"; notify-send -u critical "Whats Left of Earth" "Auto-update stopped: $1" 2>/dev/null; exit 1; }

sleep 20                                   # let a burst of edits settle before shipping
echo "$(date '+%F %T') change seen"
node check.mjs || fail "the game didn't pass its check (see $LOG), nothing was pushed"
node stamp-build.mjs || fail "could not stamp the build id, nothing was pushed"   # lets other devices see there is an update
node --check server.mjs || fail "server.mjs has a syntax error, nothing was pushed"
git add -A
if ! git diff --cached --quiet; then
  # CHANGELOG.md: the patch notes from index.html plus a line for this update; the commit is named after the newest patch
  msg=$(node changelog.mjs) || fail "changelog.mjs couldn't read the patch notes, nothing was pushed"
  git add CHANGELOG.md
  git commit -q -m "$msg" || fail "git commit"
  echo "$(date '+%F %T') committed: $msg"
fi
git push -q origin main || fail "push to GitHub"
echo "$(date '+%F %T') pushed $(git rev-parse --short HEAD) to GitHub"
./update-bloom.sh || fail "Bloom update (see $LOG)"
echo "$(date '+%F %T') done"
