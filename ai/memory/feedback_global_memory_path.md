---
name: Global memory storage path
description: Save 'global' memories to the shared ~/.config/ai/memory/ source, not project-specific paths.
type: feedback
---

When 대협 asks to remember something **globally** (e.g. "글로벌하게 기억해줘", "전역으로 기억해"), save the memory file to `~/.config/ai/memory/` (the shared source). The bootstrap deploys it for the running tool to read: a symlink in Claude Code's memory directory, text concatenated into the generated `AGENTS.md` for Codex.

Project-specific memory goes into that repository's `CLAUDE.local.md`, or into `.claude/rules/local.md` where the repository has only an `AGENTS.md`; list the file in `.git/info/exclude`. Codex reads neither, so tell 대협 when a note has to reach Codex too. Per-task decisions go to `.agents/tasks/<KEY>/memory.md` through the `retro` skill.

**Why:** `~/.config/ai/memory/` is the dotfiles repo's shared single source for cross-machine sync and cross-tool reuse (Claude Code, Codex CLI). Claude Code's auto memory is off, so nothing reads a note saved under `projects/<key>/memory/`: five projects had notes there that no session loaded.

**How to apply:** Only use the global shared path when 대협 explicitly requests global/cross-machine persistence. If the rule is tool-specific (e.g. references custom slash commands or tool-only systems), put it under the tool's directory (`~/.config/{{TOOL_NAME_LC}}/memory/`) with the `{{TOOL_NAME_LC}}-` prefix instead.
