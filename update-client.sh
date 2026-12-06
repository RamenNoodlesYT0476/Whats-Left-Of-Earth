#!/bin/bash
# Keeps this device's copy of Whats Left of Earth on the newest build, for devices that play their own copy
# (Game Vibes on another machine). Not needed where the game is played from the server's address.
#
#   ./update-client.sh             update now if the server has a newer build
#   ./update-client.sh --install   also run it every 3 minutes (systemd user timer) and notify when it updates
#   ./update-client.sh --uninstall stop running it
#
# Where it gets the update: `git pull` if this folder is a clone that can pull, then straight from the game server
# (the same server every copy plays online on, which always has the newest build) for every file that still differs
# from the server's list, so a copy that missed several updates gets all of them. The running game then shows
# UPDATE READY; pressing UPDATE loads the new files. (The game can also catch up by itself: see CATCH-UP in index.html.)
set -uo pipefail
DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$DIR"
SERVER="${ASHFALL_SERVER:-76.164.197.228:3262}"
UNIT=whats-left-of-earth-update

if [[ ${1:-} == --install ]]; then
  mkdir -p "$HOME/.config/systemd/user"
  cat >"$HOME/.config/systemd/user/$UNIT.service" <<EOF
[Unit]
Description=Update Whats Left of Earth to the newest build
[Service]
Type=oneshot
ExecStart=$DIR/update-client.sh
EOF
  cat >"$HOME/.config/systemd/user/$UNIT.timer" <<EOF
[Unit]
Description=Check for Whats Left of Earth updates every 3 minutes
[Timer]
OnBootSec=1min
OnUnitActiveSec=3min
[Install]
WantedBy=timers.target
EOF
  systemctl --user daemon-reload && systemctl --user enable --now "$UNIT.timer"
  echo "Installed: checks every 3 minutes. Remove with ./update-client.sh --uninstall"
  exec "$0"
fi
if [[ ${1:-} == --uninstall ]]; then
  systemctl --user disable --now "$UNIT.timer" 2>/dev/null
  rm -f "$HOME/.config/systemd/user/$UNIT."{service,timer}
  systemctl --user daemon-reload
  echo "Removed."; exit 0
fi

# the device that makes the game ships it; it never updates itself from the server
if [[ -z ${ASHFALL_FORCE:-} ]] && { systemctl --user is-enabled --quiet whats-left-of-earth-sync.path 2>/dev/null || systemctl --user is-enabled --quiet whats-left-of-earth-sync.service 2>/dev/null; }; then
  echo "This is the device that publishes the game (auto-sync is on); nothing to update."; exit 0
fi

build_of() { grep -oE "const BUILD = '[a-zA-Z0-9_-]*';" "$1" 2>/dev/null | sed -E "s/.*'(.*)'.*/\1/"; }
hash_of() { [[ -f $1 ]] && sha256sum "$1" | cut -c1-16; }
# where each file the game is made of lives in this copy (three.js sits beside the game folder when Game Vibes runs it)
local_path() { case $1 in three.min.js) if [[ -f ../three.min.js ]]; then echo ../three.min.js; else echo three.min.js; fi;; *) echo "$1";; esac; }
info=$(curl -fsS --max-time 10 "http://$SERVER/build.json") || { echo "Can't reach $SERVER"; exit 0; }
want=$(sed -E 's/.*"build":"([^"]*)".*/\1/' <<<"$info")
first() { grep -oE "\"$1\":\"[^\"]*\"" <<<"$info" | head -1 | sed -E 's/.*:"(.*)"/\1/'; }   # the newest; the patch list repeats these keys
ver=$(first v); title=$(first title)
files=$(grep -oE '"files":\{[^}]*\}' <<<"$info" | grep -oE '"[^"]+":"[0-9a-f]+"' | tr -d '"')   # name:hash per line
have=$(build_of index.html)
stale() { local n=${1%%:*} h=${1##*:}; [[ $(hash_of "$(local_path "$n")") != "$h" ]]; }
behind=""; for f in $files; do stale "$f" && behind+=" ${f%%:*}"; done
[[ -n $want && $want != "$have" ]] && [[ $behind != *index.html* ]] && behind+=" index.html"
[[ -n $behind ]] || { echo "Up to date (v$ver, build ${have:-?})."; exit 0; }
oldver=$(grep -A1 "^const PATCHES = \[" index.html | grep -oE "v: '[0-9.]+'" | head -1 | grep -oE "[0-9.]+")

# every file that differs comes down, so a copy that missed several updates catches up on all of them at once
via=""
if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git pull -q --ff-only 2>/dev/null; then via="git"; fi
tmp=$(mktemp -d); failed=""
for f in $files; do
  n=${f%%:*} h=${f##*:} dest=$(local_path "${f%%:*}")
  stale "$f" || continue
  if curl -fsS --max-time 60 "http://$SERVER/$n" -o "$tmp/$n" && [[ $(hash_of "$tmp/$n") == "$h" ]]; then cp "$tmp/$n" "$dest"; via=${via:-server}; [[ $via == git ]] && via="git and the server"
  else failed+=" $n"; fi
done
rm -rf "$tmp"
if [[ -z $failed && $(build_of index.html) == "$want" ]]; then
  n=$(grep -oE '"patches":\[[^]]*\]' <<<"$info" | grep -oE '"v":"[0-9.]+"' | grep -oE '[0-9.]+' | awk -v o="${oldver:-0}" 'function num(v,  a,i,n){n=split(v,a,".");x=0;for(i=1;i<=n;i++)x=x*1000+a[i];return x} num($0)>num(o){c++} END{print c+0}')
  what=$([[ $n -gt 1 ]] && echo "$n updates (v${oldver} to v$ver)" || echo "v$ver: $title")
  echo "Updated to v$ver (build $want) from the $via:$behind. $what."
  notify-send "Whats Left of Earth" "$what ready. Press UPDATE in the game." 2>/dev/null || true
else
  echo "The server has v$ver (build $want), but some files didn't come down right:${failed:- index.html}; will try again."
fi
