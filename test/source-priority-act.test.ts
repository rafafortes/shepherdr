// The screen's side of a task's priority, as the live source serves it: the Priority… dialog's two actions (priority-info reads
// what a change would move and what that costs, priority-level makes it as the human, never held to coordinator.maxPriority),
// the Models by priority table's read (models-matrix with `priority`) and its chain writes (model-chain on `task.high`), the
// level of each kind of row the Queue view lists (and the view dropped when a level changes), and the routing of the new
// actions to the machine that owns the task. A real LiveSource with its agents' starts stubbed where they start, as
// source-priority-move.test.ts does; the move itself is that file's and the engine's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import type { ChainRole, ModelsMatrix, PriorityInfo, QueueView } from '../shared/types.ts'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('source-priority-act')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { Machines } = await import('../server/live/machines.ts')

const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
afterAll(() => src.stop())

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
const PI = `pi (${SPARK}, low)`
const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const WHY = 'its failure blocks three other tasks'

let started: { key: string; kind: string; model?: string; effort?: string }[] = []
let stopped: string[] = []
let status = new Map<string, string>()
let background = new Set<string>()
const real = { status: src.agents.status.bind(src.agents), background: src.agents.background.bind(src.agents) }

beforeEach(() => {
  started = []
  stopped = []
  status = new Map()
  background = new Set()
  src.engine.tasks.length = 0
  for (const k of Object.keys(src.agents.records)) delete src.agents.records[k]
  for (const k of ['task.critical.agent', 'task.high.agent', 'models.maxAtOnce', 'coordinator.maxPriority']) src.settings.set(k, null, 'all')
  src.engine.installed = () => true
  src.alert = (() => undefined) as never
  src.agents.status = ((k: string) => status.get(k) ?? 'idle') as never
  src.agents.background = ((k: string) => (background.has(k) ? 'agents' : undefined)) as never
  src.agents.stopTurn = (async (k: string) => {
    stopped.push(k)
  }) as never
  src.agents.restart = (async (spec: { key: string; kind: string; model?: string; effort?: string }, before?: () => Promise<unknown>) => {
    started.push({ key: spec.key, kind: spec.kind, model: spec.model, effort: spec.effort })
    await before?.()
    const r = src.agents.records[spec.key]
    if (r) Object.assign(r, { kind: spec.kind, model: spec.model, effort: spec.effort })
    return null
  }) as never
  src.agents.ensure = (async () => null) as never
})

afterAll(() => Object.assign(src.agents, { status: real.status, background: real.background }))

let n = 0
/** a space whose critical chain is pi on the Spark, low effort (Normal's is Claude Code) */
async function space(name: string) {
  const dir = tmp('source-priority-act-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  for (const [k, v] of [
    ['task.critical.agent', 'pi'],
    ['task.critical.model', SPARK],
    ['task.critical.effort', 'low'],
  ])
    expect(src.settings.set(k, v, 'machine').ok).toBe(true)
  return { p, name: p.name, cli: (args: string[], ctx: { chat?: string } = {}) => src.cli(args, ctx) }
}

/** a task as its start leaves it, its agent between turns on `on` (Claude Code by default), or one that has not started */
function task(project: string, o: { on?: { kind: string; model?: string; effort?: string }; level?: 'high' | 'critical'; waiting?: boolean } = {}) {
  const id = `SPA-${++n}`
  const on = o.on ?? { kind: 'claude' }
  src.engine.tasks.push({
    id,
    n,
    project: placeId.space(project),
    base: 'main',
    title: `Say hello ${n}`,
    desc: 'Add hello.txt.',
    by: 'test',
    created: Date.now(),
    updated: Date.now(),
    told: 'work',
    ...(o.waiting ? { todo: true } : { worktree: tmp('source-priority-act-wt'), branch: 'main', agent: on }),
    ...(o.level ? { priorityLevel: o.level } : {}),
  } as never)
  const key = `${id}/Agent`
  if (!o.waiting) src.agents.records[key] = { key, name: id, ...on, cwd: tmp('source-priority-act-agent'), workspace: project, logs: [], started: Date.now() } as never
  const t = src.engine.tasks.find((x) => x.id === id)
  if (!t) throw new Error('the task was just added')
  return { t, id, key }
}

type Info = PriorityInfo & { ok: boolean; error?: string }
type Done = { ok: boolean; error?: string; said?: string }
const info = async (key: string) => (await src.act({ type: 'priority-info', chat: key })) as Info
const setLevel = async (key: string, level: 'normal' | 'high' | 'critical', more: { why?: string; now?: boolean } = {}) =>
  (await src.act({ type: 'priority-level', chat: key, level, ...more })) as Done

describe('priority-info: what the dialog reads of a task', () => {
  test('a task that has started, at normal: its level, an empty log, and where a raise to critical would move it and what that costs', async () => {
    const s = await space('spa-info')
    const { id, key } = task(s.name)
    const r = await info(key)
    expect(r).toMatchObject({ ok: true, level: 'normal', log: [] })
    expect(r.waiting).toBeUndefined()
    // high sets no chain here, so a raise to it moves nothing; critical's primary is another CLI, a fresh session
    expect(Object.keys(r.moves)).toEqual(['critical'])
    expect(r.moves.critical).toEqual({
      to: PI,
      cross: true,
      cost: ['it is between turns, so no turn is cut', 'it starts a fresh session on pi, with the brief, the commits and the recent chat'],
      waits: 'within seconds: it is idle',
    })
    // reading changes nothing
    expect(started).toEqual([])
    expect(src.engine.tasks.find((t) => t.id === id)?.priorityLevel).toBeUndefined()
  })

  test('a turn at work and work in the background are costs, and the move waits for the turn', async () => {
    const s = await space('spa-info-busy')
    const { key } = task(s.name)
    status.set(key, 'working')
    background.add(key)
    const move = (await info(key)).moves.critical
    expect(move?.cost).toEqual(['its working turn is cut short', 'the work it runs in the background is stopped', 'it starts a fresh session on pi, with the brief, the commits and the recent chat'])
    expect(move?.waits).toBe('once it is idle: its turn is running')
  })

  test('the same CLI resumes its session, and one of pi or Codex says its background work cannot be seen', async () => {
    const s = await space('spa-info-same')
    const { key } = task(s.name, { on: { kind: 'pi', model: 'x/y' } })
    const move = (await info(key)).moves.critical
    expect(move?.cross).toBe(false)
    expect(move?.cost).toEqual([
      'it is between turns, so no turn is cut',
      'anything pi ran in the background is stopped too (Shepherdr cannot see that for pi)',
      'its session resumes on the new model and effort',
    ])
  })

  test('refused words when its target is not installed or is full: the command’s own, nothing changed', async () => {
    const s = await space('spa-info-refused')
    const { key } = task(s.name)
    src.engine.installed = (k: string) => k !== 'pi'
    expect((await info(key)).moves.critical?.refused).toContain("Not moved: pi isn't installed on this machine. Nothing was changed.")
    src.engine.installed = () => true
    expect((await info(key)).moves.critical?.refused).toBeUndefined()
    // the target's cap is full: another task runs there
    expect(src.settings.set('models.maxAtOnce', 'spark=1', 'all').ok).toBe(true)
    const other = task(s.name, { on: { kind: 'pi', model: SPARK, effort: 'low' } })
    status.set(other.key, 'working')
    expect((await info(key)).moves.critical?.refused).toContain('Not moved')
    expect(started).toEqual([])
  })

  test('a task that has not started has nothing to move; a paused one says it is not moved now', async () => {
    const s = await space('spa-info-waiting')
    const waiting = task(s.name, { waiting: true })
    expect((await info(waiting.key)).moves).toEqual({})
    const paused = task(s.name)
    paused.t.paused = 'idle'
    expect((await info(paused.key)).moves.critical?.cost).toEqual(['it is paused and moving it would end that, so it is not moved now'])
  })

  test('after a raise whose move waits: the level, the log with who and why, the words the row says, and the same level’s move', async () => {
    const s = await space('spa-info-pending')
    const { id, key } = task(s.name)
    status.set(key, 'working')
    expect(await setLevel(key, 'critical', { why: WHY })).toMatchObject({ ok: true })
    const r = await info(key)
    expect(r.level).toBe('critical')
    expect(r.log).toEqual([expect.objectContaining({ by: 'the human', from: 'normal', to: 'critical', why: WHY })])
    expect(r.waiting).toBe(`Moves to ${PI}, its critical priority's models, once it is idle: its turn is running.`)
    // the move the current priority left waiting can be taken now; a lowering moves nothing
    expect(Object.keys(r.moves)).toEqual(['critical'])
    expect(src.engine.tasks.find((t) => t.id === id)?.levelMove).toBeDefined()
  })

  test('no such task is said in words', async () => {
    expect(await info('NOPE-1/Agent')).toEqual({ ok: false, error: 'No such task.' } as never)
    expect(await setLevel('NOPE-1/Agent', 'high')).toEqual({ ok: false, error: 'No such task.' })
  })
})

describe('priority-level: the human sets it, and the answer is the command’s own', () => {
  test('a waiting task takes it with a reason; the log says the human set it; the answer says what it will run on', async () => {
    const s = await space('spa-level')
    const { t, key } = task(s.name, { waiting: true })
    const r = await setLevel(key, 'critical', { why: `  ${WHY}\n` })
    expect(r.ok).toBe(true)
    expect(r.said).toContain(`${t.id}'s priority is critical now (it was normal).`)
    expect(r.said).toContain(`It will run on ${PI}`)
    expect(t.priorityLevel).toBe('critical')
    expect(t.priorityLog).toEqual([expect.objectContaining({ by: 'the human', from: 'normal', to: 'critical', why: WHY })])
  })

  test('no reason is needed (a coordinator’s must give one), and coordinator.maxPriority does not limit the human', async () => {
    const s = await space('spa-level-human')
    expect(src.settings.set('coordinator.maxPriority', 'normal', 'all').ok).toBe(true)
    const { t, id, key } = task(s.name, { waiting: true })
    // the space's coordinator is refused by its own limit; the web app is not
    const refused = await s.cli(['task', 'priority', id, 'critical', '--why', WHY], { chat: placeId.space(s.name) })
    expect(refused.code).toBe(1)
    expect(t.priorityLevel).toBeUndefined()
    const r = await setLevel(key, 'critical')
    expect(r.ok).toBe(true)
    expect(t.priorityLevel).toBe('critical')
    expect(t.priorityLog?.[0]?.why).toBeUndefined()
  })

  test('lowering and the same priority again say so; a Done task is refused in words', async () => {
    const s = await space('spa-level-lower')
    const { t, id, key } = task(s.name, { waiting: true, level: 'high' })
    expect((await setLevel(key, 'high')).said).toBe(`${id}'s priority is high already.`)
    const down = await setLevel(key, 'normal')
    expect(down.said).toContain(`${id}'s priority is normal now (it was high).`)
    expect(t.priorityLevel).toBeUndefined()
    t.merged = true
    const done = await setLevel(key, 'critical')
    expect(done.ok).toBe(false)
    expect(done.error).toContain(`${id} is Done already`)
  })

  test('a level that is none of the three is refused in words and changes nothing: the action is JSON nobody has checked', async () => {
    const s = await space('spa-level-unknown')
    const { t, key } = task(s.name, { waiting: true, level: 'high' })
    const log = [{ at: 1, by: 'the human', from: 'normal', to: 'high' }]
    t.priorityLog = structuredClone(log) as never
    for (const level of ['urgent', 'HIGH', '', 2, null, undefined]) {
      const r = (await src.act({ type: 'priority-level', chat: key, level: level as never, why: WHY })) as Done
      expect(r).toEqual({ ok: false, error: 'A priority is normal, high or critical.' })
    }
    // an unknown level is not normal: the task keeps its level and its log, and no move was started
    expect(t.priorityLevel).toBe('high')
    expect(t.priorityLog).toEqual(log as never)
    expect(started).toEqual([])
    // it is refused before the task is looked up, so no word of the task is in the answer
    expect(await src.act({ type: 'priority-level', chat: 'NOPE-1/Agent', level: 'urgent' as never })).toEqual({ ok: false, error: 'A priority is normal, high or critical.' })
  })

  test('a reason that is not text is no reason: the level is set, and the log keeps none', async () => {
    const s = await space('spa-level-why')
    const { t, key } = task(s.name, { waiting: true })
    for (const [level, why] of [
      ['high', 42],
      ['critical', { text: WHY }],
      ['normal', [WHY]],
    ] as const) {
      const r = (await src.act({ type: 'priority-level', chat: key, level, why: why as never })) as Done
      expect(r.ok).toBe(true)
      expect(r.said).toContain(`${t.id}'s priority is ${level} now`)
    }
    expect(t.priorityLevel).toBeUndefined()
    expect(t.priorityLog?.map((c) => [c.from, c.to])).toEqual([
      ['normal', 'high'],
      ['high', 'critical'],
      ['critical', 'normal'],
    ])
    for (const c of t.priorityLog ?? []) expect(c.why).toBeUndefined()
  })

  test('a critical task is first in line, and lowering it says it is back in line by its age', async () => {
    const s = await space('spa-level-critical')
    const { id, key } = task(s.name, { waiting: true })
    const up = await setLevel(key, 'critical', { why: WHY })
    expect(up.said).toContain('Critical is first in line as well')
    const down = await setLevel(key, 'normal')
    expect(down.said).toContain(`${id}'s priority is normal now (it was critical). It is back in line by its age.`)
  })

  test('a raise of a started task moves it at a safe point; move now moves it at once and the answer says what it cost', async () => {
    const s = await space('spa-level-now')
    const { t, key } = task(s.name)
    status.set(key, 'working')
    const waits = await setLevel(key, 'critical', { why: WHY })
    expect(waits.said).toContain(`Its agent (Claude Code) moves to ${PI}, its critical priority's models, once it is idle: its turn is running.`)
    expect(started).toEqual([])
    expect(t.levelMove).toBeDefined()
    // the same priority again with move now takes the move that waits
    const now = await setLevel(key, 'critical', { now: true })
    expect(now.ok).toBe(true)
    expect(now.said).toContain(`Moved now to ${PI}, its critical priority's models: its working turn was cut short; it started a fresh session on pi`)
    expect(stopped).toEqual([key])
    expect(started).toEqual([{ key, kind: 'pi', model: SPARK, effort: 'low' }])
    expect(t.levelMove).toBeUndefined()
  })

  test('move now with the change in one go: a raise and the move together, the log saying the human', async () => {
    const s = await space('spa-level-both')
    const { t, key } = task(s.name)
    const r = await setLevel(key, 'critical', { why: WHY, now: true })
    expect(r.said).toContain('critical now (it was normal).')
    expect(r.said).toContain('it was between turns, so no turn was cut')
    expect(started).toHaveLength(1)
    expect(t.priorityLog?.[0]).toMatchObject({ by: 'the human', why: WHY })
  })

  test('move now is refused with the command’s words and nothing changed when the target is not installed or is full', async () => {
    const s = await space('spa-level-refused')
    const { t, key } = task(s.name)
    src.engine.installed = (k: string) => k !== 'pi'
    const r = await setLevel(key, 'critical', { why: WHY, now: true })
    expect(r.ok).toBe(false)
    expect(r.error).toContain("Not moved: pi isn't installed on this machine. Nothing was changed.")
    expect(t.priorityLevel).toBeUndefined()
    expect(t.priorityLog).toBeUndefined()
    expect(stopped).toEqual([])
    expect(started).toEqual([])
    // without move now the same raise is made, and its move waits for the CLI
    src.engine.installed = () => true
    expect((await setLevel(key, 'critical', { why: WHY })).ok).toBe(true)
    expect(t.priorityLevel).toBe('critical')
  })
})

describe('the Queue view marks a task’s priority in every kind of row, and a change shows at once', () => {
  test('held, queued after another, scheduled and To do rows carry their level; a normal one carries none', async () => {
    const s = await space('spa-queue')
    const root = task(s.name)
    const base = { project: placeId.space(s.name), base: 'main', by: 'test', desc: '', created: Date.now(), updated: Date.now() }
    const rows = [
      { id: 'SPQ-1', n: 901, title: 'Held', held: { why: 'slots', since: Date.now() }, priorityLevel: 'high' },
      { id: 'SPQ-2', n: 902, title: 'Queued', after: [root.id], priorityLevel: 'critical' },
      { id: 'SPQ-3', n: 903, title: 'Scheduled', scheduled: { at: Date.now() + 3_600_000 }, priorityLevel: 'high' },
      { id: 'SPQ-4', n: 904, title: 'To do', todo: true, priorityLevel: 'critical' },
      { id: 'SPQ-5', n: 905, title: 'Plain', todo: true },
    ]
    for (const r of rows) src.engine.tasks.push({ ...base, ...r } as never)
    const q = ((await src.act({ type: 'queue-view' })) as QueueView).waiting
    const held = q.groups.flatMap((g) => g.tasks).find((t) => t.id === 'SPQ-1')
    expect(held?.level).toBe('high')
    expect(q.queued.flatMap((g) => g.tasks).find((t) => t.id === 'SPQ-2')?.level).toBe('critical')
    expect(q.scheduled.find((t) => t.id === 'SPQ-3')?.level).toBe('high')
    expect(q.todo.find((t) => t.id === 'SPQ-4')?.level).toBe('critical')
    expect(q.todo.find((t) => t.id === 'SPQ-5')).toBeDefined()
    expect(q.todo.find((t) => t.id === 'SPQ-5')).not.toHaveProperty('level')
  })

  test('a change of priority drops the kept view: the next read has it, not the one built a moment ago', async () => {
    const s = await space('spa-queue-fresh')
    const a = task(s.name, { waiting: true })
    const todo = async () => ((await src.act({ type: 'queue-view' })) as QueueView).waiting.todo.find((t) => t.id === a.id)
    expect(await todo()).toBeDefined()
    expect(await todo()).not.toHaveProperty('level')
    // (a To do row has no held stamp: only the drop makes the next read see the change)
    expect((await setLevel(a.key, 'high')).ok).toBe(true)
    expect((await todo())?.level).toBe('high')
    expect((await setLevel(a.key, 'normal')).ok).toBe(true)
    expect(await todo()).not.toHaveProperty('level')
  })
})

describe('Models by priority: the table is read apart, and its chains are written like any other', () => {
  const matrix = async (priority?: boolean) => (await src.act({ type: 'models-matrix', ...(priority ? { priority } : {}) })) as ModelsMatrix

  test('the priority read has the four chains of the levels and the Routing read has none of their keys', async () => {
    const s = await space('spa-matrix')
    const levels = await matrix(true)
    expect(levels.slots.map((x) => x.role).filter((r, i, all) => all.indexOf(r) === i)).toEqual(['task.high', 'task.critical', 'reviewer.high', 'reviewer.critical'])
    expect(levels.plain).toEqual([])
    const row = levels.rows.find((r) => r.id === placeId.space(s.name))
    expect(row?.chains['task.critical']?.steps.map((x) => x.cli)).toEqual(['pi'])
    // a level that sets no chain follows Normal, shown so
    expect(row?.chains['task.high']).toMatchObject({ normal: true, steps: [] })
    // the Routing read carries none of it
    const routing = await matrix()
    expect(routing.slots.every((x) => ['task', 'coordinator', 'reviewer', 'advisor'].includes(x.role))).toBe(true)
    expect(routing.rows.length).toBeGreaterThan(0)
    expect(Object.keys(routing.rows[0]?.values ?? {}).some((k) => /\.(high|critical)\./.test(k))).toBe(false)
    expect(routing.rows[0]?.chains).not.toHaveProperty('task.high')
  })

  test('a level chain is written with the model-chain action: insert, move and reset keep Same as Normal for what is left', async () => {
    const s = await space('spa-chain-write')
    const place = placeId.space(s.name)
    const write = (role: ChainRole, op: object) => src.act({ type: 'model-chain', role, place, ...op } as never)
    expect(await write('task.high', { op: 'insert', at: 0, cli: 'Codex' })).toEqual({ ok: true })
    const high = (await matrix(true)).rows.find((r) => r.id === place)?.chains['task.high']
    expect(high?.steps.map((x) => x.cli)).toEqual(['Codex'])
    expect(high).not.toHaveProperty('normal')
    // a refusal says why and writes nothing: a role that is no level's is no chain
    expect(await write('task.low' as never, { op: 'reset' })).toMatchObject({ ok: false })
    expect(await write('task.high', { op: 'reset' })).toEqual({ ok: true })
    const back = (await matrix(true)).rows.find((r) => r.id === place)?.chains['task.high']
    expect(back).toMatchObject({ normal: true, steps: [] })
  })

  test('a priority that follows Normal has no entries to move or remove, and takes a first entry only as its Primary, with no backup carried along', async () => {
    const s = await space('spa-chain-follows')
    const place = placeId.space(s.name)
    const write = (role: ChainRole, op: object) => src.act({ type: 'model-chain', role, place, ...op } as never)
    const steps = async (role: ChainRole) => (await matrix(true)).rows.find((r) => r.id === place)?.chains[role]?.steps.map((x) => x.cli)
    // a stale backup under a primary that follows Normal is not an entry: the first insert leaves a Primary alone
    expect(src.settings.set('task.high.fallback', 'pi', 'machine').ok).toBe(true)
    expect(await write('task.high', { op: 'insert', at: 1, cli: 'Codex' })).toEqual({ ok: false, error: 'This priority follows Normal: give it a Primary first.' })
    expect(await write('task.high', { op: 'move', from: 0, to: 1 })).toEqual({ ok: false, error: 'This priority follows Normal: it has no entries to move.' })
    expect(await write('task.high', { op: 'remove', at: 0 })).toEqual({ ok: false, error: 'That position has no entry to remove.' })
    expect(await steps('task.high')).toEqual([])
    expect(await write('task.high', { op: 'insert', at: 0, cli: 'Codex' })).toEqual({ ok: true })
    expect(await steps('task.high')).toEqual(['Codex'])
  })

  test('a write to a priority’s chain for the tasks’ agents looks at the waiting tasks again, as a task chain’s does; a reviewer’s does not need to', async () => {
    const s = await space('spa-chain-release')
    const place = placeId.space(s.name)
    let released = 0
    const release = src.engine.release.bind(src.engine)
    src.engine.release = (() => {
      released++
      return release()
    }) as never
    try {
      await src.act({ type: 'model-chain', role: 'task.high', place, op: 'insert', at: 0, cli: 'Codex' })
      expect(released).toBeGreaterThan(0)
      released = 0
      await src.act({ type: 'model-chain', role: 'reviewer.high', place, op: 'insert', at: 0, cli: 'Codex' })
      expect(released).toBe(0)
    } finally {
      src.engine.release = release
    }
  })
})

describe('the new actions reach the machine that owns the task', () => {
  test('priority-info and priority-level are routed by their chat, as pin is', () => {
    const owner = (k: string) => ({ key: k }) as never
    const route = (a: object) => Machines.prototype.ownerOfAction.call({ owner } as never, a as never)
    const owned = (a: object) => (route(a) as unknown as { key: string } | undefined)?.key
    expect(owned({ type: 'priority-info', chat: 'WEB-1/Agent' })).toBe('WEB-1/Agent')
    expect(owned({ type: 'priority-level', chat: 'WEB-1/Agent', level: 'high' })).toBe('WEB-1/Agent')
    expect(owned({ type: 'pin', chat: 'WEB-1/Agent', on: true })).toBe('WEB-1/Agent')
    // the table’s read is routed by its place, as Routing’s is
    expect(owned({ type: 'models-matrix', place: 'p:nas:web', priority: true })).toBe('p:nas:web')
  })
})
