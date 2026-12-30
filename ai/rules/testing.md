# Test Discipline

## Test Awareness

In a test-enabled project, if your response adds or modifies a function/class but does not include test code, append:
`⚠️ test framework detected but no tests written for this change.`

## TDD Discipline

When 대협 or the active plan asks for TDD: **No production code without a failing test first.** No exceptions.

Follow strict RED-GREEN-REFACTOR: write failing test → run and watch fail → simplest passing code → run and watch pass → refactor while green → commit. Never skip running tests.
