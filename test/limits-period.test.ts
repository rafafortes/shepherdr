// biome-ignore-all lint/style/noNonNullAssertion: the ledger's own keys and the rows the view builds were read just above
// The Requests column of Settings → Models → Limits & usage: the period it sums over (a local day's midnight to the next
// one's, a preset, a range), the whole hours its buckets hold, the days a picker may offer, and what each provider and model
// made in it — the provider being its models added up, and a cost only where a log gave one (never a $0 for a figure nobody
// recorded).
import { describe, expect, test } from 'bun:test'
import { modelsMatrix } from '../server/live/models-matrix.ts'
import { modelsSummary, type SummaryInput } from '../server/live/models-summary.ts'
import { knownOf, limitsView, type LimitsInput } from '../server/live/limits-view.ts'
import { Settings } from '../server/live/settings.ts'
import { dayOf, dayShift, dayStart, HOUR, isDay, KEEP_USAGE, periodOf, periodWords, UsageLedger, usageWindow, zoneOffset } from '../server/live/usage-ledger.ts'
import type { UsagePeriod } from '../shared/types.ts'
import { tmp } from './tmp.ts'

const HOST = 'box'
const SPACES = [{ key: '~', name: 'home' }]
const settings = () => new Settings({ everywhere: { 'time.zone': 'Europe/Stockholm' }, machine: {}, spaces: {} })
const ledger = (name: string) => new UsageLedger(tmp(name), true)

/** a moment from a local wall clock in a zone (the tests' own reading, independent of the code under test) */
const at = (zone: string, iso: string) => {
  // the zone's offset at the moment, from two guesses: the wall clock read as UTC, shifted by the offset around it
  const wall = Date.parse(`${iso}:00.000Z`)
  let t = wall - zoneOffset(zone, wall)
  t = wall - zoneOffset(zone, t)
  return t
}

describe('a local day and a period: their bounds are that day’s midnight to the next one’s, and whole hours count whole', () => {
  test('a day starts at its own local midnight, in a zone with and without daylight saving', () => {
    expect(new Date(dayStart('2026-12-03', 'America/Sao_Paulo')).toISOString()).toBe('2026-12-03T03:00:00.000Z')
    // Stockholm: +01:00 in winter, +02:00 in summer
    expect(new Date(dayStart('2026-12-03', 'Europe/Stockholm')).toISOString()).toBe('2026-12-02T23:00:00.000Z')
    expect(new Date(dayStart('2026-07-03', 'Europe/Stockholm')).toISOString()).toBe('2026-07-02T22:00:00.000Z')
    // the day a moment belongs to is the local one, not UTC's
    expect(dayOf(Date.parse('2026-12-03T01:30:00Z'), 'America/Sao_Paulo')).toBe('2026-12-02')
    expect(dayOf(Date.parse('2026-12-03T03:30:00Z'), 'America/Sao_Paulo')).toBe('2026-12-03')
    expect(dayShift('2026-03-01', -1)).toBe('2026-02-28')
    expect(isDay('2026-02-30')).toBe(false)
    expect(isDay('2026-02-28')).toBe(true)
  })

  test('today runs from this morning’s midnight to now; yesterday is the day before it; a day is its own day', () => {
    const zone = 'America/Sao_Paulo'
    const now = at(zone, '2026-12-03T01:30')
    const today = usageWindow({ kind: 'today' }, now, zone)
    expect(today.from).toBe(dayStart('2026-12-03', zone))
    expect(today.to).toBe(now)
    const yesterday = usageWindow({ kind: 'yesterday' }, now, zone)
    expect(yesterday.from).toBe(dayStart('2026-12-02', zone))
    expect(yesterday.to).toBe(dayStart('2026-12-03', zone) - 1)
    // the day it picks is inside the window, and its own bounds are that day's
    const day = usageWindow({ kind: 'day', from: '2026-11-20' }, now, zone)
    expect([day.from, day.to]).toEqual([dayStart('2026-11-20', zone), dayStart('2026-11-21', zone) - 1])
    // the picker's days: the oldest one the 35-day window reaches, and today
    expect(day.last).toBe('2026-12-03')
    expect(day.first).toBe(dayOf(now - KEEP_USAGE, zone))
    expect(today.first).toBe(day.first)
  })

  test('the last 7 days are six days back plus today; all of it is the ledger’s own window; a range is from its first day to its last', () => {
    const zone = 'Europe/Stockholm'
    const now = at(zone, '2026-12-03T12:00')
    const week = usageWindow({ kind: 'd7' }, now, zone)
    expect(week.from).toBe(dayStart('2026-11-27', zone))
    expect(week.to).toBe(now)
    const all = usageWindow({ kind: 'all' }, now, zone)
    expect([all.from, all.to]).toEqual([now - KEEP_USAGE, now])
    // 35 days is the same window as all of what is kept (the ledger keeps 35 days), and reads in the same words
    expect(usageWindow({ kind: 'd35' }, now, zone)).toEqual(all)
    expect(periodWords({ kind: 'd35' }, zone, now)).toBe('Last 35 days')
    const range = usageWindow({ kind: 'range', from: '2026-11-28', to: '2026-11-30' }, now, zone)
    expect([range.from, range.to]).toEqual([dayStart('2026-11-28', zone), dayStart('2026-12-01', zone) - 1])
    // a range whose ends are the wrong way round is its first day alone, as a day is
    const one = usageWindow({ kind: 'range', from: '2026-11-30', to: '2026-11-28' }, now, zone)
    expect([one.from, one.to]).toEqual([dayStart('2026-11-30', zone), dayStart('2026-12-01', zone) - 1])
  })

  test('a period from a request: a kind this version reads and days a calendar holds, else none at all', () => {
    expect(periodOf({ kind: 'today' })).toEqual({ kind: 'today' })
    expect(periodOf({ kind: 'day', from: '2026-12-03' })).toEqual({ kind: 'day', from: '2026-12-03' })
    expect(periodOf({ kind: 'range', from: '2026-12-01', to: '2026-12-03' })).toEqual({ kind: 'range', from: '2026-12-01', to: '2026-12-03' })
    // a day needs its day; a range its start
    expect(periodOf({ kind: 'day' })).toBeUndefined()
    expect(periodOf({ kind: 'range', to: '2026-12-03' })).toBeUndefined()
    // kinds and days this version does not know are no period: the caller reads all of what is kept
    expect(periodOf({ kind: 'fortnight' })).toBeUndefined()
    expect(periodOf({ kind: 'day', from: '2026-13-01' })).toBeUndefined()
    expect(periodOf('today')).toBeUndefined()
    expect(periodOf(null)).toBeUndefined()
    // the column's own header words
    expect(periodWords({ kind: 'today' }, 'UTC', at('Europe/Stockholm', '2026-12-03T12:00'))).toBe('Today')
    expect(periodWords({ kind: 'day', from: '2026-12-03' }, 'UTC')).toBe('Thu 3 Dec')
    expect(periodWords({ kind: 'range', from: '2026-12-03', to: '2026-12-04' }, 'UTC')).toBe('Thu 3 Dec – Fri 4 Dec')
    expect(periodWords({ kind: 'range', from: '2026-12-03', to: '2026-12-03' }, 'UTC')).toBe('Thu 3 Dec')
  })
})

describe('what a period sums: the ledger’s hourly buckets, one call counted once', () => {
  /** a call at a local wall clock in `zone`, of a model, with the tokens and cost a log would give */
  const call = (l: UsageLedger, key: string, zone: string, iso: string, tokens = 100, cost?: number, now = 0) => {
    const time = at(zone, iso)
    l.count('T-1/Agent', key, { id: `${key}-${iso}`, at: time, tokens, ...(cost !== undefined ? { cost } : {}) }, now || time + 1000)
    return time
  }

  test('a day sums its own calls and no other day’s: one at 23:30 is yesterday’s, one at 00:10 today’s — and the hour bucket at the edge counts whole', () => {
    const zone = 'America/Sao_Paulo'
    const now = at(zone, '2026-12-03T00:30')
    const l = ledger('period-day')
    const KEY = 'pi.opencode-go/deepseek-v4.1-flash'
    // 2026-12-02 23:30 and 23:59 (the previous hour's bucket), then 2026-12-03 00:10 (today's first one)
    call(l, KEY, zone, '2026-12-02T23:30', 1000, 0.5, now)
    call(l, KEY, zone, '2026-12-02T23:59', 2000, 0.5, now)
    call(l, KEY, zone, '2026-12-03T00:10', 4000, 1.25, now)
    const today = usageWindow({ kind: 'day', from: '2026-12-03' }, now, zone)
    expect(l.byKey(today.from, today.to).get(KEY)).toEqual({ tokens: 4000, calls: 1, cost: 1.25 })
    const yesterday = usageWindow({ kind: 'yesterday' }, now, zone)
    expect(l.byKey(yesterday.from, yesterday.to).get(KEY)).toEqual({ tokens: 3000, calls: 2, cost: 1 })
    // the second day's first instant is today's: the boundary itself is inside the day that starts there
    const nextDay = usageWindow({ kind: 'day', from: '2026-12-04' }, now, zone)
    expect(l.byKey(nextDay.from, nextDay.to).get(KEY)).toBeUndefined()
    expect(l.byKey(nextDay.from, Number.POSITIVE_INFINITY).get(KEY)).toBeUndefined()
  })

  test('a range adds the days it covers, both ends in it, and nothing outside', () => {
    const zone = 'Europe/Stockholm'
    const now = at(zone, '2026-12-05T12:00')
    const l = ledger('period-range')
    const KEY = 'claude/claude-opus-5-5'
    call(l, KEY, zone, '2026-12-01T23:00', 100, undefined, now)
    call(l, KEY, zone, '2026-12-02T00:05', 200, undefined, now)
    call(l, KEY, zone, '2026-12-03T23:55', 400, undefined, now)
    call(l, KEY, zone, '2026-12-04T00:00', 800, undefined, now)
    const range = usageWindow({ kind: 'range', from: '2026-12-02', to: '2026-12-03' }, now, zone)
    expect(l.byKey(range.from, range.to).get(KEY)).toEqual({ tokens: 600, calls: 2 })
    // the hours a range starts and ends in count whole: a call in the last hour of its last day is in it
    const three = usageWindow({ kind: 'range', from: '2026-12-02', to: '2026-12-04' }, now, zone)
    expect(l.byKey(three.from, three.to).get(KEY)).toEqual({ tokens: 1400, calls: 3 })
  })
})

describe('the Requests column: each row’s requests, tokens and cost in the page’s period', () => {
  /** the Limits & usage view over a ledger, with a period worked out on the settings' own zone */
  function view(s: Settings, l: UsageLedger, period: UsagePeriod, now: number): ReturnType<typeof limitsView> {
    const matrix = modelsMatrix(s, { host: HOST, name: HOST }, SPACES)
    const summaryInput: SummaryInput = { now, settings: s, host: HOST, spaces: SPACES, rows: matrix.rows.map((r) => r.id), usage: l, agents: [], tasks: [], watch: [] }
    const summary = modelsSummary(summaryInput)
    const w = usageWindow(period, now, s.zone())
    const input: LimitsInput = {
      now,
      settings: s,
      host: HOST,
      machineName: HOST,
      matrix,
      summary,
      usage: l,
      range: { period, words: periodWords(period, s.zone(), now), first: w.first, last: w.last, from: w.from, to: w.to },
      period: { from: w.from, to: w.to },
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

  const zone = 'Europe/Stockholm'
  const NOW = at(zone, '2026-12-03T15:00')
  /** a call in the demo's own model keys, at a local wall clock */
  const call = (l: UsageLedger, key: string, iso: string, tokens: number, cost?: number) =>
    l.count('T-1/Agent', key, { id: `${key}-${iso}`, at: at(zone, iso), tokens, ...(cost !== undefined ? { cost } : {}) }, NOW)

  test('a provider’s row is its models added up, and a model with no cost in the period shows none (never a $0)', () => {
    const l = ledger('period-rows')
    const s = settings()
    // OpenCode Go, a plan two harnesses share: two rows, each with its own calls
    call(l, 'pi.opencode-go/deepseek-v4.1-flash', '2026-12-03T09:00', 12_000, 0.001)
    call(l, 'pi.opencode-go/deepseek-v4.1-flash', '2026-12-03T10:00', 13_000, 0.002)
    call(l, 'pi.opencode-go/glm-5.3-flash', '2026-12-03T11:00', 5_000)
    call(l, 'opencode.opencode-go/deepseek-v4.1-flash', '2026-12-03T12:00', 7_000, 0)
    const v = view(s, l, { kind: 'today' }, NOW)
    const go = v.providers.filter((p) => p.provider === 'pi.opencode-go')
    expect(go.length).toBe(1)
    const row = go[0]!
    const byKey = new Map(row.models.map((m) => [m.key, m.used]))
    expect(byKey.get('pi.opencode-go/deepseek-v4.1-flash')).toEqual({ tokens: 25_000, calls: 2, cost: 0.003 })
    // a model whose log gave no cost has none at all: no $0 for a figure nobody recorded
    expect(byKey.get('pi.opencode-go/glm-5.3-flash')).toEqual({ tokens: 5_000, calls: 1 })
    expect(byKey.get('pi.opencode-go/glm-5.3-flash')!.cost).toBeUndefined()
    // OpenCode's own row of the same plan, with its own call (a cost of 0 is a real zero, and shows)
    const oc = v.providers.find((p) => p.provider === 'opencode.opencode-go')!
    expect(oc.models.find((m) => m.key === 'opencode.opencode-go/deepseek-v4.1-flash')!.used).toEqual({ tokens: 7_000, calls: 1, cost: 0 })
    // the provider's sum: its models' tokens and requests, and the cost of the calls that had one
    expect(row.used).toEqual({ tokens: 30_000, calls: 3, cost: 0.003 })
  })

  test('the period decides every row’s figures: today, yesterday and a day each sum their own calls, and the header says which', () => {
    const l = ledger('period-switch')
    const s = settings()
    const KEY = 'claude/claude-opus-5-5'
    call(l, KEY, '2026-12-02T10:00', 100)
    call(l, KEY, '2026-12-03T10:00', 400)
    const figures = (p: UsagePeriod) => {
      const v = view(s, l, p, NOW)
      const row = v.providers.find((x) => x.provider === 'claude')!
      return { used: row.used, words: v.range.words, model: row.models.find((m) => m.key === KEY)!.used }
    }
    expect(figures({ kind: 'today' })).toEqual({ used: { tokens: 400, calls: 1 }, words: 'Today', model: { tokens: 400, calls: 1 } })
    expect(figures({ kind: 'yesterday' }).used).toEqual({ tokens: 100, calls: 1 })
    expect(figures({ kind: 'day', from: '2026-12-02' }).used).toEqual({ tokens: 100, calls: 1 })
    expect(figures({ kind: 'day', from: '2026-12-02' }).words).toBe('Wed 2 Dec')
    // a range holding both, and the whole window holding both too
    expect(figures({ kind: 'range', from: '2026-12-02', to: '2026-12-03' }).used).toEqual({ tokens: 500, calls: 2 })
    expect(figures({ kind: 'all' }).used).toEqual({ tokens: 500, calls: 2 })
    expect(figures({ kind: 'all' }).words).toBe('Last 35 days')
    // a day with no call of it is a dash for every row: no calls, and so no cost either
    expect(figures({ kind: 'day', from: '2026-11-20' }).used).toEqual({ tokens: 0, calls: 0 })
  })

  test('a call older than the 35 days the ledger keeps is not counted, whatever the period says', () => {
    const l = ledger('period-window')
    const s = settings()
    const KEY = 'codex/gpt-6-sol'
    // a call just inside the window and one just past it (the window is whole hours: 35 days back, and the hour it falls in)
    const now = Date.now()
    l.count('T-1/Agent', KEY, { id: 'old', at: now - KEEP_USAGE - HOUR, tokens: 900 }, now)
    l.count('T-1/Agent', KEY, { id: 'edge', at: now - KEEP_USAGE + 60_000, tokens: 100 }, now)
    const v = view(s, l, { kind: 'all' }, now)
    expect(v.providers.find((p) => p.provider === 'codex')!.used).toEqual({ tokens: 100, calls: 1 })
    expect(v.range.first).toBe(dayOf(now - KEEP_USAGE, s.zone()))
  })
})
