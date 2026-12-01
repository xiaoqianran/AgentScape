#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p validation/pages logs
for name in city forest sakura-town; do
  mkdir -p "validation/pages/astra-$name"
  cp "sources/astra-3d-mini-worlds/$name/dist/index.html" "validation/pages/astra-$name/index.html"
done
mkdir -p validation/pages/sandbox-world validation/pages/sketchbook
cp -a sources/sandbox-world/sandbox-world/dist/. validation/pages/sandbox-world/
sed -i 's|="/assets/|="./assets/|g' validation/pages/sandbox-world/index.html
cp sources/Sketchbook/index.html validation/pages/sketchbook/
cp -a sources/Sketchbook/build validation/pages/sketchbook/
(cd validation && npm ci --ignore-scripts --no-audit --no-fund)
