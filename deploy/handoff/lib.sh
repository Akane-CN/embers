# Shared by the step scripts.
set -euo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[ -f "$here/config.env" ] || { echo "copy config.env.example to config.env and fill it in" >&2; exit 2; }
# shellcheck disable=SC1091
. "$here/config.env"
OWNER_DIR=${OWNER_DIR/#\~/$HOME}
vps() { ssh -o BatchMode=yes "$VPS_SSH" "$@"; }
step() { printf '\n== %s\n' "$*"; }
