// The way back after an outage, per chain: a task whose priority has a chain of its own (Settings → Models by priority) has
// a primary of its own, so its outage is its own (return.ts keeps one per role, space and priority), is asked about its own
// primary, and takes back only the tasks of that priority; a priority that follows Normal reads Normal's outage. A real
// LiveSource, its agents' starts stubbed at the one place they start (no herdr here), and the probe stubbed at the one
// place it asks, as return.test.ts has it.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('return-priority')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { FIRST_WAIT, keyOf } = await import('../server/live/return.ts')

const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
afterAll(() => src.stop())

const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const WHY = 'out of allowance until 5pm'

/** the harnesses a probe asked, and what a restart started */
const asked: string[] = []
let started: { key: string; kind: string; model?: string; first?: string }[] = []
let busy = new Set<string>()
const realStatus = src.agents.status.bind(src.agents)

beforeEach(() => {
  asked.length = 0
  started = []
  busy = new Set()
  for (const o of src.returns.list()) src.returns.forget(o.role, o.space, o.level)
  src.engine.tasks.length = 0
  for (const k of Object.keys(src.agents.records)) delete src.agents.records[k]
  const runOuts = (src.usage as unknown as { data: { runOuts: unknown[] } }).data.runOuts
  runOuts.length = 0
  for (const k of ['task.critical.agent', 'task.critical.model', 'task.critical.effort', 'task.critical.fallback', 'task.agent', 'task.fallback']) src.settings.set(k, null, 'all')
  src.engine.installed = () => true
  src.alert = (() => undefined) as never
  src.returns.probe = async (h: { kind: string; model?: string }) => {
    asked.push(`${h.kind}${h.model ? ` ${h.model}` : ''}`)
    return { ok: true, said: 'ok' }
  }
  src.agents.status = ((k: string) => (busy.has(k) ? 'working' : 'idle')) as never
  src.agents.restart = (async (spec: { key: string; kind: string; model?: string }, before?: () => Promise<unknown>) => {
    started.push({ key: spec.key, kind: spec.kind, model: spec.model, first: (await before?.()) as string | undefined })
    const r = src.agents.records[spec.key]
    if (r) Object.assign(r, { kind: spec.kind, model: spec.model })
    return null
  }) as never
  src.agents.ensure = (async () => null) as never
  src.settings.set('backup.watchReturn', 'go back')
})

afterAll(() => {
  src.agents.status = realStatus
})

/** a space, and the one thing every test sets: critical's chain is pi with Codex as its backup (Normal's backup is Codex too,
 *  so a critical task on the backup looks like a normal one to a reader of Normal's chain alone) */
async function space(name: string) {
  const dir = tmp('return-priority-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  expect(src.settings.set('task.critical.agent', 'pi', 'machine').ok).toBe(true)
  expect(src.settings.set('task.critical.fallback', 'codex', 'machine').ok).toBe(true)
  return { p, name: p.name }
}

let n = 0
/** a task of that space as its start leaves it, running `on`; after a takeover on a backup that took over from `from` */
function task(project: string, on: string, o: { level?: 'high' | 'critical'; from?: string; chosen?: boolean } = {}) {
  const id = `RPR-${++n}`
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
    worktree: tmp('return-priority-wt'),
    branch: 'main',
    ...(o.level ? { priorityLevel: o.level } : {}),
    ...(o.from ? { tookOver: { from: o.from, to: on, why: WHY, at: Date.now() } } : {}),
  } as never)
  const key = `${id}/Agent`
  src.agents.records[key] = { key, name: id, kind: on, cwd: tmp('return-priority-agent'), workspace: project, logs: [], started: Date.now() } as never
  const t = src.engine.tasks.find((x) => x.id === id)
  if (!t) throw new Error('the task was just added')
  return { t, id, key }
}

const old = () => Date.now() - FIRST_WAIT * 2
const later = () => Date.now() + 2 * 3_600_000
const noteFor = (project: string, o: { level?: 'critical'; primary: string; to: string }, also: { allOut?: boolean } = {}) =>
  src.returns.note({ role: 'task', space: project, primary: { kind: o.primary }, to: { kind: o.to }, why: WHY, at: old(), ...(o.level ? { level: o.level } : {}) }, also)

describe('an outage is the chain of the tasks it is about', () => {
  test('a keyed outage per chain: a priority’s is its own, Normal’s keeps the key it always had', () => {
    expect(keyOf('task', 'a')).toBe('task:a')
    expect(keyOf('task', 'a', 'critical')).toBe('task:a#critical')
    noteFor('a', { primary: 'claude', to: 'codex' })
    noteFor('a', { level: 'critical', primary: 'pi', to: 'codex' })
    expect(src.returns.get('task', 'a')).toMatchObject({ primary: { kind: 'claude' } })
    expect(src.returns.get('task', 'a', 'critical')).toMatchObject({ primary: { kind: 'pi' }, level: 'critical' })
    // each is answered, counted and forgotten on its own
    src.returns.ok('task', 'a', Date.now(), false, 'critical')
    expect(src.returns.get('task', 'a', 'critical')?.ok).toBeDefined()
    expect(src.returns.get('task', 'a')?.ok).toBeUndefined()
    src.returns.forget('task', 'a', 'critical')
    expect(src.returns.get('task', 'a', 'critical')).toBeUndefined()
    expect(src.returns.get('task', 'a')).toBeDefined()
  })

  test('a backup that takes a critical task over is noted for critical’s primary; a high task that follows Normal is noted for Normal’s', async () => {
    const s = await space('rp-note')
    const crit = task(s.name, 'pi', { level: 'critical' })
    const high = task(s.name, 'claude', { level: 'high' })
    const own = task(s.name, 'claude', { level: 'critical', chosen: true })
    const noteTookOver = src.engine.noteTookOver
    if (!noteTookOver) throw new Error('the source sets the hook')
    noteTookOver(crit.t, { kind: 'pi' }, { kind: 'codex' }, WHY)
    noteTookOver(high.t, { kind: 'claude' }, { kind: 'codex' }, WHY)
    expect(src.returns.get('task', s.name, 'critical')).toMatchObject({ level: 'critical', primary: { kind: 'pi' }, to: { kind: 'codex' } })
    expect(src.returns.get('task', s.name)).toMatchObject({ primary: { kind: 'claude' }, to: { kind: 'codex' } })
    expect(src.returns.get('task', s.name)).not.toHaveProperty('level')
    // an agent of its own that was not on its priority's primary is no primary coming back
    src.returns.forget('task', s.name, 'critical')
    noteTookOver(own.t, { kind: 'claude' }, { kind: 'codex' }, WHY)
    expect(src.returns.get('task', s.name, 'critical')).toBeUndefined()
  })

  test('a task cut off for good on its priority’s primary is kept for that primary, and a second cut-off counts on the same outage', async () => {
    const s = await space('rp-stuck')
    const crit = task(s.name, 'pi', { level: 'critical' })
    const noteStuck = src.engine.noteStuck
    if (!noteStuck) throw new Error('the source sets the hook')
    noteStuck(crit.t, { kind: 'pi' }, WHY)
    const first = src.returns.get('task', s.name, 'critical')
    // its backup (Codex) is left: not every model of its chain ran out
    expect(first).toMatchObject({ level: 'critical', primary: { kind: 'pi' } })
    expect(first).not.toHaveProperty('allOut')
    expect(src.returns.get('task', s.name)).toBeUndefined()
    // another cut-off of the same primary: the outage stays one, its schedule kept
    noteStuck(crit.t, { kind: 'pi' }, WHY)
    expect(src.returns.list().filter((o) => o.role === 'task')).toHaveLength(1)
    // an effort changed meanwhile retargets it: the outage stays on the same model
    expect(src.settings.set('task.critical.effort', 'low', 'machine').ok).toBe(true)
    noteStuck(crit.t, { kind: 'pi', effort: 'low' }, WHY)
    expect(src.returns.get('task', s.name, 'critical')?.primary).toMatchObject({ kind: 'pi', effort: 'low' })
    // a cut-off on its last backup: every model of its chain ran out, on the same outage
    noteStuck(crit.t, { kind: 'codex' }, WHY)
    expect(src.returns.list().filter((o) => o.role === 'task')).toHaveLength(1)
    expect(src.returns.get('task', s.name, 'critical')?.allOut).toBe(true)
    // a harness that is neither its priority’s primary nor one of its backups is no one's to bring back
    src.returns.forget('task', s.name, 'critical')
    noteStuck(crit.t, { kind: 'claude' }, WHY)
    expect(src.returns.list()).toEqual([])
  })

  test('a cut-off or a takeover kept before outages were, is taken in on its own chain: its priority’s outage', async () => {
    const s = await space('rp-adopt')
    expect(src.settings.set('backup.watchReturn', 'tell me').ok).toBe(true)
    task(s.name, 'codex', { level: 'critical', from: 'pi' })
    await src.watchReturns(later())
    expect(src.returns.get('task', s.name, 'critical')).toMatchObject({ level: 'critical', primary: { kind: 'pi' }, to: { kind: 'codex' } })
    // the primary Normal names (Claude Code) is no part of it: Normal has no outage
    expect(src.returns.get('task', s.name)).toBeUndefined()
    expect(asked).toEqual(['pi'])
  })
})

describe('going back, each chain to its own primary', () => {
  test('the critical outage asks pi and takes the critical task back to it; the normal outage asks Claude Code and takes the normal one back to it', async () => {
    const s = await space('rp-back')
    // both on Codex: the backup of Normal's chain and of critical's
    const crit = task(s.name, 'codex', { level: 'critical', from: 'pi' })
    const plain = task(s.name, 'codex', { from: 'claude' })
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    noteFor(s.name, { primary: 'claude', to: 'codex' })
    await src.watchReturns(later())
    expect(asked.sort()).toEqual(['claude', 'pi'])
    // each went to its own primary: the critical one never to Normal's, the normal one never to critical's
    expect(started.map((x) => [x.key, x.kind]).sort()).toEqual(
      [
        [crit.key, 'pi'],
        [plain.key, 'claude'],
      ].sort(),
    )
    expect(src.returns.get('task', s.name, 'critical')).toMatchObject({ back: expect.any(Number) })
    expect(src.returns.get('task', s.name)).toMatchObject({ back: expect.any(Number) })
    // the backup's one go is given back to each
    expect([crit.t.tookOver, plain.t.tookOver]).toEqual([undefined, undefined])
  })

  test('only the critical outage open: a normal task on the same backup is not its to take back', async () => {
    const s = await space('rp-only')
    const crit = task(s.name, 'codex', { level: 'critical', from: 'pi' })
    const plain = task(s.name, 'codex')
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    await src.watchReturns(later())
    expect(started.map((x) => x.key)).toEqual([crit.key])
    expect(started.map((x) => x.kind)).toEqual(['pi'])
    expect(src.agents.records[plain.key]?.kind).toBe('codex')
  })

  test('a high task that follows Normal goes back with Normal’s outage, to Normal’s primary', async () => {
    const s = await space('rp-follow')
    const high = task(s.name, 'codex', { level: 'high', from: 'claude' })
    noteFor(s.name, { primary: 'claude', to: 'codex' })
    await src.watchReturns(later())
    expect(started.map((x) => [x.key, x.kind])).toEqual([[high.key, 'claude']])
  })

  test('told, the cards name each chain’s own primary and nothing switches', async () => {
    const s = await space('rp-told')
    expect(src.settings.set('backup.watchReturn', 'tell me').ok).toBe(true)
    const crit = task(s.name, 'codex', { level: 'critical', from: 'pi' })
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    await src.watchReturns(later())
    expect(started).toEqual([])
    const text = src.chats
      .chat(crit.key)
      .messages.filter((m) => m.card)
      .map((m) => m.card?.text)
      .join('\n')
    expect(text).toContain('The primary model answers again: pi')
  })

  test('a restart by hand and the hint of the chat read the priority’s chain: a critical task’s primary is pi', async () => {
    const s = await space('rp-restart')
    const crit = task(s.name, 'codex', { level: 'critical', from: 'pi' })
    const plain = task(s.name, 'codex', { from: 'claude' })
    const restartable = (src as unknown as { restartable(key: string): { want: { kind: string }; level?: string } }).restartable.bind(src)
    expect(restartable(crit.key)).toMatchObject({ want: { kind: 'pi' }, level: 'critical' })
    expect(restartable(plain.key).want.kind).toBe('claude')
    expect(restartable(plain.key).level).toBeUndefined()
    // a restart that saves what it runs on as Settings writes the priority's own keys, not Normal's
    await (src as unknown as { restart(key: string, to: object, save: boolean): Promise<unknown> }).restart(crit.key, { kind: 'pi', model: 'spark/qwen3', effort: 'low' }, true)
    expect([src.settings.get('task.critical.model', s.name), src.settings.get('task.critical.effort', s.name)]).toEqual(['spark/qwen3', 'low'])
    expect(src.settings.get('task.model', s.name)).toBe('default')
  })
})

describe('a start that waits, and a start the caps put on a backup', () => {
  test('every model of critical’s chain ran out: a new critical task waits for the primary, a normal one does not', async () => {
    const s = await space('rp-models')
    const crit = task(s.name, 'pi', { level: 'critical' })
    const plain = task(s.name, 'claude')
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' }, { allOut: true })
    const startsWait = (src as unknown as { startsWait(t: unknown): unknown }).startsWait.bind(src)
    expect(startsWait(crit.t)).toBe('models')
    expect(startsWait(plain.t)).toBeUndefined()
    // and the other way: Normal’s chain ran out, the critical task is not held for it
    src.returns.forget('task', s.name, 'critical')
    noteFor(s.name, { primary: 'claude', to: 'codex' }, { allOut: true })
    expect(startsWait(plain.t)).toBe('models')
    expect(startsWait(crit.t)).toBeUndefined()
  })

  test('an outage of a priority whose chain is gone (Same as Normal again) is forgotten, with its tasks Normal’s', async () => {
    const s = await space('rp-gone')
    task(s.name, 'codex', { level: 'critical', from: 'pi' })
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    expect(src.returns.get('task', s.name, 'critical')).toBeDefined()
    const r = await src.cli(['set', 'task.critical.agent', 'same as normal', '--machine'], {})
    expect(r.code).toBe(0)
    expect(src.returns.get('task', s.name, 'critical')).toBeUndefined()
    // a primary that is another model is a new count: the old outage is forgotten
    expect(src.settings.set('task.critical.agent', 'pi', 'machine').ok).toBe(true)
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    expect((await src.cli(['set', 'task.critical.agent', 'opencode', '--machine'], {})).code).toBe(0)
    expect(src.returns.get('task', s.name, 'critical')).toBeUndefined()
    // only its effort moved: it stays, on the model it remembers
    expect(src.settings.set('task.critical.agent', 'pi', 'machine').ok).toBe(true)
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    expect((await src.cli(['set', 'task.critical.effort', 'low', '--machine'], {})).code).toBe(0)
    expect(src.returns.get('task', s.name, 'critical')?.primary).toMatchObject({ kind: 'pi', effort: 'low' })
  })

  test('a provider that is out because of a priority’s outage holds new starts off it, as Normal’s does', async () => {
    const s = await space('rp-out')
    noteFor(s.name, { level: 'critical', primary: 'pi', to: 'codex' })
    expect(src.engine.outNow?.('pi')).toBeDefined()
    expect(src.engine.outNow?.('claude')).toBeUndefined()
    // once its chain is gone the outage says nothing of the provider
    expect(src.settings.set('task.critical.model', 'spark/other', 'machine').ok).toBe(true)
    expect(src.engine.outNow?.('pi')).toBeUndefined()
  })

  test('a start the caps put on a backup goes back to the priority’s primary, not Normal’s', async () => {
    const s = await space('rp-cap')
    const crit = task(s.name, 'codex', { level: 'critical' })
    Object.assign(crit.t, { onBackup: { step: 1, kind: 'codex', at: Date.now() } })
    await src.watchReturns(later())
    expect(started.map((x) => [x.key, x.kind])).toEqual([[crit.key, 'pi']])
    // a normal task in the same state goes to Normal's
    const plain = task(s.name, 'codex')
    Object.assign(plain.t, { onBackup: { step: 1, kind: 'codex', at: Date.now() } })
    started = []
    await src.watchReturns(later())
    expect(started.map((x) => [x.key, x.kind])).toEqual([[plain.key, 'claude']])
  })
})
