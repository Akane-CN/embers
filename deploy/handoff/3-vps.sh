#!/usr/bin/env bash
# Step 3: puts the operator on the server. Uploads embers-operator.tar.age (from Claude), checks out
# the repository, restores the keys and state into EMBERS_DATA, removes the uploaded bundle, and
# writes the server's deploy/.env. Checks DNS and the firewall. Starts nothing.
. "$(dirname "$0")/lib.sh"
bundle=${1:?usage: 3-vps.sh <embers-operator.tar.age>}

step "DNS"
for d in "$OPERATOR_DOMAIN" "$LSP_DOMAIN"; do
  ip=$(getent hosts "$d" 2>/dev/null | awk '{print $1; exit}' || true)
  [ -z "$ip" ] && ip=$(dig +short "$d" 2>/dev/null | tail -1 || true)
  if [ "$ip" = "$VPS_PUBLIC_IP" ]; then echo "ok    $d -> $ip"; else echo "FIX   $d -> ${ip:-nothing} (want $VPS_PUBLIC_IP)"; fi
done

step "upload and restore"
scp -q "$bundle" "$VPS_SSH:/root/.embers/embers-operator.tar.age"
vps "REPO_URL='$REPO_URL' REPO_DIR='$REPO_DIR' EMBERS_DATA='$EMBERS_DATA' bash -s" <<'REMOTE'
set -e
command -v git >/dev/null || { apt-get update -qq && apt-get install -y -qq git >/dev/null; }
# The repository uses SHA-256 object IDs: cloning it needs git 2.29 or newer.
v=$(git --version | awk '{print $3}')
printf '%s\n%s\n' 2.29 "$v" | sort -V -C || { echo "git $v is too old for this repository (SHA-256 object IDs need git 2.29+): install a newer git, then run this step again" >&2; exit 1; }
if [ -d "$REPO_DIR/.git" ]; then git -C "$REPO_DIR" pull -q --ff-only; else git clone -q "$REPO_URL" "$REPO_DIR"; fi
"$REPO_DIR/deploy/restore.sh" /root/.embers/embers-operator.tar.age /root/.embers/age.key "$EMBERS_DATA"
rm -f /root/.embers/embers-operator.tar.age
REMOTE

step "server deploy/.env (for docker compose; Coolify takes the same values)"
vps "EMBERS_DATA='$EMBERS_DATA' REPO_DIR='$REPO_DIR' LSP='https://$LSP_DOMAIN' ANN='/ip4/$VPS_PUBLIC_IP/tcp/8228' bash -s" <<'REMOTE'
set -e
umask 077
{ printf 'FIBER_SECRET_KEY_PASSWORD='; cat "$EMBERS_DATA/fiber-key-password"; echo
  echo "LSP_PUBLIC_URL=$LSP"; echo "FIBER_ANNOUNCED_ADDR=$ANN"; echo "EMBERS_DATA=$EMBERS_DATA"; } > "$REPO_DIR/deploy/.env"
echo "wrote $REPO_DIR/deploy/.env (mode 600)"
REMOTE

step "firewall (TCP 8228 must be open; 18300/18400 must not be)"
vps 'command -v ufw >/dev/null && ufw status || echo "no ufw; check the provider firewall too"'
echo
echo "The server now holds the only live copy of the operator. Delete the local copy: rm '$bundle'"
