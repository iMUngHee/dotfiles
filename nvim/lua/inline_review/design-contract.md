# design-contract.md — inline-review

## Scope & Inheritance

- Applies to: `nvim/lua/inline_review/` (Neovim in-editor review threads).
- Parent contract: none.
- Owner: 대협. Last updated: 2026-09-29.
- Medium: TUI (Neovim 0.11+ cell grid; sign column, extmarks, floating windows).

## Surface Type & Craft Profile

- Surface: editor overlay on the user's own code buffers plus one modal thread view and one picker list.
- Density: one header line per thread above its range; everything else on demand.
- Craft priorities: the code stays readable; state is readable without color; long Korean text breaks at 어절 boundaries.
- Anti-patterns: interleaving full threads into the code flow, color-only state, absolute RGB, guessed-width emoji.

## Product Context

- User: 대협, reviewing code an AI agent (Claude Code / Codex) writes or edits.
- Jobs: annotate a line or range; send all unsent notes to the agent as one prompt; see, at each location, the note and how the agent handled it; reply or resolve; browse the full feedback history.
- Success: after an agent pass, each thread shows the agent's handling at the code location it concerns, and the change since the comment is one keystroke away.
- Non-goals: PR hosting integration, multi-user review, syncing threads across worktrees.

## UX Model

- Primary object: a thread anchored to a file range. Entry point is the code (ART-001).
- Thread states: `draft` (my message not sent yet) → `sent` (waiting for the agent) → `answered` (waiting for me) → `resolved`. A reply returns a thread to `draft`.
- Screens: code buffer with lens headers; thread modal; history picker.
- History picker lists every thread including resolved and missing-file ones, filterable by state, jumping to the location on select.
- Threads belong to the branch they were written on. Headers, `]r`/`[r`, sending and bulk resolve cover the current branch only; switching branches switches the visible threads (`Review threads: <branch>` once per switch).
- A branch that no longer exists locally has its threads moved to the archive; archives untouched for 30 days are deleted. A live log over 512KB rotates **if it has a closed thread to leave behind**: open threads continue in a fresh log and the old file, with its resolved and deleted threads, moves to the same archive. Only resolved or deleted threads can leave, so a log of nothing but open threads keeps growing past 512KB rather than rotating into an archive that would hold the same live threads.
- The picker shows the current branch by default; `<C-a>` adds other branches and the archive, each entry tagged `[<branch>]` or `[archived: <branch>]`.

## Data & State Model

Event logs: `<git root or cwd>/.agents/state/review/<branch>.jsonl`, one per branch (`.detached.jsonl` for a detached HEAD), plus `archive/<branch>.jsonl`; a `.gitignore` containing `*` is created beside them. File names, the log header and archive rules live in the technical plan's Log Protocol.

| ev | writer | fields |
| --- | --- | --- |
| `comment` | nvim | `id, file, l:[s,e], snippet, body, ts` |
| `edit` | nvim | `id, seq, body, ts` (draft only, same message) |
| `sent` | nvim | `ids, ts` |
| `response` | agent via `cli.lua respond` | `id` (prompt token, e.g. `c3` or `c3.2`), `status: addressed\|declined\|question, summary, l?, anchor?, anchor_side?, removed?, file?, ts` (`anchor` = post-edit text of line `l[1]`; for removed ranges the line before the deletion point, `anchor_side` before\|after\|empty) |
| `reply` | nvim | `id, body, ts` |
| `log` | nvim | `id, branch, floor` (log identity; first one in the file wins) |
| `resolve` | nvim | `id` or `ids`, `ts` |
| `delete` | nvim | `id, ts` |
| `move` | nvim | `id, l, snippet, base, anchor_side?, removed?, file?, ts` (confirmed anchor) |

A response changes state only when its token matches the thread's latest user message and the thread is `sent` (or already `answered` for that same message, in which case the latest duplicate wins); otherwise it stays in history as `earlier round`. Full write/read/anchor rules live in the technical plan's Log Protocol.

| Context | State | What the user sees | Recovery |
| --- | --- | --- | --- |
| send | nothing in draft | `No draft comments to send` | — |
| send | clipboard unavailable | copied to the unnamed register, notice says so | paste from `"` |
| load | malformed log line | `inline-review: skipped malformed line <n>` once | fix or ignore the line |
| load | response for unknown id | warning naming the id | — |
| anchor | range moved | header follows extmark / agent `l` / snippet match | — |
| anchor | range not found | header at original line, `(location estimated)` | reply or resolve |
| anchor | text gone from its line and matching in more than one other place | header at the nearest match, `(location ambiguous)`; the position is **not** written back | move the thread by replying, or resolve it |
| anchor | range deleted | header at deletion point, `code removed`; modal shows the original snippet | resolve |
| file | file missing | picker only, `FILE MISSING`; modal opens with snippet | agent `file` re-targets |
| view | resolved | hidden inline by default; toggle shows them | `<leader>ah` |
| view | other branch | not shown inline, not sent; picker shows it with `<C-a>` | switch branch |
| bulk | no answered threads | `No answered threads to resolve` | — |
| picker | archived entry acted on | `Archived threads are read-only` | — |
| agent | log missing (branch archived) | CLI refuses (exit 1); nothing written | re-copy the prompt |
| agent | log id mismatch (rotated or another checkout) | CLI refuses (exit 2); nothing written | re-copy the prompt from the right checkout |
| agent | thread deleted in the editor | CLI refuses (exit 2) with `<id> was deleted in the editor; skip this token`; nothing written | none — the agent skips that token and says so, rather than retrying |

## Interaction Model

| Key | Mode | Action |
| --- | --- | --- |
| `<leader>aa` | n / x | add comment on current line / selection |
| `<leader>ae` | n | edit draft body at cursor |
| `<leader>ay` | n | copy all draft threads as prompt, mark sent |
| `<leader>aY` | n | re-copy threads still `sent` (agent session lost) |
| `<leader>ao` | n | open thread modal at cursor |
| `<leader>ar` / `ax` / `ad` | n | reply / resolve / delete (confirm only when an agent response exists) |
| `<leader>al` | n | history picker |
| `<leader>ah` | n | toggle resolved threads inline |
| `]r` / `[r` | n | next / previous thread in buffer |
| `<leader>aX` | n | resolve every answered thread of the current branch after `Resolve <n> answered threads (<ids>)?` |

Inside the picker: `<Tab>` selects, `<C-x>` resolves the selection (`Resolved <n> threads (<ids>)`), `<C-a>` toggles other branches and the archive.

Inside the modal: `r` reply, `x` resolve, `e` edit, `d` delete, `]r` next, `q` / `<Esc>` close and return focus to the code window. `<leader>l` / `<leader>L` keep their existing behavior.

## Visual System

Art direction: review lens — a header line above the range tells what is there; reading happens in a focused modal.

- Color authority is the user's colorscheme; every group is a default link, never a hex value.
- `InlineReviewDraft` → `DiagnosticHint`, `InlineReviewSent` → `Comment`, `InlineReviewAddressed` → `DiagnosticOk`, `InlineReviewQuestion` → `DiagnosticWarn`, `InlineReviewDeclined` → `DiagnosticInfo`, `InlineReviewRange` → `CursorLine`, `InlineReviewRemoved` → `DiagnosticWarn`.
- Hierarchy comes from position (header above range), uppercase state word, and the modal's labelled column. Motion: N/A.

## Component Rules

- Lens header: `virt_lines_above` at range start — `-- <id>  <STATE>[ · code removed]  <who>: <summary>`; `--` in `NonText`, id and summary in `Comment`, state word in its state group; summary truncated at an 어절 boundary with `...`.
- Range marks: sign `|` on each range line, priority 5 (gitsigns and diagnostics win on shared lines); `answered` ranges also get `InlineReviewRange` line highlight. Removed ranges get neither.
- Modal: `relative=editor`, row 1, col 3, width `columns - 8`, `border=rounded`, 1-cell left padding, filetype `inline_review` (excluded from marks.nvim), window-local `scrolloff=0` while open. Title ` review · <path>:<s>-<e> ` or ` review · <path>:<l> (code removed) `; footer ` r reply  x resolve  e edit  d delete  ]r next  q close `.
- Modal body: header `<id>  <STATE> · <status>`, then messages with an 8-cell `you`/`agent` label column (`Title` / state group), body wrapped at 어절 boundaries, then the change since comment.
- Change since comment: side-by-side `at comment | now` when `columns >= 120`, unified diff below; `DiffDelete` / `DiffAdd`; code truncated by cell width keeping indentation; removed code shows `(removed)` on the now side.
- Input: `vim.ui.input` (dressing) with prompts `Comment @<path>#L<s>-<e>: `, `Edit <id>: `, `Reply <id>: `.
- Picker: Telescope, entries `<STATE>  <id>  <path>:<s>-<e>  <summary>`, `FILE MISSING` for absent files, preview in modal layout.
- Feedback: `vim.notify`, e.g. `Copied 3 comments (c3, c5, c8)`.

## Responsive & Accessibility

- Adaptation axis: columns × rows. Inspected extremes: 80x24 and 160x40.
- Diff layout switches at 120 columns; header summaries truncate to the window width.
- State is always a word; color only reinforces it. Every action has a key listed in the modal footer or which-key descriptions.
- Hangul occupies two cells; truncation and wrapping measure with `nvim_strwidth`.

## Performance & Formatting

- The log is re-read on fs_event and `FocusGained`; rendering is limited to loaded buffers.
- Line ranges print as `L<s>` or `L<s>-<e>`; paths are repo-root relative, symlinks resolved.

## Microcopy

English UI copy to match existing notifications (`Copied: @path`); comment bodies stay as typed.
Prompt head: `Review comments — handle each with the inline-review skill, then record one response per token with its respond command (log: <absolute log path>, id: <log id>)`.
`Review threads: <branch>`, `Resolve <n> answered threads (<ids>)?`, `Resolved <n> threads (<ids>)`, `No answered threads to resolve`, `Archived threads are read-only`.
`No draft comments to send`, `Copied <n> comments (<ids>)`, `Copied <n> sent comments (<ids>)`, `code removed`, `(location estimated)`, `FILE MISSING`, `Delete <id> and its agent responses?`.

## Do / Don't

- Do keep the code's own lines untouched; only one header line per thread enters the flow.
- Do yield the sign column to gitsigns and diagnostics on shared lines.
- Don't inline full threads or diffs into the buffer.
- Don't signal state with color alone or with glyphs of guessed width.

## Artifact Ledger

| ART ID | Path | Revision | Selection | Covers | States / extremes | Status | Supersedes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ART-001 | .agents/plans/artifacts/nvim-review-comments/exp-A-inline.txt | 465238b26d64 | ART-001 | OBL-001–OBL-013 structure | answered@default | selected | — |
| ART-002 | .agents/plans/artifacts/nvim-review-comments/exp-B-panel.txt | 2d283bffe0c4 | — | — | answered@default | exploratory | — |
| ART-003 | .agents/plans/artifacts/nvim-review-comments/exp-C-round.txt | f7ddf7116dd0 | — | — | answered@default | exploratory | — |
| ART-004 | .agents/plans/artifacts/nvim-review-comments/interface-ART-004.html | 40a2bb68a372 | — | — | default, detail @80x24, 160x40 | exploratory | — |
| ART-005 | .agents/plans/artifacts/nvim-review-comments/interface-ART-005.html | 13714b654df2 | — | — | default, detail @80x24, 160x40 | exploratory | — |
| ART-006 | .agents/plans/artifacts/nvim-review-comments/interface-ART-006.html | 6e0b107a23ae | ART-006 | OBL-101–OBL-107 | default, detail, removed, removed-detail @80x24, 160x40 | selected | — |

## Implementation Bridge

Build authorized 2026-09-29 (by 대협), plan `.agents/plans/2026-09-29-nvim-review-comments.md`.

| Contract rule | Existing primitive / new code | Where |
| --- | --- | --- |
| State colors | default hl links re-applied on `:colorscheme` via `utils.palette.on_colorscheme` | `view.lua` `M.LINKS`, `init.lua` `M.setup` |
| Lens header | `virt_lines_above` extmark; line 1 forced visible with window `topfill` | `view.lua` `M.render` |
| Range marks | sign `|` priority 5 (gitsigns 6 and diagnostics 10 win on shared lines), `line_hl_group` for answered | `view.lua` `M.render` |
| Modal | `nvim_open_win` editor-relative, `border = "rounded"` as in diagnostic/telescope/dressing; filetype `inline_review` excluded in marks.nvim | `view.lua` `M.open_modal`, `plugins/20_ui.lua` |
| Diff layout | side-by-side when the content width is >= 110 (a 120-column editor's modal), unified below; `vim.text.diff` with a `vim.diff` fallback for 0.11 | `view.lua` `diff_rows` |
| Input | `vim.ui.input` (dressing) with context captured before the prompt | `init.lua` `M.add` / `M.edit` / `M.reply` |
| Picker | telescope `pickers` + `new_buffer_previewer` reusing the modal rows | `init.lua` `M.list` |
| Feedback | `vim.notify` (noice) | `init.lua` |
| Clipboard | `provider#clipboard#Executable()` decides; `has("clipboard")` stays 1 without a provider in 0.12 | `init.lua` `has_clipboard` |
| Log protocol | lock, tail repair, single write, fold, anchors — shared by nvim and the agent CLI | `store.lua`, `cli.lua` |
| Buffer/disk sync | content comparison after decoding fileencoding, BOM, fileformat and `eol` (plain string equality in place of the planned sha256 — same outcome, no hashing) | `view.lua` `M.synced` |

Verification commands (from the repository root):

- `nvim --headless -u NONE --cmd "set rtp^=nvim" -l nvim/tests/inline_review_spec.lua` → `ALL PASS (36)`
- `~/.local/share/nvim/mason/bin/stylua --check nvim/lua/inline_review nvim/lua/utils/file_ref.lua nvim/tests` → exit 0
- `lua-language-server --check nvim/lua/inline_review --configpath <luarc with the after/lsp/lua_ls.lua settings> --checklevel=Warning` → no problems
- Render: tmux 80x24 / 160x40 (plus 120x30 / 119x30 for the diff boundary) with `XDG_CONFIG_HOME=<worktree>` against fixture repos; captures in `.agents/plans/artifacts/nvim-review-comments/implementation-render.html` (revision 3dbe205fbc46).

Surface Obligations:

| ID | Stage | Obligation | Derives from | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| OBL-201 | implementation | Add / edit / reply / delete through captured-context `vim.ui.input`; empty input creates nothing; edit refused once the draft moved on, text kept in `"` | OBL-001, OBL-002, OBL-108 | code:nvim/lua/inline_review/init.lua:337, test:e2e comment→copy, e2e edit refused, render:implementation-render.html#default | PASS |
| OBL-202 | implementation | Copy drafts as one prompt and record `sent` in one locked step; re-copy sent; clipboard fallback and notices | OBL-003, OBL-004, OBL-110 | code:nvim/lua/inline_review/init.lua:473, code:nvim/lua/inline_review/store.lua:420, test:prompt tokens, e2e copy, e2e no clipboard | PASS |
| OBL-203 | implementation | Lens header per thread with STATE word, flags, 어절 truncation, stacked count, line-1 topfill | OBL-005, OBL-012, OBL-101, OBL-102 | code:nvim/lua/inline_review/view.lua:322, test:lens truncation, e2e line 1 topfill, render:implementation-render.html#default@80,#after-gg@80 | PASS |
| OBL-204 | implementation | Range signs yield to gitsigns and diagnostics; answered ranges tinted | OBL-103 | code:nvim/lua/inline_review/view.lua:379, render:implementation-render.html#default@160 (L13 diagnostic sign wins, tint on c3/c5) | PASS |
| OBL-205 | implementation | Thread modal: geometry, title, footer keys, 8-cell labels, diff switch at content width 110, focus restore, scrolloff 0 while open, no marks.nvim `.` | OBL-006, OBL-104, OBL-105, OBL-107 | code:nvim/lua/inline_review/view.lua:553, code:nvim/lua/plugins/20_ui.lua:325, render:implementation-render.html#detail@80,@160,@120,@119 | PASS |
| OBL-206 | implementation | Removed range: point anchor with context line, `code removed` header, `(code removed)` title, `(removed)` now side | OBL-014, OBL-106 | code:nvim/lua/inline_review/view.lua:159, test:anchor removed middle/end/top, render:implementation-render.html#removed@80,#removed-detail@80 | PASS |
| OBL-207 | implementation | `]r`/`[r` wrap through threads; resolved hidden until `<leader>ah`; all `<leader>a` keys and `:InlineReviewUnlock` registered, `<leader>l`/`L` unchanged | OBL-007, OBL-010, OBL-013 | code:nvim/lua/inline_review/init.lua:689, test:e2e ]r/[r and toggle, test:file_ref characterization | PASS |
| OBL-208 | implementation | Telescope list with state/id/path columns, `FILE MISSING`, modal-layout preview, jump on select | OBL-008, OBL-109, OBL-011 | code:nvim/lua/inline_review/init.lua:599, render:implementation-render.html#picker@80,@160 | PASS |
| OBL-209 | implementation | Log protocol (lock, tail repair, single write, fold rules, move with base, sync-gated anchors, watcher with checktime) | OBL-009, OBL-011, OBL-014 | code:nvim/lua/inline_review/store.lua:354, code:nvim/lua/inline_review/view.lua:204, code:nvim/lua/inline_review/init.lua:206, test:integrity, anchor, sync, e2e | PASS |

Craft findings found and fixed during implementation: line-1 header invisible without topfill (degrades the task — also present in ART-006, missed at selection); preview diff cut to unreadable at 160 columns because the switch used the editor width (degrades the task); `...` after a sentence mark and misaligned `FILE MISSING` column (polish).


### Follow-up: branch logs, rotation, bulk resolve (plan `2026-09-29-inline-review-followups`)

Build authorized 2026-09-30 ("ㅇㅇ ㄱㄱ").

| Contract rule | Existing primitive / new code | Where |
| --- | --- | --- |
| Branch logs | percent-encoded names (upper case too), `.detached`, full-hash shortening — `vim.fn.sha256` because Neovim has no sha1 (plan said sha1) | `store.lua` `M.encode` |
| Log identity and writes | header event, `expect_id` / `check` / `create=false` checked under the lock before any byte changes; header written only together with an event | `store.lua` `M.transact` |
| Rotation | tmp → hard link (`vim.uv.fs_link`) → atomic rename; recovery drops tmp and unpublished links; `origin` kept on copied events | `store.lua` `rotate`, `recover` |
| Ended branches, prune | refs ∪ worktree branches, re-checked under the lock; mtime set before rename; prune skips shared inodes | `store.lua` `M.archive_ended`, `M.prune` |
| Current branch | `git rev-parse --absolute-git-dir` once, then the HEAD file; unreadable HEAD refuses writes | `init.lua` `current_branch` |
| Deferred actions | (log, id, branch) captured at start, verified under the lock; typed text kept in `"` on refusal | `init.lua` `commit` |
| Position across rotation | tracked entries keep `gen` and `origin`; same origin adopts the new generation without re-resolving | `view.lua` `M.render` |
| Bulk resolve | `vim.fn.confirm` then one `resolve{ids}`, re-filtered under the lock | `init.lua` `M.resolve_answered` |
| Picker | telescope multi-select, `<C-x>` / `<C-a>` mappings, tag placed before the path so it survives 80 columns | `init.lua` `M.entries`, `M.list` |
| Agent CLI | `--log` / `--log-id`, never creates files; rtp prepended so a checkout runs its own modules | `cli.lua` |

Deviation from the plan's wording: when a rotation only renumbers the same evidence, the lens shows no `(pending reload)` — there is nothing pending; the label stays for a genuinely new response on a dirty buffer (spec covers both).

Verification: spec `ALL PASS (61)` with every name in `REQUIRED` run; stylua exit 0; lua-language-server no problems; render `.agents/plans/artifacts/nvim-review-comments/followups-render.html` (revision a36a7ac54562).

| ID | Stage | Obligation | Derives from | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| OBL-210 | implementation | Branch-scoped logs, switch detection and announcement, detached/unreadable HEAD, linked worktrees | OBL-015 | code:nvim/lua/inline_review/init.lua:48, test:e2e threads follow the branch, e2e linked worktrees, e2e detached HEAD | PASS |
| OBL-211 | implementation | Rotation at 512KB, recovery, ended-branch archive, 30-day prune, legacy migration | OBL-016 | code:nvim/lua/inline_review/store.lua:491, code:nvim/lua/inline_review/store.lua:724, test:rotate:*, ended:*, legacy:* | PASS |
| OBL-212 | implementation | `<leader>aX` with confirmation and re-filtering; picker multi-select `<C-x>`; archived read-only | OBL-017 | code:nvim/lua/inline_review/init.lua:581, test:bulk, picker | PASS |
| OBL-213 | implementation | Prompt head with absolute log path and id; CLI refuses missing log (exit 1) and id mismatch (exit 2) without writing; cross-checkout response lands in the prompt's log | OBL-018 | code:nvim/lua/inline_review/cli.lua:132, code:nvim/lua/inline_review/init.lua:666, test:cli refuses, cli another checkout | PASS |
| OBL-214 | implementation | Picker tags `[<branch>]` / `[archived: <branch>]`, current branch first, `<C-a>` toggle, columns kept | OBL-111 | code:nvim/lua/inline_review/init.lua:797, render:followups-render.html#picker@80,@160,#picker-all@80,@160 | PASS |
| OBL-215 | implementation | Tracked positions survive rotations (one or two before refresh) in dirty buffers; stale moves refused | OBL-015, OBL-009 | code:nvim/lua/inline_review/view.lua:348, test:e2e rotation keeps the tracked line, e2e new response pending | PASS |

Craft findings (follow-up): `<C-a>` listed another branch first and put the cursor on it (degrades the task — fixed by ordering current, other, archive); archive tag cut at 80 columns (polish — moved before the path).

## Decision Log & Open Questions

- 2026-09-29 — Storage: append-only JSONL event log (chosen over single JSON / chat-only replies). Plugin lives in dotfiles as a local module.
- 2026-09-29 — Experience structure ART-001 over ART-002 (panel) and ART-003 (round document). Answers: sent state added, resolved hidden by default, drafts editable, `<leader>a` prefix.
- 2026-09-29 — Direction ART-006 over ART-004 (margin note) and ART-005 (interleaved). First pick at revision 588a01b11c17 was refused as ARTIFACT DRIFT after regeneration; re-selected at 6e0b107a23ae.
- 2026-09-29 — Plan review R1 (technical): prompt tokens gain a message sequence (`c3.2`), nvim records confirmed anchors as `move` events, stale responses stay in history only. No user-visible flow change beyond `earlier round` labelling in the thread history.
- 2026-09-29 — OBL-014 (code-removed handling) and build approved by 대협.
- 2026-09-29 — Focused Delta (follow-up plan inline-review-followups), approved section by section ("ㅇㅇ"): threads scoped to branch-specific logs, ended branches archived (30-day retention), 512KB rotation, bulk resolve via `<leader>aX` and picker multi-select, prompt carries the absolute log path and log id. Branch names are percent-encoded into file names.
- 2026-09-29 — Implementation rows OBL-201–OBL-209 are recorded under Implementation Bridge (the planning-time PENDING placeholder was removed).

Surface Obligations:

| ID | Stage | Obligation | Derives from | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| OBL-001 | experience | Comment on current line (n) or selection (x) creates a draft thread shown at once; empty input or cancel creates nothing | — | artifact:ART-001#answered@default | PASS |
| OBL-002 | experience | Draft body is editable until sent; delete confirms only when an agent response exists | — | captured:payload draft-edit | PASS |
| OBL-003 | experience | Copy sends draft threads (new comments and replies) as `[id] @file#Lcur body` with log path and skill instruction, marks them sent, reports `Copied N (ids)`; nothing to send reports `No draft comments to send` | — | captured:payload sent-state | PASS |
| OBL-004 | experience | A separate action re-copies threads still `sent` | OBL-003 | captured:payload sent-state | PASS |
| OBL-005 | experience | Each unresolved thread shows state and latest message summary at its location; several on one line show a count | — | artifact:ART-001#answered@default | PASS |
| OBL-006 | experience | Thread view: full chronological history, change since comment, keyboard reply/resolve/edit/delete/close | — | artifact:ART-001#answered@default | PASS |
| OBL-007 | experience | `]r` / `[r` move between threads in the buffer | — | captured:payload keymap-prefix | PASS |
| OBL-008 | experience | History list of all threads, state filter, jump on select | — | artifact:ART-001 | PASS |
| OBL-009 | experience | Agent appends appear without manual refresh; reload re-anchors via agent `l`, then snippet, then `(location estimated)` | — | disclosed inference | PASS |
| OBL-010 | experience | Resolved threads hidden inline by default, toggle shows them | — | captured:payload resolved-inline | PASS |
| OBL-011 | experience | Malformed line warned once with line number; unknown id warned; missing file listed as `FILE MISSING`; clipboard failure falls back to unnamed register | — | disclosed inference | PASS |
| OBL-012 | experience | Long Korean text truncates inline at 어절 boundary with `...`; full text wraps at 어절 in the thread view | — | quality-floor Text Setting | PASS |
| OBL-013 | experience | All actions on `<leader>a` keys (aa, ae, ay, aY, ao, ar, ax, ad, al, ah); `<leader>l`/`L` preserved | — | captured:nvim/lua/common/mappings.lua:137 | PASS |
| OBL-014 | experience | Deleted range keeps its thread at the deletion point marked `code removed`; reload uses agent `removed`+`l`, then snippet, then `(location estimated)`; missing file shows in the picker only, agent `file` re-targets | OBL-009 | artifact:ART-006#removed@80x24 | PASS |
| OBL-101 | interface | Lens header above range start with id, STATE word, optional `code removed`, who and 어절-truncated summary | OBL-005, OBL-012 | artifact:ART-006#default@80x24 | PASS |
| OBL-102 | interface | State as words; color via default links to Hint/Comment/Ok/Warn/Info, no hex | OBL-005 | artifact:ART-006#default@160x40 | PASS |
| OBL-103 | interface | Range sign `\|` priority 5 yielding to gitsigns and diagnostics; answered ranges tinted `InlineReviewRange` | OBL-005 | artifact:ART-006#default@80x24 | PASS |
| OBL-104 | interface | Modal geometry, rounded border, padding, title and footer keys; 8-cell label column; 어절 wrapping | OBL-006, OBL-012 | artifact:ART-006#detail@80x24, #detail@160x40 | PASS |
| OBL-105 | interface | Side-by-side diff at >= 120 columns, unified below; indentation-preserving code truncation | OBL-006 | artifact:ART-006#detail@80x24, #detail@160x40 | PASS |
| OBL-106 | interface | Removed state: header only, title `:<l> (code removed)`, now side `(removed)` | OBL-014 | artifact:ART-006#removed-detail@80x24, @160x40 | PASS |
| OBL-107 | interface | Modal owns key scope, q/Esc restore focus, window-local scrolloff=0, filetype excluded from marks.nvim | OBL-006, OBL-013 | critique:ART-006 first-render mark and scroll defects | PASS |
| OBL-108 | interface | Input through `vim.ui.input` with `Comment @<path>#L<s>-<e>: ` / `Edit <id>: ` / `Reply <id>: ` | OBL-001, OBL-002 | captured:nvim/lua/plugins/20_ui.lua:230 | PASS |
| OBL-109 | interface | Telescope picker `<STATE>  <id>  <path>:<s>-<e>  <summary>`, `FILE MISSING`, modal-layout preview | OBL-008 | captured:nvim/lua/plugins/40_telescope.lua | PASS |
| OBL-110 | interface | `vim.notify` feedback strings per Microcopy | OBL-003, OBL-011 | captured:nvim/lua/common/mappings.lua:118 | PASS |
| OBL-015 | experience | Threads belong to their branch: headers, `]r`/`[r`, send and bulk resolve cover the current branch only; a branch switch swaps the visible threads and notifies `Review threads: <branch>` once | OBL-005, OBL-003 | captured:conversation section A1 ("ㅇㅇ") | PASS |
| OBL-016 | experience | Ended branches' threads move to the archive, deleted after 30 days untouched; a live log over 512KB rotates, archiving its resolved/deleted threads | OBL-008 | captured:conversation section A1, B3, B4 | PASS |
| OBL-017 | experience | `<leader>aX` resolves every answered thread of the current branch after `Resolve <n> answered threads (<ids>)?`; picker `<Tab>` + `<C-x>` resolves the selection; archived entries are read-only | OBL-006 | captured:conversation section A2, A3 | PASS |
| OBL-018 | experience | The prompt head carries the absolute log path and log id; the agent CLI refuses a missing log or mismatched id and writes nothing | OBL-003 | captured:conversation section A4, repro 2026-09-29 | PASS |
| OBL-111 | interface | Picker keeps its columns and adds a `[<branch>]` / `[archived: <branch>]` tag; `<C-a>` toggles other branches and the archive; selection uses telescope's multi-select marker | OBL-015, OBL-016, OBL-109 | captured:nvim/lua/plugins/40_telescope.lua, contract Component Rules picker | PASS |

Approvals:

- experience_approved: ART-001 — 대협 finds the flow easier to follow with the code at the center
- direction_selected: ART-006 — 대협 prefers the one that opens a modal
- build_authorized: plan nvim-review-comments — approved by 대협 (2026-09-29; also approves OBL-014)
- experience_approved (Focused Delta, plan inline-review-followups): sections A1–A4 — "ㅇㅇ"
- build_authorized (plan inline-review-followups): "ㅇㅇ ㄱㄱ" (2026-09-30)
