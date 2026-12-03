// A raise of priority moves a started task's agent onto its priority's models (engine.ts setPriorityLevel, levelMove,
// levelMoveTarget, restart with the priority as its reason). What this file holds: the plan a change makes (a raise onto
// a chain marks the task; a lowering, an agent task add chose, a priority that follows Normal and an agent that is
// there already move nothing), the mark across a second change and across a restart of Shepherdr, where the move goes
// as Settings name it when it happens, and the move itself for each of the five CLIs: the same CLI resumes on the new
// model and effort, another one takes over with the brief, the commits and the chat, and either way the agent is told
// why, the chat gets a card and `t.agent` follows. The engine's fakes (engine-world.ts) stand in for the agents; what the
// real agents do with a spec is test/priority-move-launch.test.ts's.
import { describe, expect, test } from 'bun:test'
import { fitHarness } from '../server/live/restart.ts'
import { repo, until, world } from './engine-world.ts'

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
const WHY = 'its failure blocks three other tasks'

/** a world where the tasks start at once and every CLI is installed */
function fresh() {
  const w = world()
  w.engine.tasks.splice(0)
  w.engine.installed = () => true
  expect(w.settings.set('machine.maxTasks', '10').ok).toBe(true)
  return w
}

/** critical's chain: pi on the Spark, low effort, with Claude Code as its backup; Normal is Claude Code, backed up by Codex.
 *  High is left alone: it follows Normal */
function chain(w: ReturnType<typeof world>, at: 'machine' | { space: string } = 'machine') {
  for (const [k, v] of [
    ['task.critical.agent', 'pi'],
    ['task.critical.model', SPARK],
    ['task.critical.effort', 'low'],
    ['task.critical.fallback', 'claude'],
  ])
    expect(w.settings.set(k, v, at).ok).toBe(true)
}

/** a normal task, started and with its brief read: a worktree, an agent at work */
async function started(w: ReturnType<typeof world>, name: string, o: { agent?: { kind: string; model?: string; effort?: string }; level?: 'high' | 'critical' } = {}) {
  const p = await w.places.add(repo(), name)
  const t = w.engine.add({
    project: p.name,
    title: 'Say hello',
    desc: 'Add hello.txt.',
    by: 'test',
    ...(o.agent ? { agent: o.agent } : {}),
    ...(o.level ? { level: { level: o.level, by: 'the human' } } : {}),
  })
  const key = `${t.id}/Agent`
  await until(() => w.started.some((s) => s.key === key))
  w.brief(key)
  w.agentIs(key, 'idle')
  return { p, t, key }
}

/** what the agent was last started with (the spec the real agents would be given) */
const lastStart = (w: ReturnType<typeof world>, key: string) => [...w.started].reverse().find((s) => s.key === key)
const cardsOf = (w: ReturnType<typeof world>, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card?.text)
const move = { priority: 'critical', by: 'the human', why: WHY } as const

/** a value the test needs to be there, or it fails saying so (no `!`: the lint ratchet counts them) */
function must<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error('expected a value, found none')
  return x
}

describe('a raise marks a started task whose agent has somewhere to move', () => {
  test('critical names a chain: the task is marked, and the answer says where its agent moves and that it is another CLI', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-mark')
    expect(t.agent).toMatchObject({ kind: 'claude' })
    const r = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human', why: WHY })
    expect(r.runs.waiting).toBe(false)
    // the target says its model and its effort (the restart must not fill a gap from Normal's keys)
    expect(r.runs.move).toEqual({ to: { kind: 'pi', model: SPARK, effort: 'low' }, cross: true })
    expect(r.runs.stays).toBeUndefined()
    expect(t.levelMove).toMatchObject({ level: 'critical', by: 'the human', why: WHY })
    // nothing moved yet: its agent is where it was, and a started agent was not touched
    expect(t.agent).toMatchObject({ kind: 'claude' })
    expect(w.started.filter((s) => s.key === `${t.id}/Agent`)).toHaveLength(1)
    expect(w.engine.levelMoveTarget(t)).toEqual({ kind: 'pi', model: SPARK, effort: 'low' })
  })

  test('the target says `default` for a model or effort its priority leaves at default, so Normal’s never fills in', async () => {
    const w = fresh()
    expect(w.settings.set('task.effort', 'high', 'machine').ok).toBe(true)
    expect(w.settings.set('task.critical.agent', 'codex', 'machine').ok).toBe(true)
    const { t, p } = await started(w, 'pm-default')
    // Normal's effort is high, and critical names no effort of its own
    expect(w.settings.harness('task', p.name).effort).toBe('high')
    const r = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(r.runs.move?.to).toEqual({ kind: 'codex', model: 'default', effort: 'default' })
    // said as the restart takes it, that is the CLI's own model and effort, never Normal's high
    expect(fitHarness(must(r.runs.move).to)).toEqual({ kind: 'codex' })
    expect(w.engine.levelMoveTarget(t)).toEqual({ kind: 'codex', model: 'default', effort: 'default' })
  })

  test('a task that waits is marked for nothing: it starts on its priority’s chain, which is the way it has always moved', async () => {
    const w = fresh()
    chain(w)
    expect(w.settings.set('machine.maxTasks', '1').ok).toBe(true)
    const first = await started(w, 'pm-wait')
    const second = w.engine.add({ project: first.p.name, title: 'Second', desc: 'Add b.txt.', by: 'test' })
    expect(w.engine.statusOf(second)).toBe('queued')
    const r = w.engine.setPriorityLevel(second.id, 'critical', { by: 'the human' })
    expect(r.runs.waiting).toBe(true)
    expect(r.runs.move).toBeUndefined()
    expect(second.levelMove).toBeUndefined()
    expect(second.agent).toMatchObject({ kind: 'pi' })
  })
})

describe('what a change moves nothing for, and says why', () => {
  test('a lowering never moves a running agent, nor does it leave a mark', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-lower', { level: 'critical' })
    expect(t.agent).toMatchObject({ kind: 'pi' })
    for (const to of ['high', 'normal'] as const) {
      const r = w.engine.setPriorityLevel(t.id, to, { by: 'the human' })
      expect(r.runs.stays).toBe('lowered')
      expect(r.runs.move).toBeUndefined()
      expect(t.levelMove).toBeUndefined()
      w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
      delete t.levelMove
    }
    expect(t.agent).toMatchObject({ kind: 'pi' })
  })

  test('an agent task add chose stays: its own choice beats its priority', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-chosen', { agent: { kind: 'codex' } })
    const r = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(r.runs.stays).toBe('chosen')
    expect(t.levelMove).toBeUndefined()
    expect(t.agent).toMatchObject({ kind: 'codex' })
  })

  test('a priority that names no chain follows Normal: the agent stays, and nothing waits', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-follows')
    const r = w.engine.setPriorityLevel(t.id, 'high', { by: 'the human' })
    expect(r.runs.stays).toBe('follows')
    expect(t.levelMove).toBeUndefined()
    expect(w.engine.view(t).priorityMove).toBeUndefined()
  })

  test('an agent that runs on the priority’s primary already has nothing to move', async () => {
    const w = fresh()
    chain(w)
    const { t, key } = await started(w, 'pm-there', { level: 'critical' })
    expect(lastStart(w, key)).toMatchObject({ kind: 'pi', model: SPARK })
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    // as its record says it runs: pi on the Spark, low effort
    ;(w.records[key] as { effort?: string }).effort = 'low'
    const r = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(r.runs.stays).toBe('there')
    expect(r.runs.move).toBeUndefined()
    expect(t.levelMove).toBeUndefined()
  })

  test('the same priority again changes nothing and leaves the mark a raise made', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-same')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human', why: WHY })
    const mark = { ...t.levelMove }
    const again = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the coordinator', why: 'again' })
    expect(again.changed).toBe(false)
    expect(t.levelMove).toEqual(mark as never)
  })
})

describe('a second change of priority drops the mark, or points it at the new priority', () => {
  /** high and critical both name a chain: high is Claude Code (Opus), critical is pi on the Spark */
  function twoChains(w: ReturnType<typeof world>) {
    chain(w)
    expect(w.settings.set('task.high.agent', 'codex', 'machine').ok).toBe(true)
  }

  test('high, then critical: the mark names critical and its target is critical’s', async () => {
    const w = fresh()
    twoChains(w)
    const { t } = await started(w, 'pm-retarget')
    w.engine.setPriorityLevel(t.id, 'high', { by: 'the human', why: 'first' })
    expect(t.levelMove?.level).toBe('high')
    expect(w.engine.levelMoveTarget(t)).toMatchObject({ kind: 'codex' })
    const r = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the coordinator', why: 'worse' })
    expect(t.levelMove).toMatchObject({ level: 'critical', by: 'the coordinator', why: 'worse' })
    expect(r.runs.move?.to).toMatchObject({ kind: 'pi' })
    expect(w.engine.levelMoveTarget(t)).toMatchObject({ kind: 'pi', model: SPARK })
  })

  test('raised, then lowered (to a priority with a chain, or to normal): the mark is gone and nothing moved', async () => {
    const w = fresh()
    twoChains(w)
    const { t } = await started(w, 'pm-drop')
    for (const back of ['high', 'normal'] as const) {
      w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
      expect(t.levelMove?.level).toBe('critical')
      w.engine.setPriorityLevel(t.id, back, { by: 'the human' })
      expect(t.levelMove).toBeUndefined()
      expect(w.engine.levelMoveTarget(t)).toBeUndefined()
      // back to where the loop starts
      w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    }
    expect(t.agent).toMatchObject({ kind: 'claude' })
  })

  test('raised to a priority that follows Normal takes the mark off too', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-follow-drop')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(t.levelMove).toBeDefined()
    // critical to high is a lowering, and high has no chain: either way the move critical asked for is over
    w.engine.setPriorityLevel(t.id, 'high', { by: 'the human' })
    expect(t.levelMove).toBeUndefined()
  })
})

describe('the mark and where it goes', () => {
  test('the target is the primary as Settings name it when the move happens, not when it was raised', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-late')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(w.settings.set('task.critical.effort', 'high', 'machine').ok).toBe(true)
    expect(w.engine.levelMoveTarget(t)).toEqual({ kind: 'pi', model: SPARK, effort: 'high' })
  })

  test('a mark that no longer holds is not a target, and a look that drops it takes it off; a view never does', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-stale')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    // its priority names no chain any more (Settings changed since the raise)
    expect(w.settings.set('task.critical.agent', 'Same as Normal', 'machine').ok).toBe(true)
    expect(w.engine.levelMoveTarget(t)).toBeUndefined()
    expect(t.levelMove).toBeDefined()
    expect(w.engine.levelMoveTarget(t, true)).toBeUndefined()
    expect(t.levelMove).toBeUndefined()
  })

  test('a mark ends with the task, with its archive, with a choice task add made and where the agent runs there already', async () => {
    const w = fresh()
    chain(w)
    const { t, key } = await started(w, 'pm-ends')
    const raise = () => {
      w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
      return t.levelMove !== undefined
    }
    expect(raise()).toBe(true)
    t.archived = Date.now()
    expect(w.engine.levelMoveTarget(t, true)).toBeUndefined()
    expect(t.levelMove).toBeUndefined()
    t.archived = undefined
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    expect(raise()).toBe(true)
    t.chosen = true
    expect(w.engine.levelMoveTarget(t, true)).toBeUndefined()
    expect(t.levelMove).toBeUndefined()
    t.chosen = undefined
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    expect(raise()).toBe(true)
    // it runs there now (the way back, a restart of the human's)
    w.records[key] = { ...w.records[key], kind: 'pi', model: SPARK, effort: 'low' } as never
    expect(w.engine.levelMoveTarget(t, true)).toBeUndefined()
    expect(t.levelMove).toBeUndefined()
  })

  test('a mark is kept across a restart of Shepherdr, and a done task takes it off', async () => {
    const w = fresh()
    chain(w)
    const { t, key } = await started(w, 'pm-keep')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human', why: WHY })
    // a restart of Shepherdr: a new engine reads what the first kept
    const again = world()
    const kept = again.engine.task(t.id)
    expect(kept?.levelMove).toMatchObject({ level: 'critical', by: 'the human', why: WHY })
    expect(kept?.priorityLevel).toBe('critical')
    expect(again.engine.levelMoveTarget(must(kept))).toMatchObject({ kind: 'pi', model: SPARK })
    // done: the task has no agent to move any more
    w.agentIs(key, 'idle')
    t.closed = true
    w.engine.agentStatus(key)
    ;(w.engine as unknown as { settleOne: (x: unknown) => void }).settleOne(t)
    expect(t.levelMove).toBeUndefined()
  })

  test('the view says nothing of a move unless Shepherdr has words for it', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-view')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(w.engine.view(t)).not.toHaveProperty('priorityMove')
    w.engine.levelMoveWords = () => 'Moves to pi once it is idle.'
    expect(w.engine.view(t).priorityMove).toBe('Moves to pi once it is idle.')
    w.engine.levelMoveWords = () => undefined
    expect(w.engine.view(t)).not.toHaveProperty('priorityMove')
  })
})

/**
 * the move for each CLI: from one model and effort to another on the same CLI (its session resumes), and from the CLI to
 * another (a fresh session with the brief, the commits and the chat). What the real agents do with the spec (the flags
 * of a resume, OpenCode's session switch) is test/priority-move-launch.test.ts
 */
const CLIS: { kind: string; from: { model?: string; effort?: string }; to: { model?: string; effort?: string }; words: string }[] = [
  { kind: 'claude', from: { model: 'claude-sonnet-5-5', effort: 'medium' }, to: { model: 'claude-opus-5-5', effort: 'max' }, words: 'Claude Code (Opus 5.5, max)' },
  { kind: 'codex', from: { model: 'gpt-6-sol', effort: 'medium' }, to: { model: 'gpt-6.1-sol', effort: 'xhigh' }, words: 'Codex (GPT-6.1-Sol, xhigh)' },
  { kind: 'pi', from: { model: SPARK, effort: 'low' }, to: { model: 'opencode-go/deepseek-v4.1-flash', effort: 'high' }, words: 'pi (opencode-go/deepseek-v4.1-flash, high)' },
  {
    kind: 'opencode',
    from: { model: 'opencode/minimax-m3.1-flash-free' },
    to: { model: 'opencode-go/deepseek-v4.1-flash', effort: 'high' },
    words: 'OpenCode (opencode-go/deepseek-v4.1-flash, high)',
  },
  { kind: 'agy', from: { model: 'gemini-3.8-flash', effort: 'low' }, to: { model: 'gemini-3.8-flash', effort: 'high' }, words: 'Antigravity (gemini-3.8-flash, high)' },
]

describe('the move itself, for each of the five CLIs', () => {
  for (const [i, c] of CLIS.entries()) {
    test(`${c.kind}: on the same CLI the session resumes on the new model and effort; the agent is told why; the chat has a card; t.agent follows`, async () => {
      const w = fresh()
      const { t, key } = await started(w, `pm-same-${c.kind}`, { agent: { kind: c.kind, ...c.from } })
      // as a start leaves it: the record keeps its session, and a takeover of an older chain is still on the task
      t.tookOver = { from: 'claude', to: c.kind, why: 'out of allowance', at: 1, step: 2 }
      t.onBackup = { step: 1, kind: c.kind, at: 1 }
      t.levelMove = { level: 'critical', at: Date.now(), by: 'the human', why: WHY }
      w.agentIs(key, 'working')
      const words = await w.engine.restart(t.id, { kind: c.kind, ...c.to }, undefined, move)
      const s = lastStart(w, key)
      expect(s).toMatchObject({ kind: c.kind })
      expect([s?.model, s?.effort]).toEqual([fitHarness({ kind: c.kind, ...c.to }).model ?? '', fitHarness({ kind: c.kind, ...c.to }).effort ?? ''])
      // the same CLI: what it is told is one line, read from its own session, naming the priority and the reason
      expect(s?.first).toContain(`Shepherdr moved you to ${words} because its priority is now critical, set by the human: ${WHY}`)
      expect(s?.first).toContain('Your session is as it was')
      expect(s?.first).not.toContain('The human restarted you')
      expect(s?.first).not.toContain('Taking over')
      // its turn was cut first (it was at work), and its chat says what happened
      expect(w.stopped).toContain(key)
      expect(cardsOf(w, key)).toContain(`Moved to ${words}: its priority is critical now (${WHY})`)
      // its agent follows, the older chain is over, and so is the mark
      expect(t.agent).toMatchObject({ kind: c.kind, model: fitHarness({ kind: c.kind, ...c.to }).model })
      expect(t.tookOver).toBeUndefined()
      expect(t.onBackup).toBeUndefined()
      expect(t.levelMove).toBeUndefined()
    })

    const other = CLIS[(i + 1) % CLIS.length]
    test(`${c.kind} to ${other.kind}: another CLI starts a fresh session with the brief, the branch’s commits and the chat, and says it was moved for its priority`, async () => {
      const w = fresh()
      const { t, key } = await started(w, `pm-cross-${c.kind}`, { agent: { kind: c.kind, ...c.from } })
      t.levelMove = { level: 'high', at: Date.now(), by: 'the coordinator', why: 'a red main' }
      w.chat.messages = [
        { who: 'you', text: 'Use blue' },
        { who: 'agent', text: 'On it' },
      ]
      const words = await w.engine.restart(t.id, { kind: other.kind, ...other.to }, undefined, { priority: 'high', by: 'the coordinator', why: 'a red main' })
      const first = lastStart(w, key)?.first ?? ''
      expect(lastStart(w, key)).toMatchObject({ kind: other.kind })
      // the brief, then the hand-over with the reason: who ran it until now, what was done, what was said
      expect(first).toContain('Add hello.txt.')
      expect(first).toContain(`Shepherdr moved this task to ${words} because its priority is now high, set by the coordinator: a red main.`)
      expect(first).toContain('Commits on the branch so far:')
      expect(first).toContain('Uncommitted changes:')
      expect(first).toContain('Human: Use blue')
      expect(first).not.toContain('the human restarted this task')
      expect(first).not.toContain('moved this task back to its primary')
      expect(cardsOf(w, key)).toContain(`Moved to ${words}: its priority is high now (a red main)`)
      expect(t.agent).toMatchObject({ kind: other.kind })
      expect(t.levelMove).toBeUndefined()
    })
  }
})

describe('what ends a pending move, and what leaves it be', () => {
  test('a restart by the human puts the agent where they chose: the mark is gone', async () => {
    const w = fresh()
    chain(w)
    const { t } = await started(w, 'pm-human')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    await w.engine.restart(t.id, { kind: 'codex' })
    expect(t.levelMove).toBeUndefined()
  })

  test('the way back (a backup, a cap) leaves it waiting, unless it ends on the priority’s primary', async () => {
    const w = fresh()
    chain(w)
    const { t, key } = await started(w, 'pm-back')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    await w.engine.restart(t.id, { kind: 'claude', model: 'claude-sonnet-5-5' }, 'room')
    expect(t.levelMove).toBeDefined()
    // it comes back onto the very model its priority names: nothing is left to move
    await w.engine.restart(t.id, { kind: 'pi', model: SPARK, effort: 'low' }, 'room')
    expect(t.levelMove).toBeUndefined()
    expect(lastStart(w, key)).toMatchObject({ kind: 'pi' })
  })

  test('a move to a model that is full is refused before anything stops, and the mark stays', async () => {
    const w = fresh()
    chain(w)
    const { t, key } = await started(w, 'pm-full')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human' })
    expect(w.settings.set('models.maxAtOnce', 'pi.spark=0', 'all').ok).toBe(true)
    w.agentIs(key, 'working')
    await expect(w.engine.restart(t.id, { kind: 'pi', model: SPARK, effort: 'low' }, undefined, move)).rejects.toThrow(/Not restarted/)
    expect(w.stopped).not.toContain(key)
    expect(t.levelMove).toBeDefined()
    expect(t.agent).toMatchObject({ kind: 'claude' })
  })
})
