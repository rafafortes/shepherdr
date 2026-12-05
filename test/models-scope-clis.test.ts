// The list of available models of every chat CLI (`<cli>.models`: claude, codex, pi, opencode, agy), the way opencode.models
// has always worked: its section and levels, what it accepts, that a value at this machine or Everywhere reaches the CLI's
// list (Settings.scopeModels), and that a model it leaves out stays findable and usable by id. Each CLI has its own
// block, and where it differs the block says how: Claude Code's older models and extra accounts, Codex's fallback table, pi's
// own enabledModels outside Shepherdr's list, OpenCode's providers, Antigravity's efforts inside its ids.
import { afterEach, describe, expect, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setAccountsForTest } from '../server/live/cli-accounts.ts'
import {
  agyIds,
  excludedModel,
  findModel,
  modelArg,
  modelsOf,
  opencodeList,
  parseAgy,
  scopePatterns,
  scopeText,
  scopeView,
  SCOPE_KEYS,
  SCOPED_CLIS,
  setModels,
  setScope,
  TABLE,
  type CliModels,
} from '../server/live/models.ts'
import { CATALOG, refuse, Settings } from '../server/live/settings.ts'
import { writeJson } from '../server/store.ts'
import { tmp } from './tmp.ts'
// pi's own settings (enabledModels) are read from a folder of this file's own, never the host's
process.env.PI_CODING_AGENT_DIR = tmp('scope-clis-pi-home')

/** a value the test needs to be there */
function must<T>(x: T | undefined | null): T {
  if (x === undefined || x === null) throw new Error('expected a value')
  return x
}

const m = (id: string, label = id) => ({ id, label, efforts: [] as string[] })
const ids = (kind: string) => must(modelsOf(kind)).models.map((x) => x.id)
const others = (kind: string) => (must(modelsOf(kind)).others ?? []).map((x) => x.id)
const left = (kind: string) => must(scopeView(kind)).excluded.map((x) => x.id)

const CLAUDE: CliModels = {
  models: [m('claude-fable-5-1', 'Fable 5.1'), m('claude-opus-5-5', 'Opus 5.5'), m('claude-sonnet-5-5', 'Sonnet 5.5'), m('claude-haiku-5-5', 'Haiku 5.5')],
  // the models Claude Code keeps outside its own menu: older, still taken by id
  others: [m('claude-opus-4-8', 'Opus 4.8')],
  efforts: [],
  default: 'claude-opus-5-5',
}
const CODEX: CliModels = {
  models: [m('gpt-6-sol'), m('gpt-6-luna'), m('gpt-5.6-sol')],
  others: [m('gpt-5.5-hidden')],
  efforts: [],
}
const OPENCODE = opencodeList([m('opencode/minimax-m3.1-flash-free'), m('opencode/zen-paid'), m('opencode-go/longcat-2.5-free'), m('opencode-go/deepseek-v4')])
const AGY = must(
  parseAgy(
    [
      'Fetching models...',
      'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
      'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
      'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
      'gpt-oss-120b\tGPT OSS',
    ].join('\n'),
  ),
)
const PI: CliModels = { models: ['spark/qwen3', 'opencode-go/deepseek-v4', 'opencode-go/glm-5', 'anthropic/claude-opus-5-5'].map((id) => m(id, id)), efforts: [] }

/** pi's settings folder with these enabledModels (or none), until restore() */
function piSettings(enabled?: string[]) {
  const dir = tmp('models-scope-pi')
  if (enabled) writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledModels: enabled }))
  const was = process.env.PI_CODING_AGENT_DIR
  process.env.PI_CODING_AGENT_DIR = dir
  return () => {
    if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = was
  }
}

afterEach(() => {
  for (const kind of SCOPED_CLIS) {
    setScope(kind, undefined)
    setModels(kind, undefined)
  }
  setAccountsForTest(undefined)
  writeJson('settings.json', {})
})

describe('the lists of available models: their settings', () => {
  test('one list per chat CLI, all by default, set Everywhere or for one machine and never for a space', () => {
    expect(SCOPE_KEYS).toEqual(['claude.models', 'codex.models', 'pi.models', 'opencode.models', 'agy.models'])
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    const section = must(CATALOG.find((x) => x.name === 'Available models'))
    expect(section.levels).toEqual(['all', 'machine'])
    expect(section.rows.map((r) => r.key)).toEqual(['claude.models', 'codex.models', 'pi.models', 'pi.openrouterList', 'agy.models'])
    // OpenCode's own row stays where it was, untouched
    expect(must(CATALOG.find((x) => x.name === 'OpenCode')).rows.map((r) => r.key)).toEqual(['opencode.models'])
    for (const key of SCOPE_KEYS) {
      expect(s.pick(key)).toEqual({ value: 'all', from: 'default' })
      expect(s.set(key, 'a*', { space: 'web' }).ok).toBe(false)
      expect(s.set(key, 'a*', 'machine').ok).toBe(true)
      expect(s.set(key, 'a*', 'all').ok).toBe(true)
    }
  })

  test('every list refuses what no glob on a model id needs, and takes patterns, comma or space lists, all and empty', () => {
    for (const key of SCOPE_KEYS) {
      for (const ok of ['claude-opus-*', 'a/b, c/d-*', 'a b', 'all', '', 'nvidia/z-ai/glm-5.3-flash']) expect(refuse(key, ok)).toBeUndefined()
      for (const bad of ['all, *-free', 'x:high', 'a$b', 'a(b)', '"quoted"']) expect(refuse(key, bad)).toBeDefined()
      expect(refuse(key, 'x$')).toContain('not a model pattern')
    }
  })

  test("a value in the file reaches that CLI's list when Settings loads, and when another machine adopts Everywhere; junk is dropped", () => {
    setModels('claude', CLAUDE)
    setModels('agy', AGY)
    writeJson('settings.json', { everywhere: { 'claude.models': 'claude-opus-*', 'agy.models': 'gemini-*' } })
    expect(new Settings().get('claude.models')).toBe('claude-opus-*')
    expect(ids('claude')).toEqual(['claude-opus-5-5'])
    expect(ids('agy')).toEqual(['gemini-3.8-flash'])
    // the old one-level file too
    writeJson('settings.json', { all: { 'claude.models': 'claude-haiku-*' } })
    new Settings()
    expect(ids('claude')).toEqual(['claude-haiku-5-5'])
    // a worker takes the main machine's Everywhere level
    expect(new Settings().adopt({ 'claude.models': 'claude-fable-*' })).toBe(true)
    expect(ids('claude')).toEqual(['claude-fable-5-1'])
    // a value no pattern list can be is dropped when the file is read: every model stays listed, nothing is logged
    const errors: unknown[] = []
    const was = console.error
    console.error = (...a: unknown[]) => errors.push(a)
    try {
      writeJson('settings.json', { everywhere: { 'claude.models': 'all, *-free' }, machine: { 'codex.models': 'x$', 'pi.models': 'x:high' } })
      const s = new Settings()
      for (const key of ['claude.models', 'codex.models', 'pi.models']) expect(s.get(key)).toBe('all')
      expect(ids('claude').length).toBe(4)
      expect(errors).toEqual([])
    } finally {
      console.error = was
    }
  })

  test('a pattern text models.ts is handed and cannot read is logged once and lists every model, naming its key', () => {
    setModels('codex', CODEX)
    const errors: string[] = []
    const was = console.error
    console.error = (...a: unknown[]) => errors.push(String(a[0]))
    try {
      scopeText('codex', 'all, gpt-6*')
      expect(errors).toEqual(['shepherdr: codex.models ignored: Write all on its own, or the patterns without it.'])
      expect(ids('codex').length).toBe(3)
    } finally {
      console.error = was
    }
    expect(scopePatterns('GPT-6*,  gpt-5.6-sol')).toEqual(['gpt-6*', 'gpt-5.6-sol'])
  })

  test("a machine's own value wins over Everywhere's, and unset or all lists every model again, for each CLI", () => {
    setModels('claude', CLAUDE)
    setModels('codex', CODEX)
    setModels('opencode', OPENCODE)
    setModels('agy', AGY)
    const live = new Settings()
    const seen: Record<string, string[]> = {
      claude: ['claude-fable-5-1', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
      codex: ['gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-sol'],
      opencode: OPENCODE.models.map((x) => x.id),
      agy: ['gemini-3.8-flash', 'claude-opus-5-5', 'gpt-oss-120b'],
    }
    const first: Record<string, [string, string[]]> = {
      claude: ['claude-opus-*', ['claude-opus-5-5']],
      codex: ['gpt-6*', ['gpt-6-sol', 'gpt-6-luna']],
      opencode: ['*-free', ['opencode/minimax-m3.1-flash-free', 'opencode-go/longcat-2.5-free']],
      agy: ['gemini-*', ['gemini-3.8-flash']],
    }
    const second: Record<string, [string, string[]]> = {
      claude: ['claude-haiku-*', ['claude-haiku-5-5']],
      codex: ['gpt-5*', ['gpt-5.6-sol']],
      opencode: ['opencode/*', ['opencode/minimax-m3.1-flash-free', 'opencode/zen-paid']],
      agy: ['gpt-*', ['gpt-oss-120b']],
    }
    for (const kind of Object.keys(seen)) {
      const key = `${kind}.models`
      expect(ids(kind)).toEqual(seen[kind])
      live.set(key, first[kind][0], 'all')
      expect(ids(kind)).toEqual(first[kind][1])
      expect(live.set(key, second[kind][0], 'machine').ok).toBe(true)
      expect(ids(kind)).toEqual(second[kind][1])
      expect(live.set(key, null, 'machine').ok).toBe(true)
      expect(ids(kind)).toEqual(first[kind][1])
      expect(live.set(key, 'all', 'all').ok).toBe(true)
      expect(ids(kind)).toEqual(seen[kind])
    }
  })

  test("a seeded world's value is its own: it never sets the live list", () => {
    setModels('claude', CLAUDE)
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set('claude.models', 'claude-opus-*', 'all').ok).toBe(true)
    expect(ids('claude').length).toBe(4)
  })
})

describe('Claude Code', () => {
  test("claude.models narrows its models, the older ones it keeps by id are not Shepherdr's to leave out", () => {
    setModels('claude', CLAUDE)
    setScope('claude', scopePatterns('claude-opus-*, claude-sonnet-*'))
    expect(ids('claude')).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5'])
    // what the list leaves out goes to the others, ahead of the CLI's own older models
    expect(others('claude')).toEqual(['claude-fable-5-1', 'claude-haiku-5-5', 'claude-opus-4-8'])
    expect(left('claude')).toEqual(['claude-fable-5-1', 'claude-haiku-5-5'])
    expect(must(scopeView('claude')).universe.map((x) => x.id)).toEqual(CLAUDE.models.map((x) => x.id))
    // findable by id, label and its family's alias, whether left out or older
    expect(findModel('claude', 'claude-haiku-5-5')?.label).toBe('Haiku 5.5')
    expect(findModel('claude', 'Fable 5.1')?.id).toBe('claude-fable-5-1')
    expect(findModel('claude', 'claude-opus-4-8')?.id).toBe('claude-opus-4-8')
    expect(modelArg('claude', 'Haiku 5.5')).toBe('claude-haiku-5-5')
    expect(excludedModel('claude', 'haiku')).toBe(false)
    expect(excludedModel('claude', 'claude-haiku-5-5')).toBe(true)
    expect(excludedModel('claude', 'Fable 5.1')).toBe(true)
    expect(excludedModel('claude', 'claude-opus-5-5')).toBe(false)
    expect(excludedModel('claude', 'claude-opus-4-8')).toBe(false)
    expect(excludedModel('claude', 'no-such-model')).toBe(false)
    expect(excludedModel('claude')).toBe(false)
  })

  test('the extra accounts of accounts.json follow claude.models', () => {
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: '/nowhere/work' }])
    setModels('claude', CLAUDE)
    setScope('claude', scopePatterns('claude-opus-*'))
    expect(ids('claude-work')).toEqual(['claude-opus-5-5'])
    expect(findModel('claude-work', 'claude-haiku-5-5')?.id).toBe('claude-haiku-5-5')
    expect(excludedModel('claude-work', 'claude-haiku-5-5')).toBe(true)
    expect(left('claude-work')).toEqual(['claude-fable-5-1', 'claude-sonnet-5-5', 'claude-haiku-5-5'])
    // and the list is the CLI's, never one of its own: no claude-work.models
    expect(SCOPE_KEYS).not.toContain('claude-work.models')
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set('claude-work.models', 'a', 'all').ok).toBe(false)
  })

  test("the fallback table scopes the same way while no read of the CLI's own catalog is there", () => {
    // no setModels: rawOf gives the hand-kept table
    expect(ids('claude')).toEqual(TABLE.claude.models.map((x) => x.id))
    setScope('claude', scopePatterns('*sonnet*'))
    expect(ids('claude')).toEqual(['claude-sonnet-5-5'])
    expect(excludedModel('claude', 'claude-opus-5-5')).toBe(true)
  })
})

describe('Codex', () => {
  test("codex.models scopes the CLI's list; its hidden models stay outside the list, not left out by it", () => {
    setModels('codex', CODEX)
    setScope('codex', scopePatterns('gpt-6-*'))
    expect(ids('codex')).toEqual(['gpt-6-sol', 'gpt-6-luna'])
    expect(others('codex')).toEqual(['gpt-5.6-sol', 'gpt-5.5-hidden'])
    expect(left('codex')).toEqual(['gpt-5.6-sol'])
    expect(excludedModel('codex', 'gpt-5.6-sol')).toBe(true)
    expect(excludedModel('codex', 'gpt-5.5-hidden')).toBe(false)
    expect(findModel('codex', 'gpt-5.6-sol')?.id).toBe('gpt-5.6-sol')
    expect(findModel('codex', 'gpt-5.5-hidden')?.id).toBe('gpt-5.5-hidden')
  })

  test('its built-in fallback table (used until `codex debug models` answers) is scoped too, and its default is untouched', () => {
    const table = TABLE.codex.models.map((x) => x.id)
    expect(ids('codex')).toEqual(table)
    setScope('codex', scopePatterns('gpt-6.1-sol, gpt-6-sol'))
    expect(ids('codex')).toEqual(['gpt-6.1-sol', 'gpt-6-sol'])
    expect(left('codex')).toEqual(table.filter((id) => !['gpt-6.1-sol', 'gpt-6-sol'].includes(id)))
    // the table itself is never changed by a scope
    expect(TABLE.codex.models.map((x) => x.id)).toEqual(table)
    expect(must(modelsOf('codex')).default).toBe(TABLE.codex.default)
    setScope('codex', undefined)
    expect(ids('codex')).toEqual(table)
  })
})

describe('pi', () => {
  test("pi.models applies on top of pi's own enabledModels: a model is offered only when both let it through", () => {
    const restore = piSettings(['spark/*', 'opencode-go/*'])
    try {
      setModels('pi', PI)
      expect(ids('pi')).toEqual(['spark/qwen3', 'opencode-go/deepseek-v4', 'opencode-go/glm-5'])
      setScope('pi', scopePatterns('opencode-go/deepseek-*, spark/*'))
      expect(ids('pi')).toEqual(['opencode-go/deepseek-v4', 'spark/qwen3'])
      // a pattern that only the other list could match offers nothing of its own: anthropic is outside pi's list
      setScope('pi', scopePatterns('anthropic/*, opencode-go/glm-5'))
      expect(ids('pi')).toEqual(['opencode-go/glm-5'])
    } finally {
      restore()
    }
  })

  test("a model outside pi's enabledModels stays usable by id and is never counted as left out by Shepherdr's list", () => {
    const restore = piSettings(['spark/*', 'opencode-go/*'])
    try {
      setModels('pi', PI)
      setScope('pi', scopePatterns('spark/*'))
      expect(ids('pi')).toEqual(['spark/qwen3'])
      // what the list leaves out: pi's enabled models it does not keep; the one pi itself does not enable is just an other
      expect(left('pi')).toEqual(['opencode-go/deepseek-v4', 'opencode-go/glm-5'])
      expect(others('pi')).toEqual(['opencode-go/deepseek-v4', 'opencode-go/glm-5', 'anthropic/claude-opus-5-5'])
      expect(must(scopeView('pi')).universe.map((x) => x.id)).toEqual(['spark/qwen3', 'opencode-go/deepseek-v4', 'opencode-go/glm-5'])
      expect(excludedModel('pi', 'opencode-go/glm-5')).toBe(true)
      expect(excludedModel('pi', 'glm-5')).toBe(true)
      expect(excludedModel('pi', 'anthropic/claude-opus-5-5')).toBe(false)
      expect(findModel('pi', 'claude-opus-5-5')?.id).toBe('anthropic/claude-opus-5-5')
      expect(findModel('pi', 'opencode-go/glm-5')?.id).toBe('opencode-go/glm-5')
    } finally {
      restore()
    }
  })

  test('with no enabledModels pi.models narrows the whole list, and a pi:level suffix of enabledModels still only scopes', () => {
    const restore = piSettings()
    try {
      setModels('pi', PI)
      expect(ids('pi').length).toBe(4)
      setScope('pi', scopePatterns('anthropic/*'))
      expect(ids('pi')).toEqual(['anthropic/claude-opus-5-5'])
      expect(left('pi').length).toBe(3)
    } finally {
      restore()
    }
    const withLevels = piSettings(['spark/qwen3:high', 'opencode-go/glm-5:low'])
    try {
      setScope('pi', undefined)
      setModels('pi', PI)
      expect(ids('pi')).toEqual(['spark/qwen3', 'opencode-go/glm-5'])
      setScope('pi', scopePatterns('opencode-go/*'))
      expect(ids('pi')).toEqual(['opencode-go/glm-5'])
      expect(left('pi')).toEqual(['spark/qwen3'])
    } finally {
      withLevels()
    }
  })

  test('pi.models all (or none) leaves pi exactly as its own settings have it', () => {
    const restore = piSettings(['spark/*'])
    try {
      setModels('pi', PI)
      const before = ids('pi')
      setScope('pi', undefined)
      expect(ids('pi')).toEqual(before)
      expect(left('pi')).toEqual([])
      expect(must(scopeView('pi')).patterns).toBeUndefined()
    } finally {
      restore()
    }
  })
})

describe('OpenCode', () => {
  test('opencode.models keeps the behaviour it had: the models left out go to the others, findable by id', () => {
    setModels('opencode', OPENCODE)
    setScope('opencode', scopePatterns('*-free'))
    expect(ids('opencode')).toEqual(['opencode/minimax-m3.1-flash-free', 'opencode-go/longcat-2.5-free'])
    expect(others('opencode')).toEqual(['opencode/zen-paid', 'opencode-go/deepseek-v4'])
    expect(left('opencode')).toEqual(['opencode/zen-paid', 'opencode-go/deepseek-v4'])
    expect(findModel('opencode', 'opencode-go/deepseek-v4')?.id).toBe('opencode-go/deepseek-v4')
    expect(excludedModel('opencode', 'opencode-go/deepseek-v4')).toBe(true)
    expect(excludedModel('opencode', 'opencode/minimax-m3.1-flash-free')).toBe(false)
    // a pattern on the model alone matches it under any provider
    setScope('opencode', scopePatterns('deepseek-*'))
    expect(ids('opencode')).toEqual(['opencode-go/deepseek-v4'])
  })
})

describe('Antigravity', () => {
  test('agy.models picks among the base models; each keeps its efforts, and a full id of a model left out is still found', () => {
    setModels('agy', AGY)
    expect(ids('agy')).toEqual(['gemini-3.8-flash', 'claude-opus-5-5', 'gpt-oss-120b'])
    setScope('agy', scopePatterns('gemini-*, gpt-*'))
    expect(ids('agy')).toEqual(['gemini-3.8-flash', 'gpt-oss-120b'])
    expect(must(must(modelsOf('agy')).models[0]).efforts).toEqual(['low', 'high'])
    expect(left('agy')).toEqual(['claude-opus-5-5'])
    // the model, its name and its full id (a base id with an effort) all find the one left out
    expect(findModel('agy', 'claude-opus-5-5')?.id).toBe('claude-opus-5-5')
    expect(findModel('agy', 'Claude Opus 5.5')?.id).toBe('claude-opus-5-5')
    expect(findModel('agy', 'claude-opus-5-5-high')?.id).toBe('claude-opus-5-5')
    expect(excludedModel('agy', 'claude-opus-5-5-high')).toBe(true)
    expect(excludedModel('agy', 'gemini-3.8-flash-low')).toBe(false)
    // --model takes a full id: a model left out keeps its ids, so a slot that names it still starts on its own id
    expect(agyIds()).toEqual(['gemini-3.8-flash-low', 'gemini-3.8-flash-high', 'gpt-oss-120b', 'claude-opus-5-5-high'])
    expect(modelArg('agy', 'claude-opus-5-5-high')).toBe('claude-opus-5-5-high')
    expect(modelArg('agy', 'Claude Opus 5.5')).toBe('claude-opus-5-5')
  })
})

describe('a list that matches nothing', () => {
  test('keeps every model on offer for each CLI, and says so in the view', () => {
    setModels('claude', CLAUDE)
    setModels('codex', CODEX)
    setModels('opencode', OPENCODE)
    setModels('agy', AGY)
    const restore = piSettings()
    try {
      setModels('pi', PI)
      for (const kind of SCOPED_CLIS) {
        const all = ids(kind)
        setScope(kind, scopePatterns('no-such-model-*'))
        expect(ids(kind)).toEqual(all)
        expect(scopeView(kind)).toMatchObject({ unmatched: true, excluded: [], patterns: ['no-such-model-*'] })
        expect(excludedModel(kind, all[0])).toBe(false)
        setScope(kind, undefined)
        expect(must(scopeView(kind)).unmatched).toBe(false)
      }
    } finally {
      restore()
    }
  })

  test('a CLI that cannot list its models yet has nothing to match, so it is no warning', () => {
    setScope('pi', scopePatterns('spark/*'))
    // no list read: pi has no models of its own to tell
    expect(scopeView('pi')).toMatchObject({ universe: [], excluded: [], unmatched: false })
    setScope('opencode', scopePatterns('*-free'))
    expect(scopeView('opencode')).toMatchObject({ universe: [], excluded: [], unmatched: false })
  })
})
