#!/usr/bin/env bash
# Step 6: points the game site at the operator. Sets the repository variable OPERATOR_URL and runs
# the Pages workflow. Needs gh logged in as someone allowed to change the repository's settings.
# This changes the live site: run it only once 4-check.sh is all ok, and with the owner's go-ahead.
. "$(dirname "$0")/lib.sh"
gh variable set OPERATOR_URL --repo Akane-CN/embers --body "https://$OPERATOR_DOMAIN"
gh workflow run pages.yml --repo Akane-CN/embers --ref main
echo "Pages is building. In a few minutes the title page shows Fiber bounties and the market."
