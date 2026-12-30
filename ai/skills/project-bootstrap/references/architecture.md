# Architecture

## What it holds

Cite the file, module or type behind each stable claim. Link design and decision records. Keep function details in code and scale the document to the project. Correct provisional designs in the change that disproves them.

| Section | Include |
| --- | --- |
| Components | Code owning each invariant, persisted state and resource |
| Layers | Rationale and link to allowed dependencies |
| Boundaries | Security, isolation, input parsing, who may release each resource and supported paths across each boundary |
| Extensions | A supported path and working example per component |
| Decisions | Easily undone choices and reasons. Split into a directory only when the section outgrows the document. |
| Current, target, debt | Actual structure, intended structure and gaps. Link applicable ratchets, layer debt and audit rows. |
| Open decisions | [Customization map](../SKILL.md#two-outputs), including unbound gaps with evidence for a next action |

## Decisions carried by code

Trace an entry point through implementation and callers for shortcuts, repeated decisions and multiplying costs.

- Follow feature edits, state and dependency direction to the module owning the invariant. Keep adapters and presentation at the edges. Use visibility or package boundaries so handlers cannot bypass a transaction.
- Trace construction, conversion, retry, rollback and consumer error handling. Parse at the boundary. Express valid states in narrow types or APIs and preserve actionable distinctions.
- Share decisions that change together. Keep independent choices separate. A wrapper needs a responsibility callers would otherwise carry.
- Check workload, frequency, input bounds, allocation, I/O and concurrency. Make affordable use natural. Borrow within lifetimes, copy for ownership transfer and isolate blocking work. Count via iteration but allow collection for reuse. Compare equivalent results under equal conditions before claiming speed.

Exercise a normal extension through a real or minimal caller. Show and report a nearby rejected change and accepted alternative via compiler, boundary check or behavior test. For review judgments show relevant callers, costs or responsibilities. If changing a core API, format or deployment contract outweighs local gains, preserve consumers and document the supported path and migration trigger.

## The dependency policy

Keep edges only in gate data. ARCHITECTURE explains and links it. CONVENTIONS links it and names the check.

- Use native configuration where available (dependency-cruiser, import-linter or checks over `cargo metadata` or `go list`).
- Otherwise for real boundaries install [check-layers.sh](../assets/check-layers.sh) in `scripts/`. Supply `scripts/check-data/layers.tsv` and a production dependency extractor per the [layer contract](../assets/check-contract.md#layer-policy).
- Without a boundary, omit both and explain “one component, no layer policy”.

Link shrinking debt for existing forbidden edges (native baseline or exceptions, otherwise `debt` rows). Never allow them by policy. Report deferred activation as incomplete. Link ARCHITECTURE from the [entry point](harness.md#agent-guidance-source-and-loaders), relative to repository root when generated.
