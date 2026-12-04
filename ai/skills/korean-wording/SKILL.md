---
name: korean-wording
description: "Review Korean prose against the korean-wording list (coined metaphors, filler, translationese, writing habits) or add a new expression to that list. Skip agent slop in a code diff (tidy) and writing the PR body itself (pr-body)."
argument-hint: "[file or text to review] | add <expression>"
allowed-tools: Bash, Read, Edit
disable-model-invocation: false
---

The list is `wordlist.tsv` beside this file; the always-on rule is `~/.config/ai/rules/korean-wording.md`. Some rows are adapted from the im-not-ai lexicon (https://github.com/epoko77-ai/im-not-ai, `skills/humanize-korean/references/lexicon.json` at commit e9793d7), MIT licensed; its notice is in `LICENSE-im-not-ai`, which travels with any copy of the list.

## Precedence

The rule's priority clause wins over every replacement this list suggests: words inside code, commands, file names, quotes and proper nouns; technical terms kept in their original form; a word 대협 used first; what Response Style says to preserve exactly (negation, uncertainty, numbers, units, causality); output formats another rule or skill requires; a project's own documented style. A replacement that would change what a sentence claims is wrong for that sentence.

## Review text

1. Run the checker on the text: `node ~/.config/ai/skills/korean-wording/check.mjs [--scope docs] <file>` or pipe it to `-`. Add `--scope docs` for documents and `--scope <project>` for a project with its own rows. Exit 0 means no hits, 1 means hits, any other value is a checker error to report. A whole table cell that is just `—` (an empty-cell placeholder in a GFM table) is not flagged; a dash inside a sentence still is.
2. The checker finds only `grep` rows. Read the `judge` rows for the same scopes (`global` plus any you passed) from `wordlist.tsv` and compare the text against each one yourself.
3. A project whose own docs use a listed word correctly passes `--allow <file>`: one alternative per line as the checker prints it, blank and `#` lines skipped, the reason on its own `#` line. Matching is per alternative, so allowing `갈린다` still flags `갈리는`. An entry the list lacks, or a line with two alternatives, exits 2. When reading judge rows by hand, skip the alternatives the allow file names too. A shorter alternative of the same row keeps matching: allowing `~되어진다` alone still flags `사용되어진다` through `~되어진`, so allow both.
4. For every hit, try the replacement. Keep it when the meaning holds; otherwise rewrite what actually happens in plain words, or keep the original and know why.

## Add an expression

1. Columns, tab-separated: `expression`, `replacement`, `category` (억지 한국어화, 조어·비유, 군더더기, 구어체, 서술 습관), `scope` (`global`, `docs`, or a project name), `check` (`grep` or `judge`).
2. In `expression`, separate alternatives with ` · `; a ` · ` inside parentheses belongs to the note. List conjugations as separate alternatives.
3. Use `grep` only when every alternative is a plain literal that developer writing rarely uses legitimately. A Hangul alternative matches only where it does not follow another Hangul syllable; prefix `~` for one that attaches to the word before it (`~되어진다`). Narrow an alternative that also starts other words (`머지했`, not `머지`). Everything else is `judge`.
4. Before adding, check that no row already covers it and that it does not contradict the precedence above or a rule's own vocabulary. `check.test.mjs` lists the permanent exclusions. Show 대협 the row and its grep or judge choice.
5. Run `node --test ~/.config/ai/skills/korean-wording/check.test.mjs`. If the row is `grep`, add an ordinary sentence it must not flag to the test's `NEGATIVES` when one comes to mind.
6. Copies elsewhere (other machines' dotfiles, a project that vendors the checker) stay byte-identical. A project that vendors the checker keeps its exceptions in its own allow file instead of editing the copy. After the change merges, tell their owners the new commit.
