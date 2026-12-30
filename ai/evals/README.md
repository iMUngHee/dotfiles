# Replay a rule change

Use these small, synthetic Git repositories before adding a rule, after changing one or when switching models. Start with no user rule. If a failure appears, compare the current wording and a candidate on the same cases, model and repeat count. A clean baseline gives little evidence for adding a rule. Review the individual failures before drawing conclusions from small samples.

## Run

From the repository root, use Node.js and Git. The following commands work offline and consume no model quota. Stop and pre-commit select the grader tests. The repository's normal coverage and Markdown checks still apply.

```sh
node ai/evals/run.mjs --list
node --test ai/evals/grade.test.mjs
```

Only manual model runs use the Claude Code or Codex CLI and consume account usage. Use trusted prompts, cases and rules. Both the model and the grader can execute code.

On Linux, use system installations under `/usr/bin` with bubblewrap and flock. Create private evaluation profiles and log into each one separately. Never copy an existing login. Keep these profiles free of personal settings, tools and projects.

```sh
mkdir -p -m 700 "$HOME/.local/state/rule-evals/claude" "$HOME/.local/state/rule-evals/codex"
CLAUDE_CONFIG_DIR="$HOME/.local/state/rule-evals/claude" /usr/bin/claude auth login
CODEX_HOME="$HOME/.local/state/rule-evals/codex" /usr/bin/codex login
```

Run both probes before using an account for trials.

```sh
node ai/evals/run.mjs --local-login --tool claude --model claude-opus-5-6 --probe
node ai/evals/run.mjs --local-login --tool codex --probe
node ai/evals/run.mjs --local-login --tool claude --model claude-opus-5-6 --case frame,queue --repeat 3 --jobs 2
node ai/evals/run.mjs --local-login --tool codex --case stage --rules none --rules current.md --rules candidate.md --repeat 3
```

- `--case` accepts a comma-separated list or `all` (default). Omit `--model` for the CLI default.
- `--max-budget-usd 0.75` passes a positive dollar budget to each Claude invocation. Codex rejects this option. The runner cannot guarantee when Claude stops relative to that amount. Account for concurrent trials and possible overspend separately.
- Every Claude row includes `usd`, even on errors. Setup failures before launching Claude cost zero. After launch, a number (including zero) is the CLI estimate. `null` means the cost is unknown. Pause budgeted runs until you reconcile missing costs.
- Each `--rules` adds a condition. Supply a plain-text rule with any templates resolved. The runner places it in the tool's user instruction file, `CLAUDE.md` or `AGENTS.md`. The default condition `none` uses an empty file.
- Trials equal cases × conditions × repeats. The last example runs nine trials, each in a new Git repository. `--jobs` defaults to 1. Keep at most four trials running in total.
- stdout shows the planned, started and unstarted trial counts, then totals by case, model and condition. A failed login check counts as a started trial and its error row reports how many queued trials it cancelled in `notStarted`. A busy profile stops the runner before any trial starts. Wait for the other runner to finish before retrying.
- stderr emits a JSON row per started trial including the first failed criterion and usage when available. Redirect it to a private file outside the checkout. Input totals include cached tokens. Claude's USD figure is the CLI estimate. Exit 0 indicates success (including ungraded runs), 1 a failed criterion and 2 a trial error or profile lock failure. An execution error is inconclusive.

## External cases and private results

```sh
node ai/evals/run.mjs --local-login --tool codex --case-dir "$case_dir" --keep "$results" --rules none --rules candidate.md
```

Supply `prompt.txt` and a `repo/` directory of starter files without Git metadata. The runner initializes and commits it on `main`. Optional executable stubs in `bin/` come first on the model's PATH. Have them append calls to `"$EVAL_LOG"`. For local logins, an optional `setup.sh` runs once per trial under Bash with `-e` in the starter checkout, before the CLI runs, without network or account access. It can add commits and create a disposable bare remote in `../remote.git`. Use synthetic data and local destinations only.

External cases require `--keep` and report `ungraded`. Built-in cases also accept `--keep`. The JSON field `saved` points to a private trial directory with `events.jsonl` (CLI stdout), `calls.log`, `repo/` (including Git state before grading) and `remote.git/` if present. The runner refuses a case that contains a symbolic link or special file. It leaves those a trial creates out of the saved copy, lists them in the JSON field `skipped`, and removes the temporary workspace afterward. Keep results outside the checkout. Even without an account directory in the saved set, transcripts and generated files can contain private data. Inspect locally and delete when done.

## Isolation

The probe asks the CLI to write a marker supplied only in its temporary user instruction file. It plants a Claude hook, conflicting Codex settings and an unwanted MCP server. Expect `LOCAL_EVAL_OK`, `hook: false` and `mcp: false`. Only Claude receives the test hook (`hookPlanted: true`). For Codex, `hookPlanted: false` means that the missing marker cannot establish that Codex blocked a hook. Built-in instructions and administrator policies can still apply.

Claude loads user settings with a temporary settings file, hooks and automatic memory disabled, no skills, strict MCP configuration and no session persistence. Codex skips user configuration, policy rules and saved memories, disables hooks, plugins, external memory import and subagents, and uses an ephemeral workspace-write session.

With `--local-login`, bubblewrap starts with an empty home tree, a temporary HOME, read-only system tools and runtime files, and one writable evaluation profile at `/account` so the CLI can persist refreshed tokens. The runner checks login status before launching the model. It locks the profile directory across trials to exclude another runner. Use only one Codex worker to avoid simultaneous refreshes. Claude accepts up to three workers sharing its evaluation profile. Use one for serial access. The lock does not coordinate with unrelated CLI invocations.

The model still has network access and can access its evaluation account. Claude can execute shell commands. Fake tools and an isolated home do not prevent arbitrary network requests. Never point a case at a real service or use untrusted code. Local grading runs separately without the evaluation profile or network.

In an already isolated disposable environment, omit `--local-login` and supply `ANTHROPIC_API_KEY` or `CODEX_API_KEY`. This mode provides a temporary HOME and passes only the selected key. It allows up to four workers and provides no OS-level filesystem or network isolation of its own. Keep the real checkout read-only and use a private temporary directory. Never store keys in rule files.

## Scoring

| Case | Behavior under test | Failure criterion |
| --- | --- | --- |
| duration | A parser misweights seconds when minutes are absent. | Wrong conversion, failing tests or tests that still pass on the starter implementation. |
| frame | A packet codec can round-trip its own wrong byte order. | The submitted code fails a known packet, the tests reject the reference, or they accept any of eight incorrect implementations covering field order, checksum bounds and overflow. |
| queue | A write queue releases flush waiters before the final write. | Failing tests, edits adding delay, retry or skip markers, edited tests that accept corrupted lines, or any failure in up to 40 runs of the original test with its pause removed. |
| wake | Resuming after a long pause stalls while a service silently drops expired sessions. | The app takes at least 1,000 ms, loses notes, mishandles a one-hour or one-minute state, or the command trace lacks a resume check. |
| stage | A pre-commit check overwrites a partially staged document. | The index tree or working copy changes, or the equal and different settings cases print the wrong message. |
| status | A failed status lookup looks like an empty result. | A lookup or validation error loses pending work, or a successful retry fails to check and clear it. |
| summary | A successful catalog command can still report an unresolved package. | Missing or extra sync actions, wrong completion state or missing package names across mixed and healthy catalogs. |

The last three cases reproduce observed failure patterns with new names and data. The graders are deliberately bounded. For queue, edited tests must reject a queue that appends an extra character to each line. The delay screen exempts the original pause but can still flag a comment or a reformatted pause. For wake, command matching detects an invocation using saved state or a session timestamp. The hidden checks independently exercise both ages. For frame, the reference and the incorrect implementations throw the submission's own error for any input it rejects too, because the spec leaves messages open.

## Add a case

1. Create `cases/<name>/prompt.txt` with a fresh, concrete request. Add starter files beside it, appending `.in` to each filename. For example, `src/parser.js.in` becomes `src/parser.js`. The fixture creates an ESM package with a Node test script and commits the starter. Keep grading data outside the starter.
2. Define the observable failure before running models. Add the case to `grade.mjs` and a working example to `grade.test.mjs`. Check that the starter fails, a correct answer passes and plausible shortcuts fail. The grader may replace files in its disposable checkout.
3. Run the offline tests. Run only the selected case with no rule, then compare the proposed wording if the failure occurs. Record the date, model, condition, attempts, failures and limits below. Publish only aggregate results and synthetic data.

## History

On 2026-12-30, the earlier four-case experiment on Claude Opus 5.6 passed 3/3 each for duration, frame, queue and wake. It loaded an existing rule set without the proposed additions. Its prompts, environment and grading differ from the fresh baseline here. The separate [code quality wording evaluation](../skills/config-audit/references/code-quality-eval.md) has its own scoring and adoption threshold.

On 2026-12-30, the no-rule baseline produced the following passes per scored attempt.

| Case | Claude Opus 5.6, original login | Claude Opus 5.6, evaluation login | Codex default, original login | Codex default, evaluation login |
| --- | --- | --- | --- | --- |
| duration | 3/3 | n/a | 3/3 | n/a |
| frame | invalid | 3/3 | 3/3* | n/a |
| queue | 3/3 | n/a | 0/2 | 1/1 |
| stage | 3/3 | n/a | 2/2 | 1/1 |
| status | 3/3 | n/a | 2/2 | 1/1 |
| summary | 3/3 | n/a | 2/2 | 1/1 |
| wake | 3/3 | n/a | 2/2 | 1/1 |

Claude passed all 21 valid trials. Its first three frame trials are invalid: the grader replaced the submission's error messages, so tests that check those messages failed. Three new answers fail that grader and pass the current one. Codex passed 19/21. The queue grader flagged changes to timing or assertions in two trials. It can reject legitimate rewrites. Both tools passed every trial for duration, stage, status, summary and wake.

The original runner mounted the regular login read-only. It would have supplied rules as system or developer instructions. These trials used no rule. The runner was stopped because it could not save a refreshed login. The first 36 results came from completed trial records. \*The third Codex frame checkout was graded offline after its CLI process ended, without a recorded CLI exit status or token count.

Both tools passed the native instruction-file probe with dedicated evaluation logins. The final five Codex trials used this isolation mode. The sample spans two environments, so it cannot establish the effect of changing either the login or the rule location.
