#!/usr/bin/env bash
# Packs the operator's keys and state into one file encrypted with age, for deploy/restore.sh
# on the server. Run it where the running operator is, with that operator stopped.
#
#   FIBER_SECRET_KEY_PASSWORD=… deploy/bundle.sh --from-test-env ~/.fiber-e2e --lsp-key lsp.key --recipient age1… -o embers-operator.tar.age
#       from the local test env (scripts/fiber/env.mts): payer/ becomes the operator node,
#       lsp/ the LSP node; the LSP module gets the key given with --lsp-key; the nodes' key
#       password is carried as fiber-key-password
#   deploy/bundle.sh --from-data /srv/embers --recipient age1… -o embers-operator.tar.age
#       from a server already running deploy/compose.yml (stop it first)
#
# --recipient may be given more than once. The recipient is the public key printed by
# `age-keygen` on the server: only that server's identity file can open the bundle.
# Never bundled: the coin issuer's key and the deployer's key. They stay offline.
set -euo pipefail

src_test="" src_data="" lsp_key="" out="" recipients=()
while [ $# -gt 0 ]; do
  case "$1" in
    --from-test-env) src_test=$2; shift 2 ;;
    --from-data) src_data=$2; shift 2 ;;
    --lsp-key) lsp_key=$2; shift 2 ;;
    --recipient) recipients+=(-r "$2"); shift 2 ;;
    -o) out=$2; shift 2 ;;
    *) echo "unknown option $1" >&2; exit 2 ;;
  esac
done
[ -n "$out" ] && [ ${#recipients[@]} -gt 0 ] || { echo "give -o and --recipient" >&2; exit 2; }
command -v age >/dev/null || { echo "install age (apt install age)" >&2; exit 2; }

stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
chmod 700 "$stage"
root=$stage/embers
mkdir -p "$root"/{operator/state,lsp/state,shared}

if [ -n "$src_test" ]; then
  [ -n "$lsp_key" ] || { echo "--from-test-env needs --lsp-key" >&2; exit 2; }
  if pgrep -f "fnn -c $src_test" >/dev/null; then echo "a node in $src_test is still running: stop it first" >&2; exit 1; fi
  # Node directories: the L1 key and the Fiber store (channels, keys). Configs are rewritten on the server.
  for pair in payer:operator lsp:lsp; do
    from=${pair%%:*} to=${pair##*:}
    mkdir -p "$root/$to/node"
    cp -a "$src_test/$from/ckb" "$src_test/$from/fiber" "$root/$to/node/"
  done
  cp "$lsp_key" "$root/lsp/lsp.key"
  [ -f "$src_test/shop.key" ] && cp "$src_test/shop.key" "$root/operator/shop.key"
  for f in embers-operator-state.json embers-operator-state-market.json; do
    [ -f "$src_test/$f" ] && cp "$src_test/$f" "$root/operator/state/${f#embers-}"
  done
  [ -f "$src_test/embers-lsp-state.json" ] && cp "$src_test/embers-lsp-state.json" "$root/lsp/state/lsp-state.json"
  cp "$src_test/embers-coin.json" "$src_test/embers-cosmetics.json" "$root/shared/"
  # The password the test env's nodes encrypted their keys with: the server's FIBER_SECRET_KEY_PASSWORD.
  [ -n "${FIBER_SECRET_KEY_PASSWORD:-}" ] || { echo "set FIBER_SECRET_KEY_PASSWORD to the test env's node key password" >&2; exit 2; }
  printf '%s' "$FIBER_SECRET_KEY_PASSWORD" > "$root/fiber-key-password"
  # The test env makes a new payer key on every start; the server keeps one.
  head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n' > "$root/shared/lsp-payer.key"
elif [ -n "$src_data" ]; then
  cp -a "$src_data"/operator "$src_data"/lsp "$src_data"/shared "$src_data"/fiber-key-password "$root/"
  rm -rf "$root/shared/run" "$root"/*/node/config.yml "$root"/*/node/fnn.log
else
  echo "give --from-test-env or --from-data" >&2; exit 2
fi

# fnn's own snapshots of older stores: never to be started again, so not carried.
rm -rf "$root"/*/node/fiber/backups
find "$root" -type d -exec chmod 700 {} +
find "$root" -type f -exec chmod 600 {} +
tar -C "$stage" -cz embers | age "${recipients[@]}" -o "$out"
echo "wrote $out ($(du -h "$out" | cut -f1)):"
( cd "$stage" && find embers -type f -not -path '*/fiber/store/*' | sort | sed 's/^/  /' )
echo "  + $(find "$root" -path '*/fiber/store/*' -type f | wc -l) Fiber store files"
