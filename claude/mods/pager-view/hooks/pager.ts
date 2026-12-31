// Pure readers for pager-view: what the pager CLI prints, turned into this
// session's name, its conversation and its peers. register.tsx does the I/O.

import type { Entry, Peer, Tally } from '../types'

export type { Entry, Peer }

/** What one `$.process.run` answered, the fields these readers look at. */
export type Run = {
  exitCode: number
  stdout: string
  stderr: string
  isStdoutTruncated?: boolean
}

export type Failure = { error: string }

/** The run's failure, if it failed: a non-zero exit or output cut short. */
export function failureOf(run: Run): string | undefined {
  if (run.isStdoutTruncated) return 'output truncated'
  if (run.exitCode !== 0) {
    return run.stderr.trim().split('\n').at(-1) || `exit ${run.exitCode}`
  }
  return undefined
}

/** A run that never started because `pager` is not installed. */
export function isMissing(run: Run): boolean {
  return run.exitCode === -1 && /ENOENT|not found|No such file/i.test(run.stderr)
}

/**
 * `pager whoami --session <id>`: the `name:` line, or null when it has none.
 *
 * Only the first whitespace-separated field is the name, and `none` is not a
 * name. An unnamed session makes whoami print a sentence, not a blank —
 * `name:    none — it is assigned once a hook runs with the host detected` —
 * so taking the rest of the line draws that whole sentence where the name goes
 * and never reaches the `null` branch the band and pane check for. Both guards
 * were in the statusline this mod replaced; they are the same two.
 */
export function nameOf(run: Run): string | null | Failure {
  const failure = failureOf(run)
  if (failure) return { error: failure }
  const line = run.stdout.split('\n').find(one => /^name:/.test(one))
  const name = line?.replace(/^name:\s*/, '').trim().split(/\s+/)[0]
  if (!name || name === 'none') return null
  return name
}

/** `pager ls -json --session <id>`: the ids of the messages addressed to this session, under any of its names. */
export function inboundOf(text: string): Set<number> | Failure {
  const unexpected = { error: 'unexpected ls output' }
  let rows: unknown
  try {
    rows = JSON.parse(text)
  } catch {
    return unexpected
  }
  if (!Array.isArray(rows)) return unexpected
  const ids = new Set<number>()
  for (const row of rows as ({ id?: unknown } | null)[]) {
    if (typeof row?.id !== 'number') return unexpected
    ids.add(row.id)
  }
  return ids
}

/** A message as `pager export` writes it, the fields read here. */
export type Exported = {
  id: number
  created_at: string
  alias: string
  /** Null for mail from outside any session. */
  sender_session: string | null
  sender_label: string
  origin: string
  body: string
}

function isExported(row: Partial<Record<keyof Exported, unknown>>): row is Exported {
  return (
    typeof row.id === 'number' &&
    (row.sender_session === null || typeof row.sender_session === 'string') &&
    [row.created_at, row.alias, row.sender_label, row.origin, row.body].every(field => typeof field === 'string')
  )
}

/** One line of `pager export` JSONL: its version-1 row, or null for a blank line or another version. */
export function rowOf(line: string): Exported | null | Failure {
  if (line.trim() === '') return null
  try {
    const row = JSON.parse(line) as Partial<Record<keyof Exported | 'v', unknown>>
    if (row.v !== 1) return null
    return isExported(row) ? row : { error: 'unexpected export line' }
  } catch {
    return { error: 'unreadable export line' }
  }
}

/** The most of a body kept and drawn; the rest is named, with the way to read it. */
export const BODY_CAP = 6_000

/** Keep the sender's summary separate from details, even when the pane is wide. */
export function flatOf(body: string): string {
  const text = body.trim()
  const line = text.split(/[\r\n]/, 1)[0]!.trimEnd()
  const chars = Array.from(line)
  if (chars.length > 60) return chars.slice(0, 59).join('') + '…'
  return line === text ? line : line + ' …'
}

/** This session's conversation: what it received (by id) and what it sent. */
export function conversationOf(
  rows: readonly Exported[],
  inbound: ReadonlySet<number>,
  sessionId: string,
): Entry[] {
  const entries: Entry[] = []
  for (const row of rows) {
    const { id, body } = row
    const isOut = row.sender_session === sessionId
    const isIn = inbound.has(id)
    if (!isOut && !isIn) continue
    entries.push({
      id,
      at: row.created_at,
      direction: isIn ? 'in' : 'out',
      peer: isIn ? row.sender_label || 'unknown' : row.alias || 'unknown',
      body: body.slice(0, BODY_CAP),
      length: body.length,
      isHuman: row.origin === 'human',
    })
  }
  return entries.sort((a, b) => a.at.localeCompare(b.at) || a.id - b.id)
}

/** `pager who`: NAME TOOL ROOT HOST LAST, HOST being live, gone or unknown. */
export function peersOf(run: Run): Peer[] | Failure {
  const failure = failureOf(run)
  if (failure) return { error: failure }
  const lines = run.stdout.split('\n').filter(line => line.trim() !== '')
  if (lines.length === 0) return []
  if (!/^NAME\s+TOOL\b/.test(lines[0]!)) return { error: 'unexpected who output' }
  const peers: Peer[] = []
  for (const line of lines.slice(1)) {
    const m = /^(\S+)\s+(\S+)\s+(.+?)\s+(live|gone|unknown)\s+(.+)$/.exec(line.trim())
    if (m) peers.push({ name: m[1]!, tool: m[2]!, root: m[3]!, host: m[4]!, last: m[5]!.trim() })
  }
  return peers
}

/**
 * pager's roster with live hosts first and the home folder shown as `~`. The pane
 * looks a peer up in it by name; the order of the chats is `roomsOf`'s.
 */
export function rosterOf(peers: readonly Peer[], home: string): Peer[] {
  const tilde = (root: string) =>
    // `\` too: on Windows pager prints roots as C:\Users\...
    home !== '' && (root === home || root.startsWith(`${home}/`) || root.startsWith(`${home}\\`))
      ? `~${root.slice(home.length)}`
      : root
  const live = peers.filter(peer => peer.host === 'live')
  const rest = peers.filter(peer => peer.host !== 'live')
  return [...live, ...rest].map(peer => ({ ...peer, root: tilde(peer.root) }))
}

/** The highest inbound id, the baseline a look at the pane moves to. */
export function newestOf(inbound: ReadonlySet<number>): number {
  let max = 0
  for (const id of inbound) if (id > max) max = id
  return max
}

export function newCountOf(inbound: ReadonlySet<number>, baseline: number): number {
  let count = 0
  for (const id of inbound) if (id > baseline) count += 1
  return count
}

const two = (n: number) => String(n).padStart(2, '0')

/** `2026-10-07T05:48:19.655Z` → `14:48` in the host's time zone; `--:--` for a bad time. */
export function clockOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--:--'
  return `${two(date.getHours())}:${two(date.getMinutes())}`
}

/** `2026-10-07T05:48:19.655Z` → `10-07` in the host's time zone; `--` for a bad time. */
export function dayOf(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '--'
  return `${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** One chat of the /pager list: a peer this session has messages with. */
export type Room = {
  name: string
  /** pager's roster row for the peer; null once the peer left the roster. */
  peer: Peer | null
  /** The newest message with the peer. */
  last: Entry
}

/**
 * The chats: the conversations by their newest message, newest first. A peer
 * pager lists but this session never talked with is no room; `self` is this
 * session's name, which is the pane's header and never a room either.
 */
export function roomsOf(entries: readonly Entry[], peers: readonly Peer[], self: string): Room[] {
  const lastOf = new Map<string, Entry>()
  // Oldest first, so the last write per peer is its newest message.
  for (const entry of entries) if (entry.peer !== self) lastOf.set(entry.peer, entry)
  const peerOf = new Map(peers.map(peer => [peer.name, peer]))
  return [...lastOf.values()]
    .sort((a, b) => b.at.localeCompare(a.at) || b.id - a.id)
    .map(last => ({ name: last.peer, peer: peerOf.get(last.peer) ?? null, last }))
}

/** How far apart two messages of one side may be and still share a sender line. */
const RUN_MS = 10 * 60_000

/**
 * The ids that open a run: the first message, a change of side, a gap past ten
 * minutes, a change of day, and `firstNew`, the message the `new` divider sits
 * above. A run draws its sender line once.
 */
export function runStartsOf(entries: readonly Entry[], firstNew: number | null): Set<number> {
  const starts = new Set<number>()
  let prev: Entry | null = null
  for (const entry of entries) {
    const gap = prev === null ? Number.NaN : Date.parse(entry.at) - Date.parse(prev.at)
    const isSameRun =
      prev !== null &&
      prev.direction === entry.direction &&
      gap <= RUN_MS &&
      dayOf(prev.at) === dayOf(entry.at) &&
      entry.id !== firstNew
    if (!isSameRun) starts.add(entry.id)
    prev = entry
  }
  return starts
}

/**
 * The per-room seen map after a refresh: the last inbound id counted as read,
 * per peer. A room met for the first time starts at `prior`, the session's
 * baseline before this refresh moved it, so mail from before the session's
 * first look is not unread; the room `open` in the pane moves to its newest.
 */
export function seenOf(
  stored: Readonly<Record<string, number>>,
  entries: readonly Entry[],
  prior: number,
  open: string | null,
): Record<string, number> {
  const seen: Record<string, number> = { ...stored }
  for (const entry of entries) {
    if (entry.direction !== 'in') continue
    const mark = seen[entry.peer] ?? prior
    seen[entry.peer] = entry.peer === open ? Math.max(mark, entry.id) : mark
  }
  return seen
}

/** Each room's figures over the whole conversation; a peer absent from `seen` has nothing unread. */
export function talliesOf(entries: readonly Entry[], seen: Readonly<Record<string, number>>): Record<string, Tally> {
  const tallies: Record<string, Tally> = {}
  for (const entry of entries) {
    const tally = (tallies[entry.peer] ??= { total: 0, newestIn: 0, unread: 0, firstUnread: null })
    tally.total += 1
    if (entry.direction !== 'in') continue
    tally.newestIn = Math.max(tally.newestIn, entry.id)
    if (entry.id <= (seen[entry.peer] ?? Number.POSITIVE_INFINITY)) continue
    tally.unread += 1
    tally.firstUnread ??= entry.id
  }
  return tallies
}

/** The newest `count` messages of every room, in the order given, so no busy room pushes another's out. */
export function keptOf(entries: readonly Entry[], count: number): Entry[] {
  const taken = new Map<string, number>()
  return entries
    .toReversed()
    .filter(entry => {
      const nth = (taken.get(entry.peer) ?? 0) + 1
      taken.set(entry.peer, nth)
      return nth <= count
    })
    .reverse()
}

/** Whether a code point takes two terminal cells (East Asian Wide and Fullwidth, emoji). */
function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) ||
    (code >= 0x2e80 && code <= 0x303e) ||
    (code >= 0x3041 && code <= 0x33ff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0xa000 && code <= 0xa4cf) ||
    (code >= 0xa960 && code <= 0xa97f) ||
    (code >= 0xac00 && code <= 0xd7a3) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0xfe30 && code <= 0xfe4f) ||
    (code >= 0xff00 && code <= 0xff60) ||
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f64f) ||
    (code >= 0x1f680 && code <= 0x1f6ff) ||
    (code >= 0x1f900 && code <= 0x1f9ff) ||
    (code >= 0x1fa70 && code <= 0x1faff) ||
    (code >= 0x20000 && code <= 0x3fffd)
  )
}

/** Combining marks, zero-width spaces and joiners, variation selectors: no cell of their own. */
function isZeroWidth(code: number): boolean {
  return (
    (code >= 0x0300 && code <= 0x036f) ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x20d0 && code <= 0x20ff) ||
    (code >= 0xfe00 && code <= 0xfe0f)
  )
}

const cellOf = (char: string) => {
  const code = char.codePointAt(0) ?? 0
  return isZeroWidth(code) ? 0 : isWide(code) ? 2 : 1
}

/** The terminal cells a string takes: a Hangul syllable two, a Latin letter one. */
export function cellsOf(text: string): number {
  let cells = 0
  for (const char of text) cells += cellOf(char)
  return cells
}

/** A message folds past this many rows. */
export const FOLD_LINES = 8

/** What a folded message draws: `text`, and how many more rows it takes whole (0 when whole). */
export type Fold = { text: string; hidden: number }

/**
 * Where each row of `line` starts when the terminal wraps it at `room` cells,
 * as it wraps a Markdown paragraph (wrap-ansi, trim off and hard on; measured
 * in a 53-column dock on 2026-11-02): word by word at spaces, the space before
 * a word kept on the row it ends, except after a full row, which the next row
 * opens with; a word wider than a row starts on the next row when that saves
 * one, then breaks every `room` cells.
 */
function rowStartsOf(line: string, room: number): number[] {
  const starts = [0]
  let used = 0
  let at = 0
  for (const [index, word] of line.split(' ').entries()) {
    if (index > 0) {
      if (used >= room) {
        starts.push(at - 1)
        used = 0
      }
      used += 1
    }
    const cells = cellsOf(word)
    if (cells <= room) {
      if (used + cells > room && used > 0 && cells > 0) {
        starts.push(at)
        used = 0
      }
      used += cells
    } else {
      if (Math.floor((cells - 1) / room) < 1 + Math.floor((cells - (room - used) - 1) / room)) {
        starts.push(at)
        used = 0
      }
      let next = at
      for (const char of word) {
        if (used + cellOf(char) > room) {
          starts.push(next)
          used = 0
        }
        used += cellOf(char)
        next += char.length
        if (used === room && next < at + word.length) {
          starts.push(next)
          used = 0
        }
      }
    }
    at += word.length + 1
  }
  return starts
}

/** A code fence line; its first group is the run of backticks or tildes that opens or closes it. */
const FENCE = /^\s*(`{3,}|~{3,})/
/** A Markdown heading's marker, which the transcript does not draw. */
const HEADING = /^ {0,3}#{1,6}(?:\s+|$)/

/**
 * The first `limit` rows of `body` drawn as Markdown `width` cells wide, as
 * the transcript draws it (measured 2026-11-02): a line wraps as `rowStartsOf`
 * says, a blank line is a row, a line that opens or closes a code fence is
 * none, and a heading takes a blank row after it unless the source gives one.
 * The cut keeps whole rows and ends in `…` on the last line drawn; a row with
 * no cell left for it gives up its last word. A fence left open is closed, so
 * the controls under the text stay out of the block.
 */
export function foldOf(body: string, width: number, limit = FOLD_LINES): Fold {
  const room = Math.max(1, width)
  const lines = body.split('\n')
  // Per line: whether it opens or closes a fence, and the fence open after it. Only the
  // same character, at least as long and alone on its line, closes one, so a shorter
  // fence inside a longer one is its code.
  const isMark: boolean[] = []
  const openAfter: (string | null)[] = []
  let open: string | null = null
  for (const line of lines) {
    const run = FENCE.exec(line)?.[1]
    const opens = run !== undefined && open === null
    const closes =
      run !== undefined && open !== null && run[0] === open[0] && run.length >= open.length && line.trim() === run
    if (opens) open = run
    if (closes) open = null
    isMark.push(opens || closes)
    openAfter.push(open)
  }
  const rows = lines.map((line, at) => {
    if (isMark[at]) return 0
    const heading = (openAfter[at - 1] ?? null) === null ? HEADING.exec(line) : null
    if (heading === null) return rowStartsOf(line, room).length
    const next = lines[at + 1]
    return rowStartsOf(line.slice(heading[0].length), room).length + (next !== undefined && next.trim() !== '' ? 1 : 0)
  })
  const total = rows.reduce((sum, count) => sum + count, 0)
  if (total <= limit) return { text: body, hidden: 0 }
  const kept: string[] = []
  let used = 0
  for (const [at, line] of lines.entries()) {
    if (used + rows[at]! <= limit) {
      kept.push(line)
      used += rows[at]!
      continue
    }
    if (used < limit) kept.push(line.slice(0, rowStartsOf(line, room)[limit - used]))
    break
  }
  // The … goes on the last line drawn: blank lines and fences at the cut go with the rest.
  let last = kept.length - 1
  while (last >= 0 && (isMark[last] || kept[last]!.trim() === '')) last--
  if (last < 0) return { text: '…', hidden: total - 1 }
  const before = rows.slice(0, last).reduce((sum, count) => sum + count, 0)
  let tail = kept[last]!.trimEnd()
  while (tail !== '' && rowStartsOf(`${tail}…`, room).length > limit - before) {
    // Its last word, or in a word wider than a row its last character.
    const space = tail.lastIndexOf(' ')
    tail =
      space > rowStartsOf(tail, room).at(-1)!
        ? tail.slice(0, space).trimEnd()
        : tail.slice(0, -([...tail].at(-1)!.length))
  }
  const shown = [...kept.slice(0, last), `${tail}…`].join('\n')
  const close = openAfter[last] ?? null
  return {
    text: close === null ? shown : `${shown}\n${close}`,
    hidden: total - before - rowStartsOf(`${tail}…`, room).length,
  }
}

/** What opening a room does after an ask for its `new` divider answers. */
export type Reveal = 'stop' | 'again' | 'end'

/**
 * The step after an ask for the `new` divider that answered `deny` (absent
 * when the window moved), with `tries` asks counting this one: a landed ask
 * or a window the person moved first ends the asking; a refusal (the divider
 * not drawn yet) asks again, and on the last try settles for the room's end.
 */
export function revealOf(deny: string | undefined, tries: number): Reveal {
  if (deny === undefined || /moved meanwhile/.test(deny)) return 'stop'
  return tries > 1 ? 'again' : 'end'
}

/** Peers other than `self` whose host pager judges live. */
export function liveOf(peers: readonly Peer[], self: string): number {
  return peers.filter(peer => peer.host === 'live' && peer.name !== self).length
}

/** How long before `nowMs` an ISO time was: `now`, `12m`, `3h`, `2d`. */
export function agoOf(iso: string, nowMs: number): string | null {
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return null
  const minutes = Math.floor(Math.max(0, nowMs - then) / 60_000)
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m`
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`
  return `${Math.floor(minutes / (24 * 60))}d`
}
