// The quota switch in the engine (engine.ts decide, startTask, release; choose.ts): a NEW start of a task skips the entries of its
// chain whose provider is at the space's threshold (the hold quotaNow gives), starts on the first backup that is not, and where
// none is: starts the first one anyway (the default), or is held until the refill (quota.switchLast: wait) and decides again
// when a fresher reading falls below. Running agents are never touched; a start by hand and a restart sheet ignore it; the way
// back to a primary never counts a threshold as room.
import { describe, expect, test } from 'bun:test'
import type { QuotaHold } from '../server/live/quota-switch.ts'
import { providerOf } from '../server/live/usage-ledger.ts'
import { repo, until, world } from './engine-world.ts'

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
const hold = (provider: string, over: Partial<QuotaHold> = {}): QuotaHold => ({ provider, window: '5 h', share: 86, at: 80, resetAt: 1, until: 'Today 14:00', ...over })

/** a fresh world: its spacing off, the CLIs all installed (the backups are real), no caps */
function fresh() {
  const w = world()
  w.engine.tasks.splice(0)
  for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
  w.settings.set('machine.startEvery', '0')
  w.settings.set('machine.maxTasks', '10')
  w.engine.installed = () => true
  expect(w.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
  return w
}
type World = ReturnType<typeof fresh>
const kindOf = (w: World, id: string) => ([...w.started].reverse().find((s) => s.key === `${id}/Agent`) as { kind?: string } | undefined)?.kind
const startedOn = (w: World, id: string) => w.started.some((s) => s.key === `${id}/Agent`)
const cards = (w: World, key: string) => w.posted.filter((x) => x.key === key && x.card).map((x) => x.card?.text ?? '')
const add = (w: World, space: string, title: string) => w.engine.add({ project: space, title, desc: `Add ${title}.txt.`, by: 'test', agent: { kind: 'pi', model: SPARK } })
/** every provider named is at its switch point, in every space (or in the spaces named) */
const held =
  (providers: string[], spaces?: string[]) =>
  (key: string, space: string): QuotaHold | undefined =>
    providers.includes(providerOf(key)) && (!spaces || spaces.includes(space)) ? hold(providerOf(key)) : undefined

describe('a new start leaves a provider at its switch point for the next entry of its chain', () => {
  test('its primary is at the switch point: it starts on Backup 1, and its chat says why, with the window, the share and the refill', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-a')
    w.engine.quotaNow = held(['pi.spark'])
    const t = add(w, p.name, 'A')
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, t.id)).toBe('codex')
    expect(t.held).toBeUndefined()
    expect(t.onBackup).toEqual({ step: 1, kind: 'codex', at: expect.any(Number) })
    expect(cards(w, `${t.id}/Agent`)).toContain('Started on Codex: pi · spark is at its quota switch point (5 h window at 86%, switch at 80%) until Today 14:00')
  })

  test('with no threshold (no hold, the default) nothing changes: it starts on its primary', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-off')
    const t = add(w, p.name, 'Off')
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, t.id)).toBe('pi')
    expect(t.onBackup).toBeUndefined()
    expect(cards(w, `${t.id}/Agent`).filter((x) => x.startsWith('Started on'))).toEqual([])
  })

  test("a space's own threshold: the space at its switch point leaves the provider, another space goes on to it", async () => {
    const w = fresh()
    const low = await w.places.add(repo(), 'quota-low')
    const high = await w.places.add(repo(), 'quota-high')
    // the low-priority space leaves the provider at 60%; the other goes on to 90%: the hold exists for the first space only
    w.engine.quotaNow = held(['pi.spark'], [low.name])
    const a = add(w, low.name, 'Low')
    const b = add(w, high.name, 'High')
    await until(() => startedOn(w, a.id) && startedOn(w, b.id))
    expect(kindOf(w, a.id)).toBe('codex')
    expect(kindOf(w, b.id)).toBe('pi')
  })

  test('a run that started before the provider reached its switch point is never touched: no restart, no hold, nothing sent', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-running')
    const t = add(w, p.name, 'Running')
    await until(() => startedOn(w, t.id))
    const starts = w.started.length
    w.engine.quotaNow = held(['pi.spark'])
    w.engine.release()
    expect(w.started.length).toBe(starts)
    expect(t.held).toBeUndefined()
    expect(kindOf(w, t.id)).toBe('pi')
  })
})

describe('no entry of the chain can start for the threshold alone', () => {
  const everything = held(['pi.spark', 'codex', 'claude', 'pi', 'agy', 'opencode'])

  test('use it anyway (the default): the first entry held only by the threshold starts, so the threshold never stalls a task', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-anyway')
    w.engine.quotaNow = everything
    const t = add(w, p.name, 'Anyway')
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, t.id)).toBe('pi')
    expect(t.held).toBeUndefined()
    expect(t.onBackup).toBeUndefined()
  })

  test('wait for the refill: the task is held like a run-out, its row and card say the threshold, the window and the refill, and a fresher reading below the threshold starts it', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-wait')
    w.engine.quotaNow = everything
    w.engine.quotaLast = () => 'wait'
    const t = add(w, p.name, 'Wait')
    expect(t.held?.why).toBe('model')
    expect(startedOn(w, t.id)).toBe(false)
    // the row is one short line that carries the three; its title names the whole chain
    expect(w.engine.subOf(t)).toContain('pi · spark at 86% (5 h, switch 80%) until 14:00')
    expect(w.engine.view(t).subTitle).toContain('5 h window at 86%, switch at 80% until Today 14:00')
    expect(w.engine.waitingFor(t)[0]).toBe('pi.spark')
    expect(cards(w, `${t.id}/Agent`).join('\n')).toContain('every model it may use is full, out or at its quota switch point')
    // a fresher reading is below the threshold: the held task decides again and starts on its primary
    w.engine.quotaNow = undefined
    w.engine.release()
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, t.id)).toBe('pi')
    expect(t.held).toBeUndefined()
  })

  test('wait: one entry still has room, so the task starts on it and is not held', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-wait-room')
    w.engine.quotaNow = held(['pi.spark'])
    w.engine.quotaLast = () => 'wait'
    const t = add(w, p.name, 'Room')
    await until(() => startedOn(w, t.id))
    expect(kindOf(w, t.id)).toBe('codex')
  })
})

describe('what the switch does not touch', () => {
  test('a start by hand and the restart sheet ignore it (capHold off), the way back to a primary does not (strict)', async () => {
    const w = fresh()
    const p = await w.places.add(repo(), 'quota-kinds')
    w.engine.quotaNow = held(['pi.spark'])
    const key = `pi.${SPARK}`
    // a hand start, a relaunch: the provider is the human's choice, so the threshold holds nothing
    expect(w.engine.capHold(p.name, key)).toBeUndefined()
    // the way back to a primary: a provider at its switch point is not room, whatever quota.switchLast says
    expect(w.engine.capHold(p.name, key, undefined, 'strict')?.map((b) => b.why)).toEqual(['quota'])
    const primary = w.engine.chainOptions([{ h: { kind: 'pi', model: SPARK } }])
    expect('harness' in w.engine.decide(p.name, primary)).toBe(true)
    const back = w.engine.decide(p.name, primary, undefined, [], undefined, 'strict')
    expect('wait' in back && back.wait.map((b) => b.why)).toEqual(['quota'])
    // a hand start's own decision leaves the quota out
    expect('harness' in w.engine.decide(p.name, primary, undefined, [], undefined, 'off')).toBe(true)
  })
})
