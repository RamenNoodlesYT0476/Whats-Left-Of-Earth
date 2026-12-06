#!/bin/bash
# Uploads the online server to the Bloom Host server over SFTP. It asks for your Bloom panel
# password itself; nothing is stored. Run it in a terminal: ~/Games/vibes/ashfall/upload-to-bloom.sh
set -euo pipefail
cd "$(dirname "$0")"
./make-deploy.sh
cd deploy
echo "Uploading to snowgoose.bloom.host — enter your Bloom panel password when asked."
sftp -P 2022 -o PubkeyAuthentication=no h5nex7zn.010167fd@snowgoose.bloom.host <<'SFTP'
put index.html
put server.mjs
put three.min.js
put package.json
put icon.svg
put server.jar
ls -l
SFTP
echo "Done. In the panel, set the startup file to server.mjs and press Start."
