// Each CLI's models and effort levels, as read from the CLI itself (models.ts): what its output looks like here
import { afterEach, describe, expect, test } from 'bun:test'
import { chmodSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  offers,
  agyFrom,
  claudeFrom,
  codexFrom,
  effortFor,
  effortsOf,
  findModel,
  helpLevels,
  installOf,
  knowsModels,
  modelArg,
  modelsOf,
  nearest,
  opencodeFrom,
  opencodeList,
  parseAgy,
  parseClaude,
  parseCodex,
  parsePi,
  piEnabled,
  piFrom,
  piMeta,
  rawOf,
  read,
  refresh,
  scopeModels,
  scopeOpencodeText,
  scopePatterns,
  scopePi,
  setModels,
  setOpencodeScope,
  setOpenRouterFetch,
  setOpenRouterList,
  stillHolds,
  withMeta,
  withPublished,
  type CliModels,
  type Model,
} from '../server/live/models.ts'
import { opencodeConfigDir, opencodeDataDir } from '../server/live/opencode.ts'
import { home } from '../server/store.ts'
import { freeOf } from '../shared/model-catalog.ts'
import { tmp } from './tmp.ts'

describe('reading what each CLI takes', () => {
  test("Claude Code's catalog: the newest of each family, its levels by capability, older ones by id", () => {
    const grep = [
      '{id:"claude-haiku-4-5",family:"haiku",display_name:"Haiku 4.5"',
      'capabilities:["context_management"]',
      '{id:"claude-haiku-5-5",family:"haiku",display_name:"Haiku 5.5"',
      'capabilities:["effort","max_effort","xhigh_effort"]',
      'default_effort:"medium"',
      '{id:"claude-sonnet-4-6",family:"sonnet",display_name:"Sonnet 4.6"',
      'capabilities:["effort","max_effort"]',
      '{id:"claude-opus-5-5",family:"opus",display_name:"Opus 5.5"',
      'capabilities:["effort","max_effort","xhigh_effort"]',
      'default_effort:"medium"',
      '{id:"claude-fable-5-1",family:"fable",display_name:"Fable 5.1"',
      'capabilities:["effort","xhigh_effort"]',
      'default_effort:"high"',
      // another catalog's later in the file: not a model's
      'capabilities:["web_search"]',
      'default_effort:"xhigh"',
    ].join('\n')
    const help = '  --effort <level>                      Effort level for the current session\n                                        (low, medium, high, xhigh, max)\n'
    const c = parseClaude(grep, help)!
    expect(c.models.map((m) => [m.label, m.efforts.join(' '), m.effort])).toEqual([
      ['Fable 5.1', 'low medium high xhigh', 'high'],
      ['Opus 5.5', 'low medium high xhigh max', 'medium'],
      ['Sonnet 4.6', 'low medium high max', undefined],
      ['Haiku 5.5', 'low medium high xhigh max', 'medium'],
    ])
    expect(c.others!.map((m) => [m.id, m.efforts])).toEqual([['claude-haiku-4-5', []]])
    expect(c.default).toBe('claude-opus-5-5')
    expect(parseClaude('', help)).toBeUndefined()
  })
  test("Codex's catalog: the models its picker lists, hidden ones still taken, levels lowest first", () => {
    const json = JSON.stringify({
      models: [
        {
          slug: 'gpt-6-sol',
          display_name: 'GPT-6-Sol',
          visibility: 'list',
          default_reasoning_level: 'medium',
          supported_reasoning_levels: [{ effort: 'ultra' }, { effort: 'low' }, { effort: 'high' }],
        },
        { slug: 'auto-review', display_name: 'Auto Review', visibility: 'hide', supported_reasoning_levels: [{ effort: 'low' }] },
      ],
    })
    const c = parseCodex(json)!
    expect(c.models).toEqual([{ id: 'gpt-6-sol', label: 'GPT-6-Sol', efforts: ['low', 'high', 'ultra'] }])
    expect(c.others!.map((m) => m.id)).toEqual(['auto-review'])
    expect(c.efforts).toEqual(['low', 'high', 'ultra'])
    expect(parseCodex('not json')).toBeUndefined()
  })
  test("pi's list: provider/model ids and names, levels only where it thinks", () => {
    const list = [
      'provider  model            context  thinking  images',
      'openai    gpt-6@x          1M       yes       yes',
      'anthro    claude@x         1M       no        yes',
      'other     gpt-6@x          1M       yes       no',
    ].join('\n')
    const help = '  --thinking <level>             Set thinking level: off, minimal, low, medium, high, xhigh, max\n'
    expect(helpLevels(help, '--thinking')).toEqual(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    const c = parsePi(list, help)!
    expect(c.models.map((m) => [m.id, m.label, m.efforts.length])).toEqual([
      ['openai/gpt-6@x', 'openai/gpt-6@x', 7],
      ['anthro/claude@x', 'anthro/claude@x', 0],
      ['other/gpt-6@x', 'other/gpt-6@x', 7],
    ])
    setModels('pi', c)
    try {
      expect(findModel('pi', 'claude@x')?.id).toBe('anthro/claude@x')
      // a model that doesn't think gets no level
      expect(effortFor('pi', 'high', 'claude@x')).toBeUndefined()
      expect(effortFor('pi', 'ultra', 'openai/gpt-6@x')).toBe('max')
    } finally {
      setModels('pi', undefined)
    }
  })
  test("pi's enabledModels scope its list, in their order, the rest kept by id", () => {
    const m = (id: string) => ({ id, label: id, efforts: [] })
    const c = { models: ['anthropic/claude-opus-5-5', 'anthropic/claude-haiku-4-5', 'commandcode/deepseek/v4', 'openrouter/deepseek/v4', 'spark/qwen'].map(m), efforts: [] }
    const s = scopePi(c, ['spark/qwen', 'ANTHROPIC/claude-opus-*:high', 'deepseek/v4', 'nothing/here'])
    expect(s.models.map((x) => x.id)).toEqual(['spark/qwen', 'anthropic/claude-opus-5-5', 'commandcode/deepseek/v4', 'openrouter/deepseek/v4'])
    expect(s.others!.map((x) => x.id)).toEqual(['anthropic/claude-haiku-4-5'])
    // no settings, or none of them matching: the whole list
    expect(scopePi(c, undefined)).toBe(c)
    expect(scopePi(c, ['nothing/here'])).toBe(c)
    const dir = tmp('pi-settings')
    const was = process.env.PI_CODING_AGENT_DIR
    process.env.PI_CODING_AGENT_DIR = dir
    try {
      expect(piEnabled()).toBeUndefined()
      writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledModels: ['spark/qwen', 3, ''] }))
      expect(piEnabled()).toEqual(['spark/qwen'])
      setModels('pi', c)
      expect(findModel('pi', 'claude-haiku-4-5')?.id).toBe('anthropic/claude-haiku-4-5')
      // a list read before names had their provider gets it too
      setModels('pi', { models: [{ id: 'spark/qwen', label: 'qwen', efforts: [] }], efforts: [] })
      expect(modelsOf('pi')!.models.map((x) => x.label)).toEqual(['spark/qwen'])
    } finally {
      setModels('pi', undefined)
      if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
      else process.env.PI_CODING_AGENT_DIR = was
    }
  })
  test("pi's list is asked again as soon as its models.json, its logins or its settings change, and every few hours anyway", () => {
    const dir = tmp('pi-from')
    const models = join(dir, 'models.json')
    // no files yet: a pi with nothing of its own
    const none = piFrom(dir)
    expect(none).toBe('models.json@0 auth.json@0 settings.json@0')
    writeFileSync(models, '{"providers":{}}')
    utimesSync(models, new Date(), new Date(1_800_000_000_000))
    const one = piFrom(dir)
    expect(one).not.toBe(none)
    // looked at again with nothing changed: the same
    expect(piFrom(dir)).toBe(one)
    // a model added to a provider (the Spark's new resident)
    utimesSync(models, new Date(), new Date(1_800_000_060_000))
    const two = piFrom(dir)
    expect(two).not.toBe(one)
    // a new login
    writeFileSync(join(dir, 'auth.json'), '{}')
    expect(piFrom(dir)).not.toBe(two)
    // a model added to its enabledModels: OpenRouter's models are listed only once named there
    const login = piFrom(dir)
    writeFileSync(join(dir, 'settings.json'), '{"enabledModels":["openrouter/thinkingmachines/inkling-2-small:free"]}')
    expect(piFrom(dir)).not.toBe(login)
    const kept = { models: [{ id: 'spark/qwen', label: 'spark/qwen', efforts: [] }], efforts: [], from: two, at: 1_000 }
    expect(stillHolds('pi', kept, two, 2_000)).toBe(true)
    expect(stillHolds('pi', kept, piFrom(dir), 2_000)).toBe(false)
    // one kept before pi's files were looked at holds nothing: it is asked again once
    expect(stillHolds('pi', { ...kept, from: undefined }, two, 2_000)).toBe(false)
    expect(stillHolds('pi', kept, two, 1_000 + 6 * 3_600_000)).toBe(false)
    // claude by its install alone; none kept holds nothing
    expect(stillHolds('claude', { ...kept, from: 'bin@1' }, 'bin@1', 1e15)).toBe(true)
    expect(stillHolds('claude', { ...kept, from: 'bin@1' }, 'bin@2', 2_000)).toBe(false)
    expect(stillHolds('pi', undefined, two)).toBe(false)
  })
  test("Codex's list is asked again as soon as its config or its install changes, and every few hours anyway", () => {
    const dir = tmp('codex-from')
    const config = join(dir, 'config.toml')
    const none = codexFrom(dir, '@0')
    expect(none).toBe('config.toml@0 @0')
    // a config written (a model provider or a profile added)
    writeFileSync(config, 'model = "gpt-6"')
    utimesSync(config, new Date(), new Date(1_800_000_000_000))
    const one = codexFrom(dir, '@0')
    expect(one).not.toBe(none)
    expect(codexFrom(dir, '@0')).toBe(one)
    utimesSync(config, new Date(), new Date(1_800_000_060_000))
    const two = codexFrom(dir, '@0')
    expect(two).not.toBe(one)
    // a new install
    const newer = codexFrom(dir, '/opt/codex@5')
    expect(newer).not.toBe(two)
    const kept = { models: [{ id: 'gpt-6', label: 'gpt-6', efforts: [] }], efforts: [], from: two, at: 1_000 }
    expect(stillHolds('codex', kept, two, 2_000)).toBe(true)
    expect(stillHolds('codex', kept, newer, 2_000)).toBe(false)
    expect(stillHolds('codex', { ...kept, from: undefined }, two, 2_000)).toBe(false)
    expect(stillHolds('codex', kept, two, 1_000 + 6 * 3_600_000)).toBe(false)
  })
  test("OpenCode's list is asked again as soon as its config, its logins or its install changes, and every few hours anyway", () => {
    const config = tmp('opencode-config')
    const data = tmp('opencode-data')
    const none = opencodeFrom(config, data, '@0')
    expect(none).toBe('opencode.json@0 opencode.jsonc@0 auth.json@0 @0')
    // a provider added to its config
    writeFileSync(join(config, 'opencode.jsonc'), '{}')
    utimesSync(join(config, 'opencode.jsonc'), new Date(), new Date(1_800_000_000_000))
    const one = opencodeFrom(config, data, '@0')
    expect(one).not.toBe(none)
    expect(opencodeFrom(config, data, '@0')).toBe(one)
    utimesSync(join(config, 'opencode.jsonc'), new Date(), new Date(1_800_000_060_000))
    const two = opencodeFrom(config, data, '@0')
    expect(two).not.toBe(one)
    // a new login
    writeFileSync(join(data, 'auth.json'), '{}')
    const login = opencodeFrom(config, data, '@0')
    expect(login).not.toBe(two)
    // a new install
    const newer = opencodeFrom(config, data, '/opt/opencode@5')
    expect(newer).not.toBe(login)
    const kept = { models: [{ id: 'nvidia/z-ai/glm', label: 'glm', efforts: [] }], efforts: [], from: login, at: 1_000 }
    expect(stillHolds('opencode', kept, login, 2_000)).toBe(true)
    expect(stillHolds('opencode', kept, newer, 2_000)).toBe(false)
    expect(stillHolds('opencode', kept, login, 1_000 + 6 * 3_600_000)).toBe(false)
  })
  test("Antigravity's list is asked again as soon as its settings or its install change, and every few hours anyway", () => {
    const dir = tmp('agy-from')
    const settings = join(dir, 'settings.json')
    const none = agyFrom(dir, '@0')
    expect(none).toBe('settings.json@0 @0')
    // a custom model added to its settings
    writeFileSync(settings, '{"customModels":[]}')
    utimesSync(settings, new Date(), new Date(1_800_000_000_000))
    const one = agyFrom(dir, '@0')
    expect(one).not.toBe(none)
    expect(agyFrom(dir, '@0')).toBe(one)
    utimesSync(settings, new Date(), new Date(1_800_000_060_000))
    const two = agyFrom(dir, '@0')
    expect(two).not.toBe(one)
    // a new install
    const newer = agyFrom(dir, '/opt/agy@5')
    expect(newer).not.toBe(two)
    const kept = { models: [{ id: 'gemini-3.8-flash', label: 'gemini', efforts: [] }], efforts: [], from: two, at: 1_000 }
    expect(stillHolds('agy', kept, two, 2_000)).toBe(true)
    expect(stillHolds('agy', kept, newer, 2_000)).toBe(false)
    expect(stillHolds('agy', { ...kept, from: undefined }, two, 2_000)).toBe(false)
    expect(stillHolds('agy', kept, two, 1_000 + 6 * 3_600_000)).toBe(false)
  })
  test("an install is its path and when it changed (@0 when there is none); claude's is undefined when there is none", () => {
    expect(installOf('sh')).toMatch(/^\/.+@[\d.]+$/)
    expect(installOf('shepherdr-no-such-cli')).toBe('@0')
    expect(claudeFrom('@0')).toBeUndefined()
    expect(claudeFrom('/opt/claude@5')).toBe('/opt/claude@5')
  })
  test("OpenCode's folders follow XDG_CONFIG_HOME and XDG_DATA_HOME, or ~/.config and ~/.local/share", () => {
    const was = [process.env.XDG_CONFIG_HOME, process.env.XDG_DATA_HOME]
    try {
      process.env.XDG_CONFIG_HOME = tmp('xdg-config')
      process.env.XDG_DATA_HOME = tmp('xdg-data')
      expect(opencodeConfigDir()).toBe(join(process.env.XDG_CONFIG_HOME, 'opencode'))
      expect(opencodeDataDir()).toBe(join(process.env.XDG_DATA_HOME, 'opencode'))
    } finally {
      if (was[0] === undefined) delete process.env.XDG_CONFIG_HOME
      else process.env.XDG_CONFIG_HOME = was[0]
      if (was[1] === undefined) delete process.env.XDG_DATA_HOME
      else process.env.XDG_DATA_HOME = was[1]
    }
    expect(opencodeConfigDir()).toMatch(/[/\\]opencode$/)
  })

  test("pi's scoped list is kept while neither its list nor its enabledModels change", () => {
    // a snapshot asks for pi's models thousands of times (each place's restart hint): scoping them every time made it
    // take seconds, and the screen never loaded
    const m = (id: string) => ({ id, label: id, efforts: [] })
    const c = { models: ['spark/qwen', 'openrouter/deepseek/v4'].map(m), efforts: [] }
    const dir = tmp('pi-scope-kept')
    const file = join(dir, 'settings.json')
    const was = process.env.PI_CODING_AGENT_DIR
    process.env.PI_CODING_AGENT_DIR = dir
    try {
      writeFileSync(file, JSON.stringify({ enabledModels: ['deepseek/*'] }))
      setModels('pi', c)
      const first = modelsOf('pi')!
      expect(first.models.map((x) => x.id)).toEqual(['openrouter/deepseek/v4'])
      // asked again with nothing changed: the very same list, not scoped again
      expect(modelsOf('pi')).toBe(first)
      // its enabledModels changed: scoped again
      writeFileSync(file, JSON.stringify({ enabledModels: ['spark/*'] }))
      utimesSync(file, new Date(), new Date(Date.now() + 5000))
      expect(modelsOf('pi')!.models.map((x) => x.id)).toEqual(['spark/qwen'])
      // a new list from the CLI: scoped again
      setModels('pi', { ...c, models: [...c.models, m('spark/other')] })
      expect(modelsOf('pi')!.models.map((x) => x.id)).toEqual(['spark/qwen', 'spark/other'])
    } finally {
      setModels('pi', undefined)
      if (was === undefined) delete process.env.PI_CODING_AGENT_DIR
      else process.env.PI_CODING_AGENT_DIR = was
    }
  })
  test('a level a model lacks becomes the nearest it has, a tie going lower', () => {
    expect(nearest(['low', 'medium', 'high'], 'max')).toBe('high')
    expect(nearest(['low', 'high'], 'medium')).toBe('low')
    expect(nearest(['off', 'low'], 'none')).toBe('off')
    expect(nearest(['low'], 'nonsense')).toBeUndefined()
    expect(nearest(['low'], 'default')).toBeUndefined()
    // aliases name a family's newest
    expect(findModel('claude', 'sonnet')?.id).toBe('claude-sonnet-5-5')
    expect(findModel('claude', 'HAIKU 5.5')?.id).toBe('claude-haiku-5-5')
  })

  test('a level with no rank is taken only as it is written; the nearest is picked among the ranked ones', () => {
    expect(nearest(['thinking', 'high'], 'thinking')).toBe('thinking')
    expect(nearest(['thinking', 'high'], 'low')).toBe('high')
    expect(nearest(['none', 'thinking'], 'low')).toBe('none')
    expect(nearest(['low', 'thinking'], 'medium')).toBe('low')
    expect(nearest(['thinking', 'default'], 'high')).toBeUndefined()
    expect(nearest(['thinking', 'default'], 'thinking')).toBe('thinking')
    expect(nearest(['thinking'], 'max')).toBeUndefined()
    // a level that has no rank asks for nothing nearer
    expect(nearest(['low', 'high'], 'thinking')).toBeUndefined()
  })
})

describe('OpenCode: its own models and variants', () => {
  test('its enabled models with their variants as efforts; the levels of all of them, ranked ones first', async () => {
    const dir = tmp('models-opencode')
    const bin = join(dir, 'opencode')
    const data = [
      { id: 'minimax-m3.1-flash-free', providerID: 'opencode', name: 'MiniMax M3.1 Flash', variants: [{ id: 'high' }, { id: 'thinking' }, { id: 'none' }], enabled: true },
      { id: 'z-ai/glm-5.3-flash', providerID: 'nvidia', name: 'GLM 5.3 Flash', variants: [{ id: 'default' }, { id: 'low' }], enabled: true },
      { id: 'old', providerID: 'opencode', name: 'Old', variants: [{ id: 'max' }], enabled: false },
    ]
    // a stand-in for `opencode api --standalone model.list` (and model.default): prints the answer and nothing else
    writeFileSync(
      bin,
      `#!/bin/sh
case "$*" in
  *model.default*) printf '%s' '${JSON.stringify({ data: data[0] })}' ;;
  *) printf '%s' '${JSON.stringify({ data })}' ;;
esac
`,
    )
    chmodSync(bin, 0o755)
    const saved = process.env.SHEPHERDR_OPENCODE_BIN
    process.env.SHEPHERDR_OPENCODE_BIN = bin
    try {
      // the models are named as the CLI takes them, provider first (as pi names its own), grouped by provider
      expect(await read('opencode')).toEqual({
        models: [
          { id: 'nvidia/z-ai/glm-5.3-flash', label: 'nvidia/z-ai/glm-5.3-flash', efforts: ['default', 'low'] },
          { id: 'opencode/minimax-m3.1-flash-free', label: 'opencode/minimax-m3.1-flash-free', efforts: ['high', 'thinking', 'none'] },
        ],
        efforts: ['none', 'low', 'high', 'default', 'thinking'],
        default: 'opencode/minimax-m3.1-flash-free',
      })
    } finally {
      if (saved === undefined) delete process.env.SHEPHERDR_OPENCODE_BIN
      else process.env.SHEPHERDR_OPENCODE_BIN = saved
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a model takes its own variants as its efforts, found by id or name; a model with none takes none', () => {
    setModels(
      'opencode',
      opencodeList([
        { id: 'opencode/m', label: 'M', efforts: ['thinking', 'high'] },
        { id: 'nvidia/g', label: 'G', efforts: [] },
      ]),
    )
    try {
      expect(effortsOf('opencode', 'opencode/m')).toEqual(['thinking', 'high'])
      expect(effortsOf('opencode', 'M')).toEqual(['thinking', 'high'])
      expect(effortsOf('opencode', 'nvidia/g')).toEqual([])
      expect(findModel('opencode', 'opencode/m')?.id).toBe('opencode/m')
      expect(effortFor('opencode', 'thinking', 'opencode/m')).toBe('thinking')
      expect(effortFor('opencode', 'low', 'opencode/m')).toBe('high')
      expect(knowsModels('opencode')).toBe(true)
    } finally {
      setModels('opencode', undefined)
    }
  })

  test('nothing is listed until OpenCode is asked (no models, no levels); its list holds for six hours, and no pi scoping applies', () => {
    expect(modelsOf('opencode')).toEqual({ models: [], efforts: [] })
    expect(knowsModels('opencode')).toBe(false)
    const now = Date.now()
    const c = { ...opencodeList([{ id: 'opencode/m', label: 'M', efforts: ['high'] }]), at: now }
    expect(stillHolds('opencode', c, undefined, now + 3_600_000)).toBe(true)
    expect(stillHolds('opencode', c, undefined, now + 7 * 3_600_000)).toBe(false)
    // a list kept before its files were looked at holds nothing: asked again once
    expect(stillHolds('opencode', c, 'anything', now)).toBe(false)
  })
})

describe("OpenCode's models scoped by opencode.models", () => {
  const m = (id: string) => ({ id, label: id, efforts: [] })
  const c = { models: ['opencode/minimax-m3.1-flash-free', 'opencode/zen-paid', 'opencode-go/longcat-2.5-free', 'opencode-go/deepseek-v4', 'nvidia/z-ai/glm-5.3-flash'].map(m), efforts: [] }

  test('scopeModels keeps the patterns matches in their order, the rest by id; all, empty and no match keep the list', () => {
    const s = scopeModels(c, ['*-free'])
    expect(s.models.map((x) => x.id)).toEqual(['opencode/minimax-m3.1-flash-free', 'opencode-go/longcat-2.5-free'])
    expect(s.others!.map((x) => x.id)).toEqual(['opencode/zen-paid', 'opencode-go/deepseek-v4', 'nvidia/z-ai/glm-5.3-flash'])
    // a pattern on provider/model, and the order of the patterns
    expect(scopeModels(c, ['opencode-go/*', 'OPENCODE/*-FREE']).models.map((x) => x.id)).toEqual(['opencode-go/longcat-2.5-free', 'opencode-go/deepseek-v4', 'opencode/minimax-m3.1-flash-free'])
    // a nvidia model is found by its model alone (a `*` does not cross the slash of its own vendor)
    expect(scopeModels(c, ['z-ai/glm-*']).models.map((x) => x.id)).toEqual(['nvidia/z-ai/glm-5.3-flash'])
    expect(scopeModels(c, undefined)).toBe(c)
    expect(scopeModels(c, [])).toBe(c)
    expect(scopeModels(c, ['nothing/here'])).toBe(c)
  })

  test('scopePatterns reads the text: commas or spaces, any case; all or empty is every model; junk is refused', () => {
    expect(scopePatterns('*-free')).toEqual(['*-free'])
    expect(scopePatterns(' opencode/*-free ,  OpenCode-Go/longcat-* ')).toEqual(['opencode/*-free', 'opencode-go/longcat-*'])
    expect(scopePatterns('a b,c')).toEqual(['a', 'b', 'c'])
    expect(scopePatterns('all')).toBeUndefined()
    expect(scopePatterns(' ')).toBeUndefined()
    expect(() => scopePatterns('all, *-free')).toThrow('Write all on its own')
    expect(() => scopePatterns('x:high')).toThrow('not a model pattern')
    expect(() => scopePatterns('a$b')).toThrow('not a model pattern')
  })

  test("modelsOf('opencode') follows setOpencodeScope, kept while the list and the patterns hold; the others stay found by id", () => {
    setModels('opencode', { ...c, efforts: [] })
    try {
      expect(modelsOf('opencode')!.models.map((x) => x.id)).toEqual(c.models.map((x) => x.id))
      setOpencodeScope(scopePatterns('*-free'))
      const first = modelsOf('opencode')!
      expect(first.models.map((x) => x.id)).toEqual(['opencode/minimax-m3.1-flash-free', 'opencode-go/longcat-2.5-free'])
      // asked again with nothing changed: the very same list
      expect(modelsOf('opencode')).toBe(first)
      // typed by id, the model outside the menus is still found, and its efforts too
      expect(findModel('opencode', 'opencode-go/deepseek-v4')?.id).toBe('opencode-go/deepseek-v4')
      expect(modelArg('opencode', 'opencode/zen-paid')).toBe('opencode/zen-paid')
      expect(effortsOf('opencode', 'opencode/zen-paid')).toEqual([])
      // no pattern matching: every model again
      setOpencodeScope(scopePatterns('nothing/*'))
      expect(modelsOf('opencode')!.models.length).toBe(c.models.length)
      // all: every model
      setOpencodeScope(undefined)
      expect(modelsOf('opencode')!.models.length).toBe(c.models.length)
    } finally {
      setOpencodeScope(undefined)
      setModels('opencode', undefined)
    }
  })

  test('a junk opencode.models text is logged once and lists every model, never stops the server', () => {
    setModels('opencode', { ...c, efforts: [] })
    const logged: unknown[][] = []
    const was = console.error
    console.error = (...a: unknown[]) => logged.push(a)
    try {
      scopeOpencodeText('*-free, a:b')
      expect(logged).toEqual([['shepherdr: opencode.models ignored: a:b is not a model pattern: use letters, digits, . - _ / and the wildcards * ?']])
      expect(modelsOf('opencode')!.models.length).toBe(c.models.length)
      scopeOpencodeText('*-free')
      expect(logged.length).toBe(1)
      expect(modelsOf('opencode')!.models.length).toBe(2)
    } finally {
      console.error = was
      setOpencodeScope(undefined)
      setModels('opencode', undefined)
    }
  })
})

describe('which harnesses offer a provider', () => {
  test('offers: pi and OpenCode, by their own lists (not scoped), those with a model of the provider', () => {
    setModels('pi', {
      models: [
        { id: 'spark/qwen3', label: 'qwen3', efforts: [] },
        { id: 'anthropic/claude-opus-5-5', label: 'x', efforts: [] },
      ],
      efforts: [],
    })
    setModels('opencode', {
      models: [
        { id: 'opencode/minimax-m3', label: 'm', efforts: [] },
        { id: 'anthropic/claude-haiku-5-5', label: 'h', efforts: [] },
      ],
      efforts: [],
    })
    try {
      expect(offers('spark')).toEqual(['pi'])
      expect(offers('anthropic')).toEqual(['pi', 'opencode'])
      expect(offers('opencode')).toEqual(['opencode'])
      expect(offers('openai')).toEqual([])
    } finally {
      setModels('pi', undefined)
      setModels('opencode', undefined)
    }
  })
})

describe("the price facts of pi's models, from its own catalog", () => {
  test("pi's models-store.json gives each model its price per million tokens and context window, keyed provider/model; nothing when it is missing or broken", () => {
    const dir = tmp('pi-meta')
    writeFileSync(
      join(dir, 'models-store.json'),
      JSON.stringify({
        opencode: {
          models: [
            { id: 'hy4-flash-free', provider: 'opencode', cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1048576 },
            { id: 'hy4', provider: 'opencode', cost: { input: 0.834, output: 2.501, cacheRead: 0.042, cacheWrite: 0 }, contextWindow: null },
            { id: 'nocost', provider: 'opencode', contextWindow: 8000 },
            { id: 'bare', provider: 'opencode' },
            { cost: { input: 1, output: 1 } },
            null,
          ],
          checkedAt: 1,
        },
        'not-a-provider': 'text',
        broken: { models: 'nope' },
      }),
    )
    expect(piMeta(dir)).toEqual({
      'opencode/hy4-flash-free': { cost: { input: 0, output: 0 }, context: 1048576 },
      'opencode/hy4': { cost: { input: 0.834, output: 2.501 } },
      'opencode/nocost': { context: 8000 },
    })
    expect(piMeta(tmp('pi-meta-none'))).toEqual({})
    writeFileSync(join(dir, 'models-store.json'), '{ not json')
    expect(piMeta(dir)).toEqual({})
  })

  test('a price comes from a chat entry only: an image entry of the same id neither overrides nor supplies it, and a router or alias under openrouter has none', () => {
    const dir = tmp('pi-meta-types')
    writeFileSync(
      join(dir, 'models-store.json'),
      JSON.stringify({
        openrouter: {
          models: [
            { id: 'openrouter/auto', type: 'chat', cost: { input: 0, output: 0 }, contextWindow: 2000000 },
            { id: 'openrouter/auto', type: 'image', cost: { input: 0, output: 0 } },
            { id: 'openrouter/free', type: 'chat', cost: { input: 0, output: 0 }, contextWindow: 200000 },
            { id: '~x/y-latest', type: 'chat', cost: { input: 0, output: 0 }, contextWindow: 1000 },
            { id: 'acme/model', type: 'chat', cost: { input: 1, output: 2 } },
            { id: 'acme/model', type: 'image', cost: { input: 9, output: 9 } },
            { id: 'acme/image-first', type: 'image', cost: { input: 5, output: 5 } },
            { id: 'acme/image-first', type: 'chat', cost: { input: 3, output: 4 } },
            { id: 'acme/picture', type: 'image', cost: { input: 7, output: 7 }, contextWindow: 4096 },
            { id: 'acme/typeless', cost: { input: 2, output: 2 } },
          ],
        },
        opencode: {
          models: [{ id: '~x/y', type: 'chat', cost: { input: 0, output: 0 } }],
        },
      }),
    )
    expect(piMeta(dir)).toEqual({
      'openrouter/openrouter/auto': { context: 2000000 },
      'openrouter/openrouter/free': { context: 200000 },
      'openrouter/~x/y-latest': { context: 1000 },
      'openrouter/acme/model': { cost: { input: 1, output: 2 } },
      'openrouter/acme/image-first': { cost: { input: 3, output: 4 } },
      'openrouter/acme/picture': { context: 4096 },
      'openrouter/acme/typeless': { cost: { input: 2, output: 2 } },
      // another provider's entry is no router: its price stays
      'opencode/~x/y': { cost: { input: 0, output: 0 } },
    })
  })

  test('withMeta puts what the catalog says on the models it names; the others keep none, and the list it was given is not changed', () => {
    const c: CliModels = {
      models: [
        { id: 'opencode/hy4', label: 'opencode/hy4', efforts: [] },
        { id: 'openai/gpt', label: 'openai/gpt', efforts: [] },
      ],
      efforts: [],
    }
    const out = withMeta(c, { 'opencode/hy4': { context: 5 } })
    expect(out.models[0]).toEqual({ id: 'opencode/hy4', label: 'opencode/hy4', efforts: [], meta: { context: 5 } })
    expect(out.models[1]).not.toHaveProperty('meta')
    expect(c.models[0]).not.toHaveProperty('meta')
  })

  test("the list read from pi itself carries its catalog's facts: a model with no entry keeps none", async () => {
    const bin = tmp('pi-meta-bin')
    writeFileSync(
      join(bin, 'pi'),
      `#!/bin/sh
case "$1" in
  --list-models) printf '%s\\n' 'provider  model          context  thinking  images' 'opencode  hy4-flash      1M       yes       no' 'openrouter  nvidia/x:free  1M       no        no' ;;
  --help) printf '%s\\n' '  --thinking <level>  Set thinking level: off, minimal, low, medium, high' ;;
esac
`,
    )
    chmodSync(join(bin, 'pi'), 0o755)
    const home = tmp('pi-meta-home')
    writeFileSync(join(home, 'models-store.json'), JSON.stringify({ opencode: { models: [{ id: 'hy4-flash', cost: { input: 0.5, output: 1 }, contextWindow: 1000 }] } }))
    const path = process.env.PATH
    const saved = process.env.PI_CODING_AGENT_DIR
    process.env.PATH = `${bin}:${path}`
    process.env.PI_CODING_AGENT_DIR = home
    try {
      expect((await read('pi'))?.models.map((m) => [m.id, m.meta])).toEqual([
        ['opencode/hy4-flash', { cost: { input: 0.5, output: 1 }, context: 1000 }],
        ['openrouter/nvidia/x:free', undefined],
      ])
    } finally {
      process.env.PATH = path
      if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR
      else process.env.PI_CODING_AGENT_DIR = saved
    }
  })

  test("Claude Code's, Codex's and Antigravity's lists name no price, so their models have no meta", () => {
    const models = [
      parseClaude(
        '{id:"claude-opus-5-5",family:"opus",display_name:"Opus 5.5"\ncapabilities:["effort","max_effort","xhigh_effort"]\ndefault_effort:"medium"',
        '  --effort <level>  (low, medium, high, xhigh, max)\n',
      )?.models,
      parseCodex(JSON.stringify({ models: [{ slug: 'gpt-6-sol', display_name: 'GPT-6-Sol', visibility: 'list', supported_reasoning_levels: [{ effort: 'low' }] }] }))?.models,
      parseAgy('Fetching available models...\ngemini-3.8-flash-low\tGemini 3.8 Flash (Low)')?.models,
    ].flat()
    expect(models.map((m) => m?.id)).toEqual(['claude-opus-5-5', 'gpt-6-sol', 'gemini-3.8-flash'])
    for (const m of models) expect(m).not.toHaveProperty('meta')
  })
})

describe('a forced read of a CLI list: refresh', () => {
  test('refresh reads the list now and keeps it as ask does; a read that fails or lists no model keeps the list it had', async () => {
    const bin = tmp('refresh-bin')
    const listFile = join(bin, 'list.txt')
    writeFileSync(
      join(bin, 'pi'),
      `#!/bin/sh
case "$1" in
  --list-models) cat '${listFile}' ;;
  --help) printf '%s\n' '  --thinking <level>  Set thinking level: off, minimal, low, medium, high' ;;
esac
`,
    )
    chmodSync(join(bin, 'pi'), 0o755)
    const head = 'provider  model  context  thinking  images\n'
    writeFileSync(listFile, `${head}opencode  hy4-flash  1M  yes  no\n`)
    const path = process.env.PATH
    const saved = process.env.PI_CODING_AGENT_DIR
    process.env.PATH = `${bin}:${path}`
    process.env.PI_CODING_AGENT_DIR = tmp('refresh-pi-home')
    setModels('pi', undefined)
    try {
      const first = await refresh('pi')
      expect(first?.models.map((m) => m.id)).toEqual(['opencode/hy4-flash'])
      expect(first?.from).toBe(piFrom())
      expect(typeof first?.at).toBe('number')
      expect(rawOf('pi')?.models.map((m) => m.id)).toEqual(['opencode/hy4-flash'])

      writeFileSync(listFile, `${head}opencode  hy4-flash  1M  yes  no\nopenrouter  nvidia/x:free  1M  no  no\n`)
      // one read of a CLI at a time: a refresh asked while this one runs reads nothing
      const pending = refresh('pi')
      expect(await refresh('pi')).toBeUndefined()
      expect((await pending)?.models.map((m) => m.id)).toEqual(['opencode/hy4-flash', 'openrouter/nvidia/x:free'])
      expect(rawOf('pi')?.models.length).toBe(2)

      // a list with no model in it is no answer: the list kept before stays
      writeFileSync(listFile, 'nothing to read\n')
      expect(await refresh('pi')).toBeUndefined()
      expect(rawOf('pi')?.models.length).toBe(2)

      // a read that cannot start (no pi on PATH) is no answer either
      process.env.PATH = tmp('refresh-without-pi')
      expect(await refresh('pi')).toBeUndefined()
      expect(rawOf('pi')?.models.length).toBe(2)
    } finally {
      process.env.PATH = path
      if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR
      else process.env.PI_CODING_AGENT_DIR = saved
      setModels('pi', undefined)
    }
  })
})

/** OpenRouter's public list with the models given, each with the fields the reader looks at */
const openRouterAnswer = (...ids: string[]) => ({
  data: ids.map((id) => ({
    id,
    created: 1796352012,
    context_length: 1048576,
    pricing: { prompt: '0', completion: '0' },
    architecture: { output_modalities: ['text'] },
    supported_parameters: ['tools'],
  })),
})

/** a fake fetch that answers OpenRouter's list with `body` at `status`, and records the URLs it was asked */
function openRouterFetch(body: unknown, status = 200) {
  const asked: string[] = []
  const f = (async (input: string | URL | Request) => {
    asked.push(String(input))
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { f, asked }
}

/** a fake pi on PATH that lists `list` (its --list-models) and names the thinking levels of its --help */
function fakePi(list: string) {
  const bin = tmp('openrouter-pi-bin')
  writeFileSync(join(bin, 'list.txt'), list)
  writeFileSync(
    join(bin, 'pi'),
    `#!/bin/sh
case "$1" in
  --list-models) cat '${join(bin, 'list.txt')}' ;;
  --help) printf '%s\\n' '  --thinking <level>  Set thinking level: off, minimal, low, medium, high' ;;
esac
`,
  )
  chmodSync(join(bin, 'pi'), 0o755)
  return bin
}

/** read('pi') with the fake pi first on PATH, and a pi home of its own (no models-store, no enabledModels) */
async function readPi(bin: string) {
  const path = process.env.PATH
  const saved = process.env.PI_CODING_AGENT_DIR
  process.env.PATH = `${bin}:${path}`
  process.env.PI_CODING_AGENT_DIR = tmp('openrouter-pi-home')
  try {
    return await read('pi')
  } finally {
    process.env.PATH = path
    if (saved === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = saved
  }
}

describe("pi's list with the models OpenRouter publishes", () => {
  afterEach(() => {
    setOpenRouterList(false)
    setOpenRouterFetch(undefined)
    setModels('pi', undefined)
    rmSync(join(home(), 'openrouter-models.json'), { force: true })
  })

  test('withPublished adds the models pi lacks after its own, gives a model pi lists without a price the published facts, and changes no list it is given', () => {
    const pi: CliModels = {
      models: [
        { id: 'openrouter/acme/free', label: 'openrouter/acme/free', efforts: [], meta: { cost: { input: 0, output: 0 }, context: 9 } },
        { id: 'openrouter/acme/priced', label: 'openrouter/acme/priced', efforts: [], meta: { context: 5 } },
        { id: 'openrouter/acme/bare', label: 'openrouter/acme/bare', efforts: [] },
      ],
      others: [{ id: 'openrouter/acme/kept', label: 'openrouter/acme/kept', efforts: [] }],
      efforts: [],
    }
    const published: Model[] = [
      { id: 'openrouter/acme/free', label: 'openrouter/acme/free', efforts: [], meta: { cost: { input: 5, output: 5 } } },
      { id: 'OPENROUTER/ACME/PRICED', label: 'OPENROUTER/ACME/PRICED', efforts: [], meta: { cost: { input: 2, output: 4 }, context: 100 } },
      { id: 'openrouter/acme/bare', label: 'openrouter/acme/bare', efforts: [], meta: { cost: { input: 1, output: 1 } } },
      { id: 'openrouter/acme/kept', label: 'openrouter/acme/kept', efforts: [], meta: { cost: { input: 1, output: 1 } } },
      { id: 'openrouter/stealth/tinsel-alpha', label: 'openrouter/stealth/tinsel-alpha', efforts: ['low'], meta: { cost: { input: 0, output: 0 } } },
    ]
    const before = JSON.stringify([pi, published])
    const out = withPublished(pi, published)
    expect(out.models.map((m) => m.id)).toEqual(['openrouter/acme/free', 'openrouter/acme/priced', 'openrouter/acme/bare', 'openrouter/stealth/tinsel-alpha'])
    // OpenRouter's price replaces pi's own; each model the published list holds takes tools
    expect(out.models[0]?.meta).toEqual({ cost: { input: 5, output: 5 }, context: 9, tools: true })
    expect(out.models[1]?.meta).toEqual({ cost: { input: 2, output: 4 }, context: 100, tools: true })
    expect(out.models[2]?.meta).toEqual({ cost: { input: 1, output: 1 }, tools: true })
    expect(out.models[3]).toEqual(published[4])
    expect(out.others).toBe(pi.others)
    expect(JSON.stringify([pi, published])).toBe(before)
  })

  test("withPublished marks pi's own OpenRouter models the published list lacks as taking no tools and no price, keeps their other facts, and leaves the rest alone", () => {
    const pi: CliModels = {
      models: [
        { id: 'openrouter/openrouter/auto', label: 'openrouter/openrouter/auto', efforts: [], meta: { context: 9 } },
        { id: 'openrouter/acme/image', label: 'openrouter/acme/image', efforts: [], meta: { cost: { input: 1, output: 1 } } },
        { id: 'openrouter/acme/held', label: 'openrouter/acme/held', efforts: [], meta: { cost: { input: 2, output: 2 }, context: 5 } },
        { id: 'opencode/acme/priced', label: 'opencode/acme/priced', efforts: [], meta: { cost: { input: 3, output: 3 } } },
        { id: 'anthropic/bare', label: 'anthropic/bare', efforts: [] },
      ],
      efforts: [],
    }
    const published: Model[] = [{ id: 'openrouter/acme/held', label: 'openrouter/acme/held', efforts: [], meta: { cost: { input: 4, output: 4 }, context: 100, tools: true } }]
    const out = withPublished(pi, published)
    expect(out.models.map((m) => m.meta)).toEqual([
      { context: 9, tools: false },
      { tools: false },
      { cost: { input: 4, output: 4 }, context: 100, tools: true },
      { cost: { input: 3, output: 3 } },
      undefined,
    ])
    expect(out.models[3]).toBe(pi.models[3])
    expect(out.models[4]).toBe(pi.models[4])
    // a failed read says nothing about tools: an empty published list marks nothing
    expect(withPublished(pi, []).models.map((m) => m.meta)).toEqual(pi.models.map((m) => m.meta))
  })

  test("withPublished takes OpenRouter's price for a model both lists hold, whichever way pi priced it: a price pi gives 0 is paid, and one pi prices is free when OpenRouter says 0", () => {
    const pi: CliModels = {
      models: [
        { id: 'openrouter/acme/paid', label: 'openrouter/acme/paid', efforts: [], meta: { cost: { input: 0, output: 0 }, context: 9 } },
        { id: 'openrouter/acme/free', label: 'openrouter/acme/free', efforts: [], meta: { cost: { input: 3, output: 3 }, context: 7 } },
        { id: 'openrouter/acme/unpriced', label: 'openrouter/acme/unpriced', efforts: [], meta: { cost: { input: 3, output: 3 }, context: 7 } },
      ],
      efforts: [],
    }
    const published: Model[] = [
      { id: 'openrouter/acme/paid', label: 'openrouter/acme/paid', efforts: [], meta: { cost: { input: 2, output: 4 }, tools: true } },
      { id: 'openrouter/acme/free', label: 'openrouter/acme/free', efforts: [], meta: { cost: { input: 0, output: 0 }, context: 50, tools: true } },
      // a model the published list holds with no price: pi's price is no price of OpenRouter's, so the model has none
      { id: 'openrouter/acme/unpriced', label: 'openrouter/acme/unpriced', efforts: [], meta: { context: 60, tools: true } },
    ]
    const out = withPublished(pi, published)
    // pi's context stays only where the published list has none
    expect(out.models.map((m) => m.meta)).toEqual([
      { cost: { input: 2, output: 4 }, context: 9, tools: true },
      { cost: { input: 0, output: 0 }, context: 50, tools: true },
      { context: 60, tools: true },
    ])
    expect(out.models.map((m) => freeOf(m.id, m.meta))).toEqual([undefined, 'cost', undefined])
    expect(pi.models[0]?.meta?.cost).toEqual({ input: 0, output: 0 })
  })

  test("with the switch on, pi's list also takes the models OpenRouter publishes, found by their ids; with it off nothing is asked", async () => {
    const bin = fakePi('provider  model  context  thinking  images\nopenrouter  nvidia/x:free  1M  no  no\n')
    const list = openRouterFetch(openRouterAnswer('nvidia/x:free', 'stealth/tinsel-alpha'))
    setOpenRouterFetch(list.f)
    expect((await readPi(bin))?.models.map((m) => m.id)).toEqual(['openrouter/nvidia/x:free'])
    expect(list.asked).toEqual([])
    setOpenRouterList(true)
    const got = await readPi(bin)
    expect(got?.models.map((m) => m.id)).toEqual(['openrouter/nvidia/x:free', 'openrouter/stealth/tinsel-alpha'])
    // pi's own model takes the published price, which it had none of; the one only OpenRouter lists comes whole. Both take tools
    expect(got?.models.map((m) => m.meta)).toEqual([
      { cost: { input: 0, output: 0 }, context: 1048576, released: 1796352012_000, tools: true },
      { cost: { input: 0, output: 0 }, context: 1048576, released: 1796352012_000, tools: true },
    ])
    expect(list.asked).toEqual(['https://openrouter.ai/api/v1/models'])
  })

  test("with the switch on and OpenRouter's list failing, pi's own list is returned whole", async () => {
    const bin = fakePi('provider  model  context  thinking  images\nopenrouter  nvidia/x:free  1M  no  no\n')
    const own = await readPi(bin)
    setOpenRouterList(true)
    setOpenRouterFetch(openRouterFetch('oops', 500).f)
    expect(await readPi(bin)).toEqual(own)
  })

  test("with the switch on, a model of pi's own list that the published list lacks is read as taking no tools: a router, and any model it does not hold", async () => {
    const bin = fakePi('provider  model  context  thinking  images\nopenrouter  openrouter/auto  1M  no  no\nopenrouter  nvidia/x:free  1M  no  no\n')
    setOpenRouterList(true)
    setOpenRouterFetch(openRouterFetch(openRouterAnswer('nvidia/x:free')).f)
    expect((await readPi(bin))?.models.map((m) => [m.id, m.meta?.tools])).toEqual([
      ['openrouter/openrouter/auto', false],
      ['openrouter/nvidia/x:free', true],
    ])
  })

  test('in a test with the switch on and no fetch given, nothing is fetched and pi’s own list is returned', async () => {
    const bin = fakePi('provider  model  context  thinking  images\nopenrouter  nvidia/x:free  1M  no  no\n')
    const own = await readPi(bin)
    setOpenRouterList(true)
    expect(await readPi(bin)).toEqual(own)
  })

  test('a change of the switch asks pi again: the list read before it no longer says what it was made from, and a value that does not change keeps it', () => {
    setModels('pi', { models: [{ id: 'openrouter/nvidia/x:free', label: 'openrouter/nvidia/x:free', efforts: [] }], efforts: [], from: 'pi-files@1' })
    setOpenRouterList(true)
    expect(rawOf('pi')?.from).toBeUndefined()
    expect(rawOf('pi')?.models.length).toBe(1)
    setModels('pi', { models: [{ id: 'openrouter/nvidia/x:free', label: 'openrouter/nvidia/x:free', efforts: [] }], efforts: [], from: 'pi-files@2' })
    setOpenRouterList(true)
    expect(rawOf('pi')?.from).toBe('pi-files@2')
  })
})
