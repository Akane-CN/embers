#!/usr/bin/env bash
# Step 1: the two age keys. Makes the owner's key on this machine and the server's key on the
# server (each only if missing), and prints both PUBLIC keys for Claude. No private key is shown.
. "$(dirname "$0")/lib.sh"

step "this machine: age"
command -v age-keygen >/dev/null || { echo "install age first (brew install age / apt install age)" >&2; exit 2; }
install -d -m 700 "$OWNER_DIR"
[ -f "$OWNER_DIR/embers-owner.key" ] || age-keygen -o "$OWNER_DIR/embers-owner.key" 2>/dev/null
chmod 600 "$OWNER_DIR/embers-owner.key"
owner=$(age-keygen -y "$OWNER_DIR/embers-owner.key")

step "server $VPS_SSH: age, docker"
vps 'bash -s' <<'REMOTE'
set -e
command -v age-keygen >/dev/null || { apt-get update -qq && apt-get install -y -qq age >/dev/null; }
command -v docker >/dev/null && docker --version || echo "WARNING: no docker on the server"
install -d -m 700 /root/.embers
[ -f /root/.embers/age.key ] || age-keygen -o /root/.embers/age.key 2>/dev/null
chmod 600 /root/.embers/age.key
REMOTE
server=$(vps 'age-keygen -y /root/.embers/age.key')

out="$here/public-keys.txt"
{ echo "owner:  $owner"; echo "server: $server"; } > "$out"
step "send these two lines to Claude (they are public keys)"
cat "$out"
