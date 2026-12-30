# Sourcing conventions

## Order of authority

1. Current maintainer directions and project rules, designs or ADRs with reasons.
2. Stated maintainer preferences.
3. Primary guides fetched and read for this setup.
4. Supported [stack defaults](defaults.md).

Practice breaks ties only. To override a guide, record the reason as a decision in the development guide. Enforce the target on new code and [ratchet](stacks.md) departures until cleared as code changes.

## Find the guides

Read for actual risks. Use the pinned language edition or framework major, otherwise the current publication. Search beyond these examples. Report unavailable guides and mark rules drawn from them unsourced.

- Language guides include Google style guides (Rust, Go, TypeScript, Python, Java, C++), Microsoft Pragmatic Rust Guidelines, Rust API Guidelines, Effective Go, Go Code Review Comments, TypeScript Handbook, PEP 8, Kotlin coding conventions and C++ Core Guidelines.
- Check framework rules (e.g. Rules of React), Google API Improvement Proposals, Microsoft REST API Guidelines, OWASP ASVS and Top 10, and CWE entries for input boundaries.
- For review and tests see Google Engineering Practices and *Software Engineering at Google*. For telemetry use OpenTelemetry semantic conventions. For UI check WCAG and platform guidelines.
- Consider Conventional Commits, Semantic Versioning, Keep a Changelog and Diátaxis.

## Turn them into rules

Prioritize architecture (owners, layers, dependencies), semantics (types, errors, contracts) and implementation costs (memory, concurrency, data structures, abstractions). Adopt idioms and style for consistency. Prefer native linters and formatters there.

For each consequential rule, identify the working but harmful change it rejects, a valid alternative, [where to enforce it](../SKILL.md#where-a-decision-goes) and [evidence](architecture.md#decisions-carried-by-code). For example M-HOTPATH can shape a handler API to avoid per-request copies, while borrowing versus cloning needs judgment. Record only necessary detail, including source (owning code, contract, decision or guide section/ID) and reason for rules, exclusions and overrides.

## Writing CONVENTIONS

Keep CONVENTIONS outside `.ai/rules/`. Start with local authority order, guide links and excluded sections. Order rules as above. Link the dependency policy and externally owned rules without restating them. Keep all other rules in CONVENTIONS. Use paragraphs or tables for everything except rules owned here.

Each owned rule is an unindented list item ending in one tag. Avoid nested lists and start fences at column zero.

- `[check: <name>]` names enforcement.
- `[unchecked: <reason>]` names review judgment or structural guarantee and proof location in more than one word.
- `[unchecked: incomplete — <remaining work>]` marks a decidable rule awaiting enforcement. Report it as incomplete.

Register via `rule_files` in `scripts/check-config.sh` ([grammar](../assets/check-contract.md#rule-tags)) or enforce the equivalent in the native gate. Prove an untagged rule fails and a tagged one passes.

Move unconditional rules intact from generated entry point sources into CONVENTIONS. Leave a link and rebuild. Preserve handwritten AGENTS.md bytes and append links only. Reference its rules in a linked paragraph, report undeclared enforcement as incomplete and map the move.
