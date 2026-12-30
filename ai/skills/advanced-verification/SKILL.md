---
name: advanced-verification
description: "Investigate surviving mutants, fuzz failures or proof drift. Choose or repair property-based tests, fuzzing, differential or mutation tests, model checks and proofs when ordinary tests miss a risk."
disable-model-invocation: false
---

# Advanced verification

## When a check already exists

Use the repository's commands and tools. Run the smallest affected case first.

- **Surviving mutant.** Reproduce with the same test selection. For an observable difference, add a test that passes on the original and fails on the mutant. Rerun the selection. Separate equivalent changes, untested behavior, build failures and timeouts.
- **Generated failure.** Replay the seed or input. Minimize it without losing the failure or its preconditions. Keep it as a regression and run before and after the fix. If the generator broke the contract, fix it and show the relevant inputs still run.
- **Changed model, proof or covered path.** [Check for drift](references/formal.md#bringing-a-formal-check-back-in-step). For standalone checks use the documented command and last verified revision. Flag an unknown revision.

Report command, scope, case, result and uncertainty. Stop once coverage is restored. Continue if the method cannot express the guarantee.

## When choosing a method

1. Name the observable promise, the harm and what structure, static checks and tests miss. If a type, API change or cheaper test closes it, use that and stop.
2. Rank risks by harm. Choose a method the repository can sustain. Propose a warranted model or proof even unasked. Show a failure current checks could miss, bounds or assumptions, run cost and upkeep.

   | Question | Method |
   | --- | --- |
   | Pure logic over many inputs | Property tests with proptest, fast-check or Hypothesis |
   | Crashes or memory damage in untrusted parsers, decoders, unsafe code or FFI | Coverage-guided fuzzing. Keep each crash as a regression. |
   | Agreement with a reference | Differential tests |
   | Can broken code pass? | Mutation tests on changed files |
   | Invariants across actor, thread or distributed step orders | Check the design with TLA+ or Quint, or Rust code with loom (threads) or Stateright (its actors) |
   | Can every state still reach recovery or escape? | Branching-time checking with CTL in nuXmv |
   | Failure odds or mean latency under retries and timeouts | PRISM or Storm with measured distributions |
   | Algorithm whose failure is costly | Verify code with Kani or Verus (Rust), Gobra (Go) or Dafny. Otherwise tie a model proof to code by differential tests. Use Lean or, beyond state-machine bounds, Veil. |

3. Get the maintainer's decision before adding a toolchain, model or check requiring ongoing synchronization. Native property tests and fuzz targets need ordinary review. After refusal, [record the number for reconsideration](../project-bootstrap/references/growth.md#record).
4. Pin tools in stack files or one setup command. Use the repository gate or a documented command. Time checks to choose fast or full. Offer expensive runs on demand. Generate inputs valid enough to reach the risky state, including malformed payloads when testing error handling. Verify each property's preconditions occur. Follow [formal checks](references/formal.md) for models and proofs.
5. In an isolated copy, break code so existing tests pass and the new check fails for the intended reason. Disclose unproved gains before proposing adoption.
6. Document prerequisites, command, property, failure interpretation and upkeep in the development guide. Report the promise, choice, rejected methods and reasons, pin, tier, break caught and limits. State proof bounds and verify integration at runtime.
