#!/usr/bin/env bash
# run-bash-hook.ps1 starts only hooks of this folder.
exec bash "$(dirname "$0")/../../ai/lib/publish-guard.sh"
