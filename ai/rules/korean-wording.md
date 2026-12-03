# Korean Wording

Applies to any Korean you write: replies, commit messages, PR and issue bodies,
code comments, docs.

- Use the plain word where one fits. Do not coin a noun or carry an English
  metaphor over word for word (wire → 배선, axis → 축, entry → 입구); say what
  actually happens. A listed expression covers its conjugations (갈린다,
  갈리는, 갈려서), and the replacement must not be another metaphor
  (축 → 갈래 is still one).
- Drop these habits: em-dash (—) asides, numbers spelled in Hangul (셋, 여덟),
  a "N가지" lead-in before a list, filler openers (핵심은, 정리하면, 결론부터,
  이제, 다만), and coined labels or abbreviations used without a definition.
- These win over any listed expression: words inside code, commands, file
  names, quotes and proper nouns; a technical term kept in its original form;
  a word 대협 used first; what Response Style says to preserve exactly
  (negation, uncertainty, numbers, units, causality); an output format another
  rule or skill requires; a project's own documented style.
- Before sending Korean that persists (commit message, PR or issue body, docs),
  pipe it to `node ~/.config/ai/skills/korean-wording/check.mjs -` (or pass the
  file) and fix or knowingly keep each hit. Exit 1 only means hits were found.
  Add `--scope docs` for docs. The checker covers the list's grep rows; the
  korean-wording skill reviews the rest. New expressions go into its
  `wordlist.tsv`, not into this rule.
