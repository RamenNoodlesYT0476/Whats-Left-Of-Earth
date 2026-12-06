#!/bin/bash
# Bundles the game and its server into deploy/ (and deploy.zip) for uploading to a host.
set -euo pipefail
cd "$(dirname "$0")"
cp index.html server.mjs icon.svg server.jar package.json deploy/
cp three.min.js deploy/ 2>/dev/null || cp ../three.min.js deploy/
rm -f deploy.zip
(cd deploy && zip -q -r ../deploy.zip .)
echo "deploy/ and deploy.zip are ready: upload the files, start with: node server.mjs"
