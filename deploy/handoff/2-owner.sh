#!/usr/bin/env bash
# Step 2: opens the owner's bundle (embers-owner.tar.age, from Claude) into OWNER_DIR/offline.
# These keys never go to the server. Prints file names only.
. "$(dirname "$0")/lib.sh"
bundle=${1:?usage: 2-owner.sh <embers-owner.tar.age>}
dest="$OWNER_DIR/offline"
[ -e "$dest" ] && { echo "$dest exists: not overwriting" >&2; exit 1; }
install -d -m 700 "$dest"
age -d -i "$OWNER_DIR/embers-owner.key" "$bundle" | tar -C "$dest" -xz
find "$dest" -type d -exec chmod 700 {} +
find "$dest" -type f -exec chmod 600 {} +
step "opened into $dest:"
( cd "$dest" && find . -type f | sort )
echo
echo "Back these up somewhere offline (an encrypted USB drive, a password manager). Then you may delete $bundle."
