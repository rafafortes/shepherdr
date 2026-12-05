// The model catalog on the live source: refreshCatalog observes each CLI's list once per refresh (one refresh at a time),
// the model-catalog action answers the view (after a refresh when asked), and `shepherdr models catalog` reads it. Every
// CLI is read through a fake read, never a real CLI. The demo's own catalog is checked too.
import { afterAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Model } from '../server/live/models.ts'
import type { ModelCatalogView } from '../shared/types.ts'
import { tmp } from './tmp.ts'

const home = tmp('model-catalog-source')
process.env.SHEPHERDR_HOME = home
process.env.HERDR_SOCKET_PATH = join(home, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN

const { LiveSource } = await import('../server/live/source.ts')
const { DemoWorld } = await import('../server/demo/world.ts')
const { SCOPED_CLIS } = await import('../server/live/models.ts')
const { ModelCatalog } = await import('../server/live/model-catalog.ts')

const src = new LiveSource()
afterAll(() => src.stop())

const DAY = 86_400_000
const NOW = Date.now()
const FREE = { cost: { input: 0, output: 0 } }

const m = (id: string, meta?: Model['meta']): Model => ({ id, label: id, efforts: [], ...(meta ? { meta } : {}) })
/** a fake read: the list each CLI is given, and nothing (a failed read) for a CLI that is not */
const reading = (lists: Partial<Record<string, Model[]>>) => async (kind: string) => {
  const models = lists[kind]
  return models ? { models, efforts: [] as string[] } : undefined
}

const LISTS: Partial<Record<string, Model[]>> = {
  claude: [m('claude-opus-5-5')],
  codex: [m('gpt-6-sol')],
  pi: [m('opencode/hy4-flash')],
  opencode: [m('opencode/minimax-free', FREE)],
  agy: [m('gemini-3.8-flash')],
}

describe('refreshCatalog: each CLI observed under its own key', () => {
  test('the first refresh is every CLI baseline (no news), and each list is kept under its kind', async () => {
    const events = await src.refreshCatalog(NOW - 10 * DAY, reading(LISTS))
    expect(events).toEqual([])
    expect(Object.keys(src.catalog.view(NOW).seeded).sort()).toEqual([...SCOPED_CLIS].sort())
    expect(src.catalog.entry('claude/claude-opus-5-5')).toMatchObject({ kind: 'claude', firstSeen: NOW - 10 * DAY })
    expect(src.catalog.entry('codex/gpt-6-sol')).toMatchObject({ kind: 'codex' })
    expect(src.catalog.entry('pi.opencode/hy4-flash')).toMatchObject({ kind: 'pi' })
    expect(src.catalog.entry('opencode.opencode/minimax-free')).toMatchObject({ kind: 'opencode', free: 'cost' })
    expect(src.catalog.entry('agy/gemini-3.8-flash')).toMatchObject({ kind: 'agy' })
  })

  test('a later refresh returns the appeared event of a new model, and no other', async () => {
    const events = await src.refreshCatalog(NOW - 9 * DAY, reading({ ...LISTS, codex: [m('gpt-6-sol'), m('gpt-6-nova')] }))
    expect(events.map((e) => [e.type, e.entry.key])).toEqual([['appeared', 'codex/gpt-6-nova']])
  })

  test('a read that rejects or returns nothing is skipped, and the other CLIs are still observed', async () => {
    const flaky = async (kind: string) => {
      if (kind === 'codex') throw new Error('the CLI did not start')
      if (kind === 'pi') return undefined
      return reading({ ...LISTS, opencode: [m('opencode/minimax-free', FREE), m('opencode/nova-free', FREE)] })(kind)
    }
    const events = await src.refreshCatalog(NOW - 8 * DAY, flaky)
    expect(events.map((e) => [e.type, e.entry.key])).toEqual([['appeared', 'opencode.opencode/nova-free']])
    // the two that failed were not read: their models count no miss
    expect(src.catalog.entry('codex/gpt-6-sol')?.misses).toBeUndefined()
    expect(src.catalog.entry('pi.opencode/hy4-flash')?.misses).toBeUndefined()
  })

  test('two refreshes started together: the second reads nothing and returns nothing, so the CLIs are read once', async () => {
    let reads = 0
    const counted = async (kind: string) => {
      reads++
      return reading({ ...LISTS, agy: [m('gemini-3.8-flash'), m('gemini-3.9-flash')] })(kind)
    }
    const [first, second] = await Promise.all([src.refreshCatalog(NOW - 7 * DAY, counted), src.refreshCatalog(NOW - 7 * DAY, counted)])
    expect(reads).toBe(SCOPED_CLIS.length)
    expect(second).toEqual([])
    expect(first.map((e) => [e.type, e.entry.key])).toEqual([['appeared', 'agy/gemini-3.9-flash']])
  })
})

describe('the model-catalog action', () => {
  test('answers the view as the catalog holds it, and a refresh is asked first only when the action says so', async () => {
    const before = Date.now()
    const view = (await src.act({ type: 'model-catalog' })) as ModelCatalogView
    expect(view.at).toBeGreaterThanOrEqual(before)
    expect(view.entries.map((e) => e.key)).toContain('codex/gpt-6-nova')
    expect(view.seeded.codex).toBe(NOW - 10 * DAY)

    // a refresh is asked for, and the stub stands in for the real CLIs' reads
    const real = src.refreshCatalog
    let asked = 0
    src.refreshCatalog = async () => {
      asked++
      return []
    }
    try {
      await src.act({ type: 'model-catalog', refresh: false })
      expect(asked).toBe(0)
      await src.act({ type: 'model-catalog', refresh: true })
      expect(asked).toBe(1)
    } finally {
      src.refreshCatalog = real
    }
  })
})

describe('shepherdr models catalog', () => {
  // its own catalog in memory, four reads in all: the baseline ten days back; a new free model two hours back; the go model left
  // out of the two last reads, so it is gone half an hour back
  const GO = 'opencode.opencode-go/deepseek-v4'
  const seed = async () => {
    src.catalog = new ModelCatalog(true)
    const go = m('opencode-go/deepseek-v4')
    const minimax = m('opencode/minimax-free', FREE)
    const nova = m('opencode/nova-free', FREE)
    await src.refreshCatalog(NOW - 10 * DAY, reading({ opencode: [minimax, go] }))
    await src.refreshCatalog(NOW - 2 * 3_600_000, reading({ opencode: [minimax, go, nova] }))
    await src.refreshCatalog(NOW - 3_600_000, reading({ opencode: [minimax, nova] }))
    await src.refreshCatalog(NOW - 1_800_000, reading({ opencode: [minimax, nova] }))
  }
  const cli = (args: string[]) => src.cli(['models', 'catalog', ...args], {})

  test('the models not gone by default; --free, --new and --gone narrow them', async () => {
    await seed()
    const all = await cli([])
    expect(all.code).toBe(0)
    expect(all.out).toContain('opencode.opencode/minimax-free')
    expect(all.out).toContain('opencode.opencode/nova-free')
    expect(all.out).not.toContain('deepseek-v4')
    expect(all.out).toContain('free (price)')

    const free = await cli(['--free'])
    expect(free.out).toContain('nova-free')
    expect(free.out).not.toContain('claude')

    const fresh = await cli(['--new', '7'])
    expect(fresh.out.split('\n')[0]).toBe('1 model not gone, first seen in the last 7 days:')
    expect(fresh.out).toContain('nova-free')
    expect(fresh.out).not.toContain('minimax')
    // --new with no number is the last seven days too
    expect((await cli(['--new'])).out).toBe(fresh.out)

    const gone = await cli(['--gone'])
    expect(gone.out.split('\n')[0]).toBe('1 model gone:')
    expect(gone.out).toContain('deepseek-v4')
    expect(gone.out).toMatch(/gone \d{4}-\d{2}-\d{2}/)
  })

  test('--json is the whole view, and a day that is no positive number is refused', async () => {
    const json = JSON.parse((await cli(['--json'])).out) as ModelCatalogView
    expect(json.entries.map((e) => e.key)).toContain(GO)
    expect(Object.keys(json.seeded)).toContain('opencode')
    const bad = await cli(['--new', '0'])
    expect(bad.code).not.toBe(0)
    expect(bad.out).toContain('--new takes a number of days, not "0".')
  })
})

describe("the demo's world answers the model catalog", () => {
  test('its free OpenCode model is listed as free, and first seen after its CLI baseline', async () => {
    const demo = new DemoWorld()
    const view = (await demo.act({ type: 'model-catalog' })) as ModelCatalogView
    const nova = view.entries.find((e) => e.key === 'opencode.opencode/demo-nova-free')
    expect(nova).toMatchObject({ kind: 'opencode', free: 'cost' })
    expect(nova?.gone).toBeUndefined()
    expect(nova?.firstSeen).toBeGreaterThan(view.seeded.opencode)
    // a refresh asked of the demo reads no CLI and answers the same view
    expect(((await demo.act({ type: 'model-catalog', refresh: true })) as ModelCatalogView).entries.length).toBe(view.entries.length)
  })
})
