# Stack strictness

Reuse existing configuration. [Schedule](verification.md) the smallest precise checks by cost and prerequisites. Verify each command and option against installed-version official docs, then local `--help` or manual, then pinned release docs. Omit guesses. Run each command and keep output showing enforcement.

Check the resolved workspace graph (package manager listing, `cargo metadata`, `go list -deps`). Fail forbidden production edges while allowing dev/test edges. Link [enforced policy](architecture.md#the-dependency-policy) from ARCHITECTURE.

Adopted rules determine native lint groups, including strict ones. Current violations determine rollout only. Enable now, ratchet or report deferred lint as incomplete.

| Capability | Example tier | Examples |
| --- | --- | --- |
| Read-only formatter | fast | `cargo fmt --check`, `prettier --check`, `files=$(gofmt -l .) && test -z "$files"` (require success and empty output), `ruff format --check` |
| Linter with warnings as errors | fast | `cargo clippy -- -D warnings`, `eslint --max-warnings 0`, `golangci-lint run`, `ruff check` |
| Reasoned suppression | fast | Rust `#[expect(lint, reason = "...")]`, ESLint `@eslint-community/eslint-comments/require-description`, `//nolint:name // reason` |
| Ban naming the alternative | fast | clippy `disallowed-methods`/`disallowed-types` with `reason`, ESLint `no-restricted-imports`/`no-restricted-syntax` with `message`, ruff `flake8-tidy-imports.banned-api` with `msg`, golangci `forbidigo`/`depguard` |
| Strict type checking | fast | `tsc --noEmit` with `strict`, `pyright --project <config>` with `"typeCheckingMode": "strict"` in the config, `mypy --strict` |
| Import boundaries between layers | fast | dependency-cruiser, eslint-plugin-boundaries, import-linter, `go list -deps`, `cargo metadata` |
| Unit tests that fail on flakes | fast | `cargo nextest run --flaky-result fail` when supported, otherwise `cargo nextest run --retries 0`. For Vitest use `--retry 0`. |
| Test isolation and cache control | fast | nextest runs each test in a separate process. `go test -count=1 ./...` disables test result caching. Tests in the same Go package can share a process. |
| Integration and doc tests | full | the stack's runner |
| Dead code and unused dependencies | full | cargo-machete, knip, `deadcode`, vulture |
| Advisories, licenses and justified ignores | full | cargo-deny, `npm audit` with a checked ignore file, govulncheck, pip-audit |

Without native support use [banned patterns](../assets/check-contract.md#banned-patterns) only for precise lines. Run the closest legitimate look-alike through the real gate and confirm it passes (e.g. local imports under a third-party ban). Otherwise use semantic checks or, for judgment, review. Baseline adopted rules only. Avoid bulk suppression and unrelated fixes.
