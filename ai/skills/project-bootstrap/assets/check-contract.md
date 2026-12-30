# Bundled gate contract

See [gate selection](../references/gate.md). These sections describe the [driver](check.sh), [hook](pre-push) and [layer helper](check-layers.sh). Data files below live under `scripts/check-data/`. TSV uses tabs and `#` comments.

## Registration

In `scripts/check-config.sh` define `tool_versions` (print versions affecting results) and `register_checks` calling `check <name> <fast|full> <hint> -- <command...>`. Hints explain repairs.

The driver registers these checks automatically.

| Trigger | Check |
| --- | --- |
| `banned-patterns.tsv` | banned patterns |
| `audit.tsv` here or at base | audit |
| `formal.tsv` | formal drift and `formal:<name>` for full rows |
| `.ai/rules` directory or `rule_files` function | rule tags |

After registration run all checks, or only fast with `--fast`. Continue through failures, summarize failed names and hints and exit 1. Exit 127 prompts installation or PATH repair if output identifies a missing command.

- `--list` prints names only, one per line.
- `--write-baselines` creates or lowers all pattern and audit baselines to current counts. Malformed rows or failed scans or probes prevent all writes and exit nonzero. Comparison with base still rejects growth.

## Base

Ratchets and layer debt share one resolution per run. `scripts/check.sh --base` works without config and prints only OID or `root`. Config output and diagnostics go to stderr. Unresolved means nonzero.

1. Gate and standalone helper source config if present. Failure stops the run. Config assignments override inherited `CHECK_BASE`. A supplied base must resolve to a commit.
2. Otherwise use `git merge-base HEAD <default>`. Try `origin/HEAD`, local `main` then `master` for default. Missing default or merge base fails resolution.
3. If the merge base is HEAD, keep HEAD for non-default branches (working tree changes only). On detached HEAD or default (strip `refs/remotes/origin/` from origin's target), use the first parent in HEAD's commit header. No parent means `root`. An unreadable parent, including a shallow boundary, fails resolution.

Checks receive `CHECK_RESOLVED_BASE` or an empty value with `CHECK_BASE_ERROR`. The layer helper uses that result or resolves identically when standalone. Unresolved fails ratchet and helper with the reason. Fetch history or set `CHECK_BASE`.

`root` adopts current baselines and layers, including edits atop the first commit. Reset trailers then cover all HEAD history. Where only the last default-branch commit would count, set `CHECK_BASE` before the entire change for multi-commit runs including CI.

## Pass record

Failed `git status` stops lookup or recording with an error. After a clean passing run append `<mode> <key>` to `$(git rev-parse --git-path check-passes)`. Hash HEAD OID, base (OID, `root` or unresolved `none`), `tool_versions` output and UTC date (`CHECK_TODAY=YYYY-MM-DD` overrides). Daily expiry rechecks deadlines.

`--passed` succeeds only for a clean tree, resolved base and matching key. `--passed full` requires a full pass.

## Banned patterns

`banned-patterns.tsv` requires these nonempty fields in order.

- `id` unique across modes, `ere` for `git grep -E`, `allow` (comma-separated shell globs with `*` matching `/` too, or `-`).
- `mode` (`ban` or `ratchet`), `deadline` (`YYYY-MM-DD` or `-`), `reason`, `fix`.
- Append `rejected` and `allowed` for new rows. Legacy seven-field rows work. Supply literal single lines without tabs. Every scan including baseline writes must match only the first using the same Git ERE. For `^legacy[[:space:]]*\(` use `legacy (x)` and `legacy_read(x)` to catch spacing and prefix mistakes. Prove path exemptions and repair hints separately in the tree.

Duplicate IDs fail checks and block writes. Scan tracked and nonignored untracked files outside `scripts/check-data/`. Violations report `path:line`, ID, reason and fix. Apply the first matching rule.

1. An allowed path is permanently exempt. Redundant inline exceptions warn.
2. Past deadline always fails here, even with a baseline or inline exception.
3. `check-allow(<id>): <reason> until=YYYY-MM-DD` for this ID exempts through that date. Malformed, reasonless or expired exceptions fail. Lower the baseline in the same change when exempting a counted line.
4. Bans fail. Ratchets count.

## Ratchet baseline

`ratchet/<id>.txt` here and at base requires one `sha256(trimmed line)<TAB>positive count<TAB>example path` per distinct content. Duplicate hashes and invalid lines fail with line details.

- Compare current counts exactly. New or excess occurrences fail with counts and all matching locations. Fewer fail until lowered.
- Against base, no new hashes or higher counts. Confirmed absence means adoption. Listed but unreadable baselines fail.
- For reformats, a real Git trailer `Ratchet-Reset: <id> <reason>` in `base..HEAD` with a reason permits changed hashes. Total count still cannot grow.
- Moves pass. Identical reintroductions are indistinguishable unless counts rise. Avoid tabs and newlines in hit paths because they are misread.

## Rule tags

Read CRLF as LF. End each item's last line with exactly one nonempty tag. `[check: a, b]` names one or more registered `--list` names, `banned:<id>` or `audit:<id>` with a command. `[unchecked: reason]` explains judgment. Missing, duplicate or unknown tags fail.

**Legacy `.ai/rules/*.md`.** Skip frontmatter and fences. Only column-zero `- ` starts an item. Indented lines continue it. Other markers escape checking. Prefer registered documents for new rules.

**Registered documents.** `rule_files` prints one repository-relative path per line. Nonzero exit fails with function and status. Strip leading `./` and collapse repeated slashes. Report and reject absolute paths, `.` or `..` segments, symlink components or Git symlinks, unreadable files and paths missing by exact spelling from `git ls-files`. Check `.ai/rules/` paths once using legacy grammar.

Elsewhere require multiword unchecked reasons and scan frontmatter too.

- Outside fences every unindented list marker starts a rule, even immediately after a paragraph. Markers are `-`, `*`, `+` or 1–9 digits with `.` or `)`, followed by space, tab or line end. Require text on the marker line. Indentation continues a rule. Reject nested, indented or quoted lists and HTML comments. Table cells are outside lists.
- Open at column zero with at least three backticks or tildes. Backtick info strings cannot contain backticks. Close with the same character at least as many times, indented up to three spaces with only whitespace following. Unclosed fences fail at the opening line.

## Audit record

Use optional `audit.tsv` to count violations beyond native checks and patterns. Ignore blank lines. Read CRLF as LF. Require nonempty `id<TAB>category<TAB>command<TAB>reason<TAB>fix`. IDs use letters, digits, `_` and `-`, unique across audits and bans because resets share IDs. Categories are `layers`, `owner`, `boundary`, `hot-path`, `coupled` and `rule`.

Choose one command form.

- Deterministic read-only shell probe over tracked files. Emit one `path:line:text` per violation (canonical repository path without `:`, line numbers from 1). Return 0 even without matches (e.g. `git grep -n -E '…' -- 'src/**'; test $? -le 1`). Run at repository root with closed stdin in a separate process group. Timeout (`CHECK_AUDIT_TIMEOUT` seconds, default 60), over 1 MiB on either stream, nonzero exit or malformed output fails with the reason. Trimmed `text` follows the [same ratchet](#ratchet-baseline).
- `check:<name>` or `banned:<id>` cites existing enforcement. Missing references fail.
- `-` marks an incomplete requirement. Explain why no precise probe exists and what remains.

Changing a command or dropping a [base](#base) row (including deleting the file) requires its reset trailer. The total cap still applies. A base probe without a baseline counts as zero. New probes start empty except on first adoption (`root` or confirmed absence at base and all ancestors). Insufficient shallow history fails. Helper scripts escape comparison, so prove changes with planted violations as for command changes.

## Formal verification record

`formal.tsv` reads CRLF as LF. Reject invalid values, empty fields and duplicate names. Use this column order.

1. `name` unique, `[A-Za-z0-9_-]+`.
2. `command` from repository root.
3. `covers` comma-separated shell globs for code, proof, config and runner. `*` includes `/`. Reject `-`.
4. `synced` initially `pending`, then last confirmed matching commit (40 lowercase hex digits for SHA-1, 64 for SHA-256).
5. `tier` of `full` registers `formal:<name>` running the command and usable in rule tags. List `manual` commands in the development guide's verification table.
6. `property` in one sentence.

Fast `formal drift` fails pending rows, missing revisions, non-ancestors of HEAD and changed paths matching `covers`. Fetch enough history in shallow CI. Use `git diff --name-only -z --no-renames <synced>` through index and working tree (both rename sides and deletions), plus nonignored untracked files. Exclude `scripts/check-data/`.

Review covered changes with the model. Review must catch hand edits and mismatches. Set `pending` for new or revised commands, properties or scopes. Commit everything except the record. Run `scripts/check.sh --sync-formal NAME` then commit the record. Sync runs only that row and writes HEAD only on success. It requires a clean tree outside the record before and after and rejects changes to HEAD or record during the run.

## Pre-push

Gate and hook unset `git rev-parse --local-env-vars` to isolate linked worktrees. The hook stops on failed `git status` (including pass lookup) or commits other than HEAD. It refuses any dirty working tree because local changes can hide violations in HEAD. Check out the pushed branch first.

Skip on successful `scripts/check.sh --passed`. Exit 1 runs `scripts/check.sh --fast`. Other errors stop the push. For the default (`refs/remotes/<remote>/HEAD` or fallback `main` and `master`), use `--passed full` and run full on a miss. Run long full checks beforehand to avoid remote timeout.

## Layer policy

Without native tooling use `scripts/check-layers.sh --doc <ARCHITECTURE path> -- <extractor command...>`. Write these rows in `scripts/check-data/layers.tsv`.

- `layer<TAB><name><TAB><glob>[,<glob>...]`. Names use letters, digits, `_`, `.` and `-`. Repository-relative globs support `*` and `?` (including across `/`), and nonempty `[...]` or `[!...]` character lists excluding `[`, `]` and `\`.
- `allow<TAB><from-layer><TAB><to-layer>`
- `debt<TAB><from-path><TAB><to-path>`
- Optional `empty-ok`

Emit production edges as `from<TAB>to` and `file<TAB><path>` for files without dependencies. Bare paths could be truncated edges and fail. Use `ext:<name>` with nonempty names externally. Internal files require canonical repository-relative paths without leading `./`, `.` or `..` segments, repeated slashes, control characters or DEL.

1. Reject invalid rows, unknown layers in allows, malformed output, NULs, invalid paths and nonzero extractor exit.
2. Require exactly one layer per declared file and internal endpoint, even on external edges.
3. Drop edges touching `ext:`. Permit same-layer edges, explicit directions or exact debt edges. Otherwise report both layers, allowed targets and `--doc` path.
4. Reject debt for vanished or allowed edges. Only remove debt relative to [base](#base). Adopt initial rows at `root` or confirmed policy absence. Unreadable base fails.
5. Require an internal edge unless `empty-ok`.
