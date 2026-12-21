---
name: korean-wording
description: "Write or review Korean technical prose, including docs, comments, CLI messages, commits, issues and PR text. Check terminology, natural phrasing and meaning, or maintain the wording list. Leave PR structure and publication to pr-body."
argument-hint: "[file or text to review] | add <expression>"
allowed-tools: Bash, Read, Edit
disable-model-invocation: false
---

The list is `wordlist.tsv` beside this file; the always-on rule is `~/.config/ai/rules/korean-wording.md`. Some rows are adapted from the im-not-ai lexicon (https://github.com/epoko77-ai/im-not-ai, `skills/humanize-korean/references/lexicon.json` at commit e9793d7), MIT licensed; its notice is in `LICENSE-im-not-ai`, which travels with any copy of the list.

## Precedence

Follow the always-on rule's precedence for protected text, project conventions and required formats. Established technical terms in any language take priority over list suggestions.

## Write and review

1. Read the passage in context. Match the reader's task. A spec needs conditions and outcomes, a bug report needs the symptom and evidence, and a PR needs the change and its reason. Edit only the requested text.
2. Use the terms a peer would look up in code, commands or docs. Follow established project and maintainer usage. If a term is unfamiliar to the reader, keep it and explain its effect on first use. Use the same name throughout.
3. Read each sentence as Korean, including headings and output strings. Put the action with the right subject. Distinguish who acts from where data is recorded, and check the direction of each relationship. Remove redundant modifiers left by literal translation. For variable output, try values with different final sounds. Rephrase if a fixed particle breaks.
4. Compare the revision with the source or supplied facts. Check identifiers, values, scope, order, negation, uncertainty and cause. Keep natural wording that already conveys the right meaning. Never add a diagnosis, example value or promise to a factual report.

## Final check

Run `node ~/.config/ai/skills/korean-wording/check.mjs [--scope docs] <file>` or pipe text to `-`. Add `--scope docs` for documents and `--scope <project>` for project rows. Exit 0 means no literal hits, 1 means warnings, any other value is a checker error to report. A whole table cell containing only `—` is exempt.

The checker searches `grep` rows. Consult relevant `judge` rows in `wordlist.tsv` for ambiguous usage in the active scopes (always include `global`). For an explicit list audit, review every applicable row. Treat suggestions as prompts to examine the sentence. Keep established terms and reject replacements that blur the meaning. Recheck edited text.

Use `--allow <file>` for project exceptions, one alternative per line with the reason on its own `#` line. Blank and comment lines are skipped. An unknown entry or two alternatives on one line exits 2. Skip allowed alternatives in manual review too. Allowing `갈린다` still flags `갈리는`. Allowing `~되어진다` alone still flags `사용되어진다` through `~되어진`, so allow both.

## Add an expression

1. Columns, tab-separated: `expression`, `replacement`, `category` (억지 한국어화, 조어·비유, 군더더기, 구어체, 서술 습관), `scope` (`global`, `docs`, or a project name), `check` (`grep` or `judge`).
2. In `expression`, separate alternatives with ` · `; a ` · ` inside parentheses belongs to the note. List conjugations as separate alternatives.
3. Prefer a general review principle for a new translation mistake. Reserve `grep` for repeated literal patterns rarely legitimate in developer writing. Use `judge` when the meaning depends on context. A Hangul alternative matches only where it does not follow another Hangul syllable. Prefix `~` for one that attaches to the word before it (`~되어진다`). Narrow alternatives that also start unrelated words.
4. Before adding, check that no row already covers it and that it does not contradict the precedence above or a rule's own vocabulary. `check.test.mjs` lists the permanent exclusions. Show 대협 the row and its grep or judge choice.
5. Run `node --test ~/.config/ai/skills/korean-wording/check.test.mjs`. If the row is `grep`, add an ordinary sentence it must not flag to the test's `NEGATIVES` when one comes to mind.
6. Copies elsewhere (other machines' dotfiles, a project that vendors the checker) stay byte-identical. A project that vendors the checker keeps its exceptions in its own allow file instead of editing the copy. After the change merges, tell their owners the new commit.
