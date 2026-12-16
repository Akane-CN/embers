#!/usr/bin/env bash
# Step 5 (after the app is deployed): checks the stack from outside and from the server, and writes
# check-report.txt for Claude. Contains no secrets.
. "$(dirname "$0")/lib.sh"
report="$here/check-report.txt"
{
  echo "# check $(date -u +%FT%TZ)"
  step "from outside"
  vps "cat '$REPO_DIR/deploy/check.sh'" > "$here/.check.sh"
  bash "$here/.check.sh" "https://$OPERATOR_DOMAIN" "https://$LSP_DOMAIN" "$VPS_PUBLIC_IP" || true
  rm -f "$here/.check.sh"
  step "containers"
  vps 'docker ps --format "{{.Names}}  {{.Status}}" | grep -Ei "operator|lsp" || echo "no containers"'
  step "node lines in the logs (want 0302…1933 and 03dd…dc63)"
  for c in lsp operator; do
    vps "docker logs \$(docker ps -qf name=$c | head -1) 2>&1 | grep -E '(lsp|operator): (node|connecting|cannot)|API on|LSP peer|exited' | tail -6" || true
  done
  step "channels of the operator node (want two, ChannelReady)"
  vps 'docker exec $(docker ps -qf name=operator | head -1) fnn-cli channel list_channels 2>&1 | grep -E "state_name|funding_udt_type_script: null|args:"' || true
  step "LSP module wallet"
  vps 'docker exec $(docker ps -qf name=lsp | head -1) node --import tsx deploy/fund.mts --address-of /data/lsp.key' || true
} 2>&1 | tee "$report"
echo
echo "Send $report to Claude."
