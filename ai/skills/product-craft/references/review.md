# Review

Find what is wrong with the running surface before the owner does. The agent that built it
cannot do that by looking: a whole-window screenshot reaches you scaled down, so a few pixels
of misalignment vanish, and you see what you intended. So each question goes to whoever can
answer it: geometry to scripts, behaviour to using it with real material, and what the screen
means and whether it looks good to somebody who has never seen it. An audit, a touch-up or an
older contract may have no goal, reference or recorded remarks: leave those questions out and
say so.

Scripts are in `../scripts/` relative to this file. The review `.mjs` scripts have no
dependencies beyond Node; `measure-dom.js` runs inside the page, and `measure-uia.ps1` needs
PowerShell (`pwsh`) on Windows.

## 0. Capture

Run the real build with a copy of the owner's own material at its full size. Capture every
in-scope screen and state at the medium's extremes (`media.md`). For build work, save captures
in `.agents/design/review/`, out of version control, and mask what is private in them.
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

Replays act on copies only, never on the owner's real data. Note anything a replay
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

Last, measure the contract's values on the build: a row height taken from the reference is often
lost.

## 4. Use it

Walk every journey in the contract on the running build, step by step, by actually
operating it — with the pointer where a user would use the pointer and the keyboard where
they would use the keyboard. At each step confirm the user sees what the journey says.
A step you could not perform is recorded as not replayed, not as passed. For each `yes` cell
of the matrix, do it once, and check each component kind's baseline.

Check the goal in the situation it names, the same way each round.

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

Hand the captures to a reviewer who has seen neither the code nor the contract — a fresh agent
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
- what would otherwise read as a defect: a focus ring from keyboard driving, what the sample
  items are, the reading direction,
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
that the other does not. Each difference is a recorded departure or a finding, even a habit no
ban list names yet.

Hold the answers against what the contract says each screen and control is for. A wrong guess
or an "I don't know" is a finding of at least `degrades`, even when the reviewer listed no
defect there. Check every other finding against the capture before accepting it: a reviewer who
cannot see a control in a still may report it missing.

With many captures, split them between two reviewers by area rather than handing one everything.
Where the session can drive the app, give the reviewer the role, starting material, goal and
expected outcome as well, without menu names or click sequences, and ask where they stopped and
what they needed to continue. Record when they could only see captures.

## 6. Hold it against what the owner has said

Go through the owner's earlier remarks recorded in Product Context, one by one, on the running
build. One that would be made again blocks, whatever the contract or a reviewer says.

## Findings

Record each finding as:

```text
- [blocks | degrades | polish] <where> — <what is wrong> → <fix>
  evidence: <tile path, measured delta, census line, or observed task step>
```

- **blocks**: a journey cannot be completed, content cannot be read or reached, or the owner
  would have to repeat a remark.
- **degrades**: works, but looks broken or unfinished, or slows the user down — a
  misaligned icon, a mid-word break, three greys for one role, a missing rename.
- **polish**: a competent reviewer would mention it but not mind.

In Audit mode, stop at the findings. Include the evidence itself in the reply so it
remains useful after temporary files are gone.

For build work, fix in-scope blocks and degrades, look for the same problem on every other
screen, and repeat the affected journeys from the same starting state. Add any newly confirmed
in-scope path or state to the contract. Findings about screens the work only touched through
shared values — their own layout, their own controls — are reported as out of scope with their
severity, not fixed and not hidden.

A round is the capture and steps 1 to 6 on what changed, step 5 with a **new** reviewer; your own
re-check does not close one. **Stop after the
round that finds nothing above polish, and after the third in any case, then show the owner what
is left.**

## Reporting

State what was reviewed and how, what was found and fixed, what remains with its severity,
how far the goal was reached, and what was not reviewed. For build work, attach the build
beside its reference.
