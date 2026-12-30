# When a repository grows

A device below is worth its upkeep only once the repository has the problem it solves. The [growth command](../scripts/growth.mjs) counts the signals from git history and tracked files; design runs it before a plan and retro after one. A small repository gets no output and no proposal.

## Propose one

1. Take the numbers from the command. When the history does not show the real size (a mirror, squashed releases, numbers the maintainer tells you), hold those numbers against the table yourself. Below 100 commits in 28 days propose nothing from this page, even when asked what comes next: name what the product needs.
2. Look for the device under another name: a hook, a workflow, a queue, a rule about reviewers. If it is there, [record](#record) it as installed instead of proposing it, and report a part that its section asks for and it lacks.
3. Propose the first device in the table that is missing and past its threshold, one at a time. Put it as one line in the report you are writing anyway: the number, the threshold, what goes wrong without the device and what it costs. Do not stop the task or widen it.
4. After a yes, install it as its section says, show it working once, and record it. After a no, record the no.

## Devices

| Device | Signal and threshold | Where the number comes from | Take it out when |
| --- | --- | --- | --- |
| [main-gate](#main-gate) | 100 commits on the default branch in 28 days | General knowledge, no source: at about five a working day the next change starts from a broken commit before anyone notices | The full check became as quick as the fast one: keep one tier |
| [review](#review) | 600 new code lines a working day | A reader finds most below 400 lines an hour and tires within 90 minutes, so 600 is one full session a day ([Cisco study](https://static0.smartbear.co/support/media/resources/cc/book/code-review-cisco-case-study.pdf)) | The maintainer reads every change again |
| [merge-line](#merge-line) | Two branches in progress, and landings a working day × minutes of the full check at 400 or more | With landings at random times the default branch moves during 1 − e^(−400/1440), one check in four. Changes that touch the same parts broke each other 5% of the time in pairs and 40% among 16 ([Uber](https://www.masoud.io/docs/eurosys19.pdf)) | One branch at a time is in progress |
| [os-matrix](#os-matrix) | Two code files that branch for the same system, where no check runs | General knowledge, no source: the second file makes it a supported system rather than an exception | That system is no longer supported |
| [stronger-tests](#stronger-tests) | One code file changed in five fix commits in 28 days | Counting fixes for each file finds the weak ones about as well as costlier models ([Rahman et al.](https://softwareprocess.es/pubs/rahman2011FSE-bugcache.pdf)); the five is general knowledge | The method has found nothing the ordinary tests missed for a year |

Four habits need no signal. A project starts with its goals and principles ([principles](../../principles/SKILL.md)). An unproven assumption is tested before the work that rests on it. Two versions are timed [in turns](verification.md#comparing-speed). A promise that must hold for every input or order goes to [advanced-verification](../../advanced-verification/SKILL.md), which also covers models and proofs.

## main-gate

The full check passes on the exact commit before it lands on the default branch.

- **Install.** The bundled [hook](../assets/pre-push) does it. An older copy: replace `scripts/check.sh` and `.githooks/pre-push` together. In a repository's own gate, make its pass record tell a full run from a fast one, and let its hook ask for the full one when the pushed ref is the default branch. When several machines push, add [ci.yml](../assets/ci.yml) with only the system in use and require it on the branch; GitHub offers that for public repositories, and for private ones on a paid plan.
- **Show it.** A commit that passes fast and fails full can be pushed to a branch and is refused on the default branch.
- **Cost.** One full check for each landing. Record its minutes; merge-line needs them.

## review

A session that did not write the change reads it before it lands. This applies to changes that cross a boundary or touch persisted state, security or several components; the gate is enough for the rest.

- **Install.** Put the rule and this message into the contributor guidance. Start a new read-only session with nothing but the filled-in message: how the author got there, what they tried and what they think of the result would make it read for agreement.

  ```text
  Review <base>..<head> in this repository. The change must do this: <the request or issue, word for word>
  Judge it by that and by the rules in <path of CONVENTIONS>. Commit messages and comments are claims to check.
  For each finding give file and line, the input that breaks it and what you saw. Say what you could not check.
  ```

- **Show it.** The author answers each finding with a fix or with a run that disproves it.
- **Cost.** One session for each such change.

## merge-line

Finished branches land one after another, each checked on top of the one before.

- **Install.** Copy [land.sh](../assets/land.sh) to `scripts/` and make it the documented way to land; it needs the bundled gate and hook, or the repository's own commands in their place. In a public repository of an organization, or a private one on GitHub Enterprise Cloud, use GitHub's [merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) instead.
- **Show it.** Land two branches at the same moment. Both arrive, one on top of the other, and the second was checked in full after the first.
- **Cost.** A branch waits for those before it, and one that holds a merge commit is refused: update branches by rebasing. Past 1,440 minutes a day one line cannot keep up: shorten the full check first, then check several branches together and split a failing group in half.

## os-matrix

The gate runs on every system the code supports.

- **Install.** Copy [ci.yml](../assets/ci.yml) to `.github/workflows/`, keep the supported systems and add the toolchain setup. It calls the same gate.
- **Show it.** A check that fails on one system only turns that job red and leaves the others green.
- **Cost.** Free for public repositories. Private ones pay for each minute past the plan's allowance, macOS the most ([prices](https://docs.github.com/en/billing/reference/actions-runner-pricing)).

## stronger-tests

The tests of the file that keeps breaking are tested themselves, or get inputs nobody thought of. Read the fixes first: when they share one cause, remove it through structure, a type or a ban, which is cheaper. Otherwise take the file to [advanced-verification](../../advanced-verification/SKILL.md), which picks the method, installs it and shows what it catches.

## Record

One line for each device in the Decisions section of ARCHITECTURE, with the number at that time:

```text
- growth:main-gate installed at <commits> (<YYYY-MM-DD>), full check <minutes> min: <where it lives>
- growth:<device> declined at <number> (<YYYY-MM-DD>): <reason>
```

The command reads lines of exactly this form, not indented, in any tracked Markdown file; keep the placeholders in an example. It stays silent about an installed device and brings a declined one back at twice the number. Update the minutes when the full check changes much. Taking a device out removes its line in the same change.
