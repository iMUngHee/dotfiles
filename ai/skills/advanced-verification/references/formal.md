# Formal verification after approval

## Formal verification candidates

For costly gaps, rank missing guarantees by harm and explain why tests miss them. Prefer the first method that fits.

1. A verifier on the code itself.
2. A model for a design question tests cannot answer. TLC asks what holds on every path. Use CTL for what must remain possible on some path, probabilistic checking for frequency.
3. A model proof of one function. Without a differential test linking it to the code, property tests on the implementation usually offer more.

A proof covers only its model or bound. Verify integrated behavior at runtime.

## Installing a formal check

Install only after the maintainer agrees. The TLA+ and Lean workflows below are examples. For direct code checks, pin tools in the stack's toolchain files, run harnesses in step 2, skip 3 and break only code in 4.

1. **Pin a one-command setup.** For TLA+ use `mise install` with this `.mise.toml`. Enable `mise.lock` to reproduce the Java patch version.

   ```toml
   [tools]
   java = "temurin-25"
   "http:tla2tools" = { version = "1.7.4", url = "https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar", checksum = "sha256:936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88" }
   ```

   List elan as a prerequisite for this Lean workflow. Pin the exact release in the Lake project's `spec/lean/lean-toolchain` (e.g. `leanprover/lean4:v4.36.0`). Start with core's list, arithmetic and permutation lemmas to avoid Mathlib's build and storage cost.
2. **Run directly from one script.** For example, `scripts/model-check.sh <Spec>` runs `mise exec -- java -cp "$(mise where http:tla2tools)/tla2tools.jar" tlc2.TLC -workers auto -metadir "$(mktemp -d)" -config spec/<Spec>.cfg spec/<Spec>.tla`. Keep temporary output outside the tree and remove it on exit. An invariant violation prints a counterexample and exits nonzero.

   For Lean, every run in `spec/lean` must `lake build` then `#print axioms <theorem>` for every protected theorem. Fail on missing theorems, unverifiable dependencies, `sorryAx` or axioms outside the explicit project allowlist. Insert a temporary `sorry`, confirm failure and restore.
3. **Check correspondence.** State assumptions and bounds in the header. Use project terms, point each model part at code and make only indivisible operations atomic. Before trusting a property, replay existing code tests as Lean `#guard` cases or TLA+ configurations fixing inputs and asserting results as invariants. These are spot checks. Where executable, compare on identical generated inputs or check runtime traces against the spec.
4. **Demonstrate value.** Mirror a code break existing tests miss in the model. Confirm failure or report the lack of demonstrated extra coverage.
5. **Register with the gate.** For the bundled [formal record](../../project-bootstrap/assets/check-contract.md#formal-verification-record), use `scripts/check-data/formal.tsv`. Supply a unique name, command including Lean axiom checks, globs for code, proof, configuration and runner, `pending`, tier (`full` if affordable per merge, else `manual`) and one-sentence property. Commit inputs, run `scripts/check.sh --sync-formal NAME`, commit the record.
6. **Hand over.** Copy the maintenance procedure below into the development guide. Put these rules in unconditional guidance with actual names, record and commands. In a new split layout use `.ai/rules/formal.md`. The bundled checker scans `.ai/rules/*.md` and registered `rule_files` only. Copy rules unindented. Tag review decisions with reasons.

   - Record covered paths and a verified ancestor of HEAD with no drift. [check: formal drift]
   - Run `scripts/check.sh --sync-formal NAME` only after reviewing covered changes against the model. [unchecked: review the rerun and model correspondence]
   - Replay counterexamples on code. Never weaken a property to pass. [unchecked: judged by replaying the counterexample]

Offer installed `/statechart` for the shortest TLA+ violation path. Compatible builds with Lean support (currently `v4.34.1`) can show lemma dependencies, proof trees and failures. Keep the project pin. Explain native tool output in the guide.

## Bringing a formal check back in step

For `formal drift` or a failure after changes, report each check as **in sync** (modeled behavior unchanged), **updated** (revised model fits and passes), **bug** (matching code violates the property) or **blocked** (give diagnostic). Updating can reveal a bug.

1. Run unchanged. A pass covers only the old description. Distinguish missing tools from build failures. Repair setup or harness for the current API while preserving the original input domain. Rerun. Until it runs, mark blocked.
2. Review every covered change since `synced`. Widen `covers` for moved, renamed or split code and new writers of protected state.
3. Classify changes as irrelevant, drift, intentional promise change or possible violation.
4. Update the model from code. Change the property only for an intentional change. Record old and new wording and cite a doc comment, test, changelog or commit. Keep bounds or explain reductions.
5. Rerun. After a pass, break the guarded behavior and confirm failure. Replay counterexamples against code. Fix impossible model steps. For a real bug report the introducing commit, steps in code terms and harm in one sentence.
6. Bugs and blocked checks keep the last verified revision. Only for **in sync** or **updated**, commit inputs, run `scripts/check.sh --sync-formal NAME` or its equivalent, commit the record and rerun fast.
