// The quota switch in the choice (server/live/engine/choose.ts): an entry whose provider is at the space's threshold is skipped
// as `quota` for a new start, after the hard reasons (blocked, out, full) have had their say; where nothing else can start the
// first such entry starts anyway (the default) or each is waited for (wait); said in words of its own. With no hold nothing
// changes.
import { describe, expect, test } from 'bun:test'
import { allBlocked, blockedOnly, capWords, choose, type ChooseInput, type Option, type Run, waitShort, waitWhy, waitWords } from '../server/live/engine/choose.ts'
import type { QuotaHold } from '../server/live/quota-switch.ts'
import type { MaxEntry } from '../shared/model-caps.ts'

const CLAUDE = 'claude/claude-opus-5-5'
const CODEX = 'codex/gpt-6-sol'
const PI = 'pi.opencode-go/deepseek-v4.1-flash'

const hold = (provider: string, over: Partial<QuotaHold> = {}): QuotaHold => ({ provider, window: '5 h', share: 86, at: 80, resetAt: 1, until: 'Today 14:00', ...over })
const opt = (name: string, key: string, extra: Partial<Option<string>> = {}): Option<string> => ({ harness: name, key, ...extra })
const e = (pattern: string, max: number): MaxEntry => ({ pattern, max })
const run = (key: string, space = 'app'): Run => ({ key, space, role: 'task' })
const pick = (options: Option<string>[], o: Partial<Omit<ChooseInput<string>, 'options'>> = {}) => choose<string>({ space: 'app', options, runs: [], machine: [], own: [], ...o })

describe('an entry at the switch point is skipped for the next one', () => {
  test('the primary is held by its quota: Backup 1 starts, and the primary is skipped as quota with its window', () => {
    const c = pick([opt('primary', CLAUDE, { quota: hold('claude') }), opt('backup', CODEX)])
    expect(c).toEqual({ harness: 'backup', index: 1, skipped: [{ harness: 'primary', why: 'quota', name: 'claude', quota: hold('claude'), until: 'Today 14:00' }] })
  })

  test('nothing held: the choice is the one the caps make', () => {
    expect(pick([opt('primary', CLAUDE), opt('backup', CODEX)])).toEqual({ harness: 'primary', index: 0, skipped: [] })
  })

  test('a hold on a later entry changes nothing while an earlier one can start', () => {
    expect(pick([opt('primary', CLAUDE), opt('backup', CODEX, { quota: hold('codex') })])).toEqual({ harness: 'primary', index: 0, skipped: [] })
  })

  test('the hard reasons come first: an entry that is also full, out or blocked is skipped for that, never as quota', () => {
    const c = pick([opt('a', CLAUDE, { quota: hold('claude'), out: { until: 'Today 17:00' } }), opt('b', CODEX, { quota: hold('codex') }), opt('c', PI)], {
      machine: [e('codex', 1)],
      runs: [run(CODEX)],
    })
    expect(c).toMatchObject({ harness: 'c', index: 2 })
    if ('harness' in c) expect(c.skipped.map((b) => b.why)).toEqual(['out', 'full'])
    const zero = pick([opt('a', CLAUDE, { quota: hold('claude') }), opt('b', CODEX)], { machine: [e('claude', 0)] })
    if ('harness' in zero) expect(zero.skipped.map((b) => b.why)).toEqual(['blocked'])
  })
})

describe('no entry can start but the held ones: use it anyway, or wait for the refill', () => {
  const held = [opt('primary', CLAUDE, { quota: hold('claude') }), opt('backup', CODEX, { quota: hold('codex', { share: 91 }) })]

  test('use it anyway (the default): the first entry held only by the threshold starts, the threshold alone never stalls a task', () => {
    expect(pick(held)).toEqual({ harness: 'primary', index: 0, skipped: [] })
    expect(pick(held, { last: 'anyway' })).toEqual({ harness: 'primary', index: 0, skipped: [] })
  })

  test('the first entry held only by the threshold: one skipped before it for a cap or an outage stays in the skipped list', () => {
    const c = pick([opt('a', CLAUDE, { out: { until: 'Today 17:00' } }), opt('b', CODEX, { quota: hold('codex') }), opt('c', PI, { quota: hold('pi.opencode-go') })])
    expect(c).toMatchObject({ harness: 'b', index: 1 })
    if ('harness' in c) expect(c.skipped.map((b) => [b.harness, b.why])).toEqual([['a', 'out']])
  })

  test('an entry held by a cap as well is not the one that starts anyway: the next one held only by the threshold is', () => {
    const c = pick([opt('a', CLAUDE, { quota: hold('claude') }), opt('b', CODEX, { quota: hold('codex') })], { machine: [e('claude', 1)], runs: [run(CLAUDE)] })
    expect(c).toMatchObject({ harness: 'b', index: 1 })
  })

  test('wait for the refill: every entry is waited for, as a run-out is, and none is blocked for good', () => {
    const c = pick(held, { last: 'wait' })
    expect('wait' in c).toBe(true)
    if (!('wait' in c)) return
    expect(c.wait.map((b) => [b.harness, b.why, b.name])).toEqual([
      ['primary', 'quota', 'claude'],
      ['backup', 'quota', 'codex'],
    ])
    expect(blockedOnly(c)).toBe(false)
    expect(allBlocked(c.wait)).toBe(false)
  })

  test('wait: a chain with one entry held by the threshold and one blocked waits for the held one only', () => {
    const c = pick([opt('a', CLAUDE, { quota: hold('claude') }), opt('b', CODEX)], { last: 'wait', machine: [e('codex', 0)] })
    expect(c).toMatchObject({ wait: [{ harness: 'a', why: 'quota' }] })
  })
})

describe('the words', () => {
  const b = (q: QuotaHold) => ({ harness: 'primary', why: 'quota' as const, name: q.provider, quota: q, ...(q.until ? { until: q.until } : {}) })

  test('a card says the window, the share, the switch point and when it refills', () => {
    expect(capWords(b(hold('claude')))).toBe('claude is at its quota switch point (5 h window at 86%, switch at 80%) until Today 14:00')
    expect(capWords(b(hold('pi.opencode-go', { estimate: true, until: undefined, resetAt: undefined })))).toBe(
      'pi · opencode-go is at its quota switch point (estimate: 5 h window at 86%, switch at 80%) until a fresher reading is below it',
    )
  })

  test('a held task names each entry with its window and its refill, and the row says them short', () => {
    const wait = [b(hold('claude')), b(hold('codex', { window: 'Week', share: 91, until: 'Fri 09:00' }))]
    expect(waitWords(wait, { words: (h) => String(h) })).toBe('primary (5 h window at 86%, switch at 80% until Today 14:00), primary (Week window at 91%, switch at 80% until Fri 09:00)')
    expect(waitShort(wait)).toBe('claude at 86% (5 h, switch 80%) until 14:00 · codex at 91% (Week, switch 80%) until Fri 09:00')
  })

  test('the wait says why it holds: full or out, and at its quota switch point where one entry is', () => {
    expect(waitWhy([{ harness: 1, why: 'out', name: 'claude' }])).toBe('full or out')
    expect(waitWhy([b(hold('claude'))])).toBe('full, out or at its quota switch point')
  })
})
