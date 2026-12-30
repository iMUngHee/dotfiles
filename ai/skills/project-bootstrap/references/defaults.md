# Maintenance defaults

Infer ordinary preferences from the checkout and summarize the setup in one sentence. If purpose is unclear, ask about intended use and defer stack-specific files until the maintainer answers. Official support establishes compatibility alone.

| Decision | Default | Ask when |
| --- | --- | --- |
| [Conventions](conventions.md) | Keep reasoned decisions and tools. Choose guidance for concrete failures. | Migration disrupts use. |
| Strictness | Enforce adopted machine-decidable rules on new code. Ratchet measurable existing violations of adopted rules, explain exceptions and leave judgment to review. | A legitimate use or public contract would change. |
| Gate | Retain the entry point or use `scripts/check.sh` with fast/full tiers, local pre-push and existing CI. Propose new CI on [growth](growth.md) signals. | CI creation is requested or full checks need special hardware or authentication. |
| Compatibility | Find actual consumers of commands, settings, formats, results and interactions. Preserve observable behavior. | Correctness depends on missing acceptance criteria. |
| [Verification](verification.md) | Use the cheapest relevant working command. Add behavior checks only for a named contract with an evidence gap. Propose stronger methods for risks ordinary tests miss. Name changed behavior, trigger and observation. Separate proposals from active checks. | Cost, devices or uncertain scientific thresholds need a decision. |
| [Guidance](harness.md) | One editable source, minimal loaders, both required documents and maintenance commands and reasons in contributor guidance. | Human-owned instructions conflict with migration. |
| Versioning | Trace published contracts to consumers and version owners. Preserve release units, bumps, tags and changelogs. For first release choose version and signals by consumer need. Defer automation until a release target exists. | Release units or compatibility promises are unclear. |
