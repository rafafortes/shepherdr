// The list of available models (`<cli>.models`) of every CLI in every list a machine shows: the pickers of Settings, the
// restart sheet, the Models table's choices, the Models summary (and its warning for patterns that match nothing), the
// Limits page's + column. The lists offer the models the setting keeps; a model it leaves out still shows where it has a
// cap, is configured or runs, and a pin or a recent pick of one never brings it back into a picker (opencode-scope-lists
// holds OpenCode's own cases, which are unchanged). What the Limits & usage table, the Summary and the + column list of it
// (shared/off-list.ts) is held for each CLI, with its list set and with all.
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { knownOf, entryPatterns } from '../server/live/limits-view.ts'
import { busyOff, fullyOff, leftOut, offModels, shownModels } from '../shared/off-list.ts'
import { modelsMatrix } from '../server/live/models-matrix.ts'
import { modelsSummary, type SummaryInput } from '../server/live/models-summary.ts'
import { type CliModels, opencodeList, parseAgy, SCOPED_CLIS, setModels, setScope, scopePatterns } from '../server/live/models.ts'
import { placeId } from '../server/live/places.ts'
import { restartClis, restartInfo } from '../server/live/restart.ts'
import { agentRow, Settings } from '../server/live/settings.ts'
import { modelKey, UsageLedger } from '../server/live/usage-ledger.ts'
import { tmp } from './tmp.ts'
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('scope-lists-pi-home')

/** a value the test needs to be there */
function must<T>(x: T | undefined | null): T {
  if (x === undefined || x === null) throw new Error('expected a value')
  return x
}

const NOW = Date.now()
const HOST = 'box'
const SPACES = [{ key: '~', name: 'home' }]
const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })

const CLAUDE: CliModels = {
  models: [m('claude-opus-5-5', 'Opus 5.5'), m('claude-sonnet-5-5', 'Sonnet 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')],
  others: [m('claude-opus-4-8', 'Opus 4.8')],
  efforts: [],
  default: 'claude-opus-5-5',
}
const CODEX: CliModels = { models: [m('gpt-6-sol'), m('gpt-6-luna'), m('gpt-5.6-sol')], efforts: [] }
const PI: CliModels = { models: ['spark/qwen3', 'opencode-go/deepseek-v4', 'opencode-go/glm-5', 'anthropic/claude-opus-5-5'].map((id) => m(id)), efforts: [] }
const AGY = must(
  parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)', 'claude-opus-5-5-high\tClaude Opus 5.5 (High)'].join('\n')),
)
const OPENCODE = opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid')])

/** what each CLI has, the list's patterns, the models they keep and leave out, as the summary keys them */
const CASES = {
  claude: { list: CLAUDE, patterns: 'claude-opus-*', kept: 'claude-opus-5-5', left: 'claude-haiku-5-5', provider: 'claude' },
  codex: { list: CODEX, patterns: 'gpt-6-*', kept: 'gpt-6-sol', left: 'gpt-5.6-sol', provider: 'codex' },
  pi: { list: PI, patterns: 'spark/*', kept: 'spark/qwen3', left: 'opencode-go/glm-5', provider: 'pi.spark' },
  agy: { list: AGY, patterns: 'gemini-*', kept: 'gemini-3.8-flash', left: 'claude-opus-5-5', provider: 'agy' },
  opencode: { list: OPENCODE, patterns: '*-free', kept: 'opencode/minimax-m3.1-flash-free', left: 'opencode/zen-paid', provider: 'opencode.opencode' },
} as const
type Kind = keyof typeof CASES

let restorePi = () => {}
/** every CLI's list as the tests give it; pi's own enabledModels let its first three models through */
function seed() {
  const dir = tmp('models-scope-lists-pi')
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledModels: ['spark/*', 'opencode-go/*'] }))
  const was = process.env.PI_CODING_AGENT_DIR
  process.env.PI_CODING_AGENT_DIR = dir
  restorePi = () => {
    if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = was
  }
  for (const [kind, c] of Object.entries(CASES)) setModels(kind, c.list)
}

afterEach(() => {
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
  restorePi()
  restorePi = () => {}
})

const keyOfModel = (kind: Kind, id: string) => modelKey(kind, id)

/** a cap of its own on the providers of a CLI's kept and left-out models: a provider with a cap lists every model its CLI offers */
const wholeCaps = (kind: Kind) => [...new Set([CASES[kind].kept, CASES[kind].left].map((id) => keyOfModel(kind, id)).map((k) => k.slice(0, k.indexOf('/'))))].map((p) => `${p}=9`).join(', ')

function summaryOf(machine: Record<string, string>, running: { kind: string; model: string }[] = []) {
  const s = new Settings({ everywhere: {}, machine, spaces: {} })
  const capped = entryPatterns(s, ['~'])
  const input: SummaryInput = {
    now: NOW,
    settings: s,
    host: HOST,
    spaces: SPACES,
    rows: [placeId.machine(HOST)],
    usage: new UsageLedger(tmp('models-scope-lists'), true),
    agents: running.map((r, i) => ({ key: `T-${i}/Agent`, kind: r.kind, model: r.model, status: 'working' })),
    tasks: [],
    watch: [],
    capped,
    // what counts toward the caps now: the agents running
    runs: running.map((r) => ({ key: keyOfModel(r.kind as Kind, r.model), space: '~' })),
  }
  return { s, sum: modelsSummary(input) }
}

for (const kind of Object.keys(CASES) as Kind[]) {
  const c = CASES[kind]
  describe(`${kind}.models in the lists a machine shows`, () => {
    test("the summary's provider lists the models the list keeps; one with a cap of its own still shows, and its provider is then in use", () => {
      seed()
      setScope(kind, scopePatterns(c.patterns))
      // a provider with a cap lists every model its CLI offers: the ones the list keeps
      const listed = summaryOf({ 'models.maxAtOnce': wholeCaps(kind) }).sum.providers.flatMap((p) => p.models.map((x) => x.key))
      expect(listed).toContain(keyOfModel(kind, c.kept))
      expect(listed).not.toContain(keyOfModel(kind, c.left))
      // a cap of its own on the model the list leaves out lists it, with the cap, and puts its provider in use
      const capped = summaryOf({ 'models.maxAtOnce': `${keyOfModel(kind, c.left)}=2` }).sum
      const leftProvider = must(capped.providers.find((p) => p.models.some((x) => x.key === keyOfModel(kind, c.left))))
      expect(leftProvider.idle).toBe(false)
      expect(must(leftProvider.models.find((x) => x.key === keyOfModel(kind, c.left))).atOnce.own).toMatchObject({ pattern: keyOfModel(kind, c.left).toLowerCase(), max: 2 })
    })

    test('the Models table and the + column offer the models the list keeps, plus the capped one, never the others', () => {
      seed()
      setScope(kind, scopePatterns(c.patterns))
      const { s, sum } = summaryOf({})
      const matrix = modelsMatrix(s, { host: HOST, name: 'box' }, SPACES)
      const known = knownOf(matrix, sum).map((k) => k.pattern)
      expect(known).toContain(keyOfModel(kind, c.kept).toLowerCase())
      expect(known).not.toContain(keyOfModel(kind, c.left).toLowerCase())
      // the catalog by the CLI's name lists the models a picker offers
      const catalog = Object.entries(matrix.catalog).find(([name]) => name.toLowerCase().startsWith(kind === 'agy' ? 'antigravity' : kind === 'claude' ? 'claude' : kind))?.[1]
      const offered = catalog?.models.map((x) => x.id) ?? []
      expect(offered).toContain(c.kept)
      expect(offered).not.toContain(c.left)
      // a model a cap names is a column of the Spaces table already: it keeps its words there, and the picker does not offer it
      const withCap = summaryOf({ 'models.maxAtOnce': `${keyOfModel(kind, c.left)}=2` })
      const capped = knownOf(modelsMatrix(withCap.s, { host: HOST, name: 'box' }, SPACES), withCap.sum)
      expect(capped.find((k) => k.pattern === keyOfModel(kind, c.left).toLowerCase())).toMatchObject({ kind: 'model', off: true })
      expect(capped.find((k) => k.pattern === keyOfModel(kind, c.kept).toLowerCase())?.off).toBeUndefined()
    })

    test("what the screens list: the model the list leaves out is behind its CLI's line, a provider the list offers nothing of is not drawn, and a run on it brings it back, marked", () => {
      seed()
      setScope(kind, scopePatterns(c.patterns))
      const left = keyOfModel(kind, c.left)
      const harness = kind
      // only a cap names the model the list leaves out: it is not among the rows, and it is behind the CLI's line
      const { sum } = summaryOf({ 'models.maxAtOnce': `${left}=2` })
      const provider = must(sum.providers.find((p) => p.models.some((x) => x.key === left)))
      expect(provider.models.find((x) => x.key === left)?.unavailable).toBe(true)
      expect(shownModels(provider.models).map((x) => x.key)).not.toContain(left)
      expect(offModels(provider.models).map((x) => x.key)).toEqual([left])
      expect(leftOut(sum.providers, harness).map((x) => x.m?.key)).toEqual([left])
      // a provider is not drawn when the list offers none of its models (pi's glm-5 is of a provider the list keeps nothing of)
      expect(fullyOff(provider)).toBe(provider.offered === 0)
      expect(provider.offered === 0).toBe(c.provider === 'pi.spark')
      // the models it does offer are listed as before
      const kept = must(sum.providers.find((p) => p.models.some((x) => x.key === keyOfModel(kind, c.kept)) || p.provider === c.provider))
      expect(kept).toBeTruthy()
      // a provider cap on a provider with no available model is something to say too, with the provider alone in the line
      if (provider.offered === 0) {
        const own = summaryOf({ 'models.maxAtOnce': `${left}=2, ${provider.provider}=3` }).sum
        expect(leftOut(own.providers, harness).map((x) => [x.p.provider, x.m?.key])).toEqual([
          [provider.provider, left],
          [provider.provider, undefined],
        ])
      }
      // an agent runs on it: it is listed again, marked, and nothing of it is behind the line
      const busy = summaryOf({ 'models.maxAtOnce': `${left}=2` }, [{ kind, model: c.left }]).sum
      const busyProvider = must(busy.providers.find((p) => p.models.some((x) => x.key === left)))
      const row = must(busyProvider.models.find((x) => x.key === left))
      expect(row.unavailable).toBe(true)
      expect(busyOff(row)).toBe(true)
      expect(shownModels(busyProvider.models).map((x) => x.key)).toContain(left)
      expect(leftOut(busy.providers, harness)).toEqual([])
      expect(fullyOff(busyProvider)).toBe(false)
    })

    test('a name no CLI lists any more, which a cap still holds, is off a list that is set, and listed as before when the list is all', () => {
      seed()
      const stale = keyOfModel(kind, kind === 'pi' || kind === 'opencode' ? `spark/stale-${kind}` : `stale-${kind}`)
      const staleSum = () => summaryOf({ 'models.maxAtOnce': `${stale}=0` }).sum
      const flagged = () =>
        staleSum()
          .providers.flatMap((p) => p.models)
          .find((x) => x.key.toLowerCase() === stale.toLowerCase())?.unavailable
      setScope(kind, scopePatterns(c.patterns))
      expect(flagged()).toBe(true)
      expect(leftOut(staleSum().providers, kind).map((x) => x.m?.key.toLowerCase())).toEqual([stale.toLowerCase()])
      // the CLI's own default model is never off, whatever the list says
      const own = keyOfModel(kind, 'default')
      const flagsOwn = summaryOf({ 'models.maxAtOnce': `${own}=2` })
        .sum.providers.flatMap((p) => p.models)
        .find((x) => x.key === own)?.unavailable
      expect(flagsOwn).toBeUndefined()
      setScope(kind, undefined)
      expect(flagged()).toBeUndefined()
      expect(leftOut(staleSum().providers, kind)).toEqual([])
    })

    test('with the list at all every model is listed and nothing changes: no line, no provider hidden, nothing marked', () => {
      seed()
      const keys = () => summaryOf({ 'models.maxAtOnce': wholeCaps(kind) }).sum.providers.flatMap((p) => p.models.map((x) => x.key))
      const before = keys()
      setScope(kind, scopePatterns('all'))
      expect(keys()).toEqual(before)
      expect(before).toContain(keyOfModel(kind, c.left))
      // what the screens list is what the summary lists
      const { s, sum } = summaryOf({ 'models.maxAtOnce': `${keyOfModel(kind, c.left)}=2` })
      expect(sum.providers.flatMap((p) => p.models).some((m) => m.unavailable)).toBe(false)
      for (const p of sum.providers) {
        expect(shownModels(p.models)).toEqual(p.models)
        expect(fullyOff(p)).toBe(false)
      }
      expect(leftOut(sum.providers, kind)).toEqual([])
      // and the + column marks none of its choices
      expect(knownOf(modelsMatrix(s, { host: HOST, name: 'box' }, SPACES), sum).some((k) => k.off)).toBe(false)
    })

    test("the pickers offer the models the list keeps; a pin or a recent pick of one it leaves out does not bring it back, a slot's own model stays", () => {
      seed()
      setScope(kind, scopePatterns(c.patterns))
      const picks = () => ({ pinned: [c.left], recent: [c.kept] })
      const row = (model: string) =>
        agentRow({ group: '', label: 'Model', key: 'task.model', value: model, text: true }, (k) => (k === 'task.agent' ? kind : k === 'task.model' ? model : 'default'), picks)
      const labels = (model: string) => (row(model).options ?? []).slice(1)
      const label = (id: string) => modelsMatrixLabel(kind, id)
      expect(labels('default')).toContain(label(c.kept))
      expect(labels('default')).not.toContain(label(c.left))
      // the model the slot names is offered, whatever the list says: never a stored value dropped
      expect(labels(c.left)).toContain(label(c.left))
      // the restart sheet is the same list, with the same rule for pins
      const sheet = must(restartClis([kind], picks).find((x) => x.kind === kind))
      expect(must(sheet.models).map((x) => x.id)).toContain(c.kept)
      expect(must(sheet.models).map((x) => x.id)).not.toContain(c.left)
      expect(sheet.pinned).toEqual([])
      // a model it is already on stays selectable in the sheet
      const info = restartInfo({ role: 'task', on: { kind, model: c.left }, want: { kind, model: c.kept }, kinds: [kind], working: false })
      expect(must(must(info.clis.find((x) => x.kind === kind)).models).map((x) => x.id)).toContain(c.left)
    })

    test('patterns that match no model keep every model on offer, and the summary warns once, naming the key', () => {
      seed()
      setScope(kind, scopePatterns('no-such-model-*'))
      const { sum } = summaryOf({})
      const warning = sum.warnings.filter((w) => w.id === `scope:${kind}`)
      expect(warning).toHaveLength(1)
      const first = must(warning[0])
      expect(first.level).toBe('note')
      expect(first.words).toContain(`${kind}.models (no-such-model-*) matches none of`)
      expect(first.fix).toContain('Available models')
      expect(summaryOf({ 'models.maxAtOnce': wholeCaps(kind) }).sum.providers.flatMap((p) => p.models.map((x) => x.key))).toContain(keyOfModel(kind, c.left))
      // patterns that keep some, or all, warn about nothing
      setScope(kind, scopePatterns(c.patterns))
      expect(summaryOf({}).sum.warnings.some((w) => w.id.startsWith('scope:'))).toBe(false)
      setScope(kind, undefined)
      expect(summaryOf({}).sum.warnings.some((w) => w.id.startsWith('scope:'))).toBe(false)
    })
  })
}

/** a model's label as its CLI names it, the way a picker shows it */
function modelsMatrixLabel(kind: Kind, id: string) {
  return CASES[kind].list.models.find((x) => x.id === id)?.label ?? id
}

describe('the extra Claude Code accounts in the lists', () => {
  test('claude.models narrows the models of every account the same way', () => {
    seed()
    setScope('claude', scopePatterns('claude-opus-*'))
    const { sum } = summaryOf({})
    expect(must(sum.providers.find((p) => p.provider === 'claude')).models.map((x) => x.key)).toEqual(['claude/claude-opus-5-5'])
  })
})
