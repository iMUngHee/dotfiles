# Skill Authoring Measurement Contract

Checked against the Claude Code skills documentation on 2026-12-30:

https://code.claude.com/docs/en/skills

This contract defines how the local skill catalog is measured. It does not authorize automatic edits, impose a local optimization budget, or make Codex behavior authoritative for authored frontmatter.

## Authority

Claude Code-native `SKILL.md` frontmatter is the authoring authority for shared and tool-native skills in this repository.

Codex consumption is a separate observation axis. A field that Codex ignores is not invalid, unnecessary, or removable merely because Codex does not consume it. In particular, `disable-model-invocation`, `allowed-tools`, `model`, and `effort` retain their Claude Code meanings.

## Checked frontmatter fields

The reporter recognizes the current Claude Code skill fields below:

| Field | Accepted shape |
| --- | --- |
| `name` | String |
| `description` | String |
| `when_to_use` | String |
| `argument-hint` | String |
| `arguments` | String or string list |
| `disable-model-invocation` | Boolean |
| `user-invocable` | Boolean |
| `allowed-tools` | String or string list |
| `disallowed-tools` | String or string list |
| `model` | String |
| `effort` | String |
| `context` | String |
| `agent` | String |
| `background` | Boolean; only read with `context: fork` |
| `hooks` | Mapping or list |
| `paths` | String or string list |
| `shell` | String |
| `metadata` | Mapping |
| `license` | String |
| `compatibility` | String |

Claude Code treats these fields as optional, with `description` recommended. The local catalog expects `name`, `description`, and `disable-model-invocation` to be explicit so invocation intent is reviewable. Missing explicit local fields are warnings, not parse failures.

`model` applies when a person runs `/name`; when Claude starts the skill through the Skill tool, the session keeps its model (measured 2026-12-30 on Claude Code 2.1.358 in `-p`, as documented; on 2.1.260 it did nothing without `context: fork`). `effort` applies in both cases (measured 2026-09-04 on 2.1.260). The reporter accepts both fields, but the local catalog carries neither: since 2026-10-19 대협 keeps model and effort as per-machine choices, so nothing in the repo pins them, neither skills and agents nor `claude/settings.json` and the Codex template. To measure again, give a probe skill `model: haiku`, run `claude -p "/probe" --output-format json` and read `modelUsage`.

Unknown fields are warnings rather than failures. Claude Code can add fields independently of this repository, so an unknown field must be checked against current official documentation before it is removed or rejected.

## Invocation and listing semantics

- `disable-model-invocation: false` or an omitted value means Claude may load the skill automatically. Its `description` and `when_to_use` contribute to the Claude listing view.
- `disable-model-invocation: true` means the skill is manual-only in Claude Code. Its listing text is counted as excluded rather than model-visible.
- The workflow skills (`design`, `verify`, `code-review`, `pr-body`, `retro`, `tidy`) keep `false` on purpose: 대협 wants Claude to start them when the description matches. Do not propose `true` for them. Use `true` for a skill that writes shared state or does something irreversible, such as `worktree`.
- `user-invocable` controls user menu visibility and does not replace `disable-model-invocation`.
- `when_to_use` is measured separately and then combined with `description` for the Claude listing total.
- The Codex view counts `description` for skills in the Codex deployment scope. It does not reinterpret Claude invocation fields.

Critical shared routing text must not be moved from `description` into `when_to_use` solely for cosmetic structure until the installed Codex consumer is verified to preserve it.

Measured 2026-09-06 on Codex 0.153.4 (kitu session): every deployed skill's `description` is injected verbatim into the system prompt on every turn regardless of `skill_search`, and routing is semantic — no keyword or utterance matcher reads the text. Claude Code routes the same way. Write a description as one positive-intent line plus only the SKIP boundaries that disambiguate a real neighbour skill; quoted trigger-phrase lists (`TRIGGER when: 'x' / 'y'`) add listing characters without routing value. The 2026-09-07 rewrite of 15 descriptions under this rule cut the Claude listing from 6,999 to 4,839 characters with routing probes unchanged on both tools.

Frontmatter `description` must not carry `{{...}}` tokens. Skills deploy by symlink on both tools and the description is rendered in the skill listing before any token table is in context, so a token reaches the model literally. Name both tools side by side instead (`~/.claude or ~/.codex`). Tokens stay valid in skill bodies, which the model reads with the token rules loaded.

## Deployment scopes

The reporter mirrors the source order used by the bootstrap overlays:

```text
Claude:
  ai/skills/*
  ai/skills/private/*
  claude/skills/*

Codex:
  ai/skills/*
  ai/skills/private/*
  codex/skills/*
```

A later tool-native directory with the same top-level basename shadows the earlier directory for that runtime. Nested `SKILL.md` files inside an effective top-level skill are included because the deployed directory contains them. `node_modules/` trees are skipped because their `SKILL.md` files ship with third-party packages and neither tool lists them.

## Metrics

All sizes are Unicode character counts, not byte counts or tokenizer estimates.

| Metric | Meaning |
| --- | --- |
| Claude listing characters | `description + when_to_use` for model-visible skills |
| Claude manual-only characters | Combined text excluded by `disable-model-invocation: true` |
| Codex description characters | `description` in the effective Codex deployment scope |
| Body lines | Markdown body lines after frontmatter |
| Body characters | Trimmed Markdown body after frontmatter; only diagnosed, not listed |
| Nested skills | Nested `SKILL.md` files under deployed top-level skill roots |

The Codex total is a deterministic deployment inventory. It is not labeled as exact prompt tokens or proof that every installed Codex version consumes every field identically. Runtime samples are compared separately and any mismatch is reported rather than guessed away.

The reporter emits raw totals and ranked contributors. It intentionally has no 320-character or 420-character local budget in this phase.

## Diagnostics

`FAIL` is reserved for objective integrity failures:

- Invalid or unterminated YAML frontmatter
- Unsupported field value types
- Invalid Claude Code skill name format
- Duplicate effective skill names within one runtime scope
- Explicit local resource paths that do not exist

`WARN` records reviewable conditions:

- Missing explicit local metadata
- Unknown frontmatter fields
- Intentional overlay shadowing
- More than 1,536 combined Claude listing characters under the documented default cap
- More than 500 body lines under the documented skill-body recommendation
- More than 20,000 body characters: after a compaction Claude Code re-attaches only the first 5,000 tokens of a skill, so rules further down are lost for the rest of the session

Warnings do not change the process exit code. Any failure produces exit code 1. Invalid CLI arguments or an analysis failure produce exit code 2. `go run .` turns both into 1; for the second it prints `exit status 2` on stderr.

## Resource checks

Only explicit relative paths beginning with one of these prefixes are checked:

```text
references/
scripts/
assets/
```

The reporter recognizes those paths in inline code and Markdown links. Other prose and generic filenames are not inferred as resources.

## Commands

Run from the reporter directory:

```sh
go test -count=1 ./...  # reads files the test cache does not track
go run .
go run . --root "$(git rev-parse --show-toplevel)"
go run . --format json
```

The implementation uses `gopkg.in/yaml.v3` for complete YAML parsing. It has no rewrite, fix, install, bootstrap, or deployment mode.
