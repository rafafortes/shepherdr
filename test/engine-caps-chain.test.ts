// The caps decide where a task starts (engine.ts taskChoice, startTask, cantGoOn, release): a task whose primary is full or
// out starts on the first backup of its chain with room, is held with its chain named when none has, and starts on the
// first of them to free up. A cut-off's takeover skips full backups and waits for one with room. Leases count toward the
// caps like runs, and a space's own sub-limit sits inside the machine's total.
import { describe, expect, test } from 'bun:test'
import { Engine, fakeHerdr, placeId, repo, sh, until, world, writeJson } from './engine-world.ts'

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
/** the key pi's model runs under */
const KEY = `pi.${SPARK}`

/** a fresh world: its spacing off, the CLIs all installed (so the backups are real), and models.maxAtOnce as given */
function fresh(caps = 'off') {
  const w = world()
  w.engine.tasks.splice(0)
  for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
  w.settings.set('machine.startEvery', '0')
  w.settings.set('machine.maxTasks', '10')
  w.engine.installed = () => true
  expect(w.settings.set('models.maxAtOnce', caps, 'all').ok).toBe(true)
  return w
}

/** no backup for a test that is about the primary alone */
const noBackup = (w: ReturnType<typeof world>) => expect(w.settings.set('task.fallback', 'off', 'machine').ok).toBe(true)

/** the kind an agent was started on, by its key (the last start of it) */
const kindOf = (w: ReturnType<typeof world>, key: string) => ([...w.started].reverse().find((s) => s.key === key) as { kind?: string } | undefined)?.kind
const startedOn = (w: ReturnType<typeof world>, id: string) => w.started.some((s) => s.key === `${id}/Agent`)

/** a task on a pi model (its own agent) that is started at once and reads its brief */
async function running(w: ReturnType<typeof world>, dir: string, name: string, title: string, model = SPARK, set?: Record<string, string>, kind = 'pi') {
  const p = await w.places.add(dir, name)
  const t = w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent: { kind, model }, ...(set ? { set } : {}) })
  await until(() => w.started.some((s) => s.key === `${t.id}/Agent`))
  w.records[`${t.id}/Agent`] = { ...w.records[`${t.id}/Agent`], model } as never
  w.brief(`${t.id}/Agent`)
  return { p, t, key: `${t.id}/Agent` }
}

/** a task added on a pi model: it starts or is held as the caps say */
const add = (w: ReturnType<typeof world>, p: { name: string }, title: string, model = SPARK, set?: Record<string, string>, kind = 'pi') =>
  w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent: { kind, model }, ...(set ? { set } : {}) })

const cards = (w: ReturnType<typeof world>, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card!.text)

describe('the caps and the backup chain: a task starts on the first backup with room', () => {
  test('its primary is full: it starts on Backup 1, and its chat says why', async () => {
    const w = fresh('spark=1')
    const dir = repo()
    const s1 = await running(w, dir, 'chain-s1', 'S1')
    const s2 = add(w, s1.p, 'S2')
    await until(() => startedOn(w, s2.id))
    expect(kindOf(w, `${s2.id}/Agent`)).toBe('codex')
    expect(s2.held).toBeUndefined()
    expect(s2.onBackup).toEqual({ step: 1, kind: 'codex', at: expect.any(Number) })
    expect(cards(w, `${s2.id}/Agent`)).toContain('Started on Codex: pi · spark is at its limit (1 of 1 at once)')
    // the agent is told it runs on a backup, with the same brief
    expect(w.started.find((s) => s.key === `${s2.id}/Agent`)?.first).toContain('Shepherdr started you on')
    // the primary's model still runs one task: the count is the backup's own
    expect(w.engine.runs().filter((r) => r.key === KEY)).toHaveLength(1)
    expect(s1.t.onBackup).toBeUndefined()
  })

  test('a task whose primary has room starts on it, with no card and no backup mark', async () => {
    const w = fresh('spark=2')
    const dir = repo()
    const s1 = await running(w, dir, 'chain-room', 'R1')
    expect(kindOf(w, s1.key)).toBe('pi')
    expect(s1.t.onBackup).toBeUndefined()
    expect(cards(w, s1.key).filter((x) => x.startsWith('Started on'))).toEqual([])
  })

  test('the primary and Backup 1 are full: Backup 2 starts (the chain as the task keeps it)', async () => {
    const w = fresh('pi.spark=1, codex=1')
    const dir = repo()
    const p = await w.places.add(dir, 'chain-two')
    await running(w, dir, 'chain-two-a', 'A1')
    // a pi run on an OpenAI model fills openai=1: Backup 1 (Codex, the default) is full too
    await running(w, dir, 'chain-two-x', 'X1', 'gpt-5.5', undefined, 'codex')
    const c1 = add(w, p, 'C1', SPARK, { 'task.fallback': 'Codex', 'task.fallback2': 'pi' })
    await until(() => startedOn(w, c1.id))
    expect(kindOf(w, `${c1.id}/Agent`)).toBe('pi')
    expect(c1.onBackup?.step).toBe(2)
    expect(cards(w, `${c1.id}/Agent`)).toContain('Started on pi: pi · spark is at its limit (1 of 1 at once)')
  })

  test("a task's own --set chain: the backups it keeps, in its order, are tried in that order", async () => {
    const w = fresh('pi.spark=1, codex=1')
    const dir = repo()
    await running(w, dir, 'set-busy', 'Busy')
    await running(w, dir, 'set-x', 'X1', 'gpt-5.5', undefined, 'codex')
    const p = await w.places.add(dir, 'set-chain')
    // the task's own backups: Codex then pi (the Settings default of Backup 1 is Codex too, but the task keeps pi first)
    const t = add(w, p, 'Chain', SPARK, { 'task.fallback': 'pi', 'task.fallback2': 'Codex' })
    await until(() => startedOn(w, t.id))
    // pi (its Backup 1) has room: the order the task keeps is the order it tries them in
    expect(kindOf(w, `${t.id}/Agent`)).toBe('pi')
    expect(t.onBackup?.step).toBe(1)
  })
})

describe('the caps and the backup chain: held with the chain named, and started when one frees', () => {
  test('every model full or out: held, the row and card name each harness; the first to free starts it', async () => {
    const w = fresh('pi.spark=1, codex=1')
    const dir = repo()
    const s1 = await running(w, dir, 'held-s1', 'S1')
    const s2 = add(w, s1.p, 'S2')
    await until(() => startedOn(w, s2.id))
    expect(kindOf(w, `${s2.id}/Agent`)).toBe('codex')
    const s3 = add(w, s1.p, 'S3')
    expect(s3.held?.why).toBe('model')
    expect(w.engine.subOf(s3)).toBe('Waiting: pi · spark 1/1 · codex 1/1')
    // the row is one short line; its title names the whole chain, in words
    expect(w.engine.view(s3).sub).toBe('Waiting: pi · spark 1/1 · codex 1/1')
    expect(w.engine.view(s3).subTitle).toBe('Waiting: pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold (1 of 1 at once), Codex (default) (1 of 1 at once)')
    expect(w.engine.view(s1.t).subTitle).toBeUndefined()
    expect(cards(w, `${s3.id}/Agent`)).toContain(
      'waiting: pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold (1 of 1 at once), Codex (default) (1 of 1 at once) — every model it may use is full or out',
    )
    expect(startedOn(w, s3.id)).toBe(false)
    expect(w.engine.waitingFor(s3)).toEqual(['pi.spark', 'codex'])
    // a start that finds the wait (as one a pass races) holds the task again, and starts nothing
    await (w.engine as unknown as { startTask(t: unknown): Promise<void> }).startTask(s3)
    expect(s3.held?.why).toBe('model')
    expect(startedOn(w, s3.id)).toBe(false)
    // the codex one ends: the held task starts on the first that frees, its backup (openai) with room
    await w.engine.done(s2.id, 'Nothing to change.')
    w.agentIs(`${s2.id}/Agent`, 'idle')
    await until(() => startedOn(w, s3.id))
    expect(kindOf(w, `${s3.id}/Agent`)).toBe('codex')
    expect(s3.held).toBeUndefined()
  })

  test('a backup out of quota is named as out in the wait, with its time', async () => {
    const w = fresh('spark=1')
    w.engine.outNow = (key) => (key.startsWith('codex') ? { until: '17:00' } : undefined)
    const dir = repo()
    const s1 = await running(w, dir, 'out-s1', 'S1')
    const s2 = add(w, s1.p, 'S2')
    expect(s2.held?.why).toBe('model')
    expect(w.engine.subOf(s2)).toBe('Waiting: pi · spark 1/1 · codex out')
    // the out backup is never the one a start goes in on, and the wait says so
    expect(w.engine.taskChoice(s2)).toMatchObject({ wait: [{ why: 'full' }, { why: 'out', until: '17:00' }] })
    w.engine.outNow = () => undefined
    w.engine.release()
    await until(() => startedOn(w, s2.id))
    expect(kindOf(w, `${s2.id}/Agent`)).toBe('codex')
  })

  test('an out primary: the task starts on Backup 1 at once, its card says the primary is out', async () => {
    const w = fresh('off')
    w.engine.outNow = (key) => (key === KEY ? { until: '18:00' } : undefined)
    const dir = repo()
    const p = await w.places.add(dir, 'out-primary')
    const t = add(w, p, 'P1')
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, `${t.id}/Agent`)).toBe('codex')
    expect(cards(w, `${t.id}/Agent`)).toContain('Started on Codex: pi · spark is out until 18:00')
  })

  test('a lease of the advisor or the reviewer counts toward the caps like a run, and unleases', async () => {
    const w = fresh('spark=1')
    noBackup(w)
    const dir = repo()
    const p = await w.places.add(dir, 'lease-space')
    w.engine.lease('advisor-1', 'advisor', KEY, p.name)
    const t = add(w, p, 'L1')
    expect(t.held?.why).toBe('model')
    expect(w.engine.subOf(t)).toBe('Waiting: pi · spark 1/1')
    w.engine.unlease('advisor-1')
    w.engine.release()
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, `${t.id}/Agent`)).toBe('pi')
  })
})

describe('the caps and a cut-off: the takeover skips the full backups, and waits for one with room', () => {
  test('Backup 1 is full: the takeover goes to Backup 2', async () => {
    const w = fresh('codex=1')
    const dir = repo()
    const s1 = await running(w, dir, 'take-s1', 'S1', SPARK, { 'task.fallback2': 'pi' })
    const busy = add(w, s1.p, 'Busy', 'gpt-5.5', undefined, 'codex')
    await until(() => startedOn(w, busy.id))
    await w.engine.cantGoOn(s1.t.id, 'out of allowance', false)
    expect(kindOf(w, s1.key)).toBe('pi')
    expect(s1.t.tookOver).toMatchObject({ to: 'pi', step: 2 })
  })

  test('no backup has room: the cut-off task is held, and takes over the first backup that frees', async () => {
    const w = fresh('codex=1')
    const dir = repo()
    const s1 = await running(w, dir, 'wait-s1', 'S1')
    const busy = add(w, s1.p, 'Busy', 'gpt-5.5', undefined, 'codex')
    await until(() => startedOn(w, busy.id))
    await w.engine.cantGoOn(s1.t.id, 'out of allowance', false)
    expect(s1.t.held?.why).toBe('model')
    expect(s1.t.held?.takeover).toMatchObject({ why: 'out of allowance', step: 0 })
    expect(s1.t.tookOver).toBeUndefined()
    // the backup frees: the takeover goes in on it, from release
    await w.engine.done(busy.id, 'Nothing to change.')
    w.agentIs(`${busy.id}/Agent`, 'idle')
    w.engine.release()
    await until(() => kindOf(w, s1.key) === 'codex' && s1.t.held === undefined)
    expect(s1.t.tookOver).toMatchObject({ to: 'codex', step: 1 })
  })
})

describe("a space's own sub-limit sits inside the machine's total", () => {
  test('a space at its sub-limit holds its own task, another space still starts on the same model', async () => {
    const w = fresh('spark=4')
    noBackup(w)
    const dir = repo()
    const a = await running(w, dir, 'sub-a', 'A1')
    expect(w.settings.set('models.maxAtOnce', 'spark=1', { space: a.p.name }).ok).toBe(true)
    const a2 = add(w, a.p, 'A2')
    expect(a2.held?.why).toBe('model')
    expect(w.engine.subOf(a2)).toBe(`Waiting: pi · spark 1/1 in ${a.p.name}`)
    // another space: its own sub-limit has room, and the machine's total has room
    const b = await w.places.add(repo(), 'sub-b')
    const b1 = add(w, b, 'B1')
    expect(b1.held).toBeUndefined()
    await until(() => startedOn(w, b1.id))
  })

  test("the machine's total holds a space with room of its own", async () => {
    const w = fresh('spark=1')
    noBackup(w)
    const dir = repo()
    const a = await running(w, dir, 'total-a', 'A1')
    expect(w.settings.set('models.maxAtOnce', 'spark=4', { space: 'total-b' }).ok).toBe(true)
    const b = await w.places.add(repo(), 'total-b')
    const b1 = add(w, b, 'B1')
    expect(b1.held?.why).toBe('model')
    expect(w.engine.subOf(b1)).toBe('Waiting: pi · spark 1/1')
    expect(a.t.id).toBeTruthy()
  })
})

describe('stale t.held never leaves an active or ready task stuck queued', () => {
  test('restart clears held.takeover and held.go across all five supported CLIs', async () => {
    for (const kind of ['claude', 'codex', 'pi', 'opencode', 'agy'] as const) {
      const w = fresh('codex=1')
      const dir = repo()
      const s1 = await running(w, dir, `restart-takeover-${kind}`, `Takeover ${kind}`)
      const busy = add(w, s1.p, `Busy ${kind}`, 'gpt-5.5', undefined, 'codex')
      await until(() => startedOn(w, busy.id))
      await w.engine.cantGoOn(s1.t.id, 'out of allowance', false)
      expect(s1.t.held?.takeover).toBeDefined()

      expect(w.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
      await w.engine.restart(s1.t.id, { kind })
      expect(s1.t.held).toBeUndefined()
      w.agentIs(s1.key, 'working')
      expect(w.engine.statusOf(s1.t)).toBe('work')

      const s2 = await running(w, dir, `restart-go-${kind}`, `Go ${kind}`)
      s2.t.held = { why: 'model', since: Date.now() - 1000, go: 'Go: blocker merged' }
      await w.engine.restart(s2.t.id, { kind })
      expect(s2.t.held).toBeUndefined()
      w.agentIs(s2.key, 'working')
      expect(w.engine.statusOf(s2.t)).toBe('work')
    }
  })

  test('a restart takes a held task out of the hold, counts it where it runs, and gives its agent the held go once', async () => {
    for (const kind of ['claude', 'codex', 'pi', 'opencode', 'agy'] as const) {
      const w = fresh('off')
      const dir = repo()
      const s1 = await running(w, dir, `restart-held-${kind}`, `Held ${kind}`)
      // its coordinator said go while the machine had no room: the words wait with the hold, and it reads Queued
      s1.t.held = { why: 'machine', since: Date.now() - 1000, go: 'Go: blocker merged', goWhy: 'its coordinator said go', plain: true }
      expect(w.engine.statusOf(s1.t)).toBe('queued')
      // what the restart finds while it starts the new agent: out of the hold, and one of the machine's runs
      const during: { held?: unknown; working?: number } = {}
      const restart = w.agents.restart
      w.agents.restart = ((...args: Parameters<typeof restart>) => {
        Object.assign(during, { held: s1.t.held, working: w.engine.working() })
        return restart(...args)
      }) as typeof restart
      await w.engine.restart(s1.t.id, { kind })
      expect(during).toEqual({ held: undefined, working: 1 })
      expect(s1.t.held).toBeUndefined()
      // the agent it started hears the restart, then the coordinator's words as they were said, once
      const first = (w.started.filter((x) => x.key === s1.key).at(-1) as { first?: string }).first ?? ''
      expect(first.split('Go: blocker merged')).toHaveLength(2)
      expect(first.endsWith('\n\nGo: blocker merged')).toBe(true)
      expect(first.indexOf('<restart')).toBeGreaterThanOrEqual(0)
      expect(cards(w, s1.key)).toContain('started: its coordinator said go · restarted')
      w.agentIs(s1.key, 'working')
      expect(w.engine.statusOf(s1.t)).toBe('work')
      expect(w.engine.working()).toBe(1)
      // nothing is left to say when the machine has room: the words were given, not kept
      w.engine.release()
      expect(s1.t.held).toBeUndefined()
    }
  })

  test('a restart that fails leaves the task held with what it was to be told', async () => {
    const w = fresh('off')
    const dir = repo()
    const s1 = await running(w, dir, 'restart-held-fails', 'Held fails')
    const held = { why: 'machine' as const, since: Date.now() - 1000, go: 'Go: blocker merged', goWhy: 'its coordinator said go', plain: true }
    s1.t.held = { ...held }
    // the machine has no room, so nothing lets the hold go meanwhile
    w.settings.set('machine.maxTasks', '0', 'machine')
    w.agents.restart = async () => {
      throw new Error('boom')
    }
    await expect(w.engine.restart(s1.t.id, { kind: 'pi' })).rejects.toThrow('boom')
    expect(s1.t.held).toMatchObject({ go: held.go, goWhy: held.goWhy, plain: true })
    expect(w.engine.statusOf(s1.t)).toBe('queued')
  })

  test('done() clears a stale t.held so statusOf becomes ready', async () => {
    const w = fresh('off')
    const dir = repo()
    const s1 = await running(w, dir, 'ready-held', 'ReadyHeld')
    if (s1.t.worktree) sh('echo x > x.txt && git add -A && git commit -qm change', s1.t.worktree)
    s1.t.held = { why: 'model', since: Date.now() - 1000, takeover: { why: 'out', step: 0 } }
    expect(w.engine.statusOf(s1.t)).toBe('queued')
    await w.engine.done(s1.t.id, 'Done')
    expect(s1.t.held).toBeUndefined()
    w.agentIs(s1.key, 'idle')
    expect(w.engine.statusOf(s1.t)).toBe('ready')
  })

  test('agentStatus() working clears stale held.takeover but preserves held.go', async () => {
    const w = fresh('off')
    const dir = repo()
    const s1 = await running(w, dir, 'status-takeover', 'TakeoverStatus')
    s1.t.held = { why: 'model', since: Date.now() - 1000, takeover: { why: 'out', step: 0 } }
    w.agentIs(s1.key, 'working')
    expect(s1.t.held).toBeUndefined()
    expect(w.engine.statusOf(s1.t)).toBe('work')

    const s2 = await running(w, dir, 'status-go', 'GoStatus')
    w.settings.set('machine.maxTasks', '0', 'machine')
    s2.t.held = { why: 'model', since: Date.now() - 1000, go: 'Go: blocker merged' }
    w.agentIs(s2.key, 'working')
    expect(s2.t.held?.go).toBe('Go: blocker merged')
    expect(w.engine.statusOf(s2.t)).toBe('queued')
  })

  test('startup constructor heals stale t.held and preserves live holds', async () => {
    const w = fresh('off')
    const p = await w.places.add(repo(), 'startup-heal')
    const now = Date.now()
    const baseTask = {
      project: placeId.space(p.name),
      base: 'main',
      desc: 'Test task',
      by: 'test',
      created: now - 10_000,
      updated: now - 10_000,
    }
    writeJson('tasks.json', {
      next: { [p.key]: 5 },
      tasks: [
        { ...baseTask, id: `${p.key}-1`, n: 1, title: 'Restarted', told: 'work', worktree: '/tmp/wt-1', held: { why: 'model', since: now - 5_000, takeover: { why: 'out', step: 0 } } },
        { ...baseTask, id: `${p.key}-2`, n: 2, title: 'Reported', told: 'work', worktree: '/tmp/wt-2', reported: true, held: { why: 'model', since: now - 1_000, takeover: { why: 'out', step: 0 } } },
        { ...baseTask, id: `${p.key}-3`, n: 3, title: 'Still held', told: 'work', worktree: '/tmp/wt-3', held: { why: 'model', since: now - 1_000, takeover: { why: 'out', step: 0 } } },
        { ...baseTask, id: `${p.key}-4`, n: 4, title: 'Unstarted', told: 'queued', held: { why: 'slots', since: now - 5_000 } },
      ],
    })
    const records: Record<string, { started: number }> = {
      [`${p.key}-1/Agent`]: { started: now - 1_000 },
      [`${p.key}-2/Agent`]: { started: now - 5_000 },
      [`${p.key}-3/Agent`]: { started: now - 5_000 },
    }
    const stubAgents = { record: (k: string) => records[k], status: () => 'idle', waiting: () => [], prune: () => undefined, dropWaiting: () => 0 }
    const stubChats = { openCard: () => undefined, openQuestion: () => undefined, menu: () => undefined, startMenuUp: () => false, unseen: () => [] }
    const e = new Engine(stubAgents as never, stubChats as never, w.places, w.settings, fakeHerdr().h as never)
    try {
      expect(e.task(`${p.key}-1`)?.held).toBeUndefined()
      expect(e.task(`${p.key}-2`)?.held).toBeUndefined()
      expect(e.task(`${p.key}-3`)?.held).toMatchObject({ why: 'model', takeover: { why: 'out', step: 0 } })
      expect(e.task(`${p.key}-4`)?.held).toMatchObject({ why: 'slots' })
    } finally {
      e.stop()
    }
  })
})
