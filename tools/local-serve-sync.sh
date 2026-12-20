#!/bin/sh
# The copy served to your other devices (README "Use it on your phone") runs from its own git worktree, detached at
# main, so switching branches in the working folder never changes what the phone sees. This moves that copy to
# main's latest commit; a launch agent runs it every two minutes. Install it outside git so a checkout can't remove it:
#   install -m 755 tools/local-serve-sync.sh ~/.local/bin/maptory-local-sync
set -eu
DIR="${MAPTORY_SERVE_DIR:-$HOME/Projects/maptory-local}"
AGENT="${MAPTORY_SERVE_AGENT:-com.maptory.local}"
cd "$DIR"
want=$(git rev-parse main)
have=$(git rev-parse HEAD)
[ "$want" = "$have" ] && exit 0
# someone edited the served copy by hand: leave it alone and say so in the log
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then echo "$(date '+%F %T') changes in $DIR, not updating" >&2; exit 1; fi
old_lock=$(git rev-parse HEAD:package-lock.json)
git checkout -q --detach main
new_lock=$(git rev-parse HEAD:package-lock.json)
if [ "$old_lock" != "$new_lock" ]; then
  # stop the server first: a running vite rewrites node_modules/.vite while npm ci empties node_modules
  launchctl bootout "gui/$(id -u)/$AGENT" 2>/dev/null || true
  rc=0; npm ci --ignore-scripts --no-audit --no-fund >/dev/null || rc=$?
  launchctl bootstrap "gui/$(id -u)" "$HOME/Library/LaunchAgents/$AGENT.plist"
  [ "$rc" = 0 ] || exit "$rc"
else
  # vite.config.js and tools/ are read once at start: restart so a change to the bridge takes effect
  launchctl kickstart -k "gui/$(id -u)/$AGENT" 2>/dev/null || true
fi
echo "$(date '+%F %T') serving $(git log --oneline -1 HEAD)"
