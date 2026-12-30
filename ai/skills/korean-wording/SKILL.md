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
`--scope docs` for documents and `--scope <project>` for project rows. Always include `global`.
Exit 0 means no literal hits, 1 warns. Report other exits as errors. A lone em dash in a table cell is exempt.

The checker searches `grep` rows. Consult relevant `judge` rows in adjacent `wordlist.tsv` for ambiguity,
every applicable row for a list audit. Review each suggestion in context. Recheck edits.

Honor `--allow <file>` in manual review too. Give each exception its own line and reason on a separate
`#` line. Blank lines and comments are ignored. Unknown or combined alternatives exit 2.
Allowing `갈린다` leaves `갈리는` flagged. Exempt both `~되어진다` and `~되어진` to cover `사용되어진다`.

## Adding rows

Prefer a general review principle for new translation mistakes. Check existing rows, precedence,
the rule's own vocabulary and permanent exclusions in `check.test.mjs`. Show 대협 the row and method.

- Tab-separated columns in order: `expression`, `replacement`, category (억지 한국어화, 조어·비유,
  군더더기, 구어체, 서술 습관), scope (`global`, `docs` or project), check (`grep` or `judge`).
- Separate alternatives with ` · ` outside parentheses. List conjugations separately.
  Hangul matches exclude a preceding Hangul syllable unless prefixed with `~`.
  Narrow patterns that start unrelated words.
- Use `judge` for context. Reserve `grep` for repeated, rarely legitimate literal patterns.
  Add a natural counterexample to `NEGATIVES` when available for a `grep` row.
  Run `node --test ~/.config/ai/skills/korean-wording/check.test.mjs`.

Keep copies byte-identical across machines and projects. Projects use local allow files.
Tell owners the commit after merge. Include `LICENSE-im-not-ai` with every list copy. Some rows come
from https://github.com/epoko77-ai/im-not-ai (`skills/humanize-korean/references/lexicon.json`, e9793d7, MIT).
