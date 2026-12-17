#!/usr/bin/env bash
# Puts the published site together, for GitHub Pages (and for a local look):
#   <out>/          the official site (site/), with the game's own art and music copied into media/
#   <out>/play/     the game, as built in client/web (bun build.mjs --web)
#   <out>/ckbfs/    the loader that reads the game from CKB (from client/web/ckbfs)
#   <out>/lantern/  the framework example Lantern Fair, if built (packs/lantern/dist/web)
#
#   site/assemble.sh public
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:?usage: assemble.sh <out dir>}
web="$root/client/web"
[ -f "$web/index.html" ] || { echo "build the game first: cd client && bun build.mjs --web" >&2; exit 2; }
rm -rf "$out"
mkdir -p "$out/media/art" "$out/media/audio"
cp "$root/site/index.html" "$root/site/site.css" "$root/site/site.js" "$out/"
cp -r "$root"/site/media/* "$out/media/"
# The site shows the game's own art and plays its music: the same files, not copies kept in git.
for k in keeper logo table deck2 deck5 deck10 deck17 deck21 deck24 deck28 deck35 deck37 deck46 deck49 deck50; do
  cp "$root/client/assets/$k.webp" "$out/media/art/"
done
cp "$root"/client/audio/*.mp3 "$out/media/audio/"
cp -r "$web" "$out/play"
rm -rf "$out/play/ckbfs"
cp -r "$web/ckbfs" "$out/ckbfs"
# The framework's example, Lantern Fair (packs/lantern, docs/FRAMEWORK.md), when it is built:
#   node packs/build.mjs lantern --web
lantern="$root/packs/lantern/dist/web"
if [ -f "$lantern/index.html" ]; then
  cp -r "$lantern" "$out/lantern"
  rm -rf "$out/lantern/ckbfs"   # the CKBFS loader reads Embers; Lantern Fair is served from Pages only
fi
echo "assembled $out: site $(du -sh "$out" --exclude=play --exclude=ckbfs | cut -f1), play $(du -sh "$out/play" | cut -f1)"
