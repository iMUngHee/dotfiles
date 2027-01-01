# Review

Measure geometry, use the product with real material and get an independent reading of the
screens. Say which questions lack a goal, reference or recorded remarks. Scripts are in
`../scripts/` relative to this file.

## 0. Capture

Run the real build with a copy of the owner's own material at its full size. Capture every
in-scope screen and state at the medium's extremes (`media.md`). For build work, save captures
in `.agents/design/review/`, out of version control, and mask what is private in them.
Audit mode keeps them elsewhere (`../SKILL.md`) and discards them after the review, once the
observations and measurements are written down for the reply. List the screens you could not capture
as not reviewed.

Menus, flyouts, tooltips, dropdowns and many dialogs are separate windows or layers that a
window capture leaves out. Open each one and capture the screen region that contains it, cropped or
masked to the app's own windows, so nothing else on the desktop ends up in the capture. Capture at
the display scale the machine has and record it. Do not change system settings to reach another
scale; list other scales as not reviewed.

Look at every capture yourself before using it. Automation leaves defects of its own, such as a
leftover dialog or a state that never loaded, and a reviewer will report them as the app's. Redo an
invalid capture set; a review of it does not count as a round.

Replays act on copies only, never on the owner's real data. Note anything a replay
leaves outside the fixture (files in the system trash, a file manager window).

## 1. Tiles: see real pixels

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

## 2. Measure: do not trust the eye for geometry

- **Web and web-based shells**: evaluate `<skill>/scripts/measure-dom.js` in the loaded page
  at both width extremes. In each state and after focus moves, call `measureDOM()` for alignment,
  wrapping, overflow, clipping, target sizes and focus exposure. Verify `focus-unseen` and
  `exposed: null` on screen. Compare the gap from the focus ring to text with similar controls by eye.
  Read the boxes of like groups and their contents to compare insets and gaps. Inspect frames,
  shadow roots and canvas separately.
- **Windows desktop**: `pwsh -NoProfile -NonInteractive -File <skill>/scripts/measure-uia.ps1 -ProcessId <pid>` (or
  `-WindowTitle '<pattern>'`) reads the accessibility tree and prints rows whose centre
  lines differ and elements outside the window; `-Full` adds every element's rectangle.
  Prefer `-ProcessId`: a title pattern often matches more than one window.
- **Elsewhere**: use the toolkit's inspector or accessibility tree to read rectangles for
  each row of controls and compare centre lines yourself. When the surface exposes nothing
  (custom drawing), say so; tiles are then the only check.

The `.mjs` scripts print their usage with `--help`; the header comment of the other two says how
to run them. Inspect each reported delta in a tile.

## 3. Census: consistency lives in the source

```bash
node <skill>/scripts/style-census.mjs <ui source paths...>
```

It lists every distinct colour written as a hex, `rgb()`/`rgba()` or `Color.FromArgb`/`FromRgb`
literal (named colours, `hsl()` and the like are not seen), font size, weight, radius and spacing
value in the UI source, how often each is used, and which are near-duplicates of each other. Three
greys a shade apart, a size used once, a radius on one card only: each is either a deliberate token
or an inconsistency. Fold the accidents into the direction's values. A value defined once in a theme
or token file is a definition, not a finding; a literal used once in UI code usually is one.
`--json` gives every location.

Then compare screens with each other: the same kind of thing (section header, secondary
text, list row, primary button) looks the same everywhere it appears.

Last, measure the contract's values on the build, such as the row height taken from the reference.

## 4. Use it

Replay each journey and each matrix `yes` on the build with the expected pointer or keyboard
actions. For each component kind, test the applicable guidance for each supported platform
and the remaining baselines. Check what appears after each step. Even for a touch-up,
operate the changed part in place. For example, select a map item, then click empty space and
check that selection clears. Follow each legend entry to an example or the condition that
reveals it. From a warning, find its cause. Record the result or mark the path unverified if
you could not try it.

Check the goal in the situation it names, the same way each round.

Revisit the other system's guidance (`guidelines.md`) with the result in front of you. What
could a person miss, misread or do by mistake here? Try the same task with the same data.
Check the suspected difference in a capture, measurement or replay, including in an audit.
Treat an untested improvement as a hypothesis.

Then be rough with it, with the largest material open: press the same thing many times
quickly, drag, resize, hold the data back and look at the wait, press outside whatever is open.
Watch for stutter, things that jump as they arrive, counts that grow by themselves, and
anything slow enough to notice; measure what you noticed.

Last, leave the journeys and explore. Reach every in-scope screen, menu, overlay and link to a
related object, including those missing from the contract, in the roles and states that change
what users can see or do. Attempt tasks from a goal and a starting situation instead of a click
sequence, and follow the questions that arise: can you open the item behind a summary, check
what changed, find what depends on it, recover when a step fails, tell whether it worked? Go on
until the task is done, or to the first point where it stops. Record the starting state, what
you tried, where it stopped, what was missing, and any area you could not exercise. Gaps the
contract did not anticipate are findings too.

## 5. Ask someone who has never seen it

Hand the captures to a reviewer who has seen neither the code nor the contract: a fresh agent
in its own context, or another available session. If delegation or sharing the captures is
unavailable or unauthorized, finish the other checks and report that independent review remains
outstanding; a self-check cannot substitute for it.

First show it one capture alone, the one the goal is about, and ask what the goal says a person
can now tell. Then give it only:

- the screenshots and tiles,
- beside each main screen, at the same size, the best product of the same kind (the reference)
  and what the owner had before (the previous version, or an earlier prototype), without saying
  which is which,
- one line on what the app is for, but not what any screen or control is for,
- the input method, sample data and reading direction,
- these questions, for every screen:

  1. *What is this screen for, and what did you look at first?*
  2. *What does each control and each figure do or tell you, and why is it here? Write "I don't
     know" where you don't.*
  3. *Does it look dated or half-made? Beside the others, which would you rather use, and what
     exactly makes the difference?*
  4. *What else is wrong, unfinished, inconsistent or confusing? Most costly first.*

  *Do not praise.*

Give another new reviewer nothing but pairs: each part of the build beside its counterpart
(`interface.md`), cut out at the same scale, unlabelled. Ask which is better made and what it does
that the other does not. Each difference is a recorded departure or a finding.

Hold the answers against what the contract says each screen and control is for. A wrong guess
or an "I don't know" is a finding of at least `degrades`, even when the reviewer listed no
defect there. Check every other finding against the capture before accepting it: a reviewer who
cannot see a control in a still may report it missing. Check one about how the platform behaves
against its official topic.

With many captures, split them between two reviewers by area. Where the session can drive the app,
give the reviewer the role, starting material, goal and expected outcome as well, without menu names
or click sequences, and ask where they stopped and what they needed to continue. Record when they
could only see captures.

## 6. Hold it against what the owner has said

Go through the owner's earlier remarks recorded in Product Context, one by one, on the running
build. One that would be made again blocks, whatever the contract or a reviewer says.

## Findings

Record each finding as:

```text
- [blocks | degrades | polish] <where> — <what is wrong> → <fix>
  evidence: <tile path, measured delta, census line, or observed task step>
  guidance: <official topic URL, when the finding rests on one>
```

- **blocks**: a journey cannot be completed, content cannot be read or reached, or the owner
  would have to repeat a remark.
- **degrades**: works, but looks broken or unfinished, or slows the user down: a
  misaligned icon, a mid-word break, three greys for one role, a missing rename.
- **polish**: a competent reviewer would mention it but not mind.

Rate a departure from applicable platform guidance by what it costs the user. An unintended
departure is at least polish. A difference from another system needs evidence of a problem
for this product's users to count as a finding.

In Audit mode, stop at the findings. Include the evidence itself in the reply so it
remains useful after temporary files are gone.

For build work, group in-scope blocks and degrades by cause. Fix all confirmed instances.
Repeat the affected measurements and journeys from the same starting state. Add confirmed
paths to the contract. Report unrelated findings with severity. During review run focused
checks only. Run the full suite once at the end.

A round is the capture and steps 1 to 6 on what changed, step 5 with a **new** reviewer; your own
re-check does not close one. **Stop after the round that finds nothing above polish, and after the
third in any case, then show the owner what is left.**

## Reporting

State what was reviewed and how, what was found and fixed, what remains with its severity,
how far the goal was reached, and what was not reviewed. For build work, attach the build beside its
reference, or say which comparison is missing and why. Show it in the order of Reporting in
`../SKILL.md`.
