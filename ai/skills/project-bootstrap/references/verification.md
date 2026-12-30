# Behavior evidence

Name the observable contract, harm and evidence gap. First rule out misuse by design or static checks. Reuse the cheapest working check. Preserve effective suites, crash corpora, formal records and local upkeep. A runner with zero applicable tests proves only startup. Avoid count or coverage goals.

## Choosing cases

Apply product standards to tests. Exercise public triggers and outcomes that survive refactors but fail on broken promises. Include relevant limits, failures and side effects, including first-use writes. Reproduce escaped bugs before fixing them.

## Scheduling a selected check

Time the check in the environment where contributors will run it. Quick checks can run before push. Keep working crash replay and bundled [formal drift](../assets/check-contract.md#formal-verification-record) in fast. Put minute-long runs in full where prerequisites exist. Document command, prerequisites, trigger, property and failure interpretation for manual access or special hardware.

## Beyond ordinary tests

Map residual risks with the promise, missing evidence and [reconsideration trigger](growth.md#stronger-tests). Maintainers decide on advanced testing and proofs. Use [advanced-verification](../../advanced-verification/SKILL.md) to choose or repair methods. Document recovery beside actual commands so the checkout suffices. Replay surviving mutants with the same selection for observable differences. For drift replay from the last verified revision against changes before updating.

## Comparing speed

Install benchmarks or profilers only for costly paths. Measure speed claims on representative workloads with matching builds, conditions and results. Alternate A, B, B, A to limit machine drift. Treat median differences below within-version spread as noise. Substitute commands for `./a` and `./b`.

```bash
TIMEFORMAT=%R
times=$(for round in 1 2 3 4 5; do for side in a b b a; do
  seconds=$({ time "./$side" >/dev/null 2>&1; } 2>&1) || { echo "./$side failed" >&2; exit 1; }
  echo "$side $seconds"
done; done) && sort -k1,1 -k2,2n <<<"$times" |
  awk '{ t[$1, ++n[$1]] = $2 } END { for (s in n) print s, "median", (t[s, n[s] / 2] + t[s, n[s] / 2 + 1]) / 2, "from", t[s, 1], "to", t[s, n[s]] }'
```

## Runtime verification

Exercise critical interactions through normal entry points and observe user-visible results. Use existing feature maps or drivers. Build a driver only for enough repeat use to justify upkeep.
