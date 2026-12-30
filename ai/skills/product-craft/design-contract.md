# design-contract.md

## Scope & Inheritance

- **Applies to:** the board that `scripts/board.mjs` shows: the page
  (`scripts/board-page.html`, `.css`, `.js`), the bridge it puts into shown screens
  (`scripts/board-bridge.js`) and what it puts around an agent's questions
  (`scripts/board-ask.css`, `.js`). What an agent does with the board is in
  `references/interface.md`.
- **Parent contract:** none. **Owner:** 대협. **Depth:** Screen. **Last updated:** 2026-12-31.
- **Medium:** web, plain HTML, CSS and JavaScript with nothing installed. It is served from
  127.0.0.1, or exported as one file that also runs inside a Discord web view.
- **Host ceiling:** a Discord web view takes one file of at most 1 MiB and allows no network,
  storage, links or form submission, so buttons are never submit buttons and links are never
  the only way to something.

## Surface Type & Craft Profile

- **Surface:** a place to look at drawings and give one answer. The drawings are the content;
  the board stays quieter than they are.
- **References:** Figma comments, for writing beside the place that was pressed
  (https://help.figma.com/hc/en-us/articles/360041068574-Add-comments-to-files); Agentation,
  for handing an agent the element with the words (https://www.agentation.com/); Polypane, for
  screens side by side at their own size (https://polypane.app/docs/layouts/).
- **Optimising for:** the fewest things the owner has to do before they can leave.

## Product Context

- **User:** 대협, on a PC with a dark desktop or on a phone.
- **What the input history shows** (2026-09-20 to 12-30, 203 remarks about screens): they open
  the thing and use it, list several complaints at once as `1) 2) 3)`, choose different looks
  for different parts, ask for it to be shown again, and check whether the same flaw was fixed
  elsewhere. When there is much they dislike, pointing it all out one by one is what they dread.
- **Success:** with twenty screens and thirty flaws, one remark or one press is a whole answer.
- **Out of scope:** describing or ranking candidates on the page; editing drawings on it; a
  standing set of controls for colours and sizes, because the history holds no value changed in
  words twice. An agent asks for the one value that matters instead.

## UX Model

| Object | See | Choose | Say something | Take back |
|---|---|---|---|---|
| Screen | tab; all at once from "모두 보기" | - | the text box | - |
| Whole-screen candidate | side by side when each keeps half its size, else in the strip | "A로 하기", or its thumbnail | at a place on it | choose another |
| Part candidate | thumbnail strip, all looks in it | press the thumbnail; it changes in place | at a place on it | choose another |
| Remark | numbered list and numbered pins | - | - | edit, delete with "되돌리기" |
| Agent's question | above the text box, at most three; "답하지 않으신 것은 지금 그림대로 둡니다" | its own inputs; an answer tied to the drawing shows there at once | - | "답 지우기" beside the question |
| Last round's remark | what was done, where else, the fixed screens, a frame around each fixed place | - | "다시 고쳐 줘" | press again |
| Answer | "곧 보냅니다", then "보냈습니다" and what happens next | - | - | "되돌리기" for five seconds, counted on the button |

Journeys, replayed by `scripts/deps-tests/board-page.test.mjs`:

1. **One remark.** Type it, press Ctrl+Enter → the page says it will be fixed everywhere.
2. **Reject it all.** Press "전체적으로 별로" → done; no reason is asked for.
3. **Point.** Use the screen like the app → "어디인지 표시" → press the place → write → Enter.
   The screen is the app again. A right click does the same at once, and a press on something
   that does nothing offers it.
4. **Choose.** Swap a part, choose a whole candidate → "…만들어 줘". With a choice missing the
   board goes to that screen and says so.
5. **Come back.** The next round opens in the same window: each earlier remark with what was
   done and where else; pressing one goes to the first fixed place; "고치기 전 보기" compares.
6. **Many screens.** Twenty open on three, with "모두 보기" beside the count.
7. **Answer a question.** Move a slider, press a picture, rank a list → the drawing follows →
   "답한 대로 고쳐 줘". Leaving all of them alone costs nothing.

What journeys 1, 2 and 6 cost with twenty screens and thirty disliked places: one press to
reject it all; two (write, send) for one remark or for a list of the five kinds of flaw behind
the thirty places. Pointing at all thirty stays possible and is never needed.

## Data & State Model

- A round has screens, each with a name, a size, one or more candidates and the previous
  drawing. A round has one answer: `go`, `fix` or `none`. A rejection carries no choices.
- A round may carry up to three questions, written by the agent as plain HTML and shown in a
  document of their own. An answer is a remark that also holds what was asked and the value.
  Only a control the owner touched is an answer.
- Nothing is chosen for the owner. An empty note, or a candidate not chosen yet, is never sent
  as an approval; an answer with remarks says which candidate it still lacks.
- A page that cannot send says so: an exported file ends with "복사해서 대화창에 붙여 넣으시면
  끝납니다", and a Discord web view with the button to press there.
- Everything typed or chosen is kept at once and survives a reload and a restarted board.
- **Connection lost:** the answer can be copied as text instead. **Sending failed:** what was
  written stays, and the panel says so until the next try.

## Interaction Model

- There are no modes to learn. Pointing is asked for, happens once and ends by itself. A
  picture has nothing of its own to press, so a press there always means the place.
- Keys: `C` point, `B` before and after, `Esc` back out, arrows and Enter while pointing,
  arrows within a strip, Enter keeps a remark, Ctrl+Enter sends what is written. They go by
  the place of the key, so they work while a Korean input method is on. A screen in use keeps
  its own keys.
- The focus stays on what was pressed, and moves to the result after sending.

## Visual System

- Colours follow Tokyo Night, which 대협 named and which this desktop uses. They live as custom
  properties in `board-colors.css`, each with a light and a dark value, for the page and the
  questions alike.
- One meaning per colour: blue chooses and sends, amber is the owner's words and places, green
  is what was fixed.
- Text 14px on a PC and 16px on a phone, in rem; the panel is 340px wide. Whatever is pressed
  is at least 24px on a PC and 44px on a phone.
- On a phone the choices come above the drawing and the answer stays at the bottom edge, except
  on a window lower than 480px, where it would leave no room for the drawing. Questions follow
  the drawing there, and a line above it leads to them. While they are answered the drawing
  keeps the top third of the window.
- The place an answer changed comes into view by itself, on a phone in that top third.
- On a PC the answer stays at the bottom of the panel while longer questions scroll under it.

## Microcopy

- Korean, addressed to the owner. Buttons say what the owner would say ("이대로 만들어 줘",
  "전체적으로 별로"), and the board answers with what happens next.
- Candidates are letters and remarks are numbers, so neither is taken for the other.

## Do / Don't

- Do promise only what the page can show: the promise to fix a flaw everywhere is paid by the
  marked places of the next round.
- Don't add anything the owner has to read before answering. A question can always be left.
- Don't ask why a drawing was rejected.
- Don't put descriptions, rankings or the agent's own pick on the page.
- Do keep every look visible; 대협 dislikes things folded away.

## Decision Log & Open Questions

- 2026-11-24 — 대협 asked for thorough work on product-craft: web only, on A2UI v1.0, through
  the official a2ui skill instead of a generic one; custom catalog; live preview of adjustments; colour token, size nudge, align
  picker and region notes; a surface composed per round; dedicated functions. Replaced on
  2026-12-30, except the surface composed per round, which came back on 2026-12-31.
- 2026-11-24 — 대협: pins are amber and never read as candidate numbers. Kept: candidates are
  now letters, so pins carry the numbers 대협 lists remarks with.
- 2026-11-25 — 대협: the instruction for pointing stays in the panel only, with no banner on
  the candidate.
- 2026-12-30 — 대협 asked for a better made
  preview.
- 2026-12-30 — 대협 accepted the frame of the first drawing of this board.
  The names of its modes did not explain themselves,
  and pointing out every flaw on many screens
  would take too long. Hence no modes, one
  remark or one press as a whole answer, and three screens first.
- 2026-12-30 — Critique with `impeccable`, a design review and a browser measurement by two
  agents that did not see each other's findings. Not taken up: buttons for the next and
  previous screen, a fit or zoom switch for wide drawings on a phone, and choosing the parent
  of a pointed element.
- 2026-12-30 — 대협 chose "이 보드로 바꾸기" on a card that said the adjustment controls and the
  A2UI panel go with the previous board. The card did not say that an agent could then no longer
  put questions of its own into a round.
- 2026-12-30 — 대협 then said that A2UI had been there for the variety of its questions. Hence the
  questions of an agent, in any shape HTML has. They are not A2UI: its panel alone was 780 KB of
  script against a Discord web view of 1 MiB, needed packages installed first and a catalog
  read, and had no ranking; an agent already writes HTML.
- **Open:** none.
