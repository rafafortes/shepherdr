// A message to a task whose agent is gone (parked by the idle sweep, SHE-72, or stopped) waits in the outbox while its
// agent starts again. When its model is full the start is refused: the task must not read Working (a phantom run of that
// model and a slot of its space, which refused every other start in turn, for ever); it waits Queued, with its words
// kept, and starts once the model has room, one by one, never past the cap (engine.ts startRefused, wakeWaiting, launch's
// claim, resume). A refusal for any other reason is said, on the task and in its chat. Every chat CLI is the same.
import { describe, expect, test } from 'bun:test'
import { repo, until, world } from './engine-world.ts'

/** one model of each chat CLI, with the key its runs are counted under (models.maxAtOnce names it) */
const KINDS = [
  { kind: 'claude', model: 'claude-opus-5-5', key: 'claude/claude-opus-5-5' },
  { kind: 'codex', model: 'gpt-5.5', key: 'codex/gpt-5.5' },
  { kind: 'pi', model: 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', key: 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold' },
  { kind: 'opencode', model: 'opencode-go/beam-contributor', key: 'opencode.opencode-go/beam-contributor' },
  { kind: 'agy', model: 'gemini-4-hydrogen', key: 'agy/gemini-4-hydrogen' },
] as const
type Kind = (typeof KINDS)[number]

/** a fresh world whose sends queue as the real registry's do, its spacing off and the CLIs all installed */
function fresh() {
  const w = world(undefined, { queue: true })
  w.engine.tasks.splice(0)
  for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
  w.settings.set('machine.startEvery', '0')
  w.settings.set('machine.maxTasks', '20')
  w.engine.installed = () => true
  return w
}

const cap = (w: ReturnType<typeof fresh>, entries: string) => expect(w.settings.set('models.maxAtOnce', entries, 'all').ok).toBe(true)

/** a task started on this CLI's model, its brief read, and its idle agent then parked as the idle sweep parks one:
 *  closed, marked finished and parked, gone from herdr */
async function parked(w: ReturnType<typeof fresh>, dir: string, name: string, h: Kind) {
  const p = await w.places.add(dir, name)
  const t = w.engine.add({ project: p.name, title: name, desc: `Add ${name}.txt.`, by: 'test', agent: { kind: h.kind, model: h.model } })
  const key = `${t.id}/Agent`
  await until(() => w.started.some((s) => s.key === key))
  w.records[key] = { ...w.records[key], model: h.model } as never
  w.brief(key)
  w.agentIs(key, 'idle')
  await w.agents.finish(key)
  ;(w.records[key] as { parked?: number }).parked = Date.now()
  return { p, t, key }
}
type Parked = Awaited<ReturnType<typeof parked>>

/** what a test needs to be there (a lookup that finds nothing is the test's failure, not a null to carry on with) */
const must = <T>(x: T | undefined): T => {
  if (x === undefined) throw new Error('the test expected it to be there')
  return x
}

const startsOf = (w: ReturnType<typeof fresh>, key: string) => w.started.filter((s) => s.key === key).length
const runsOn = (w: ReturnType<typeof fresh>, key: string) => w.engine.runs().filter((r) => r.key === key).length
const delivered = (w: ReturnType<typeof fresh>, key: string) => w.delivered.filter((d) => d.key === key).map((d) => d.text)

/** the task whose agent started again, of those given */
const startedAgain = (w: ReturnType<typeof fresh>, of: Parked[]) => of.filter((x) => startsOf(w, x.key) > 1)

/** a task's agent at work ends its task and its slot frees: the model has room again */
async function ends(w: ReturnType<typeof fresh>, x: Parked) {
  await w.engine.done(x.t.id, 'Nothing to change.')
  w.agentIs(x.key, 'idle')
  w.engine.release()
}

for (const h of KINDS) {
  describe(`${h.kind}: a message to a parked agent whose model is full`, () => {
    test('three parked agents, room for one: one starts, the others wait Queued and count as no run and no slot', async () => {
      const w = fresh()
      const dir = repo()
      const all = [await parked(w, dir, 'park-a', h), await parked(w, dir, 'park-b', h), await parked(w, dir, 'park-c', h)]
      cap(w, `${h.key}=1`)
      // every message arrives in the same tick: the start that goes ahead takes the model's last slot at once
      await Promise.all(all.map((x) => w.engine.tell(x.t.id, `carry on ${x.t.title}`)))
      await until(() => startedAgain(w, all).length === 1)
      const [on] = startedAgain(w, all)
      const waiting = all.filter((x) => x !== on)
      expect(w.engine.statusOf(must(on).t)).toBe('work')
      for (const x of waiting) {
        // it was Working with no agent before: a run of the model's that was never there, refusing the start of the others
        expect(w.engine.statusOf(x.t)).toBe('queued')
        expect(w.engine.subOf(x.t)).toMatch(/^Waiting for a free slot of its model: .+ 1\/1$/)
        expect(startsOf(w, x.key)).toBe(1)
        // nothing written to it is lost
        expect(w.agents.waiting(x.key).map((o) => o.text)).toEqual([`carry on ${x.t.title}`])
        expect(w.engine.view(x.t)).toMatchObject({ status: 'queued', sub: expect.stringContaining('Waiting for a free slot of its model') })
      }
      expect(runsOn(w, h.key)).toBe(1)
      expect(w.engine.working()).toBe(1)
      // its chat says so once, with what holds it
      for (const x of waiting) expect(w.posted.filter((p) => p.key === x.key && p.id.startsWith('room:') && p.card?.text.startsWith('Waiting for a free slot of its model: '))).toHaveLength(1)
    })

    test('they start one by one as runs end, each with what was written to it, in order, and never past the cap', async () => {
      const w = fresh()
      const dir = repo()
      const all = [await parked(w, dir, 'turn-a', h), await parked(w, dir, 'turn-b', h), await parked(w, dir, 'turn-c', h)]
      cap(w, `${h.key}=1`)
      await Promise.all(all.map((x) => w.engine.tell(x.t.id, `first for ${x.t.title}`)))
      // a second and a third message while it waits: the same outbox, behind the first
      await Promise.all(all.map((x) => w.engine.tell(x.t.id, `second for ${x.t.title}`)))
      await until(() => startedAgain(w, all).length === 1)
      const order: Parked[] = [must(startedAgain(w, all)[0])]
      for (let i = 0; i < 2; i++) {
        const now = must(order.at(-1))
        // what went in to the one at work: both messages, in order
        await until(() => delivered(w, now.key).length === 2)
        expect(delivered(w, now.key)).toEqual([`first for ${now.t.title}`, `second for ${now.t.title}`])
        await ends(w, now)
        await until(() => startedAgain(w, all).length === order.length + 1)
        expect(runsOn(w, h.key)).toBe(1)
        order.push(must(startedAgain(w, all).find((x) => !order.includes(x))))
        // the one still waiting stays Queued with its words kept
        const left = all.find((x) => !order.includes(x))
        if (left) {
          expect(w.engine.statusOf(left.t)).toBe('queued')
          expect(w.agents.waiting(left.key)).toHaveLength(2)
        }
      }
      const last = must(order.at(-1))
      await until(() => delivered(w, last.key).length === 2)
      expect(new Set(order).size).toBe(3)
      // each started exactly once more, whatever the order
      for (const x of all) expect(startsOf(w, x.key)).toBe(2)
    })

    test('the wait is found again after a restart: it reads Queued at once, the first pass says what holds it, and it starts once there is room', async () => {
      const w = fresh()
      const dir = repo()
      const all = [await parked(w, dir, 'boot-a', h), await parked(w, dir, 'boot-b', h)]
      cap(w, `${h.key}=1`)
      await Promise.all(all.map((x) => w.engine.tell(x.t.id, `carry on ${x.t.title}`)))
      await until(() => startedAgain(w, all).length === 1)
      const on = must(startedAgain(w, all)[0])
      const waiting = must(all.find((x) => x !== on))
      // a restart: the waits in memory are gone, the words are not (outbox.json), and the agent is still gone
      ;(w.engine as unknown as { roomWaits: Map<string, unknown> }).roomWaits.clear()
      // nothing is starting it: it is no run of the model's, with no refusal remembered
      expect(w.engine.statusOf(waiting.t)).toBe('queued')
      expect(w.engine.subOf(waiting.t)).toBe('Waiting for its agent to start again')
      expect(runsOn(w, h.key)).toBe(1)
      w.engine.wakeWaiting()
      // the pass asks, is refused, and says so: nothing started, nothing past the cap
      expect(w.engine.subOf(waiting.t)).toMatch(/^Waiting for a free slot of its model: /)
      expect(startsOf(w, waiting.key)).toBe(1)
      expect(runsOn(w, h.key)).toBe(1)
      await ends(w, on)
      await until(() => startsOf(w, waiting.key) === 2)
      expect(w.engine.statusOf(waiting.t)).toBe('work')
      await until(() => delivered(w, waiting.key).length === 1)
    })

    test('a parked agent whose model has room starts at once, as it always did, with its message', async () => {
      const w = fresh()
      const dir = repo()
      const a = await parked(w, dir, 'room-a', h)
      cap(w, `${h.key}=2`)
      await w.engine.tell(a.t.id, 'carry on')
      await until(() => startsOf(w, a.key) === 2)
      expect(w.engine.statusOf(a.t)).toBe('work')
      await until(() => delivered(w, a.key).length === 1)
      expect(delivered(w, a.key)).toEqual(['carry on'])
      expect(w.posted.some((p) => p.key === a.key && p.id.startsWith('room:'))).toBe(false)
    })

    test('several starts begun in the same tick never pass the cap: the others are refused before anything is made', async () => {
      const w = fresh()
      const dir = repo()
      const all = [await parked(w, dir, 'race-a', h), await parked(w, dir, 'race-b', h), await parked(w, dir, 'race-c', h)]
      cap(w, `${h.key}=1`)
      // a resume takes the run it goes on at once: the second sees the first's, and so does the third
      const results = await Promise.all(
        all.map((x) =>
          w.engine.resume(x.t.id).then(
            () => 'started',
            (e: Error) => e.message,
          ),
        ),
      )
      expect(results.filter((r) => r === 'started')).toHaveLength(1)
      for (const r of results.filter((r) => r !== 'started')) expect(r).toMatch(/^Not started: .+ is at its limit \(1 of 1 at once\)/)
      expect(all.reduce((n, x) => n + startsOf(w, x.key) - 1, 0)).toBe(1)
      expect(runsOn(w, h.key)).toBe(1)
    })

    test('a refused start is said once; a model that is blocked (0 allowed) is no wait: the task shows the trouble, its words stay', async () => {
      const w = fresh()
      const dir = repo()
      const a = await parked(w, dir, 'blocked-a', h)
      cap(w, `${h.key}=0`)
      await w.engine.tell(a.t.id, 'carry on')
      await until(() => a.t.trouble !== undefined)
      // as a start that went wrong shows: its chat says why, and the task needs you instead of reading Working
      expect(a.t.trouble).toMatch(/couldn't start: Not started: .+ is blocked \(0 allowed\)/)
      expect(w.engine.statusOf(a.t)).toBe('need')
      expect(w.engine.subOf(a.t)).toMatch(/^Went wrong: /)
      expect(w.posted.filter((p) => p.key === a.key && p.id.startsWith('start-failed:'))).toHaveLength(1)
      expect(w.engine.startFailedAt(a.key)).toBeDefined()
      expect(w.agents.waiting(a.key)).toHaveLength(1)
      expect(startsOf(w, a.key)).toBe(1)
      // and nothing starts it again until someone writes to it: not the pass
      w.engine.wakeWaiting()
      expect(startsOf(w, a.key)).toBe(1)
    })

    test('a task waiting for room whose model is then blocked (0 allowed) shows the trouble at the next pass, is not woken again, and your message clears it', async () => {
      const w = fresh()
      const dir = repo()
      const all = [await parked(w, dir, 'block-a', h), await parked(w, dir, 'block-b', h)]
      cap(w, `${h.key}=1`)
      await Promise.all(all.map((x) => w.engine.tell(x.t.id, `carry on ${x.t.title}`)))
      await until(() => startedAgain(w, all).length === 1)
      const waiting = must(all.find((x) => startsOf(w, x.key) === 1))
      await until(() => w.engine.statusOf(waiting.t) === 'queued')
      const waits = (w.engine as unknown as { roomWaits: Map<string, unknown> }).roomWaits
      expect(waits.has(waiting.t.id)).toBe(true)
      // the model is blocked while it waits: the next pass says so, as a start that went wrong, and drops the wait
      cap(w, `${h.key}=0`)
      w.engine.wakeWaiting()
      expect(waiting.t.trouble).toMatch(/couldn't start: Not started: .+ is blocked \(0 allowed\)/)
      expect(w.engine.statusOf(waiting.t)).toBe('need')
      expect(w.engine.subOf(waiting.t)).toMatch(/^Went wrong: /)
      expect(w.posted.filter((p) => p.key === waiting.key && p.id.startsWith('start-failed:'))).toHaveLength(1)
      expect(w.engine.startFailedAt(waiting.key)).toBeDefined()
      expect(waits.has(waiting.t.id)).toBe(false)
      expect(w.agents.waiting(waiting.key)).toHaveLength(1)
      // it is not woken again: no second card, no start, its words stay
      w.engine.wakeWaiting()
      w.engine.release()
      expect(w.posted.filter((p) => p.key === waiting.key && p.id.startsWith('start-failed:'))).toHaveLength(1)
      expect(startsOf(w, waiting.key)).toBe(1)
      expect(w.agents.waiting(waiting.key)).toHaveLength(1)
      // the limit moves and you write to it, as for any start that went wrong: the trouble clears, it starts, the words go in
      cap(w, `${h.key}=2`)
      await w.engine.tell(waiting.t.id, 'from you')
      await until(() => startsOf(w, waiting.key) === 2)
      await until(() => delivered(w, waiting.key).length === 2)
      expect(delivered(w, waiting.key)).toEqual([`carry on ${waiting.t.title}`, 'from you'])
      expect(waiting.t.trouble).toBeUndefined()
      expect(w.engine.startFailedAt(waiting.key)).toBeUndefined()
      expect(w.engine.statusOf(waiting.t)).toBe('work')
    })

    test('a launch that throws is said the same way, whoever sent the message', async () => {
      const w = fresh()
      const dir = repo()
      const a = await parked(w, dir, 'throws-a', h)
      const ensure = w.agents.ensure
      w.agents.ensure = async () => {
        throw new Error('herdr is not answering')
      }
      try {
        // news through the machinery's starter (resume), not a coordinator's tell
        await w.agents.send(a.key, 'news: something moved', { ensure: () => w.engine.resume(a.t.id) })
        await until(() => a.t.trouble !== undefined)
        expect(a.t.trouble).toContain("couldn't start: herdr is not answering")
        expect(w.engine.statusOf(a.t)).toBe('need')
        expect(w.posted.filter((p) => p.key === a.key && p.id.startsWith('start-failed:'))).toHaveLength(1)
        expect(w.agents.waiting(a.key)).toHaveLength(1)
      } finally {
        w.agents.ensure = ensure
      }
    })

    test('whatever sent the message: a coordinator, your own words and the machinery all leave the task waiting for room', async () => {
      const w = fresh()
      const dir = repo()
      const all = [await parked(w, dir, 'who-a', h), await parked(w, dir, 'who-b', h), await parked(w, dir, 'who-c', h), await parked(w, dir, 'who-d', h)]
      cap(w, `${h.key}=1`)
      const [a, b, c, d] = all as [Parked, Parked, Parked, Parked]
      // a takes the only slot, through a coordinator's tell
      await w.engine.tell(a.t.id, 'coordinator says go')
      await until(() => startsOf(w, a.key) === 2)
      // b: your own words, as source.ts sends them with no screen id (resume behind the send); c: the machinery's news
      // through its starter (resume); d: a coordinator's tell
      await w.agents.send(b.key, 'your words', { ensure: () => w.engine.resume(b.t.id) })
      await w.agents.send(c.key, 'news', { ensure: () => w.engine.resume(c.t.id) })
      await w.engine.tell(d.t.id, 'a coordinator again')
      for (const x of [b, c, d]) {
        await until(() => w.engine.statusOf(x.t) === 'queued')
        expect(w.agents.waiting(x.key)).toHaveLength(1)
      }
      expect(runsOn(w, h.key)).toBe(1)
      expect(w.engine.working()).toBe(1)
    })
  })
}

describe('what waits only where it should', () => {
  test('a stopped task is not started by words that waited for it, nor one whose agent stopped by itself', async () => {
    const w = fresh()
    const dir = repo()
    const stopped = await parked(w, dir, 'stop-a', KINDS[0])
    await w.engine.stopTask(stopped.t.id)
    // words that were sent before the stop are still in the outbox: they are no reason to start what you stopped
    w.outbox.push({ key: stopped.key, text: 'news from before', at: Date.now() })
    // an agent that is gone but was never closed by Shepherdr is the revive loop's
    const crashed = await parked(w, dir, 'stop-b', KINDS[1])
    ;(w.records[crashed.key] as { finished?: boolean }).finished = undefined
    w.outbox.push({ key: crashed.key, text: 'news', at: Date.now() })
    w.engine.wakeWaiting()
    await Bun.sleep(30)
    expect(startsOf(w, stopped.key)).toBe(1)
    expect(startsOf(w, crashed.key)).toBe(1)
  })

  test('one start at a time for a task: a message that comes while it starts joins it', async () => {
    const w = fresh()
    const dir = repo()
    const a = await parked(w, dir, 'one-a', KINDS[0])
    const same = [w.engine.resume(a.t.id), w.engine.resume(a.t.id), w.engine.resume(a.t.id)]
    await Promise.all(same)
    expect(startsOf(w, a.key)).toBe(2)
    // the start is over: the next one is a start of its own
    await w.agents.finish(a.key)
    await w.engine.resume(a.t.id, true)
    expect(startsOf(w, a.key)).toBe(3)
  })

  test("what waits for an agent of a task that ended is dropped with it, a live task's and a coordinator's stay", async () => {
    const w = fresh()
    const dir = repo()
    const done = await parked(w, dir, 'drop-a', KINDS[0])
    const live = await parked(w, dir, 'drop-b', KINDS[0])
    const archived = await parked(w, dir, 'drop-c', KINDS[0])
    // herdr is out of reach: nothing starts an agent now, and the pass says nothing of which are gone
    const registry = w.agents as unknown as { reachable?: boolean }
    registry.reachable = false
    w.outbox.push({ key: done.key, text: 'late news', at: Date.now() }, { key: live.key, text: 'for the live one', at: Date.now() }, { key: 'p:test:home', text: 'for a coordinator', at: Date.now() })
    w.outbox.push({ key: archived.key, text: 'for the archived one', at: Date.now() })
    // archiving a task puts its words away
    await w.engine.archive(archived.t.id)
    expect(w.agents.waiting(archived.key)).toEqual([])
    // so does the end of one
    await w.engine.done(done.t.id, 'Nothing to change.')
    expect(w.agents.waiting(done.key)).toEqual([])
    expect(w.agents.waiting(live.key)).toHaveLength(1)
    expect(startsOf(w, live.key)).toBe(1)
    // herdr answers again: the live task's words are its own, they go in (its agent starts again), never dropped
    registry.reachable = true
    w.engine.wakeWaiting()
    await until(() => delivered(w, live.key).includes('for the live one'))
    expect(delivered(w, done.key)).toEqual([])
    expect(delivered(w, archived.key)).toEqual([])
    expect(w.agents.waiting('p:test:home')).toHaveLength(1)
  })

  test('a wait for room is over when what waited is gone: the task ended or was deleted meanwhile, and the next pass forgets it', async () => {
    const w = fresh()
    const dir = repo()
    const all = [await parked(w, dir, 'over-a', KINDS[0]), await parked(w, dir, 'over-b', KINDS[0]), await parked(w, dir, 'over-c', KINDS[0])]
    cap(w, `${KINDS[0].key}=1`)
    await Promise.all(all.map((x) => w.engine.tell(x.t.id, `carry on ${x.t.title}`)))
    await until(() => startedAgain(w, all).length === 1)
    const waits = (w.engine as unknown as { roomWaits: Map<string, unknown> }).roomWaits
    const waiting = all.filter((x) => startsOf(w, x.key) === 1)
    expect(waiting).toHaveLength(2)
    expect([...waits.keys()].sort()).toEqual(waiting.map((x) => x.t.id).sort())
    // one of them ends (its words go with it), the other is deleted from under its wait
    const [over, deleted] = [must(waiting[0]), must(waiting[1])]
    await w.engine.done(over.t.id, 'Nothing to change.')
    w.engine.tasks.splice(w.engine.tasks.indexOf(deleted.t), 1)
    w.engine.wakeWaiting()
    expect(waits.size).toBe(0)
    expect(w.agents.waiting(over.key)).toEqual([])
    expect(startsOf(w, over.key)).toBe(1)
  })
})
