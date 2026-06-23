#!/usr/bin/env bash
# Register the PlanetForge cockpit into the shared "Hark's Programs" autostart
# registry (~/.hark). Re-run any time; it's idempotent.
#
# Control everything centrally afterwards:
#   ~/.hark/hark status              # master switch + per-program state
#   ~/.hark/hark disable planetforge-cockpit   # cut just this off
#   ~/.hark/hark off                 # kill switch for ALL autostart programs
set -euo pipefail
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if [ ! -x "$HOME/.hark/hark" ]; then
  echo "Hark's Programs not installed at ~/.hark/hark — set that up first." >&2
  exit 1
fi

"$HOME/.hark/hark" register planetforge-cockpit \
  --cmd "node cockpit/server.mjs" \
  --cwd "$REPO" \
  --desc "PlanetForge cockpit + Civ capture (port 7838)"

echo "Registered planetforge-cockpit. Control with: ~/.hark/hark status"
