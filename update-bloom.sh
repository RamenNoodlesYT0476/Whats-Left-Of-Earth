#!/bin/bash
# Pushes the game to the Bloom Host server and restarts it, through the panel API.
# Runs on GitHub after every push (key from the BLOOM_API_KEY secret) or here by hand
# (key from ~/.config/whats-left-of-earth/bloom.key, never kept in this folder).
set -euo pipefail
cd "$(dirname "$0")"
PANEL=https://mc.bloom.host
SERVER=010167fd
FILES=(index.html server.mjs three.min.js package.json icon.svg server.jar)
KEY=${BLOOM_API_KEY:-}
[[ -n $KEY ]] || KEY=$(cat "$HOME/.config/whats-left-of-earth/bloom.key" 2>/dev/null || true)
[[ -n $KEY ]] || { echo "No Bloom API key (BLOOM_API_KEY or ~/.config/whats-left-of-earth/bloom.key)"; exit 1; }
api() { curl -sS --fail-with-body -H "Authorization: Bearer $KEY" -H "Accept: application/json" "$@"; }

node check.mjs
node --check server.mjs

url=$(api "$PANEL/api/client/servers/$SERVER/files/upload" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["url"])')
# the port Bloom forwards to us (allocation 23009) and the address players use; only the server gets this file
GAME_PORT=3262; GAME_ADDR=76.164.197.228:$GAME_PORT
hostdir=$(mktemp -d); trap 'rm -rf "$hostdir"' EXIT
printf '{"port": %s, "public": "%s"}\n' "$GAME_PORT" "$GAME_ADDR" > "$hostdir/host.json"
args=(-F "files=@$hostdir/host.json")
for f in "${FILES[@]}"; do args+=(-F "files=@$f"); done
code=$(curl -sS -o /dev/null -w '%{http_code}' "${args[@]}" "$url&directory=%2F")
[[ $code == 2* ]] || { echo "Upload failed (HTTP $code)"; exit 1; }
echo "Uploaded ${FILES[*]} host.json (players: $GAME_ADDR)"

# the developer key (kept in ~/.config, never in git) goes to data/devkey.txt on the server; accounts.json beside it is never touched
DEVKEY="$HOME/.config/whats-left-of-earth/devkey"
if [[ -s $DEVKEY ]]; then
  api -X POST -H "Content-Type: application/json" -d '{"root":"/","name":"data"}' "$PANEL/api/client/servers/$SERVER/files/create-folder" -o /dev/null 2>/dev/null || true
  tmp=$(mktemp -d); cp "$DEVKEY" "$tmp/devkey.txt"
  url=$(api "$PANEL/api/client/servers/$SERVER/files/upload" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["url"])')
  code=$(curl -sS -o /dev/null -w '%{http_code}' -F "files=@$tmp/devkey.txt" "$url&directory=%2Fdata")
  rm -rf "$tmp"
  [[ $code == 2* ]] && echo "Developer key in place" || echo "Developer key upload failed (HTTP $code)"
fi

state=$(api "$PANEL/api/client/servers/$SERVER/resources" | python3 -I -c 'import json,sys; print(json.load(sys.stdin)["attributes"]["current_state"])')
if [[ $state == running || $state == starting ]]; then
  api -X POST -H "Content-Type: application/json" -d '{"signal":"restart"}' "$PANEL/api/client/servers/$SERVER/power" -o /dev/null
  echo "Restarted the server: players get the new version."
else
  echo "Server is $state: files are in place for its next start."
fi
