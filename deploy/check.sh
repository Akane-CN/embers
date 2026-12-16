#!/usr/bin/env bash
# Checks a running operator stack from outside, the way browsers and players' nodes reach it.
#
#   deploy/check.sh https://operator.example.org https://lsp.example.org [lsp-p2p-host]
set -uo pipefail
op=${1:?usage: check.sh <operator url> <lsp url> [lsp p2p host]}
lsp=${2:?usage: check.sh <operator url> <lsp url> [lsp p2p host]}
p2p=${3:-$(echo "$lsp" | sed -E 's#^https?://([^/:]+).*#\1#')}
fail=0
say() { printf '%-8s %s\n' "$1" "$2"; if [ "$1" = FAIL ]; then fail=1; fi; return 0; }

info=$(curl -fsS --max-time 15 "$op/api/info") && say ok "operator API answers $op/api/info" || say FAIL "$op/api/info"
for key in '"network":"testnet"' '"coin"' '"cosmetics"' '"bounty"' "\"lsp\":\"$lsp\""; do
  echo "$info" | grep -q "$key" && say ok "/api/info has $key" || say FAIL "/api/info lacks $key"
done
cors=$(curl -fsS --max-time 15 -o /dev/null -D - "$op/api/info" | grep -i '^access-control-allow-origin' || true)
[ -n "$cors" ] && say ok "operator API sends CORS headers" || say FAIL "operator API sends no CORS header"
market=$(curl -fsS --max-time 30 "$op/api/market") && say ok "market board answers" || say FAIL "$op/api/market"
echo "$market" | grep -q '"shop"' && say ok "the shop is on" || say warn "no shop in /api/market"
code=$(curl -s --max-time 15 -o /dev/null -w '%{http_code}' -X OPTIONS "$lsp/")
[ "$code" = 204 ] && say ok "LSP API answers $lsp" || say FAIL "LSP API answered $code"
if command -v nc >/dev/null; then
  nc -z -w 10 "$p2p" 8228 2>/dev/null && say ok "LSP node P2P port $p2p:8228 is open" || say FAIL "cannot reach $p2p:8228"
else
  (exec 3<>"/dev/tcp/$p2p/8228") 2>/dev/null && say ok "LSP node P2P port $p2p:8228 is open" || say FAIL "cannot reach $p2p:8228"
fi
exit $fail
