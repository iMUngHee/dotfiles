# Maintenance after bootstrap

Write the loop and responsibilities in local terms. Put rules in CONVENTIONS and commands in contributor guidance. Link both from generated entry points.

## The correction loop

Include all four unconditionally. [Tag](../assets/check-contract.md#rule-tags) each in CONVENTIONS or `.ai/rules`. Elsewhere describe enforcement.

- Fix mistakes through structure, API or type first, then lint or ban naming the alternative, then test, then prose. Before relying on a new check, run it on the actual mistake and the closest valid change. Confirm only the mistake fails.
- Apply adopted rules to new code. Keep old violations in the ratchet until touching surrounding code.
- Name where to log corrections the gate misses, including reverts (issue, review log or lessons file created on first use). Record mistake, reason, evidence and possible enforcement. On the second occurrence replace the entry with a check or rule in the same change.
- Remove rules, checks, lessons and documents when the mistake becomes impossible or the code disappears.

## Responsibilities

**Review.** Trace owner and public contract. Check new edges, duplicate decisions, abstractions, caller costs and safeguards. Run the gate. Use the [independent review prompt](growth.md#review).

**Maintain.** Name policy sources, checks and sync commands. Update together.

- Record ownership, boundary, flow and external contract changes in ARCHITECTURE. Add routes and dependencies for new boundaries. Tag their rules in CONVENTIONS with the check or audit row.
- Record what replaced a decision and why. Refresh adoption, exclusion and review reasons. Keep tags and proved checks with decidable rules and retire them together.
- Change policy and checks together for exceptions. Run the gate. The exception must pass and the nearest violation fail with a repair hint.

**Garden.** Fix copied examples when small compatible edits prevent recurrence. Lower baselines with fixes. Keep evidence and scope. Move settled choices and reasons immediately to Decisions or the enforcing check.

**Growth.** Follow [growth](growth.md). Keep only approved local thresholds and review dates in the project. For standalone use, link all guidance to one local table.

## Questions every harness piece must answer

Consider removal unless you know the prevented failure, whether structure or existing checks suffice and what removal costs.

## Project skills

Propose only repeated procedures with a concrete check that benefit from independent invocation. Adopted skills use the project prefix and work from checkout alone. Invoke skills that deploy or touch production only on request.
