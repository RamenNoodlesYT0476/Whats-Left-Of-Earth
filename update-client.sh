#!/bin/bash
# Keeps this device's copy of Whats Left of Earth on the newest build, for devices that play their own copy
# (Game Vibes on another machine). Not needed where the game is played from the server's address.
#
#   ./update-client.sh             update now if the server has a newer build
#   ./update-client.sh --install   also run it every 3 minutes (systemd user timer) and notify when it updates
#   ./update-client.sh --uninstall stop running it
#
# Where it gets the update: `git pull` if this folder is a clone that can pull, otherwise straight from the game
# server (the same server every copy plays online on, which always has the newest build). The running game then
# shows UPDATE READY; pressing UPDATE loads the new files.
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
info=$(curl -fsS --max-time 10 "http://$SERVER/build.json") || { echo "Can't reach $SERVER"; exit 0; }
want=$(sed -E 's/.*"build":"([^"]*)".*/\1/' <<<"$info")
ver=$(sed -E 's/.*"v":"([^"]*)".*/\1/' <<<"$info")
title=$(sed -E 's/.*"title":"([^"]*)".*/\1/' <<<"$info")
have=$(build_of index.html)
[[ -n $want && $want != "$have" ]] || { echo "Up to date (v$ver, build ${have:-?})."; exit 0; }

updated=""
if git rev-parse --is-inside-work-tree >/dev/null 2>&1 && git pull -q --ff-only 2>/dev/null && [[ $(build_of index.html) == "$want" ]]; then
  updated="git"
else
  tmp=$(mktemp -d)
  if curl -fsS --max-time 30 "http://$SERVER/index.html" -o "$tmp/index.html" && [[ $(build_of "$tmp/index.html") == "$want" ]]; then
    cp "$tmp/index.html" index.html
    curl -fsS --max-time 30 "http://$SERVER/icon.svg" -o "$tmp/icon.svg" && cp "$tmp/icon.svg" icon.svg
    updated="server"
  fi
  rm -rf "$tmp"
fi
if [[ -n $updated ]]; then
  echo "Updated to v$ver (build $want) from the $updated."
  notify-send "Whats Left of Earth" "v$ver is ready: $title. Press UPDATE in the game." 2>/dev/null || true
else
  echo "The server has v$ver (build $want), but the download didn't match; will try again."
fi
