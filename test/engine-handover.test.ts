// biome-ignore-all lint/style/noNonNullAssertion: the index and regex captures were checked just above
// A task's agent cut off by an error that passes by itself, in the engine's own test world (a real repo and worktree, its
// agents stubbed) with retry.ts wired as source.ts wires it: a backup that can take it over (engine.canHandOver) makes the
// first cut one wait and the second, within half an hour, a handover; the model it leaves is held out (engine.holdModel);
// with no backup that can take it over nothing changes. Each CLI's own cut is the one its reader reads from its ending.
import { describe, expect, test } from 'bun:test'
import { cutter } from './ending-cut.ts'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('engine-handover')
const { world, repo, until } = await import('./engine-world.ts')
const { readerFor } = await import('../server/live/readers/index.ts')
const { keyOf } = await import('../server/live/models-summary.ts')
const { HOLD, Retries, WAITS } = await import('../server/live/retry.ts')

const MIN = 60_000
const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'

/** each CLI: a model of its own, the backup its task keeps (never its own CLI), and the ending its reader reads as a
 *  passing error with what the status line says of it (retry-handover.test.ts has the same list for the policy) */
const CLIS = [
  { cli: 'claude', model: 'claude-sonnet-5-5', backup: 'codex', sample: 'claude-rate-limit-made', reason: 'Rate limited' },
  { cli: 'codex', model: 'gpt-5.5', backup: 'claude', sample: 'codex-at-capacity', reason: 'Model at capacity' },
  { cli: 'pi', model: SPARK, backup: 'codex', sample: 'pi-overloaded', reason: 'Provider overloaded' },
  { cli: 'opencode', model: 'opencode-go/beam-contributor', backup: 'codex', sample: 'opencode-provider-rate-limit-made', reason: 'Rate limited' },
  { cli: 'agy', model: 'gemini-4-hydrogen', backup: 'codex', sample: 'agy-overloaded-made', reason: 'Provider overloaded' },
]
/** a model of each backup CLI, to fill its cap with */
const MODEL_OF: Record<string, string> = { claude: 'claude-sonnet-5-5', codex: 'gpt-5.5' }

const cutOf = cutter(readerFor)

type W = ReturnType<typeof world>

/** a world with the machine's spacing off, every CLI installed and the caps as given */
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

/** a task on that CLI and model that is started at once and reads its brief, with its own backups as `set` says */
async function running(w: W, name: string, title: string, kind: string, model: string, set?: Record<string, string>) {
  const p = await w.places.add(repo(), name)
  const t = w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent: { kind, model }, ...(set ? { set } : {}) })
  const key = `${t.id}/Agent`
  await until(() => w.started.some((s) => s.key === key))
  w.records[key] = { ...w.records[key], kind, model } as never
  w.brief(key)
  return { p, t, key }
}

/** retry.ts as source.ts wires it: a backup that can take the agent over, the model it runs on, the handover with the hold */
function wire(w: W) {
  const holds: { model: string; until: number }[] = []
  const nudged: string[] = []
  w.engine.holdModel = (ran, until) => void holds.push({ model: keyOf(ran.kind, ran.model), until })
  const retries = new Retries(
    {
      nudge: (key, text) => void nudged.push(`${key} ${text}`),
      over: (key, r) => void w.engine.cantGoOn(key.split('/')[0]!, r.reason, r.lasting, r.blocked, r.holdUntil).catch(() => undefined),
      changed: () => w.engine.emit('changed'),
      backup: (key) => w.engine.canHandOver(key.split('/')[0]!),
      model: (key) => {
        const rec = w.records[key]
        return rec ? keyOf(rec.kind, rec.model) : undefined
      },
    },
    WAITS,
  )
  w.engine.retry = (key) => retries.get(key)
  return { retries, holds, nudged }
}

const startsOf = (w: W, key: string) => w.started.filter((s) => s.key === key) as { key: string; kind?: string; first?: string }[]
const cards = (w: W, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card!.text)

for (const { cli, model, backup, sample, reason } of CLIS)
  describe(`${cli}: a task whose agent its provider cuts off with an error that passes by itself`, () => {
    test('with a backup that can take it over: one wait, then the second cut in 30 minutes goes to the backup and holds the model it left', async () => {
      const w = fresh()
      const { t, key } = await running(w, `eh-hand-${cli}`, 'Hand', cli, model, { 'task.fallback': backup })
      // its turn ended with the cut: its agent is idle
      w.agentIs(key, 'idle')
      const { retries, holds } = wire(w)
      expect(w.engine.canHandOver(t.id)).toBe(true)
      const t0 = Date.now()
      retries.seen(key, cutOf(sample, 1), t0)
      // the first: waited out for a minute, the row says so, nothing starts
      expect(retries.get(key)).toMatchObject({ tries: 1, reason, due: t0 + MIN })
      expect(w.engine.view(t).sub).toContain(`${reason} · retry in`)
      expect(startsOf(w, key)).toHaveLength(1)
      // cut again ten minutes on: the backup takes it over, in words the row and the chat both carry
      const at = t0 + 10 * MIN
      retries.seen(key, cutOf(sample, 2), at)
      await until(() => startsOf(w, key).length === 2 && holds.length === 1)
      expect(startsOf(w, key)[1]!.kind).toBe(backup)
      const why = `${reason.toLowerCase()} twice in 30 min`
      expect(t.tookOver).toMatchObject({ from: cli, to: backup, why })
      expect(t.handover).toBeUndefined()
      expect(cards(w, key).some((x) => x.endsWith(`: ${why}`))).toBe(true)
      expect(startsOf(w, key)[1]!.first).toContain(why)
      // the model it left is held out for 15 minutes, as a model key, and no outage or run-out was noted for it
      expect(holds).toEqual([{ model: keyOf(cli, model), until: at + HOLD }])
      retries.stop()
    })

    test('with no backup left to take it over nothing changes: 1, 2, 4 and 8 minutes, and then the human', async () => {
      const w = fresh()
      const { t, key } = await running(w, `eh-none-${cli}`, 'None', cli, model, { 'task.fallback': 'off' })
      w.agentIs(key, 'idle')
      const { retries, holds } = wire(w)
      expect(w.engine.canHandOver(t.id)).toBe(false)
      const t0 = Date.now()
      for (const [i, wait] of WAITS.entries()) {
        retries.seen(key, cutOf(sample, i + 1), t0 + i * MIN)
        expect(retries.get(key)).toMatchObject({ tries: i + 1, reason, due: t0 + i * MIN + wait })
      }
      retries.seen(key, cutOf(sample, 5), t0 + 5 * MIN)
      expect(retries.get(key)).toMatchObject({ over: true, reason: `${reason}, still after 5 tries` })
      // nobody took it over, nothing is held, and the row tells the human
      await Bun.sleep(30)
      expect(startsOf(w, key)).toHaveLength(1)
      expect(t.tookOver).toBeUndefined()
      expect(holds).toEqual([])
      expect(w.engine.view(t).sub).toBe(`${reason}, still after 5 tries`)
      retries.stop()
    })

    test('a backup with no room waits for a slot: the second cut holds the task, and the hold comes once the backup takes it over', async () => {
      const w = fresh(`${backup}=1`)
      const { t, key } = await running(w, `eh-full-${cli}`, 'Full', cli, model, { 'task.fallback': backup })
      const busy = await running(w, `eh-busy-${cli}`, 'Busy', backup, MODEL_OF[backup]!)
      const { retries, holds } = wire(w)
      // full is not out: it can take it over once a slot is free, so the first cut is the one wait too
      expect(w.engine.canHandOver(t.id)).toBe(true)
      const t0 = Date.now()
      retries.seen(key, cutOf(sample, 1), t0)
      retries.seen(key, cutOf(sample, 2), t0 + 3 * MIN)
      await until(() => t.held?.takeover !== undefined)
      expect(t.held).toMatchObject({ why: 'model', takeover: { why: `${reason.toLowerCase()} twice in 30 min`, step: 0, holdUntil: t0 + 3 * MIN + HOLD } })
      expect(startsOf(w, key)).toHaveLength(1)
      expect(holds).toEqual([])
      // the backup frees up: it takes the task over then, and only then the model it left is held
      await w.engine.done(busy.t.id, 'Nothing to change.')
      w.agentIs(busy.key, 'idle')
      w.engine.release()
      await until(() => startsOf(w, key).length === 2 && holds.length === 1)
      expect(startsOf(w, key)[1]!.kind).toBe(backup)
      expect(t.held).toBeUndefined()
      expect(holds).toEqual([{ model: keyOf(cli, model), until: t0 + 3 * MIN + HOLD }])
      retries.stop()
    })

    test('a backup that is out of quota or blocked cannot take it over: the policy is the old one', async () => {
      const w = fresh()
      const { t } = await running(w, `eh-out-${cli}`, 'Out', cli, model, { 'task.fallback': backup })
      expect(w.engine.canHandOver(t.id)).toBe(true)
      w.engine.outNow = (key) => (key.startsWith(backup) ? { until: '17:00' } : undefined)
      expect(w.engine.canHandOver(t.id)).toBe(false)
      w.engine.outNow = undefined
      expect(w.engine.canHandOver(t.id)).toBe(true)
      // blocked: its cap says 0 at once
      expect(w.settings.set('models.maxAtOnce', `${backup}=0`, 'all').ok).toBe(true)
      expect(w.engine.canHandOver(t.id)).toBe(false)
    })
  })

/** each CLI's allowance ending: its provider ran out, which no wait clears, so one cut goes to the backup at once */
const ALLOWANCES = [
  { cli: 'claude', model: 'claude-sonnet-5-5', backup: 'codex', sample: 'claude-usage-limit-made' },
  { cli: 'codex', model: 'gpt-5.5', backup: 'claude', sample: 'codex-usage-limit-made' },
  { cli: 'pi', model: SPARK, backup: 'codex', sample: 'pi-usage-limit-made' },
  { cli: 'opencode', model: 'opencode-go/beam-contributor', backup: 'codex', sample: 'opencode-free-limit-made' },
  { cli: 'agy', model: 'claude-sonnet-5-5', backup: 'pi', sample: 'agy-third-party-quota-made' },
]

describe('a task whose agent provider ran out of allowance', () => {
  for (const { cli, model, backup, sample } of ALLOWANCES)
    test(`${cli}: its allowance cut goes to its backup at once, with no hold on the model it left`, async () => {
      const w = fresh()
      const { t, key } = await running(w, `eh-allow-${cli}`, 'Allow', cli, model, { 'task.fallback': backup })
      w.agentIs(key, 'idle')
      const { retries, holds } = wire(w)
      retries.seen(key, cutOf(sample, 1), Date.now())
      // no wait, no second cut: the backup is already starting, and the reason says its allowance ran out
      await until(() => startsOf(w, key).length === 2)
      expect(startsOf(w, key)[1]!.kind).toBe(backup)
      expect(retries.get(key)).toMatchObject({ over: true, lasting: true })
      expect(t.tookOver?.why).toStartWith('out of allowance')
      expect(holds).toEqual([])
      retries.stop()
    })
})

describe('a task that cannot hand over', () => {
  test('a stopped or finished task has no backup to ask for', async () => {
    const w = fresh()
    const { t } = await running(w, 'eh-stopped', 'Stopped', 'pi', SPARK, { 'task.fallback': 'codex' })
    expect(w.engine.canHandOver(t.id)).toBe(true)
    expect(w.engine.canHandOver('NOPE-1')).toBe(false)
    t.stopped = true
    expect(w.engine.canHandOver(t.id)).toBe(false)
  })

  test('on its last backup it has none left: the old schedule applies', async () => {
    const w = fresh()
    const { t, key } = await running(w, 'eh-last', 'Last', 'pi', SPARK, { 'task.fallback': 'codex' })
    const { retries } = wire(w)
    retries.seen(key, cutOf('pi-overloaded', 1), Date.now())
    retries.seen(key, cutOf('pi-overloaded', 2), Date.now() + MIN)
    await until(() => t.tookOver !== undefined)
    // the agent runs on Codex now, its only backup: a cut there has nowhere to go
    expect(w.engine.canHandOver(t.id)).toBe(false)
    retries.stop()
  })
})
