#!/usr/bin/env bash
# Opens an operator bundle (made by deploy/bundle.sh) into the data directory of deploy/compose.yml.
# Run it on the server, as root, before the first start.
#
#   deploy/restore.sh embers-operator.tar.age /root/.embers/age.key [/srv/embers]
#
# Refuses to write over a data directory that already holds a node, so that one node's
# channel store can never be replaced by an older copy. (Two copies of a node running at
# once, or an old store started after a newer one, can lose channel funds.)
set -euo pipefail

bundle=${1:?usage: restore.sh <bundle.tar.age> <age identity file> [data dir]}
identity=${2:?usage: restore.sh <bundle.tar.age> <age identity file> [data dir]}
data=${3:-${EMBERS_DATA:-/srv/embers}}
command -v age >/dev/null || { echo "install age (apt install age)" >&2; exit 2; }

for d in operator lsp; do
  if [ -e "$data/$d/node/fiber" ]; then
    echo "$data/$d/node already holds a node: not overwriting it" >&2
    exit 1
  fi
done

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
chmod 700 "$stage"
age -d -i "$identity" "$bundle" | tar -C "$stage" -xz
mkdir -p "$data"
chmod 700 "$data"
cp -a "$stage/embers/." "$data/"
find "$data" -type d -exec chmod 700 {} +
find "$data" -type f -exec chmod 600 {} +

missing=0
for f in fiber-key-password operator/node/ckb/key operator/node/fiber/sk lsp/node/ckb/key lsp/node/fiber/sk lsp/lsp.key \
         shared/embers-coin.json shared/embers-cosmetics.json shared/lsp-payer.key; do
  if [ -f "$data/$f" ]; then echo "ok       $f"; else echo "MISSING  $f"; missing=1; fi
done
[ -f "$data/operator/shop.key" ] && echo "ok       operator/shop.key" || echo "(no shop.key: the operator runs without the shop)"
exit $missing
