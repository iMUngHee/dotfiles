---
name: feedback_rule_removal_backtrace
description: Before deleting a rule as unused or duplicated, backtrace it to tests, commits and plans — absence of transcript signal is not absence of reason.
metadata:
  type: feedback
---

Before removing any always-loaded rule, run three checks that transcript evidence cannot substitute for:

1. **Does a test assert this text?** `grep -rn "<a distinctive phrase from the rule>" ai/lib/*.test.mjs` — several rules are contract-tested by exact string match. The Stop hooks on both tools now run that suite when a matching path changes, but run the grep before deleting, not after the gate fails.
2. **Which commit added it?** `git log -S "<phrase>" -- <file>`, then read the message and what else that commit touched.
3. **Which plan created it?** Search `.agents/plans/` for the rule's keywords, then read that plan's Decisions and Risks. Plans stay on the machine that wrote them, so an empty search is no evidence when that folder starts later than the commit. A rule that looks redundant is often one leg of a deliberate multi-part contract.

**Why:** on 2026-07-31 an audit deleted the `Restored Context Authority` block from `ai/guardrails.md` because `claude/hooks/inject-context.sh` emits the same sentences verbatim. The duplication WAS the design — `8b72388` (2026-07-23) shipped it as hook injection + always-loaded rule + a 528-line acceptance harness + audit rows, because the hook reports per-turn state while the rule states the behavior and survives compaction independently. `ai/lib/session-routing-consumers.test.mjs` asserts the exact wording in `guardrails.md`. The deletion shipped in `aa14da8`, broke that test, and nothing caught it: at the time the Stop hook ran no test suite (it has since been wired to run them), and the pre-commit agent reads the diff without executing tests.

**How to apply:** "no transcript signal in N weeks" justifies deletion only after these checks turn up no reason to keep the rule. When a rule survives because of a plan, copy the one-line reason into the rule itself — the next audit sees only the text, not the plan.
