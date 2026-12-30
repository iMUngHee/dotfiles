/** One message of this session's pager conversation, oldest first. */
export type Entry = {
  id: number
  at: string
  direction: 'in' | 'out'
  peer: string
  /** The body as sent, line breaks kept, cut at BODY_CAP characters. */
  body: string
  /** The body's full length, so a cut one can say how much is left. */
  length: number
  isHuman: boolean
}

/**
 * What a room's whole history adds up to, of which `entries` keeps the newest
 * messages. Unread is what the peer sent since the room was last opened.
 */
export type Tally = {
  total: number
  /** The newest message the peer sent; 0 when it sent none. */
  newestIn: number
  unread: number
  /** The oldest unread message, which may be older than any kept; null when all is read. */
  firstUnread: number | null
}

export type Peer = { name: string; tool: string; root: string; host: string; last: string }

/**
 * What the band and the /pager pane draw, for `sessionId`. `name` null: pager
 * has no name for this session (or no pager at all), so nothing is drawn.
 * `error` says the latest refresh failed; the rest is the last good read.
 */
export type PagerState = {
  sessionId: string
  name: string | null
  /** Every room's newest messages, as many as a room draws, oldest first. */
  entries: Entry[]
  peers: Peer[]
  newCount: number
  /** Peers other than this session whose host is live. */
  live: number
  /** How long ago the last entry was, as of the refresh that read it (`3m`). */
  lastAgo: string | null
  /** When that refresh ran (ms since the epoch): the ages the pane draws count from it. */
  now: number
  error: string | null
  /** Per peer with messages. */
  tallies: Record<string, Tally>
}

/**
 * A room as it was when opened. `firstNew` is the oldest message unread then
 * (the `new` divider sits above it), null when none was; `newest` the newest
 * message then. A message from `firstNew ?? newest` on is drawn whole until the
 * person folds it, so mail landing while the room is open is whole too.
 */
export type Opened = { room: string; firstNew: number | null; newest: number }

declare module 'claude-code' {
  interface PluginState {
    'pager-view': {
      pager: PagerState
      /** The room the pane shows, by the peer's name; null shows the chats. */
      room: string | null
      /** The chat the cursor bar is on; null (or a name gone from the list) puts it on the first. */
      cursor: string | null
      /** What the room in view held when it opened: where the `new` divider sits and what is whole by default. */
      opened: Opened | null
      /** Folds the person set, by message id: true unfolded, false folded; absent follows `opened`. */
      folds: Record<string, boolean>
    }
  }
}
