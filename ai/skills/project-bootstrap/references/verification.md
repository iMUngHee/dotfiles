# Behavior evidence

Name the observable contract, harm and evidence gap. Prefer prevention by design or static checks. Reuse the cheapest effective check. Keep working suites, crash corpora, formal records and local upkeep. Zero tests prove only startup. Avoid count or coverage goals.

## Choosing cases

Hold tests to product standards. Test public behavior across refactors, limits and failures. Cover side effects and first-use writes. After a new version writes data, verify the old one can read it on rollback. Reproduce bugs before fixing them.

## Scheduling a selected check

Time checks in contributors' environments. Quick checks can run before push. Keep crash replay and [formal drift](../assets/check-contract.md#formal-verification-record) in fast. Put minute-long runs in full where supported. For manual access or special hardware, document command, prerequisites, trigger, property and failure meaning.

## Beyond ordinary tests

Map residual risks, promises, missing evidence and [review triggers](growth.md#stronger-tests). Maintainers decide on advanced tests and proofs. Use [advanced-verification](../../advanced-verification/SKILL.md) to choose or repair methods. Keep recovery steps beside commands. Replay surviving mutants with the same selection for observable differences. For drift, replay from the last verified revision before updating.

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
