// `<cli>.models = none`: a CLI that offers no model on this machine, for each of the five chat CLIs (claude, codex, pi, opencode,
// agy). The word alone is a list of its own (never an empty list, which means every model): every model of the CLI, every name
// outside its catalog and the CLI's own default (the key `<cli>/unknown`) are unavailable, no new agent starts on it, and the
// screens that list providers and models draw none of it, with what a cap or usage still says behind its one closed line. Each
// CLI has its own block; where one differs the block says how: Claude Code's accounts follow its list, pi's models outside its
// enabledModels, OpenCode's and pi's providers, Antigravity's efforts inside its ids.
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { agentRow, CATALOG, refuse, Settings } from '../server/live/settings.ts'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import { allBlocked, blockedOnly, blockedWords, capWords, choose, waitShort, waitWords } from '../server/live/engine/choose.ts'
import { entryPatterns, knownOf, queueView } from '../server/live/limits-view.ts'
import { applyMove, availableView, movePlan, type AvailableInput } from '../server/live/models-available.ts'
import { modelsMatrix } from '../server/live/models-matrix.ts'
import { keyOf, modelsSummary, type SummaryInput } from '../server/live/models-summary.ts'
import {
  excludedKey,
  excludedModel,
  findModel,
  isNone,
  knowsModels,
  modelsOf,
  NONE,
  noModels,
  noModelsKey,
  notOffered,
  opencodeList,
  parseAgy,
  scopePatterns,
  scopeView,
  SCOPE_KEYS,
  SCOPED_CLIS,
  setModels,
  setScope,
  type CliModels,
} from '../server/live/models.ts'
import { placeId } from '../server/live/places.ts'
import { restartClis, restartInfo } from '../server/live/restart.ts'
import { roomOf } from '../server/live/rooms.ts'
import { modelKey, providerOf, UsageLedger } from '../server/live/usage-ledger.ts'
import { writeJson } from '../server/store.ts'
import { NO_MODELS, UNAVAILABLE } from '../shared/model-caps.ts'
import { busyOff, fullyOff, leftOut, offModels, shownModels } from '../shared/off-list.ts'
import { controlsOf, firstPickable, pickable } from '../src/chain-view.ts'
import { tmp } from './tmp.ts'
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('none-list-pi-home')

/** a value the test needs to be there */
function must<T>(x: T | undefined | null): T {
  if (x === undefined || x === null) throw new Error('expected a value')
  return x
}

const NOW = Date.now()
const HOST = 'box'
const SPACES = [{ key: '~', name: 'home' }]
const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })

const CLAUDE: CliModels = { models: [m('claude-opus-5-5', 'Opus 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')], others: [m('claude-opus-4-8', 'Opus 4.8')], efforts: [], default: 'claude-opus-5-5' }
const CODEX: CliModels = { models: [m('gpt-6-sol'), m('gpt-5.6-sol')], others: [m('gpt-5.5-hidden')], efforts: [] }
const PI: CliModels = { models: ['spark/qwen3', 'opencode-go/glm-5', 'anthropic/claude-opus-5-5'].map((id) => m(id)), efforts: [] }
const OPENCODE = opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid')])
const AGY = must(
  parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)', 'claude-opus-5-5-high\tClaude Opus 5.5 (High)'].join('\n')),
)

/** per CLI: what it has, its name in Settings and on screen, a model of its list, a name outside its list (older, or outside pi's
 *  enabledModels), another CLI to be a backup, and the provider of a model of it */
const CASES = {
  claude: { list: CLAUDE, agent: 'Claude Code', name: 'Claude Code', model: 'claude-opus-5-5', outside: 'claude-opus-4-8', other: 'Codex', provider: 'claude' },
  codex: { list: CODEX, agent: 'Codex', name: 'Codex', model: 'gpt-6-sol', outside: 'gpt-5.5-hidden', other: 'Claude Code', provider: 'codex' },
  pi: { list: PI, agent: 'pi', name: 'pi', model: 'spark/qwen3', outside: 'anthropic/claude-opus-5-5', other: 'Codex', provider: 'pi.spark' },
  opencode: { list: OPENCODE, agent: 'OpenCode', name: 'OpenCode', model: 'opencode/zen-paid', outside: 'opencode/never-listed', other: 'Codex', provider: 'opencode.opencode' },
  agy: { list: AGY, agent: 'Antigravity', name: 'Antigravity', model: 'gemini-3.8-flash', outside: 'gemini-never-listed', other: 'Codex', provider: 'agy' },
} as const
type Kind = keyof typeof CASES

let restorePi = () => {}
/** every CLI's list as the test gives it; pi's own enabledModels let its first two models through */
function seed() {
  const dir = tmp('none-list-pi')
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledModels: ['spark/*', 'opencode-go/*'] }))
  const was = process.env.PI_CODING_AGENT_DIR
  process.env.PI_CODING_AGENT_DIR = dir
  restorePi = () => {
    if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = was
  }
  for (const [kind, c] of Object.entries(CASES)) setModels(kind, c.list)
  setModels('codex', CODEX)
}

afterEach(() => {
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
  setAccountsForTest(undefined)
  writeJson('settings.json', {})
  restorePi()
  restorePi = () => {}
})

const keyOfModel = (kind: Kind, id: string) => modelKey(kind, id)
/** the key of the CLI's own default: a model its logs never named */
const defaultKey = (kind: Kind) => modelKey(kind, 'default')
const fresh = (seedWith: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seedWith })

function summaryOf(machine: Record<string, string>, running: { kind: string; model?: string }[] = []) {
  const s = fresh({ machine })
  // as the live source builds it: a provider or a model a models.maxAtOnce entry names is listed even when nothing else uses it
  const patterns = entryPatterns(s, ['~'])
  const input: SummaryInput = {
    now: NOW,
    settings: s,
    host: HOST,
    spaces: SPACES,
    rows: [placeId.machine(HOST)],
    usage: new UsageLedger(tmp('none-list'), true),
    agents: running.map((r, i) => ({ key: `T-${i}/Agent`, kind: r.kind, ...(r.model ? { model: r.model } : {}), status: 'working' })),
    tasks: [],
    watch: [],
    // what counts toward the caps now: the agents running
    runs: running.map((r) => ({ key: modelKey(r.kind, r.model), space: '~' })),
    providers: patterns.map(providerOf),
    capped: patterns,
  }
  return { s, sum: modelsSummary(input) }
}

describe('none is a list of its own', () => {
  test('the word alone, any case, is no model at all; empty and all are still every model; patterns are unchanged', () => {
    expect(scopePatterns('none')).toBe(NONE)
    expect(scopePatterns(' NONE ')).toBe(NONE)
    expect(isNone(scopePatterns('none'))).toBe(true)
    expect(scopePatterns('')).toBeUndefined()
    expect(scopePatterns('all')).toBeUndefined()
    expect(isNone(scopePatterns('all'))).toBe(false)
    expect(scopePatterns('gpt-6*, GPT-5.6-sol')).toEqual(['gpt-6*', 'gpt-5.6-sol'])
    expect(isNone(scopePatterns('gpt-6*'))).toBe(false)
    // an empty list of patterns is not none: the object is its own thing, so no test of a list's length can read it as all
    expect(isNone([])).toBe(false)
  })

  test('none beside anything else is refused, with a message that says what to write', () => {
    expect(() => scopePatterns('none, gpt-6*')).toThrow('Write none on its own, or the patterns without it.')
    expect(() => scopePatterns('gpt-6* none')).toThrow('Write none on its own, or the patterns without it.')
    expect(() => scopePatterns('all, *-free')).toThrow('Write all on its own, or the patterns without it.')
    expect(() => scopePatterns('all none')).toThrow('Write all or none on its own, or the patterns without them.')
    expect(() => scopePatterns('none, none')).toThrow('Write none on its own')
  })

  test('every list takes none through Settings (Everywhere or this machine, never a space), and refuses it mixed', () => {
    const s = fresh()
    expect(SCOPE_KEYS).toHaveLength(5)
    for (const key of SCOPE_KEYS) {
      expect(refuse(key, 'none')).toBeUndefined()
      expect(refuse(key, 'None')).toBeUndefined()
      expect(refuse(key, 'none, a*')).toBe('Write none on its own, or the patterns without it.')
      expect(refuse(key, 'all none')).toContain('all or none')
      expect(s.set(key, 'none', 'machine').ok).toBe(true)
      expect(s.pick(key, 'machine')).toEqual({ value: 'none', from: 'machine' })
      expect(s.set(key, 'none', 'all').ok).toBe(true)
      expect(s.set(key, 'none', { space: 'web' }).ok).toBe(false)
      expect(s.set(key, 'a*, none', 'machine').ok).toBe(false)
    }
    // the rows say it too: Settings → Available models' lists (not the OpenRouter switch beside them) and OpenCode's own row
    const hints = [...must(CATALOG.find((x) => x.name === 'Available models')).rows.filter((r) => r.key.endsWith('.models')), ...must(CATALOG.find((x) => x.name === 'OpenCode')).rows].map(
      (r) => r.hint ?? '',
    )
    for (const hint of hints) expect(hint).toContain('none: no model at all')
  })
})

for (const kind of Object.keys(CASES) as Kind[]) {
  const c = CASES[kind]
  const key = `${kind}.models`
  /** the CLI's keys a start can name: a model of its list, one outside it, a stale name, and its own default */
  const keys = () => [keyOfModel(kind, c.model), keyOfModel(kind, c.outside), keyOfModel(kind, 'stale-name-9'), defaultKey(kind)]
  /** a model of another CLI, for a chain's backup */
  const elsewhere = kind === 'codex' ? 'claude/claude-opus-5-5' : 'codex/gpt-6-sol'
  /** every role on another CLI, no backup: nothing of the table names this one (the defaults put Claude Code on the coordinators, Codex on the reviewer and on a backup) */
  const away = { 'task.agent': c.other, 'task.fallback': 'off', 'coordinator.agent': c.other, 'reviewer.agent': c.other }
  /** the primary of the tasks on this CLI with no model set, the coordinators elsewhere */
  const mine = { ...away, 'task.agent': c.agent, 'task.model': 'default' }

  describe(`${kind}.models = none`, () => {
    test('every model, every other name and its own default are unavailable, by Settings; all brings them back', () => {
      seed()
      writeJson('settings.json', {})
      const live = new Settings()
      // before: a list that keeps its model leaves the name outside it as it was, and the default is never off
      expect(live.set(key, c.model, 'machine').ok).toBe(true)
      expect(excludedKey(defaultKey(kind))).toBe(false)
      expect(notOffered(defaultKey(kind))).toBe(false)
      expect(noModels(kind)).toBe(false)
      expect(live.set(key, 'none', 'machine').ok).toBe(true)
      expect(noModels(kind)).toBe(true)
      for (const k of keys()) {
        expect(excludedKey(k)).toBe(true)
        expect(notOffered(k)).toBe(true)
        expect(noModelsKey(k)).toBe(true)
      }
      expect(excludedModel(kind, c.model)).toBe(true)
      expect(excludedModel(kind, undefined)).toBe(true)
      expect(excludedModel(kind, 'default')).toBe(true)
      // it offers no model: its list is empty, and the models it had are kept by id (a name on screen, a restart that names one)
      const got = must(modelsOf(kind))
      expect(got.models).toEqual([])
      expect(findModel(kind, c.model)?.id).toBe(c.model)
      // a CLI that has listed its models still knows them (it must not read as one that takes any id)
      expect(knowsModels(kind)).toBe(true)
      const view = must(scopeView(kind))
      expect(view.none).toBe(true)
      expect(view.unmatched).toBe(false)
      expect(view.excluded.map((x) => x.id)).toEqual(view.universe.map((x) => x.id))
      expect(view.universe.length).toBeGreaterThan(0)
      // another CLI is untouched
      const other = kind === 'codex' ? 'claude' : 'codex'
      expect(excludedKey(modelKey(other, 'gpt-6-sol'))).toBe(false)
      expect(noModelsKey(modelKey(other, 'gpt-6-sol'))).toBe(false)
      // all: everything is back
      expect(live.set(key, 'all', 'machine').ok).toBe(true)
      expect(noModels(kind)).toBe(false)
      for (const k of keys()) {
        expect(excludedKey(k)).toBe(false)
        expect(notOffered(k)).toBe(false)
      }
      expect(must(modelsOf(kind)).models.length).toBeGreaterThan(0)
      // an empty text is every model as well (a settings file from before none)
      expect(live.set(key, 'none', 'machine').ok).toBe(true)
      expect(live.set(key, '', 'machine').ok).toBe(true)
      expect(noModels(kind)).toBe(false)
    })

    test('a seeded world keeps its own: it never sets the live list', () => {
      seed()
      fresh({ machine: { [key]: 'none' } })
      expect(noModels(kind)).toBe(false)
    })

    test('the choice skips an entry on it, takes the next one, and never waits for a chain that has only it', () => {
      seed()
      setScope(kind, NONE)
      const input = { space: 'app', runs: [], machine: [], own: [], unavailable: excludedKey, noModels: noModelsKey }
      // a model of it, or its own default (an entry with no model set): both are skipped, with the CLI named
      for (const mine of [keyOfModel(kind, c.model), defaultKey(kind)]) {
        const chosen = choose({
          ...input,
          options: [
            { harness: 'mine', key: mine },
            { harness: 'next', key: elsewhere },
          ],
        })
        expect(chosen).toEqual({ harness: 'next', index: 1, skipped: [{ harness: 'mine', why: 'blocked', name: kind, unavailable: true, noModels: true }] })
      }
      // only it in the chain: nothing starts, and nothing can free up (blocked, not full): the held row says the CLI offers no model
      const wait = choose({ ...input, options: [{ harness: 'mine', key: defaultKey(kind) }] })
      if (!('wait' in wait)) throw new Error('expected a wait')
      expect(blockedOnly(wait)).toBe(true)
      expect(allBlocked(wait.wait)).toBe(true)
      expect(blockedWords(wait.wait)).toEqual({
        is: NO_MODELS,
        fix: 'change its agent or the available models',
        at: ' in Settings → Models',
        row: `Blocked: every model it may use is ${NO_MODELS}`,
      })
      expect(NO_MODELS).toBe('on a CLI that offers no model')
      expect(waitWords(wait.wait, { words: () => `${c.name} (default)` })).toBe(`${c.name} (default) (its CLI offers no model)`)
      expect(waitShort(wait.wait)).toBe(`${kind} not available`)
      expect(capWords(must(wait.wait[0]))).toBe(`${kind} offers no model (its available models list is none)`)
      // with a 0 beside it, both are said
      const mixed = choose({
        ...input,
        machine: [{ pattern: elsewhere.slice(0, elsewhere.indexOf('/')), max: 0 }],
        options: [
          { harness: 'mine', key: defaultKey(kind) },
          { harness: 'next', key: elsewhere },
        ],
      })
      if (!('wait' in mixed)) throw new Error('expected a wait')
      expect(blockedWords(mixed.wait).is).toBe(`blocked (0 allowed, or ${NO_MODELS})`)
      // and with a model its list leaves out beside it, the two ways of being unavailable are told apart
      const listed = choose({
        ...input,
        unavailable: (k) => excludedKey(k) || k === elsewhere,
        noModels: (k) => noModelsKey(k) && k !== elsewhere,
        options: [
          { harness: 'mine', key: defaultKey(kind) },
          { harness: 'next', key: elsewhere },
        ],
      })
      if (!('wait' in listed)) throw new Error('expected a wait')
      expect(blockedWords(listed.wait).is).toBe(`${UNAVAILABLE} or ${NO_MODELS}`)
    })

    test("the restart sheet's room says the CLI offers no model", () => {
      seed()
      setScope(kind, NONE)
      const room = roomOf(defaultKey(kind), { space: 'app', runs: [], machine: [], own: [], unavailable: excludedKey, noModels: noModelsKey })
      expect(room).toMatchObject({ state: 'blocked', short: 'Not available', words: `${kind.charAt(0).toUpperCase()}${kind.slice(1)} offers no model (its available models list is none).` })
      // another CLI has room as ever
      expect(roomOf(elsewhere, { space: 'app', runs: [], machine: [], own: [], unavailable: excludedKey, noModels: noModelsKey }).state).toBe('room')
    })

    test('the summary draws none of it: no provider, no model, and what a cap names is behind its CLI’s one closed line', () => {
      seed()
      setScope(kind, NONE)
      const model = keyOfModel(kind, c.model)
      const provider = model.slice(0, model.indexOf('/'))
      const { sum } = summaryOf({ ...away, 'models.maxAtOnce': `${model}=2, ${provider}=3` })
      const drawn = sum.providers.filter((p) => p.harness === kind)
      expect(drawn.length).toBeGreaterThan(0)
      for (const p of drawn) {
        expect(p.noModels).toBe(true)
        expect(p.models.every((x) => x.unavailable)).toBe(true)
        expect(fullyOff(p)).toBe(true)
        expect(shownModels(p.models)).toEqual([])
      }
      // the CLI's one line: the capped model, and its provider's own cap as one entry
      expect(leftOut(sum.providers, kind).map((x) => [x.p.provider, x.m?.key])).toEqual([
        [provider, model],
        [provider, undefined],
      ])
      // every other CLI is drawn as before
      expect(sum.providers.filter((p) => p.harness !== kind).every((p) => !p.noModels)).toBe(true)
      // and a CLI with nothing naming it has no provider at all
      expect(summaryOf(away).sum.providers.filter((p) => p.harness === kind)).toEqual([])
      // a provider cap alone, with no model named, is not drawn either: its entry is behind the line
      const only = summaryOf({ ...away, 'models.maxAtOnce': `${provider}=3` }).sum
      const row = must(only.providers.find((p) => p.provider === provider))
      expect(row.models).toEqual([])
      expect(fullyOff(row)).toBe(true)
      expect(leftOut(only.providers, kind).map((x) => [x.p.provider, x.m?.key])).toEqual([[provider, undefined]])
    })

    test("the CLI's own default is covered: it is unavailable, behind the line, and a row, marked, while an agent runs on it", () => {
      seed()
      setScope(kind, NONE)
      // an agent that never named its model runs on the CLI's default key
      const running = summaryOf(away, [{ kind }]).sum
      const ranOn = must(running.providers.flatMap((p) => p.models).find((x) => x.now.agents > 0))
      expect(ranOn.unavailable).toBe(true)
      expect(busyOff(ranOn)).toBe(true)
      expect(fullyOff(must(running.providers.find((p) => p.models.includes(ranOn))))).toBe(false)
      expect(leftOut(running.providers, kind)).toEqual([])
      // idle, the default key a slot names is behind the line with the rest: nothing draws it
      const slot = summaryOf(mine).sum
      const named = slot.providers.filter((p) => p.harness === kind)
      expect(named.length).toBeGreaterThan(0)
      for (const p of named) expect(fullyOff(p)).toBe(true)
      expect(leftOut(slot.providers, kind).map((x) => x.m?.key)).toEqual([keyOf(kind)])
    })

    test('the warnings: a slot on it is a note, a role with nothing else is a risk, with no model set too, and a backup elsewhere keeps it a note', () => {
      seed()
      setScope(kind, NONE)
      const only = summaryOf(mine).sum
      const risk = only.warnings.find((w) => w.id === 'blocked:~:task')
      expect(risk).toMatchObject({ level: 'risk', words: `Tasks in home can never start: every model is ${NO_MODELS}.`, go: { slot: 'task.0' } })
      expect(risk?.fix).toContain('Pick a CLI that offers a model for it')
      const note = only.warnings.find((w) => w.id === 'unavailable:~:task:0')
      expect(note).toMatchObject({ level: 'note', go: { slot: 'task.0' } })
      expect(note?.words).toBe(`Tasks · Primary in home is on ${c.name}, which offers no model: no agent starts on it, and the next one in its chain takes its place.`)
      expect(note?.fix).toBe('Pick another CLI for it, or make a model of this one available in Models → Available models.')
      // a backup on another CLI: the role can start, so it is a note about the slot only
      const backed = summaryOf({ ...mine, 'task.fallback': c.other }).sum
      expect(backed.warnings.some((w) => w.id === 'blocked:~:task')).toBe(false)
      expect(backed.warnings.filter((w) => w.id.startsWith('unavailable:')).map((w) => w.id)).toEqual(['unavailable:~:task:0'])
      // beside a 0 on the other CLI the risk names both
      const zero = summaryOf({ ...mine, 'task.fallback': c.other, 'models.maxAtOnce': `${c.other === 'Codex' ? 'codex' : 'claude'}=0` }).sum
      expect(zero.warnings.find((w) => w.id === 'blocked:~:task')?.words).toBe(`Tasks in home can never start: every model is blocked or ${NO_MODELS}.`)
      // agents still running on it are said to keep running
      const running = summaryOf(away, [{ kind }, { kind }]).sum
      const note2 = running.warnings.find((w) => w.id.startsWith('unavailable-running:'))
      expect(note2?.words).toMatch(new RegExp(`is on ${c.name}, which offers no model, and 2 agents still run on it: they keep running; nothing new starts on it\\.$`))
      // all: none of it
      setScope(kind, undefined)
      expect(summaryOf(mine).sum.warnings.some((w) => w.id.startsWith('unavailable') || w.id.startsWith('blocked'))).toBe(false)
    })

    test('the Models table marks a slot on it not available, with no model set too; the + column and the pickers do not offer it', () => {
      seed()
      setScope(kind, NONE)
      const s = fresh({ machine: { ...mine, 'task.fallback': c.other } })
      const matrix = modelsMatrix(s, { host: HOST, name: HOST }, SPACES)
      const row = must(matrix.rows.find((r) => r.kind === 'machine'))
      const steps = must(row.chains.task).steps
      expect(steps[0]?.mark).toEqual({ why: 'unavailable' })
      expect(steps[1]?.mark).toBeUndefined()
      // the CLI's catalog says it offers no model, and the editors leave it out of a new choice
      const entry = must(matrix.catalog[c.name])
      expect(entry.none).toBe(true)
      expect(entry.models).toEqual([])
      expect(entry.known).toBe(true)
      const other = Object.entries(matrix.catalog).find(([name]) => name !== c.name)
      expect(must(other)[1].none).toBeUndefined()
      expect(pickable(matrix, c.name)).toBe(false)
      expect(pickable(matrix, must(other)[0])).toBe(true)
      expect(pickable(matrix, 'off')).toBe(false)
      const slot = must(matrix.slots.find((x) => x.id === 'task.1'))
      // a slot that names it keeps it in its list; another slot does not offer it
      expect(must(controlsOf(matrix, row, { slot: must(matrix.slots.find((x) => x.id === 'task.0')) })[0]).options).toContain(c.name)
      const elsewhereRow = { ...row, values: { ...row.values, [slot.cli]: { ...must(row.values[slot.cli]), value: c.other } } }
      expect(must(controlsOf(matrix, elsewhereRow, { slot })[0]).options).not.toContain(c.name)
      expect(must(controlsOf(matrix, elsewhereRow, { slot })[0]).options).toContain(c.other)
      // a new entry starts on the CLI before it, unless that offers no model; off stays off
      expect(firstPickable(matrix, slot, c.name)).not.toBe(c.name)
      expect(firstPickable(matrix, slot, c.name)).not.toBe('off')
      expect(firstPickable(matrix, slot, c.other)).toBe(c.other)
      expect(firstPickable(matrix, slot, 'off')).toBe('off')
      expect(firstPickable(matrix, slot, undefined)).not.toBe(c.name)
      // the + column offers no provider or model of it: what it still knows of it (a name a cap or a slot holds) is marked off
      const known = knownOf(matrix, summaryOf({ ...away, 'models.maxAtOnce': `${keyOfModel(kind, c.model)}=2` }).sum)
      const ofIt = known.filter((k) => k.pattern === kind || k.pattern.startsWith(`${kind}/`) || k.pattern.startsWith(`${kind}.`))
      expect(ofIt.length).toBeGreaterThan(0)
      expect(ofIt.every((k) => k.off)).toBe(true)
      expect(known.filter((k) => !ofIt.includes(k)).some((k) => k.off)).toBe(false)
      // all: the matrix has no mark and the CLI is offered again
      setScope(kind, undefined)
      expect(must(must(modelsMatrix(s, { host: HOST, name: HOST }, SPACES).rows.find((r) => r.kind === 'machine')).chains.task).steps[0]?.mark).toBeUndefined()
      expect(must(modelsMatrix(s, { host: HOST, name: HOST }, SPACES).catalog[c.name]).none).toBeUndefined()
    })

    test('the Settings rows and the restart sheet do not offer it for a new choice, and its model is only default', () => {
      seed()
      setScope(kind, NONE)
      // a CLI picker: the one the row names stays, the others lose it
      const agentRowOf = (value: string) => agentRow({ group: '', label: 'Agent', key: 'task.agent', value, options: ['Claude Code', 'Codex', 'pi', 'OpenCode', 'Antigravity'] }, () => 'default')
      expect(agentRowOf(c.other).options).not.toContain(c.name)
      expect(agentRowOf(c.name).options).toContain(c.name)
      expect(agentRowOf(c.other).options).toContain(c.other)
      const backup = agentRow({ group: '', label: 'Backup', key: 'task.fallback', value: 'off', options: ['off', 'Claude Code', 'Codex', 'pi', 'OpenCode', 'Antigravity'] }, () => 'default')
      expect(backup.options).toContain('off')
      expect(backup.options).not.toContain(c.name)
      // its model row: nothing to pick (no free text either), with the reason; a model a slot names stays in it
      const model = agentRow({ group: '', label: 'Model', key: 'task.model', value: 'default', text: true }, (k) => (k === 'task.agent' ? c.agent : 'default'))
      expect(model.options).toEqual(['default'])
      expect(model.text).toBe(false)
      expect(model.hint).toBe(`${c.name} offers no model on this machine (${key} is none): nothing new starts on it. Make a model available in Models → Available models.`)
      const named = agentRow({ group: '', label: 'Model', key: 'task.model', value: c.model, text: true }, (k) => (k === 'task.agent' ? c.agent : k === 'task.model' ? c.model : 'default'))
      expect(named.options).toContain(must(findModel(kind, c.model)).label)
      // the restart sheet: no CLI of it unless the agent runs on it or Settings say it; and where it is kept it has no model list
      const clis = (on: string, want: string) =>
        restartInfo({ role: 'task', on: { kind: on }, want: { kind: want }, kinds: SCOPED_CLIS.filter((k) => k !== 'pi' || kind === 'pi') as unknown as string[], working: false }).clis
      const other = kind === 'codex' ? 'claude' : 'codex'
      expect(clis(other, other).map((x) => x.kind)).not.toContain(kind)
      expect(clis(kind, other).map((x) => x.kind)).toContain(kind)
      expect(clis(other, kind).map((x) => x.kind)).toContain(kind)
      const mine = must(restartClis([kind]).find((x) => x.kind === kind))
      expect(mine.models).toBeUndefined()
      expect(clis(other, other).find((x) => x.kind === other)?.models?.length).toBeGreaterThan(0)
    })

    test('Available models: every model is unavailable, the view says it and what still names the CLI', () => {
      seed()
      setScope(kind, NONE)
      const live = fresh({ machine: { ...mine, [key]: 'none' } })
      const input: AvailableInput = { settings: live, host: HOST, spaces: SPACES, running: [defaultKey(kind), defaultKey(kind), keyOfModel(kind, c.model)] }
      const cliView = must(availableView(input).clis.find((x) => x.kind === kind))
      expect(cliView.none).toBe(true)
      expect(cliView.text).toBe('none')
      expect(cliView.unmatched).toBe(false)
      expect(cliView.models.length).toBeGreaterThan(0)
      expect(cliView.models.every((x) => !x.available)).toBe(true)
      // the slot that names it, and the agents running on it
      expect(cliView.pointing).toEqual(['Tasks · Primary (home)', '3 running'])
      // the model a run is on says so
      expect(must(cliView.models.find((x) => x.id === c.model)).used).toContain('1 running')
      // a CLI whose list is not none has no such mark
      expect(must(availableView({ ...input, settings: fresh({ machine: { [key]: 'all' } }) }).clis.find((x) => x.kind === kind)).none).toBeUndefined()
      expect(must(availableView({ ...input, settings: fresh({ machine: away }), running: [] }).clis.find((x) => x.kind === kind)).pointing).toEqual([])
    })

    test('Move blocked models here: the CLI blocked whole becomes none, the preview names it and its entries', () => {
      seed()
      const everyModel = [...(kind === 'pi' ? ['spark/qwen3', 'opencode-go/glm-5'] : c.list.models.map((x) => x.id))].map((id) => `${keyOfModel(kind, id)}=0`)
      const input = (machine: string, everywhere = ''): AvailableInput => ({
        settings: fresh({ machine: { 'models.maxAtOnce': machine }, ...(everywhere ? { everywhere: { 'models.maxAtOnce': everywhere } } : {}) }),
        host: HOST,
        spaces: SPACES,
        running: [],
      })
      // every model of it at 0: its list becomes none, and every entry goes (before none it was skipped)
      const every = movePlan(input(`${everyModel.join(', ')}, ${elsewhere}=3`))
      expect(every.skipped).toEqual([])
      const cli = must(every.clis.find((x) => x.kind === kind))
      expect(cli).toMatchObject({ key, text: 'none', name: c.name })
      expect(cli.entries).toBe(everyModel.length)
      expect(every.entries.map((e) => e.pattern).sort()).toEqual(everyModel.map((e) => e.slice(0, e.indexOf('='))).sort())
      expect(every.untouched).toBe(0)
      // the models that become unavailable are the CLI's, all of them
      expect(cli.models.length).toBe(everyModel.length)
      // carried out: the list is none, the entries are gone, the cap above 0 stays
      const s = fresh({ machine: { 'models.maxAtOnce': `${everyModel.join(', ')}, ${elsewhere}=3` } })
      const r = applyMove(s, movePlan({ settings: s, host: HOST, spaces: SPACES, running: [] }))
      expect(r.ok).toBe(true)
      expect(s.pick(key, 'machine')).toEqual({ value: 'none', from: 'machine' })
      expect(s.pick('models.maxAtOnce', 'machine').value).toBe(`${elsewhere}=3`)
      // a CLI whose own entry is at 0 (single-account CLIs: claude, codex, agy) moves as none too; pi's and OpenCode's providers are several
      if (['claude', 'codex', 'agy'].includes(kind)) {
        const own = movePlan(input(`${kind}=0`))
        expect(own.clis).toEqual([{ kind, name: c.name, key, models: c.list.models.map((x) => ({ id: x.id, label: x.label })), entries: 1, text: 'none' }])
        expect(own.entries).toEqual([{ pattern: kind, level: 'machine', kind, label: `${c.name} (every model)`, whole: true }])
        expect(own.untouched).toBe(0)
        // at Everywhere as well, with the models it names too
        const both = movePlan(input(`${keyOfModel(kind, c.model)}=0`, `${kind}=0`))
        expect(both.clis.map((x) => [x.kind, x.text, x.entries])).toEqual([[kind, 'none', 2]])
        expect(both.entries.map((e) => [e.pattern, e.level, e.whole])).toEqual([
          [keyOfModel(kind, c.model), 'machine', undefined],
          [kind, 'all', true],
        ])
        // none already: only its entries go, the list is not written again
        const already = fresh({ machine: { [key]: 'none', 'models.maxAtOnce': `${kind}=0` } })
        setScope(kind, NONE)
        const plan = movePlan({ settings: already, host: HOST, spaces: SPACES, running: [] })
        expect(plan.clis).toEqual([])
        expect(plan.entries.map((e) => e.pattern)).toEqual([kind])
        expect(applyMove(already, plan)).toEqual({ ok: true, keys: ['models.maxAtOnce'] })
        expect(already.pick('models.maxAtOnce', 'machine')).toEqual({ value: 'off', from: 'default' })
      } else {
        // a provider's own entry is one of several: left alone
        const provider = c.provider
        const plan = movePlan(input(`${provider}=0`))
        expect(plan.clis).toEqual([])
        expect(plan.entries).toEqual([])
        expect(plan.untouched).toBe(1)
      }
    })
  })
}

describe('Claude Code and its extra accounts', () => {
  test('claude.models = none takes the accounts out too, which is why "Move blocked models here" leaves Claude Code alone while they exist', () => {
    seed()
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/nowhere/work' }])
    setScope('claude', NONE)
    expect(excludedKey('claude-work/claude-opus-5-5')).toBe(true)
    expect(noModelsKey('claude-work/unknown')).toBe(true)
    expect(noModels('claude-work')).toBe(true)
    expect(excludedModel('claude-work', 'claude-opus-5-5')).toBe(true)
    // the plan: its own entry and every model at 0 stay, and the plan says why (Claude Code is not written as none)
    const input = (machine: string): AvailableInput => ({ settings: fresh({ machine: { 'models.maxAtOnce': machine } }), host: HOST, spaces: SPACES, running: [] })
    setScope('claude', undefined)
    const own = movePlan(input('claude=0'))
    expect(own.clis).toEqual([])
    expect(own.entries).toEqual([])
    expect(own.untouched).toBe(1)
    expect(own.skipped).toEqual([{ kind: 'claude', name: 'Claude Code', accounts: ['Claude Code (work)'] }])
    const every = movePlan(input('claude/claude-opus-5-5=0, claude/claude-haiku-5-5=0, claude=0'))
    expect(every.clis).toEqual([])
    expect(every.entries).toEqual([])
    expect(every.untouched).toBe(3)
    expect(every.skipped).toHaveLength(1)
    // without accounts it moves
    setAccountsForTest(undefined)
    expect(movePlan(input('claude=0')).clis.map((x) => [x.kind, x.text])).toEqual([['claude', 'none']])
    // a model at 0 beside a model that stays keeps the list a list: only Haiku becomes unavailable
    expect(movePlan(input('claude/claude-haiku-5-5=0')).clis.map((x) => [x.kind, x.text])).toEqual([['claude', 'claude-opus-5-5']])
  })
})

describe('pi: the models outside its enabledModels', () => {
  test('none leaves out what pi’s own list lets through; a model it never let through is unavailable all the same', () => {
    seed()
    setScope('pi', NONE)
    // pi's enabledModels (spark/*, opencode-go/*) leave anthropic out of the list; none takes the whole CLI out, anthropic's included
    expect(excludedKey('pi.anthropic/claude-opus-5-5')).toBe(true)
    expect(excludedKey('pi.spark/qwen3')).toBe(true)
    expect(must(scopeView('pi')).universe.map((x) => x.id)).toEqual(['spark/qwen3', 'opencode-go/glm-5'])
    expect(must(scopeView('pi')).excluded.map((x) => x.id)).toEqual(['spark/qwen3', 'opencode-go/glm-5'])
    // every provider of pi is one that offers no model
    const { sum } = summaryOf({ 'task.agent': 'Codex', 'task.fallback': 'off', 'coordinator.agent': 'Codex', 'models.maxAtOnce': 'pi.spark=2, pi.opencode-go=1' })
    expect(sum.providers.filter((p) => p.harness === 'pi').map((p) => [p.provider, p.noModels === true && fullyOff(p)])).toEqual([
      ['pi.opencode-go', true],
      ['pi.spark', true],
    ])
    expect(
      leftOut(sum.providers, 'pi')
        .map((x) => x.p.provider)
        .sort(),
    ).toEqual(['pi.opencode-go', 'pi.spark'])
    expect(offModels(sum.providers.flatMap((p) => p.models)).length).toBe(0)
  })
})

describe('what the screens say of a held task and the Limits page', () => {
  const held = (id: string, blockedBy?: { zero: boolean; unavailable: boolean; noModels?: boolean }) => ({
    id,
    space: '~',
    spaceName: 'home',
    why: 'blocked' as const,
    words: 'x',
    ...(blockedBy ? { blockedBy } : {}),
  })
  const title = (...facts: ReturnType<typeof held>[]) => {
    const s = fresh()
    const view = queueView({
      now: NOW,
      settings: s,
      host: HOST,
      matrix: { machine: { id: placeId.machine(HOST), name: HOST }, slots: [], plain: [], rows: [], catalog: {}, caps: { all: '', machine: '', place: placeId.machine(HOST), spaces: [] } },
      held: facts,
      working: 0,
      workingIn: {},
      herdr: true,
      advisor: [],
      reviews: [],
      queue: { queued: [], scheduled: [], todo: [], merges: [], behindYou: { tasks: 0, roots: [] } } as never,
    })
    return view.waiting.groups.find((g) => g.id === 'blocked')?.title
  }

  test('a task held only because its CLIs offer no model says so; mixed with the list or a 0 it keeps the broader words', () => {
    expect(title(held('B-1', { zero: false, unavailable: true, noModels: true }))).toBe('Every model on a CLI that offers no model')
    expect(title(held('B-1', { zero: false, unavailable: true }))).toBe('Every model not on the available list')
    expect(title(held('B-1', { zero: false, unavailable: true, noModels: true }), held('B-2', { zero: false, unavailable: true }))).toBe('Every model not on the available list')
    expect(title(held('B-1', { zero: false, unavailable: true, noModels: true }), held('B-2', { zero: true, unavailable: false }))).toBe('Every model blocked or not available')
  })
})
