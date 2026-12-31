import { describe, expect, test } from 'claude-code/testing'

import {
  agoOf,
  BODY_CAP,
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
import type { Entry, Peer } from './pager'

const ok = (stdout: string) => ({ exitCode: 0, stdout, stderr: '' })

const WHOAMI = `host:    claude pid=62833 start=1791347620397
session: sid-a (via flag)
name:    wogi
`

// What `pager ls -json --session` prints, the fields that matter here.
const LS = JSON.stringify([
  { id: 149, alias: 'wogi', sender_label: 'buni', state: 'delivered', body: 'first' },
  { id: 152, alias: 'review', sender_label: 'buni', state: 'delivered', body: 'second' },
  { id: 160, alias: 'wogi', sender_label: 'lopu', state: 'waiting', body: '#161 third line\n#162 continues here' },
])

const row = (over: Record<string, unknown>) => JSON.stringify({ v: 1, origin: 'agent', ...over })

const EXPORT = [
  row({ id: 149, created_at: '2026-10-07T05:00:00.000Z', alias: 'wogi', sender_session: 'sid-buni', sender_label: 'buni', body: 'first' }),
  row({ id: 150, created_at: '2026-10-07T05:01:00.000Z', alias: 'buni', sender_session: 'sid-a', sender_label: 'wogi', body: 'my reply\nwith two lines' }),
  row({ id: 151, created_at: '2026-10-07T05:02:00.000Z', alias: 'other', sender_session: 'sid-x', sender_label: 'x', body: 'not ours' }),
  row({ id: 152, created_at: '2026-10-07T05:03:00.000Z', alias: 'review', sender_session: 'sid-buni', sender_label: 'buni', body: 'to my other name' }),
  row({ id: 160, created_at: '2026-10-07T05:04:00.000Z', alias: 'wogi', sender_session: 'sid-h', sender_label: 'gola', origin: 'human', body: 'from 대협' }),
  JSON.stringify({ v: 2, id: 999, body: 'a future row' }),
].join('\n')

const WHO = `NAME  TOOL    ROOT                         HOST  LAST
wogi  claude  /Users/u/.config             live  just now
boje  codex   /Users/u/Documents/Codex/x   gone  28m ago
`

/** Every version-1 row of an export, as the stream reader keeps them line by line. */
function rowsOf(text: string) {
  return text.split('\n').flatMap(line => {
    const row = rowOf(line)
    if (row !== null && 'error' in row) throw new Error(row.error)
    return row === null ? [] : [row]
  })
}

describe('pager', () => {
  test('the name is the whoami name line, or null without one', () => {
    expect(nameOf(ok(WHOAMI))).toBe('wogi')
    expect(nameOf(ok('host: claude\nsession: sid (via flag)\n'))).toBe(null)
    expect(nameOf({ exitCode: 1, stdout: '', stderr: 'no session' })).toEqual({ error: 'no session' })
  })

  test("whoami's placeholder for an unnamed session is not a name", () => {
    // Verbatim from `pager whoami --session <unnamed id>`: the placeholder is a
    // sentence, so a reader that keeps the rest of the line draws all of it.
    const unnamed = 'host:    claude pid=1 start=2\nsession: 0-0-0-0-0 (via flag)\nname:    none — it is assigned once a hook runs with the host detected\n'
    expect(nameOf(ok(unnamed))).toBe(null)
    // A real name followed by anything else still reads as the name alone.
    expect(nameOf(ok('name:    wogi  claude  live\n'))).toBe('wogi')
  })

  test('inbound ids come from the listing, across every name; anything else in its place is an error', () => {
    expect([...(inboundOf(LS) as Set<number>)]).toEqual([149, 152, 160])
    expect(inboundOf('[]\n')).toEqual(new Set())
    for (const text of ['', LS.slice(0, -5), '{"id":1}', '[null]', '[{"id":"1"}]']) {
      expect(inboundOf(text)).toEqual({ error: 'unexpected ls output' })
    }
  })

  test('the conversation is inbound by id plus what this session sent, oldest first', () => {
    const rows = rowsOf(EXPORT)
    const inbound = inboundOf(LS) as Set<number>
    const entries = conversationOf(rows, inbound, 'sid-a')

    expect(entries.map(e => [e.id, e.direction, e.peer])).toEqual([
      [149, 'in', 'buni'],
      [150, 'out', 'buni'],
      [152, 'in', 'buni'],
      [160, 'in', 'gola'],
    ])
    expect(entries[1]?.body).toBe('my reply\nwith two lines')
    expect(entries[1]?.length).toBe('my reply\nwith two lines'.length)
    expect(flatOf(entries[1]!.body)).toBe('my reply …')
    expect(flatOf('  한 줄  \r\n  ')).toBe('한 줄')
    expect(flatOf('x'.repeat(59) + '🌿 and more')).toBe('x'.repeat(59) + '…')
    expect(entries[3]?.isHuman).toBe(true)
    expect(rows.some(r => r.id === 999)).toBe(false)
  })

  test('a body past the cap is kept up to the cap, its full length remembered', () => {
    const long = 'ㄱ'.repeat(BODY_CAP + 500)
    const rows = rowsOf(row({ id: 149, created_at: '2026-10-07T05:00:00.000Z', alias: 'wogi', sender_session: 'sid-buni', sender_label: 'buni', body: long }))
    const [entry] = conversationOf(rows, new Set([149]), 'sid-a')
    expect(entry?.body.length).toBe(BODY_CAP)
    expect(entry?.length).toBe(BODY_CAP + 500)
  })

  test('the roster puts live hosts first and shows the home folder as ~', () => {
    const peers = peersOf(ok(`${WHO}kiwi  codex   /Users/u  live  now
`))
    if ('error' in peers) throw new Error(peers.error)
    expect(rosterOf(peers, '/Users/u').map(peer => [peer.name, peer.root])).toEqual([
      ['wogi', '~/.config'],
      ['kiwi', '~'],
      ['boje', '~/Documents/Codex/x'],
    ])
    expect(rosterOf(peers, '/Users/uu')[0]?.root).toBe('/Users/u/.config')
  })

  test('a Windows root under the home folder shows as ~ too', () => {
    const peers = peersOf(ok(`NAME  TOOL    ROOT                     HOST  LAST
wale  claude  C:\\Users\\u\\.config      live  now
vatu  claude  C:\\Users\\uu\\x           gone  2m ago
`))
    if ('error' in peers) throw new Error(peers.error)
    expect(rosterOf(peers, 'C:\\Users\\u').map(peer => peer.root)).toEqual(['~\\.config', 'C:\\Users\\uu\\x'])
  })

  test('a broken export line is an error, not a partial conversation', () => {
    expect(rowOf('{not json')).toEqual({ error: 'unreadable export line' })
    expect(() => rowsOf(`${EXPORT}\n{not json`)).toThrow('unreadable export line')
  })

  test('a version 1 row with a field of the wrong kind is an error; another version is skipped whatever it holds', () => {
    const good = { v: 1, id: 1, created_at: '2026-10-07T05:00:00.000Z', alias: 'wogi', sender_session: 'sid-buni', sender_label: 'buni', origin: 'agent', body: 'hi' }
    expect(rowOf(JSON.stringify(good))).toMatchObject({ id: 1, body: 'hi' })
    // Mail from outside any session has no sender session.
    expect(rowOf(JSON.stringify({ ...good, sender_session: null }))).toMatchObject({ id: 1 })
    for (const field of Object.keys(good).filter(name => name !== 'v')) {
      expect([field, rowOf(JSON.stringify({ ...good, [field]: { odd: true } }))]).toEqual([field, { error: 'unexpected export line' }])
      expect([field, rowOf(JSON.stringify({ ...good, [field]: undefined }))]).toEqual([field, { error: 'unexpected export line' }])
    }
    expect(rowOf('{"v":1,"id":1,"body":42}')).toEqual({ error: 'unexpected export line' })
    expect(rowOf('{"v":2,"id":"x","body":42}')).toBe(null)
    expect(rowOf('  ')).toBe(null)
  })

  test('peers read the who table', () => {
    expect(peersOf(ok(WHO))).toEqual([
      { name: 'wogi', tool: 'claude', root: '/Users/u/.config', host: 'live', last: 'just now' },
      { name: 'boje', tool: 'codex', root: '/Users/u/Documents/Codex/x', host: 'gone', last: '28m ago' },
    ])
    expect(peersOf(ok('who?\n'))).toEqual({ error: 'unexpected who output' })
  })

  test('new mail counts the inbound ids past the baseline', () => {
    const inbound = new Set([149, 152, 160])
    expect(newestOf(inbound)).toBe(160)
    expect(newestOf(new Set())).toBe(0)
    expect(newCountOf(inbound, 150)).toBe(2)
    expect(newCountOf(inbound, 160)).toBe(0)
  })

  test('ages read now, minutes, hours and days; a bad time reads null', () => {
    const at = Date.parse('2026-10-07T06:00:00.000Z')
    expect(agoOf('2026-10-07T05:59:30.000Z', at)).toBe('now')
    expect(agoOf('2026-10-07T06:00:30.000Z', at)).toBe('now')
    expect(agoOf('2026-10-07T05:48:00.000Z', at)).toBe('12m')
    expect(agoOf('2026-10-07T03:00:00.000Z', at)).toBe('3h')
    expect(agoOf('2026-10-05T06:00:00.000Z', at)).toBe('2d')
    expect(agoOf('not a time', at)).toBe(null)
  })

  test('live peers leave out this session and hosts that are gone or unknown', () => {
    const peers = peersOf(ok(`${WHO}zola  claude  /z  unknown  1h ago\nkiwi  codex   /k  live  now\n`))
    if ('error' in peers) throw new Error(peers.error)
    expect(liveOf(peers, 'wogi')).toBe(1)
    expect(liveOf(peers, 'nobody')).toBe(2)
  })

  test('a pager that is not installed is told apart from one that failed', () => {
    expect(isMissing({ exitCode: -1, stdout: '', stderr: 'spawn pager ENOENT' })).toBe(true)
    expect(isMissing({ exitCode: 1, stdout: '', stderr: 'boom' })).toBe(false)
  })
})

const entry = (id: number, direction: 'in' | 'out', peer: string): Entry => ({
  id,
  at: `2026-10-07T05:${String(id % 60).padStart(2, '0')}:00.000Z`,
  direction,
  peer,
  body: `m${id}`,
  length: `m${id}`.length,
  isHuman: false,
})

const peer = (name: string, host = 'live'): Peer => ({ name, tool: 'claude', root: `/w/${name}`, host, last: 'now' })

describe('chats', () => {
  test('the chats are the conversations alone, newest first; quiet peers and self are never rooms', () => {
    const entries = [entry(1, 'in', 'buni'), entry(2, 'out', 'lopu'), entry(3, 'in', 'buni'), entry(4, 'in', 'gone')]
    const rooms = roomsOf(entries, [peer('wogi'), peer('lopu'), peer('kiwi'), peer('buni'), peer('zola', 'gone')], 'wogi')

    expect(rooms.map(room => [room.name, room.last.id, room.peer?.host ?? null])).toEqual([
      ['gone', 4, null],
      ['buni', 3, 'live'],
      ['lopu', 2, 'live'],
    ])
    expect(roomsOf([], [peer('wogi'), peer('kiwi')], 'wogi')).toEqual([])
  })

  test('a run is one side within ten minutes on one day; the first unread starts its own', () => {
    const at = (id: number, direction: 'in' | 'out', iso: string): Entry => ({ ...entry(id, direction, 'buni'), at: iso })
    const entries = [
      at(1, 'in', '2026-10-07T05:00:00.000Z'),
      at(2, 'in', '2026-10-07T05:09:00.000Z'),
      at(3, 'in', '2026-10-07T05:30:00.000Z'),
      at(4, 'out', '2026-10-07T05:31:00.000Z'),
      at(5, 'out', '2026-10-07T05:32:00.000Z'),
      at(6, 'in', '2026-10-07T05:33:00.000Z'),
      at(7, 'in', '2026-10-07T05:34:00.000Z'),
    ]
    expect([...runStartsOf(entries, null)]).toEqual([1, 3, 4, 6])
    expect([...runStartsOf(entries, 7)]).toEqual([1, 3, 4, 6, 7])
    // A day change parts a run even inside ten minutes (host time zone).
    const late = new Date(2026, 9, 7, 23, 58).toISOString()
    const early = new Date(2026, 9, 8, 0, 1).toISOString()
    expect([...runStartsOf([at(1, 'in', late), at(2, 'in', early)], null)]).toEqual([1, 2])
  })

  test('a room met first counts nothing before the prior baseline; the open room is read up to its newest', () => {
    const entries = [entry(10, 'in', 'buni'), entry(11, 'out', 'buni'), entry(12, 'in', 'buni'), entry(13, 'in', 'lopu')]

    const first = seenOf({}, entries, 10, null)
    expect(first).toEqual({ buni: 10, lopu: 10 })
    expect(talliesOf(entries, first)).toEqual({
      buni: { total: 3, newestIn: 12, unread: 1, firstUnread: 12 },
      lopu: { total: 1, newestIn: 13, unread: 1, firstUnread: 13 },
    })

    const opened = seenOf(first, entries, 13, 'buni')
    expect(opened).toEqual({ buni: 12, lopu: 10 })
    expect(talliesOf(entries, opened).buni).toEqual({ total: 3, newestIn: 12, unread: 0, firstUnread: null })
    // A peer this session only wrote to has nothing unread.
    expect(talliesOf([entry(14, 'out', 'kiwi')], opened).kiwi).toEqual({ total: 1, newestIn: 0, unread: 0, firstUnread: null })
    // A stored mark is kept, and sent messages never count.
    expect(seenOf({ buni: 12 }, entries, 0, null)).toEqual({ buni: 12, lopu: 0 })
  })

  test('every room keeps its own newest messages, in the order they came', () => {
    const entries = [entry(1, 'in', 'lopu'), entry(2, 'in', 'buni'), entry(3, 'out', 'buni'), entry(4, 'in', 'buni')]
    expect(keptOf(entries, 2).map(one => one.id)).toEqual([1, 3, 4])
    expect(entries.map(one => one.id)).toEqual([1, 2, 3, 4])
  })

  test('cells count a Hangul syllable or jamo as two and a Latin letter as one', () => {
    expect(cellsOf('abc')).toBe(3)
    expect(cellsOf('대협')).toBe(4)
    expect(cellsOf('ㄱ')).toBe(2)
    expect(cellsOf('pm 대협 ok')).toBe(10)
    // A combining accent or a variation selector takes no cell; a transport emoji two.
    expect(cellsOf('é')).toBe(1)
    expect(cellsOf('❤️')).toBe(1)
    expect(cellsOf('\u{1f680}')).toBe(2)
  })

  test('a body folds at eight rows, counting wrapped rows and blank lines, and names the rows unfolding adds', () => {
    const short = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n')
    expect(foldOf(short, 30)).toEqual({ text: `${short.split('\n').slice(0, 8).join('\n')}…`, hidden: 12 })

    expect(foldOf('x'.repeat(100), 30)).toEqual({ text: 'x'.repeat(100), hidden: 0 })
    expect(foldOf('a\n\n\n\n\n\n\nb', 30).hidden).toBe(0)
    // Blank rows at the cut go with the rest: unfolding adds them and `b`.
    expect(foldOf('a\n\n\n\n\n\n\n\nb', 30)).toEqual({ text: 'a…', hidden: 8 })

    // 100 syllables are 200 cells, ten rows at 20; eight full rows leave the … no cell, so one syllable gives way.
    expect(foldOf('가'.repeat(100), 20)).toEqual({ text: `${'가'.repeat(79)}…`, hidden: 2 })
  })

  test('a paragraph folds where the terminal wraps it: whole words a row, the … inside the last row kept', () => {
    // Measured in a 53-column dock (2026-11-02, macOS): a received body wraps at 49 cells, a
    // sent one at 48, and unfolded these take 24, 30, 30 and 25 rows.
    const english = Array(30).fill('alpha be gamma delta epsilon zeta eta').join(' ')
    const korean = Array(30).fill('이것은 한국어 문장입니다 그리고 계속됩니다').join(' ')
    expect(foldOf(english, 49).hidden).toBe(24 - 8)
    expect(foldOf(korean, 49).hidden).toBe(30 - 8)
    expect(foldOf(korean, 48).hidden).toBe(30 - 8)
    expect(foldOf(english, 48).hidden).toBe(25 - 8)
    // A row after a full one opens with the space it broke at, so eight rows hold 42 words.
    expect(foldOf(korean, 49).text).toBe(`${korean.split(' ').slice(0, 42).join(' ')}…`)

    expect(foldOf('hello world again', 10, 1)).toEqual({ text: 'hello…', hidden: 2 })
    expect(foldOf('이것은 한국어 문장입니다', 10, 1)).toEqual({ text: '이것은…', hidden: 2 })
    // A row filled to its last cell has no room for the …, which wraps with the word it ends.
    expect(foldOf('hello world again', 11, 1)).toEqual({ text: 'hello…', hidden: 1 })
    // A word wider than a row starts on the next one and breaks across rows: a long path keeps its rows.
    expect(foldOf(`see ${'p'.repeat(60)}`, 10, 2)).toEqual({ text: `see ${'p'.repeat(10)}…`, hidden: 5 })
  })

  test('a fence line draws no row, and a heading a blank row after it unless one follows', () => {
    // Measured: intro, the twelve, after.
    const fence = ['intro', '```', ...Array.from({ length: 12 }, (_, i) => `code ${i + 1}`), '```', 'after'].join('\n')
    expect(foldOf(fence, 49).hidden).toBe(14 - 8)
    // Measured: Title, blank, body para, Sub, blank, line after sub, Deep, blank, last.
    const headings = '## Title\n\nbody para\n### Sub\nline after sub\n#### Deep\nlast'
    expect(foldOf(headings, 49, 1)).toEqual({ text: '## Title…', hidden: 9 - 1 })
  })

  test('a fold inside a code fence closes the fence so the controls after it stay out of it', () => {
    const body = ['intro', '```', ...Array.from({ length: 12 }, (_, i) => `code ${i}`), '```'].join('\n')
    const folded = foldOf(body, 40)
    expect(folded.text.endsWith('…\n```')).toBe(true)
    expect(folded.text.split('\n').filter(line => line.startsWith('```')).length).toBe(2)
    // A tilde fence is closed with its own kind.
    const tilde = foldOf(['~~~', ...Array.from({ length: 12 }, (_, i) => `code ${i}`), '~~~'].join('\n'), 40)
    expect(tilde.text.endsWith('…\n~~~')).toBe(true)
  })

  test('a fold never ends on a fence line: the … goes with the last line drawn, in the block it closes', () => {
    // Eight rows end the block; its closing fence (no row) is kept, then let go from the end.
    const code = Array.from({ length: 7 }, (_, i) => `c${i + 1}`)
    expect(foldOf(['intro', '```', ...code, '```', 'after'].join('\n'), 40)).toEqual({
      text: ['intro', '```', ...code.slice(0, -1), 'c7…', '```'].join('\n'),
      hidden: 1,
    })
    // An opening fence at the cut opens nothing.
    const plain = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    expect(foldOf([...plain, '```js', 'code', '```'].join('\n'), 40)).toEqual({
      text: [...plain.slice(0, -1), 'h…'].join('\n'),
      hidden: 1,
    })
  })

  test('an ask for the new rule that lands, or a window the person moved first, ends the asking; a refusal asks again until the last try, then the end', () => {
    expect(revealOf(undefined, 5)).toBe('stop')
    expect(revealOf('the window moved meanwhile', 5)).toBe('stop')
    expect(revealOf('the window moved meanwhile', 1)).toBe('stop')
    // A key not drawn yet is refused, here as the kit refuses an engine without ui.scroll.
    expect(revealOf('HooksError: no implementation for ui.scroll', 5)).toBe('again')
    expect(revealOf('not drawn', 2)).toBe('again')
    expect(revealOf('not drawn', 1)).toBe('end')
  })

  test('a fold inside a longer fence closes it with that fence, past the shorter fences inside it', () => {
    // The inner fences are its code and draw a row each; the outer ones draw none.
    const kept = ['````md', '```js', 'l1', 'l2', 'l3', '```', 'l4', 'l5', 'l6']
    const folded = foldOf([...kept, 'l7', '````'].join('\n'), 40)
    expect(folded).toEqual({ text: `${kept.join('\n')}…\n\`\`\`\``, hidden: 1 })
  })

  test('message times read the host clock and the day; a bad time reads dashes', () => {
    const at = new Date(2026, 9, 7, 14, 48).toISOString()
    expect(clockOf(at)).toBe('14:48')
    expect(dayOf(at)).toBe('10-07')
    expect(clockOf('nope')).toBe('--:--')
    expect(dayOf('nope')).toBe('--')
  })
})
