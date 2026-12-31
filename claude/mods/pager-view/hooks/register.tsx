// pager-view: this session's pager name and its new mail as one line above the
// prompt, and a /pager pane: the session's chats, and each chat a room drawn
// as a transcript. Read-only: it lists and exports; it never sends, marks or delivers.
//
// I/O happens in events, handlers and timers only; ui.render reads $.state and nothing else.

import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, On, RenderElement, RenderInput } from 'claude-code'

import type { Entry, Opened, PagerState, Tally } from '../types'
import {
  agoOf,
  cellsOf,
  clockOf,
  conversationOf,
  dayOf,
  flatOf,
  foldOf,
  inboundOf,
  isMissing,
  keptOf,
  liveOf,
  nameOf,
  newCountOf,
  newestOf,
  peersOf,
  revealOf,
  roomsOf,
  rosterOf,
  rowOf,
  runStartsOf,
  seenOf,
  talliesOf,
} from './pager'
import type { Exported, Failure, Room, Run } from './pager'

export const PANE = 'pager'
const POLL_MS = 5_000
/**
 * How old the last whole read may grow while nobody has the pane on screen. Until
 * then a poll only lists the ids received: that costs 4 ms, an export 34 ms for a
 * 6 MB store (2026-12-30), and a listing misses nothing but the mail this session
 * sent, a peer coming or going, and a new name.
 */
const WHOLE_READ_MS = 60_000
const REFRESH_DEBOUNCE_MS = 300
// How often the session id is compared, well inside POLL_MS; see watchSession.
const SESSION_WATCH_MS = 1_000
/** The newest messages a room keeps and draws: the engine refuses a drawing over 100,000 characters. */
const ROOM_MESSAGES = 60
/**
 * The body text a room's messages may draw together, leaving the rest of the
 * 100,000 to the chrome: unfolded messages cost their whole bodies, and past it
 * the oldest give way so the newest and the controls under them stay drawn.
 */
const ROOM_TEXT = 80_000
/**
 * The cells a body gives up beside it, so it folds where the terminal wraps it
 * (measured in a 53-column dock, 2026-11-02): a received one its two-cell
 * indent; a sent one the quote's bar and padding and one cell more.
 */
const INSET = { in: 2, out: 3 } as const
/** The key of the `new` divider, which opening a room with unread scrolls to. */
const NEW_KEY = 'new'
/** How long, and how many times, opening a room waits for the divider to be drawn before giving up. */
const NEW_RETRY_MS = 60
const NEW_TRIES = 5

const EMPTY: PagerState = {
  sessionId: '',
  name: null,
  entries: [],
  peers: [],
  newCount: 0,
  live: 0,
  lastAgo: null,
  now: 0,
  error: null,
  tallies: {},
}

const pager = atom({ plugin: 'pager-view', key: 'pager' } as const, EMPTY)
const room = atom({ plugin: 'pager-view', key: 'room' } as const, null)
const cursor = atom({ plugin: 'pager-view', key: 'cursor' } as const, null)
const opened = atom({ plugin: 'pager-view', key: 'opened' } as const, null)
const folds = atom({ plugin: 'pager-view', key: 'folds' } as const, {})

const baselineKey = (sessionId: string) => `baseline:${sessionId}`
const seenKey = (sessionId: string) => `seen:${sessionId}`

const RUN_TIMEOUT_MS = 10_000

async function run($: Engine, argv: string[]): Promise<Run> {
  try {
    return await $.process.run(argv, { timeoutMs: RUN_TIMEOUT_MS })
  } catch (error) {
    return { exitCode: -1, stdout: '', stderr: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Runs `argv` and hands its stdout to `take` piece by piece, until `take` answers
 * a failure; answers why the run failed, or null. `$.process.run` stops at 4 MiB
 * of stdout and both readers below can pass that: an export holds every session's
 * mail, and a listing whole bodies.
 */
async function streamed(
  $: Engine,
  argv: string[],
  take: (text: string) => Failure | null,
): Promise<Failure | null> {
  const child = $.process.spawn({ argv })
  // Closing the stream before its end rejects `result`.
  child.result.catch(() => {})
  const reading = (async (): Promise<Failure | null> => {
    let stderr = ''
    for await (const piece of child) {
      if (piece.stream === 'stderr') {
        stderr = (stderr + piece.text).slice(-2_000)
        continue
      }
      const failure = take(piece.text)
      if (failure !== null) return failure
    }
    const { code } = await child.result
    return code === 0 ? null : { error: stderr.trim().split('\n').at(-1) || `exit ${code}` }
  })().catch((error: unknown): Failure => ({ error: error instanceof Error ? error.message : String(error) }))
  // A spawn has no timeout of its own, and a child that writes nothing never wakes the loop.
  let timer = { cancel: () => {} }
  const expiry = new Promise<Failure>(resolve => {
    timer = $.clock.after(RUN_TIMEOUT_MS, () => resolve({ error: `${argv.slice(0, 2).join(' ')} timed out` }))
  })
  const failure = await Promise.race([reading, expiry])
  timer.cancel()
  if (failure !== null) void child.return(undefined as never).catch(() => {})
  return failure
}

/** The rows of `pager export` that `isKept` wants; the command itself takes no filter. */
async function exported($: Engine, isKept: (row: Exported) => boolean): Promise<Exported[] | Failure> {
  const rows: Exported[] = []
  const keep = (lines: readonly string[]): Failure | null => {
    for (const line of lines) {
      const row = rowOf(line)
      if (row === null) continue
      if ('error' in row) return row
      if (isKept(row)) rows.push(row)
    }
    return null
  }
  let rest = ''
  const failure = await streamed($, ['pager', 'export'], text => {
    const lines = (rest + text).split('\n')
    rest = lines.pop() ?? ''
    return keep(lines)
  })
  return failure ?? keep([rest]) ?? rows
}

/** The ids of the messages this session has received. */
async function received($: Engine, sessionId: string): Promise<Set<number> | Failure> {
  let text = ''
  const failure = await streamed($, ['pager', 'ls', '-json', '--session', sessionId], piece => {
    text += piece
    return null
  })
  return failure ?? inboundOf(text)
}

// Module state: a reload starts it over, as it does $.clock timers. `generation`
// moves when the session id changes under the process (/clear, /resume, /branch);
// a refresh begun under an older one is dropped. The baseline and the per-room
// seen map live in $.store, keyed by session id, so a reload keeps them and a new
// session starts its own.
//
// These are module-level, which assumes one hooks-module instance per session.
// That is what the engine documents -- a folder is loaded "for that session
// only" and $.session.id() takes no argument -- but it is nowhere stated
// outright, so it is written down here as the assumption it is. Were one
// process to share an instance across sessions, `pending?.cancel()` in soon()
// would drop another session's scheduled refresh, `generation` would void its
// running one, `isRefreshing` would serialise their I/O, and `sessionSeen`
// would see the id flip on every watch and wipe each view in turn; the fix
// then is to key all of them by session id.
//
// Baselines are never pruned: one `baseline:<uuid>` per session, forever, in a
// $.store capped at 4 MiB of JSON. At ~55 bytes an entry that is tens of
// thousands of sessions away, and $.store.keys()/delete are there if it ever
// matters -- but it is accumulation, not a leak that stops.
let generation = 0
let isRefreshing = false
let isDirty = false
let pending: { cancel: () => void } | null = null
// The id watchSession last saw.
let sessionSeen = ''
// The ids received as of the last whole read; see isUpToDate.
let inboundRead: ReadonlySet<number> | null = null

async function isPaneOpen($: Engine): Promise<boolean> {
  return (await $.ui.panes()).some(one => one.id === PANE)
}

/** Whether a person can see the pane: one behind another tab, or not yet placed, is open but reads nothing. */
async function isPaneShown($: Engine): Promise<boolean> {
  return (await $.ui.panes()).some(one => one.id === PANE && one.isShown && one.isPlaced)
}

/**
 * Moves the baseline to `newest` when that is later. Answers the baseline in
 * force (`next`) and the one before this refresh (`prior`), from which a room
 * met for the first time starts counting.
 */
async function baselineAt(
  $: Engine,
  sessionId: string,
  newest: number,
  isSeen: boolean,
): Promise<{ prior: number; next: number }> {
  const stored = await $.store.get(baselineKey(sessionId))
  const current = typeof stored === 'number' ? stored : null
  // No baseline yet: what arrived before this session's first look is not new.
  const next = current === null || (isSeen && newest > current) ? newest : current
  if (next !== current) await $.store.set(baselineKey(sessionId), next)
  return { prior: current ?? newest, next }
}

function isSeenMap(value: unknown): value is Record<string, number> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every(mark => typeof mark === 'number')
  )
}

async function storedSeen($: Engine, sessionId: string): Promise<Record<string, number>> {
  const stored = await $.store.get(seenKey(sessionId))
  return isSeenMap(stored) ? stored : {}
}

/**
 * Whether the last whole read still stands: nobody has the pane on screen, that
 * read is under WHOLE_READ_MS old, and nothing was received since. A session with
 * no name yet, or whose last read failed, has nothing that could stand.
 */
async function isUpToDate($: Engine, sessionId: string): Promise<boolean> {
  const last = await read($, pager)
  const known = inboundRead
  if (known === null || last.sessionId !== sessionId || last.name === null || last.error !== null) return false
  // Counted at the next poll, so the view never grows older than the limit.
  if ((await $.clock.now()) + POLL_MS > last.now + WHOLE_READ_MS) return false
  if (await isPaneShown($)) return false
  const inbound = await received($, sessionId)
  return !('error' in inbound) && inbound.size === known.size && [...inbound].every(id => known.has(id))
}

async function refreshOnce($: Engine): Promise<void> {
  const started = generation
  const sessionId = await $.session.id()
  if (await isUpToDate($, sessionId)) return
  const isStale = async () => started !== generation || sessionId !== (await $.session.id())
  const settle = async (next: (prev: PagerState) => PagerState) => {
    if (await isStale()) return
    await update($, pager, next)
  }
  const failed = (error: string) =>
    settle(prev => (prev.sessionId === sessionId ? { ...prev, error } : { ...EMPTY, sessionId, error }))

  const whoami = await run($, ['pager', 'whoami', '--session', sessionId])
  if (isMissing(whoami)) return settle(() => ({ ...EMPTY, sessionId }))
  const name = nameOf(whoami)
  if (name !== null && typeof name === 'object') return failed(name.error)
  if (name === null) return settle(() => ({ ...EMPTY, sessionId }))

  const inbound = await received($, sessionId)
  if ('error' in inbound) return failed(inbound.error)
  const rows = await exported($, row => row.sender_session === sessionId || inbound.has(row.id))
  if ('error' in rows) return failed(rows.error)
  // The band counts live peers too, so `who` runs on every whole read (~13 ms measured).
  const who = peersOf(await run($, ['pager', 'who']))
  if ('error' in who) return failed(who.error)
  const now = await $.clock.now()
  // Windows: HOME is only set by a shell profile; the desktop app has USERPROFILE alone.
  const home = (await $.env.get('HOME')) ?? (await $.env.get('USERPROFILE')) ?? ''
  if (await isStale()) return

  const isSeen = await isPaneShown($)
  // A room on screen reads its mail as it lands.
  const shownRoom = isSeen ? await read($, room) : null
  const { prior, next: baseline } = await baselineAt($, sessionId, newestOf(inbound), isSeen)
  const conversation = conversationOf(rows, inbound, sessionId)
  const before = await storedSeen($, sessionId)
  const seen = seenOf(before, conversation, prior, shownRoom)
  if (JSON.stringify(seen) !== JSON.stringify(before)) await $.store.set(seenKey(sessionId), seen)
  const last = conversation.at(-1)
  inboundRead = inbound
  await settle(() => ({
    sessionId,
    name,
    entries: keptOf(conversation, ROOM_MESSAGES),
    peers: rosterOf(who, home),
    newCount: newCountOf(inbound, baseline),
    live: liveOf(who, name),
    lastAgo: last ? agoOf(last.at, now) : null,
    now,
    error: null,
    tallies: talliesOf(conversation, seen),
  }))
}

async function refresh($: Engine): Promise<void> {
  if (isRefreshing) {
    isDirty = true
    return
  }
  isRefreshing = true
  try {
    do {
      isDirty = false
      await refreshOnce($)
    } while (isDirty)
  } finally {
    isRefreshing = false
  }
}

function soon($: Engine): void {
  pending?.cancel()
  pending = $.clock.after(REFRESH_DEBOUNCE_MS, () => {
    pending = null
    void refresh($)
  })
}

/** /pager and a click on the band's name: open the pane on the chats, and count the look as seen once it is placed. */
async function openPane($: Engine): Promise<void> {
  // A pane opened anew starts on the chats; one already up stays in its room.
  if (!(await isPaneOpen($))) await update($, room, () => null)
  const { isPlaced } = await $.ui.open({ id: PANE, title: 'pager', focus: true })
  // Clear the badge now; the next refresh moves the stored baseline (the pane is shown).
  const state = await read($, pager)
  const sessionId = await $.session.id()
  if (isPlaced && state.sessionId === sessionId && state.newCount > 0 && (await isPaneShown($))) {
    await update($, pager, prev => ({ ...prev, newCount: 0 }))
  }
  soon($)
}

/** Moves the pane's window; a move the surface refuses changes nothing worth telling. */
async function scrollTo($: Engine, to: 'start' | 'end'): Promise<void> {
  await $.ui.scroll({ in: PANE, to }).catch((error: unknown) => ({ deny: String(error) }))
}

/**
 * A press on a chat (or `o` on the cursor's): show its room, and read it. The
 * room opens at its first unread message, under the `new` divider, or at its
 * end when nothing is unread; what was unread stays whole until folded.
 */
async function openRoom($: Engine, name: string): Promise<void> {
  const state = await read($, pager)
  const sessionId = await $.session.id()
  const isCurrent = state.sessionId === sessionId
  const tally = isCurrent ? state.tallies[name] : undefined
  const newest = isCurrent ? state.entries.findLast(entry => entry.peer === name)?.id : undefined
  const at: Opened = { room: name, firstNew: tally?.firstUnread ?? null, newest: newest ?? 0 }
  await update($, opened, () => at)
  await update($, folds, () => ({}))
  await update($, room, () => name)
  await update($, cursor, () => name)
  if (tally !== undefined && (await isPaneShown($))) {
    const seen = await storedSeen($, sessionId)
    if (tally.newestIn > (seen[name] ?? 0)) await $.store.set(seenKey(sessionId), { ...seen, [name]: tally.newestIn })
    if (tally.unread > 0) {
      const cleared: Tally = { ...tally, unread: 0, firstUnread: null }
      await update($, pager, prev => ({ ...prev, tallies: { ...prev.tallies, [name]: cleared } }))
    }
  }
  if (at.firstNew === null) return scrollTo($, 'end')
  revealNew($, name, NEW_TRIES)
}

/**
 * Brings the `new` divider to the top of the pane. The press that opened the
 * room asks before the room is drawn, and a key not yet drawn is refused
 * (measured: no `ui.scroll` reached the engine), so it asks again on a short
 * timer until the divider is there; out of tries, it settles for the room's
 * end. It stops once the room in view is another, or the person moved the
 * window first. Unawaited, so the press does not wait.
 */
function revealNew($: Engine, name: string, tries: number): void {
  $.clock.after(NEW_RETRY_MS, () => {
    void (async () => {
      if ((await read($, room)) !== name) return
      const result = await $.ui
        .scroll({ in: PANE, to: { key: NEW_KEY }, block: 'start' })
        .catch((error: unknown) => ({ deny: String(error) }))
      const step = revealOf(result.deny, tries)
      if (step === 'again') revealNew($, name, tries - 1)
      else if (step === 'end') await scrollTo($, 'end')
    })()
  })
}

/** `b` and `‹ chats`: back to the chat list. */
async function leaveRoom($: Engine): Promise<void> {
  await update($, room, () => null)
  await update($, opened, () => null)
  const selected = await read($, cursor)
  if (selected !== null) {
    // The list replaces the transcript on the next paint.
    $.clock.after(NEW_RETRY_MS, () => void revealChat($, selected))
  }
}

async function revealChat($: Engine, name: string): Promise<void> {
  if ((await read($, room)) !== null || (await read($, cursor)) !== name) return
  await $.ui.scroll({ in: PANE, to: { key: `row-${name}` }, block: 'nearest' }).catch(() => undefined)
}

/** `j` and `k`: the cursor bar onto the chat at `at`, held inside the list. */
async function moveCursor($: Engine, names: readonly string[], at: number): Promise<void> {
  const name = names[Math.max(0, Math.min(names.length - 1, at))]
  if (name === undefined) return
  await update($, cursor, () => name)
  await revealChat($, name)
}

/** A message's fold control: unfold it past the fold, or fold it back. `isOpen` is how it is drawn now. */
async function toggleFold($: Engine, id: number, isOpen: boolean): Promise<void> {
  await update($, folds, prev => ({ ...prev, [id]: !isOpen }))
}

/** `e`: unfold every folded message of the room (`isAllOpen` false); when none is folded, fold them all. */
async function toggleFolds($: Engine, ids: readonly number[], isAllOpen: boolean): Promise<void> {
  await update($, folds, prev => ({ ...prev, ...Object.fromEntries(ids.map(id => [id, !isAllOpen])) }))
}

async function switched($: Engine): Promise<void> {
  generation += 1
  await update($, pager, () => EMPTY)
  await update($, room, () => null)
  await update($, cursor, () => null)
  await update($, opened, () => null)
  await update($, folds, () => ({}))
}

// /clear, /resume and /branch change the id under the process. session.load reports
// them, and the id has moved once it settles; the timer compares the id too, for a
// change that comes with no event. classic.SessionStart cannot stand in: on a machine
// with managed settings (and in Team and Enterprise organizations) the built-in
// cc-plugin-sec-default runs outermost and sends every classic.* event past the
// plugins a person installs (next.to(e, "append")), so a classic hook here never runs.
async function watchSession($: Engine): Promise<void> {
  const sessionId = await $.session.id()
  if (sessionId === sessionSeen) return
  sessionSeen = sessionId
  await switched($)
  soon($)
}

export function register(on: On): void {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: PANE,
      description: "Show this session's pager chats",
      immediate: true,
    })
    const result = await next(e)
    sessionSeen = await $.session.id()
    $.clock.every(POLL_MS, () => void refresh($))
    $.clock.every(SESSION_WATCH_MS, () => void watchSession($))
    soon($)
    return result
  })

  // If a hook below fails, .catch hands back what next settled to (or runs it once when
  // it had not run), so a failure never blocks or repeats work.

  // A load that was refused leaves the id as it was, and the view with it.
  on('session.load', async ($, e, next) => {
    const result = await next(e)
    await watchSession($)
    return result
  }).catch(($, e, next) => next(e))

  on('command.run', { command: PANE }, async $ => {
    await openPane($)
    return {}
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const state = await read($, pager)
    const below = await next(e)
    const line = bandLine($, e, state)
    if (line === null) return below
    const { Box } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {line}
        {below}
      </Box>
    )
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const state = await read($, pager)
    const shown = await read($, room)
    const at = await read($, cursor)
    const was = await read($, opened)
    const set = await read($, folds)
    return paneOf($, e, { state, shown, at, opened: was, folds: set })
  })
}

/** A root cut from its start: the end is the folder that tells two sessions apart. */
const startCut = (text: string, cells: number) =>
  text.length > cells ? `…${text.slice(text.length - Math.max(1, cells - 1))}` : text

/** The band line: the way into /pager, new mail, the last message; live peers at the right edge. */
function bandLine($: Engine, e: RenderInput<'AbovePrompt'>, state: PagerState): RenderElement | null {
  if (state.name === null) return null
  const { Box, Text, Button } = $.ui.resolve(e)
  const last = state.entries.at(-1)
  return (
    <Box flexDirection="row">
      <Box flexDirection="row" flexShrink={1}>
        {/* The name is the way into /pager: a click (or ctrl+x tab, Enter) opens it. */}
        <Button key="open-pager" label={`✉ ${state.name}`} plain onPress={() => openPane($)} />
        <Text wrap="truncate-end">
          {state.newCount > 0 ? (
            <Text>
              {'  '}
              <Text backgroundColor="warning" color="inverseText" bold>{` ${state.newCount} new `}</Text>
            </Text>
          ) : (
            ''
          )}
          {last ? (
            <Text>
              {'  '}
              <Text bold color={last.direction === 'out' ? 'claude' : undefined}>
                {last.direction === 'in' ? '←' : '→'} {last.peer}
              </Text>
              <Text dimColor>
                {state.lastAgo !== null ? ` ${state.lastAgo}` : ''}
                {'  '}
                {flatOf(last.body)}
              </Text>
            </Text>
          ) : (
            ''
          )}
          {state.error !== null ? <Text dimColor> ?</Text> : ''}
        </Text>
      </Box>
      <Box flexGrow={1} />
      {state.live > 0 ? (
        <Box flexShrink={0} marginLeft={2}>
          <Text>
            <Text color="success">●</Text>
            <Text dimColor> {state.live} live</Text>
          </Text>
        </Box>
      ) : (
        ''
      )}
    </Box>
  )
}

type View = {
  state: PagerState
  shown: string | null
  at: string | null
  opened: Opened | null
  folds: Record<string, boolean>
}

function paneOf($: Engine, e: RenderInput<'Pane'>, view: View): RenderElement {
  const { Box, Text } = $.ui.resolve(e)
  const { state } = view
  // The pane frame is the engine's; the content keeps a column clear on each side.
  const width = Math.max(20, e.props.bodyColumns - 2)
  const status = state.error !== null ? <Text dimColor wrap="truncate-end">⚠ pager: {state.error}</Text> : ''
  if (state.name === null) {
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text dimColor>This session has no pager name yet.</Text>
        {status}
      </Box>
    )
  }
  return (
    <Box flexDirection="column" paddingX={1}>
      {view.shown === null ? chatsBody($, e, view, state.name) : roomBody($, e, view, view.shown, width)}
      {status}
    </Box>
  )
}

/** The chats: this session's name over one two-line row per conversation, the cursor's marked. */
function chatsBody($: Engine, e: RenderInput<'Pane'>, view: View, self: string): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const { state } = view
  const rooms = roomsOf(state.entries, state.peers, self)
  const total = Object.values(state.tallies).reduce((sum, tally) => sum + tally.unread, 0)
  const header = (
    <Text wrap="truncate-end">
      <Text backgroundColor="claude" color="inverseText" bold>{` ${self} `}</Text>
      {state.live > 0 ? (
        <Text>
          {'  '}
          <Text color="success">●</Text>
          <Text dimColor> {state.live} live</Text>
        </Text>
      ) : (
        ''
      )}
      {total > 0 ? <Text color="warning">{` · ${total} unread`}</Text> : ''}
    </Text>
  )
  if (rooms.length === 0) {
    return (
      <Box flexDirection="column">
        {header}
        <Text> </Text>
        <Text bold>No conversations yet.</Text>
        <Text dimColor>Messages {self} sends or receives show up here.</Text>
      </Box>
    )
  }
  const names = rooms.map(one => one.name)
  const compact = e.surface === 'terminal' && e.props.scroll.bodyRows < rooms.length * 3 + 3
  const at = Math.max(0, view.at === null ? 0 : names.indexOf(view.at))
  const isTerminal = e.surface === 'terminal'
  return (
    <Box flexDirection="column">
      {header}
      {rooms.map((one, index) => (
        <Box key={`row-${one.name}`} flexDirection="column" marginTop={compact ? 0 : 1}>
          {chatRow($, e, state, one, index === at)}
        </Box>
      ))}
      <Text> </Text>
      {isTerminal ? (
        <Box flexDirection="row" columnGap={2}>
          <Button key="down" label="down" hotkey="j" plain onPress={() => moveCursor($, names, at + 1)} />
          <Button key="up" label="up" hotkey="k" plain onPress={() => moveCursor($, names, at - 1)} />
          <Button key="open" label="open" hotkey="o" plain onPress={() => openRoom($, names[at]!)} />
          <Text dimColor wrap="truncate-end">
            · click a name
          </Text>
        </Box>
      ) : (
        <Text dimColor>click a name to open its chat</Text>
      )}
    </Box>
  )
}

/**
 * Keep the age and unread count on the identity line. The summary then gets
 * the whole second line, even when the room has hundreds of unread messages.
 */
function chatRow($: Engine, e: RenderInput<'Pane'>, state: PagerState, one: Room, isCursor: boolean): RenderElement {
  const { Box, Text, Button } = $.ui.resolve(e)
  const folder = one.peer?.root.split(/[\\/]/).filter(Boolean).at(-1)
  const isLive = one.peer?.host === 'live'
  const unread = state.tallies[one.name]?.unread ?? 0
  const age = agoOf(one.last.at, state.now)
  const bar = (
    <Box width={2} flexShrink={0}>
      <Text color="claude">{isCursor ? '▌' : ' '}</Text>
    </Box>
  )
  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        {bar}
        <Box width={2} flexShrink={0}>
          <Text color={isLive ? 'success' : undefined} dimColor={!isLive}>
            {isLive ? '●' : one.peer?.host === 'unknown' ? '?' : '○'}
          </Text>
        </Box>
        <Box flexShrink={1}>
          <Button key={`chat-${one.name}`} label={one.name} plain onPress={() => openRoom($, one.name)} />
        </Box>
        {one.last.isHuman ? (
          <Box marginLeft={1} flexShrink={0}>
            <Text color="suggestion">(human)</Text>
          </Box>
        ) : (
          ''
        )}
        {one.peer ? (
          <Box flexShrink={1} marginLeft={1}>
            <Text dimColor wrap="truncate-end">
              {one.peer.tool}{folder && folder !== one.name ? ` · ${folder}` : ''}
            </Text>
          </Box>
        ) : (
          ''
        )}
        <Box flexGrow={1} />
        {age !== null ? (
          <Box flexShrink={0} marginLeft={1}>
            <Text dimColor>{age}</Text>
          </Box>
        ) : (
          ''
        )}
        {unread > 0 ? (
          <Box flexShrink={0} marginLeft={1}>
            <Text backgroundColor="warning" color="inverseText" bold>{` ${unread} `}</Text>
          </Box>
        ) : (
          ''
        )}
      </Box>
      <Box flexDirection="row">
        {bar}
        <Box flexShrink={1} paddingLeft={2}>
          <Text dimColor={unread === 0} wrap="truncate-end">
            {one.last.direction === 'out' ? 'you: ' : ''}
            {flatOf(one.last.body)}
          </Text>
        </Box>
        <Box flexGrow={1} />
      </Box>
    </Box>
  )
}

/** What a message's body draws: folded past FOLD_LINES unless it is open. */
function drawnOf(entry: Entry, isOpen: boolean, inner: number): { text: string; hidden: number; isFolded: boolean } {
  const body = entry.body.replace(/\s+$/, '')
  const fold = foldOf(body, inner)
  const isFolded = fold.hidden > 0 && !isOpen
  return { text: isFolded ? fold.text : body, hidden: fold.hidden, isFolded }
}

/**
 * A full-width rule with `label` centred: a day (the rule `subtle`, the date
 * dim, which reads where `subtle` text would not), or the `new` divider.
 */
function ruleOf(
  $: Engine,
  e: RenderInput<'Pane'>,
  label: string,
  color: 'subtle' | 'warning',
  width: number,
): RenderElement {
  const { Text } = $.ui.resolve(e)
  const side = Math.max(0, width - cellsOf(label))
  const left = Math.floor(side / 2)
  return (
    <Text color={color} wrap="truncate-end">
      {'─'.repeat(left)}
      {color === 'subtle' ? <Text dimColor>{label}</Text> : label}
      {'─'.repeat(side - left)}
    </Text>
  )
}

type Group = { direction: 'in' | 'out'; entries: Entry[] }

/**
 * A room: who it is with, then the conversation as a transcript, oldest first:
 * the peer's runs under a `●` sender line, this session's beside an accent
 * bar, a rule for each day and one above the first message unread at open;
 * then the way back, pinned under the newest.
 */
function roomBody($: Engine, e: RenderInput<'Pane'>, view: View, name: string, width: number): RenderElement {
  const { Box, Text, Button, Markdown } = $.ui.resolve(e)
  const { state } = view
  const peer = state.peers.find(one => one.name === name) ?? null
  const isLive = peer?.host === 'live'
  const recent = state.entries.filter(entry => entry.peer === name)
  const isTerminal = e.surface === 'terminal'
  const was = view.opened?.room === name ? view.opened : null
  // Whole by default: from the first unread at open (or the newest then) on.
  const wholeFrom = was ? (was.firstNew ?? was.newest) : (recent.at(-1)?.id ?? 0)
  const isOpenOf = (entry: Entry) => view.folds[entry.id] ?? entry.id >= wholeFrom
  const innerOf = (entry: Entry) => Math.max(8, width - INSET[entry.direction])
  // Newest first while the text budget lasts; the newest is always drawn.
  const shown: Entry[] = []
  let left = ROOM_TEXT
  for (let at = recent.length - 1; at >= 0; at--) {
    const entry = recent[at]!
    const cost = drawnOf(entry, isOpenOf(entry), innerOf(entry)).text.length
    if (shown.length > 0 && cost > left) break
    left -= cost
    shown.unshift(entry)
  }
  // The divider sits above the first unread message; when that one is past what
  // is drawn (60 messages, the text budget), above the first drawn, all unread too.
  const unreadFrom = was?.firstNew ?? null
  const firstShown = shown[0]?.id ?? null
  const firstNew =
    unreadFrom !== null && firstShown !== null && unreadFrom < firstShown ? firstShown : unreadFrom
  const starts = runStartsOf(shown, firstNew)
  const runs: Group[] = []
  for (const entry of shown) {
    if (starts.has(entry.id) || runs.length === 0) runs.push({ direction: entry.direction, entries: [entry] })
    else runs.at(-1)!.entries.push(entry)
  }
  // The messages past the fold, which `e` unfolds together (Tab reaches `‹ chats` first).
  // Over every recent one, not just those the budget let in: folding them all must
  // leave none unfolded out of sight.
  const foldable = recent.filter(entry => drawnOf(entry, false, innerOf(entry)).hidden > 0).map(entry => entry.id)
  const isAllOpen = foldable.every(id => view.folds[id] ?? id >= wholeFrom)

  const messageOf = (entry: Entry, isFirst: boolean) => {
    const isOpen = isOpenOf(entry)
    const { text, hidden, isFolded } = drawnOf(entry, isOpen, innerOf(entry))
    const rest = entry.length - entry.body.length
    return (
      <Box key={`message-${entry.id}`} flexDirection="column" marginTop={isFirst ? 0 : 1}>
        {isFirst ? '' : <Text dimColor>{clockOf(entry.at)}</Text>}
        <Markdown text={text} />
        {!isFolded && rest > 0 ? (
          <Text dimColor wrap="wrap">
            … {rest.toLocaleString('en-US')} more characters · full text: pager export (#{entry.id})
          </Text>
        ) : (
          ''
        )}
        {hidden > 0 ? (
          <Box>
            <Button
              key={`fold-${entry.id}`}
              label={isFolded ? `▾ ${hidden} more lines` : '▴ fold'}
              plain
              dimColor
              onPress={() => toggleFold($, entry.id, isOpen)}
            />
          </Box>
        ) : (
          ''
        )}
      </Box>
    )
  }
  const senderOf = (run: Group) => {
    const first = run.entries[0]!
    const human = first.isHuman ? <Text color="suggestion">{'  (human)'}</Text> : ''
    return run.direction === 'out' ? (
      <Text>
        <Text bold color="claude">
          you
        </Text>
        <Text dimColor>{`  ${clockOf(first.at)}`}</Text>
        {human}
      </Text>
    ) : (
      <Text wrap="truncate-end">
        {'● '}
        <Text bold>{name}</Text>
        <Text dimColor>{`  ${clockOf(first.at)}`}</Text>
        {human}
      </Text>
    )
  }
  const messagesOf = (run: Group) => run.entries.map((entry, index) => messageOf(entry, index === 0))
  const receivedOf = (run: Group, isAfterBar: boolean) => (
    <Box key={`run-${run.entries[0]!.id}`} flexDirection="column" marginTop={isAfterBar ? 0 : 1}>
      {senderOf(run)}
      <Box flexDirection="column" paddingLeft={2}>
        {messagesOf(run)}
      </Box>
    </Box>
  )
  // Sent runs that follow one another share one bar, a blank row apart inside it, so two
  // never stack their borders' blank rows into a double gap.
  const sentOf = (group: Group[]) => {
    const key = `run-${group[0]!.entries[0]!.id}`
    const parts = group.map((run, index) => (
      <Box key={`sent-${run.entries[0]!.id}`} flexDirection="column" marginTop={index === 0 ? 0 : 1}>
        {senderOf(run)}
        {messagesOf(run)}
      </Box>
    ))
    // The terminal's `quote` border is the bar (`▎`), its blank top and bottom rows the
    // spacing. The desktop draws any borderStyle as a whole rounded box, so there the bar
    // is a filled cell beside the runs.
    return isTerminal ? (
      <Box key={key} flexDirection="column" borderStyle="quote" borderColor="claude" paddingLeft={1}>
        {parts}
      </Box>
    ) : (
      <Box key={key} flexDirection="row" marginTop={1}>
        <Box width={1} flexShrink={0} backgroundColor="claude" />
        <Box flexDirection="column" flexGrow={1} flexShrink={1} paddingLeft={1}>
          {parts}
        </Box>
      </Box>
    )
  }

  const items: RenderElement[] = []
  const earlier = (state.tallies[name]?.total ?? 0) - shown.length
  if (earlier > 0) {
    items.push(
      <Box key="earlier" justifyContent="center" marginTop={1}>
        <Text dimColor>{`${earlier} earlier messages not shown`}</Text>
      </Box>,
    )
  }
  let day = ''
  // Whether the last item is a terminal bar, whose bottom row already spaces what follows.
  let isAfterBar = false
  let bar: Group[] = []
  const flush = () => {
    if (bar.length === 0) return
    items.push(sentOf(bar))
    bar = []
    isAfterBar = isTerminal
  }
  for (const run of runs) {
    const first = run.entries[0]!
    const today = dayOf(first.at)
    const isNewDay = today !== day
    if (isNewDay || first.id === firstNew) flush()
    if (isNewDay) {
      items.push(
        <Box key={`day-${first.id}`} marginTop={isAfterBar ? 0 : 1}>
          {ruleOf($, e, ` ${today} `, 'subtle', width)}
        </Box>,
      )
      day = today
      isAfterBar = false
    }
    if (first.id === firstNew) {
      items.push(
        <Box key={NEW_KEY} marginTop={isAfterBar ? 0 : 1}>
          {ruleOf($, e, ' new ', 'warning', width)}
        </Box>,
      )
      isAfterBar = false
    }
    if (run.direction === 'out') {
      bar.push(run)
      continue
    }
    flush()
    items.push(receivedOf(run, isAfterBar))
    isAfterBar = false
  }
  flush()
  const presence = (
    <Text color={isLive ? 'success' : undefined} dimColor={!isLive}>
      {isLive ? '● live' : peer?.host === 'unknown' ? '? unknown' : '○ gone'}
    </Text>
  )
  return (
    <Box flexDirection="column">
      <Box flexDirection="row">
        <Box flexShrink={0}>
          <Button key="back-top" label="‹ chats" plain onPress={() => leaveRoom($)} />
        </Box>
        <Box flexShrink={1} marginLeft={2}>
          <Text wrap="truncate-end">
            <Text bold>{name}</Text>
            {'  '}
            {presence}
            {peer ? (
              <Text dimColor>{` · ${peer.tool} · ${startCut(peer.root, Math.max(8, width - 26 - name.length - peer.tool.length))}`}</Text>
            ) : (
              ''
            )}
          </Text>
        </Box>
      </Box>
      <Text color="subtle" wrap="truncate-end">
        {'─'.repeat(width)}
      </Text>
      {shown.length === 0 ? <Text dimColor>No messages with {name} yet.</Text> : items}
      {isAfterBar ? '' : <Text> </Text>}
      <Text color="subtle" wrap="truncate-end">
        {'─'.repeat(width)}
      </Text>
      <Box flexDirection="row">
        <Box flexShrink={0}>
          <Button key="back" label="‹ chats" hotkey="b" plain onPress={() => leaveRoom($)} />
        </Box>
        <Box flexShrink={1} marginLeft={2}>
          <Text wrap="truncate-end">
            <Text bold>{name}</Text> {presence}
          </Text>
        </Box>
        <Box flexGrow={1} />
        {foldable.length > 0 ? (
          <Box flexShrink={0} marginLeft={2}>
            <Button
              key="fold-all"
              label={isAllOpen ? 'fold all' : 'unfold all'}
              hotkey="e"
              plain
              onPress={() => toggleFolds($, foldable, isAllOpen)}
            />
          </Box>
        ) : (
          ''
        )}
      </Box>
    </Box>
  )
}
