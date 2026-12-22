---
name: Auto memory intentionally disabled
description: Auto memory is off by design (prevents context bloat); do not recommend enabling it.
type: feedback
---

Auto memory (`autoMemoryEnabled` / project-level `~/.claude/projects/<project>/memory/MEMORY.md`) is intentionally disabled by `"autoMemoryEnabled": false` in `claude/settings.json`; Claude Code turns it on when the key is missing. It also switches off agent `memory:`. Do not suggest turning it on during audits or recommendations.

**Why:** 대협 explicitly opted out to prevent context bloat. Automatic project memory grows unboundedly, while the hand-curated `MEMORY.md` index plus `memory/*.md` files is the deliberate alternative: every always-loaded line is reviewed before it lands.

**How to apply:**
- Treat auto memory as a deliberate opt-out, not a gap.
- Curate the manual system by hand: MEMORY.md index + memory/*.md files, plus MEMORY.private.md for @-imported loads.
- If a future Claude Code release changes auto-memory defaults or semantics, surface the change but keep the default off unless 대협 reverses the decision.
