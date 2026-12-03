// Settings → Models → Available models, the server's side: each CLI's models with which are available and where the others
// are still named (a slot, a cap, a run), the plan of "Move blocked models here" (the `=0` entries of a hand-built allowlist
// become models left out of their CLI's list), and that the plan is carried out whole, only when asked, and never by loading
// Settings. The pure parts the screen shares (the patterns it writes, the counts) are here too.
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { countWords, listText, patternOf } from '../shared/available-models.ts'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import { applyMove, availableView, movePlan, type AvailableInput } from '../server/live/models-available.ts'
import { type CliModels, isNone, NONE, opencodeList, parseAgy, patternsOrAll, SCOPED_CLIS, scopePatterns, scopeView, setModels, setScope } from '../server/live/models.ts'
import { Settings } from '../server/live/settings.ts'
import { DemoWorld } from '../server/demo/world.ts'
import type { ModelsAvailable } from '../shared/types.ts'
import { readJson } from '../server/store.ts'
import { tmp } from './tmp.ts'
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('available-pi-home')

/** a value the test needs to be there */
function must<T>(x: T | undefined | null): T {
  if (x === undefined || x === null) throw new Error('expected a value')
  return x
}

const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })
const CLAUDE: CliModels = {
  models: [m('claude-fable-5-1', 'Fable 5.1'), m('claude-opus-5-5', 'Opus 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')],
  others: [m('claude-opus-4-8', 'Opus 4.8')],
  efforts: [],
  default: 'claude-opus-5-5',
}
const OPENCODE = opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid'), m('opencode-go/longcat-2.5-free'), m('opencode-go/deepseek-v4'), m('nvidia/z-ai/glm-5.3-flash')])
const AGY = must(
  parseAgy(['Fetching models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)', 'claude-opus-5-5-high\tClaude Opus 5.5 (High)'].join('\n')),
)
const PI: CliModels = { models: ['spark/qwen3', 'opencode-go/deepseek-v4', 'anthropic/claude-opus-5-5'].map((id) => m(id)), efforts: [] }

const HOST = 'box'
const SPACES = [
  { key: '~', name: 'home' },
  { key: 'app', name: 'lyvora-app' },
]
let restorePi = () => {}
function seed() {
  const dir = tmp('models-available-pi')
  writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledModels: ['spark/*', 'opencode-go/*'] }))
  const was = process.env.PI_CODING_AGENT_DIR
  process.env.PI_CODING_AGENT_DIR = dir
  restorePi = () => {
    if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = was
  }
  setModels('claude', CLAUDE)
  setModels('opencode', OPENCODE)
  setModels('agy', AGY)
  setModels('pi', PI)
}
afterEach(() => {
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
  setAccountsForTest(undefined)
  restorePi()
  restorePi = () => {}
})

const fresh = (seedWith: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seedWith })
const input = (s: Settings, running: string[] = []): AvailableInput => ({ settings: s, host: HOST, spaces: SPACES, running })
const cli = (v: ModelsAvailable, kind: string) => must(v.clis.find((c) => c.kind === kind))
const flags = (v: ModelsAvailable, kind: string) => Object.fromEntries(cli(v, kind).models.map((x) => [x.id, x.available]))

describe('what the screen writes and says (shared/available-models)', () => {
  test('a model id is a pattern naming it: lowercase, and a character a pattern cannot hold is the wildcard ?', () => {
    expect(patternOf('opencode-go/DeepSeek-v4.1')).toBe('opencode-go/deepseek-v4.1')
    expect(patternOf('exe-dev-openai/gpt-4.1@llm')).toBe('exe-dev-openai/gpt-4.1?llm')
    expect(patternOf('a/b:cloud')).toBe('a/b?cloud')
    // what it writes, the server reads back and matches
    expect(scopePatterns(patternOf('exe-dev-openai/gpt-4.1@llm'))).toEqual(['exe-dev-openai/gpt-4.1?llm'])
  })

  test('the ticked models are written in the CLI order, as all when every one is, and as none when none is', () => {
    const list = [{ id: 'a' }, { id: 'B/c' }, { id: 'd' }]
    expect(listText(list, new Set(['d', 'a']))).toBe('a, d')
    expect(listText(list, new Set(['B/c']))).toBe('b/c')
    expect(listText(list, new Set(['a', 'B/c', 'd']))).toBe('all')
    // an empty list would mean every model, so it is never written: nothing ticked is the word none
    expect(listText(list, new Set())).toBe('none')
    expect(listText(list, new Set(['not-a-model']))).toBe('none')
    // and what it writes, the server reads back as no model at all
    expect(isNone(scopePatterns(listText(list, new Set())))).toBe(true)
  })

  test('a list read from outside Settings is every model where it is no pattern list, and never throws', () => {
    expect(patternsOrAll('all, gpt-6*')).toBeUndefined()
    expect(patternsOrAll('none, gpt-6*')).toBeUndefined()
    expect(patternsOrAll('x$')).toBeUndefined()
    expect(patternsOrAll('')).toBeUndefined()
    expect(patternsOrAll('GPT-6*, gpt-5.6-sol')).toEqual(['gpt-6*', 'gpt-5.6-sol'])
    expect(patternsOrAll(' NONE ')).toBe(NONE)
  })

  test('the count in words', () => {
    expect(countWords([])).toBe('no models listed yet')
    expect(countWords([], true)).toBe('none')
    expect(countWords([{ available: true }, { available: true }])).toBe('all 2 available')
    expect(countWords([{ available: true }, { available: false }, { available: false }])).toBe('1 of 3 available')
    expect(countWords([{ available: false }])).toBe('none of 1 available')
    expect(countWords([{ available: false }, { available: false }], true)).toBe('none of 2 available')
  })
})

describe('the view: each CLI, its models and which are available', () => {
  test('every CLI with a list is there, every model of it, available unless its list leaves it out', () => {
    seed()
    const v = availableView(input(fresh()))
    expect(v.place).toBe('m:box')
    expect(v.clis.map((c) => c.kind)).toEqual(['claude', 'codex', 'pi', 'opencode', 'agy'])
    expect(cli(v, 'claude')).toMatchObject({ name: 'Claude Code', key: 'claude.models', text: 'all', from: 'default', unmatched: false })
    expect(flags(v, 'claude')).toEqual({ 'claude-fable-5-1': true, 'claude-opus-5-5': true, 'claude-haiku-5-5': true })
    // pi's own enabledModels are the outer list: what it does not let through is not among the models to pick
    expect(Object.keys(flags(v, 'pi'))).toEqual(['spark/qwen3', 'opencode-go/deepseek-v4'])
    // the settings of this machine say which are left out; the order is the CLI's own
    const s = fresh({ machine: { 'claude.models': 'claude-opus-*, claude-haiku-*', 'pi.models': 'spark/*', 'agy.models': 'gemini-*', 'opencode.models': '*-free' } })
    const w = availableView(input(s))
    expect(flags(w, 'claude')).toEqual({ 'claude-fable-5-1': false, 'claude-opus-5-5': true, 'claude-haiku-5-5': true })
    expect(flags(w, 'pi')).toEqual({ 'spark/qwen3': true, 'opencode-go/deepseek-v4': false })
    expect(flags(w, 'agy')).toEqual({ 'gemini-3.8-flash': true, 'claude-opus-5-5': false })
    expect(flags(w, 'opencode')).toEqual({
      'opencode/minimax-m3.1-flash-free': true,
      'opencode/zen-paid': false,
      'opencode-go/longcat-2.5-free': true,
      'opencode-go/deepseek-v4': false,
      'nvidia/z-ai/glm-5.3-flash': false,
    })
    expect(cli(w, 'claude')).toMatchObject({ text: 'claude-opus-*, claude-haiku-*', from: 'machine' })
    // Claude Code's older model is not among them: the list is not about it
    expect(Object.keys(flags(w, 'claude'))).not.toContain('claude-opus-4-8')
    // a view reads the settings it is given, never the live lists: nothing was set for the CLIs
    expect(scopeView('claude')?.excluded).toEqual([])
  })

  test("a model's provider is the part of its id before the first slash, where ids carry one", () => {
    seed()
    const v = availableView(input(fresh()))
    expect(cli(v, 'pi').models.map((x) => x.provider)).toEqual(['spark', 'opencode-go'])
    expect(cli(v, 'opencode').models.map((x) => x.provider)).toEqual(['opencode', 'opencode', 'opencode-go', 'opencode-go', 'nvidia'])
    expect(cli(v, 'claude').models.every((x) => x.provider === undefined)).toBe(true)
    expect(cli(v, 'agy').models.every((x) => x.provider === undefined)).toBe(true)
  })

  test('a list read as Everywhere says so, and one whose patterns keep none says that every model is offered', () => {
    seed()
    const v = availableView(input(fresh({ everywhere: { 'claude.models': 'claude-haiku-*' } })))
    expect(cli(v, 'claude')).toMatchObject({ text: 'claude-haiku-*', from: 'all', unmatched: false })
    const none = availableView(input(fresh({ machine: { 'claude.models': 'no-such-*' } })))
    expect(cli(none, 'claude').unmatched).toBe(true)
    expect(Object.values(flags(none, 'claude'))).toEqual([true, true, true])
    // a value no pattern list can be reads as every model, as the server does with it
    const junk = availableView(input(fresh({ machine: { 'claude.models': 'all, x' } })))
    expect(Object.values(flags(junk, 'claude'))).toEqual([true, true, true])
  })

  test("Claude Code's extra accounts are named, as following its list", () => {
    seed()
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/nowhere/work' }])
    const v = availableView(input(fresh()))
    expect(cli(v, 'claude').accounts).toEqual(['Claude Code (work)'])
    expect(cli(v, 'pi').accounts).toBeUndefined()
  })

  test('a model is marked where it is still named: a slot of each role, a cap at its level, an agent running on it', () => {
    seed()
    const s = fresh({
      everywhere: { 'models.maxAtOnce': 'claude/claude-fable-5-1=2' },
      machine: { 'models.maxAtOnce': 'claude/claude-haiku-5-5=0, claude/claude-opus-5-5=3' },
      spaces: {
        app: {
          'task.agent': 'Claude Code',
          'reviewer.agent': 'Claude Code',
          'task.model': 'claude-haiku-5-5',
          'task.fallback': 'Claude Code',
          'backup.model': 'claude-haiku-5-5',
          'reviewer.model': 'claude-haiku-5-5',
        },
      },
    })
    const v = availableView(input(s, ['claude/claude-haiku-5-5', 'claude/claude-haiku-5-5', 'claude/claude-opus-5-5']))
    const used = (id: string) => must(cli(v, 'claude').models.find((x) => x.id === id)).used
    expect(used('claude-haiku-5-5')).toEqual(['Tasks · Primary (lyvora-app)', 'Tasks · Backup 1 (lyvora-app)', 'Reviewer · Primary (lyvora-app)', 'blocked, 0 allowed (this machine)', '2 running'])
    // the cap of a level that sets none of its own is not named for it: Everywhere's own text is
    expect(used('claude-fable-5-1')).toEqual(['cap 2 (Everywhere)'])
    expect(used('claude-opus-5-5')).toContain('cap 3 (this machine)')
    expect(used('claude-opus-5-5')).toContain('1 running')
    // a model nothing names has nothing marked
    expect(must(cli(v, 'agy').models[0]).used).toEqual([])
  })

  test('the view is read only: loading Settings and reading it writes nothing', () => {
    seed()
    const home = tmp('models-available-readonly')
    const was = process.env.SHEPHERDR_HOME
    process.env.SHEPHERDR_HOME = home
    try {
      const s = new Settings()
      availableView(input(s))
      expect(readJson('settings.json', null, home)).toBeNull()
    } finally {
      // the file's own home again, never the real one
      process.env.SHEPHERDR_HOME = was
    }
  })
})

describe('Move blocked models here: the plan', () => {
  /** a machine with a hand-built allowlist: most models at 0, and the ones nothing blocks */
  const blocked = (machine: string, everywhere = '') => fresh({ machine: { 'models.maxAtOnce': machine }, everywhere: everywhere ? { 'models.maxAtOnce': everywhere } : {} })

  test('a model with a =0 entry becomes unavailable in its CLI, and its entry goes', () => {
    seed()
    const plan = movePlan(input(blocked('claude/claude-haiku-5-5=0, claude/claude-fable-5-1=0, claude/claude-opus-5-5=3')))
    expect(plan.clis).toEqual([
      {
        kind: 'claude',
        name: 'Claude Code',
        key: 'claude.models',
        models: [
          { id: 'claude-fable-5-1', label: 'Fable 5.1' },
          { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
        ],
        entries: 2,
        text: 'claude-opus-5-5',
      },
    ])
    expect(plan.entries).toEqual([
      { pattern: 'claude/claude-haiku-5-5', level: 'machine', kind: 'claude', label: 'Haiku 5.5' },
      { pattern: 'claude/claude-fable-5-1', level: 'machine', kind: 'claude', label: 'Fable 5.1' },
    ])
    expect(plan.skipped).toEqual([])
    // the cap above 0 is not touched: only 0 entries are in the plan
    expect(plan.entries.map((e) => e.pattern)).not.toContain('claude/claude-opus-5-5')
  })

  test('both levels are read, a provider entry and every cap above 0 stay, and a model already left out only loses its entry', () => {
    seed()
    const s = blocked('opencode.opencode/zen-paid=0, opencode.opencode-go=0, opencode.nvidia/z-ai/glm-5.3-flash=5', 'opencode.opencode-go/deepseek-v4=0, opencode.opencode/minimax-m3.1-flash-free=1')
    s.set('opencode.models', '*-free, glm-*', 'machine')
    const plan = movePlan(input(s))
    // zen-paid and deepseek-v4 are left out by the list already: their entries go, and the list, as its patterns have it, stays
    expect(plan.clis).toEqual([])
    expect(plan.entries.map((e) => [e.pattern, e.level])).toEqual([
      ['opencode.opencode/zen-paid', 'machine'],
      ['opencode.opencode-go/deepseek-v4', 'all'],
    ])
    expect(plan.untouched).toBe(1)
    const s2 = blocked('opencode.opencode/zen-paid=0, opencode.opencode-go=0, opencode.nvidia/z-ai/glm-5.3-flash=5', 'opencode.opencode-go/deepseek-v4=0, opencode.opencode/minimax-m3.1-flash-free=1')
    const p2 = movePlan(input(s2))
    expect(p2.clis).toHaveLength(1)
    expect(must(p2.clis[0]).models.map((x) => x.id)).toEqual(['opencode/zen-paid', 'opencode-go/deepseek-v4'])
    expect(must(p2.clis[0]).text).toBe('opencode/minimax-m3.1-flash-free, opencode-go/longcat-2.5-free, nvidia/z-ai/glm-5.3-flash')
    expect(p2.entries).toEqual([
      { pattern: 'opencode.opencode/zen-paid', level: 'machine', kind: 'opencode', label: 'opencode/zen-paid' },
      { pattern: 'opencode.opencode-go/deepseek-v4', level: 'all', kind: 'opencode', label: 'opencode-go/deepseek-v4' },
    ])
    // the provider's own =0 entry is left alone, as is the cap above 0
    expect(p2.untouched).toBe(1)
  })

  test('an entry that names a model no CLI lists any more goes too, in the CLI it names', () => {
    seed()
    const plan = movePlan(input(blocked('claude/claude-gone-9=0, pi.spark/retired-model=0, opencode.opencode/zen-paid=0')))
    expect(plan.entries).toContainEqual({ pattern: 'claude/claude-gone-9', level: 'machine', kind: 'claude' })
    expect(plan.entries).toContainEqual({ pattern: 'pi.spark/retired-model', level: 'machine', kind: 'pi' })
    expect(plan.clis.map((c) => c.kind)).toEqual(['opencode'])
    expect(plan.untouched).toBe(0)
  })

  test("what is not the list's to move stays: a provider, an account's model, a CLI's older model, pi's model outside its enabledModels, and a CLI whose list is not read", () => {
    seed()
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/nowhere/work' }])
    setModels('codex', undefined)
    const plan = movePlan(input(blocked('claude=0, claude-work/claude-haiku-5-5=0, claude/claude-opus-4-8=0, pi.anthropic/claude-opus-5-5=0, codex/gpt-6-sol=0, agy/claude-opus-5-5=0')))
    expect(plan.untouched).toBe(4)
    // the codex fallback table lists gpt-6-sol: it is a model of the list
    expect(plan.clis.map((c) => c.kind).sort()).toEqual(['agy', 'codex'])
    expect(plan.entries.map((e) => e.pattern).sort()).toEqual(['agy/claude-opus-5-5', 'codex/gpt-6-sol'])
    // pi not read yet: the same entry names nothing it can tell, so it stays too
    setModels('pi', undefined)
    const unread = movePlan(input(blocked('pi.spark/qwen3=0')))
    expect(unread.entries).toEqual([])
    expect(unread.untouched).toBe(1)
  })

  test('a CLI whose every model is at 0 is written as its list set to none (it was skipped before none could be written)', () => {
    seed()
    const plan = movePlan(input(blocked('claude/claude-fable-5-1=0, claude/claude-opus-5-5=0, claude/claude-haiku-5-5=0, agy/claude-opus-5-5=0')))
    expect(plan.skipped).toEqual([])
    expect(plan.clis.map((c) => [c.kind, c.text, c.entries]).sort()).toEqual([
      ['agy', 'gemini-3.8-flash', 1],
      ['claude', 'none', 3],
    ])
    // the three models become unavailable, and the entries of every one go
    expect(must(plan.clis.find((c) => c.kind === 'claude')).models.map((x) => x.id)).toEqual(['claude-fable-5-1', 'claude-opus-5-5', 'claude-haiku-5-5'])
    expect(plan.entries.map((e) => e.pattern).sort()).toEqual(['agy/claude-opus-5-5', 'claude/claude-fable-5-1', 'claude/claude-haiku-5-5', 'claude/claude-opus-5-5'])
    expect(plan.untouched).toBe(0)
  })

  test('a space-level entry is not looked at, and nothing is planned where no entry is 0', () => {
    seed()
    const s = fresh({ machine: { 'models.maxAtOnce': 'claude/claude-opus-5-5=2' }, spaces: { app: { 'models.maxAtOnce': 'claude/claude-haiku-5-5=0' } } })
    expect(movePlan(input(s))).toEqual({ clis: [], entries: [], skipped: [], untouched: 0 })
    expect(movePlan(input(fresh()))).toEqual({ clis: [], entries: [], skipped: [], untouched: 0 })
  })

  test("an entry for a model of another CLI's key is told apart: pi and OpenCode share provider names", () => {
    seed()
    const plan = movePlan(input(blocked('pi.opencode-go/deepseek-v4=0, opencode.opencode-go/deepseek-v4=0')))
    expect(plan.clis.map((c) => [c.kind, c.key, c.text]).sort()).toEqual([
      ['opencode', 'opencode.models', 'opencode/minimax-m3.1-flash-free, opencode/zen-paid, opencode-go/longcat-2.5-free, nvidia/z-ai/glm-5.3-flash'],
      ['pi', 'pi.models', 'spark/qwen3'],
    ])
  })
})

describe('Move blocked models here: carried out', () => {
  test('the lists go to this machine, the entries out of the level they are at, all in one write', () => {
    seed()
    const home = tmp('models-available-apply')
    const was = process.env.SHEPHERDR_HOME
    process.env.SHEPHERDR_HOME = home
    try {
      const s = new Settings()
      s.set('models.maxAtOnce', 'opencode.opencode-go/deepseek-v4=0, opencode.opencode/zen-paid=2', 'all')
      s.set('models.maxAtOnce', 'claude/claude-haiku-5-5=0, claude/claude-opus-5-5=3, claude/claude-gone-9=0', 'machine')
      const plan = movePlan(input(s))
      const r = applyMove(s, plan)
      expect(r).toEqual({ ok: true, keys: ['claude.models', 'opencode.models', 'models.maxAtOnce'] })
      expect(s.pick('claude.models', 'machine')).toEqual({ value: 'claude-fable-5-1, claude-opus-5-5', from: 'machine' })
      expect(s.pick('opencode.models', 'machine')).toEqual({ value: 'opencode/minimax-m3.1-flash-free, opencode/zen-paid, opencode-go/longcat-2.5-free, nvidia/z-ai/glm-5.3-flash', from: 'machine' })
      // a non-zero cap stays; the 0 entries and the one for a model no CLI lists are gone
      expect(s.pick('models.maxAtOnce', 'machine')).toEqual({ value: 'claude/claude-opus-5-5=3', from: 'machine' })
      expect(s.pick('models.maxAtOnce', 'all')).toEqual({ value: 'opencode.opencode/zen-paid=2', from: 'all' })
      // what the file holds is the same, written once
      const file = readJson<{ everywhere: Record<string, string>; machine: Record<string, string> }>('settings.json', { everywhere: {}, machine: {} }, home)
      expect(file.machine['claude.models']).toBe('claude-fable-5-1, claude-opus-5-5')
      expect(file.everywhere['models.maxAtOnce']).toBe('opencode.opencode/zen-paid=2')
      // the plan found nothing more to do afterwards, and the lists show the models as unavailable
      expect(movePlan(input(s))).toEqual({ clis: [], entries: [], skipped: [], untouched: 0 })
      const v = availableView(input(s))
      expect(flags(v, 'claude')).toEqual({ 'claude-fable-5-1': true, 'claude-opus-5-5': true, 'claude-haiku-5-5': false })
    } finally {
      // the file's own home again, never the real one
      process.env.SHEPHERDR_HOME = was
    }
  })

  test('a level left with no entry goes back to what the level above gives, as the cap editors do; and a plan with nothing to do writes nothing', () => {
    seed()
    const s = fresh({ machine: { 'models.maxAtOnce': 'claude/claude-haiku-5-5=0' }, everywhere: { 'models.maxAtOnce': 'claude/claude-opus-5-5=4' } })
    // and the plan says so beforehand: this machine's caps are left empty, and Everywhere's apply here
    expect(movePlan(input(s)).fallback).toEqual(['claude/claude-opus-5-5=4'])
    expect(applyMove(s, movePlan(input(s)))).toEqual({ ok: true, keys: ['claude.models', 'models.maxAtOnce'] })
    expect(s.pick('models.maxAtOnce', 'machine')).toEqual({ value: 'claude/claude-opus-5-5=4', from: 'all' })
    expect(applyMove(s, movePlan(input(s)))).toEqual({ ok: true, keys: [] })
  })

  test("the plan names the caps of Everywhere that start to apply only when this machine's own are all taken out", () => {
    seed()
    const move = (machine: string, everywhere: string) => movePlan(input(fresh({ machine: { 'models.maxAtOnce': machine }, everywhere: { 'models.maxAtOnce': everywhere } })))
    // every own entry goes, Everywhere keeps two (one of them a 0 that is its own business: the move takes it out too)
    expect(move('claude/claude-haiku-5-5=0', 'claude/claude-opus-5-5=4, pi.spark=2').fallback).toEqual(['claude/claude-opus-5-5=4', 'pi.spark=2'])
    expect(move('claude/claude-haiku-5-5=0', 'claude/claude-fable-5-1=0, claude/claude-opus-5-5=4').fallback).toEqual(['claude/claude-opus-5-5=4'])
    // this machine keeps a cap of its own: nothing falls back
    expect(move('claude/claude-haiku-5-5=0, claude/claude-opus-5-5=2', 'pi.spark=2').fallback).toBeUndefined()
    // Everywhere has nothing left to apply
    expect(move('claude/claude-haiku-5-5=0', '').fallback).toBeUndefined()
    expect(move('claude/claude-haiku-5-5=0', 'claude/claude-fable-5-1=0').fallback).toBeUndefined()
    // this machine sets no caps of its own: it reads Everywhere's already, so nothing changes for it
    expect(movePlan(input(fresh({ everywhere: { 'models.maxAtOnce': 'claude/claude-haiku-5-5=0, pi.spark=2' } }))).fallback).toBeUndefined()
  })

  test('a refused write leaves none of it behind', () => {
    seed()
    const s = fresh({ machine: { 'models.maxAtOnce': 'claude/claude-haiku-5-5=0' } })
    const plan = movePlan(input(s))
    const bad = { ...plan, clis: plan.clis.map((c) => ({ ...c, text: 'all, not valid' })) }
    const r = applyMove(s, bad)
    expect(r.ok).toBe(false)
    expect(r.keys).toEqual([])
    expect(s.pick('models.maxAtOnce', 'machine').value).toBe('claude/claude-haiku-5-5=0')
    expect(s.pick('claude.models', 'machine')).toEqual({ value: 'all', from: 'default' })
  })
})

describe('the demo world answers the same', () => {
  test('models-available reads the demo machine, and the move previews first and then applies', async () => {
    seed()
    const world = new DemoWorld()
    const v = (await world.act({ type: 'models-available' })) as ModelsAvailable
    expect(v.place).toBe('m:vm-str')
    expect(v.clis.map((c) => c.kind)).toEqual(['claude', 'codex', 'pi', 'opencode', 'agy'])
    expect(await world.act({ type: 'setting', key: 'models.maxAtOnce', value: 'claude/claude-haiku-5-5=0', place: 'm:vm-str' })).toMatchObject({ ok: true })
    const preview = (await world.act({ type: 'models-move-blocked' })) as { ok: boolean; move: { entries: unknown[] } }
    expect(preview.ok).toBe(true)
    expect(preview.move.entries).toHaveLength(1)
    // a preview changes nothing
    expect(((await world.act({ type: 'models-available' })) as ModelsAvailable).move.entries).toHaveLength(1)
    expect(await world.act({ type: 'models-move-blocked', apply: true })).toMatchObject({ ok: true })
    const after = (await world.act({ type: 'models-available' })) as ModelsAvailable
    expect(after.move.entries).toEqual([])
    expect(flags(after, 'claude')['claude-haiku-5-5']).toBe(false)
  })
})
