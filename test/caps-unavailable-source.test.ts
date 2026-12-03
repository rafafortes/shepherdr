// A model off its CLI's list of available models is blocked like a model at 0 for the paths of source.ts too: a coordinator's
// first start, a start by hand, a relaunch, its takeover, and the way back of a task or a coordinator that a block put on a
// backup (source.ts coordinator, coordinatorStart, coordinatorBackup, backFromCap). A real LiveSource, its agents' starts
// and status stubbed (no herdr, no CLI run), as caps-coordinator.test.ts has it.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('caps-unavailable')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
process.env.PI_CODING_AGENT_DIR = tmp('caps-unavailable-pi')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { setModels, setScope, SCOPED_CLIS } = await import('../server/live/models.ts')

const src = new LiveSource()
src.settings.set('machine.startEvery', '0', 'machine')
afterAll(() => {
  src.stop()
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
})

const REPO = 'git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init'
const m = (id: string) => ({ id, label: id, efforts: [] as string[] })
const KEPT = 'spark/qwen3'
const LEFT = 'spark/qwen3-other'
const NOT_LISTED = 'is not on the available models list'

let starts: { key: string; kind: string; model?: string }[] = []
let working = new Set<string>()
let idle = new Set<string>()
const realStatus = src.agents.status.bind(src.agents)

beforeEach(() => {
  starts = []
  working = new Set()
  idle = new Set()
  setModels('pi', { models: [m(KEPT), m(LEFT)], efforts: ['off', 'low'] })
  src.engine.installed = () => true
  src.engine.tasks.length = 0
  for (const k of Object.keys(src.agents.records)) delete src.agents.records[k]
  for (const o of src.returns.list()) src.returns.forget(o.role, o.space)
  src.settings.set('backup.watchReturn', 'go back')
  src.settings.set('task.fallback', 'Codex', 'all')
  src.settings.set('coordinator.fallback', 'Codex', 'all')
  src.settings.set('coordinator.agent', 'pi', 'all')
  src.settings.set('coordinator.model', KEPT, 'all')
  src.settings.set('task.agent', 'pi', 'all')
  src.settings.set('models.maxAtOnce', 'off', 'all')
  src.settings.set('models.maxAtOnce', 'off', 'machine')
  src.settings.set('pi.models', 'all', 'all')
  src.settings.set('pi.models', 'all', 'machine')
  src.agents.status = ((k: string) => (working.has(k) ? 'working' : idle.has(k) ? 'idle' : realStatus(k))) as never
  src.agents.ensure = (async (spec: { key: string; kind: string; model?: string }) => {
    starts.push({ key: spec.key, kind: spec.kind, ...(spec.model ? { model: spec.model } : {}) })
    src.agents.records[spec.key] = { key: spec.key, name: spec.key, kind: spec.kind, model: spec.model, logs: [], started: Date.now() } as never
    working.add(spec.key)
    return null
  }) as never
  src.agents.restart = (async (spec: { key: string; kind: string; model?: string }, before?: () => Promise<unknown>) => {
    await before?.()
    starts.push({ key: spec.key, kind: spec.kind, ...(spec.model ? { model: spec.model } : {}) })
    src.agents.records[spec.key] = { key: spec.key, name: spec.key, kind: spec.kind, model: spec.model, logs: [], started: Date.now() } as never
    working.add(spec.key)
    return null
  }) as never
})

async function space(name: string) {
  const dir = tmp('caps-unavailable-repo')
  execSync(REPO, { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, name)
  return { p, id: placeId.space(p.name) }
}
const cards = (key: string) =>
  src.chats
    .chat(key)
    .messages.filter((x) => x.card)
    .map((x) => x.card?.text ?? '')
const startCoordinator = (id: string) => (src as unknown as { coordinator(id: string): Promise<unknown> }).coordinator(id).catch(() => undefined)
/** the models of pi that the list leaves out: LEFT only */
const leave = () => expect(src.settings.set('pi.models', KEPT, 'machine').ok).toBe(true)

describe("a coordinator's start obeys the list of available models", () => {
  test('its primary is off the list: its first start is on its backup, with a card that says why', async () => {
    src.settings.set('coordinator.model', LEFT, 'all')
    leave()
    const { id } = await space('un-first')
    await startCoordinator(id)
    expect(starts.at(-1)).toMatchObject({ key: id, kind: 'codex' })
    expect(cards(id).some((c) => c.startsWith('Started on Codex: ') && c.endsWith(NOT_LISTED))).toBe(true)
  })

  test('every model of its chain off the list: it does not start, and its chat says the list blocks it, never waiting', async () => {
    src.settings.set('coordinator.model', LEFT, 'all')
    src.settings.set('coordinator.fallback', 'off', 'all')
    leave()
    const { id } = await space('un-all')
    const err = await (src as unknown as { coordinator(id: string): Promise<unknown> }).coordinator(id).catch((e: Error) => e)
    expect((err as Error).message).toMatch(/^Not started: every model it may use is not on the available models list: change its agent or the available models in Settings → Models\./)
    expect(starts.some((x) => x.key === id)).toBe(false)
    expect(cards(id).some((c) => c.startsWith('Not started: every model it may use is not on the available models list'))).toBe(true)
    // not a wait for room: nothing will start it until the list changes
    expect((src as unknown as { capWaits: Map<string, unknown> }).capWaits.has(id)).toBe(false)
  })

  test('a start by hand on a model off the list is refused with a card; one on a model the list keeps starts with no card', async () => {
    leave()
    const { id } = await space('un-manual')
    src.agents.records[id] = { key: id, name: 'manual', kind: 'codex', logs: [], started: Date.now() } as never
    const as = (h: { kind: string; model?: string }) => (src as unknown as { coordinator(id: string, o: { as: typeof h }): Promise<unknown> }).coordinator(id, { as: h }).catch((e: Error) => e)
    const err = await as({ kind: 'pi', model: LEFT })
    expect((err as Error).message).toMatch(new RegExp(`^Not started: every model it may use ${NOT_LISTED.replace('is ', 'is ')}`.replace('every model it may use is', 'every model it may use is')))
    expect(starts.some((x) => x.key === id)).toBe(false)
    expect(cards(id).some((c) => c.includes(NOT_LISTED))).toBe(true)
    await as({ kind: 'pi', model: KEPT })
    expect(starts.at(-1)).toMatchObject({ key: id, kind: 'pi' })
  })

  test("a coordinator's takeover skips a backup off the list and takes the next one that is available", async () => {
    leave()
    expect(src.settings.set('codex.models', 'gpt-6.1-sol', 'machine').ok).toBe(true)
    src.settings.set('coordinator.fallbackModel', 'gpt-6-sol', 'all')
    src.settings.set('coordinator.fallback2', 'Claude Code', 'all')
    const { id } = await space('un-take')
    src.agents.records[id] = { key: id, name: 'take', kind: 'pi', model: KEPT, logs: [], started: Date.now() } as never
    await (src as unknown as { coordinatorCantGoOn(key: string, r: unknown): Promise<void> }).coordinatorCantGoOn(id, {
      cut: 'u1',
      tries: 1,
      reason: 'Out of allowance until 5pm',
      words: 'out',
      over: true,
      lasting: true,
    })
    expect(starts.at(-1)).toMatchObject({ key: id, kind: 'claude' })
    expect(src.settings.set('codex.models', 'all', 'machine').ok).toBe(true)
  })
})

describe('the way back obeys the list: a primary off it takes nothing back, and goes back once it is on it', () => {
  let n = 0
  /** a task as its start leaves it: its worktree is there, its agent runs `kind` on `model`, put on a backup by a block */
  function pushTask(project: string, kind: string, model: string | undefined, on?: { step: number; kind: string }) {
    const id = `UNA-${++n}`
    const worktree = tmp('caps-unavailable-wt')
    src.engine.tasks.push({
      id,
      n,
      project: placeId.space(project),
      base: 'main',
      title: id,
      desc: 'Add x.',
      by: 'test',
      created: Date.now(),
      updated: Date.now(),
      told: 'work',
      worktree,
      branch: `work/${n}-x`,
      agent: { kind: 'pi', model: LEFT },
      ...(on ? { onBackup: { ...on, at: Date.now() } } : {}),
    } as never)
    const key = `${id}/Agent`
    src.agents.records[key] = { key, name: id, kind, ...(model ? { model } : {}), cwd: worktree, logs: [], started: Date.now() } as never
    return { t: src.engine.tasks.find((x) => x.id === id), key }
  }

  test('a task on its backup stays there while its primary is off the list, and goes back once the list takes it in', async () => {
    leave()
    const p = await space('un-back')
    const t = pushTask(p.p.name, 'codex', undefined, { step: 1, kind: 'codex' })
    idle.add(t.key)
    await src.watchReturns()
    expect(starts.filter((s) => s.key === t.key)).toHaveLength(0)
    expect(t.t?.onBackup).toBeDefined()
    // the list takes the model in: its primary is open to it again
    expect(src.settings.set('pi.models', 'all', 'machine').ok).toBe(true)
    await src.watchReturns()
    expect(starts.at(-1)).toMatchObject({ key: t.key, kind: 'pi' })
    expect(t.t?.onBackup).toBeUndefined()
  })
})

describe('a change of a list sets a held task going', () => {
  test('a task held because every model is off the list starts when the list takes the model in, with no wait for the next pass', async () => {
    src.settings.set('task.fallback', 'off', 'all')
    leave()
    const dir = tmp('caps-unavailable-held')
    execSync(REPO, { cwd: dir, shell: '/bin/sh' })
    const p = await src.places.add(dir, 'un-held')
    const t = src.engine.add({ project: p.name, title: 'H1', desc: 'Add H1.txt.', by: 'test', agent: { kind: 'pi', model: LEFT } })
    expect(t.held?.why).toBe('blocked')
    const released: number[] = []
    const release = src.engine.release.bind(src.engine)
    src.engine.release = (() => {
      released.push(1)
      return release()
    }) as never
    try {
      expect(await src.act({ type: 'setting', key: 'pi.models', value: 'all', place: placeId.machine() })).toEqual({ ok: true })
      expect(released.length).toBeGreaterThan(0)
    } finally {
      src.engine.release = release
    }
  })
})

describe('a CLI whose list is none offers no model, for the paths of source.ts too', () => {
  const NONE_WORDS = 'on a CLI that offers no model'
  test("a coordinator's first start goes to its backup, and with no backup it is refused with the CLI named, never waiting", async () => {
    expect(src.settings.set('pi.models', 'none', 'machine').ok).toBe(true)
    const { id } = await space('none-first')
    await startCoordinator(id)
    expect(starts.at(-1)).toMatchObject({ key: id, kind: 'codex' })
    expect(cards(id).some((c) => c.startsWith('Started on Codex') && c.endsWith(': pi offers no model (its available models list is none)'))).toBe(true)
    // no backup left (an earlier test of this file may have set a second one)
    src.settings.set('coordinator.fallback', 'off', 'all')
    src.settings.set('coordinator.fallback2', 'off', 'all')
    const { id: alone } = await space('none-alone')
    const err = await (src as unknown as { coordinator(id: string): Promise<unknown> }).coordinator(alone).catch((e: Error) => e)
    expect((err as Error).message).toMatch(new RegExp(`^Not started: every model it may use is ${NONE_WORDS}: change its agent or the available models in Settings → Models\\.`))
    expect(starts.some((x) => x.key === alone)).toBe(false)
    expect((src as unknown as { capWaits: Map<string, unknown> }).capWaits.has(alone)).toBe(false)
  })

  test('a task held because its CLI offers no model is named so in the Queue, apart from one held by a model its list leaves out', async () => {
    src.settings.set('task.fallback', 'off', 'all')
    const dir = tmp('caps-none-held')
    execSync(REPO, { cwd: dir, shell: '/bin/sh' })
    const p = await src.places.add(dir, 'none-held')
    const queue = async () =>
      ((await src.act({ type: 'queue-view' })) as { waiting: { groups: { id: string; title: string; tasks: { id: string }[] }[] } }).waiting.groups.find((g) => g.id === 'blocked')
    // a model its list leaves out: the words it always had
    leave()
    const left = src.engine.add({ project: p.name, title: 'N1', desc: 'Add N1.txt.', by: 'test', agent: { kind: 'pi', model: LEFT } })
    expect(left.held?.why).toBe('blocked')
    expect((await queue())?.title).toBe('Every model not on the available list')
    // the CLI itself offers none: the task of its own default is held for that
    expect(src.settings.set('pi.models', 'none', 'machine').ok).toBe(true)
    const own = src.engine.add({ project: p.name, title: 'N2', desc: 'Add N2.txt.', by: 'test', agent: { kind: 'pi' } })
    expect(own.held?.why).toBe('blocked')
    expect(src.engine.holdLine(own)).toBe(`Blocked: every model it may use is ${NONE_WORDS}`)
    // every held task now waits for the CLI (the first one too: its model is on a CLI that offers none)
    expect((await queue())?.title).toBe('Every model on a CLI that offers no model')
    expect((await queue())?.tasks.map((x) => x.id).sort()).toEqual([left.id, own.id].sort())
  })
})

describe('the advisor whose every model is off the list is not asked', () => {
  test('nothing runs, and the card says it cannot run, naming the list', async () => {
    const dir = tmp('caps-unavailable-advisor')
    execSync(REPO, { cwd: dir, shell: '/bin/sh' })
    const p = await src.places.add(dir, 'un-advisor')
    leave()
    expect(src.settings.set('codex.models', 'gpt-6.1-sol', 'machine').ok).toBe(true)
    for (const [k, v] of [
      ['advisor.agent', 'pi'],
      ['advisor.model', LEFT],
      ['advisor.fallback', 'Codex'],
      ['advisor.fallbackModel', 'gpt-6-sol'],
    ])
      expect(src.settings.set(k, v, { space: p.name }).ok).toBe(true)
    const asked: string[] = []
    const was = src.runAdvisor
    src.runAdvisor = (async (h: { kind: string }) => {
      asked.push(h.kind)
      return { ok: false, out: 'nothing' }
    }) as never
    try {
      const chat = placeId.space(p.name)
      src.chats.post(chat, { id: 'un:q1', question: { id: 'un:q1', title: 'Which store?', kind: 'Form', choices: [{ label: 'SQLite' }, { label: 'Postgres' }], to: chat } } as never)
      expect(await src.advise(chat, 'un:q1')).toEqual({ ok: true })
      expect(asked).toEqual([])
      expect(src.advices.get(chat, 'un:q1')?.state).toBe('waiting')
      expect(cards(chat).at(-1)).toBe('The advisor cannot run: every model it may use is not on the available models list: change its agent or the available models in Settings → Models.')
    } finally {
      src.runAdvisor = was
      expect(src.settings.set('codex.models', 'all', 'machine').ok).toBe(true)
    }
  })
})
