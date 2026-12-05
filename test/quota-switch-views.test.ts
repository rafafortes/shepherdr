// The quota switch where the operator reads it (server views): a chain cell's mark on an entry whose provider is at its level's
// switch point, the Limits & usage tab's table of the two keys at every level and each provider's marks and state in words, the
// held task that waits for the refill as a group of its own, the Summary's warning for a role whose whole chain is at it, and the
// demo's own world answering the same.
import { describe, expect, test } from 'bun:test'
import { modelsMatrix } from '../server/live/models-matrix.ts'
import { modelsSummary, type SummaryInput } from '../server/live/models-summary.ts'
import { knownOf, limitsView, waitingOf, type HeldFact, type LimitsInput, type QueueInput } from '../server/live/limits-view.ts'
import type { QuotaHold } from '../server/live/quota-switch.ts'
import { Settings } from '../server/live/settings.ts'
import { providerOf, UsageLedger } from '../server/live/usage-ledger.ts'
import type { QuotaFigure } from '../shared/types.ts'
import { tmp } from './tmp.ts'

const NOW = Date.now()
const HOUR = 3_600_000
const HOST = 'box'
const SPACES = [
  { key: '~', name: 'home' },
  { key: 'gtm', name: 'gtm' },
  { key: 'docs', name: 'docs' },
]
const settings = (seed: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seed })
const hold = (provider: string, over: Partial<QuotaHold> = {}): QuotaHold => ({ provider, window: '5 h', share: 86, at: 80, resetAt: NOW + HOUR, until: 'Today 14:00', ...over })
/** a value that must be there (a lookup a test then reads from) */
const need = <T>(x: T | undefined): T => {
  if (x === undefined) throw new Error('missing')
  return x
}
const FIGURE: QuotaFigure = { windows: [{ name: '5 h', usedPct: 86, resetAt: NOW + 2 * HOUR }], source: "from Claude Code's /usage", at: NOW - 60_000 }

describe("a chain cell marks an entry whose provider is at its level's switch point", () => {
  test('the mark carries the window, the share, the switch point and the refill; the hard reasons come first; none with no hold', () => {
    const s = settings({ everywhere: { 'task.agent': 'Claude Code', 'task.fallback': 'Codex' } })
    const plain = modelsMatrix(s, { host: HOST, name: HOST }, SPACES)
    expect(need(plain.rows[0]).chains.task.steps.map((x) => x.mark)).toEqual([undefined, undefined])
    const m = modelsMatrix(s, { host: HOST, name: HOST }, SPACES, { quota: (key) => (providerOf(key) === 'claude' ? hold('claude') : undefined) })
    const [claude, codex] = need(m.rows[0]).chains.task.steps
    expect(claude?.mark).toEqual({ why: 'quota', until: 'Today 14:00', share: 86, window: '5 h', at: 80 })
    expect(codex?.mark).toBeUndefined()
    // an estimate says so; with no refill moment it has no until
    const est = modelsMatrix(s, { host: HOST, name: HOST }, SPACES, {
      quota: (key) => (providerOf(key) === 'codex' ? hold('codex', { estimate: true, until: undefined, resetAt: undefined }) : undefined),
    })
    expect(need(est.rows[0]).chains.task.steps[1]?.mark).toEqual({ why: 'quota', share: 86, window: '5 h', at: 80, estimate: true })
    // out wins over the quota: the entry is skipped for the run-out, whatever its usage says
    const out = modelsMatrix(s, { host: HOST, name: HOST }, SPACES, { out: () => ({ until: '17:00' }), quota: () => hold('claude') })
    expect(need(out.rows[0]).chains.task.steps[0]?.mark).toEqual({ why: 'out', until: '17:00' })
  })

  test("each row reads its own level's threshold: the hold is asked for the row's level", () => {
    const s = settings({ everywhere: { 'task.agent': 'Claude Code' } })
    const asked: unknown[] = []
    modelsMatrix(s, { host: HOST, name: HOST }, SPACES, {
      quota: (_key, level) => {
        asked.push(level)
        return undefined
      },
    })
    expect(asked).toContainEqual('all')
    expect(asked).toContainEqual('machine')
    expect(asked).toContainEqual({ space: 'gtm' })
  })
})

/** the whole input of a limits view over a Claude Code reading, the way limits-view.test builds one */
function view(s: Settings, over: { read?: { on: boolean; failed?: string; hint?: string }; figure?: QuotaFigure } = {}) {
  const matrix = modelsMatrix(s, { host: HOST, name: HOST }, SPACES)
  const usage = new UsageLedger(tmp(`qsv-${Math.random()}`), true)
  const summaryInput: SummaryInput = {
    now: NOW,
    settings: s,
    host: HOST,
    spaces: SPACES,
    rows: matrix.rows.map((r) => r.id),
    usage,
    agents: [],
    tasks: [],
    watch: [],
    runs: [],
    providers: ['claude'],
    quota: { figures: { claude: over.figure ?? FIGURE }, reads: { claude: over.read ?? { on: true } }, alertAt: 80 },
  }
  const summary = modelsSummary(summaryInput)
  const input: LimitsInput = {
    now: NOW,
    settings: s,
    host: HOST,
    machineName: HOST,
    matrix,
    summary,
    usage,
    period: { from: 0, to: Number.POSITIVE_INFINITY },
    range: { period: { kind: 'all' }, words: 'Last 35 days', first: '2026-11-01', last: '2026-12-05', from: 0, to: NOW },
    runs: [],
    held: [],
    working: 0,
    waitingOnYou: 0,
    workingIn: {},
    herdr: true,
    known: knownOf(matrix, summary),
  }
  return limitsView(input)
}

describe('the Limits & usage tab: the two keys at every level, and each provider’s marks and state', () => {
  test('the table has a row for Everywhere, this machine and each space, with the threshold and the mode where each comes from', () => {
    const s = settings({ everywhere: { 'quota.switchAt': '80%' }, spaces: { gtm: { 'quota.switchAt': '60%', 'quota.switchLast': 'wait for the refill' } } })
    const v = view(s)
    expect(v.quota.columns.map((c) => c.key)).toEqual(['quota.switchAt', 'quota.switchLast'])
    expect(v.quota.rows.map((r) => [r.id, r.kind])).toEqual([
      ['all', 'all'],
      [`m:${HOST}`, 'machine'],
      [`p:${HOST}:gtm`, 'space'],
      [`p:${HOST}:docs`, 'space'],
    ])
    const at = (id: string, key = 'quota.switchAt') => need(need(v.quota.rows.find((r) => r.id === id)).cells[key])
    expect(at('all')).toMatchObject({ place: 'all', from: 'all', set: true, row: { value: '80%' } })
    expect(at(`m:${HOST}`)).toMatchObject({ from: 'all', set: false, row: { value: '80%' } })
    expect(at(`p:${HOST}:gtm`)).toMatchObject({ place: `p:${HOST}:gtm`, from: 'space', set: true, row: { value: '60%' } })
    expect(at(`p:${HOST}:gtm`, 'quota.switchLast')).toMatchObject({ from: 'space', row: { value: 'wait for the refill' } })
    expect(at(`p:${HOST}:docs`, 'quota.switchLast')).toMatchObject({ from: 'default', set: false, row: { value: 'use it anyway' } })
    // off by default
    expect(need(view(settings()).quota.rows[0]).cells['quota.switchAt']).toMatchObject({ from: 'default', row: { value: 'off' } })
  })

  test('a provider gets a mark at this machine’s switch point and one for each space that sets its own; the words say what each level does now', () => {
    const s = settings({ machine: { 'quota.switchAt': '80%' }, spaces: { gtm: { 'quota.switchAt': '60%' }, docs: { 'quota.switchAt': '95%' } } })
    const claude = need(view(s).providers.find((p) => p.provider === 'claude'))
    expect(claude.switch?.marks).toEqual([
      { at: 80, where: HOST },
      { at: 60, where: 'gtm' },
      { at: 95, where: 'docs' },
    ])
    // 86% is at this machine's and gtm's switch point, not docs's
    expect(claude.switch?.words).toHaveLength(2)
    expect(claude.switch?.words[0]).toMatch(/^New starts go to backups until .+ · 5 h window at 86%$/)
    expect(claude.switch?.words[1]).toMatch(/^gtm: New starts go to backups until .+ · 5 h window at 86%$/)
  })

  test('nothing is said while the threshold is off; a reading that is not usable (a failed read) keeps the marks but holds nothing', () => {
    expect(view(settings()).providers.find((p) => p.provider === 'claude')?.switch).toBeUndefined()
    const s = settings({ machine: { 'quota.switchAt': '80%' } })
    const failed = need(view(s, { read: { on: true, failed: 'Claude Code took longer than a minute to answer.' } }).providers.find((p) => p.provider === 'claude'))
    expect(failed.switch).toEqual({ marks: [{ at: 80, where: HOST }], words: [] })
    const off = need(view(s, { read: { on: false } }).providers.find((p) => p.provider === 'claude'))
    expect(off.switch?.words).toEqual([])
    const under = need(view(settings({ machine: { 'quota.switchAt': '90%' } })).providers.find((p) => p.provider === 'claude'))
    expect(under.switch?.words).toEqual([])
  })

  test('an estimate’s window has no refill: the words say it ends when a fresher reading is below the switch point, and that it is an estimate', () => {
    const s = settings({ machine: { 'quota.switchAt': '80%' } })
    const estimate: QuotaFigure = { windows: [{ name: '5 h', used: 183000, cap: 153000, usedPct: 120 }], source: "estimate from Shepherdr's ledger", at: NOW, estimate: true }
    const words = view(s, { figure: estimate }).providers.find((p) => p.provider === 'claude')?.switch?.words
    expect(words).toEqual(['New starts go to backups until a fresher reading is below it · 5 h window at 120% (estimate)'])
  })
})

describe('a task held for the quota switch waits in a group of its own, and the Summary warns when a whole chain is at it', () => {
  test('the held task’s group names the provider and says the window, the switch point and the refill', () => {
    const held: HeldFact[] = [
      {
        id: 'T-1',
        space: 'gtm',
        spaceName: 'gtm',
        why: 'model',
        words: 'Waiting: claude at 86% (5 h, switch 80%) until 14:00',
        quota: { name: 'claude', words: '5 h window at 86%, switch at 80% until Today 14:00' },
      },
      { id: 'T-2', space: 'gtm', spaceName: 'gtm', why: 'model', words: 'Waiting: pi · spark 1/1', entry: { name: 'pi · spark', count: 1, max: 1 } },
    ]
    const s = settings()
    const matrix = modelsMatrix(s, { host: HOST, name: HOST }, SPACES)
    const groups = waitingOf({
      now: NOW,
      settings: s,
      host: HOST,
      matrix,
      held,
      working: 0,
      workingIn: {},
      herdr: true,
      advisor: [],
      reviews: [],
      queue: { queued: [], scheduled: [], todo: [], merges: [] },
    } satisfies QueueInput).groups
    expect(groups.map((g) => [g.id, g.title, g.limit])).toEqual([
      ['quota:claude', 'Quota switch point · claude', '5 h window at 86%, switch at 80% until Today 14:00'],
      ['model:pi · spark', 'Model cap · pi · spark', '1 of 1 at once'],
    ])
    expect(need(groups[0]).tasks.map((t) => t.id)).toEqual(['T-1'])
  })

  test('every entry of a role’s chain at its space’s switch point is a warning (a risk where the space waits for the refill), one with room is none', () => {
    const s = settings({ everywhere: { 'task.agent': 'Claude Code', 'task.fallback': 'Codex' }, spaces: { gtm: { 'quota.switchLast': 'wait for the refill' } } })
    const matrix = modelsMatrix(s, { host: HOST, name: HOST }, SPACES)
    const input = (hold: SummaryInput['quotaHold']): SummaryInput => ({
      now: NOW,
      settings: s,
      host: HOST,
      spaces: SPACES,
      rows: matrix.rows.map((r) => r.id),
      usage: new UsageLedger(tmp(`qsw-${Math.random()}`), true),
      agents: [],
      tasks: [],
      watch: [],
      quotaHold: hold,
      quotaLast: (spaceKey) => (spaceKey === 'gtm' ? 'wait' : 'anyway'),
    })
    // Claude Code and Codex are both at it: the Tasks chain of every space has nowhere to go
    const all = modelsSummary(input((key) => (['claude', 'codex'].includes(providerOf(key)) ? hold(providerOf(key)) : undefined))).warnings.filter((w) => w.id.startsWith('quotachain:'))
    const tasks = all.filter((w) => w.id.endsWith('|task'))
    expect(tasks.map((w) => w.id).sort()).toEqual(['quotachain:docs|task', 'quotachain:gtm|task', 'quotachain:~|task'])
    // a chain of one entry is a chain too: a coordinator with no backup, at the switch point, is warned about as well
    expect(all.some((w) => w.id === 'quotachain:gtm|coordinator')).toBe(true)
    const gtm = need(tasks.find((w) => w.id === 'quotachain:gtm|task'))
    expect(gtm.level).toBe('risk')
    expect(gtm.words).toContain('Tasks in gtm: every entry of its chain is at its quota switch point')
    expect(gtm.words).toContain('5 h window, switch at 80%, until Today 14:00')
    expect(gtm.fix).toContain('wait for a refill')
    expect(need(tasks.find((w) => w.id === 'quotachain:docs|task')).level).toBe('note')
    expect(need(tasks.find((w) => w.id === 'quotachain:docs|task')).fix).toContain('use the first entry anyway')
    expect(gtm.go).toEqual({ row: `p:${HOST}:gtm`, slot: 'task.0' })
    // Codex has room: no chain is wholly at it
    const some = modelsSummary(input((key) => (providerOf(key) === 'claude' ? hold('claude') : undefined))).warnings.filter((w) => w.id.startsWith('quotachain:') && w.id.endsWith('|task'))
    expect(some).toEqual([])
    // no threshold anywhere: nothing
    expect(modelsSummary(input(undefined)).warnings.filter((w) => w.id.startsWith('quotachain:'))).toEqual([])
  })
})

describe('the demo world answers the same: a reading above a threshold marks the chain, holds a task, and warns', () => {
  test('with OpenCode Go’s estimate over gtm’s switch point and gtm waiting for the refill, GTM-23 is held for the quota in the view', async () => {
    const { DemoWorld } = await import('../server/demo/world.ts')
    const w = new DemoWorld()
    const v0 = (await w.act({ type: 'limits-view' })) as import('../shared/types.ts').LimitsView
    // off by default: no quota group, no marks
    expect(((await w.act({ type: 'queue-view' })) as import('../shared/types.ts').QueueView).waiting.groups.some((g) => g.id.startsWith('quota:'))).toBe(false)
    expect(v0.providers.every((p) => !p.switch)).toBe(true)
    await w.act({ type: 'setting', key: 'quota.switchAt', value: '80%', place: `p:vm-str:gtm` })
    await w.act({ type: 'setting', key: 'quota.switchLast', value: 'wait for the refill', place: `p:vm-str:gtm` })
    const v = (await w.act({ type: 'limits-view' })) as import('../shared/types.ts').LimitsView
    const group = ((await w.act({ type: 'queue-view' })) as import('../shared/types.ts').QueueView).waiting.groups.find((g) => g.id.startsWith('quota:'))
    expect(group?.title).toBe('Quota switch point · OpenCode · OpenCode Go')
    // the demo's ledger follows the wall clock's working hours (server/demo/usage.ts), so the estimate's share moves by a
    // point or two with the hour this runs at: it is read once here, and every view below is held to that one figure
    const share = Number(group?.limit?.match(/^estimate: Week window at (\d+)%, switch at 80% until a fresher reading is below it$/)?.[1])
    expect(share).toBeGreaterThanOrEqual(80)
    expect(group?.tasks.map((t) => t.id)).toEqual(['GTM-23'])
    const go = v.providers.find((p) => p.provider === 'pi.opencode-go')
    expect(go?.switch?.marks).toEqual([{ at: 80, where: 'gtm' }])
    expect(go?.switch?.words[0]).toBe(`gtm: New starts go to backups until a fresher reading is below it · Week window at ${share}% (estimate)`)
    // Claude Code's last read failed in the demo: its reading is not usable, so it holds nothing
    expect(v.providers.find((p) => p.provider === 'claude')?.switch?.words).toEqual([])
    // a chain whose entries are all OpenCode Go's, at gtm's switch point: its cell is marked and the Summary warns
    await w.act({ type: 'setting', key: 'task.agent', value: 'OpenCode', place: `p:vm-str:gtm` })
    await w.act({ type: 'setting', key: 'task.model', value: 'opencode-go/glm-5.3-flash', place: `p:vm-str:gtm` })
    await w.act({ type: 'setting', key: 'task.fallback', value: 'off', place: `p:vm-str:gtm` })
    const m = (await w.act({ type: 'models-matrix' })) as import('../shared/types.ts').ModelsMatrix
    expect(m.rows.find((r) => r.id === 'p:vm-str:gtm')?.chains.task.steps[0]?.mark).toMatchObject({ why: 'quota', window: 'Week', share, at: 80, estimate: true })
    const sum = (await w.act({ type: 'models-summary' })) as import('../shared/types.ts').ModelsSummary
    expect(sum.warnings.find((x) => x.id === 'quotachain:gtm|task')).toMatchObject({ level: 'risk' })
  })
})
