#!/bin/bash
# ai/scripts/sync-back.sh [--check] [--strict] — copy what was changed in the
# deployed home back into the repo. Only Claude's settings.json is ever changed
# there; claude/scripts/sync-back.sh describes the options.
exec "$(dirname "$0")/../../claude/scripts/sync-back.sh" "$@"
