---
name: project-bootstrap
description: "Set up or realign a repository's architecture, conventions and quality gate, or decide what it needs as it grows. Skip feature work and lint changes."
disable-model-invocation: false
---

# Project bootstrap

For growth questions read only [growth](references/growth.md). For discussion propose a setup. Install once at creation, adoption or realignment. The checkout must work without this skill or personal settings. Publishing is separate.

## Two outputs

- **Floor.** Short `ARCHITECTURE.md` and `CONVENTIONS.md` at the root or under `docs/` per local practice, code that protects the design, one gate and a correction loop. Designate existing documents that qualify. Add [other guidance](references/harness.md) only for a named failure existing documents cannot cover.
- **Customization map.** In ARCHITECTURE's open decisions and the report, keep only choices that change the next action. Give evidence (command and output or code location), [possible mechanisms](references/gate.md#choosing-mechanisms) and a proposal. Remove settled entries. An empty map is fine.

If a choice affects installation and an authorized maintainer is reachable, ask and wait for their decision before making that change. Otherwise install only what approved policy and project evidence settle. Map the rest.

## Where a decision goes

Use the first that works. Passing tests alone miss split ownership and hidden costs.

1. An owner, API, type or layout that prevents the mistake.
2. Compiler, native lint, precise boundary or ban check with a repair hint, or a shrinking baseline.
3. A test or measurement for runtime behavior.
4. A short reasoned rule for review.

## Steps

1. Read purpose, design, research, contributor guidance and public interfaces. Establish missing [goals and principles](../principles/SKILL.md), starting with goals and adding principles as maintainers decide. Identify maintained languages and targets from manifests and source. Trace a representative change (first intended change if empty). Also trace uncovered boundaries for extension paths, bypasses and safeguards. Locate persisted state, security and isolation boundaries, resource lifetimes and costly paths.
2. Define [architecture](references/architecture.md). Mark new designs provisional. Otherwise separate current code, target and debt. Map unresolved structural choices.
3. Define [conventions](references/conventions.md) using [project defaults](references/defaults.md). Trace each consequential standard to a reason or guide section, or mark it unsourced. Match each language **and target** to checks or review. Flag gaps.
4. Trace extensions through owners, APIs and types. Close credible shortcuts with small compatible changes. Keep a sound example, map costly migrations and reconcile ARCHITECTURE with the resulting tree.
5. Install or reuse the [gate](references/gate.md). Connect existing CI and enable this clone's pre-push hook. Use [native checks](references/stacks.md) and fill gaps with precise scripts. Ratchet measurable existing violations of adopted rules only. Isolate pre-existing failures only if both tiers retain all intended coverage. Add [behavior evidence](references/verification.md) only for a named gap.
6. [Prove](#proof-before-reporting) adopted machine-decidable rules. Until proved or changed by an authorized maintainer, map them as incomplete and keep the floor open. Map unbound debt, unchecked rules and boundaries, checks awaiting incidents and risks beyond tests.
7. Link both documents from the entry point. Give contributors all four [maintenance steps](references/maintenance.md) and how to retire settled entries. [Record growth measures](references/growth.md#record). Omit personal addresses, home paths, machine details and global assistant rules.

## Proof before reporting

- Run fast and full before planting fixtures and after removing them. Both must pass at handover.
- For step 6 and every new check or audit probe, verify a realistic violation fails with its name and repair hint and the nearest valid change passes. Remove both from production paths. Keep custom regression pairs including evasive spelling. Store [ban pairs](assets/check-contract.md#banned-patterns) on the row.
- Rerun builders and generators and their `--check`. Confirm idempotence and inspect the diff and untracked files. Keep the repository's own guidance, scripts and checks small relative to the product.
- From checkout alone try setup, hook, both documents, gate, extension and boundary review as a new contributor. Trace corrections and recurrence. Check that debt only shrinks and exceptions explain entry and retirement.
- Compare report and docs for one installed protection, incomplete requirement and open choice where present.

Report **Floor** and **Map** separately. Include document paths, guides, structural guarantees, checks per tier, review judgments, hook status, ratchet and audit counts, prior failures and isolation, and line counts for product, authored harness and bundled assets. Mark pending work incomplete. List unrun checks, commands to finish and recorded open decisions. Flag questions asked.
