// The model policy's run (server/live/model-policy-run.ts): off is off; the chain is read at the level this machine reads it; each
// model the planner sees is what its catalog row, its caps and its evidence say (or, for a model the catalog does not hold,
// its own); an admit writes its chain, cap and list in one go and undo puts each value back; a refused write keeps nothing; a
// dismissed proposal stays out for 30 days; undo is refused after a hand change; and each CLI kind's chain entry gets its key.
// The live settings keep a file of their own, so the scope lists of models.ts are read as they are on a machine. The news of
// the plan (fresh, policyNewsWords) and the words of `shepherdr models plan` (planWords) are checked here too.
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import type { EvalTaskRecord } from '../server/live/eval-ledger.ts'
import { ModelCatalog, tierIn } from '../server/live/model-catalog.ts'
import { ModelPolicy, offView, PolicyStore, planWords, policyAnswer, policyNewsWords } from '../server/live/model-policy-run.ts'
import type { Model } from '../server/live/models.ts'
import { Settings } from '../server/live/settings.ts'
import type { ChainEntry, ModelPolicyView, PolicyApplied, Proposal } from '../shared/model-policy.ts'
import { tmp } from './tmp.ts'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-05T12:00:00Z')
const FREE = { cost: { input: 0, output: 0 } }
const MINIMAX = 'opencode.opencode/minimax-free'
const ADMIT = `admit:${MINIMAX}`

const m = (id: string, meta?: Model['meta']): Model => ({ id, label: id, efforts: [], ...(meta ? { meta } : {}) })

/** a catalog that holds each CLI's models, first read ten days ago (so the models are not news) */
function catalogOf(lists: Record<string, Model[]>): ModelCatalog {
  const c = new ModelCatalog(true)
  for (const [kind, models] of Object.entries(lists)) c.observe(kind, models, NOW - 10 * DAY)
  return c
}

/** a policy over these settings, catalog and tasks, its writes reported to `written` and its store in memory unless given */
function policyOf(
  settings: Settings,
  catalog: ModelCatalog,
  tasks: EvalTaskRecord[] = [],
  written: (keys: string[]) => void = () => undefined,
  store = new PolicyStore(true),
  spaces: { key: string; name: string }[] = [],
) {
  return new ModelPolicy(store, (now) => ({ settings, catalog: catalog.view(now, tierIn(settings)), tasks, spaces }), written)
}

/** a finished task's record, as the ledger keeps it: merged, reviewed once, on one model (as model-evidence.test.ts builds them) */
function task(over: Partial<EvalTaskRecord> = {}): EvalTaskRecord {
  return {
    id: 'task',
    title: 'task',
    space: 'gtm',
    created: NOW - 4 * DAY,
    doneAt: NOW - DAY,
    outcome: 'merged',
    primaryKey: 'pi.spark/qwen-a',
    models: [],
    switched: false,
    reviews: 1,
    rebaseReviews: 0,
    lostReviews: 0,
    reviewsAdded: 0,
    unreviewed: false,
    stalled: false,
    trouble: false,
    gatePassed: 1,
    gateRefused: 0,
    preflightPassed: 1,
    preflightRefused: 0,
    advisorCalls: 0,
    humanTurns: 0,
    reviewerRuns: [],
    ...over,
  }
}

/** the settings a world of its own starts from: the policy in suggest mode, Claude Code as the task agent with one backup */
const suggesting = (over: Record<string, string> = {}) =>
  new Settings({
    everywhere: { 'models.policy': 'suggest', 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5', 'task.fallback': 'off', ...over },
    machine: {},
    spaces: {},
  })

/** the catalog with one free OpenCode model the chain does not run */
const withFree = () => catalogOf({ opencode: [m('opencode/minimax-free', FREE)] })

/** a settings file of its own, in a folder of its own: its scope lists reach models.ts, as a machine's do. Reset after each test */
let scoped: Settings | undefined
function liveSettings(): Settings {
  const dir = tmp('model-policy-live')
  const prev = process.env.SHEPHERDR_HOME
  process.env.SHEPHERDR_HOME = dir
  try {
    scoped = new Settings()
  } finally {
    if (prev === undefined) delete process.env.SHEPHERDR_HOME
    else process.env.SHEPHERDR_HOME = prev
  }
  return scoped
}

afterEach(() => {
  scoped?.set('opencode.models', null, 'all')
  scoped?.set('claude.models', null, 'all')
  scoped = undefined
  setAccountsForTest(undefined)
})

/** a live policy in suggest mode, with OpenCode's list left empty (so its free model is not allowed) and the minimax model free.
 *  `machine`: keys this machine sets itself, on top of Everywhere's */
function admitting(machine: Record<string, string> = {}) {
  const live = liveSettings()
  for (const [key, value] of [
    ['models.policy', 'suggest'],
    ['task.agent', 'Claude Code'],
    ['task.model', 'claude-opus-5-5'],
    ['task.fallback', 'off'],
    ['opencode.models', 'none'],
  ] as const)
    expect(live.set(key, value, 'all').ok).toBe(true)
  for (const [key, value] of Object.entries(machine)) expect(live.set(key, value, 'machine').ok).toBe(true)
  const keys: string[][] = []
  const policy = policyOf(live, withFree(), [], (k) => keys.push(k))
  return { live, policy, keys }
}

describe('the policy is off by default', () => {
  test('off: the chain and its level are read, nothing is planned, applied or dismissed', () => {
    const settings = new Settings({ everywhere: { 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5', 'task.fallback': 'Codex' }, machine: {}, spaces: {} })
    const policy = policyOf(settings, withFree())
    const v = policy.view(NOW)
    expect(v).toMatchObject({ mode: 'off', level: 'all', proposals: [], notes: [], dismissed: 0, applied: [], at: NOW })
    expect(v.chain).toHaveLength(11)
    expect(v.chain[0]).toEqual({ cli: 'Claude Code', model: 'claude-opus-5-5', effort: 'default' })
    expect(v.chain[1]).toEqual({ cli: 'Codex', model: 'default', effort: 'default' })
    expect(policy.apply(ADMIT, NOW)).toEqual({ ok: false, error: 'The model policy is off.' })
    expect(policy.dismiss(ADMIT, NOW)).toMatchObject({ ok: false })
    expect(policy.undo(ADMIT, NOW)).toMatchObject({ ok: false })
  })
})

describe('the mode is read where this machine reads it', () => {
  // a write of the mode goes where the view says it is read: at a machine that sets it itself, a write of Everywhere changes nothing
  const task = { 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5', 'task.fallback': 'off' }

  test('when only Everywhere sets models.policy, the view says it is read at Everywhere, both when suggest and when off', () => {
    expect(policyOf(suggesting(), withFree()).view(NOW)).toMatchObject({ mode: 'suggest', modeLevel: 'all' })
    const off = new Settings({ everywhere: { 'models.policy': 'off', ...task }, machine: {}, spaces: {} })
    expect(policyOf(off, withFree()).view(NOW)).toMatchObject({ mode: 'off', modeLevel: 'all' })
  })

  test('when this machine sets models.policy itself, the view says it is read at this machine, and its own value wins over Everywhere', () => {
    const shadowed = new Settings({ everywhere: { 'models.policy': 'suggest', ...task }, machine: { 'models.policy': 'off' }, spaces: {} })
    expect(policyOf(shadowed, withFree()).view(NOW)).toMatchObject({ mode: 'off', modeLevel: 'machine' })
    const alone = new Settings({ everywhere: { ...task }, machine: { 'models.policy': 'suggest' }, spaces: {} })
    expect(policyOf(alone, withFree()).view(NOW)).toMatchObject({ mode: 'suggest', modeLevel: 'machine' })
  })

  test('a view that is off on a worker says Everywhere', () => {
    expect(offView(NOW)).toMatchObject({ mode: 'off', modeLevel: 'all' })
  })
})

describe('suggest: the chain as this machine reads it', () => {
  test("the level is this machine's when it sets the task agent, Everywhere's when it does not", () => {
    const settings = suggesting()
    const policy = policyOf(settings, new ModelCatalog(true))
    expect(policy.view(NOW)).toMatchObject({ mode: 'suggest', level: 'all' })
    expect(settings.set('task.agent', 'Codex', 'machine').ok).toBe(true)
    const v = policy.view(NOW)
    expect(v.level).toBe('machine')
    expect(v.chain[0]?.cli).toBe('Codex')
  })

  // each CLI kind's chain entry is planned under the key its CLI gives its model: a top-tier primary (reserved for review, which
  // only a planned key can show) beside a mid-tier backup, so the reserve proposal names the key
  const kinds: [cli: string, model: string, key: string, tiers: string][] = [
    ['Claude Code', 'claude-opus-5-5', 'claude/claude-opus-5-5', 'claude/*=top'],
    ['Codex', 'gpt-6-sol', 'codex/gpt-6-sol', 'codex/*=top'],
    ['pi', 'spark/qwen-a', 'pi.spark/qwen-a', 'pi.spark/*=top'],
    ['OpenCode', 'opencode-go/deepseek', 'opencode.opencode-go/deepseek', 'opencode.opencode-go/*=top'],
    ['Antigravity', 'gemini-4-neon', 'agy/gemini-4-neon', 'agy/*=top'],
  ]
  for (const [cli, model, key, tiers] of kinds)
    test(`${cli}: its chain entry is planned under ${key}`, () => {
      const settings = suggesting({ 'models.tiers': tiers, 'task.agent': cli, 'task.model': model, 'task.fallback': 'Claude Code', 'backup.model': 'claude-haiku-5-5' })
      const ids = policyOf(settings, new ModelCatalog(true))
        .view(NOW)
        .proposals.map((p) => p.id)
      expect(ids).toContain(`reserve:${key}`)
    })

  test('an extra Claude Code account is planned under its own key, and its label names it in the chain', () => {
    setAccountsForTest([{ id: 'claude-ceo', base: 'claude', label: 'Claude CEO', configDir: tmp('ceo') }])
    const settings = suggesting({ 'task.agent': 'Claude CEO', 'task.model': 'claude-opus-5-5', 'task.fallback': 'Claude Code', 'backup.model': 'claude-haiku-5-5' })
    const v = policyOf(settings, new ModelCatalog(true)).view(NOW)
    expect(v.chain[0]).toEqual({ cli: 'Claude CEO', model: 'claude-opus-5-5', effort: 'default' })
    expect(v.proposals.map((p) => p.id)).toContain('reserve:claude-ceo/claude-opus-5-5')
  })

  test('a model the catalog does not hold is listed, so it is never retired, and its tier comes from the settings', () => {
    // a model no list holds, beside a backup: the catalog is empty, so nothing could say it left one
    const settings = suggesting({ 'task.model': 'claude-opus-9-9', 'task.fallback': 'Claude Code', 'backup.model': 'claude-haiku-5-5' })
    const v = policyOf(settings, new ModelCatalog(true)).view(NOW)
    expect(v.proposals.map((p) => p.id)).toEqual(['reserve:claude/claude-opus-9-9'])
    expect(v.proposals[0]?.why).toEqual(["It is a top-tier model, and the tasks' chain spends it on work a cheaper model does."])
  })

  test('a chain with every position on has no room: the free models it could not offer are said, not offered', () => {
    const full: Record<string, string> = { 'task.agent': 'Codex', 'task.fallback': 'Codex' }
    for (let n = 2; n <= 10; n++) full[`task.fallback${n}`] = 'Codex'
    const v = policyOf(suggesting(full), withFree()).view(NOW)
    expect(v.proposals.filter((p) => p.kind === 'admit')).toEqual([])
    expect(v.notes).toEqual(["1 free model is not in the tasks' chain, which is full: opencode.opencode/minimax-free."])
  })

  test('a demotion: a model taken off for its own faults often enough moves to the end, as the evidence of finished tasks says', () => {
    const tasks = [
      ...Array.from({ length: 5 }, () => task({ switched: false })),
      ...Array.from({ length: 5 }, () => task({ switched: true, tookOverFrom: 'pi.spark/qwen-a', tookOverWhy: 'the model failed on the second turn' })),
    ]
    const settings = suggesting({ 'task.agent': 'pi', 'task.model': 'spark/qwen-a', 'task.fallback': 'Claude Code', 'backup.model': 'claude-haiku-5-5' })
    const v = policyOf(settings, new ModelCatalog(true), tasks).view(NOW)
    const demote = v.proposals.find((p) => p.id === 'demote:pi.spark/qwen-a')
    expect(demote?.why[0]).toContain('It was taken off 5 of 10 tasks for a fault of its own (50 %;')
    expect(demote?.chain.slice(0, 2).map((e) => e.cli)).toEqual(['Claude Code', 'pi'])
    expect(demote?.chain).toHaveLength(11)
  })
})

describe('the free models the policy admits', () => {
  test('a free model the CLI lists is tried after the last free position: its chain, its cap, and why', () => {
    const v = policyOf(suggesting(), withFree()).view(NOW)
    const admit = v.proposals.find((p) => p.id === ADMIT)
    expect(admit).toMatchObject({
      kind: 'admit',
      key: MINIMAX,
      title: 'Try opencode/minimax-free, a free model',
      caps: [{ key: MINIMAX, cap: 1 }],
    })
    expect(admit?.allow).toBeUndefined()
    expect(admit?.why).toEqual(['It is free by its price.', 'It was first seen 10 days ago.', 'It never ran here, so it starts with at most 1 at once.'])
    expect(admit?.chain[1]).toEqual({ cli: 'OpenCode', model: 'opencode/minimax-free', effort: 'default' })
  })

  test('a cap the model has is kept as it is, and a block (0) keeps it out of the offer', () => {
    const own = policyOf(suggesting({ 'models.maxAtOnce': `${MINIMAX}=2` }), withFree())
      .view(NOW)
      .proposals.find((p) => p.id === ADMIT)
    expect(own?.caps).toBeUndefined()
    const blocked = policyOf(suggesting({ 'models.maxAtOnce': `${MINIMAX}=0` }), withFree())
      .view(NOW)
      .proposals.map((p) => p.id)
    expect(blocked).not.toContain(ADMIT)
  })

  test("a model the CLI's list leaves out is offered with the list's pattern to add", () => {
    const { policy } = admitting()
    const admit = policy.view(NOW).proposals.find((p) => p.id === ADMIT)
    expect(admit?.allow).toEqual([{ kind: 'opencode', model: 'opencode/minimax-free' }])
  })
})

describe('apply and undo', () => {
  test('an apply writes the chain, the cap and the list in one go, and undo puts every value back, a key first set is unset again', () => {
    const { live, policy, keys } = admitting()
    const r = policy.apply(ADMIT, NOW)
    expect(r.ok).toBe(true)
    expect(live.chainAt('task', 'all')[1]).toEqual({ cli: 'OpenCode', model: 'opencode/minimax-free', effort: 'default' })
    expect(live.maxAtOnce()).toEqual([{ pattern: MINIMAX, max: 1 }])
    expect(live.get('opencode.models')).toBe('opencode/minimax-free')
    expect(keys.flat().sort()).toEqual(['backup.model', 'models.maxAtOnce', 'opencode.models', 'task.fallback'])
    const applied = policy.view(NOW).applied
    expect(applied).toHaveLength(1)
    expect(applied[0]?.writes.map((w) => [w.key, w.from, w.to])).toEqual([
      ['task.fallback', 'off', 'OpenCode'],
      ['backup.model', null, 'opencode/minimax-free'],
      ['models.maxAtOnce', null, `${MINIMAX}=1`],
      ['opencode.models', 'none', 'opencode/minimax-free'],
    ])

    expect(policy.undo(ADMIT, NOW + 1000)).toEqual({ ok: true })
    expect(live.chainAt('task', 'all')[1]).toEqual({ cli: 'off', model: 'default', effort: 'default' })
    expect(live.pick('models.maxAtOnce', 'all').from).toBe('default')
    expect(live.pick('backup.model', 'all').from).toBe('default')
    expect(live.get('opencode.models')).toBe('none')
    expect(policy.view(NOW).applied[0]?.undone).toBe(NOW + 1000)
    expect(keys.flat().filter((k) => k === 'opencode.models')).toHaveLength(2)
  })

  test('an apply of a proposal that is no longer the plan’s is refused, and so is one dismissed', () => {
    const { policy } = admitting()
    const stale = 'That proposal no longer holds: the settings or the model lists changed. Look at the plan again.'
    expect(policy.apply('admit:opencode.opencode/gone', NOW)).toEqual({ ok: false, error: stale })
    expect(policy.dismiss(ADMIT, NOW)).toEqual({ ok: true })
    expect(policy.apply(ADMIT, NOW)).toEqual({ ok: false, error: stale })
  })

  test('a write the settings refuse stops the whole apply: nothing is kept and nothing changes', () => {
    // a model id with a character a model id may not hold: the chain's write of it is refused, after the CLI's
    const settings = suggesting()
    const catalog = catalogOf({ opencode: [m('opencode/bad+id', FREE)] })
    const written: string[][] = []
    const policy = policyOf(settings, catalog, [], (k) => written.push(k))
    expect(policy.apply('admit:opencode.opencode/bad+id', NOW)).toEqual({ ok: false, error: 'Write a model id like claude-opus-5-5, or default.' })
    expect(policy.view(NOW).applied).toEqual([])
    expect(settings.chainAt('task', 'all')[1]?.cli).toBe('off')
    expect(written).toEqual([])
  })

  test('undo is refused once a value the apply wrote has changed by hand, and nothing is put back', () => {
    const { live, policy } = admitting()
    expect(policy.apply(ADMIT, NOW).ok).toBe(true)
    expect(live.set('models.maxAtOnce', `${MINIMAX}=3`, 'all').ok).toBe(true)
    expect(policy.undo(ADMIT, NOW)).toEqual({ ok: false, error: 'Its settings changed since it was applied: change them by hand.' })
    expect(live.chainAt('task', 'all')[1]?.cli).toBe('OpenCode')
    expect(policy.view(NOW).applied[0]?.undone).toBeUndefined()
  })

  test('undo with nothing applied under the id is refused', () => {
    const { policy } = admitting()
    expect(policy.undo(ADMIT, NOW)).toEqual({ ok: false, error: 'Nothing to undo: no applied proposal of that id is left.' })
  })

  test('the applied proposals are kept, the last 50 of them', () => {
    const store = new PolicyStore(true)
    store.f.applied = Array.from({ length: 50 }, (_, i) => ({ id: `old:${i}`, at: i, title: 'old', writes: [] }) as PolicyApplied)
    const { live } = admitting()
    const policy = policyOf(live, withFree(), [], () => undefined, store)
    expect(policy.apply(ADMIT, NOW).ok).toBe(true)
    expect(store.f.applied).toHaveLength(50)
    expect(store.f.applied[0]?.id).toBe('old:1')
    expect(store.f.applied.at(-1)?.id).toBe(ADMIT)
  })
})

describe('dismiss', () => {
  test('a dismissed proposal leaves the plan, is counted, and comes back after 30 days', () => {
    const policy = policyOf(suggesting(), withFree())
    expect(policy.view(NOW).proposals.map((p) => p.id)).toContain(ADMIT)
    expect(policy.dismiss(ADMIT, NOW)).toEqual({ ok: true })
    expect(policy.view(NOW)).toMatchObject({ dismissed: 1, proposals: [] })
    expect(policy.view(NOW + 29 * DAY)).toMatchObject({ dismissed: 1 })
    expect(policy.view(NOW + 31 * DAY)).toMatchObject({ dismissed: 0 })
    expect(policy.view(NOW + 31 * DAY).proposals.map((p) => p.id)).toContain(ADMIT)
  })

  test('a proposal that is not in the plan cannot be dismissed', () => {
    expect(policyOf(suggesting(), withFree()).dismiss('admit:opencode.opencode/nope', NOW)).toEqual({ ok: false, error: 'There is no such proposal now: look at the plan again.' })
  })

  test('the answer of a write holds whether it held: its error when not, and the view after it', () => {
    const policy = policyOf(suggesting(), withFree())
    expect(policyAnswer(policy, { type: 'model-policy-dismiss', id: ADMIT }, NOW)).toEqual({ ok: true, policy: expect.objectContaining({ dismissed: 1 }) })
    expect(policyAnswer(policy, { type: 'model-policy-undo', id: ADMIT }, NOW)).toEqual({
      ok: false,
      error: 'Nothing to undo: no applied proposal of that id is left.',
      policy: expect.objectContaining({ mode: 'suggest' }),
    })
  })
})

describe("a machine's own keys of its chain", () => {
  test('a machine that sets one key of its chain plans and writes the whole chain at this machine; undo puts each key back', () => {
    const { live, policy } = admitting({ 'task.fallback2Model': 'claude-haiku-5-5' })
    const before = live.chainAt('task', 'machine')
    expect(policy.view(NOW)).toMatchObject({ level: 'machine', chain: before })

    expect(policy.apply(ADMIT, NOW).ok).toBe(true)
    expect(live.chainAt('task', 'machine')[1]).toEqual({ cli: 'OpenCode', model: 'opencode/minimax-free', effort: 'default' })
    // Everywhere's own chain is not written: only this machine's keys moved
    expect(live.pick('task.fallback', 'all').value).toBe('off')
    const writes = policy.view(NOW).applied[0]?.writes ?? []
    const chainWrites = writes.filter((w) => w.key.startsWith('task.') || w.key.startsWith('backup.'))
    expect(chainWrites.length).toBeGreaterThan(0)
    expect(chainWrites.every((w) => w.level === 'machine')).toBe(true)
    expect(writes.find((w) => w.key === 'models.maxAtOnce')?.level).toBe('all')
    expect(writes.find((w) => w.key === 'opencode.models')?.level).toBe('all')

    expect(policy.undo(ADMIT, NOW)).toEqual({ ok: true })
    expect(live.chainAt('task', 'machine')).toEqual(before)
    // the keys the machine did not set are unset at it again, so they read Everywhere's; its own key is as it was
    expect(live.pick('task.fallback', 'machine').from).toBe('all')
    expect(live.pick('task.fallback3Model', 'machine').from).toBe('default')
    expect(live.get('task.fallback2Model')).toBe('claude-haiku-5-5')
  })
})

describe('an admit adds its pattern to a list that names other models', () => {
  test('the pattern is appended to the list, and undo takes the list back to what it was', () => {
    const live = liveSettings()
    for (const [key, value] of [
      ['models.policy', 'suggest'],
      ['models.tiers', 'off'],
      ['models.policy.admit', 'claude/*'],
      ['task.agent', 'Claude Code'],
      ['task.model', 'claude-opus-5-5'],
      ['task.fallback', 'off'],
      ['claude.models', 'claude-opus-5-5'],
    ] as const)
      expect(live.set(key, value, 'all').ok).toBe(true)
    const policy = policyOf(live, catalogOf({ claude: [m('claude-opus-5-5'), m('claude-haiku-5-5', FREE)] }))
    const id = 'admit:claude/claude-haiku-5-5'
    expect(policy.view(NOW).proposals.find((p) => p.id === id)?.allow).toEqual([{ kind: 'claude', model: 'claude-haiku-5-5' }])
    expect(policy.apply(id, NOW).ok).toBe(true)
    expect(live.get('claude.models')).toBe('claude-opus-5-5, claude-haiku-5-5')
    expect(policy.undo(id, NOW)).toEqual({ ok: true })
    expect(live.get('claude.models')).toBe('claude-opus-5-5')
  })
})

describe('the spaces that set their own tasks chain', () => {
  const NAMES = [
    { key: 'a', name: 'Alpha' },
    { key: 'b', name: 'Beta' },
    { key: 'c', name: 'Gamma' },
    { key: 'd', name: 'Delta' },
    { key: 'e', name: 'Epsilon' },
    { key: 'f', name: 'Zeta' },
  ]
  /** the notes of the view when these spaces (by key) set one key of the chain, or another key, in a mode */
  const notesWith = (sets: string[], mode = 'suggest', key = 'task.model', value = 'claude-haiku-5-5') => {
    const settings = new Settings({
      everywhere: { 'models.policy': mode, 'task.agent': 'Claude Code', 'task.model': 'claude-opus-5-5', 'task.fallback': 'Claude Code', 'backup.model': 'claude-haiku-5-5' },
      machine: {},
      spaces: Object.fromEntries(sets.map((k) => [k, { [key]: value }])),
    })
    return policyOf(settings, new ModelCatalog(true), [], undefined, undefined, NAMES).view(NOW).notes
  }

  test('none: no space sets its chain, or sets a key outside it, or the policy is off', () => {
    expect(notesWith([])).toEqual([])
    expect(notesWith(['a'], 'suggest', 'space.maxTasks', '2')).toEqual([])
    expect(notesWith(['a', 'b'], 'off')).toEqual([])
  })

  test('one: a space that sets its own chain is named once', () => {
    expect(notesWith(['b'])).toEqual(["Beta sets its own tasks' chain, which this plan does not reach."])
  })

  test('several: two or three are named with and; more than five name five, then how many more', () => {
    expect(notesWith(['a', 'c'])).toEqual(["Alpha and Gamma set their own tasks' chain, which this plan does not reach."])
    expect(notesWith(['a', 'b', 'c'])).toEqual(["Alpha, Beta and Gamma set their own tasks' chain, which this plan does not reach."])
    expect(notesWith(['a', 'b', 'c', 'd', 'e', 'f'])).toEqual(["Alpha, Beta, Gamma, Delta, Epsilon and 1 more set their own tasks' chain, which this plan does not reach."])
  })
})

describe('the store', () => {
  test('a folder of its own reads back what was saved, and a memory store writes nothing', () => {
    const dir = tmp('model-policy-store')
    const prev = process.env.SHEPHERDR_HOME
    process.env.SHEPHERDR_HOME = dir
    try {
      const a = new PolicyStore()
      a.f.dismissed[ADMIT] = NOW
      a.save()
      const b = new PolicyStore()
      expect(b.f.dismissed).toEqual({ [ADMIT]: NOW })
      expect(b.f.applied).toEqual([])
      const fresh = tmp('model-policy-memory')
      process.env.SHEPHERDR_HOME = fresh
      const memory = new PolicyStore(true)
      memory.f.dismissed[ADMIT] = NOW
      memory.save()
      expect(existsSync(join(fresh, 'model-policy.json'))).toBe(false)
    } finally {
      if (prev === undefined) delete process.env.SHEPHERDR_HOME
      else process.env.SHEPHERDR_HOME = prev
    }
  })
})

describe('the news of the plan: a proposal the chat is told of is not told again', () => {
  test('off says nothing; suggest says a new proposal once, and a later read says nothing', () => {
    const store = new PolicyStore(true)
    expect(policyOf(suggesting({ 'models.policy': 'off' }), withFree(), [], () => undefined, store).fresh(NOW)).toEqual([])
    expect(store.f.told).toEqual({})
    const policy = policyOf(suggesting(), withFree(), [], () => undefined, store)
    expect(policy.fresh(NOW).map((p) => p.id)).toEqual([ADMIT])
    expect(store.f.told).toEqual({ [ADMIT]: NOW })
    expect(policy.fresh(NOW + DAY)).toEqual([])
  })

  test('a dismissed proposal is never news', () => {
    const policy = policyOf(suggesting(), withFree(), [], () => undefined, new PolicyStore(true))
    expect(policy.dismiss(ADMIT, NOW)).toEqual({ ok: true })
    expect(policy.fresh(NOW)).toEqual([])
  })

  test('a told id that left the plan is forgotten after 30 days, so it is news again when it comes back', () => {
    const store = new PolicyStore(true)
    expect(
      policyOf(suggesting(), withFree(), [], () => undefined, store)
        .fresh(NOW)
        .map((p) => p.id),
    ).toEqual([ADMIT])
    const gone = policyOf(suggesting(), catalogOf({ opencode: [] }), [], () => undefined, store)
    expect(gone.fresh(NOW + 10 * DAY)).toEqual([])
    expect(store.f.told).toEqual({ [ADMIT]: NOW })
    expect(gone.fresh(NOW + 31 * DAY)).toEqual([])
    expect(store.f.told).toEqual({})
    expect(
      policyOf(suggesting(), withFree(), [], () => undefined, store)
        .fresh(NOW + 31 * DAY)
        .map((p) => p.id),
    ).toEqual([ADMIT])
  })
})

describe('policyNewsWords: the card for new proposals', () => {
  const TAIL = 'Settings → Models → Policy, or shepherdr models plan.'
  const titled = (...titles: string[]): Proposal[] => titles.map((title, i): Proposal => ({ id: `admit:m${i}`, kind: 'admit', title, why: [], chain: [] }))

  test('one proposal names its title', () => {
    expect(policyNewsWords(titled('Try m0, a free model'))).toBe(`Model policy: 1 new proposal: Try m0, a free model. ${TAIL}`)
  })

  test('two and three name every title; four and five name three, then how many more', () => {
    expect(policyNewsWords(titled('A', 'B'))).toBe(`Model policy: 2 new proposals: A; B. ${TAIL}`)
    expect(policyNewsWords(titled('A', 'B', 'C'))).toBe(`Model policy: 3 new proposals: A; B; C. ${TAIL}`)
    expect(policyNewsWords(titled('A', 'B', 'C', 'D'))).toBe(`Model policy: 4 new proposals: A; B; C and 1 more. ${TAIL}`)
    expect(policyNewsWords(titled('A', 'B', 'C', 'D', 'E'))).toBe(`Model policy: 5 new proposals: A; B; C and 2 more. ${TAIL}`)
  })
})

describe('planWords: shepherdr models plan in words', () => {
  const CLAUDE: ChainEntry = { cli: 'Claude Code', model: 'claude-opus-5-5', effort: 'default' }
  const OFF_POS: ChainEntry = { cli: 'off', model: 'default', effort: 'default' }
  const OFF_WORDS = 'The model policy is off. The human turns it on in Settings → Models → Policy, or with shepherdr set models.policy suggest.'
  const HEAD = "Model policy: suggest, on the tasks' chain set Everywhere.\nThe chain now: 1. Claude Code claude-opus-5-5"
  const TO_APPLY = 'To apply one: shepherdr models plan apply <id> (dismiss <id> hides it for 30 days).'
  const view = (over: Partial<ModelPolicyView> = {}): ModelPolicyView => ({
    mode: 'suggest',
    modeLevel: 'all',
    level: 'all',
    chain: [CLAUDE, OFF_POS],
    proposals: [],
    notes: [],
    dismissed: 0,
    applied: [],
    at: NOW,
    ...over,
  })
  const applied = (n: number, over: Partial<PolicyApplied> = {}): PolicyApplied => ({ id: `admit:m${n}`, at: NOW - n * DAY, title: `Try m${n}`, writes: [], ...over })

  test('off says so, and lists what was applied when there is one', () => {
    expect(planWords(view({ mode: 'off' }), 'UTC')).toBe(OFF_WORDS)
    expect(planWords(view({ mode: 'off', applied: [applied(1)] }), 'UTC')).toBe(`${OFF_WORDS}\n\nApplied:\n2026-12-04 Try m1 (admit:m1) · shepherdr models plan undo admit:m1`)
  })

  test('suggest with no proposal says so, names the on positions only, and says where the chain is set', () => {
    expect(planWords(view(), 'UTC')).toBe(`${HEAD}\n\nNothing to propose now.`)
    const chain = [CLAUDE, { cli: 'Codex', model: 'default', effort: 'default' }, OFF_POS]
    expect(planWords(view({ level: 'machine', chain }), 'UTC')).toBe(
      "Model policy: suggest, on the tasks' chain set at this machine.\nThe chain now: 1. Claude Code claude-opus-5-5, 2. Codex its default model\n\nNothing to propose now.",
    )
    expect(planWords(view({ chain: [OFF_POS] }), 'UTC')).toContain('The chain now: no position is on.\n\nNothing to propose now.')
  })

  test('a proposal with a cap and a list: its reasons, the chain after it, what it writes, and how to apply it', () => {
    const admit: Proposal = {
      id: `admit:${MINIMAX}`,
      kind: 'admit',
      key: MINIMAX,
      title: 'Try opencode/minimax-free, a free model',
      why: ['It is free by its price.', 'It never ran here, so it starts with at most 1 at once.'],
      chain: [CLAUDE, { cli: 'OpenCode', model: 'opencode/minimax-free', effort: 'default' }],
      caps: [{ key: MINIMAX, cap: 1 }],
      allow: [{ kind: 'opencode', model: 'opencode/minimax-free' }],
    }
    expect(planWords(view({ level: 'machine', proposals: [admit] }), 'UTC')).toBe(
      [
        "Model policy: suggest, on the tasks' chain set at this machine.\nThe chain now: 1. Claude Code claude-opus-5-5",
        [
          ADMIT,
          'Try opencode/minimax-free, a free model',
          'It is free by its price.',
          'It never ran here, so it starts with at most 1 at once.',
          'The chain after: 1. Claude Code claude-opus-5-5, 2. OpenCode opencode/minimax-free',
          `Cap: ${MINIMAX} = 1`,
          'Adds opencode/minimax-free to opencode.models.',
        ].join('\n'),
        TO_APPLY,
      ].join('\n\n'),
    )
  })

  test('the notes come after the proposals, then how many are dismissed, then the applied ones', () => {
    expect(planWords(view({ notes: ['One note.', 'Another note.'], dismissed: 2 }), 'UTC')).toBe(`${HEAD}\n\nNothing to propose now.\n\nOne note.\nAnother note.\n\n2 dismissed.`)
  })

  test('the last five applied, newest first: undone ones name the day, the others the command that undoes them', () => {
    // applied oldest first; the newest, applied yesterday, is undone today
    const list = [applied(6), applied(5), applied(4), applied(3), applied(2), applied(1, { undone: NOW })]
    expect(planWords(view({ applied: list }), 'UTC')).toBe(
      [
        `${HEAD}\n\nNothing to propose now.`,
        [
          'Applied:',
          '2026-12-04 Try m1 (admit:m1) · undone 2026-12-05',
          '2026-12-03 Try m2 (admit:m2) · shepherdr models plan undo admit:m2',
          '2026-12-02 Try m3 (admit:m3) · shepherdr models plan undo admit:m3',
          '2026-12-01 Try m4 (admit:m4) · shepherdr models plan undo admit:m4',
          '2026-11-30 Try m5 (admit:m5) · shepherdr models plan undo admit:m5',
        ].join('\n'),
      ].join('\n\n'),
    )
  })

  test('the words of a live policy: its plan is what it proposes, the same as the view', () => {
    const policy = policyOf(suggesting(), withFree())
    const words = planWords(policy.view(NOW), 'UTC')
    expect(words).toContain(`${ADMIT}\nTry opencode/minimax-free, a free model`)
    expect(words).toContain(TO_APPLY)
  })
})
