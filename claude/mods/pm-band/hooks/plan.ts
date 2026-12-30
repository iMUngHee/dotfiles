// Pure readers for pm-band: what the pm CLIs print, turned into what the band, the
// /pm pane and the graph draw. Nothing here touches `$`; register.tsx does the I/O.

import type { Item, Listing, Step } from '../types'

export type { Item, Listing, Step }

/** What one `$.process.run` answered, the fields these readers look at. */
export type Run = {
  exitCode: number
  stdout: string
  stderr: string
  isStdoutTruncated?: boolean
}

// The step grammar pm owns: ai/skills/backlog/src/ops.ts planStep counts
// /^- \[[ x]\] (\d+)\./gm over the whole file. Keep the two in step.
const STEP_LINE = /^- \[([ x])\] (\d+)\.[ \t]*(.*)$/gm

export function stepsOf(content: string): Step[] {
  return [...content.matchAll(STEP_LINE)].map(m => ({
    n: Number(m[2]),
    text: (m[3] ?? '').trim(),
    isDone: m[1] === 'x',
  }))
}

/** The first step not done yet, which is the one being worked on. */
export function currentOf(steps: readonly Step[]): Step | undefined {
  return steps.find(step => !step.isDone)
}

/** The band draws a meter segment per step up to this many; past it, the count alone. */
export const METER_MAX = 20

export type Segment = 'done' | 'current' | 'todo'

/** The band's meter: one segment per step, the current one marked; empty past METER_MAX. */
export function meterOf(steps: readonly Step[]): Segment[] {
  if (steps.length > METER_MAX) return []
  const current = currentOf(steps)
  return steps.map(step => (step.isDone ? 'done' : step === current ? 'current' : 'todo'))
}

/** The steps tab's gauge over `width` cells: how many are filled, how many left, the percent. */
export function gaugeOf(done: number, total: number, width: number): { filled: number; rest: number; pct: number } {
  const ratio = total > 0 ? Math.min(1, Math.max(0, done / total)) : 0
  const room = Math.max(0, Math.floor(width))
  const filled = Math.round(room * ratio)
  return { filled, rest: room - filled, pct: Math.round(ratio * 100) }
}

/** The resolver's `plan` is relative to `main_root`; an absolute one is kept. */
export function planFile(mainRoot: string, plan: string): string {
  if (plan.startsWith('/')) return plan
  return `${mainRoot.replace(/\/+$/, '')}/${plan.replace(/^\.\//, '')}`
}

/**
 * Every variant carries `mainRoot`, empty only where the resolver never got far
 * enough to report one (no git repository, a failed run, unreadable output).
 *
 * The backlog does not depend on there being a current plan: closing a plan and
 * opening /pm to pick the next item is the normal move, and that lands on
 * `hidden`. When only `plan` and `none` carried the root, the pane had nothing
 * to run `pm list` in on every other variant and both its tabs stayed on
 * `loading…` for good — so the field is on the union, not on two of its arms.
 */
export type Resolved =
  | {
      kind: 'plan'
      status: 'draft' | 'active'
      id: string
      title: string
      plan: string
      mainRoot: string
    }
  | { kind: 'none'; mainRoot: string }
  | { kind: 'hidden'; mainRoot: string }
  | { kind: 'error'; reason: string; mainRoot: string }

function failureOf(run: Run): string | undefined {
  if (run.isStdoutTruncated) return 'output truncated'
  if (run.exitCode !== 0) {
    const line = run.stderr.trim().split('\n').at(-1) ?? ''
    return line || `exit ${run.exitCode}`
  }
  return undefined
}

/** `worktree.mjs resolve-session`: ok → plan, unbound → none, terminal or outside git → hidden. */
export function resolvedOf(run: Run): Resolved {
  if (run.exitCode !== 0 && /not a git repository/.test(run.stderr)) {
    return { kind: 'hidden', mainRoot: '' }
  }
  const failure = failureOf(run)
  if (failure) return { kind: 'error', reason: failure, mainRoot: '' }
  let json: Record<string, unknown>
  try {
    json = JSON.parse(run.stdout) as Record<string, unknown>
  } catch {
    return { kind: 'error', reason: 'unreadable resolver output', mainRoot: '' }
  }
  const text = (key: string) =>
    typeof json[key] === 'string' ? (json[key] as string) : ''
  const status = text('status')
  // main_root is on every resolver answer that parsed, terminal and the error
  // statuses included, so the three above are the only roots left empty.
  const mainRoot = text('main_root')
  if (status === 'unbound') return { kind: 'none', mainRoot }
  if (status === 'terminal') return { kind: 'hidden', mainRoot }
  if (status !== 'ok') return { kind: 'error', reason: status || 'no status', mainRoot }
  const planStatus = text('plan_status')
  if (planStatus !== 'draft' && planStatus !== 'active') {
    return { kind: 'hidden', mainRoot }
  }
  return {
    kind: 'plan',
    status: planStatus,
    id: text('id'),
    title: text('title') || text('id'),
    plan: text('plan'),
    mainRoot: text('main_root'),
  }
}

const isText = (value: unknown): value is string => typeof value === 'string'

function isItem(value: unknown): value is Item {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Partial<Record<keyof Item, unknown>>
  return (
    [item.key, item.id, item.title, item.priority, item.status].every(isText) &&
    typeof item.order === 'number' &&
    (item.plan === null || isText(item.plan)) &&
    Array.isArray(item.dependsOn) &&
    item.dependsOn.every(isText) &&
    (item.blockedBy === undefined || isText(item.blockedBy)) &&
    [undefined, 'dependency', 'order'].some(reason => reason === item.blockedByReason)
  )
}

const isItems = (value: unknown): value is Item[] => Array.isArray(value) && value.every(isItem)

/** `pm list --json`, every field the views read checked: one odd item would blank the whole pane. */
export function listingOf(run: Run): Listing | { error: string } {
  const failure = failureOf(run)
  if (failure) return { error: failure }
  try {
    const { eligible, blocked, inbox } = JSON.parse(run.stdout) as Partial<Record<keyof Listing, unknown>>
    if (!isItems(eligible) || !isItems(blocked) || typeof inbox !== 'number') {
      return { error: 'unexpected list output' }
    }
    return { eligible, blocked, inbox }
  } catch {
    return { error: 'unreadable list output' }
  }
}

const PRIORITY: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 }

function byRank(a: Item, b: Item): number {
  const priority = (PRIORITY[a.priority] ?? 9) - (PRIORITY[b.priority] ?? 9)
  if (priority !== 0) return priority
  const order = (a.order || Infinity) - (b.order || Infinity)
  if (order !== 0 && !Number.isNaN(order)) return order
  return a.id.localeCompare(b.id)
}

export type Row = Item & { isBlocked: boolean; isCurrent: boolean }
export type Group = { key: string; rows: Row[] }

/** The backlog tab: tasks in key order, items by priority then order. */
export function groupsOf(listing: Listing, currentPlan?: string): Group[] {
  const rows: Row[] = [
    ...listing.eligible.map(item => ({ ...item, isBlocked: false })),
    ...listing.blocked.map(item => ({ ...item, isBlocked: true })),
  ].map(row => ({ ...row, isCurrent: !!currentPlan && row.plan === currentPlan }))
  const keys = [...new Set(rows.map(row => row.key))].sort()
  return keys.map(key => ({
    key,
    rows: rows.filter(row => row.key === key).sort(byRank),
  }))
}

export type NodeState = 'task' | 'eligible' | 'blocked' | 'current'

export type GraphNode = {
  id: string
  label: string
  title: string
  task: string
  state: NodeState
}

export type GraphEdge = {
  from: string
  to: string
  kind: 'task' | 'dependency' | 'order'
}

export type Graph = { nodes: GraphNode[]; edges: GraphEdge[]; more: number }

export const GRAPH_NODE_CAP = 120
export const GRAPH_PROPS_BUDGET = 60_000
const TITLE_CHARS = 40

export const hubOf = (key: string) => `#${key}`

function clip(text: string, chars: number): string {
  return text.length > chars ? `${text.slice(0, chars - 1)}…` : text
}

function build(items: readonly Row[], total: number): Graph {
  const keys = [...new Set(items.map(item => item.key))].sort()
  const ids = new Set(items.map(item => item.id))
  const nodes: GraphNode[] = [
    ...keys.map(key => ({
      id: hubOf(key),
      label: key,
      title: key,
      task: key,
      state: 'task' as const,
    })),
    ...items.map(item => ({
      id: item.id,
      label: item.id,
      title: clip(item.title, TITLE_CHARS),
      task: item.key,
      state: item.isCurrent
        ? ('current' as const)
        : item.isBlocked
          ? ('blocked' as const)
          : ('eligible' as const),
    })),
  ]
  const edges: GraphEdge[] = items.map(item => ({
    from: item.id,
    to: hubOf(item.key),
    kind: 'task',
  }))
  for (const item of items) {
    for (const dep of item.dependsOn) {
      // A dependency no longer in the backlog is resolved: pm stops blocking on it.
      if (dep !== item.id && ids.has(dep)) {
        edges.push({ from: item.id, to: dep, kind: 'dependency' })
      }
    }
  }
  for (const key of keys) {
    // pm holds an item back for a lower Order of its task, never for an equal one.
    const ordered = items.filter(item => item.key === key && item.order > 0)
    const orders = [...new Set(ordered.map(item => item.order))].sort((a, b) => a - b)
    for (const item of ordered) {
      const before = orders[orders.indexOf(item.order) - 1]
      for (const one of ordered) {
        if (one.order === before) edges.push({ from: item.id, to: one.id, kind: 'order' })
      }
    }
  }
  return { nodes, edges, more: total - items.length }
}

/**
 * The graph tab's data: the current plan's task when there is one, every task
 * otherwise; at most `cap` nodes (hubs included) and `budget` characters of
 * JSON, so the Client's props stay inside the engine's bounds.
 */
export function graphOf(
  listing: Listing,
  currentPlan?: string,
  cap = GRAPH_NODE_CAP,
  budget = GRAPH_PROPS_BUDGET,
): Graph {
  const rows = groupsOf(listing, currentPlan).flatMap(group => group.rows)
  const current = rows.find(row => row.isCurrent)
  const scope = (current ? rows.filter(row => row.key === current.key) : rows).sort(
    byRank,
  )
  let picked: Row[] = []
  for (const row of scope) {
    const hubs = new Set([...picked, row].map(one => one.key)).size
    if (picked.length + 1 + hubs > cap) break
    picked.push(row)
  }
  let graph = build(picked, scope.length)
  while (picked.length > 0 && JSON.stringify(graph).length > budget) {
    picked = picked.slice(0, -1)
    graph = build(picked, scope.length)
  }
  return graph
}
