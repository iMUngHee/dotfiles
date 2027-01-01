# Direction

Turn the materials into one committed look, written as values a builder can apply without
interpreting.

## From reference to direction

Start with the visual hierarchy, navigation and adaptive behaviour the task and official
guidance call for. Fit the chosen reference to them. State the direction in one line naming
the source, for example "Library and reader in the manner of <product>, with a near black
canvas, cover-first grid and chrome that recedes".

Use system styles where the platform or product settles a value. Measure the reference for
the rest.

| Dimension | Write down |
| --- | --- |
| Colour | Each background layer, each text level, the accent, borders and separators, state colours — as values, for light and dark if both exist |
| Type | Families (with a fallback for Korean when needed), every size in use with its line height and weight, and what each is for |
| Shape | Corner radius per element class, border widths, how surfaces are separated |
| Depth | Shadows or layering, exactly as used, or their absence |
| Spacing | The base step and the gaps that repeat: page padding, gaps between groups, row height, control height |
| Density | How much fits on a screen at the default window size |
| Icons, imagery | The set, size, stroke weight, filled or outline; where pictures sit and how big |
| Motion | What moves, for how long, and what never moves, if you could observe it |
| Signature | The one or two details that make the reference feel finished, and how this app will have its own equivalent |

Every value says how it was arrived at, as one of:

- For a platform or product role, use `system <style or token, source>`. Record how it adapts and
  measure the rendered result in the conditions that matter.
- `from <reference, screen>` — measured in the reference: colours sampled, or sizes read from its
  styles or from a capture at known scale;
- `derived: <how>` — worked out from reference values where the reference shows nothing (a
  light theme from a dark capture, a size between two measured ones, a size estimated from
  a capture at unknown scale);
- `departure: <reason>` — deliberately different (the product's own accent, a typeface that
  sets Korean well).

A value with none of these is a default; replace it or account for it. Do not invent a
source to make a value look measured.

Then adapt structure to this app: its objects and journeys decide what dominates the window, what is
persistent, and what appears on demand. Do not pour this app's content into the reference's layout
unchanged. Keep a sidebar, toolbar or card grid only when the content calls for it.

Check the direction before building:

- **Platform fit.** Compare each candidate with the applicable guidance. Can the primary
  action still be found and used when the content, window or text size changes?
- **The host ceiling.** Everything in it can actually be drawn by this toolkit.
- **Legibility.** In every theme the surface supports, text and essential indicators are readable
  and state is never carried by colour alone.
- **A counterpart for every part.** For each kind of part (title bar, tree, tabs, row, code,
  menu, empty state) name the standard control or the capture of a real product it follows.
  The owner's own earlier work counts. A part without one is a default.

## Candidates, when the owner is choosing

Make two or three that differ in **what they make easy**: for each, you can name the journey it
makes faster or clearer and what it gives up for that. Two candidates with the same answer are one
candidate in two tints. Building each from a different reference usually gets there. Show the same
screen with the same realistic content in each.

- Produce each in the medium's own substrate where that is cheap, or as a faithful mock
  clearly marked as a mock (see `media.md`).
- Say which you would pick, in one sentence, in the conversation, not on the page.
- "2, but with the list from 1" is a request to redraw 2, not to splice.
- **Critique first.** Render each screen and run the checks of `review.md` on it, with its questions
  to a new reviewer and the owner's earlier remarks, and the `impeccable` skill's critique when it is
  installed. Fix what they find before the owner sees anything: the owner is there for what only they
  can decide.
- **Show little.** Two or three screens that differ in kind settle the direction. Draw the
  rest afterwards. When there are more than four anyway, put the ones that settle the most
  first: the board opens on the first three.

### The board

`node <skill>/scripts/board.mjs` shows screens in one window and brings the owner's answer
back as data. It needs Node and nothing installed. How it looks and behaves is in
`../design-contract.md`.

1. Put the screens and what they refer to in a directory of their own, such as
   `.agents/design/board/`.
2. Show them. A screen is an HTML file, a picture, or the address of an app running on this
   computer, with a name in the owner's language and the size it is meant for:
   `board.mjs show <dir> 목록=list.html@390x844 상세=detail.png 앱=http://localhost:3000/`
   - Candidates for a whole screen are files in one argument: `홈=a.html,b.html,c.html@390x844`.
   - Candidates for one part go in the page, and the owner swaps them in place:
     `<div data-part="목록"><div data-option>…</div><div data-option>…</div></div>`.
3. Run `board.mjs wait <dir>` in the foreground. It prints the answer as one JSON line and
   exits 0. Exit 3 means no answer yet: run it again. Exit 5 means the board was closed: ask
   in the conversation.

What the answer means, by `kind`:

- **`go`**: build it. `looks` holds the chosen candidate of each screen (`whole`) and part,
  counted from 0; what is not listed keeps its first one.
- **`fix`**: `says` holds numbered remarks. The board has promised the owner that each stands
  for every place with the same problem, so look for it on every screen, including those the
  board did not open on, and fix them all. A remark without `screen` was made about all of
  them. `place` says where a remark was pointed at, and `shots` are pictures the owner pasted:
  look at them.
- **`none`**: read any remarks in `says` without asking why. Find fresh references and draw
  two or three distinct alternatives far from the rejected one. Use the next choice as a model.

Put questions of your own beside the drawing with `--ask ask.html`, a file in the same directory.
Ask only what only the owner can decide and what changes the next drawing: three at most, and
usually none. Each is a `<fieldset>` of ordinary inputs, which the board styles:

```html
<fieldset>
  <legend>카드 사이는 얼마나 띄울까요?</legend>
  <input type="range" name="gap" min="2" max="24" value="10" data-unit="px" data-set="--gap">
  <p><span>빽빽하게</span><span>넉넉하게</span></p>
</fieldset>
<fieldset data-set="data-late">
  <legend>늦은 주문은 어떻게 보여 드릴까요?</legend>
  <label><input type="radio" name="late" value="edge"><img src="edge.png" alt="">옆에 띠</label>
  <label><input type="radio" name="late" value="card"><img src="card.png" alt="">카드 전체</label>
</fieldset>
<fieldset>
  <legend>먼저 보시는 순서는?</legend>
  <ol data-order="first"><li>늦은 주문</li><li>오늘 매출</li></ol>
</fieldset>
```

- Pick the shape that fits the question: checkboxes for several, two radios for yes or no or
  for the better of two pictures, `select`, `number`, `color`, `date`, text. `data-order`
  makes a list the owner ranks by pressing. Anything else is your own `<style>` and `<script>`
  with a hidden input that fires `input`. One answer per question.
- `data-set` shows the answer on the drawing at once, as a custom property or an attribute on
  the `<html>` of every screen, so draw what each answer looks like
  (`[data-late="card"] .late { … }`).
- An answer comes back as a remark in `says` with `ask`, `name` and `value`. A question without
  one means: leave it as drawn. When `says` holds nothing but answers, the owner has no
  complaint: apply them and show the next round. Its account needs no `also` for an answer.

When there were remarks, show the next round with an account of every one:
`board.mjs show <dir> … --fixes fixes.json`, where the file is
`[{"say": 1, "did": "카드 사이를 3px에서 10px로 넓혔습니다", "also": "표와 시간표의 줄 간격"},
{"say": 2, "skip": "why not"}]`. `also` names where else you found and fixed the same problem,
or what you searched when there was none. Mark every changed place in the pages with
`data-fix="1"` (several numbers with spaces) and take out the marks of the round before: the board
lists the marked screens under the remark and shows the places when it is pressed. The round is
refused while a remark is missing or nothing has changed.

When the owner is on a phone or away from this computer, `board.mjs export <dir> board.html`
writes the same page as one file: send it through a channel they use. Their answer is then
text they paste or confirm there. Use it too when a sandbox forbids listening on a port, and
fall back to pictures and a question in the conversation when Node is missing.

Record the answer in the Decision Log in the owner's words, or what they meant in a public repository.
When they answer in the conversation instead, use that and run `board.mjs stop <dir>`.

## Writing it into the contract

Visual System holds the direction line, the chosen reference, and the value table above.
Component Rules holds how each component kind in use looks in each state, in those values.
Do / Don't holds the few guardrails specific to this surface: what would quietly turn it generic.

Write values, not adjectives. "Compact" is not a row height.
