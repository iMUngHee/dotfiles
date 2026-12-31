# When a repository grows

## Propose one

Design runs [growth](../scripts/growth.mjs) before planning and retro after completion. Evaluate each row independently. Count manually for mirrors, squashes, other commit styles or better maintainer figures.

Check for equivalent hooks, workflows, queues and review rules. [Record](#record) installations and refusals. Report gaps. Propose the first missing measure at or above threshold in one line with count, threshold, failure and cost. Continue the task unchanged. Once approved, install, demonstrate and record.

## Devices

| Device | Signal and threshold | Basis | Retire when |
| --- | --- | --- | --- |
| [main-gate](#main-gate) | 100 default-branch commits in 28 days | About five per working day risk building on breakage (unsourced heuristic) | Full is as quick as fast. Keep one tier. |
| [review](#review) | 600 new code lines per working day | Best below 400 lines/hour, fatigue by 90 minutes ([Cisco](https://static0.smartbear.co/support/media/resources/cc/book/code-review-cisco-case-study.pdf)) | Maintainer reads every change again |
| [merge-line](#merge-line) | Two branches in progress and landings per working day × full check minutes ≥ 400 | Random overlap 1 − e^(−400/1440) ≈ ¼. Shared-area breakage 5% in pairs, 40% among 16 ([Uber](https://www.masoud.io/docs/eurosys19.pdf)) | Only one active branch |
| [os-matrix](#os-matrix) | Two code files branch for the same unchecked OS | Repetition suggests support (unsourced heuristic) | Support ends |
| [stronger-tests](#stronger-tests) | One code file in five fixes in 28 days. Subjects start with the word `fix`, `bugfix` or `hotfix` (also -ed, -es, -ing, any case). [Count other styles manually](#propose-one). | Fix frequency predicts weak files ([Rahman et al.](https://softwareprocess.es/pubs/rahman2011FSE-bugcache.pdf)). Five is an unsourced heuristic. | A year without catching anything ordinary tests missed |

At any size establish [goals and principles](../../principles/SKILL.md), test assumptions before relying on them, [alternate timings](verification.md#comparing-speed) and use [advanced verification](../../advanced-verification/SKILL.md) for promises across all inputs or orders.

## main-gate

Require full on the exact landing commit. Use the bundled [hook](../assets/pre-push). Upgrade older `scripts/check.sh` and `.githooks/pre-push` together. Native hooks need tiered pass records and full for the default ref. For multiple pushing machines require [CI](../assets/ci.yml) on the branch for the system used (public or paid private GitHub).

Prove a fast-only success with full failure can push elsewhere but fails on default. Record minutes per landing for merge-line.

## review

Before landing changes crossing boundaries or affecting persisted state, security or multiple components, get independent review. Otherwise use the gate. Give contributors this rule and prompt. Send only this message to a fresh read-only session per change.

```text
Review <base>..<head> in this repository. The change must do this: <the request or issue, word for word>
Judge it by that and by the rules in <path of CONVENTIONS>. Commit messages and comments are claims to check.
For each finding give file and line, the input that breaks it and what you saw. Say what you could not check.
```

The author fixes each finding or disproves it with a run.

## merge-line

Use GitHub's [merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) for public organization repos or private Enterprise Cloud repos. Otherwise install and document [land.sh](../assets/land.sh) in `scripts/` with bundled gate and hook or local equivalents. Branches wait. The script refuses merge commits, so rebase.

Land two branches simultaneously. Verify both arrive in sequence with the second fully checked atop the first. Above 1,440 minutes/day shorten full first, then batch branches and bisect failures.

## os-matrix

Install [ci.yml](../assets/ci.yml) under `.github/workflows/` with supported systems and toolchain setup. Run the same gate everywhere. Show an OS-specific failure affects only its job. Public runs are free. Private overages cost most on macOS ([pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing)).

## stronger-tests

Read repeated fixes. Remove shared causes via structure, type or ban first. Otherwise [choose, install and demonstrate stronger tests](../../advanced-verification/SKILL.md).

## Record

In ARCHITECTURE Decisions use one unindented line per device. Give installed main-gate times in minutes (`12 min` or `12m`). Growth scans tracked Markdown. Keep placeholders in examples.

```text
- growth:main-gate installed at <commits> (<YYYY-MM-DD>), full check <minutes> min: <where it lives>
- growth:<device> declined at <number> (<YYYY-MM-DD>): <reason>
```

Installed measures stay silent. Declined ones return at twice the count. Update minutes after substantial changes. Delete the line when retiring the measure.
