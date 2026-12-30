---
name: Poll pager during long turns
description: On Claude, pager mail reaches a running turn between tool calls; on Codex, and before reporting completion on either tool, call msg_list yourself.
type: feedback
---

On Claude Code, `pager send` knocks on a live session and the mail body arrives between two tool calls of the running turn (123 of 123 in local transcripts, 2.1.357-2.1.358). On Codex, pager's hooks run at `SessionStart` and `UserPromptSubmit` only.

**Why:** 대협 had to interrupt a 20-minute work stretch twice to say mail had arrived, and asked why that was their job.

**How to apply:**
- Codex: call `msg_list` between phases of long work.
- Both: call it once more before reporting completion. A knock can fail, and nothing arrives during one long tool call.
