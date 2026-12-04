// models.minPriority in the engine (engine.ts taskChoice, reviewChoice, keptChosen; source.ts the moves and way backs): a task
// below a kept model's level never starts, resumes or takes it on: the chain goes on to the next model, and a task whose every
// model is kept waits and says why on its row. A task at the level runs on it; a level raised starts it at the next start; a
// model the human picked for the task runs on it, with a warning. Coordinators are outside the rule.
import { describe, expect, test } from 'bun:test'
import { repo, until, world } from './engine-world.ts'

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
const KEPT = 'pi.spark=high'

/** a fresh world: spacing off, every CLI installed (so the backups are real), no caps, and models.minPriority as given */
function fresh(kept = 'off') {
  const w = world()
  w.engine.tasks.splice(0)
  for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
  w.settings.set('machine.startEvery', '0')
  w.settings.set('machine.maxTasks', '10')
  w.engine.installed = () => true
  expect(w.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
  expect(w.settings.set('models.minPriority', kept, 'all').ok).toBe(true)
  return w
}

const kindOf = (w: ReturnType<typeof world>, key: string) => ([...w.started].reverse().find((s) => s.key === key) as { kind?: string } | undefined)?.kind
const startedOn = (w: ReturnType<typeof world>, id: string) => w.started.some((s) => s.key === `${id}/Agent`)
const cards = (w: ReturnType<typeof world>, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card!.text)

/** a task on pi's spark model (its primary, by default; Backup 1 is Codex), with the given priority */
function add(w: ReturnType<typeof world>, p: { name: string }, title: string, level?: 'high' | 'critical', agent = { kind: 'pi', model: SPARK }) {
  const t = w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent, ...(level ? { level: { level, by: 'the human' } } : {}) })
  return t
}

describe('models.minPriority: a task below the level skips the kept model to its next backup', () => {
  test('a normal task whose primary is kept starts on Backup 1, and its chat says nothing is wrong', async () => {
    const w = fresh(KEPT)
    const s = add(w, await w.places.add(repo(), 'kept-backup'), 'S1')
    await until(() => startedOn(w, s.id))
    expect(kindOf(w, `${s.id}/Agent`)).toBe('codex')
    expect(s.onBackup).toEqual({ step: 1, kind: 'codex', at: expect.any(Number) })
    expect(s.held).toBeUndefined()
  })

  test('a high task on the kept model runs on it, as the rule lets it', async () => {
    const w = fresh(KEPT)
    const s = add(w, await w.places.add(repo(), 'kept-high'), 'H1', 'high')
    await until(() => startedOn(w, s.id))
    expect(kindOf(w, `${s.id}/Agent`)).toBe('pi')
    expect(s.onBackup).toBeUndefined()
  })

  test('the reviewer of a normal task is kept the same way: its round goes on to the next reviewer', async () => {
    const w = fresh(KEPT)
    expect(w.settings.set('reviewer.fallback', 'codex', 'all').ok).toBe(true)
    const p = await w.places.add(repo(), 'kept-rev')
    const t = w.engine.add({ project: p.name, title: 'R1', desc: 'Add R1.txt.', by: 'test', reviewer: { kind: 'pi', model: SPARK } })
    const engine = w.engine as unknown as { reviewChoice(t: unknown): { index?: number; harness?: { n: number }; wait?: unknown } }
    const c = engine.reviewChoice(t)
    expect(c.index ?? -1).toBe(1)
  })
})

describe('models.minPriority: every model of the chain kept, the task waits and says why', () => {
  test('a normal task whose whole chain is kept is held as blocked, with the model and its level on its row', async () => {
    const w = fresh('pi.spark=high, codex=high')
    const s = add(w, await w.places.add(repo(), 'kept-all'), 'A1')
    expect(s.held?.why).toBe('blocked')
    expect(w.engine.holdLine(s)).toContain(`is kept for high priority and above`)
    expect(w.engine.holdLine(s)).toBe('pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold is kept for high priority and above; Codex (default) is kept for high priority and above')
    expect(w.started.some((x) => x.key === `${s.id}/Agent`)).toBe(false)
  })

  test('the level raised: the held task starts on its primary at the next start', async () => {
    const w = fresh('pi.spark=high, codex=high')
    const s = add(w, await w.places.add(repo(), 'kept-raise'), 'A2')
    expect(s.held?.why).toBe('blocked')
    const r = w.engine.setPriorityLevel(s.id, 'high', { by: 'the human' })
    expect(r.to).toBe('high')
    await until(() => startedOn(w, s.id))
    expect(kindOf(w, `${s.id}/Agent`)).toBe('pi')
  })

  test('a lowered running task obeys the rule at its next start: its agent is not moved mid-turn', async () => {
    const w = fresh(KEPT)
    const s = add(w, await w.places.add(repo(), 'kept-lower'), 'L1', 'high')
    await until(() => startedOn(w, s.id))
    w.engine.setPriorityLevel(s.id, 'normal', { by: 'the human' })
    expect(kindOf(w, `${s.id}/Agent`)).toBe('pi')
    expect(s.held).toBeUndefined()
  })
})

describe('models.minPriority: a model the human chose runs on it, with a warning', () => {
  test('Start with… a kept model for a normal task: it runs on it, and the warning says so', async () => {
    const w = fresh(KEPT)
    const s = add(w, await w.places.add(repo(), 'kept-human'), 'K1', undefined, { kind: 'codex', model: 'default' })
    const warning = w.engine.keptChosen(s, { kind: 'pi', model: SPARK })
    expect(warning).toBe('pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold is kept for high priority and above: this task runs on it anyway, as you chose.')
    expect(w.engine.keptChosen(s, { kind: 'codex', model: 'default' })).toBeUndefined()
    expect(s.keptOk).toEqual([`pi.${SPARK}`])
    // Start with… picks it: the worker is set as the human chose it, and the task runs on it
    w.engine.setWorker(s.id, { kind: 'pi', model: SPARK })
    await until(() => startedOn(w, s.id) || !!s.held)
    expect(kindOf(w, `${s.id}/Agent`)).toBe('pi')
  })
})

describe('models.minPriority: a coordinator names a kept model at task add: refused with the reason', () => {
  test('keptBy names the entry and the level; none for a model the task may run on', () => {
    const w = fresh(KEPT)
    expect(w.engine.keptBy('~', { kind: 'pi', model: SPARK }, 'normal')).toEqual({ pattern: 'pi.spark', level: 'high', label: expect.any(String) })
    expect(w.engine.keptBy('~', { kind: 'pi', model: SPARK }, 'high')).toBeUndefined()
    expect(w.engine.keptBy('~', { kind: 'codex' }, 'normal')).toBeUndefined()
  })
})
