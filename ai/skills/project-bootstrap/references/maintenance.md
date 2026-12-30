# Maintenance after bootstrap

Write the loop and responsibilities in local terms. Put rules in CONVENTIONS and commands in contributor guidance. Link both from generated entry points.

## The correction loop

Include all four unconditionally. [Tag](../assets/check-contract.md#rule-tags) each in CONVENTIONS or `.ai/rules`. Elsewhere describe enforcement.

- Fix mistakes through structure, API or type first, then lint or ban naming the alternative, then test, then prose. Before relying on a new check, run it on the actual mistake and the closest valid change. Confirm only the mistake fails.
- Apply adopted rules to new code. Keep old violations in the ratchet until touching surrounding code.
- Name where to log corrections the gate misses, including reverts (issue, review log or lessons file created on first use). Record mistake, reason, evidence and possible enforcement. On the second occurrence replace the entry with a check or rule in the same change.
- Remove rules, checks, lessons and documents when the mistake becomes impossible or the code disappears.

## Responsibilities

**Review.** Trace owner and public contract. Check new edges, duplicate decisions, abstractions, costs at callers and protections for key decisions. Run the gate. Give [independent readers](growth.md#review) only commit range, request and rules.

**Maintain.** Name policy sources, checks and sync commands. Keep the following updates in the same change.

- Update ARCHITECTURE for ownership, boundary, flow or external contract changes. Add routes and applicable dependency entries for new boundaries. Tag their rules in CONVENTIONS with the check or audit row.
- Record successors and reasons for reversed decisions. Correct stale adoption, exclusion and review reasons. Update owning rule files with tags and proved checks for decidable rules. Retire associated checks and tags with rules.
- When adding an exception update the policy and its checks. Run the gate on both changes. Confirm the new exception passes and the nearest remaining violation fails with its repair hint.

**Garden.** Fix copied examples when small compatible edits prevent recurrence. Lower baselines with fixes. Retain evidence and scope. Move resolved choices and reasons from open decisions to Decisions or the enforcing check immediately.

**Growth.** At plan start and close check [growth](growth.md). Copy thresholds into local guidance. Propose one qualifying measure with its number. Record installations and refusals in Decisions.

## Questions every harness piece must answer

Consider removal unless you know the prevented failure, whether structure or existing checks suffice and what removal costs.

## Project skills

Propose only repeated procedures with a concrete check that benefit from independent invocation. Adopted skills use the project prefix and work from checkout alone. Invoke skills that deploy or touch production only on request.
