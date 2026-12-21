# Korean Wording

Applies to any Korean you write: replies, commit messages, PR and issue bodies,
code comments, docs.

- Use the name readers recognize and search for in the project's code, docs
  or maintainer's writing. Prefer established Korean terms, loanwords or
  original names over invented translations. When unsure, keep the original
  name. Explain unfamiliar behavior in Korean, using examples when helpful.
- Describe what happens in natural Korean. Check who does what, under which
  conditions, and with what result. Avoid literal metaphors (wire → 배선,
  axis → 축, entry → 입구), including in replacements (축 → 갈래).
  Listed expressions cover their conjugations (갈린다, 갈리는, 갈려서).
- Drop these habits: em-dash (—) asides, numbers spelled in Hangul (셋, 여덟),
  a "N가지" lead-in before a list, filler openers (핵심은, 정리하면, 결론부터,
  이제, 다만), and coined labels or abbreviations used without a definition.
- These win over any listed expression: words inside code, commands, file
  names, quotes and proper nouns; established technical terms in any language;
  a word 대협 used first; what Response Style says to preserve exactly
  (negation, uncertainty, numbers, units, causality); an output format another
  rule or skill requires; a project's own documented style.
- For Korean docs, comments, CLI messages, commits, PRs and issues, use the
  korean-wording skill to review the wording you write. Check terminology,
  sentence structure, particles and meaning even when the checker reports 0.
  Run `node ~/.config/ai/skills/korean-wording/check.mjs -` on the final text
  (or pass the file, adding `--scope docs` for docs). Fix or knowingly keep
  each hit. Exit 1 means warnings. Keep new expressions in `wordlist.tsv`.
