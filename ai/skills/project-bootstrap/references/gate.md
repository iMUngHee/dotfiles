# Gate

Pre-push and existing CI call one gate. Local hooks are bypassable. Server enforcement depends on CI and repository settings.

Keep existing commands and implementation. Add missing tiers or checks natively. Adapt hooks to that gate. Small projects may use one test command in both tiers.

For a new gate needing registration, ratchets or pass records use the [driver](../assets/check.sh) and [hook](../assets/pre-push) together. Keep custom checks in the project's check-config.sh.

## Contract

Consult the [bundled contract](../assets/check-contract.md) for the feature in use. The hook requires a full pass on the default branch and fast elsewhere. Inspect hook settings before enabling per clone. For defaults other than `main` or `master` run `git remote set-head origin --auto` in each clone.

## Replacing a protection

Compare scope, exceptions and prevented failure even on renames. If feasible run the old check on the checkout and a realistic violation. Test its replacement on that violation and a valid neighbor. Import and resolved graph checks can differ. Keep controls until coverage is clear. A moved rule or a new command must still reach the same tests.

Recover missing promises from code, tests, releases and owner decisions. Record gaps and owners. Weigh consumers and migration costs before contract changes. Where a promise keeps breaking, name the test that keeps it in the project's own docs.

## Choosing mechanisms

Prefer native checks with baselines or exceptions. Otherwise use [banned patterns](../assets/check-contract.md#banned-patterns) for precise lines, [layer debt](architecture.md#the-dependency-policy) for edges or [audit probes](../assets/check-contract.md#audit-record) for semantic or multi-file conditions.

Enforce adopted rules once proven on reproduced violations. Extras need a gap found in commits, issues or review and maintainer approval. Before enabling unproven checks, replay recent work without blocking and measure false positives automatically.

## Repository checks

Choose precise, affordable checks. Name the gap for custom logic in the hint or rule. Test promised CLI and schema compatibility. Allow unrelated changes.

Use these only for adopted contracts or approved fixes to observed gaps.

- Ban plan and scratch references in comments and test messages.
- Compare public names with relied-on inventories and versions and changelogs with their owner.
- Check generated files read-only or regenerate elsewhere and compare.
- Fail retry-only passes in either tier.
- Audit dependencies in full. Require ID, date and reason for ignores. Prove omissions fail.

Keep regressions for custom logic at risk of false positives or misses. Reuse tool coverage for thin wrappers.

## Turning a correction into a check

Follow the [correction loop](maintenance.md#the-correction-loop) for recurring or costly errors. Prefer one supported path, then a native ban with a fix or `banned-patterns.tsv` on the real case. Baseline gradual removal. Set a deadline only with a supported migration and reason. Tag enforcement or keep evidence with an unchecked judgment.
