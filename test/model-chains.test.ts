// The two writes of Settings → Models that reach more than one level or slot (server/live/model-chains.ts): "Make this the
// default" (a chain written at Everywhere, the levels that repeat it reset) and "Replace a model…" (every slot that sets a
// model takes another, at its own level). Each is one atomic write, with a preview that is the same computation.
import { afterEach, describe, expect, test } from 'bun:test'
import { chainDefault, namedModels, replaceModel, type ChainSite, type Move } from '../server/live/model-chains.ts'
import { setModels } from '../server/live/models.ts'
import { type Chain, Settings } from '../server/live/settings.ts'

const HOST = 'box'
const SPACES = ['a', 'b', 'c', 'd', 'e'].map((key) => ({ key, name: key }))
const fresh = (seed: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seed })
const site = (settings: Settings, spaces = SPACES): ChainSite => ({ settings, machine: { host: HOST, name: 'box' }, spaces })
const chain = (s: Settings, role: Chain, space?: string) => s.chainAt(role, space ? { space } : 'all')
/** the keys a plan wrote, as the level each went to */
const places = (moves: Move[]) => moves.map((m) => (typeof m.level === 'string' ? m.level : m.level.space))

/** the chain the operator's host repeats in four spaces: Claude Code on Opus, then Codex, then pi */
const SAME = {
  'task.agent': 'Claude Code',
  'task.model': 'claude-opus-5-5',
  'task.effort': 'high',
  'task.fallback': 'Codex',
  'backup.model': 'gpt-6-sol',
  'task.fallback2': 'pi',
}

afterEach(() => setModels('pi', undefined))

describe('Make this the default: the chain goes to Everywhere and the levels that repeat it follow it again', () => {
  const repeated = () => fresh({ spaces: { a: { ...SAME }, b: { ...SAME }, c: { ...SAME }, d: { ...SAME }, e: { ...SAME, 'task.model': 'claude-sonnet-5-5' } } })

  test('four identical spaces are reset, the one that differs keeps its own, and this machine, which sets nothing, reads the new chain', () => {
    const s = repeated()
    const before = Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((k) => [k, chain(s, 'task', k)]))
    const r = chainDefault(site(s), 'task', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    expect(r.plan).toMatchObject({
      role: 'task',
      title: 'Tasks',
      from: 'a',
      chain: ['Claude Code · Opus 5.5 · high', 'Codex · GPT-6-Sol', 'pi'],
      follow: [{ name: 'a' }, { name: 'b' }, { name: 'c' }, { name: 'd' }],
      keep: [{ name: 'e' }],
      change: [{ id: `m:${HOST}`, name: 'box' }],
    })
    // the preview wrote nothing
    expect(s.pick('task.agent', 'all').from).toBe('default')
    expect(s.setMany(r.moves)).toEqual({ ok: true })
    expect(chain(s, 'task')).toEqual(before.a)
    // the four follow Everywhere, with nothing of their own and the very chain they had
    for (const k of ['a', 'b', 'c', 'd']) {
      expect(s.pick('task.model', { space: k }).from).toBe('all')
      expect(s.pick('task.fallback2', { space: k }).from).toBe('all')
      expect(chain(s, 'task', k)).toEqual(before[k])
    }
    // the one that differs is untouched
    expect(s.pick('task.model', { space: 'e' })).toEqual({ value: 'claude-sonnet-5-5', from: 'space' })
    expect(chain(s, 'task', 'e')).toEqual(before.e)
    // the writes are named by place, Everywhere's first
    expect(r.plan.writes[0]).toEqual({ key: 'task.agent', place: 'all' })
    expect(r.plan.writes.filter((w) => w.place === 'all')).toHaveLength(18)
    expect(r.plan.writes.filter((w) => w.place === `p:${HOST}:a`).map((w) => w.key)).toContain('task.model')
    expect(
      places(r.moves)
        .slice(0, 18)
        .every((p) => p === 'all'),
    ).toBe(true)
  })

  test('a level that sets only some keys follows again when what it sets and what Everywhere will say are the very same chain', () => {
    const only = { 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5' }
    const s = fresh({ spaces: { a: { ...only }, b: { 'task.model': 'claude-opus-5-5' }, c: { 'task.effort': 'low' }, d: { ...SAME } } })
    const r = chainDefault(site(s, SPACES.slice(0, 4)), 'task', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    // b sets only the model, and reads the same chain as a; c sets an effort that differs; d sets more than the chain has
    expect(r.plan.follow.map((x) => x.name)).toEqual(['a', 'b'])
    const before = { c: chain(s, 'task', 'c'), d: chain(s, 'task', 'd') }
    s.setMany(r.moves)
    expect(s.pick('task.model', { space: 'b' }).from).toBe('all')
    // c keeps its low effort and reads the rest from Everywhere: it reads the model Everywhere has now, so it is named
    expect(r.plan.change).toEqual([
      { id: `m:${HOST}`, name: 'box' },
      { id: `p:${HOST}:c`, name: 'c', own: true },
    ])
    expect(chain(s, 'task', 'c')[0]).toEqual({ cli: 'Claude Code', model: 'claude-opus-5-5', effort: 'low' })
    expect(before.c[0]?.model).toBe('default')
    // d sets six keys of its own, a chain that differs from a's: reset it would change what it reads, so it keeps it, and the
    // keys it does not set read the same defaults as before
    expect(r.plan.keep.map((x) => x.name)).toEqual(['d'])
    expect(chain(s, 'task', 'd')).toEqual(before.d)
  })

  test('a level that keeps some keys of its own and reads the rest from Everywhere is named when what it reads changes', () => {
    const s = fresh({ spaces: { a: { ...SAME }, b: { 'task.model': 'claude-sonnet-5-5' } } })
    const r = chainDefault(site(s, SPACES.slice(0, 2)), 'task', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    // b keeps its model and reads the effort, the backups and the rest from the chain it did not have before
    expect(r.plan.follow.map((x) => x.name)).toEqual(['a'])
    expect(r.plan.keep).toEqual([])
    expect(r.plan.change).toEqual([
      { id: `m:${HOST}`, name: 'box' },
      { id: `p:${HOST}:b`, name: 'b', own: true },
    ])
    s.setMany(r.moves)
    expect(chain(s, 'task', 'b')[0]).toEqual({ cli: 'Claude Code', model: 'claude-sonnet-5-5', effort: 'high' })
  })

  test('this machine that sets its own effort keeps it, and a space that read it keeps its own chain rather than change', () => {
    const s = fresh({ machine: { 'task.effort': 'xhigh' }, spaces: { a: { ...SAME }, b: { ...SAME } } })
    const before = { a: chain(s, 'task', 'a'), b: chain(s, 'task', 'b'), machine: chain(s, 'task', undefined) }
    const r = chainDefault(site(s, SPACES.slice(0, 2)), 'task', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    s.setMany(r.moves)
    // every level reads what it read: the plan never changes the chain of a level that keeps or follows
    expect(chain(s, 'task', 'a')).toEqual(before.a)
    expect(chain(s, 'task', 'b')).toEqual(before.b)
    // the machine sets its effort itself and that differs from the chain's high: it keeps it, and so a and b keep their own
    // chain too (reset, they would read the machine's xhigh), while the machine reads the rest from the new Everywhere
    expect(r.plan.follow).toEqual([])
    expect(r.plan.keep.map((x) => x.name)).toEqual(['a', 'b'])
    expect(r.plan.change).toEqual([{ id: `m:${HOST}`, name: 'box', own: true }])
    expect(s.pick('task.effort', 'machine')).toEqual({ value: 'xhigh', from: 'machine' })
    expect(chain(s, 'task', undefined)[0]?.effort).toBe('high')
  })

  test("a coordinator's backup that follows the tasks' backup model is written as the model it reads, and every level reads what it did", () => {
    const s = fresh({
      spaces: {
        a: { 'coordinator.agent': 'Claude Code', 'coordinator.fallback': 'Codex', 'backup.model': 'gpt-6-sol' },
        b: { 'coordinator.agent': 'Claude Code', 'coordinator.fallback': 'Codex', 'backup.model': 'gpt-6-sol' },
      },
    })
    const before = { a: chain(s, 'coordinator', 'a'), b: chain(s, 'coordinator', 'b') }
    expect(before.a[1]).toEqual({ cli: 'Codex', model: 'gpt-6-sol', effort: 'default' })
    const r = chainDefault(site(s, SPACES.slice(0, 2)), 'coordinator', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    expect(r.plan.follow.map((x) => x.name)).toEqual(['a', 'b'])
    s.setMany(r.moves)
    expect(chain(s, 'coordinator', 'a')).toEqual(before.a)
    expect(chain(s, 'coordinator', 'b')).toEqual(before.b)
    // written as the model it read, no longer as default that follows the tasks'
    expect(s.pick('coordinator.fallbackModel', 'all')).toEqual({ value: 'gpt-6-sol', from: 'all' })
    // the tasks' own backup model stays where it was set: the spaces' (it is no key of the coordinators' chain)
    expect(s.pick('backup.model', { space: 'a' })).toEqual({ value: 'gpt-6-sol', from: 'space' })
  })

  test('Everywhere has no chain to take, an unknown level is no level, and nothing to change is said', () => {
    const s = repeated()
    expect(chainDefault(site(s), 'task', 'all')).toEqual({ error: "This is Everywhere's chain already." })
    expect(chainDefault(site(s), 'task', `p:${HOST}:nope`)).toEqual({ error: 'No such level.' })
    expect(chainDefault(site(s), 'nonsense' as Chain, `p:${HOST}:a`)).toEqual({ error: 'No such model chain.' })
    // the chain is Everywhere's already, and no level repeats it
    const s2 = fresh({ everywhere: { ...SAME } })
    expect(chainDefault(site(s2), 'task', `m:${HOST}`)).toEqual({ error: 'Nothing to change: Everywhere has this chain already, and no level sets the same one of its own.' })
    // a space that sets nothing is the source: it reads Everywhere's chain, which is the same one, but the machine's own repeats it
    const s3 = fresh({ everywhere: { ...SAME }, machine: { ...SAME } })
    const r = chainDefault(site(s3), 'task', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    expect(r.plan.follow.map((x) => x.name)).toEqual(['box'])
  })

  test('the apply plans again from the settings as they are: a plan is never stale', () => {
    const s = repeated()
    const first = chainDefault(site(s), 'task', `p:${HOST}:a`)
    if ('error' in first) throw new Error(first.error)
    // meanwhile d changed its own chain
    s.set('task.fallback2', 'OpenCode', { space: 'd' })
    const again = chainDefault(site(s), 'task', `p:${HOST}:a`)
    if ('error' in again) throw new Error(again.error)
    expect(first.plan.follow.map((x) => x.name)).toEqual(['a', 'b', 'c', 'd'])
    expect(again.plan.follow.map((x) => x.name)).toEqual(['a', 'b', 'c'])
    expect(again.plan.keep.map((x) => x.name)).toEqual(['d', 'e'])
  })

  test('a chain the settings refuse writes nothing, and says why', () => {
    const s = fresh({ spaces: { a: { ...SAME } } })
    const r = chainDefault(site(s, SPACES.slice(0, 1)), 'task', `p:${HOST}:a`)
    if ('error' in r) throw new Error(r.error)
    const bad = [...r.moves.slice(0, 1), { key: 'task.model', value: 'bad!', level: 'all' as const }, ...r.moves.slice(1)]
    const before = s.everywhere()
    expect(s.setMany(bad)).toMatchObject({ ok: false })
    expect(s.everywhere()).toEqual(before)
    expect(s.pick('task.model', { space: 'a' }).from).toBe('space')
  })
})

describe('Replace a model…: the slots that set it take another, each at its own level', () => {
  /** Opus is set in three levels and four slots; one space only inherits it */
  const named = () =>
    fresh({
      everywhere: {
        'task.agent': 'Claude Code',
        'task.model': 'claude-opus-5-5',
        'task.effort': 'high',
        'task.fallback': 'Codex',
        'backup.model': 'gpt-6-sol',
        'reviewer.agent': 'Claude Code',
        'reviewer.model': 'claude-opus-5-5',
      },
      spaces: {
        a: { 'task.fallback2': 'Claude Code', 'task.fallback2Model': 'claude-opus-5-5', 'task.fallback2Effort': 'max' },
        // only the model set here, the CLI is Everywhere's (Claude Code)
        b: { 'task.model': 'claude-opus-5-5' },
        c: { 'task.agent': 'Codex', 'task.model': 'default' },
      },
    })

  test('the models slots set themselves are listed, most used first', () => {
    const s = named()
    const found = namedModels(site(s))
    expect(found[0]).toEqual({ agent: 'Claude Code', model: 'claude-opus-5-5', label: 'Claude Code · Opus 5.5', slots: 4 })
    expect(found.slice(1)).toEqual(
      expect.arrayContaining([
        { agent: 'Codex', model: 'gpt-6-sol', label: 'Codex · GPT-6-Sol', slots: 1 },
        { agent: 'Codex', model: 'default', label: 'Codex (its own default model)', slots: 1 },
      ]),
    )
    expect(found).toHaveLength(3)
  })

  test("every slot that sets the model is changed at its own level; effort stays when the new CLI has it and is the CLI's own where it does not", () => {
    const s = named()
    const r = replaceModel(site(s), { agent: 'Claude Code', model: 'claude-opus-5-5' }, { agent: 'Codex', model: 'gpt-6-sol' })
    if ('error' in r) throw new Error(r.error)
    expect(r.plan.slots.map((x) => [x.level, x.title, x.position, x.was, x.becomes])).toEqual([
      ['Everywhere', 'Tasks', 'Primary', 'Claude Code · Opus 5.5 · high', 'Codex · GPT-6-Sol · high'],
      ['Everywhere', 'Reviewer', 'Primary', 'Claude Code · Opus 5.5', 'Codex · GPT-6-Sol'],
      ['a', 'Tasks', 'Backup 2', 'Claude Code · Opus 5.5 · max', 'Codex · GPT-6-Sol · max'],
      ['b', 'Tasks', 'Primary', 'Claude Code · Opus 5.5 · high', 'Codex · GPT-6-Sol · high'],
    ])
    expect(s.setMany(r.moves)).toEqual({ ok: true })
    // written where each slot set it: Everywhere's, and a's own backup, and b's own model (which needs the CLI too, as Codex)
    expect(s.pick('task.agent', 'all')).toEqual({ value: 'Codex', from: 'all' })
    expect(s.pick('task.model', 'all')).toEqual({ value: 'gpt-6-sol', from: 'all' })
    expect(s.pick('task.fallback2', { space: 'a' })).toEqual({ value: 'Codex', from: 'space' })
    expect(s.pick('task.fallback2Model', { space: 'a' })).toEqual({ value: 'gpt-6-sol', from: 'space' })
    expect(s.pick('task.fallback2Effort', { space: 'a' })).toEqual({ value: 'max', from: 'space' })
    expect(s.pick('task.agent', { space: 'b' })).toEqual({ value: 'Codex', from: 'space' })
    expect(s.pick('task.model', { space: 'b' })).toEqual({ value: 'gpt-6-sol', from: 'space' })
    // c sets Codex and its own default model: nothing in it set Opus, so nothing is written there
    expect(s.pick('task.model', { space: 'c' })).toEqual({ value: 'default', from: 'space' })
    expect(s.pick('task.agent', { space: 'c' })).toEqual({ value: 'Codex', from: 'space' })
    // the keys are named by place, for the question about the waiting tasks
    expect(r.plan.writes).toContainEqual({ key: 'task.fallback2Model', place: `p:${HOST}:a` })
    expect(r.plan.writes).toContainEqual({ key: 'task.agent', place: 'all' })
  })

  test('an effort the new CLI does not take becomes its own default; one asked for is written', () => {
    const s = named()
    setModels('pi', { models: [{ id: 'spark/qwen3', label: 'spark/qwen3', efforts: ['off', 'low'] }], efforts: ['off', 'low'] })
    const r = replaceModel(site(s), { agent: 'Claude Code', model: 'claude-opus-5-5' }, { agent: 'pi', model: 'spark/qwen3' })
    if ('error' in r) throw new Error(r.error)
    // pi's model takes off and low: high (and max) are not its levels
    expect(r.plan.slots.map((x) => x.becomes)).toEqual(['pi · spark/qwen3', 'pi · spark/qwen3', 'pi · spark/qwen3', 'pi · spark/qwen3'])
    s.setMany(r.moves)
    expect(s.pick('task.effort', 'all')).toEqual({ value: 'default', from: 'all' })
    // an effort given is written for every slot, and a refused one says why and writes nothing
    const asked = replaceModel(site(named()), { agent: 'Claude Code', model: 'claude-opus-5-5' }, { agent: 'Codex', model: 'gpt-6-sol', effort: 'low' })
    if ('error' in asked) throw new Error(asked.error)
    expect(asked.plan.slots.every((x) => x.becomes.endsWith('· low'))).toBe(true)
    const refused = replaceModel(site(named()), { agent: 'Claude Code', model: 'claude-opus-5-5' }, { agent: 'Codex', model: 'gpt-6-sol', effort: 'turbo' })
    expect(refused).toMatchObject({ error: expect.stringContaining('GPT-6-Sol takes') })
  })

  test("a slot that sets only a model of its own CLI is written the model alone; the CLI's own default is a model too", () => {
    const s = fresh({ everywhere: { 'task.agent': 'Codex' }, spaces: { a: { 'task.model': 'gpt-6-sol' }, b: { 'task.model': 'gpt-6-luna' } } })
    const r = replaceModel(site(s), { agent: 'Codex', model: 'gpt-6-sol' }, { agent: 'Codex', model: 'gpt-6-astra' })
    if ('error' in r) throw new Error(r.error)
    expect(r.plan.slots.map((x) => [x.level, x.was, x.becomes])).toEqual([['a', 'Codex · GPT-6-Sol', 'Codex · GPT-6-Astra']])
    // the CLI is Codex both ways and a does not set it: only the model key is written
    expect(r.moves).toEqual([{ key: 'task.model', value: 'gpt-6-astra', level: { space: 'a' } }])
    // from the CLI's own default: a slot that sets the CLI and no model
    const d = replaceModel(site(fresh({ everywhere: { 'task.agent': 'Codex' } })), { agent: 'Codex', model: 'default' }, { agent: 'Claude Code', model: 'claude-opus-5-5' })
    if ('error' in d) throw new Error(d.error)
    expect(d.plan.slots.map((x) => [x.level, x.was, x.becomes])).toEqual([['Everywhere', 'Codex', 'Claude Code · Opus 5.5']])
  })

  test("the coordinators' Backup 1 that follows the tasks' model is replaced by a default that stays its own", () => {
    const s = fresh({ everywhere: { 'coordinator.fallback': 'Codex', 'coordinator.fallbackModel': 'gpt-6-sol' } })
    const r = replaceModel(site(s), { agent: 'Codex', model: 'gpt-6-sol' }, { agent: 'Claude Code', model: 'default' })
    if ('error' in r) throw new Error(r.error)
    s.setMany(r.moves)
    expect(s.readAt('coordinator.fallbackModel', 'all')).toEqual({ value: 'default', from: 'all' })
    expect(s.pick('coordinator.fallbackModel', 'all').value).toBe('own default')
  })

  test('what cannot be replaced is said: no such agent, a model the CLI does not have, the same thing, nothing that sets it', () => {
    const s = named()
    const from = { agent: 'Claude Code', model: 'claude-opus-5-5' }
    expect(replaceModel(site(s), { agent: 'nope', model: 'x' }, { agent: 'Codex', model: 'gpt-6-sol' })).toEqual({ error: 'Choose the model to replace.' })
    expect(replaceModel(site(s), from, { agent: 'nope', model: 'x' })).toEqual({ error: 'Choose an agent for the replacement.' })
    expect(replaceModel(site(s), from, { agent: 'Codex', model: 'gpt-nope' })).toEqual({ error: 'Codex has no model gpt-nope.' })
    expect(replaceModel(site(s), from, from)).toEqual({ error: 'Choose something else to replace it with.' })
    expect(replaceModel(site(s), { agent: 'Claude Code', model: 'claude-haiku-5-5' }, { agent: 'Codex', model: 'gpt-6-sol' })).toEqual({
      error: 'No slot sets that model itself: there is nothing to replace.',
    })
  })
})
