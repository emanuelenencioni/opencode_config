#!/usr/bin/env bash
# install.sh — install the Antigravity guard scripts into ~/.local as symlinks.
#
# The repo is the single source of truth; this makes ~/.local point back at it, so
# edits here take effect everywhere and a fresh machine can reproduce the setup.
#
# Installs (symlink -> this repo):
#   agy-run.sh          -> ~/.local/bin/agy-run.sh
#   agy-privacy-check   -> ~/.local/bin/agy-privacy-check
#   agy-guard/bin/agy   -> ~/.local/agy-guard/bin/agy
#   agy-guard/bin/git   -> ~/.local/agy-guard/bin/git
#
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DEST="${HOME}/.local/bin"
GUARD_DEST="${HOME}/.local/agy-guard/bin"

mkdir -p "$BIN_DEST" "$GUARD_DEST"

link() {
  local src="$1" dest="$2"
  chmod +x "$src"
  ln -sfn "$src" "$dest"
  printf 'linked %s -> %s\n' "$dest" "$src"
}

link "${REPO_DIR}/agy-run.sh"          "${BIN_DEST}/agy-run.sh"
link "${REPO_DIR}/agy-privacy-check"   "${BIN_DEST}/agy-privacy-check"
link "${REPO_DIR}/agy-guard/bin/agy"   "${GUARD_DEST}/agy"
link "${REPO_DIR}/agy-guard/bin/git"   "${GUARD_DEST}/git"

echo
echo "Installed. Add this to your shell profile (ahead of ~/.local/bin):"
echo '  export PATH="$HOME/.local/agy-guard/bin:$PATH"'
echo
echo "Privacy toggle: touch <repo>/.privacy (per-repo) or ~/.config/opencode/.privacy (global)"
