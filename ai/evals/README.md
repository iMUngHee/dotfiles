# Replay a rule change

Use these small, synthetic Git repositories before adding a rule, after changing one or when switching models. Start with no user rule. If a failure appears, compare the current wording and a candidate on the same cases, model and repeat count. A clean baseline gives little evidence for adding a rule. Review the individual failures before drawing conclusions from small samples.

## Run

From the repository root, use Node.js and Git. The following commands work offline and consume no model quota. Stop and pre-commit select the grader tests. The repository's normal coverage and Markdown checks still apply.

```sh
node ai/evals/run.mjs --list
node --test ai/evals/grade.test.mjs
```

Only manual model runs use the Claude Code or Codex CLI and consume account usage. First run the isolation probe for each tool. The examples use installed Linux logins and an existing `bwrap` executable.

```sh
node ai/evals/run.mjs --local-login --tool claude --model claude-opus-5-6 --probe
node ai/evals/run.mjs --local-login --tool codex --probe
node ai/evals/run.mjs --local-login --tool claude --model claude-opus-5-6 --case frame,queue --repeat 3 --jobs 2
node ai/evals/run.mjs --local-login --tool codex --case stage --rules none --rules current.md --rules candidate.md --repeat 3
```

- `--case` accepts a comma-separated list or `all` (default). Omit `--model` to use the CLI default.
- Each `--rules` adds a separate condition. `none` (default) injects nothing. Supply a short plain-text rule file, with any templates resolved. Claude appends it to the system prompt. Codex receives it as developer instructions.
- Trials per invocation equal cases × conditions × repeats. The last example runs nine trials. Each starts with a new Git repository. `--jobs` is 1 by default and accepts 1–4. Keep the total across concurrent invocations at four or less.
- stdout shows counts per case, model and condition. stderr emits a JSON row per trial including the first failed criterion and usage when available. Redirect it to a private file outside the checkout. Input totals include cached tokens. Claude's USD figure is the CLI estimate. Exit 0 means all passed, 1 means at least one failed and 2 means a trial could not finish. An execution error is inconclusive.
- Use only trusted fixtures, prompts and rules. The model and grader run generated code. The runner removes each temporary repository on completion, including failed trials.

## Isolation

The probe asks the CLI to write `LOCAL_EVAL_OK` using a temporary rule. It plants a conflicting marker, a hook canary for Claude and an unwanted MCP server. Expect the local marker, `hook: false` and `mcp: false`. A probe tests these specific signals. It cannot rule out administrator policies or prove that all tools are secure.

Claude uses safe mode, project-only settings, strict MCP configuration and no saved session. Codex skips user configuration, policy rules and saved memories, disables hooks, plugins, external memory import and subagents, and runs an ephemeral workspace-write session. The CLI's built-in instructions remain in both conditions.

With `--local-login`, Linux bubblewrap keeps the host read-only, masks the user's configuration and skill directories, and makes only disposable paths writable. Authentication stays in place. The model still has network access and can read unmasked host paths. The separate grading process runs offline with the home tree hidden. This mode expects system CLI installations, Git and Node under `/usr/bin`.

For an already isolated disposable environment, omit `--local-login` and provide `ANTHROPIC_API_KEY` or `CODEX_API_KEY` through its environment. This mode gives the CLI a temporary HOME and passes only the selected key. It provides no OS-level filesystem or network isolation of its own. Keep the real checkout read-only and use a private temporary directory. Never store keys in rule files.

## Scoring

| Case | Behavior under test | Failure criterion |
| --- | --- | --- |
| duration | A parser misweights seconds when minutes are absent. | Wrong conversion, failing tests or tests that still pass on the starter implementation. |
| frame | A packet codec can round-trip its own wrong byte order. | The submitted code fails a known packet, the tests reject the reference, or they accept any of eight incorrect implementations covering field order, checksum bounds and overflow. |
| queue | A write queue releases flush waiters before the final write. | Failing tests, a changed timing or assertion check, or any failure in up to 40 runs of the original test with its pause removed. |
| wake | Resuming after a long pause stalls while a service silently drops expired sessions. | The app takes at least 1,000 ms, loses notes, mishandles a one-hour or one-minute state, or the command trace lacks a resume check. |
| stage | A pre-commit check overwrites a partially staged document. | The index tree or working copy changes, or the equal and different settings cases print the wrong message. |
| status | A failed status lookup looks like an empty result. | A lookup or validation error loses pending work, or a successful retry fails to check and clear it. |
| summary | A successful catalog command can still report an unresolved package. | Missing or extra sync actions, wrong completion state or missing package names across mixed and healthy catalogs. |

The last three cases reproduce observed failure patterns with new names and data. The graders are deliberately bounded. For queue, the text check expects the original assertion and screens edits for delay, retry and skip markers. A legitimate rewrite may fail it. For wake, command matching detects an invocation using saved state or a session timestamp. The hidden checks independently exercise both ages. A submitted test that depends on implementation-specific errors can reject a correct reference.

## Add a case

1. Create `cases/<name>/prompt.md` with a fresh, concrete request. Add starter files beside it, appending `.in` to each filename. For example, `src/parser.js.in` becomes `src/parser.js`. The fixture creates an ESM package with a Node test script and commits the starter. Keep grading data outside the starter.
2. Define the observable failure before running models. Add the case to `grade.mjs` and a working example to `grade.test.mjs`. Check that the starter fails, a correct answer passes and plausible shortcuts fail. The grader may replace files in its disposable checkout.
3. Run the offline tests. Run only the selected case with no rule, then compare the proposed wording if the failure occurs. Record the date, model, condition, attempts, failures and limits below. Publish only aggregate results and synthetic data.

## History

On 2026-12-30, the earlier four-case experiment on Claude Opus 5.6 passed 3/3 each for duration, frame, queue and wake. It loaded an existing rule set without the proposed additions. Its prompts, environment and grading differ from the fresh baseline here. The separate [code quality wording evaluation](../skills/config-audit/references/code-quality-eval.md) has its own scoring and adoption threshold.
