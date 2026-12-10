---
name: claude-feedback_bash_tool_zsh_multios
description: On the Mac the Bash tool runs zsh with MULTIOS, so `cmd >file | other` sends cmd's stdout to the file AND the pipe — a response meant to stay in a file prints into the conversation; never mix an output redirect with a pipe on one command.
metadata:
  type: feedback
---

zsh's MULTIOS option (on by default) duplicates a command's output to every redirection it has. `cmd 2>&1 >/tmp/x | cat` or `cmd >/tmp/x | jq …` in bash writes stdout only to the file; in zsh the same stdout also goes down the pipe, so the full raw output lands in the tool result.

**Why:** on 2026-12-04, listing apps from a deploy API with `api.sh GET … 2>&1 >/tmp/apps.json | cat` was meant to keep the raw JSON in a file and print only selected fields. zsh copied the whole response into the conversation, including another app's plaintext `GITHUB_PAT` from its `runtime.envs`, which then had to be rotated.

**How to apply:** when a command's output may hold secrets or is large, either pipe it straight into the filter (`cmd | jq '<fields>'`) or write it to a file on a line of its own (`cmd > "$tmp"`), then read the file in a separate step. If both are needed on one line, run it under bash (`bash -c '…'`). Related: [[claude-feedback_bash_tool_zsh_word_split]]. On the VM, Claude Code runs bash, so this does not apply there.
