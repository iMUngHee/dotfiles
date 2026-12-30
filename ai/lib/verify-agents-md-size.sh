#!/bin/bash
# ai/scripts/bootstrap.sh applies a repository budget to global instructions.
# Share the number with project_doc_max_bytes, which limits project instructions.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
TEMPLATE="$ROOT_DIR/codex/config.toml.template"
TARGET="$HOME/.codex/AGENTS.md"

[ -f "$TARGET" ] || { echo "OK: ~/.codex/AGENTS.md not present (codex not deployed)"; exit 0; }

CAP=$(awk -F'=' '/^[[:space:]]*project_doc_max_bytes[[:space:]]*=/ { gsub(/[[:space:]]/, "", $2); print $2 }' "$TEMPLATE" 2>/dev/null)
CAP=${CAP:-32768}

SIZE=$(wc -c < "$TARGET" | tr -d ' ')

if [ "$SIZE" -gt "$CAP" ]; then
    echo "FAIL: ~/.codex/AGENTS.md is $SIZE B (repository budget $CAP B)."
    exit 1
fi

PCT=$((SIZE * 100 / CAP))
echo "OK: ~/.codex/AGENTS.md $SIZE B / $CAP B ($PCT%)"
