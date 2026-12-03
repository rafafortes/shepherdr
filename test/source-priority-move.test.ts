// A raise of priority moves a started task's agent onto its priority's models (source.ts moveByPriority, levelMoveWait,
// moveToLevel; cli-commands.ts `task priority … [--now]`). A real LiveSource, its agents' starts stubbed at the one place
// they start (no herdr here), their status, background work and open questions stubbed at the one place each is asked.
// What this file holds: the safe point (a turn, background work, a try due, an open question, a review round or its way
// into main, a pause or a stop each keep the move waiting, and it says so; each ends and the move is made), the caps (a
// target that is full waits, and the next pass moves it once there is room; one task at a time takes the last room), `--now`
// (made at once, its answer says what it cost; refused with nothing changed when the target is full, not installed), the
// answers of the command for a move that waits, a move that was made and a change that moves nothing, and the mark kept
// across a restart of Shepherdr. The same move for each CLI is engine-priority-move.test.ts's and priority-move-launch.test.ts's.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('source-priority-move')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.SHEPHERDR_OPENCODE_DB = join(process.env.SHEPHERDR_HOME, 'no-opencode.db')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')

const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
afterAll(() => src.stop())

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const WHY = 'its failure blocks three other tasks'

/** what a restart started, what was stopped, and what each stub is told to say */
let started: { key: string; kind: string; model?: string; effort?: string; first?: string }[] = []
let stopped: string[] = []
let status = new Map<string, string>()
let background = new Set<string>()
let retryDue = new Set<string>()
let asking = new Set<string>()
let failStart = false
const real = {
  status: src.agents.status.bind(src.agents),
  background: src.agents.background.bind(src.agents),
  retriesGet: src.retries.get.bind(src.retries),
  openQuestion: src.chats.openQuestion.bind(src.chats),
}

beforeEach(() => {
  started = []
  stopped = []
  status = new Map()
  background = new Set()
  retryDue = new Set()
  asking = new Set()
  failStart = false
  src.engine.tasks.length = 0
  for (const k of Object.keys(src.agents.records)) delete src.agents.records[k]
  for (const k of ['task.critical.agent', 'task.critical.model', 'task.critical.effort', 'task.critical.fallback', 'task.high.agent', 'models.maxAtOnce', 'task.agent', 'task.fallback'])
    src.settings.set(k, null, 'all')
  src.engine.installed = () => true
  src.alert = (() => undefined) as never
  src.agents.status = ((k: string) => status.get(k) ?? 'idle') as never
  src.agents.background = ((k: string) => (background.has(k) ? 'agents' : undefined)) as never
  src.retries.get = ((k: string) => (retryDue.has(k) ? { over: false } : undefined)) as never
  src.chats.openQuestion = ((k: string) => (asking.has(k) ? { id: 'q', at: 1, items: [] } : undefined)) as never
  src.agents.stopTurn = (async (k: string) => {
    stopped.push(k)
  }) as never
  src.agents.restart = (async (spec: { key: string; kind: string; model?: string; effort?: string }, before?: () => Promise<unknown>) => {
    if (failStart) throw new Error('herdr could not open a pane')
    started.push({ key: spec.key, kind: spec.kind, model: spec.model, effort: spec.effort, first: (await before?.()) as string | undefined })
    const r = src.agents.records[spec.key]
    if (r) Object.assign(r, { kind: spec.kind, model: spec.model, effort: spec.effort })
    return null
  }) as never
  src.agents.ensure = (async () => null) as never
})

afterAll(() => {
  Object.assign(src.agents, { status: real.status, background: real.background })
  src.retries.get = real.retriesGet
  src.chats.openQuestion = real.openQuestion
})

let n = 0
/** a space whose critical chain is pi on the Spark, low effort, with Claude Code as its backup (Normal's is Claude Code) */
async function space(name: string) {
  const dir = tmp('source-priority-move-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  for (const [k, v] of [
    ['task.critical.agent', 'pi'],
    ['task.critical.model', SPARK],
    ['task.critical.effort', 'low'],
    ['task.critical.fallback', 'claude'],
  ])
    expect(src.settings.set(k, v, 'machine').ok).toBe(true)
  const cli = async (args: string[]) => src.cli(args, {})
  return { p, name: p.name, cli }
}

/** a task as its start leaves it, its agent between turns on `on` (Claude Code by default) */
function task(project: string, o: { on?: { kind: string; model?: string; effort?: string }; level?: 'high' | 'critical'; chosen?: boolean } = {}) {
  const id = `SPM-${++n}`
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
    worktree: tmp('source-priority-move-wt'),
    branch: 'main',
    ...(o.level ? { priorityLevel: o.level } : {}),
    agent: o.on ?? { kind: 'claude' },
    ...(o.chosen ? { chosen: true } : {}),
  } as never)
  const on = o.on ?? { kind: 'claude' }
  const key = `${id}/Agent`
  src.agents.records[key] = { key, name: id, ...on, cwd: tmp('source-priority-move-agent'), workspace: project, logs: [], started: Date.now() } as never
  const t = src.engine.tasks.find((x) => x.id === id)
  if (!t) throw new Error('the task was just added')
  return { t, id, key }
}

/** the raise, as the human's command makes it (no --now): the mark a started task's move waits on */
async function raised(s: Awaited<ReturnType<typeof space>>, id: string, ...more: string[]) {
  const r = await s.cli(['task', 'priority', id, 'critical', '--why', WHY, ...more])
  expect(r.code).toBe(0)
  return r.out.trim()
}

const words = (id: string) => src.engine.view(src.engine.tasks.find((t) => t.id === id) ?? ({} as never)).priorityMove

describe('the safe point: a raise moves the agent once it is idle, and says what it waits for until then', () => {
  test('between turns it moves within the pass: restarted on pi, the Spark, low effort, told why, the chat has a card, the mark is gone', async () => {
    const s = await space('spm-idle')
    const { t, id, key } = task(s.name)
    const out = await raised(s, id)
    // the command says where it moves, that it is another CLI, and that --now moves it at once
    expect(out).toContain(`Its agent (Claude Code) moves to pi (${SPARK}, low), its critical priority's models, within seconds: it is idle.`)
    expect(out).toContain(`shepherdr task priority ${id} critical --now moves it at once`)
    expect(out).toContain('a fresh session on the other CLI with the brief, the commits and the recent chat')
    expect(t.levelMove).toMatchObject({ level: 'critical', by: 'the human', why: WHY })
    expect(started).toEqual([])
    await src.moveByPriority()
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ key, kind: 'pi', model: SPARK, effort: 'low' })
    expect(started[0].first).toContain(`Shepherdr moved this task to pi (${SPARK}, low) because its priority is now critical, set by the human: ${WHY}.`)
    expect(t.agent).toMatchObject({ kind: 'pi', model: SPARK })
    expect(t.levelMove).toBeUndefined()
    const cards = src.chats
      .chat(key)
      .messages.filter((m) => m.card)
      .map((m) => m.card?.text)
    expect(cards).toContain(`Moved to pi (${SPARK}, low): its priority is critical now (${WHY})`)
    // done: a second pass has nothing to do
    await src.moveByPriority()
    expect(started).toHaveLength(1)
  })

  test('the first pass at the safe point takes the move off by itself: no timer is needed beyond moveByPriority', async () => {
    const s = await space('spm-twice')
    const a = task(s.name)
    const b = task(s.name)
    await raised(s, a.id)
    await raised(s, b.id)
    await src.moveByPriority()
    expect(started.map((x) => x.key).sort()).toEqual([a.key, b.key].sort())
  })

  const blockers: { name: string; set: (key: string, id: string) => void; clear: (key: string, id: string) => void; why: RegExp }[] = [
    { name: 'its turn is running', set: (k) => status.set(k, 'working'), clear: (k) => status.delete(k), why: /once it is idle: its turn is running\./ },
    { name: 'it waits for an answer', set: (k) => status.set(k, 'blocked'), clear: (k) => status.delete(k), why: /once you have answered: it waits for your answer\./ },
    { name: 'herdr does not show it', set: (k) => status.set(k, 'starting'), clear: (k) => status.delete(k), why: /once it does: herdr does not show it between turns\./ },
    {
      name: 'work it started in the background runs',
      set: (k) => background.add(k),
      clear: (k) => background.delete(k),
      why: /once that work is over: work it started in the background still runs\./,
    },
    { name: 'a try of its own is due', set: (k) => retryDue.add(k), clear: (k) => retryDue.delete(k), why: /once that is settled: a try of its own is still due/ },
    { name: 'it asks a question', set: (k) => asking.add(k), clear: (k) => asking.delete(k), why: /once you have answered: it asks you something\./ },
  ]
  for (const [i, b] of blockers.entries())
    test(`${b.name}: the move waits and the row says so, then it is made once that is over`, async () => {
      const s = await space(`spm-block-${i}`)
      const { t, id, key } = task(s.name)
      await raised(s, id)
      b.set(key, id)
      await src.moveByPriority()
      expect(started).toEqual([])
      expect(stopped).toEqual([])
      expect(t.levelMove).toBeDefined()
      expect(words(id)).toMatch(b.why)
      expect(words(id)).toContain(`Moves to pi (${SPARK}, low), its critical priority's models, once `)
      // the task show and the list say it too
      expect((await s.cli(['task', 'show', id])).out).toContain(`Agent move: ${words(id)}`)
      expect((await s.cli(['task', 'list', '--space', s.name])).out).toContain(`· ${words(id)}`)
      expect(JSON.parse((await s.cli(['task', 'list', '--json', '--space', s.name])).out).find((x: { id: string }) => x.id === id).priorityMove).toBe(words(id))
      b.clear(key, id)
      await src.moveByPriority()
      expect(started).toHaveLength(1)
      expect(t.agent).toMatchObject({ kind: 'pi' })
      expect(words(id)).toBeUndefined()
    })

  test('a review round, a reviewer at work or the way into main holds the agent where it is', async () => {
    const s = await space('spm-machinery')
    const { t, id } = task(s.name)
    await raised(s, id)
    const live = (src.engine as unknown as { reviewLive: Set<string>; reviewing: Map<string, unknown> }).reviewLive
    live.add(id)
    await src.moveByPriority()
    expect(started).toEqual([])
    expect(words(id)).toContain('a review round, or its way into main, is under way')
    live.delete(id)
    // its way into main: the landing holds it too
    Object.assign(t, { landing: { step: 'queue' } })
    await src.moveByPriority()
    expect(started).toEqual([])
    expect(words(id)).toContain('a review round, or its way into main, is under way')
    Object.assign(t, { landing: undefined })
    await src.moveByPriority()
    expect(started).toHaveLength(1)
  })

  test('a paused task and a stopped one keep their mark and wait; a task that has not started has nothing to move', async () => {
    const s = await space('spm-paused')
    const { t, id } = task(s.name)
    await raised(s, id)
    t.paused = 'idle'
    await src.moveByPriority()
    expect(started).toEqual([])
    expect(words(id)).toContain('once you resume it: it is paused.')
    t.paused = undefined
    t.stopped = true
    await src.moveByPriority()
    expect(started).toEqual([])
    expect(words(id)).toContain('it is stopped')
    t.stopped = undefined
    // no worktree: its mark is still its own, and the wait says it has not started
    const worktree = t.worktree
    t.worktree = undefined
    expect(src.levelMoveWait(t, { kind: 'pi' })).toEqual({ why: 'it has not started', until: 'it has started' })
    t.worktree = worktree
    await src.moveByPriority()
    expect(started).toHaveLength(1)
  })

  test('a target whose CLI is not installed here waits: the row says so, nothing is tried, stopped or logged, and the move is made once it is installed', async () => {
    const s = await space('spm-missing')
    const { t, id } = task(s.name)
    await raised(s, id)
    src.engine.installed = (k: string) => k !== 'pi'
    const was = console.error
    const said: string[] = []
    console.error = (m: string) => void said.push(String(m))
    try {
      // every pass is the watcher's ten seconds: none of them starts, stops or logs anything for a move that cannot work
      for (let pass = 0; pass < 3; pass++) await src.moveByPriority()
    } finally {
      console.error = was
    }
    expect(said).toEqual([])
    expect(started).toEqual([])
    expect(stopped).toEqual([])
    expect(t.levelMove).toBeDefined()
    expect(src.levelMoveWait(t, { kind: 'pi' })).toEqual({ why: "pi isn't installed on this machine", until: 'pi is installed here' })
    expect(words(id)).toBe(`Moves to pi (${SPARK}, low), its critical priority's models, once pi is installed here: pi isn't installed on this machine.`)
    // the command and the task's own view say it too
    expect((await s.cli(['task', 'show', id])).out).toContain(`Agent move: ${words(id)}`)
    expect((await s.cli(['task', 'priority', id, 'critical'])).out).toContain("once pi is installed here: pi isn't installed on this machine")
    src.engine.installed = () => true
    await src.moveByPriority()
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ kind: 'pi', model: SPARK })
    expect(t.levelMove).toBeUndefined()
  })

  test('a target the restart would refuse for its model or effort waits too, with the CLI’s own words; a CLI that is no chat agent as well', () => {
    const t = { id: 'SPM-0', worktree: '/tmp/x' } as never
    expect(src.levelMoveWait(t, { kind: 'claude', model: 'nope-9' })).toEqual({
      why: 'Claude Code has no available model nope-9. Choose Default or an available model',
      until: 'Settings name models Claude Code has',
    })
    expect(src.levelMoveWait(t, { kind: 'claude', effort: 'zzz' })).toEqual({ why: 'Claude Code does not support zzz effort on this model', until: 'Settings name models Claude Code has' })
    expect(src.levelMoveWait(t, { kind: 'bogus' })?.until).toBe('Settings name models bogus has')
  })

  test('moveToLevel without a mark, or with nothing to move, says so', async () => {
    const s = await space('spm-nomark')
    const { t, id } = task(s.name)
    await expect(src.moveToLevel('SPM-0')).rejects.toThrow(/has no move to its priority's models waiting/)
    await expect(src.moveToLevel(id)).rejects.toThrow(/has no move to its priority's models waiting/)
    t.levelMove = { level: 'critical', at: Date.now() }
    // its priority is not critical: the mark no longer holds
    await expect(src.moveToLevel(id)).rejects.toThrow(/has nothing to move/)
    expect(t.levelMove).toBeUndefined()
  })
})

describe('the caps: a target that is full waits, and the move is made once there is room', () => {
  /** pi on the Spark may run once; another task of the space is at work on it */
  function full(s: Awaited<ReturnType<typeof space>>) {
    expect(src.settings.set('models.maxAtOnce', 'spark=1', 'all').ok).toBe(true)
    const other = task(s.name, { on: { kind: 'pi', model: SPARK, effort: 'low' } })
    status.set(other.key, 'working')
    return other
  }

  test('full: the task stays and its row says the Spark is full; when the other finishes it moves', async () => {
    const s = await space('spm-full')
    const other = full(s)
    const { t, id } = task(s.name)
    // the raise is allowed: only the move waits
    const out = await raised(s, id)
    expect(out).toContain('moves to pi')
    await src.moveByPriority()
    expect(started).toEqual([])
    expect(t.agent?.kind).not.toBe('pi')
    expect(words(id)).toMatch(/^Moves to pi \(.+\), its critical priority's models, once pi \(.+\) has room: /)
    expect(words(id)).toContain('pi · spark is at its limit (1 of 1 at once)')
    // the other agent holds its slot while it is at work and while it waits between turns for the human: it is the task's end
    // (or a higher cap) that frees the room
    status.set(other.key, 'idle')
    await src.moveByPriority()
    expect(started).toEqual([])
    other.t.closed = true
    await src.moveByPriority()
    expect(started).toHaveLength(1)
    expect(started[0].kind).toBe('pi')
  })

  test('one room, two tasks: one moves in the pass and holds the room, the other waits until it is done', async () => {
    const s = await space('spm-room')
    expect(src.settings.set('models.maxAtOnce', 'spark=1', 'all').ok).toBe(true)
    const a = task(s.name)
    const b = task(s.name)
    await raised(s, a.id)
    await raised(s, b.id)
    await src.moveByPriority()
    // the room the first took counts against the second in the same pass
    expect(started).toHaveLength(1)
    const first = started[0].key === a.key ? a : b
    const second = first === a ? b : a
    await src.moveByPriority()
    expect(started).toHaveLength(1)
    expect(second.t.levelMove).toBeDefined()
    expect(words(second.id)).toContain('pi · spark is at its limit (1 of 1 at once)')
    first.t.closed = true
    await src.moveByPriority()
    expect(started.map((x) => x.key)).toEqual([first.key, second.key])
  })

  test('a model list that leaves the target out holds the move; so does a quota switch', async () => {
    const s = await space('spm-list')
    const { t, id } = task(s.name)
    await raised(s, id)
    expect(src.settings.set('models.maxAtOnce', 'spark=0', 'all').ok).toBe(true)
    await src.moveByPriority()
    expect(started).toEqual([])
    expect(t.levelMove).toBeDefined()
    expect(words(id)).toContain('has room')
    expect(src.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
    await src.moveByPriority()
    expect(started).toHaveLength(1)
  })

  test('the target is read when the move is made: a change of Settings between the raise and the pass counts', async () => {
    const s = await space('spm-late')
    const { id } = task(s.name)
    await raised(s, id)
    expect(src.settings.set('task.critical.effort', 'high', 'machine').ok).toBe(true)
    await src.moveByPriority()
    expect(started[0]).toMatchObject({ kind: 'pi', model: SPARK, effort: 'high' })
  })
})

describe('what Normal says never leaks into a move', () => {
  test('a priority that leaves model and effort at default starts the CLI on its own, not on Normal’s model and effort', async () => {
    const s = await space('spm-leak')
    // Normal's own keys: a model and an effort, which pi would take as they stand
    expect(src.settings.set('task.effort', 'high', 'all').ok).toBe(true)
    expect(src.settings.set('task.critical.model', 'default', 'machine').ok).toBe(true)
    expect(src.settings.set('task.critical.effort', 'default', 'machine').ok).toBe(true)
    try {
      const { id } = task(s.name, { on: { kind: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' } })
      await raised(s, id)
      await src.moveByPriority()
      expect(started).toHaveLength(1)
      expect(started[0].kind).toBe('pi')
      // the empty string is `default` to the launch: an absent one would be read back from the record (what it ran on before)
      expect(started[0].model).toBe('')
      expect(started[0].effort).toBe('')
    } finally {
      src.settings.set('task.effort', null, 'all')
    }
  })

  test('the move onto the same CLI names its own model and effort too: the record’s old ones are not kept', async () => {
    const s = await space('spm-leak-same')
    expect(src.settings.set('task.critical.agent', 'claude', 'machine').ok).toBe(true)
    expect(src.settings.set('task.critical.model', 'claude-opus-5-5', 'machine').ok).toBe(true)
    expect(src.settings.set('task.critical.effort', 'default', 'machine').ok).toBe(true)
    const { id } = task(s.name, { on: { kind: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' } })
    await raised(s, id)
    await src.moveByPriority()
    expect(started[0]).toMatchObject({ kind: 'claude', model: 'claude-opus-5-5', effort: '' })
  })
})

describe('a mark that no longer holds ends where the watcher sees it, and moves nothing', () => {
  test('the priority was lowered, or Settings no longer name a chain, or the agent is chosen or is there: the pass drops the mark', async () => {
    const s = await space('spm-drop')
    const lowered = task(s.name)
    await raised(s, lowered.id)
    expect((await s.cli(['task', 'priority', lowered.id, 'normal'])).code).toBe(0)
    expect(lowered.t.levelMove).toBeUndefined()
    const gone = task(s.name)
    await raised(s, gone.id)
    expect(src.settings.set('task.critical.agent', 'Same as Normal', 'machine').ok).toBe(true)
    await src.moveByPriority()
    expect(gone.t.levelMove).toBeUndefined()
    expect(words(gone.id)).toBeUndefined()
    expect(src.settings.set('task.critical.agent', 'pi', 'machine').ok).toBe(true)
    const there = task(s.name)
    await raised(s, there.id)
    // it comes to run on the target some other way (the human's own restart on it) before the pass
    Object.assign(src.agents.records[there.key], { kind: 'pi', model: SPARK, effort: 'low' })
    await src.moveByPriority()
    expect(there.t.levelMove).toBeUndefined()
    expect(started).toEqual([])
  })

  test('a move that fails on its way is logged and tried at the next pass; the mark stays', async () => {
    const s = await space('spm-fail')
    const { t, id } = task(s.name)
    await raised(s, id)
    failStart = true
    const was = console.error
    const said: string[] = []
    console.error = (m: string) => void said.push(String(m))
    try {
      await src.moveByPriority()
    } finally {
      console.error = was
    }
    expect(said.join('\n')).toContain(`couldn't move ${id} onto its priority's models: herdr could not open a pane`)
    expect(t.levelMove).toBeDefined()
    failStart = false
    await src.moveByPriority()
    expect(started).toHaveLength(1)
    expect(t.levelMove).toBeUndefined()
  })

  test('a pass that is under way is not started twice', async () => {
    const s = await space('spm-once')
    const { id } = task(s.name)
    await raised(s, id)
    await Promise.all([src.moveByPriority(), src.moveByPriority()])
    expect(started).toHaveLength(1)
    expect(started[0].key).toBe(`${id}/Agent`)
  })
})

describe('--now: the move at once, with what it cost said, and nothing changed when it cannot be made', () => {
  test('a turn at work: cut, and the answer says so; another CLI starts fresh', async () => {
    const s = await space('spm-now')
    const { t, id, key } = task(s.name)
    status.set(key, 'working')
    const r = await s.cli(['task', 'priority', id, 'critical', '--why', WHY, '--now'])
    expect(r.code).toBe(0)
    expect(stopped).toEqual([key])
    expect(started).toHaveLength(1)
    expect(started[0]).toMatchObject({ kind: 'pi', model: SPARK, effort: 'low' })
    expect(r.out).toContain(`${id}'s priority is critical now (it was normal).`)
    expect(r.out).toContain(
      `Moved now to pi (${SPARK}, low), its critical priority's models: its working turn was cut short; it started a fresh session on pi, with the brief, the commits and the recent chat`,
    )
    expect(r.out).not.toContain('--now moves it at once')
    expect(t.agent).toMatchObject({ kind: 'pi' })
    expect(t.levelMove).toBeUndefined()
  })

  test('between turns, with work in the background: no turn is cut, the background work is said to be stopped', async () => {
    const s = await space('spm-now-bg')
    const { id, key } = task(s.name)
    background.add(key)
    const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(r.out).toContain('it was between turns, so no turn was cut; the work it ran in the background was stopped; it started a fresh session on pi')
  })

  test('from pi or Codex, whose background work Shepherdr cannot see, the answer says it may have been stopped too', async () => {
    for (const kind of ['pi', 'codex']) {
      const s = await space(`spm-now-unseen-${kind}`)
      const { id } = task(s.name, { on: { kind, model: 'x/y' } })
      const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
      expect(r.code).toBe(0)
      const label = kind === 'pi' ? 'pi' : 'Codex'
      if (kind === 'pi') {
        // pi to pi (the Spark, low effort): the same CLI resumes its session
        expect(r.out).toContain('its session resumed on the new model and effort')
      } else expect(r.out).toContain('it started a fresh session on pi')
      expect(r.out).toContain(`and anything ${label} ran in the background was stopped too (Shepherdr cannot see that for ${label})`)
    }
  })

  test('the same CLI resumes: the answer says the session resumed', async () => {
    const s = await space('spm-now-same')
    expect(src.settings.set('task.critical.agent', 'claude', 'machine').ok).toBe(true)
    expect(src.settings.set('task.critical.model', 'claude-opus-5-5', 'machine').ok).toBe(true)
    expect(src.settings.set('task.critical.effort', 'max', 'machine').ok).toBe(true)
    const { id } = task(s.name, { on: { kind: 'claude', model: 'claude-sonnet-5-5', effort: 'medium' } })
    const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(r.out).toContain('it was between turns, so no turn was cut; its session resumed on the new model and effort')
    expect(started[0]).toMatchObject({ kind: 'claude', model: 'claude-opus-5-5', effort: 'max' })
    expect(started[0].first).toContain('Shepherdr moved you to Claude Code')
  })

  test('refused with nothing changed when the target is full: the priority stays, the turn runs on, nothing stops or starts', async () => {
    const s = await space('spm-now-full')
    expect(src.settings.set('models.maxAtOnce', 'spark=1', 'all').ok).toBe(true)
    const other = task(s.name, { on: { kind: 'pi', model: SPARK, effort: 'low' } })
    status.set(other.key, 'working')
    const { t, id, key } = task(s.name)
    status.set(key, 'working')
    const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(r.code).toBe(1)
    expect(r.out).toContain('Not moved')
    expect(r.out).toContain(`Nothing was changed. shepherdr task priority ${id} <level> without --now moves it once it is idle and pi (${SPARK}, low) has room.`)
    expect(t.priorityLevel).toBeUndefined()
    expect(t.levelMove).toBeUndefined()
    expect(stopped).toEqual([])
    expect(started).toEqual([])
    // without --now the same raise is made, and the move waits for room
    expect((await s.cli(['task', 'priority', id, 'critical'])).code).toBe(0)
    expect(t.levelMove).toBeDefined()
  })

  test('refused with nothing changed when the target’s CLI is not installed on this machine', async () => {
    const s = await space('spm-now-missing')
    const { t, id } = task(s.name)
    src.engine.installed = (k: string) => k !== 'pi'
    const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(r.code).toBe(1)
    expect(r.out).toContain("Not moved: pi isn't installed on this machine.")
    expect(t.priorityLevel).toBeUndefined()
    expect(started).toEqual([])
  })

  test('a move that fails on its way: the priority is changed, the answer says the agent was not moved and why, the mark stays', async () => {
    const s = await space('spm-now-fail')
    const { t, id } = task(s.name)
    failStart = true
    const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(r.code).toBe(0)
    expect(r.out).toContain(`Its agent was not moved now (herdr could not open a pane); it moves to pi (${SPARK}, low) once it is idle`)
    expect(t.priorityLevel).toBe('critical')
    expect(t.levelMove).toBeDefined()
    failStart = false
    await src.moveByPriority()
    expect(started).toHaveLength(1)
  })

  test('a paused task or a stopped one is not restarted by --now, which would end the pause: the move waits', async () => {
    const s = await space('spm-now-paused')
    const a = task(s.name)
    a.t.paused = 'idle'
    const r = await s.cli(['task', 'priority', a.id, 'critical', '--now'])
    expect(r.out).toContain(`Its agent was not moved now: it is paused, and moving it would end that; it moves to pi (${SPARK}, low) once you have resumed it and idle`)
    // a task stopped after its raise: the same priority again with --now finds the mark, and leaves the task stopped
    const b = task(s.name)
    await raised(s, b.id)
    b.t.stopped = true
    const again = await s.cli(['task', 'priority', b.id, 'critical', '--now'])
    expect(again.out).toContain(
      `${b.id}'s priority is critical already. Its agent was not moved now: it is stopped, and moving it would end that; it moves to pi (${SPARK}, low) once it is started again and idle; its reviewer is Codex from its next review round.`,
    )
    expect(started).toEqual([])
    expect(a.t.levelMove).toBeDefined()
    expect(b.t.levelMove).toBeDefined()
    expect(b.t.stopped).toBeDefined()
  })

  test('the same priority again with --now takes a move that waits: made at once, and without --now it only says it waits', async () => {
    const s = await space('spm-now-again')
    const { t, id, key } = task(s.name)
    status.set(key, 'working')
    await raised(s, id)
    const again = await s.cli(['task', 'priority', id, 'critical'])
    expect(again.out.trim()).toStartWith(`${id}'s priority is critical already.`)
    expect(again.out).toContain(`Moves to pi (${SPARK}, low), its critical priority's models, once it is idle: its turn is running.`)
    expect(again.out).toContain(`shepherdr task priority ${id} critical --now moves it at once.`)
    expect(started).toEqual([])
    const now = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(now.code).toBe(0)
    expect(now.out).toContain(`${id}'s priority is critical already.`)
    expect(now.out).toContain('Moved now to pi')
    expect(started).toHaveLength(1)
    expect(t.levelMove).toBeUndefined()
    // moved, and the same again says nothing waits
    expect((await s.cli(['task', 'priority', id, 'critical'])).out.trim()).toBe(`${id}'s priority is critical already.`)
  })
})

describe('a change that moves nothing says why, and --now has nothing to move', () => {
  test('a lowering: the agent stays, lowering never moves a running agent', async () => {
    const s = await space('spm-lower')
    const { t, id } = task(s.name, { on: { kind: 'pi', model: SPARK, effort: 'low' }, level: 'critical' })
    const r = await s.cli(['task', 'priority', id, 'normal', '--now'])
    expect(r.code).toBe(0)
    expect(r.out).toContain(`Its agent stays on what it runs on (pi (${SPARK}, low)): lowering a priority never moves a running agent`)
    expect(r.out).toContain('--now has nothing to move.')
    expect(t.levelMove).toBeUndefined()
    expect(started).toEqual([])
  })

  test('a chosen agent stays; a priority that follows Normal follows it; an agent already on the primary says so', async () => {
    const s = await space('spm-stays')
    const chosen = task(s.name, { on: { kind: 'codex' }, chosen: true })
    const c = await s.cli(['task', 'priority', chosen.id, 'critical', '--now'])
    expect(c.out).toContain('Its agent stays on what task add chose (Codex)')
    expect(c.out).toContain('--now has nothing to move.')
    const high = task(s.name)
    const h = await s.cli(['task', 'priority', high.id, 'high'])
    expect(h.out).toContain('Its agent stays on what it runs on (Claude Code): high sets no chain of its own, so it follows Normal')
    const there = task(s.name, { on: { kind: 'pi', model: SPARK, effort: 'low' } })
    const t = await s.cli(['task', 'priority', there.id, 'critical'])
    expect(t.out).toContain(`Its agent already runs on its critical priority's primary (pi (${SPARK}, low))`)
    expect([chosen.t, high.t, there.t].map((x) => x.levelMove)).toEqual([undefined, undefined, undefined])
    expect(started).toEqual([])
  })

  test('a task that has not started takes its priority’s agent as it always has; --now says it has none to move', async () => {
    const s = await space('spm-unstarted')
    const added = await s.cli(['task', 'add', 'Waiting', '--desc', 'Add a file.', '--space', s.name])
    const id = added.out.match(/([A-Z]+-\d+)/)?.[1] ?? ''
    const r = await s.cli(['task', 'priority', id, 'critical', '--now'])
    expect(r.out).toContain('--now has no running agent to move: it has not started.')
    expect(src.engine.tasks.find((x) => x.id === id)?.levelMove).toBeUndefined()
  })
})

describe('the mark across a restart of Shepherdr', () => {
  test('a task marked before the restart is moved by the Shepherdr that comes up after it', async () => {
    const s = await space('spm-restart')
    const { id, key } = task(s.name)
    status.set(key, 'working')
    await raised(s, id)
    expect(started).toEqual([])
    ;(src.engine as unknown as { saveNow(): void }).saveNow()
    // a Shepherdr that starts on the same home reads the task with its mark
    const next = new LiveSource()
    try {
      const seen = next.engine.tasks.find((x) => x.id === id)
      expect(seen?.levelMove).toMatchObject({ level: 'critical', by: 'the human', why: WHY })
      expect(seen?.priorityLevel).toBe('critical')
      expect(next.engine.levelMoveTarget(seen as never)).toMatchObject({ kind: 'pi', model: SPARK, effort: 'low' })
    } finally {
      next.stop()
    }
  })
})
