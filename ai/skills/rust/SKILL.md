---
name: rust
description: "Write, review, or port Rust with the compiler as the feedback loop: clippy, nextest and cargo-mutants checks, dependency APIs at the exact locked version, and Microsoft's Pragmatic Rust Guidelines by rule ID. Skip non-Rust work and questions that need no code."
argument-hint: "[Rust task, crate, or file]"
allowed-tools: Bash, Read, Grep, Glob
disable-model-invocation: false
---

Rust work for: $ARGUMENTS

## Feedback loop

Run these from the crate root, or in a workspace from the workspace root with `--workspace` on every command below: from a member's directory cargo covers that member alone, and from the root without the flag only `default-members`. Run them in order. During implementation, fix findings before moving on. During review, report findings and leave the files and index unchanged. No hook runs any of them for you — the hooks only format — so this loop is the check.

1. `cargo clippy --all-targets --message-format short` — errors first, then warnings; treat a warning as work unless the project allows it.
2. When `cargo nextest --version` succeeds, run `cargo nextest run` and separately run `cargo test --doc` even if nextest exits 4. Report exit 4 as zero selected nextest cases, check filters and assess mutation coverage separately. Keep `--no-tests=pass` out of this test run. Without nextest, run `cargo test` for both suites.
3. Before calling a logic change done, check that the tests would notice it breaking:

   ```bash
   d="$(mktemp -d)"
   # <start> = the commit this work began from. The explicit prefixes override a
   # diff.mnemonicPrefix or diff.noprefix config, whose paths cargo-mutants cannot match.
   git diff --no-ext-diff --src-prefix=a/ --dst-prefix=b/ <start> -- '*.rs' > "$d/change.diff"
   cargo mutants --in-diff "$d/change.diff" --output "$d"
   ```

   `git diff` leaves out a file git does not track yet: `git add -N <file>` adds an intent-to-add entry to the index. Use it for new `.rs` files only during implementation with permission to change the index. Otherwise report the gap. Add `--test-tool=nextest` when nextest is installed; only for a mutation baseline experiment with zero selected nextest cases, add `-- --no-tests=pass` to let the unmutated baseline run. Report the resulting `MISSED` mutants as uncovered by that selection. `No mutants to filter`, or zero mutants tested, means nothing was checked — look at the diff before reading it as a pass. Exit status 2 means some mutants were missed, not that the tool failed. A `MISSED` mutant is a test gap. During implementation, add an assertion that fails on that mutation. Do not write a test that restates the implementation to kill it — skip a truly equivalent mutant and say why (M-TAUTOLOGICAL-TESTS). `#[mutants::skip]` compiles only with the `mutants` crate as a dependency (`cargo add mutants`), and `#[cfg_attr(test, mutants::skip)]` still breaks `cargo test` without it; in a crate that does not depend on it, list the mutant in `.cargo/mutants.toml` instead (`exclude_re = ["replace foo -> i32"]`, matched against `cargo mutants --list`). Skip this step for docs, formatting, and pure renames.

Tests are the oracle. Never change an existing test's expectation to make it pass unless the task changes that behaviour, and say so when it does.

Lint policy belongs to the project: `[workspace.lints]` (or `[lints]`) in Cargo.toml, with item-level exceptions as `#[expect(lint, reason = "...")]`, not `#[allow]` — except in generated code and macro output, where the rule keeps `#[allow]` (M-LINT-OVERRIDE-EXPECT). For a new project, start from the lint set in M-STATIC-VERIFICATION.

## Dependency APIs: the locked version, not memory

- Which version is in use: `cargo tree -i <crate>`. Its source: `cargo metadata --format-version 1 | jq -r '.packages[] | select(.name == "<crate>") | "\(.version) \(.manifest_path)"'` — read the crate under that directory. Prefer these to reading the lockfile: they also name the source directory to read.
- With an LSP tool available, hover and go-to-definition on the symbol (rust-analyzer) give the same version's docs and signature.
- A crate that is not a dependency yet: `cargo info <crate>` for the current version and features, then that version's page on docs.rs.

## Style references

Read the rules that bear on the task, not the whole set; fetch when needed. Precedence: the project's own conventions, then these. Cite the rule ID when one drives a change.

- Rust API Guidelines — the Rust library team's API design rules, `C-` IDs: checklist https://rust-lang.github.io/api-guidelines/checklist.html, each ID linked to its rule.
- Microsoft's Pragmatic Rust Guidelines — broader than API design (panics, `unsafe`, apps, performance, AI-written code), `M-` IDs: checklist https://microsoft.github.io/rust-guidelines/guidelines/checklist/; a rule lives at `https://microsoft.github.io/rust-guidelines/guidelines/<topic>/#M-<ID>`.

  | Task | Microsoft topics |
  | --- | --- |
  | Any change | `universal`, `ai` |
  | Library API: types, traits, constructors, errors | `libs/ux`, `libs/interop`, `libs/resilience` (with the API Guidelines) |
  | Crate layout, features, `-sys` crates, workspaces, MSRV, edition | `libs/building`, `project` |
  | Panics, `unsafe`, soundness | `correctness` |
  | Application binaries: error handling, allocator, target CPU | `apps` |
  | Throughput, allocation, hashing, async yield points | `performance` |
  | Doc comments and module docs | `docs` |
  | FFI | `ffi` |
  | Macros | `macros` |

- The Rust Style Guide — the default formatting style, which rustfmt implements, so the formatter covers it: https://doc.rust-lang.org/stable/style-guide/
