---
name: code-review
description: "Review a PR or feature branch commit by commit so sync-merged changes are not misattributed. Skip feedback on uncommitted edits (verify) and quality questions with no PR or branch context."
argument-hint: "[base-branch]"
allowed-tools: Bash, Read, Glob, Grep, Agent
disable-model-invocation: false
---

Review the current branch's PR changes per-commit.

Base branch: $ARGUMENTS (if empty, infer from branch naming or ask)

## Current Context
- Branch: !`git branch --show-current 2>/dev/null || echo "N/A"`
- Commits on branch: !`git log --oneline main..HEAD 2>/dev/null || git log --oneline -10 2>/dev/null || echo "N/A"`

## Optional — `reviewer` agent

Review inline by default, at any commit count. Dispatch only when the branch has more than ~1200 changed lines (insertions plus deletions in `git diff --shortstat <base>...HEAD`): a subagent starts from zero and its return has to be validated below, so it costs more than an inline review of a smaller branch.

- **Claude Code**: `Agent(subagent_type: "reviewer", description: "<short>", prompt: "Base branch: <base>. Focus: <optional>. Branch: <current>. Unique commit/surface inventory: <...>. Requirement/convention source inventory: <...>. Past lesson inventory: <...>. Earlier findings: <on a re-review: each one with its answer, and the last reviewed commit>.")`
- **Codex CLI**: `codex exec` with the same focused prompt and provenance packet. The `spawn_agent` tool is explicit-request-only (not for auto-dispatch), so use a `codex exec` subprocess instead.

The parent completes Steps 1–2 before dispatch. Do NOT re-run delegated per-commit analysis, synthesize missing preflight content, or retry an invalid return into success. Before surfacing it, mechanically validate:

1. Unique-commit inventory appears before Context Preflight, which appears before findings.
2. `Requirements`, `Conventions`, `Impact`, `Tests`, `Unknowns` and `Past lessons` are all present and non-empty or explicitly `none`.
3. Every Impact/Tests `[seed:...]` SHA/path/symbol-or-`@file` exists in the dispatched unique-commit inventory; a sync-merged seed is invalid.
4. Every returned requirement, convention, Unknown, and finding-context source ID exists in the dispatched inventories; all available requirements and conventions are covered; all unavailable/conflicting requirements appear under Unknowns. `Requirements: none` or `Conventions: none` is valid only when its inventory is empty.
5. Every finding whose `[context:<source-id>]` is unavailable/conflicting is `[status:Unverified]`.
6. Every finding's `[commit:<sha>]` exists in the dispatched unique-commit inventory.
7. The `Past lessons` line has every dispatched `[lesson:<id> state:<state>]` with the same ID and state, and no other. It is `none` only when no lesson was dispatched, and `absent` only when the inventory is `absent`.
8. No finding restates a point the inventory lists as rejected.
9. The report ends with a `Not checked` line.

A valid return reports `Review status: COMPLETE`. An invalid return reports `Review status: INCOMPLETE`, includes a fenced validator result naming every failed check, and keeps delegated findings reference-only with context-dependent claims unverified.

## Steps

### 1. Identify unique commits

```bash
# Every commit of this branch, including those of a feature branch merged into it
git log --topo-order --oneline HEAD --not <base> $(git rev-parse -q --verify origin/<base>)
# For each merge in that list: what the person merging wrote
git show --remerge-diff <merge>
```

- Review each ordinary commit in the list, whether it was made here or arrived with a merged feature branch.
- For a merge, review only its `--remerge-diff`: a conflict resolution, a side it dropped, or an edit made during the merge. No diff means the merge wrote nothing itself. The merged code is not part of it: a feature branch's commits are listed on their own, and base's commits belong to base.
- `origin/<base>` is excluded because a sync merge can bring base commits that the local `<base>` does not have yet. Use the remote this branch syncs from when it is not `origin`.
- `git log --first-parent --oneline <base>..HEAD` is an overview of how the branch grew. It hides the commits of merged feature branches, so it is not the list.

### 2. Context Preflight

After identifying unique commits and before inline analysis or delegation, build this bounded read-only provenance packet from only their changed surfaces:

```text
Unique commit inventory
- <sha>: <changed paths and changed symbols>

Requirement source inventory
- <source-id>: status=<available|unavailable|conflicts-with:<source-id>> locator=<path|URL|user-scope> content=<compact requirement excerpt or access error>

Convention source inventory
- <source-id>: locator=<repository path> content=<compact relevant convention excerpt>

Past lesson inventory
- L<n>: state=<adopted|candidate> type=<correctness|convention|preference> lesson=<title, when it applies, what to check>
- rejected: <a point argued down before>
```

Read available user scope, PR/Jira requirements, active-plan criteria, repository-local AGENTS/rules, and relevant project patterns. Add no network authority; record unavailable remote context instead. If `.agents/review-lessons.md` exists in the main checkout (`$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")` — the repository root itself unless the review runs in a worktree), read it as past review evidence, NOT as convention: its `Adopted` entries rank below every written project rule and never override one, `Candidates` are context only, and `Rejected points` must not be re-raised as findings. The file names its entries by title, so number the ones that apply to the changed surfaces `L1`, `L2`, … for this review only. When the file does not exist, the inventory is the word `absent` — never a reason to collect, which is `/review-lessons`, the only network-touching step in that loop. Use code-graph support when available, falling back to repository search and language-native tools. Keep discovery relevant to the unique changed surfaces rather than auditing the whole repository.

Present the result before findings:

```text
Context Preflight
- Requirements: [source:<source-id>] <available requirement>, or none
- Conventions: [source:<source-id>] <relevant convention>, or none
- Impact: [seed:<unique-sha>:<changed-path>:<changed-symbol|@file>] <impacted target>, or none
- Tests: [seed:<unique-sha>:<changed-path>:<changed-symbol|@file>] <test path or observable>, or none
- Unknowns: [source:<source-id> status:unavailable|conflict] <detail>, or none
- Past lessons: [lesson:<id> state:adopted|candidate type:correctness|convention|preference] <point>, or none, or absent
```

Cover every available requirement and convention, list every unavailable or conflicting requirement under Unknowns, and give every past lesson of the inventory with its ID and state. `none` means that the inventory is empty.

Use canonical `@file` for config, documentation, assets, deletions, or any file-level change without a language symbol. Impacted targets and related tests may be outside the diff, but every seed must be in the unique-commit inventory. Never seed discovery from a branch-wide diff or sync-merged surface. Surface conflicting requirements without resolving them silently.

Every finding must carry `[commit:<unique-sha>]`, `[context:<source-id>|none]`, and `[status:Verified|Unverified]`. A finding dependent on unavailable or conflicting context is `Unverified`, not asserted.

### 3. Review per-commit

For each unique commit:

```bash
git show <commit> --stat            # scope check
git show <commit>                   # full diff of an ordinary commit
git show --remerge-diff <merge>     # a merge: only what it wrote itself
```

Do NOT use `git diff <base>..HEAD` for line-level review — it includes sync-merged changes.

Check each commit for:

- **Correctness**: logic errors, off-by-one, null handling, race conditions, resource leaks
- **Conventions**: the project's existing style, with no new pattern beside an existing one
- **Tests**: a new public surface without coverage is a warning
- **Security**: hardcoded keys or tokens, injection, path traversal, unsafe deserialization, XSS
- **Scope**: changes beyond the commit's stated purpose

When the same kind of problem appears more than once, report it once with every location, so one fix round covers all of them. Put it under the first commit that has it, with one `[commit:<sha>]` tag for each commit it is in.

### 4. Branch diff for context only

`git diff <base>..HEAD --stat` is acceptable for overall scope, but flag issues only if they trace back to a unique commit.

### 5. Cross-verify before flagging

Before reporting any issue:
1. Identify which commit introduced it
2. If the commit is not in the Step 1 list (base brought it in through a sync merge), do NOT flag it
3. If the problem was there before this branch, it is not a finding. When it affects this change, name it after the findings as pre-existing, without asking for it in this PR

On a re-review, look at what changed since the last round and at whether the earlier findings are resolved. Do not repeat a finding that was answered.

### 6. Report

```text
PR Review — <branch> vs <base>

<Unique commit inventory from Step 2>
<Context Preflight from Step 2>

Commit <sha> — "<subject>"
- ✓ <what holds>
- ⚠️ or ❌ [commit:<sha>] [context:<source-id>|none] [status:Verified|Unverified] <file>:<line>, … — <problem>
  <short snippet>

Pre-existing: <problems from before this branch that affect it, or none>
Summary: <N> commits reviewed, <X> issues, <Y> warnings
Not checked: <commits skipped, files not read, commands not run, or none>
```

A report without `Not checked` is incomplete, above all one that found nothing.

### 7. Next step (optional)

After fixes are committed, suggest running `/pr-body` to generate the PR description.

## Rules

- Only review changes from unique commits (Step 1)
- Run Context Preflight before findings and preserve its provenance tags
- Match the project's language and conventions
- Keep feedback actionable and concise
