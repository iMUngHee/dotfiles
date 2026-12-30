# Claude Code Global Config — ~/.config/claude/

@PERSONAL.md
@guardrails.md
@MEMORY.md

## Active Plan Context

Obey the injected session-routing block — it carries the validated session binding. In an unbound session main `current.txt` is launcher-only; never infer plan, branch, or approval scope from it or from another session's selection.

## Hook-Enforced (Claude Code only)

Everything in this section is enforced by shell hooks in `settings.json`, so it
holds only where those hooks run: Claude Code, on a machine whose bootstrap has
deployed them. Code sessions in the desktop app run them too; Claude Cowork and
the app's ordinary chats do not. There, treat the guarantees below as absent
rather than assumed: nothing blocks a write to a sensitive or generated file,
nothing formats or runs this repo's suites on Stop, so make those checks yourself.

- **File protection**: Edits and Bash commands targeting sensitive files (.env, credentials, keys) are blocked by hook; lockfiles are not, since their package managers write them. Writes to generated files (those declaring `AUTO-GENERATED`/`@generated`/`DO NOT EDIT` in their first 20 lines) are blocked too — edit the source and re-run its generator (`~/.config/ai/scripts/bootstrap.sh`). This file is a deployed copy; its source is `~/.config/claude/CLAUDE.md`. If blocked, report to 대협 instead of retrying.
- **Final gate**: On Stop, the tracked files you changed with Edit/Write are auto-formatted, and in this repo the suites connected to the files you edited run (`ai/lib/repo-suites.sh` holds the connections). If one fails, you will be asked to fix and retry (up to 2 retries; on the 3rd failure the stop is allowed through and 대협 is told). A commit you make in this repo runs the same suites on the staged content and is refused when one fails. Do not bypass either. No type checker runs for any language — type check, lint and test the project yourself (the `rust` and `go` skills give the loop).
- **Auto-format**: After Edit/Write, files are auto-formatted (prettier, gofmt, rustfmt, etc.); nothing is type-checked. If you see "[auto-format]" output, the formatter changed the file — do not revert. Rapid successive edits within 30s may skip formatting due to debounce, but a final format pass runs on Stop to close that gap.
