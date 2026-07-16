#!/usr/bin/env bash
# Assemble the self-contained web root at public/index.html from source parts:
#   build/head.html + src/app.mjs + build/tail.html
#
# public/index.html is committed (so it runs by double-click and deploys even
# with no build step); this script regenerates it. Run after editing src/ or
# build/. Uses only bash/coreutils + node, so it runs anywhere (incl. Vercel).
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p public
cat build/head.html src/app.mjs build/tail.html > public/index.html

# validate the engine module (the only non-trivial part; head/tail are static HTML)
node --check src/app.mjs

echo "built public/index.html ($(wc -c < public/index.html) bytes)"
