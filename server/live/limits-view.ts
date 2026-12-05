// Settings → Models → Limits & usage and Queue: what this machine holds, in one read each. The Limits & usage read (limitsView) is the machine's
// own limits (Max tasks, the start limits, the alert thresholds), each space's (Max tasks, Merge train, and its sub-limit per provider
// or model) and the providers and models with their caps and usage; the Queue read (queueView) is what waits now and why, the held
// groups, the line of tasks queued, scheduled, to do and merging, the advisor's questions and the reviews. Apart, because the Limits
// read is the expensive one (it adds up every model's usage) and the queue needs none of it. Nothing is stored here and nothing is
// decided here: the settings are read at each level the way Settings reads them (Settings.pick), the numbers now come from the health
// sample and the engine's own accessors, the providers from the summary (models-summary.ts), and a write is the setting action at the
// cell's place. Both are built from their inputs, with `now` as a parameter for a test.

import { capFor, type MaxEntry, parseMaxAtOnce, unblockInfo } from '../../shared/model-caps.ts'
import { busyOff, fullyOff } from '../../shared/off-list.ts'
import type { RaisedLevel } from '../../shared/priority.ts'
import { placeOrder } from '../../shared/space-order.ts'
import type {
  LimitByRole,
  LimitCell,
  LimitColumn,
  LimitKnown,
  LimitProvider,
  LimitRow,
  LimitSpaceRow,
  LimitSwitch,
  LimitsQueue,
  LimitsView,
  LimitTable,
  MatrixRole,
  ModelsMatrix,
  ModelsSummary,
  QueueTask,
  QueueView,
  SettingRow,
  SummaryProvider,
  SummaryRange,
  SummaryUsage,
  UnblockInfo,
  WaitingGroup,
  WaitingNow,
  WaitingTask,
} from '../../shared/types.ts'
import { covers } from './engine/choose.ts'
import type { HeldWhy } from './engine/engine.ts'
import { busy, memPct, type Sample, shortage, swapPct } from './health.ts'
import { capsOf, clock, keyOf, keyWords, providerWords, type RunOn } from './models-summary.ts'
import { placeId } from './places.ts'
import { holdOf, switchShare, usableFigure } from './quota-switch.ts'
import { CATALOG, kindOf, type Level, type Settings } from './settings.ts'
import { modelKey, providerOf, type UsageLedger } from './usage-ledger.ts'

/** the machine's keys that start tasks, in the order the page shows them */
export const MACHINE_KEYS = [
  'machine.maxTasks',
  'machine.startLoad',
  'machine.startPressure',
  'machine.startMemoryPressure',
  'machine.startIoPressure',
  'machine.startMemory',
  'machine.startSwap',
  'machine.startEvery',
]
/** the keys of the coordinator's alerts (machine.alert…), the page's second group */
export const ALERT_KEYS = ['machine.alertLoad', 'machine.alertMemory', 'machine.alertDisk', 'machine.alertHerdr']
/** the per-space keys: the space's priority in this machine's queue, its Max tasks, and its Merge train */
export const SPACE_KEYS = ['space.priority', 'space.maxTasks', 'merge.train']

/** one held task as the engine holds it: its space (key and shown name), why it waits, its line in words, and the entry
 *  that holds it for its model (its name, what runs under it now and its limit) */
export interface HeldFact {
  id: string
  space: string
  spaceName: string
  why: HeldWhy
  words: string
  priority?: boolean
  /** its priority when it is not normal: the Queue tab marks the row */
  level?: RaisedLevel
  entry?: { name: string; count: number; max: number }
  /** for a task held for its models with no cap to name: the provider whose usage is at the quota switch point, and what the
   *  window says (`5 h window at 86%, switch at 80%, until Today 14:00`) */
  quota?: { name: string; words: string }
  /** for a task held as blocked: whether a 0 in the caps blocks it, a model off the available list, or both; `noModels`: every
   *  one that is unavailable is on a CLI that offers no model (its list is none) */
  blockedBy?: { zero: boolean; unavailable: boolean; noModels?: boolean; kept?: boolean }
  /** the caps entry at 0 that blocks a task held as blocked, and the level it is set at: the group's Unblock writes it there
   *  (the same shape a screen's Unblock has, shared/model-caps.ts unblockOfEntry) */
  blockedEntry?: UnblockInfo
}

/** the Unblock of a group of tasks held as blocked (0 allowed): the entry that blocks them, where it is set, and the caps texts
 *  a write needs. None when the group's tasks are held by different entries (a write lifts one) or when what blocks them is not
 *  a 0 at all (a model off the available list, one kept for a priority) */
function unblockOfGroup(hs: HeldFact[], caps: ModelsMatrix['caps']): WaitingGroup['unblock'] {
  const entries = [...new Map(hs.flatMap((h) => (h.blockedEntry ? [[`${h.blockedEntry.scope}:${h.blockedEntry.space ?? ''}:${h.blockedEntry.key}`, h.blockedEntry] as const] : []))).values()]
  if (entries.length !== 1) return undefined
  const e = entries[0]
  if (!e) return undefined
  return { ...e, caps }
}

/** what the Limits & usage tab is read from. The tasks that wait are not here: the Queue tab reads them (QueueInput), so each
 *  tab's read builds only what it draws; this tab counts the held ones per space (the Spaces table's `1 held`) */
export interface LimitsInput {
  now: number
  settings: Settings
  host: string
  machineName: string
  matrix: ModelsMatrix
  summary: ModelsSummary
  /** the ledger the Requests column sums (usage-ledger.ts: its hourly buckets, over the period's whole hours) */
  usage: UsageLedger
  /** what the Requests column covers on this read: the period the page picked, in words, and its bounds as the ledger sums
   *  them — the same object on the view (limitsView's `range`), so the screen and the sums cannot disagree */
  range: SummaryRange
  period: { from: number; to: number }
  /** what counts toward models.maxAtOnce now: the model key, the space's key (~ for home), the role that runs it and, for a
   *  task, its id */
  runs: (RunOn & { role: MatrixRole; id?: string })[]
  /** the tasks held for room now, each by its space's key */
  held: Pick<HeldFact, 'space'>[]
  working: number
  waitingOnYou: number
  /** the working tasks of each space, by its key */
  workingIn: Record<string, number>
  /** the health sample (health.ts) and whether herdr answers */
  sample?: Sample
  herdr: boolean
  /** the patterns the + column can add */
  known: LimitKnown[]
}

/** what the Queue tab is read from: the held tasks as the engine holds them, the whole line of tasks waiting to start and the
 *  questions and reviews that wait. It needs no usage, no providers and no summary: those are Limits & usage's */
export interface QueueInput {
  now: number
  settings: Settings
  host: string
  matrix: ModelsMatrix
  held: HeldFact[]
  working: number
  /** the working tasks of each space, by its key */
  workingIn: Record<string, number>
  /** the health sample (health.ts) and whether herdr answers */
  sample?: Sample
  herdr: boolean
  advisor: { chat: string; task?: string; words: string }[]
  reviews: { task: string; space: string; words: string }[]
  /** the whole line of tasks waiting to start (queued, scheduled, To do and merges), as the engine lists them */
  queue: LimitsQueue
}

/** the setting's row as Settings draws it (its label, hint and control), with the value its level reads */
function rowOf(key: string, value: string): SettingRow {
  const r = CATALOG.flatMap((s) => s.rows).find((x) => x.key === key)
  if (!r) throw new Error(`No setting ${key}`)
  return { ...r, value } as SettingRow
}

/** the label and the hint of a key, as Settings names it */
const titleOf = (key: string) => {
  const r = CATALOG.flatMap((s) => s.rows).find((x) => x.key === key)
  return { title: r?.label ?? key, hint: r?.hint }
}

/** the live number of a key beside its value, where the machine's sample gives one */
function nowOf(key: string, s: Sample | undefined, l: { max: number | null; working: number; waiting: number; herdr: boolean; atMachine: boolean }): string | undefined {
  if (key === 'machine.maxTasks') return l.atMachine ? `${l.working}${l.max === null ? '' : ` of ${l.max}`} working${l.waiting ? `, ${l.waiting} wait on you` : ''}` : undefined
  if (key === 'machine.alertHerdr') return l.atMachine ? (l.herdr ? 'herdr answers now' : "herdr doesn't answer now") : undefined
  if (!s || !l.atMachine) return undefined
  if (key === 'machine.startLoad') return `${((s.load5 ?? s.load) / s.cores).toFixed(2)}× cores now`
  if (key === 'machine.alertLoad') return `${(s.load / s.cores).toFixed(2)}× cores now`
  if (key === 'machine.startPressure') return s.cpuSome === undefined ? 'no pressure reading' : `${s.cpuSome}% now`
  if (key === 'machine.startMemoryPressure') return s.memSome === undefined ? 'no pressure reading' : `${Math.round(s.memSome)}% now`
  if (key === 'machine.startIoPressure') return s.ioSome === undefined ? 'no pressure reading' : `${Math.round(s.ioSome)}% now`
  if (key === 'machine.startMemory' || key === 'machine.alertMemory') return `${memPct(s)}% now`
  if (key === 'machine.startSwap') return s.swapTotal ? `${swapPct(s)}% now` : 'no swap'
  if (key === 'machine.alertDisk') return `${Math.max(0, ...s.disks.map((d) => d.pct))}% now`
  return undefined
}

/** one cell: a key at one level (Everywhere, this machine, or a space), with where its value comes from and the number now */
function cellOf(input: LimitsInput, key: string, level: Level, place: string, atMachine: boolean): LimitCell {
  const { settings: s } = input
  const p = s.pick(key, level)
  const kind = level === 'all' ? 'all' : level === 'machine' ? 'machine' : 'space'
  const words = nowOf(key, input.sample, { max: s.machine('machine').max, working: input.working, waiting: input.waitingOnYou, herdr: input.herdr, atMachine })
  return { key, place, row: rowOf(key, p.value), from: p.from, set: p.from === kind, ...(words ? { now: words } : {}) }
}

/** the rows of a machine table: Everywhere, then this machine, each with a cell per key */
function machineTable(input: LimitsInput, keys: string[], machinePlace: string): LimitTable {
  const cols: LimitColumn[] = keys.map((key) => ({ key, ...titleOf(key) }))
  const level = (id: string, name: string, kind: 'all' | 'machine', lvl: Level, place: string): LimitRow => ({
    id,
    name,
    kind,
    cells: Object.fromEntries(keys.map((key) => [key, cellOf(input, key, lvl, place, kind === 'machine')])),
  })
  const everywhere = level('all', 'Everywhere', 'all', 'all', 'all')
  const here = level(machinePlace, input.machineName, 'machine', 'machine', machinePlace)
  return { columns: cols, rows: [everywhere, here] }
}

/** the Machine table's columns: the start limits, and Merge train when Everywhere sets one (a default the spaces read) */
export function machineColumns(s: Settings): string[] {
  return s.pick('merge.train', 'all').from === 'all' ? [...MACHINE_KEYS, 'merge.train'] : MACHINE_KEYS
}

/** why the machine holds a task now, in words: herdr does not answer, its CPU is past the limit (load or pressure), its
 *  memory (in use, in swap or under pressure), or its I/O pressure */
export function machineReason(sample: Sample | undefined, herdr: boolean, s: Settings): string {
  const l = s.machine('machine')
  const why: string[] = []
  if (!herdr) why.push("herdr doesn't answer")
  if (sample) {
    const b = busy(sample, l)
    if (b === 'cpu')
      why.push(
        `CPU is busy: load ${((sample.load5 ?? sample.load) / sample.cores).toFixed(2)}× cores${l.startLoad !== null ? ` (limit ${l.startLoad}×)` : ''}${sample.cpuSome !== undefined && l.startPressure !== null ? `, pressure ${sample.cpuSome}% (limit ${l.startPressure}%)` : ''}`,
      )
    if (b === 'memory' || b === 'io')
      why.push([...(l.startMemory !== null && memPct(sample) > l.startMemory ? [`memory ${memPct(sample)}% (limit ${l.startMemory}%)`] : []), ...shortage(sample, l)].join(', '))
  }
  return why.join(' · ') || 'the machine has room now: the next look starts it'
}

/** the held tasks grouped by what holds them, in the order the page names them: machine slots, the machine's load, its
 *  spaces' caps (one group each), the models' caps (one group each, by the entry that holds them), every model out, and the
 *  cut-off tasks that go back to work first */
export function waitingOf(input: QueueInput): WaitingNow {
  // the held tasks come from the engine's heldTasks() already in start order: number them there, never sort them here
  const orderOf = new Map(input.held.map((h, i) => [h, i]))
  const task = (h: HeldFact): WaitingTask => ({ id: h.id, space: h.spaceName, words: h.words, ...(h.level ? { level: h.level } : {}), order: orderOf.get(h) })
  const of = (why: HeldWhy) => input.held.filter((h) => h.why === why)
  const groups: WaitingGroup[] = []
  const machine = input.settings.machine('machine')
  if (of('slots').length)
    groups.push({ id: 'slots', title: 'Machine slots are full', limit: `${input.working}${machine.max === null ? '' : ` of ${machine.max}`} working`, tasks: of('slots').map(task) })
  // 0 is a limit of its own: none starts here, so the group says so rather than naming a busy machine
  if (of('zero').length) groups.push({ id: 'zero', title: 'This machine is set to 0 tasks', limit: '0 tasks', tasks: of('zero').map(task) })
  if (of('machine').length) groups.push({ id: 'machine', title: 'The machine is too busy', limit: machineReason(input.sample, input.herdr, input.settings), tasks: of('machine').map(task) })
  // its turn in the line has not come: the tasks ahead of it start first, one every machine.startEvery
  if (of('turn').length) groups.push({ id: 'turn', title: 'Waiting for its turn in the line', tasks: of('turn').map(task) })
  const spaces = [...new Set(of('space').map((h) => h.space))]
  for (const key of spaces) {
    const hs = of('space').filter((h) => h.space === key)
    const e = hs[0]!.entry
    groups.push({ id: `space:${key}`, title: `Space cap · ${hs[0]!.spaceName}`, limit: e ? `${e.count} of ${e.max} working` : undefined, tasks: hs.map(task) })
  }
  for (const key of [...new Set(of('spaceZero').map((h) => h.space))]) {
    const hs = of('spaceZero').filter((h) => h.space === key)
    groups.push({ id: `spaceZero:${key}`, title: `Space set to 0 tasks · ${hs[0]!.spaceName}`, limit: '0 tasks', tasks: hs.map(task) })
  }
  // a model's cap, or (no cap to name) the provider whose usage is at the quota switch point: a group of its own
  const nameOf = (h: HeldFact) => h.entry?.name ?? (h.quota ? `quota ${h.quota.name}` : 'model')
  for (const name of [...new Set(of('model').map(nameOf))]) {
    const hs = of('model').filter((h) => nameOf(h) === name)
    const e = hs[0]!.entry
    const q = hs[0]?.quota
    if (!e && q) groups.push({ id: `quota:${q.name}`, title: `Quota switch point · ${q.name}`, limit: q.words, tasks: hs.map(task) })
    else groups.push({ id: `model:${name}`, title: `Model cap · ${name}`, limit: e ? `${e.count} of ${e.max} at once` : undefined, tasks: hs.map(task) })
  }
  // every model blocked (0 allowed): nothing will free up, so the tasks wait on the limits, not on a slot
  if (of('blocked').length) {
    const by = of('blocked').map((h) => h.blockedBy)
    const gone = by.some((b) => b?.unavailable)
    const zero = by.some((b) => !b || b.zero)
    // a model kept for a higher priority is blocked for the task alone (models.minPriority): its own words, never 0 allowed
    const kept = by.some((b) => b?.kept)
    groups.push({
      id: 'blocked',
      ...(zero
        ? (() => {
            const u = unblockOfGroup(of('blocked'), input.matrix.caps)
            return u ? { unblock: u } : {}
          })()
        : {}),
      title: gone
        ? zero
          ? 'Every model blocked or not available'
          : by.every((b) => !b?.unavailable || b.noModels)
            ? 'Every model on a CLI that offers no model'
            : 'Every model not on the available list'
        : kept
          ? zero
            ? 'Every model blocked or kept for a higher priority'
            : 'Every model kept for a higher priority'
          : 'Every model blocked (0 allowed)',
      tasks: of('blocked').map(task),
    })
  }
  if (of('models').length) groups.push({ id: 'models', title: 'Every model of the space ran out', tasks: of('models').map(task) })
  if (of('resume').length) groups.push({ id: 'resume', title: 'Cut-off tasks go back to work first', tasks: of('resume').map(task) })

  // queued after other tasks: one group per space, in the same queue order as the Spaces table, each group's tasks kept
  // in the order the engine gave them (those whose blockers are all at work first)
  const queuedTask = (q: QueueTask): WaitingTask => ({ id: q.id, space: q.spaceName, words: q.words, ...(q.level ? { level: q.level } : {}), ...(q.need ? { need: q.need } : {}) })
  const listed = listedSpaces(input)
  const bySpace = (key: string) => input.queue.queued.filter((q) => q.space === key)
  const queued: WaitingGroup[] = []
  for (const sp of listed) {
    const tasks = bySpace(sp.key)
    if (tasks.length) queued.push({ id: `queued:${sp.key}`, title: sp.name, tasks: tasks.map(queuedTask) })
  }
  // a space with no Spaces-table row (home when it sets nothing) still keeps its queued tasks
  for (const key of [...new Set(input.queue.queued.map((q) => q.space))]) {
    if (listed.some((sp) => sp.key === key) || !bySpace(key).length) continue
    queued.push({ id: `queued:${key}`, title: bySpace(key)[0]!.spaceName, tasks: bySpace(key).map(queuedTask) })
  }
  // how many queued tasks end at a root you can act on, and the distinct roots they end at
  const needs = input.queue.queued.flatMap((q) => (q.need ? [q.need] : []))
  const behindYou = { tasks: needs.length, roots: [...new Set(needs.map((n) => n.id))] }

  // one summary line per space, with the same working and held counts as the Spaces table, plus its queued count
  const lineOf = (key: string, name: string) => ({
    name,
    working: input.workingIn[key] ?? 0,
    held: input.held.filter((h) => h.space === key).length,
    queued: bySpace(key).length,
  })
  const lines = listed.map((sp) => lineOf(sp.key, sp.name))
  // a space with no Spaces-table row (home when it sets nothing) still gets a line when something waits there
  for (const key of [...new Set([...input.queue.queued.map((q) => q.space), ...input.held.map((h) => h.space)])]) {
    if (listed.some((sp) => sp.key === key)) continue
    const name = input.queue.queued.find((q) => q.space === key)?.spaceName ?? input.held.find((h) => h.space === key)?.spaceName ?? key
    lines.push(lineOf(key, name))
  }
  const spaceLines = lines.filter((s) => s.working || s.held || s.queued)

  return {
    held: input.held.length,
    groups,
    advisor: input.advisor,
    reviews: input.reviews,
    queued,
    scheduled: input.queue.scheduled,
    todo: input.queue.todo,
    merges: input.queue.merges,
    behindYou,
    spaceLines,
  }
}

/** home's key: its settings are the `~` level (places.ts HOME_KEY) */
const HOME = '~'

/** the patterns the models.maxAtOnce entries name, in the order they are first set: this machine's (Everywhere's while it
 *  sets none), then each space's own (the spaces by key) */
export function entryPatterns(s: Settings, spaceKeys: string[]): string[] {
  const machine = capsOf(s).entries.map((e) => e.pattern)
  const spaces = spaceKeys.flatMap((k) => {
    const p = s.pick('models.maxAtOnce', { space: k })
    const c = p.from === 'space' ? parseMaxAtOnce(p.value) : undefined
    return c?.ok ? c.entries.map((e) => e.pattern) : []
  })
  return [...new Set([...machine, ...spaces])]
}

/** the + column's choices, named outside their groups ("pi · Spark (local)"): every provider the summary shows, every model it lists, and the models each CLI's own list
 *  has (the Models page's catalog), each once, lowercase as the entries are; those a CLI's list of available models leaves out are `off` */
export function knownOf(matrix: ModelsMatrix, summary: ModelsSummary): LimitKnown[] {
  const out = new Map<string, LimitKnown>()
  // a pattern its CLI's list leaves out is known by name (a column that names it keeps its words) and marked `off`, so the picker
  // does not offer it; one the list offers, or that something runs on, is not off wherever it is met
  const add = (pattern: string, name: string, kind: LimitKnown['kind'], off = false) => {
    const k = pattern.toLowerCase()
    const had = out.get(k)
    if (!had) out.set(k, { pattern: k, name, kind, ...(off ? { off: true as const } : {}) })
    else if (!off && had.off) delete had.off
  }
  for (const p of summary.providers) add(p.provider, providerWords(p.provider), 'provider', fullyOff(p))
  for (const p of summary.providers) for (const m of p.models) add(m.key, keyWords(m.key), 'model', !!m.unavailable && !busyOff(m))
  for (const [cli, cat] of Object.entries(matrix.catalog)) {
    const kind = kindOf(cli)
    if (!kind) continue
    for (const m of cat.models) {
      const key = keyOf(kind, m.id)
      add(providerOf(key), providerWords(providerOf(key)), 'provider')
      add(key, keyWords(key), 'model')
    }
  }
  return [...out.values()]
}

/** the runs that cover a pattern (a provider or a model key), by the role that runs them, and the tasks among them by id
 *  (in their space's order and number: POL-2 before POL-10) */
function byRoleOf(runs: LimitsInput['runs'], covered: (key: string) => boolean): LimitByRole {
  const byRole: LimitProvider['byRole'] = {}
  const tasks: string[] = []
  for (const r of runs) {
    if (!covered(r.key)) continue
    byRole[r.role] = (byRole[r.role] ?? 0) + 1
    if (r.role === 'task' && r.id) tasks.push(r.id)
  }
  tasks.sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  return tasks.length ? { byRole, tasks } : { byRole }
}

/** the spaces of this machine in queue order: numbered by their priority, then the ones with none as they were listed.
 *  The sort is stable, so spaces with the same number (or none) keep their old order (their tasks go by age). Shared by
 *  the Spaces table and the Waiting list so a group never disagrees with the table's order; the order itself is one
 *  comparator (shared/space-order.ts), the engine's own line and `shepherdr space list` reading it too. The home space has
 *  no place (source.ts HOME_NO_PLACE): a number a hand-edited settings.json keeps there moves nothing, as the arrows read
 *  it, so the table does not order by it either. */
function listedSpaces(input: Pick<LimitsInput, 'settings' | 'matrix' | 'host'>): { id: string; name: string; key: string }[] {
  const s = input.settings
  const listed = input.matrix.rows.filter((r) => r.kind === 'space').map((r) => ({ id: r.id, name: r.name, key: r.id.split(':')[2]! }))
  const homeSets = [...SPACE_KEYS, 'models.maxAtOnce'].some((k) => s.pick(k, { space: HOME }).from === 'space')
  if (homeSets && !listed.some((x) => x.key === HOME)) listed.unshift({ id: placeId.home(input.host), name: 'home', key: HOME })
  const byPlace = placeOrder((key) => (key === HOME ? null : s.spacePriority(key)))
  return listed.sort((a, b) => byPlace(a.key, b.key))
}

/** the Spaces table: each space of this machine in queue order, its Priority, Max tasks and Merge train, and its sub-limit
 *  per pattern column */
function spacesOf(input: LimitsInput): LimitsView['spaces'] {
  const { matrix, summary, settings: s, runs } = input
  const machineEntries: MaxEntry[] = capsOf(s).entries
  // a space's own entries, as its cap text holds them
  const own = (key: string): MaxEntry[] => {
    const p = parseMaxAtOnce(summary.caps.spaces.find((x) => x.key === key)?.text ?? '')
    return p.ok ? p.entries : []
  }
  // the pattern columns: each entry the machine or a space sets, in the order they are first set
  const patterns = entryPatterns(
    s,
    summary.caps.spaces.map((sp) => sp.key),
  )
  const totals = Object.fromEntries(
    patterns.flatMap((p) => {
      const e = capFor(machineEntries, p)
      return e ? [[p, { pattern: e.pattern, max: e.max }]] : []
    }),
  )
  const cols: LimitColumn[] = SPACE_KEYS.map((key) => ({ key, ...titleOf(key) }))
  const listed = listedSpaces(input)
  const rows: LimitSpaceRow[] = listed.map(({ id, name, key }) => {
    const working = input.workingIn[key] ?? 0
    const held = input.held.filter((h) => h.space === key).length
    const maxTasks = s.spaceMax(key)
    const cells: Record<string, LimitCell> = {
      'space.priority': { ...cellOf(input, 'space.priority', { space: key }, id, false), ...(key === HOME ? { now: 'the home space holds no tasks' } : {}) },
      'space.maxTasks': {
        ...cellOf(input, 'space.maxTasks', { space: key }, id, false),
        now: `${working}${maxTasks === null ? '' : ` of ${maxTasks}`} working${held ? ` · ${held} held` : ''}`,
      },
      'merge.train': cellOf(input, 'merge.train', { space: key }, id, false),
    }
    // a space's own entry at 0 blocks that pattern for the space: its Unblock writes it there
    const caps = Object.fromEntries(
      own(key).map((e) => [
        e.pattern,
        {
          max: e.max,
          now: runs.filter((x) => x.space === key && covers(e.pattern, x.key)).length,
          ...(e.max === 0 ? { block: unblockInfo(e, { scope: 'space', at: name, space: key }, e.pattern, own(key)) } : {}),
        },
      ]),
    )
    return { id, name, kind: 'space' as const, key, ...(key === HOME ? { home: true } : {}), working, held, cells, caps }
  })
  return { columns: cols, rows, patterns, totals }
}

/** the keys of the quota switch, the table's columns */
const QUOTA_KEYS = ['quota.switchAt', 'quota.switchLast']

/** the quota switch at every level: Everywhere, this machine, and each space of the Spaces table, with a cell per key */
function quotaTable(input: LimitsInput, machinePlace: string): LimitTable {
  const level = (id: string, name: string, kind: LimitRow['kind'], lvl: Level): LimitRow => ({
    id,
    name,
    kind,
    cells: Object.fromEntries(QUOTA_KEYS.map((key) => [key, cellOf(input, key, lvl, id, false)])),
  })
  return {
    columns: QUOTA_KEYS.map((key) => ({ key, ...titleOf(key) })),
    rows: [
      level('all', 'Everywhere', 'all', 'all'),
      level(machinePlace, input.machineName, 'machine', 'machine'),
      ...quotaSpaces(input).map(({ id, name, key }) => level(id, name, 'space', { space: key })),
    ],
  }
}

/** the spaces the quota table lists: the Spaces table's, and the home space too where it sets a key of the quota switch (a coordinator
 *  of home chooses by it, though home holds no tasks) */
function quotaSpaces(input: LimitsInput) {
  const listed = listedSpaces(input)
  const homeSets = QUOTA_KEYS.some((k) => input.settings.pick(k, { space: HOME }).from === 'space')
  return homeSets && !listed.some((x) => x.key === HOME) ? [{ id: placeId.home(input.host), name: 'home', key: HOME }, ...listed] : listed
}

/** a provider's quota switch for the bars: the share each level that sets one marks, and what a level does now where one of its
 *  windows is at its switch point (quota-switch.ts: only a usable reading holds a start off) */
function switchOf(input: LimitsInput, p: SummaryProvider): LimitSwitch | undefined {
  const s = input.settings
  const levels = [
    { where: input.machineName, own: false, level: 'machine' as Level },
    ...listedSpaces(input).map(({ name, key }) => ({ where: name, own: true, level: { space: key } as Level })),
  ].flatMap((l) => {
    const pick = s.pick('quota.switchAt', l.level)
    const at = switchShare(pick.value)
    // a space that follows the machine is the machine's line; only one that sets its own is a mark and a line of its own
    return at === undefined || (l.own && pick.from !== 'space') ? [] : [{ ...l, at }]
  })
  if (!levels.length) return undefined
  const figure = usableFigure(p.quota, p.quotaRead, input.now)
  const marks = levels.map((l) => ({ at: l.at, where: l.where }))
  const words = figure
    ? levels.flatMap((l) => {
        const hold = holdOf(p.provider, figure, l.at, input.now)
        if (!hold) return []
        const until = hold.resetAt !== undefined ? ` until ${clock(hold.resetAt)}` : ' until a fresher reading is below it'
        return [`${l.own ? `${l.where}: ` : ''}New starts go to backups${until} · ${hold.window} window at ${Math.round(hold.share)}%${hold.estimate ? ' (estimate)' : ''}`]
      })
    : []
  return { marks, words }
}

/** the Providers table: every provider the summary has (its entries, agents, runs, usage or run-outs), with what runs by role,
 *  and what its models made in the period the page picked. The requests, tokens and cost are the ledger's own hourly sums, read
 *  once per model, over the period's bounds: the provider's row is its models added up, so the two rows never disagree */
function providersOf(input: LimitsInput): LimitProvider[] {
  const used = periodSums(input)
  const sum = (list: SummaryUsage[]): SummaryUsage => {
    const t: SummaryUsage = { tokens: 0, calls: 0 }
    for (const x of list) {
      t.tokens += x.tokens
      t.calls += x.calls
      if (x.cost !== undefined) t.cost = (t.cost ?? 0) + x.cost
    }
    return t
  }
  const none: SummaryUsage = { tokens: 0, calls: 0 }
  return input.summary.providers.map((p) => {
    const quota = switchOf(input, p)
    const models = p.models.map((m) => ({ ...m, ...byRoleOf(input.runs, (k) => k === m.key), used: used.get(m.key) ?? none }))
    // the provider's own sum, over every model of it the ledger counted in the period: a model the table filters out from its
    // drawn rows (off the CLI's available list, behind a fold) is still its usage, and the two rows never disagree
    const mine = [...used].filter(([k, u]) => u.calls && providerOf(k) === p.provider).map(([, u]) => u)
    return {
      ...p,
      ...byRoleOf(input.runs, (k) => providerOf(k) === p.provider),
      models,
      used: sum(mine),
      ...(quota ? { switch: quota } : {}),
    }
  })
}

/** each model key's requests, tokens and pi's cost over the period the page asked for, summed from the hourly ledger */
function periodSums(input: LimitsInput): Map<string, SummaryUsage> {
  return input.usage.byKey(input.period.from, input.period.to)
}

/** the view of Settings → Models → Queue: what waits now and why (read only). Built from the engine's line alone: the usage and
 *  the providers of the Limits & usage tab are not read for it */
export function queueView(input: QueueInput): QueueView {
  return { at: input.now, waiting: waitingOf(input) }
}

/** the view of Settings → Models → Limits & usage: every table and the providers (read only; the writes are the setting action) */
export function limitsView(input: LimitsInput): LimitsView {
  const { settings: s, matrix } = input
  const machinePlace = matrix.machine.id
  return {
    at: input.now,
    machine: { id: machinePlace, name: input.machineName, herdr: input.herdr },
    machineTable: machineTable(input, machineColumns(s), machinePlace),
    quota: quotaTable(input, machinePlace),
    alerts: machineTable(input, ALERT_KEYS, machinePlace),
    spaces: spacesOf(input),
    providers: providersOf(input),
    range: input.range,
    caps: input.summary.caps,
    known: input.known,
  }
}
