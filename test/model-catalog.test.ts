// The model catalog: which models each CLI lists, by when they were first and last seen, and what changed between two
// reads (appeared, gone, back, free, paid). A fixed clock, and a catalog in memory or in a folder of its own (never the
// operator's Shepherdr home).
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { catalogTable, ModelCatalog, newsOf, tierIn } from '../server/live/model-catalog.ts'
import type { Model } from '../server/live/models.ts'
import { Settings } from '../server/live/settings.ts'
import { type CatalogEntry, type CatalogEvent, type CatalogRow, freeOf, type ModelCatalogView, type ModelMeta } from '../shared/model-catalog.ts'
import type { TestResult } from '../shared/model-policy.ts'
import { tmp } from './tmp.ts'

const at = (iso: string) => Date.parse(iso)
const DAY = 86_400_000
const T0 = at('2026-12-01T10:00:00Z')
const T1 = at('2026-12-01T11:00:00Z')
const T2 = at('2026-12-01T12:00:00Z')
const T3 = at('2026-12-01T13:00:00Z')
const T4 = at('2026-12-01T14:00:00Z')
const FREE: ModelMeta = { cost: { input: 0, output: 0 } }
const PAID: ModelMeta = { cost: { input: 0.5, output: 2 } }

/** a model as a CLI's list has it: its id, its label (the id by default) and what its own list says of it */
const model = (id: string, meta?: ModelMeta, label = id): Model => ({ id, label, efforts: [], ...(meta ? { meta } : {}) })

describe('freeOf: a known price decides, the name only without one', () => {
  test('a model that costs nothing is free by its price; one with any price is paid whatever its name says', () => {
    expect(freeOf('hy4-flash', FREE)).toBe('cost')
    expect(freeOf('big-pickle', { cost: { input: 0, output: 0 }, context: 200000 })).toBe('cost')
    expect(freeOf('hy4-flash-free', { cost: { input: 0.1, output: 0 } })).toBeUndefined()
    expect(freeOf('flint:free', PAID)).toBeUndefined()
  })

  test('without a known price the name decides: -free or :free in any case, and nothing else', () => {
    expect(freeOf('subq-savant-1.4-free')).toBe('name')
    expect(freeOf('nemotron:FREE')).toBe('name')
    expect(freeOf('e-free', { context: 1000 })).toBe('name')
    expect(freeOf('freeze-dried')).toBeUndefined()
    expect(freeOf('glm-5.3-flash')).toBeUndefined()
  })
})

describe('ModelCatalog: what each read changed', () => {
  test('an empty list changes nothing: a failed read ends no model and is no baseline either', () => {
    const c = new ModelCatalog(true)
    expect(c.observe('claude', [], T0)).toEqual([])
    expect(c.entries()).toEqual([])
    // the first real read after it is still the baseline: no news
    expect(c.observe('claude', [model('claude-opus-5-5')], T1)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toMatchObject({ firstSeen: T1, lastSeen: T1 })
  })

  test('the first read of a CLI records every model it lists as a baseline, with no events', () => {
    const c = new ModelCatalog(true)
    expect(c.observe('claude', [model('claude-opus-5-5', undefined, 'Opus 5.5'), model('claude-sonnet-5-5')], T0)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toEqual({ key: 'claude/claude-opus-5-5', kind: 'claude', id: 'claude-opus-5-5', label: 'Opus 5.5', firstSeen: T0, lastSeen: T0 })
    expect(c.entry('claude/claude-sonnet-5-5')).toMatchObject({ firstSeen: T0, lastSeen: T0 })
  })

  test('a model unknown to a later read appears, once', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T0)
    const events = c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5'), model('claude-haiku-5-5')], T1)
    expect(events).toEqual([{ type: 'appeared', entry: expect.objectContaining({ key: 'claude/claude-haiku-5-5', firstSeen: T1, lastSeen: T1 }) }])
    expect(c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5'), model('claude-haiku-5-5')], T2)).toEqual([])
  })

  test('a listed model moves its last sighting on and takes its label and meta as they are now; a miss before it is cleared', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5', undefined, 'Opus 5.5'), model('claude-sonnet-5-5')], T0)
    expect(c.observe('claude', [model('claude-opus-5-5', undefined, 'Opus 5.5 (new)')], T1)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toMatchObject({ label: 'Opus 5.5 (new)', firstSeen: T0, lastSeen: T1 })
    // one read without opus: a miss; a read with it again clears the miss, so the next miss is the first again
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T2)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')?.misses).toBe(1)
    expect(c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T3)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')?.misses).toBeUndefined()
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T4)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')?.gone).toBeUndefined()
  })

  test('a model left out of two reads in a row is gone; one short read ends nothing, and another CLI is not counted', () => {
    const c = new ModelCatalog(true)
    c.observe('codex', [model('gpt-6-sol')], T0)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T0)
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T1)).toEqual([])
    expect(c.entry('claude/claude-opus-5-5')).toMatchObject({ misses: 1 })
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T2)).toEqual([{ type: 'gone', entry: expect.objectContaining({ key: 'claude/claude-opus-5-5', gone: T2 }) }])
    // gone is said once
    expect(c.observe('claude', [model('claude-sonnet-5-5')], T3)).toEqual([])
    expect(c.entry('codex/gpt-6-sol')?.gone).toBeUndefined()
  })

  test('a gone model that is listed again is back, once; a model that turns free or paid is news too', () => {
    const c = new ModelCatalog(true)
    c.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/hy4', PAID)], T0)
    expect(c.entry('opencode.opencode/hy4-flash-free')?.free).toBe('cost')
    // hy4 turns free; hy4-flash-free is left out (a miss)
    expect(c.observe('opencode', [model('opencode/hy4', FREE)], T1)).toEqual([{ type: 'free', entry: expect.objectContaining({ key: 'opencode.opencode/hy4' }) }])
    // hy4 is paid again; hy4-flash-free's second miss takes it to be gone
    expect(c.observe('opencode', [model('opencode/hy4', PAID)], T2)).toEqual([
      { type: 'paid', entry: expect.objectContaining({ key: 'opencode.opencode/hy4' }) },
      { type: 'gone', entry: expect.objectContaining({ key: 'opencode.opencode/hy4-flash-free', gone: T2 }) },
    ])
    // back, and as free as it was: only back
    expect(c.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/hy4', PAID)], T3)).toEqual([
      { type: 'back', entry: expect.objectContaining({ key: 'opencode.opencode/hy4-flash-free', lastSeen: T3 }) },
    ])
    expect(c.entry('opencode.opencode/hy4-flash-free')?.gone).toBeUndefined()
  })

  test('a gone model is dropped after 60 days; one gone for less stays', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T0)
    c.observe('claude', [model('claude-sonnet-5-5')], T1)
    c.observe('claude', [model('claude-sonnet-5-5')], T2)
    expect(c.entry('claude/claude-opus-5-5')?.gone).toBe(T2)
    c.observe('claude', [model('claude-sonnet-5-5')], T2 + 59 * DAY)
    expect(c.entry('claude/claude-opus-5-5')).toBeDefined()
    c.observe('claude', [model('claude-sonnet-5-5')], T2 + 61 * DAY)
    expect(c.entry('claude/claude-opus-5-5')).toBeUndefined()
  })

  test('entries are kept sorted by key, and what is handed out is a copy', () => {
    const c = new ModelCatalog(true)
    c.observe('codex', [model('gpt-6-sol', undefined, 'GPT-6-Sol')], T0)
    c.observe('claude', [model('claude-opus-5-5')], T0)
    expect(c.entries().map((e) => e.key)).toEqual(['claude/claude-opus-5-5', 'codex/gpt-6-sol'])
    c.entries()[1].label = 'changed'
    expect(c.entry('codex/gpt-6-sol')?.label).toBe('GPT-6-Sol')
    expect(c.entry('nope/none')).toBeUndefined()
  })

  test("each CLI's models have their caps key: claude, codex, pi, opencode and agy", () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-sonnet-5-5')], T0)
    c.observe('codex', [model('gpt-6-sol')], T0)
    c.observe('pi', [model('commandcode/recursive/flint-v1.1:free')], T0)
    c.observe('opencode', [model('opencode/hy4-flash-free')], T0)
    c.observe('agy', [model('gemini-4-neon')], T0)
    expect(c.entries().map((e) => e.key)).toEqual(['agy/gemini-4-neon', 'claude/claude-sonnet-5-5', 'codex/gpt-6-sol', 'opencode.opencode/hy4-flash-free', 'pi.commandcode/recursive/flint-v1.1:free'])
    expect(c.entry('pi.commandcode/recursive/flint-v1.1:free')).toMatchObject({ kind: 'pi', id: 'commandcode/recursive/flint-v1.1:free', free: 'name' })
  })

  test('a new catalog on the same folder reads back what the first one wrote, seeded CLIs included', () => {
    const dir = tmp('model-catalog-folder')
    const first = new ModelCatalog(false, dir)
    first.observe('opencode', [model('opencode/hy4-flash-free', FREE)], T0)
    expect(first.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/new-one')], T1)).toHaveLength(1)
    expect(existsSync(join(dir, 'model-catalog.json'))).toBe(true)
    const second = new ModelCatalog(false, dir)
    expect(second.entries()).toEqual(first.entries())
    // seeded: a model that is new to the second catalog is news, not a baseline
    expect(second.observe('opencode', [model('opencode/hy4-flash-free', FREE), model('opencode/another')], T2)).toEqual([
      { type: 'appeared', entry: expect.objectContaining({ key: 'opencode.opencode/another', firstSeen: T2 }) },
    ])
    expect(new ModelCatalog(false, dir).entry('opencode.opencode/hy4-flash-free')).toMatchObject({ firstSeen: T0, lastSeen: T2, free: 'cost' })
  })

  test('a memory catalog writes no file, even with a folder given', () => {
    const dir = tmp('model-catalog-memory')
    const c = new ModelCatalog(true, dir)
    c.observe('claude', [model('claude-opus-5-5')], T0)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-sonnet-5-5')], T1)
    expect(c.entries()).toHaveLength(2)
    expect(existsSync(join(dir, 'model-catalog.json'))).toBe(false)
  })
})

describe('ModelCatalog: the view the screens and the CLI read', () => {
  test('view hands out the entries sorted by key, each CLI baseline and the time it was asked at, all as copies', () => {
    const c = new ModelCatalog(true)
    c.observe('opencode', [model('opencode/b'), model('opencode/a')], T0)
    c.observe('claude', [model('claude-opus-5-5')], T1)
    const v = c.view(T2)
    expect(v.at).toBe(T2)
    expect(v.seeded).toEqual({ opencode: T0, claude: T1 })
    expect(v.entries.map((e) => e.key)).toEqual(['claude/claude-opus-5-5', 'opencode.opencode/a', 'opencode.opencode/b'])
    v.seeded.pi = T3
    v.entries[0].gone = T3
    expect(c.view(T2).seeded).toEqual({ opencode: T0, claude: T1 })
    expect(c.view(T2).entries[0]).not.toHaveProperty('gone')
  })

  test('view gives each model the tier its function gives, and a model it gives none has no tier field', () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-opus-5-5'), model('claude-haiku-5-5')], T0)
    const v = c.view(T1, (e) => (e.id.includes('opus') ? 'top' : undefined))
    expect(v.entries.find((e) => e.key === 'claude/claude-opus-5-5')).toMatchObject({ tier: 'top' })
    expect(v.entries.find((e) => e.key === 'claude/claude-haiku-5-5')).not.toHaveProperty('tier')
    expect(c.view(T1).entries.every((e) => !('tier' in e))).toBe(true)
  })
})

describe("tierIn: each model's tier as the settings give it", () => {
  test('an entry of the settings first, then a local server by its provider, a free model, and a price', () => {
    const c = new ModelCatalog(true)
    c.observe('pi', [model('spark/qwen3-local'), model('commandcode/flint-v1.1:free'), model('commandcode/priced', PAID), model('commandcode/cheap', { cost: { input: 0.1, output: 1 } })], T0)
    const settings = new Settings({ everywhere: {}, machine: { 'models.tiers': 'pi.commandcode/priced=top' }, spaces: {} })
    const tier = tierIn(settings)
    const tiers = Object.fromEntries(c.entries().map((e) => [e.key, tier(e)]))
    expect(tiers).toEqual({
      'pi.commandcode/cheap': 'mid',
      'pi.commandcode/flint-v1.1:free': 'free',
      'pi.commandcode/priced': 'top',
      'pi.spark/qwen3-local': 'local',
    })
  })

  test("the default text tiers Claude Code's models, and a model none of the rules gives has no tier", () => {
    const c = new ModelCatalog(true)
    c.observe('claude', [model('claude-haiku-5-5')], T0)
    c.observe('codex', [model('gpt-6-sol')], T0)
    const tier = tierIn(new Settings({ everywhere: {}, machine: {}, spaces: {} }))
    expect(c.view(T1, tier).entries.map((e) => [e.key, e.tier])).toEqual([
      ['claude/claude-haiku-5-5', 'mid'],
      ['codex/gpt-6-sol', undefined],
    ])
  })
})

describe('catalogTable: the lines of shepherdr models catalog', () => {
  const day = (iso: string) => Date.parse(iso)
  const BASE = day('2026-12-01T10:00:00Z')
  const LATER = day('2026-12-03T12:00:00Z')
  const NOW = day('2026-12-04T14:00:00Z')
  const TIME_MOST = day('2026-12-02T01:00:00Z')
  const entry = (key: string, o: Partial<CatalogEntry>): CatalogEntry => ({
    key,
    kind: key.split('.')[0].split('/')[0],
    id: key.split('/').slice(1).join('/'),
    label: key,
    firstSeen: BASE,
    lastSeen: NOW,
    ...o,
  })
  const hy4: CatalogEntry = entry('opencode.opencode/hy4-flash-free', { free: 'cost', meta: { cost: { input: 0, output: 0 }, context: 1_048_576 } })
  const nova: CatalogEntry = entry('opencode.opencode/demo-nova-free', { firstSeen: LATER, free: 'name' })
  const deepseek: CatalogEntry = entry('opencode.opencode-go/deepseek-v4', {
    firstSeen: BASE,
    lastSeen: BASE,
    gone: LATER,
    meta: { cost: { input: 0.834, output: 2.501 }, context: 200_000 },
  })
  const opus: CatalogEntry = entry('claude/claude-opus-5-5', { kind: 'claude' })
  const view = (entries: CatalogEntry[], at = NOW): ModelCatalogView => ({ entries, seeded: { claude: BASE, opencode: BASE }, at })
  const ALL = view([hy4, nova, deepseek, opus])

  test('by default the models not gone, one line each under a head, with the key, its free word, price, context and first and last seen', () => {
    const out = catalogTable(ALL, {}, 'UTC')
    const lines = out.split('\n')
    expect(lines[0]).toBe('3 models not gone:')
    expect(lines[1]).toMatch(/^Model\s+Free\s+Tier\s+Test\s+Price\s+Context\s+First seen\s+Last seen$/)
    expect(out).not.toContain('deepseek')
    expect(lines.find((l) => l.startsWith('opencode.opencode/hy4-flash-free'))).toMatch(/free \(price\)\s+\$0\/\$0 per M\s+1M\s+2026-12-01\s+2026-12-04$/)
    expect(lines.find((l) => l.startsWith('opencode.opencode/demo-nova-free'))).toMatch(/free \(name\)\s+-\s+-\s+2026-12-03\s+2026-12-04$/)
    expect(lines.find((l) => l.startsWith('claude/claude-opus-5-5'))).toMatch(/2026-12-01\s+2026-12-04$/)
  })

  test('--free keeps the free ones, by price or by name', () => {
    const out = catalogTable(ALL, { free: true }, 'UTC')
    expect(out.split('\n')[0]).toBe('2 models not gone, free:')
    expect(out).toContain('hy4-flash-free')
    expect(out).toContain('demo-nova-free')
    expect(out).not.toContain('claude-opus')
  })

  test('a free model that takes no tools reads free, no tools in the Free column, and --free still lists it', () => {
    const noTools = entry('opencode.opencode/notools-free', { free: 'cost', meta: { cost: { input: 0, output: 0 }, tools: false } })
    const out = catalogTable(view([hy4, noTools]), { free: true }, 'UTC')
    expect(out.split('\n')[0]).toBe('2 models not gone, free:')
    expect(out.split('\n').find((l) => l.startsWith('opencode.opencode/notools-free'))).toMatch(/free, no tools\s+\$0\/\$0 per M/)
    expect(out.split('\n').find((l) => l.startsWith('opencode.opencode/hy4-flash-free'))).toMatch(/free \(price\)\s+/)
  })

  test('--new DAYS keeps the models first seen in the last days after their CLI baseline: a baseline model is never new', () => {
    // the baseline is BASE for both CLIs: nova (first seen LATER) is new, hy4 and opus (first seen at the baseline) are not
    expect(catalogTable(ALL, { newDays: 7 }, 'UTC').split('\n')[0]).toBe('1 model not gone, first seen in the last 7 days:')
    expect(catalogTable(ALL, { newDays: 7 }, 'UTC')).toContain('demo-nova-free')
    expect(catalogTable(ALL, { newDays: 7 }, 'UTC')).not.toContain('hy4-flash-free')
    // a day back, nova (first seen two days ago) is out of the window
    expect(catalogTable(ALL, { newDays: 1 }, 'UTC')).toBe('No model matches --new 1.')
    // alone in the view, nova is still new: its CLI's baseline is in the view
    expect(catalogTable(view([nova], NOW), { newDays: 7 }, 'UTC')).toContain('demo-nova-free')
  })

  test('--gone keeps the gone ones with the day they went, and nothing else', () => {
    const out = catalogTable(ALL, { gone: true }, 'UTC')
    expect(out.split('\n')[0]).toBe('1 model gone:')
    expect(out).toContain('deepseek-v4')
    expect(out).toContain('0.834')
    expect(out).toContain('$0.834/$2.501 per M')
    expect(out).toContain('200k')
    expect(out).toContain('gone 2026-12-03')
    expect(out).not.toContain('hy4-flash-free')
  })

  test('a Tier column after Free, empty for a model with no tier; --tier keeps that tier only, and the head and the flags name it', () => {
    const TIERED: CatalogRow[] = [
      { ...hy4, tier: 'free' },
      { ...nova, tier: 'local' },
      { ...opus, tier: 'top' },
    ]
    const tiered = view(TIERED)
    const out = catalogTable(tiered, {}, 'UTC')
    expect(out.split('\n')[1]).toMatch(/^Model\s+Free\s+Tier\s+Test\s+Price/)
    expect(out.split('\n').find((l) => l.startsWith('claude/claude-opus-5-5'))).toMatch(/\s+top\s+-\s+-\s+/)
    expect(out.split('\n').find((l) => l.startsWith('opencode.opencode/demo-nova-free'))).toMatch(/free \(name\)\s+local\s+-/)
    expect(catalogTable(view([hy4, opus]), {}, 'UTC')).toMatch(/free \(price\)\s+\$0\/\$0 per M/)
    expect(catalogTable(tiered, { tier: 'local' }, 'UTC').split('\n')[0]).toBe('1 model not gone, tier local:')
    expect(catalogTable(tiered, { tier: 'local' }, 'UTC')).toContain('demo-nova-free')
    expect(catalogTable(tiered, { tier: 'local' }, 'UTC')).not.toContain('hy4-flash-free')
    expect(catalogTable(tiered, { tier: 'free', free: true }, 'UTC').split('\n')[0]).toBe('1 model not gone, free, tier free:')
    expect(catalogTable(tiered, { tier: 'mid' }, 'UTC')).toBe('No model matches --tier mid.')
    expect(catalogTable(tiered, { tier: 'mid', free: true }, 'UTC')).toBe('No model matches --free --tier mid.')
  })

  test('the days are the settings zone: a moment after midnight UTC is the day before in Sao Paulo', () => {
    const late = view([entry('opencode.opencode/late-free', { firstSeen: TIME_MOST, free: 'name' })])
    expect(catalogTable(late, {}, 'UTC')).toContain('2026-12-02')
    expect(catalogTable(late, {}, 'America/Sao_Paulo')).toContain('2026-12-01')
  })

  test('a view with nothing to show says so in a sentence', () => {
    expect(catalogTable(view([]), {}, 'UTC')).toBe('No model is kept yet: no CLI has listed one. The lists are read every ten minutes on the main machine, or now with --refresh.')
    expect(catalogTable(view([hy4]), { free: true, gone: true }, 'UTC')).toBe('No model matches --free --gone.')
    expect(catalogTable(view([deepseek]), {}, 'UTC')).toBe('No model matches what is listed now (not gone).')
  })
})

describe('newsOf: what a read changed that the operator hears of', () => {
  const WHERE = 'A model runs once a chain names it: Settings → Models → Routing; shepherdr models catalog --free lists the free ones.'
  const nothing = () => []
  /** one event of a read: its type, and the entry it is about (its key, its CLI and what it holds) */
  const event = (type: CatalogEvent['type'], key: string, o: Partial<CatalogEntry> = {}, kind = 'opencode'): CatalogEvent => ({
    type,
    entry: { key, kind, id: key, label: key, firstSeen: T0, lastSeen: T1, ...o },
  })

  test('a model that appeared free is one card: its price, and its context when its list names one', () => {
    const news = newsOf([event('appeared', 'opencode.opencode/hy4-flash-free', { free: 'cost', meta: { cost: { input: 0, output: 0 }, context: 200_000 } })], nothing)
    expect(news).toEqual([{ kind: 'free', text: `New free model: opencode.opencode/hy4-flash-free (free by its price, 200k context). ${WHERE}`, keys: ['opencode.opencode/hy4-flash-free'] }])
  })

  test('several free models are one card: one that turned free among them, and the name or the price of each, without a context it does not know', () => {
    const news = newsOf([event('appeared', 'opencode.opencode/hy4-flash-free', { free: 'cost' }), event('free', 'pi.commandcode/flint:free', { free: 'name' }, 'pi')], nothing)
    expect(news).toEqual([
      {
        kind: 'free',
        text: `New free models: opencode.opencode/hy4-flash-free (free by its price), pi.commandcode/flint:free (free by its name). ${WHERE}`,
        keys: ['opencode.opencode/hy4-flash-free', 'pi.commandcode/flint:free'],
      },
    ])
  })

  test('a model that came paid, one back, and one that left a list nothing names are no news; the places are asked only of the ones that left or stopped being free', () => {
    const asked: string[] = []
    const news = newsOf(
      [
        event('appeared', 'opencode.opencode/hy4', { meta: { cost: { input: 0.5, output: 2 } } }),
        event('back', 'opencode.opencode/nova-free', { free: 'cost' }),
        event('gone', 'opencode.opencode/old'),
      ],
      (key) => {
        asked.push(key)
        return []
      },
    )
    expect(news).toEqual([])
    expect(asked).toEqual(['opencode.opencode/old'])
    expect(newsOf([], nothing)).toEqual([])
  })

  test("a model that left its CLI's list while a chain names it: where it is named, and the way out", () => {
    const where = (key: string) => (key === 'opencode.opencode/hy4' ? ["tasks' primary in lyvora-app", "tasks' backup 2 in shepherdr"] : [])
    expect(newsOf([event('gone', 'opencode.opencode/hy4')], where)).toEqual([
      {
        kind: 'ended',
        text: "opencode.opencode/hy4 left OpenCode's list and is still named: tasks' primary in lyvora-app, tasks' backup 2 in shepherdr. A start on it goes to the next model of its chain: take it out in Settings → Models → Routing.",
        keys: ['opencode.opencode/hy4'],
      },
    ])
  })

  test('a model that stopped being free while a chain names it: its price when its list gives one, and no price when it names none', () => {
    const where = () => ["tasks' primary in home"]
    expect(newsOf([event('paid', 'opencode.opencode/hy4', { meta: { cost: { input: 0.5, output: 2 } } })], where)).toEqual([
      { kind: 'ended', text: "opencode.opencode/hy4 is no longer free ($0.5/$2 per M) and is still named: tasks' primary in home.", keys: ['opencode.opencode/hy4'] },
    ])
    expect(newsOf([event('paid', 'pi.commandcode/flint:free', {}, 'pi')], where)).toEqual([
      { kind: 'ended', text: "pi.commandcode/flint:free is no longer free and is still named: tasks' primary in home.", keys: ['pi.commandcode/flint:free'] },
    ])
  })

  test('a free model and an ended one in one read are two pieces of news, the free one first', () => {
    const where = () => ["tasks' primary in home"]
    const news = newsOf([event('gone', 'opencode.opencode/hy4'), event('appeared', 'opencode.opencode/nova-free', { free: 'cost' })], where)
    expect(news.map((n) => [n.kind, n.keys])).toEqual([
      ['free', ['opencode.opencode/nova-free']],
      ['ended', ['opencode.opencode/hy4']],
    ])
  })
})

describe('the last test result: on each row of the view, and in the Test column', () => {
  const row = (key: string, test?: TestResult): CatalogRow => ({
    key,
    kind: 'opencode',
    id: key.split('/').slice(1).join('/'),
    label: key,
    firstSeen: T0,
    lastSeen: T1,
    free: 'cost',
    meta: FREE,
    ...(test ? { test } : {}),
  })

  test('view gives each row the result of its last test, and a model never tested has no test field', () => {
    const c = new ModelCatalog(true)
    c.observe('opencode', [model('opencode/a'), model('opencode/b')], T0)
    const v = c.view(T1, undefined, (e) => (e.key === 'opencode.opencode/a' ? 'pass' : undefined))
    expect(v.entries.find((e) => e.key === 'opencode.opencode/a')).toMatchObject({ test: 'pass' })
    expect(v.entries.find((e) => e.key === 'opencode.opencode/b')).not.toHaveProperty('test')
    expect(c.view(T1).entries.every((e) => !('test' in e))).toBe(true)
  })

  test('the Test column reads pass, fail, unavailable or no answer after the tier, and is empty for a model never tested', () => {
    const out = catalogTable(
      {
        entries: [
          row('opencode.opencode/a', 'pass'),
          row('opencode.opencode/b', 'fail'),
          row('opencode.opencode/c', 'unavailable'),
          row('opencode.opencode/d', 'no-answer'),
          row('opencode.opencode/e'),
        ],
        seeded: {},
        at: T2,
      },
      {},
      'UTC',
    )
    const line = (key: string) => out.split('\n').find((l) => l.startsWith(key)) ?? ''
    expect(line('opencode.opencode/a')).toMatch(/free \(price\)\s+pass\s+\$0\/\$0 per M/)
    expect(line('opencode.opencode/b')).toMatch(/free \(price\)\s+fail\s+\$0/)
    expect(line('opencode.opencode/c')).toMatch(/free \(price\)\s+unavailable\s+\$0/)
    expect(line('opencode.opencode/d')).toMatch(/free \(price\)\s+no answer\s+\$0/)
    expect(line('opencode.opencode/e')).toMatch(/free \(price\)\s+\$0\/\$0 per M/)
    expect(line('opencode.opencode/e')).not.toMatch(/pass|fail|answer/)
  })
})
