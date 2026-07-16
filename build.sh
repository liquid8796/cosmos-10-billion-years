#!/usr/bin/env bash
# Assemble the self-contained web root at public/index.html from source parts.
#   build/head.html  — <head>, inline CSS, markup, opening <script type="module">
#   src/app.mjs      — the engine (identical to the module embedded in the page)
#   build/tail.html  — closing </script></body></html>
#
# public/index.html is committed so the piece runs by double-click and deploys
# with no surprises; Vercel also re-runs this on every deploy. Run it after
# editing src/app.mjs or build/*.html.
set -euo pipefail
cd "$(dirname "$0")"

mkdir -p public
cat build/head.html src/app.mjs build/tail.html > public/index.html

# sanity: the embedded module must stay valid + identical to src/app.mjs
awk '/<script type="module">/{f=1;next} /<\/script>/{if(f)f=0} f{print}' public/index.html > .embedded.mjs
node --check .embedded.mjs
if ! diff -q .embedded.mjs src/app.mjs >/dev/null; then
  echo "ERROR: embedded module differs from src/app.mjs" >&2; rm -f .embedded.mjs; exit 1
fi
rm -f .embedded.mjs
echo "built public/index.html ($(wc -c < public/index.html) bytes)"
