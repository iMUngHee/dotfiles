# Maintenance after bootstrap

After bootstrap the repository maintains its own floor. Write the loop below and the four responsibilities, in the repository's own commands and nouns, into CONVENTIONS (rules) and the contributor guidance (commands); a generated entry point links them. Create a lessons file at its first entry; a project skill is a map proposal ([below](#project-skills)).

## The correction loop

Seed all four items into the unconditional guidance, naming the actual place where corrections are recorded; a repository without an issue tracker or review log gets the lessons file at its first entry, and the guidance says so. In a tagged document, `.ai/rules` or CONVENTIONS, each item ends with its tag ([rule tags](../assets/check-contract.md#rule-tags)); elsewhere say in words what enforces it.

- When a change is corrected for a mistake, remove the mistake at the first level that holds: structure, an API or a type, then a lint or a ban whose message names the alternative, then a test; prose last. Before relying on a new check, show it failing on the real mistake and passing the closest legitimate change.
- Existing code is evidence, not precedent: new code follows the adopted rules, and old violations stay in the ratchet until the code around them changes.
- Record a correction the gate cannot catch yet where the repository keeps review findings (an issue, a review log, or a lessons file created with its first entry), a revert included: what went wrong, the reason given, the evidence, and what would enforce it. On its second occurrence turn it into a check or a rule and remove the entry in the same change.
- Remove a rule, check, lesson or document once the mistake it guards against has become impossible or the code it describes is gone.

## Responsibilities

- **Review changes.** Follow the change through its code owner and public contract. Check new dependency edges, duplicated decisions, abstractions and changes in cost at actual callers. Run the repository gate. Review the mechanism that protects each consequential decision. Another reader gets the commit range, the request and the rules, without the author's explanation; [growth](growth.md#review) says when one becomes the rule.
- **Keep rules and documentation current.** Name the editable policy, its enforcing check and any command that syncs generated guidance. When a restriction gains an exception, update its owners and run the gate with two changes: the newly allowed case must pass, and the closest case still covered must fail with its repair hint. Retire obsolete checks and tags with their rule. Update the owning document in the same change: a change to a component's ownership, a boundary, a flow or an external contract updates ARCHITECTURE, with a new boundary's supported route and its dependency-policy entry where one applies, since a new boundary is also a new rule that CONVENTIONS tags with its check or audit row; a reversed decision records its successor and reason; and a new or retired rule updates its owning rule document, CONVENTIONS or a scoped rule file, a new rule arriving with its tag and, where a machine can decide it, a proved check. Any recorded reason for adopting, excluding or leaving a rule unchecked that the change makes untrue is corrected in it too.
- **Garden.** Repair the example contributors keep copying when a small compatible change removes a recurring mistake, lower an applicable baseline as code is fixed, and keep the evidence and its scope for the next maintainer. When an open decision in ARCHITECTURE is resolved, record the outcome and its reason in Decisions or in the check that carries it, and remove the entry in the same change.
- **Grow with the signals.** When a plan starts and when it closes, look at how fast the default branch moves, how many branches are in progress, how much code arrives in a day, which supported systems no check runs on and which file keeps being fixed. Past a threshold in [growth](growth.md), propose the one next device with its number. Write the thresholds into the guidance, for contributors who do not have that page, and keep the devices and refusals in Decisions.

## Questions every harness piece must answer

What goes wrong without it, could structure or an existing check cover that, and what is lost if it goes? A piece with no answer is a garden candidate.

## Project skills

A project skill is a map entry, not a default: propose one (a security review against named boundaries, a checklist for an inventory that must change together, a driver for a repeated user journey) only when a repeated procedure has a concrete check and benefits from an independent invocation. Once adopted it carries the project's prefix, works from the checkout alone, and a deployment or production-touching skill is invoked only on request.
