#!/usr/bin/env bash
# Copy Ashfall into a Next.js project: the game to public/ashfall/, the component and example route alongside.
# Usage: nextjs/sync-to-next.sh /path/to/next-app      (re-run after each game update)
set -euo pipefail
app="${1:?usage: $0 /path/to/next-app}"
here="$(cd "$(dirname "$0")/.." && pwd)"
[ -f "$app/package.json" ] || { echo "$app doesn't look like a Next.js project (no package.json)" >&2; exit 1; }

mkdir -p "$app/public/ashfall" "$app/components"
cp "$here/index.html" "$here/three.min.js" "$here/icon.svg" "$app/public/ashfall/"
cp "$here/nextjs/AshfallGame.tsx" "$app/components/AshfallGame.tsx"
if [ ! -e "$app/app/ashfall/page.tsx" ] && [ -d "$app/app" ]; then
  mkdir -p "$app/app/ashfall" && cp "$here/nextjs/app/ashfall/page.tsx" "$app/app/ashfall/page.tsx"
fi
echo "Ashfall synced into $app — open /ashfall"
