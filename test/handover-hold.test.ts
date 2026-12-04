// biome-ignore-all lint/style/noNonNullAssertion: the lookups were checked just above
// After an error that passes by itself handed an agent over (retry.ts, engine.ts cantGoOn, source.ts coordinatorCantGoOn),
// the model it left is held out for 15 minutes: for every new start and every way back on the machine, whichever space or
// role asks, and by its own key, so a backup of the same provider still takes over. It is no outage and no run-out of the
// provider's allowance; the way back asks the primary as it always does once the hold is over. A real LiveSource, its
// agents' starts stubbed at the one place they start (no herdr here) and the probe stubbed at the one place it asks.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { cutter } from './ending-cut.ts'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('handover-hold')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { readerFor } = await import('../server/live/readers/index.ts')
const { keyOf } = await import('../server/live/models-summary.ts')
const { HOLD, WAITS } = await import('../server/live/retry.ts')

const MIN = 60_000
const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
afterAll(() => src.stop())
const cutOf = cutter(readerFor)

const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const OPUS = 'claude-opus-5-5'
const SONNET = 'claude-sonnet-5-5'
/** the model the primary runs on, and one of the same provider that is not held with it */
const PRIMARY = keyOf('claude', OPUS)
const SIBLING = keyOf('claude', SONNET)

/** a probe ran: which harness it asked (nothing is asked of a real CLI here) */
const asked: string[] = []
/** the source's own outNow, which chainOptions reads for every new start */
const out = (key: string) => (src as unknown as { outNow(k: string): { until?: string; model?: true } | undefined }).outNow(key)
/** which harness a new task of that space starts on first, under the holds as they are now */
const startsOn = (space: string, ...chain: { kind: string; model?: string }[]) => {
  const c = src.engine.decide(space, src.engine.chainOptions(chain.map((h) => ({ h }))))
  return 'harness' in c ? c.harness.h.kind + (c.harness.h.model ? `/${c.harness.h.model}` : '') : 'wait'
}

beforeEach(() => {
  asked.length = 0
  for (const o of src.returns.list()) src.returns.forget(o.role, o.space)
  ;(src.returns as unknown as { holds: Record<string, number> }).holds = {}
  src.engine.tasks.length = 0
  for (const k of Object.keys(src.agents.records)) delete src.agents.records[k]
  ;(src.usage as unknown as { data: { runOuts: unknown[] } }).data.runOuts.length = 0
  src.engine.installed = () => true
  src.alert = (() => undefined) as never
  src.returns.probe = async (h: { kind: string; model?: string }) => {
    asked.push(`${h.kind}${h.model ? ` ${h.model}` : ''}`)
    return { ok: true, said: 'ok' }
  }
  src.settings.set('backup.watchReturn', 'tell me')
})

/** a space of its own, with the agents' starts stubbed: what a backup would have started, and nothing in herdr */
async function space(name: string) {
  const dir = tmp('handover-hold-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  const before = src.agents.ensure
  const restart = src.agents.restart
  src.agents.ensure = (async () => null) as never
  src.agents.restart = (async () => null) as never
  expect(src.settings.set('task.fallback', 'codex', { space: p.name }).ok).toBe(true)
  expect(src.settings.set('coordinator.fallback', 'codex', { space: p.name }).ok).toBe(true)
  const done = () => {
    src.agents.ensure = before
    src.agents.restart = restart
    for (const k of ['task.fallback', 'coordinator.fallback']) src.settings.set(k, null, { space: p.name })
  }
  return { p, key: placeId.space(p.name), done }
}

let n = 0
/** a task of that space as its start leaves it: its worktree, and its agent running on Claude Code's Opus */
function task(project: string) {
  const id = `HLD-${++n}`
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
    worktree: tmp('handover-hold-wt'),
    branch: 'main',
  } as never)
  const key = `${id}/Agent`
  src.agents.records[key] = { key, name: id, kind: 'claude', model: OPUS, cwd: tmp('handover-hold-wt'), workspace: project, logs: [], started: Date.now() } as never
  return { t: src.engine.tasks.find((x) => x.id === id)!, id, key }
}

/** the agent runs on Claude Code's Opus and has been cut off, twice in ten minutes, by an error that passes by itself */
function cutTwice(key: string, sample = 'claude-rate-limit-made', t0 = Date.now()) {
  src.retries.seen(key, cutOf(sample, 1), t0)
  src.retries.seen(key, cutOf(sample, 2), t0 + 10 * MIN)
  return t0 + 10 * MIN
}
const until = async (f: () => boolean) => {
  for (const t0 = Date.now(); !f(); await Bun.sleep(5)) if (Date.now() - t0 > 8000) throw new Error('timed out')
}
/** the backup took it over and the hold of the model it left is kept (it comes just after the takeover's mark) */
const handedOver = (t: { tookOver?: unknown }) => until(() => t.tookOver !== undefined && src.returns.heldUntil(PRIMARY, Date.now() + 11 * MIN) !== undefined)

describe('a task handed over for an error that passes by itself', () => {
  test('the first cut is one wait; the second hands it over, and holds only the model it left, for 15 minutes', async () => {
    const s = await space('hold-task')
    try {
      const a = task(s.p.name)
      const t0 = Date.now()
      src.retries.seen(a.key, cutOf('claude-rate-limit-made', 1), t0)
      expect(src.retries.get(a.key)).toMatchObject({ tries: 1, due: t0 + WAITS[0] })
      expect(a.t.tookOver).toBeUndefined()
      expect(out(PRIMARY)).toBeUndefined()
      const at = t0 + 10 * MIN
      src.retries.seen(a.key, cutOf('claude-rate-limit-made', 2), at)
      await until(() => a.t.tookOver !== undefined && src.returns.heldUntil(PRIMARY, at) !== undefined)
      expect(a.t.tookOver).toMatchObject({ from: 'claude', to: 'codex', why: 'rate limited twice in 30 min' })
      expect(src.returns.heldUntil(PRIMARY, at)).toBe(at + HOLD)
      // held by its own model key: a sibling of the same provider is not, and neither is the backup
      expect(out(PRIMARY)).toMatchObject({ model: true, until: expect.any(String) })
      expect(out(SIBLING)).toBeUndefined()
      expect(out(keyOf('codex'))).toBeUndefined()
    } finally {
      s.done()
    }
  })

  test('it is no outage and no run-out of the provider: nothing is kept for the way back, and the provider stays free', async () => {
    const s = await space('hold-no-outage')
    try {
      const a = task(s.p.name)
      cutTwice(a.key)
      await handedOver(a.t)
      expect(src.returns.list()).toEqual([])
      expect((src.usage as unknown as { data: { runOuts: unknown[] } }).data.runOuts).toEqual([])
    } finally {
      s.done()
    }
  })

  test('every space and every role skips it while it is held, and starts on the sibling of its provider', async () => {
    const s = await space('hold-spaces-a')
    const other = await space('hold-spaces-b')
    try {
      const a = task(s.p.name)
      // before: a new task of either space starts on the primary
      expect(startsOn(other.p.name, { kind: 'claude', model: OPUS }, { kind: 'codex' })).toBe(`claude/${OPUS}`)
      cutTwice(a.key)
      await handedOver(a.t)
      // after: the same chain, in another space, goes to its next entry; the sibling model of the provider is still free
      expect(startsOn(other.p.name, { kind: 'claude', model: OPUS }, { kind: 'codex' })).toBe('codex')
      expect(startsOn(s.p.name, { kind: 'claude', model: OPUS }, { kind: 'codex' })).toBe('codex')
      expect(startsOn(other.p.name, { kind: 'claude', model: OPUS }, { kind: 'claude', model: SONNET }, { kind: 'codex' })).toBe(`claude/${SONNET}`)
      // a chain that has nothing else waits, and its wait names the model, not the provider
      const only = src.engine.decide(other.p.name, src.engine.chainOptions([{ h: { kind: 'claude', model: OPUS } }]))
      expect('wait' in only && only.wait.some((b) => b.why === 'out')).toBe(true)
    } finally {
      other.done()
      s.done()
    }
  })

  test('the way back asks nothing of it while it is held; once it is over the takeover is an outage like any, asked as today', async () => {
    const s = await space('hold-way-back')
    try {
      const a = task(s.p.name)
      const at = cutTwice(a.key)
      await until(() => a.t.tookOver !== undefined && src.returns.heldUntil(PRIMARY, at) !== undefined)
      // the backup is up: Settings still name Claude Code's Opus for tasks
      src.agents.records[a.key] = { ...src.agents.records[a.key]!, kind: 'codex', model: undefined } as never
      expect(src.settings.set('task.agent', 'Claude Code', { space: s.p.name }).ok).toBe(true)
      expect(src.settings.set('task.model', OPUS, { space: s.p.name }).ok).toBe(true)
      // during the hold: not adopted, not probed
      await src.watchReturns(at + 5 * MIN)
      expect(src.returns.list()).toEqual([])
      expect(asked).toEqual([])
      // after it: its takeover is an outage, its primary asked as the way back always does
      await src.watchReturns(at + HOLD + MIN)
      expect(src.returns.get('task', s.p.name)).toMatchObject({ primary: { kind: 'claude', model: OPUS }, to: { kind: 'codex' } })
      await src.watchReturns(at + HOLD + 3 * 3_600_000)
      expect(asked.length).toBeGreaterThan(0)
      for (const k of ['task.agent', 'task.model']) src.settings.set(k, null, { space: s.p.name })
    } finally {
      s.done()
    }
  })

  test('a model that ran out of allowance is no hold: its provider is out, as before', async () => {
    const s = await space('hold-allowance')
    try {
      // Settings name Claude Code's Opus for its tasks: it is what the outage is kept for
      expect(src.settings.set('task.agent', 'Claude Code', { space: s.p.name }).ok).toBe(true)
      expect(src.settings.set('task.model', OPUS, { space: s.p.name }).ok).toBe(true)
      const a = task(s.p.name)
      src.retries.seen(a.key, cutOf('claude-rate-limit-made', 1), Date.now())
      src.retries.clear(a.key)
      // an allowance error is over at once and lasting, whatever came before: no hold of the model, an outage of its provider
      src.retries.seen(a.key, { id: 'allowance-1', at: Date.now(), text: 'You have hit your usage limit: resets 5pm' })
      await until(() => a.t.tookOver !== undefined && src.returns.get('task', s.p.name) !== undefined)
      expect(src.returns.heldUntil(PRIMARY)).toBeUndefined()
      for (const k of ['task.agent', 'task.model']) src.settings.set(k, null, { space: s.p.name })
    } finally {
      s.done()
    }
  })

  test('no backup that can take it over: the old schedule, and nothing is held', async () => {
    const s = await space('hold-nobackup')
    try {
      expect(src.settings.set('task.fallback', 'off', { space: s.p.name }).ok).toBe(true)
      const a = task(s.p.name)
      const t0 = Date.now()
      src.retries.seen(a.key, cutOf('claude-rate-limit-made', 1), t0)
      src.retries.seen(a.key, cutOf('claude-rate-limit-made', 2), t0 + 10 * MIN)
      expect(src.retries.get(a.key)).toMatchObject({ tries: 2, due: t0 + 10 * MIN + WAITS[1] })
      await Bun.sleep(30)
      expect(a.t.tookOver).toBeUndefined()
      expect(src.returns.heldUntil(PRIMARY)).toBeUndefined()
    } finally {
      s.done()
    }
  })
})

describe('a coordinator handed over for an error that passes by itself', () => {
  /** a space's coordinator, as its start leaves it: running on Claude Code's Opus */
  function coordinator(key: string) {
    src.agents.records[key] = { key, name: 'shep', kind: 'claude', model: OPUS, cwd: tmp('handover-hold-coord'), logs: [], started: Date.now() } as never
  }

  test('the second cut in 30 minutes hands it over to its backup and holds the model it left, the same as a task', async () => {
    const s = await space('hold-coordinator')
    try {
      coordinator(s.key)
      const t0 = Date.now()
      src.retries.seen(s.key, cutOf('claude-rate-limit-made', 1), t0)
      expect(src.retries.get(s.key)).toMatchObject({ tries: 1, due: t0 + WAITS[0] })
      expect(src.agents.tookOver(s.key)).toBeUndefined()
      const at = t0 + 10 * MIN
      src.retries.seen(s.key, cutOf('claude-rate-limit-made', 2), at)
      await until(() => src.agents.tookOver(s.key) !== undefined && src.returns.heldUntil(PRIMARY, at) !== undefined)
      expect(src.agents.tookOver(s.key)).toMatchObject({ from: 'claude', to: 'codex', why: 'rate limited twice in 30 min' })
      expect(src.returns.heldUntil(PRIMARY, at)).toBe(at + HOLD)
      expect(src.returns.list()).toEqual([])
      expect(out(SIBLING)).toBeUndefined()
    } finally {
      s.done()
    }
  })

  test('with no backup that can take it over it waits 1, 2, 4 and 8 minutes as before', async () => {
    const s = await space('hold-coordinator-none')
    try {
      expect(src.settings.set('coordinator.fallback', 'off', { space: s.p.name }).ok).toBe(true)
      coordinator(s.key)
      const t0 = Date.now()
      src.retries.seen(s.key, cutOf('claude-rate-limit-made', 1), t0)
      src.retries.seen(s.key, cutOf('claude-rate-limit-made', 2), t0 + 10 * MIN)
      expect(src.retries.get(s.key)).toMatchObject({ tries: 2, due: t0 + 10 * MIN + WAITS[1] })
      expect(src.agents.tookOver(s.key)).toBeUndefined()
      expect(src.returns.heldUntil(PRIMARY)).toBeUndefined()
    } finally {
      s.done()
    }
  })
})

describe('the hold of a model (return.ts Returns.hold)', () => {
  test('it lasts until its time, a later hold only lengthens it, a past one is no hold, and it is kept across a restart', () => {
    const now = Date.now()
    src.returns.hold(PRIMARY, now + 10 * MIN, now)
    expect(src.returns.heldUntil(PRIMARY, now)).toBe(now + 10 * MIN)
    // shorter: the longer one stays; longer: it extends
    src.returns.hold(PRIMARY, now + 5 * MIN, now)
    expect(src.returns.heldUntil(PRIMARY, now)).toBe(now + 10 * MIN)
    src.returns.hold(PRIMARY, now + 20 * MIN, now)
    expect(src.returns.heldUntil(PRIMARY, now)).toBe(now + 20 * MIN)
    // over: nothing is held any more, and an old hold in the store is swept by the next one
    expect(src.returns.heldUntil(PRIMARY, now + 21 * MIN)).toBeUndefined()
    src.returns.hold(SIBLING, now - MIN, now)
    expect(src.returns.heldUntil(SIBLING, now - 2 * MIN)).toBeUndefined()
    src.returns.hold(keyOf('codex'), now + 30 * MIN, now + 25 * MIN)
    expect(src.returns.heldUntil(PRIMARY, now)).toBeUndefined()
    // kept in holds.json: a new Returns reads it back
    return import('../server/live/return.ts').then(({ Returns }) => {
      expect(new Returns().heldUntil(keyOf('codex'), now + 26 * MIN)).toBe(now + 30 * MIN)
    })
  })
})
