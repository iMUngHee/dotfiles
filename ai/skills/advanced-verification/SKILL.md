---
name: advanced-verification
description: "Investigate surviving mutants, fuzz failures or proof drift. Choose or repair property-based tests, fuzzing, differential or mutation tests, model checks and proofs when ordinary tests miss a risk."
disable-model-invocation: false
---

# Advanced verification

A method earns its place by catching a break that the code's structure, its static checks and its existing tests let through, at a cost the repository will keep paying. Start from the risk, never from the method.

## When a check already exists

Read the repository's verification commands and run the smallest affected case first. Keep the existing toolchain. Stop here once the check covers the promise again.

- **A mutant survived.** Reproduce it with the same test selection. Identify one observable difference between the original and the mutant. If there is one, add a test that passes on the original and fails on that mutant, then rerun the affected selection. Report equivalent changes separately from untested behavior and from runs that never built or timed out.
- **A generated case failed.** Replay the seed or saved input. Minimize it while preserving the failing property and its preconditions. Keep the case in the regression suite and rerun it before and after the fix. If the generator violated the contract, repair it and show that the relevant inputs still run.
- **A model, proof or covered path changed.** Follow [formal check maintenance](references/formal.md#bringing-a-formal-check-back-in-step). For a standalone check use its documented command and last verified revision. If the revision is unknown, report that gap.

Report the command, affected scope, failing case, outcome and remaining uncertainty. If the existing method cannot express the missing guarantee, continue below.

## When choosing a method

1. **Name the promise and the gap.** State the observable promise, the harm if it breaks, and why structure, static checks and the current suite miss it. If a type, an API change or a cheaper test closes the gap, do that instead and stop.
2. **Pick the method that answers the question.**

   | Risk | Question | Method |
   | --- | --- | --- |
   | Pure logic with a large input space | Does the property hold for every input? | property-based tests (proptest, fast-check, Hypothesis) |
   | Parsers and decoders of untrusted input, unsafe or FFI code | Does a strange input crash it or corrupt memory? | coverage-guided fuzzing, with every crash input kept as a regression fixture |
   | Code with a reference implementation | Does it agree with the reference? | differential tests |
   | The tests themselves | Do they catch a broken implementation? | mutation testing, limited to the files a change touches |
   | Several actors, concurrency, distributed state | Does an invariant hold in every order of steps? | model checking of the design (TLA+, Quint) or of the code itself where the stack allows (loom for Rust threads, Stateright for Rust code written as its actors) |
   | Recovery and escape paths that must stay open | From every state, can the system still reach the state it needs? | branching-time model checking (CTL in nuXmv) |
   | Timeouts, retries, failure rates, latency budgets | How likely is a bad outcome, or how long does it take on average? | probabilistic model checking (PRISM, Storm) fed with measured distributions |
   | A core algorithm whose failure is costly | Is it correct for every case? | proof on the code where the stack has a verifier (Kani or Verus for Rust, Gobra for Go, Dafny for code written in it), otherwise a proof of a model (Lean, or Veil for state machines beyond a model checker's bound) tied to the code by a differential test |

   Rank candidates by the harm a break does. When the gap warrants a model or proof, propose it even if nobody asked for one. Give a concrete failure that could escape, the bound or assumption, and the cost of running and maintaining the check.
3. **Get the maintainer's decision** before adding anything that brings a toolchain, a model or a check that must stay in step with the code. Property-based tests and fuzz targets in the stack's own test tooling need only the usual review. After a no, record the number that reopens the question ([growth](../project-bootstrap/references/growth.md#record)).
4. **Install it so the repository owns it.** Pin the tool through the stack's toolchain files or one setup command, run it from the repository's gate or a documented command, and place it in the gate's fast or full tier by its measured cost. Keep mutation testing focused on the changed code and make expensive runs available on demand. Generate inputs valid enough to reach the risky state and check that the run actually exercises each property's preconditions. For a model or proof follow [formal](references/formal.md). For Lean, include the axiom check for every protected theorem in each gate run.
5. **Show what it adds.** In an isolated copy, reproduce a break the existing tests still pass and confirm the new method fails for the intended reason. If you cannot demonstrate added coverage, report that uncertainty before proposing adoption.
6. **Hand over the upkeep.** Write the command, its prerequisites, the property it protects, how to read a failure and how to bring it back in step into the repository's development guidance, so it can be maintained without this skill.

Report the promise, the method chosen and the ones rejected with why, the toolchain pin, the tier, the break it caught, and what it still cannot see; a proof covers its model or stated bound, and the integrated behavior still needs runtime verification.
