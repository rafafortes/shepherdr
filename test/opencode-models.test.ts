// OpenCode's model keys and providers, where its calls and quotas land: its default model, the names it shows, the local
// servers it has, its models in words, and the Go plan's estimate that counts the calls of both CLIs (pi's and OpenCode's
// calls of one provider are one plan). Its calls are read from its own log copies by usage-feed (opencode-usage.test.ts).
import { describe, expect, test } from 'bun:test'
import { keyOf, labelOf, LOCAL, modelsSummary, providerName, type SummaryInput } from '../server/live/models-summary.ts'
import { opencodeList, setModels } from '../server/live/models.ts'
import { metaOfOpencode } from '../server/live/opencode.ts'
import { freeOf } from '../shared/model-catalog.ts'
import { opencodeEstimate } from '../server/live/quota-estimate.ts'
import { modelKey, HOUR, UsageLedger } from '../server/live/usage-ledger.ts'
import { Settings } from '../server/live/settings.ts'
import { placeId } from '../server/live/places.ts'
import { sameHarness } from '../server/live/restart.ts'
import { Profiles, ProfileStore } from '../server/live/profiles.ts'
import { tmp } from './tmp.ts'

const NOW = Date.now()
const GO = 'opencode-go/deepseek-v4.1-flash'
const ZEN = 'opencode/minimax-m3.1-flash-free'
const NV = 'nvidia/z-ai/glm-5.3-flash'
/** a model whose variants are OpenCode's own words (not the levels Shepherdr ranks) */
const THINK = 'opencode-go/mimo-v2.6-flash'
/** the key OpenCode's model id runs under: its harness and provider in front of the id */
const KEY = (id: string) => modelKey('opencode', id)

/** OpenCode's list as its models are kept, with the model it starts on */
const listed = (def?: string) =>
  opencodeList(
    [
      { id: GO, label: GO, efforts: ['high'] },
      { id: ZEN, label: ZEN, efforts: [] },
      { id: NV, label: NV, efforts: [] },
      { id: THINK, label: THINK, efforts: ['thinking', 'none'] },
    ],
    def,
  )

describe('OpenCode: its default model is the key of a model the CLI does not name', () => {
  test("a task or coordinator with OpenCode's own default counts on the model it starts on, not on a provider's unknown", () => {
    setModels('opencode', listed(GO))
    try {
      expect(keyOf('opencode')).toBe(KEY(GO))
      expect(keyOf('opencode', 'default')).toBe(KEY(GO))
      // a model it lists is kept as it is: its key is its provider's
      expect(keyOf('opencode', NV)).toBe(KEY(NV))
      expect(keyOf('opencode', ZEN)).toBe(KEY(ZEN))
    } finally {
      setModels('opencode', undefined)
    }
  })

  test('without a default OpenCode names, its own is unknown under its name (never another provider)', () => {
    setModels('opencode', listed())
    try {
      expect(keyOf('opencode')).toBe('opencode/unknown')
      expect(labelOf('opencode/unknown')).toBe('OpenCode default')
    } finally {
      setModels('opencode', undefined)
    }
  })

  test('a model keeps its provider as OpenCode writes it: the usage of a call is the key of its model, slashes and all', () => {
    expect(modelKey('opencode', NV)).toBe(KEY(NV))
    expect(modelKey('opencode', 'opencode-go/deepseek-v4.1-flash')).toBe(KEY(GO))
  })
})

describe('OpenCode: the names of its providers and models', () => {
  test('the providers OpenCode adds have their names; a provider with none gets its id in words', () => {
    expect(providerName('opencode.opencode')).toBe('OpenCode Zen (free)')
    expect(providerName('opencode.nvidia')).toBe('NVIDIA API')
    expect(providerName('opencode.opencode-go')).toBe('OpenCode Go')
    // no name in the map: its words capitalised, the acronyms upper-cased
    expect(providerName('someone-new')).toBe('Someone New')
    expect(providerName('pi.amd-tokenlab')).toBe('AMD TokenLab')
  })

  test("OpenCode's local servers are local: no quota is warned about for them; a cloud provider is not", () => {
    expect(LOCAL.has('lmstudio')).toBe(true)
    expect(LOCAL.has('ollama')).toBe(true)
    expect(providerName('opencode.ollama')).toBe('Ollama (local)')
    expect(LOCAL.has('nvidia')).toBe(false)
    expect(LOCAL.has('opencode')).toBe(false)
  })

  test("a model OpenCode lists is named as its list says, under its provider's row; one it does not list keeps its id", () => {
    setModels('opencode', listed(GO))
    try {
      expect(labelOf(KEY(GO))).toBe('deepseek-v4.1-flash')
      expect(labelOf(KEY(ZEN))).toBe('minimax-m3.1-flash-free')
      // not in OpenCode's list (nor pi's): its own id, under its provider
      expect(labelOf(KEY('nvidia/z-ai/glm-9'))).toBe('z-ai/glm-9')
      // Claude Code's and Codex's words are their own, whatever OpenCode lists under their names
      expect(labelOf('claude/claude-opus-5-5')).toBe('Opus 5.5')
    } finally {
      setModels('opencode', undefined)
    }
  })
})

describe('OpenCode Go: the calls of both CLIs are one plan', () => {
  test("pi's and OpenCode's calls of opencode-go land under one key, so one estimate counts both", () => {
    const dir = tmp('opencode-plan')
    const l = new UsageLedger(dir, true)
    // a pi call and an OpenCode call of the same model, both an hour ago
    l.count('T-1/Agent', modelKey('pi', GO), { id: 'pi-1', at: NOW - HOUR, tokens: 300, cost: 0.2 }, NOW)
    l.count('T-2/Agent', modelKey('opencode', GO), { id: 'oc-1', at: NOW - HOUR, tokens: 700, cost: 0.5 }, NOW)
    // an OpenCode Zen call is not the Go plan's
    l.count('T-2/Agent', modelKey('opencode', ZEN), { id: 'zen-1', at: NOW - HOUR, tokens: 9999 }, NOW)
    const est = opencodeEstimate(l, NOW)!
    expect(est.windows.find((w) => w.name === '5 h')).toMatchObject({ used: 1000, cost: 0.7 })
    expect(est.windows.find((w) => w.name === 'Week')).toMatchObject({ used: 1000 })
  })

  test('a provider OpenCode adds (Zen, NVIDIA) gets a row of its own with its models, and no quota', () => {
    const dir = tmp('opencode-rows')
    const l = new UsageLedger(dir, true)
    l.count('T-1/Agent', modelKey('opencode', ZEN), { id: 'z1', at: NOW - HOUR, tokens: 50 }, NOW)
    l.count('T-1/Agent', modelKey('opencode', NV), { id: 'n1', at: NOW - HOUR, tokens: 80 }, NOW)
    setModels('opencode', listed(GO))
    try {
      const input: SummaryInput = {
        now: NOW,
        settings: new Settings({ everywhere: {}, machine: {}, spaces: {} }),
        host: 'box',
        spaces: [{ key: '~', name: 'home' }],
        rows: [placeId.machine('box')],
        usage: l,
        agents: [],
        tasks: [],
        watch: [],
      }
      const sum = modelsSummary(input)
      const zen = sum.providers.find((p) => p.provider === 'opencode.opencode')!
      expect(zen).toMatchObject({ name: 'OpenCode Zen (free)', local: false })
      expect(zen.models.map((m) => m.label)).toEqual(['minimax-m3.1-flash-free'])
      expect(zen.quota).toBeUndefined()
      expect(sum.providers.find((p) => p.provider === 'opencode.nvidia')).toMatchObject({ name: 'NVIDIA API' })
    } finally {
      setModels('opencode', undefined)
    }
  })
})

describe('OpenCode: its model and variant are kept, compared and written like the others', () => {
  test('a Settings write takes an OpenCode model by its id and a variant its model has; another model or level is refused, and it says what fits', () => {
    setModels('opencode', listed(GO))
    try {
      const s = new Settings()
      expect(s.set('task.agent', 'OpenCode').ok).toBe(true)
      expect(s.set('task.model', GO).ok).toBe(true)
      expect(s.set('task.effort', 'high').ok).toBe(true)
      expect(s.set('task.effort', 'low')).toMatchObject({ ok: false, error: expect.stringContaining('takes default · high') })
      // a variant of its own words is taken by a model that has it, and only by that model
      expect(s.set('task.model', THINK).ok).toBe(true)
      expect(s.set('task.effort', 'thinking').ok).toBe(true)
      expect(s.set('task.effort', 'Thinking')).toMatchObject({ ok: false })
      expect(s.set('task.effort', 'default').ok).toBe(true)
      expect(s.set('task.model', GO).ok).toBe(true)
      expect(s.set('task.model', 'opencode/nope')).toMatchObject({ ok: false, error: expect.stringContaining('OpenCode has no model opencode/nope') })
      // the models with no variant take no effort at all
      expect(s.set('task.model', ZEN).ok).toBe(true)
      expect(s.set('task.effort', 'high')).toMatchObject({ ok: false, error: expect.stringContaining('has no effort levels') })
    } finally {
      setModels('opencode', undefined)
    }
  })

  test('two OpenCode harnesses are the same when their model and variant are: a default level is the model without one', () => {
    setModels('opencode', listed(GO))
    try {
      expect(sameHarness({ kind: 'opencode', model: GO, effort: 'high' }, { kind: 'opencode', model: GO, effort: 'high' })).toBe(true)
      expect(sameHarness({ kind: 'opencode', model: GO }, { kind: 'opencode', model: GO, effort: 'default' })).toBe(true)
      expect(sameHarness({ kind: 'opencode', model: GO, effort: 'high' }, { kind: 'opencode', model: GO })).toBe(false)
      expect(sameHarness({ kind: 'opencode', model: GO }, { kind: 'opencode', model: ZEN })).toBe(false)
      // the same model and variant on Claude Code or pi is another CLI
      expect(sameHarness({ kind: 'opencode', model: GO }, { kind: 'pi', model: GO })).toBe(false)
    } finally {
      setModels('opencode', undefined)
    }
  })
})

describe('OpenCode values in a profile round-trip: saved as written, applied and undone as they were', () => {
  test('a profile of OpenCode models and variants restores exactly what was saved', () => {
    setModels('opencode', listed(GO))
    try {
      const s = new Settings({
        everywhere: { 'task.agent': 'OpenCode', 'task.model': GO, 'task.effort': 'high' },
        machine: {},
        spaces: { gtm: { 'reviewer.agent': 'OpenCode', 'reviewer.model': THINK, 'reviewer.effort': 'thinking' } },
      })
      const spaces = [
        { key: 'gtm', name: 'gtm' },
        { key: '~', name: 'home' },
      ]
      const p = new Profiles(
        new ProfileStore(true),
        () => ({ settings: s, machine: { host: 'box', name: 'box' }, spaces }),
        () => undefined,
      )
      expect(p.save('opencode-day')).toMatchObject({ ok: true })
      // the day moves on: another model and variant everywhere, then the profile is applied back
      expect(s.set('task.model', ZEN).ok).toBe(true)
      expect(s.set('task.effort', 'default').ok).toBe(true)
      expect(s.set('reviewer.model', NV, { space: 'gtm' }).ok).toBe(true)
      const r = p.apply('opencode-day')
      expect(r).toMatchObject({ ok: true, refused: [] })
      expect(s.get('task.agent')).toBe('OpenCode')
      expect(s.get('task.model')).toBe(GO)
      expect(s.get('task.effort')).toBe('high')
      expect(s.get('reviewer.model', 'gtm')).toBe(THINK)
      expect(s.get('reviewer.effort', 'gtm')).toBe('thinking')
      // and undone: the values before the apply are back
      expect(p.undo()).toMatchObject({ ok: true })
      expect(s.get('task.model')).toBe(ZEN)
      expect(s.get('reviewer.model', 'gtm')).toBe(NV)
    } finally {
      setModels('opencode', undefined)
    }
  })
})

describe("OpenCode's price facts on a model (metaOfOpencode, from its model.list answer)", () => {
  // three models as `opencode api --standalone model.list` answers them, trimmed to the fields the meta reads
  const FREE_BY_COST = {
    id: 'subq-savant-1.4-free',
    providerID: 'opencode',
    cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
    status: 'beta',
    limit: { context: 4194304, output: 4194304 },
    time: { released: 1796342400000 },
  }
  const FREE_NO_SUFFIX = {
    id: 'big-pickle',
    providerID: 'opencode',
    cost: [{ input: 0, output: 0, cache: { read: 0, write: 0 } }],
    status: 'active',
    limit: { context: 200000, input: 160000, output: 32000 },
    time: { released: 1760659200000 },
  }
  const PAID_TIERED = {
    id: 'claude-haiku-5-5',
    providerID: 'anthropic',
    cost: [
      { input: 0.1, output: 0.5, cache: { read: 0.01, write: 0.125 } },
      { tier: { type: 'context', size: 100000 }, input: 0.5, output: 2.5, cache: { read: 0.05, write: 0.625 } },
    ],
    status: 'active',
    limit: { context: 1000000, output: 128000 },
    time: { released: 1791331200000 },
  }

  test('a free model keeps its cost, context, status and release; freeOf says it is free by its price, not its name', () => {
    const meta = metaOfOpencode(FREE_BY_COST)
    expect(meta).toEqual({ cost: { input: 0, output: 0 }, context: 4194304, status: 'beta', released: 1796342400000 })
    expect(freeOf('subq-savant-1.4-free', meta)).toBe('cost')
  })

  test('a model at no cost with no -free in its id is free by its price too', () => {
    expect(metaOfOpencode(FREE_NO_SUFFIX)).toEqual({ cost: { input: 0, output: 0 }, context: 200000, status: 'active', released: 1760659200000 })
    expect(freeOf('big-pickle', metaOfOpencode(FREE_NO_SUFFIX))).toBe('cost')
  })

  test('a paid model keeps the price of its first tier, the base one; it is paid', () => {
    const meta = metaOfOpencode(PAID_TIERED)
    expect(meta?.cost).toEqual({ input: 0.1, output: 0.5 })
    expect(freeOf('claude-haiku-5-5', meta)).toBeUndefined()
  })

  test('a field missing or of another type is left out; nothing useful at all is undefined, and never an error', () => {
    expect(metaOfOpencode({ cost: { input: 0.5, output: 1 } })).toEqual({ cost: { input: 0.5, output: 1 } })
    expect(metaOfOpencode({ cost: [{ input: 'free', output: 0 }], limit: { context: '1M' }, status: 3, time: 'soon' })).toBeUndefined()
    expect(metaOfOpencode({ cost: 'free', limit: null, time: { released: Number.NaN } })).toBeUndefined()
    expect(metaOfOpencode({ id: 'no-facts' })).toBeUndefined()
    expect(metaOfOpencode(null)).toBeUndefined()
    expect(metaOfOpencode('a model')).toBeUndefined()
  })
})
