---
name: korean-wording
description: "Write or review Korean UI copy, docs, comments, CLI text, commits, issues and PRs for terminology and meaning. Maintain the wording list. Skip PR structure and publishing."
argument-hint: "[file or text to review] | add <expression>"
allowed-tools: Bash, Read, Edit
disable-model-invocation: false
---

Edit only the requested text. Preserve code, commands, quotes, names, conventions and required formats.
Established terms in any language and precise meaning outrank suggestions.

## Review

- Give conditions and outcomes in specs, symptoms and evidence in bugs, changes and reasons in PRs.
- Follow maintainer usage and names in code, commands and docs. Explain unfamiliar terms by effect
  on first use. Read UI text beside the controls. Match visible labels and actions available in that state. Replace praise with capabilities.
- Read headings, prose and output in Korean. Check actors, storage and relationship direction.
  Cut redundant modifiers. Try different final sounds in variables and rephrase broken particles.
- Verify identifiers, values, scope, order, negation, uncertainty and causality against the source.
  Keep natural wording. Never add a diagnosis, example value or promise to a factual report.

Run `node ~/.config/ai/skills/korean-wording/check.mjs [--scope docs] <file>`. Use `-` for stdin,
`--scope docs` for documents and `--scope <project>` for project rows.
Exit 0 means no hits, 1 warns. Report other exits as errors.

Review each suggestion in context. A `judge` line, printed at either exit, applies only in the meaning its
row notes. Rows naming a habit or placeholder cannot be searched. Consult relevant ones in adjacent
`wordlist.tsv`, every applicable row for a list audit. Recheck edits.

`--allow <file>` exempts words, in manual review too. `--help` gives its format.

## Adding rows

Prefer a general review principle for new translation mistakes. Check existing rows, precedence,
the rule's own vocabulary and permanent exclusions in `check.test.mjs`. Show 대협 the row and method.

- Tab-separated columns in order: `expression`, `replacement`, category (억지 한국어화, 조어·비유,
  군더더기, 구어체, 서술 습관), scope (`global`, `docs` or project), check (`grep` or `judge`).
- Separate alternatives with ` · ` outside parentheses. List conjugations separately for
  `grep`. A `judge` verb in its base form finds common ones. Hangul matches exclude a preceding
  Hangul syllable unless prefixed with `~`. Narrow patterns that start unrelated words.
- Use `judge` for context. Reserve `grep` for repeated, rarely legitimate literal patterns.
  Add a natural counterexample to `NEGATIVES` when available for a `grep` row.
  Then run `check.test.mjs` with `node --test`.

Projects use local allow files. Tell owners the commit after merge. Include `LICENSE-im-not-ai` with
every list copy. Some rows come from
https://github.com/epoko77-ai/im-not-ai (`skills/humanize-korean/references/lexicon.json`, e9793d7, MIT).
