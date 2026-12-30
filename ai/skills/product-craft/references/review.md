# Review

Find what is wrong with the running surface before the owner does. A whole-window screenshot
looked at by the agent that built it catches almost nothing: the image reaches you scaled
down, so a few pixels of misalignment vanish, and you see what you intended. Every step here
exists to get around one of those two limits.

Scripts are in `../scripts/` relative to this file. The review `.mjs` scripts have no
dependencies beyond Node; `measure-dom.js` runs inside the page, and `measure-uia.ps1` needs
PowerShell (`pwsh`) on Windows. The candidate board (`board.mjs`, `board-panel.jsx`) is not
a review script; it needs `npm install` in the skill directory (`interface.md`).

## 0. Capture

Run the real build with realistic fixtures. Capture every in-scope screen and state at
the medium's extremes (`media.md`). For build work, save captures in `.agents/design/review/`.
In Audit mode, keep captures and tiles outside the project in a temporary directory,
then discard them. Report observations and measurements in the reply. Leave the
contract and build unchanged.
Screens you could not capture are listed as not reviewed — never passed over in silence.

Menus, flyouts, tooltips, dropdowns and many dialogs are separate windows or layers that a
window capture leaves out. Open each one and capture the screen region that contains it, so
the reviewer sees them — cropped or masked to the app's own windows, so nothing else on the
desktop ends up in the capture. Capture at the display scale the machine has and record it; do not
change system settings to reach another scale — list other scales as not reviewed.

Look at every capture yourself before using it. Automation produces its own defects — a
leftover dialog over seven screens, a state that never loaded — and a reviewer will report
them as the app's. A capture set that turns out to be invalid is redone, and the review of
it does not count as a round.

Replays act on throwaway fixtures only, never the owner's real data. Note anything a replay
leaves outside the fixture (files in the system trash, a file manager window).

## 1. Tiles — see real pixels

```bash
node <skill>/scripts/tiles.mjs <screenshot.png> <out-dir> --tile 1024x1024
node <skill>/scripts/tiles.mjs <screenshot.png> <out-dir> --region x,y,w,h
```

Look at every tile of every screen at native resolution, and cut a region around each
toolbar, list row, dialog and form. In each, check:

- **Alignment**: icons and their labels share a centre line; items in a row share a
  baseline; left edges of stacked items line up; nothing is one or two pixels off.
- **Spacing**: gaps inside a group are equal; padding is balanced on both sides; an icon has
  not eaten one side of a button.
- **Text**: no line breaks in the middle of a word (Korean: of an 어절); no orphaned
  single word or syllable; nothing clipped, overlapped or cut by an edge; ellipses where
  text is cut on purpose.
- **Edges**: nothing important under a title bar, scrollbar or fixed bar; borders meet at
  corners; images are not stretched or blurred.

## 2. Measure — do not trust the eye for geometry

- **Web and web-based shells**: evaluate the contents of `<skill>/scripts/measure-dom.js` in the
  page (browser console or the session's page-script tool). It returns rows whose children's
  centre lines differ, text that wraps where a single line was intended, overflow and
  clipping, and undersized targets.
- **Windows desktop**: `pwsh -NoProfile -NonInteractive -File <skill>/scripts/measure-uia.ps1 -ProcessId <pid>` (or
  `-WindowTitle '<pattern>'`) reads the accessibility tree and prints rows whose centre
  lines differ and elements outside the window; `-Full` adds every element's rectangle.
  Prefer `-ProcessId`: a title pattern often matches more than one window.
- **Elsewhere**: use the toolkit's inspector or accessibility tree to read rectangles for
  each row of controls and compare centre lines yourself. When the surface exposes nothing
  (custom drawing), say so; tiles are then the only check.

The `.mjs` scripts print their usage with `--help`; the header comment of the other two says
how to run them. Treat every reported delta as real until you have looked
at that spot in a tile.

## 3. Census — consistency lives in the source

```bash
node <skill>/scripts/style-census.mjs <ui source paths...>
```

It lists every distinct colour written as a hex, `rgb()`/`rgba()` or `Color.FromArgb`/`FromRgb`
literal (named colours, `hsl()` and the like are not seen), font size, weight, radius and spacing value in the UI
source, how often each is used, and which are near-duplicates of each other. Three greys a
shade apart, a size used once, a radius that appears on one card only — each is either a
deliberate token or an inconsistency. Fold the accidents into the direction's values. A
value defined once in a theme or token file is a definition, not a finding; a literal used
once in UI code usually is one. `--json` gives every location.

Then compare screens with each other: the same kind of thing (section header, secondary
text, list row, primary button) looks the same everywhere it appears.

## 4. Replay and explore the running UI

Walk every journey in the contract on the running build, step by step, by actually
operating it — with the pointer where a user would use the pointer and the keyboard where
they would use the keyboard. At each step confirm the user sees what the journey says.
A step you could not perform is recorded as not replayed, not as passed.

Then check the matrix: for each `yes` cell, do it once. For each component kind, check its
baseline.

After replay, explore every in-scope screen and its reachable controls, menus, overlays and
links to related objects, including those missing from the contract. Use realistic fixtures
and the roles and states that change what users can see or do. Record any area you could not
exercise and why.

In each area, attempt realistic tasks from a user goal and starting situation, without
following the contract's click sequence. Follow questions that arise as you work. Can you
inspect the item behind a summary, check what changed, find what depends on it, recover when
a step fails, or tell whether the action took effect? Follow work across screens, related
objects or tools as needed. Continue until you can verify the outcome, recover, hand off, or
identify the first point where the work stops.

Record the role and starting state, what the user tried, the exact point where it stopped,
what was missing or hard to find, and the outcome the user needed. Check whether another
reachable path or an explicit scope decision already addresses it. Include gaps the contract
did not anticipate in Findings.

## 5. Beside the reference

Put each main screen next to the reference it was taken from, at the same size. Ask one
question: would someone shown both believe they are products of the same quality? Name what
makes the build look less finished — thinner hierarchy, weaker spacing rhythm, flatter
surfaces, stock controls showing through, missing imagery, default icons — and propose
a specific fix for each.

Also put it next to a stock app of the toolkit and the owner's other apps. If it is
indistinguishable from either, the direction did not make it into the build.

## 6. A reviewer in a separate context

If delegation or sharing the captures is unavailable or unauthorized, finish the checks
you can run and report why independent review remains outstanding. A self-check cannot
substitute for an independent review.

Otherwise hand the captures to a reviewer who has not seen the code or the contract's reasoning — a
fresh agent in its own context, or another available session. The builder's knowledge of
what was intended is exactly what must be absent. Give it only:

- the screenshots and tiles,
- the reference screenshots,
- one line on what the app is for,
- any capture caveats that would otherwise read as defects (a focus ring from keyboard
  driving, a strip of desktop outside the window),
- content notes the screens assume: what the fixture items are, the reading direction, what
  a count is counting,
- this brief: *"You are seeing this product for the first time. List everything that looks
  wrong, unfinished, inconsistent or confusing, most costly first. For each: where it is,
  what is wrong, and what you expected instead. Do not praise. Do not explain what the
  design intends."*

With many captures, split them between two reviewers by area (main screens; states and
overlays) rather than handing one reviewer everything; each sees fewer images more closely.
Check each reported finding against the capture before accepting it: a reviewer who cannot
see a control in a still may report it missing.

Where the session can drive the app, give that reviewer the role, starting fixture, goal
and expected outcome. Omit menu names and click sequences. Ask them to follow any questions
that arise, as in step 4, and report where they stopped and what they needed to continue.
Record when the separate reviewer could only review captures.

## Findings

Record each finding as:

```text
- [blocks | degrades | polish] <where> — <what is wrong> → <fix>
  evidence: <tile path, measured delta, census line, or observed task step>
```

- **blocks**: a journey cannot be completed, content cannot be read or reached.
- **degrades**: works, but looks broken or unfinished, or slows the user down — a
  misaligned icon, a mid-word break, three greys for one role, a missing rename.
- **polish**: a competent reviewer would mention it but not mind.

In Audit mode, stop at the findings. Include the evidence itself in the reply so it
remains useful after temporary files are gone.

For build work, fix in-scope blocks and degrades and run the affected steps again.
Add any newly confirmed in-scope path or state to the contract. After fixing
it, repeat the task from the same starting state and replay the affected contract journeys.
Findings about screens the work only touched through shared values — their own layout, their
own controls — are reported as out of scope with their severity, not fixed and not hidden.
A round includes capture, steps 1–5 on what changed, and a **new** separate-context reviewer
who has seen neither the code nor the earlier rounds. Your own re-check does not close a
round. Stop after three rounds or when a round ends with nothing above polish, and report.

## Optional review methods

Pick a method when a finding leaves a specific question to answer.

- **Tree testing** helps check where users look. Give them a goal and the menu labels and
  hierarchy, then observe where they start and whether they reach the right destination.
  [NN/g guide](https://www.nngroup.com/articles/interpreting-tree-test-results/)
- **Cognitive dimensions** help examine hidden dependencies and changes that require repeated
  edits. Check whether users can see what will be affected before making a change.
  [Green and Blackwell](https://www.cl.cam.ac.uk/~afb21/CognitiveDimensions/CDtutorial.pdf)
- **Service blueprinting** helps trace a task across tools or systems. Check what the user
  sees and what happens to the same request or record across each handoff.
  [Bitner, Ostrom and Morgan](https://doi.org/10.2307/41166446)
- **Keystroke-Level Model (KLM)** helps compare the effort of repeated tasks on known paths.
  Count the pointing and keystrokes for each path and state any timing assumptions.
  [Card, Moran and Newell](https://doi.org/10.1145/358886.358895)
- **Parallel prototyping** helps compare alternatives for fixing the same problem. Make a
  lightweight prototype of each and try the same task in each one.
  [Dow et al.](https://doi.org/10.1145/1879831.1879836)

## Reporting

State what was reviewed and how, what was found and fixed, what remains with its severity,
and what was not reviewed. For build work, attach the build beside its reference. Never write that the
surface is finished on the strength of having built it — say what the review showed.
