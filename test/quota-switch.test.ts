// The quota switch's pure rules (server/live/quota-switch.ts): which reading may decide a start (usable: its switch on, its last
// read neither failed nor hinted, not stale; an estimate never is) and which window holds a provider off at a threshold.
import { describe, expect, test } from 'bun:test'
import { holdOf, STALE_AFTER, switchLastOf, switchShare, usableFigure } from '../server/live/quota-switch.ts'
import type { QuotaFigure } from '../shared/types.ts'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000
const fig = (windows: QuotaFigure['windows'], extra: Partial<QuotaFigure> = {}): QuotaFigure => ({ windows, source: "from Claude Code's /usage", at: NOW - 60_000, ...extra })

describe('the settings words', () => {
  test('a threshold is a share in percent, or none while it is off or no number', () => {
    expect(switchShare('80%')).toBe(80)
    expect(switchShare('60')).toBe(60)
    expect(switchShare('off')).toBeUndefined()
    expect(switchShare(' OFF ')).toBeUndefined()
    expect(switchShare('')).toBeUndefined()
    expect(switchShare('soon')).toBeUndefined()
  })

  test('the last-resort mode is use it anyway, unless the setting says to wait for the refill', () => {
    expect(switchLastOf('use it anyway')).toBe('anyway')
    expect(switchLastOf('')).toBe('anyway')
    expect(switchLastOf('wait for the refill')).toBe('wait')
    expect(switchLastOf(' Wait for the refill ')).toBe('wait')
  })
})

describe('a reading that may decide a start (usable), and the ones that may not (the start is left alone)', () => {
  const windows = [{ name: '5 h', usedPct: 90, resetAt: NOW + HOUR }]

  test('a fresh figure whose switch is on and whose last read went through is usable', () => {
    const f = fig(windows)
    expect(usableFigure(f, { on: true, tried: NOW - 60_000 }, NOW)).toBe(f)
  })

  test('no figure, a switch that is off, a failed read, a hint (no key, no bubblewrap, an API-key login): none', () => {
    const f = fig(windows)
    expect(usableFigure(undefined, { on: true }, NOW)).toBeUndefined()
    expect(usableFigure(f, undefined, NOW)).toBeUndefined()
    expect(usableFigure(f, { on: false }, NOW)).toBeUndefined()
    expect(usableFigure(f, { on: true, failed: 'Claude Code took longer than a minute to answer.' }, NOW)).toBeUndefined()
    expect(usableFigure(f, { on: true, hint: 'Claude Code shows no plan limits here: an API key, or no subscription.' }, NOW)).toBeUndefined()
  })

  test('a read figure goes stale after two missed reads and a slow one (25 minutes); an estimate, built at each look, never does', () => {
    expect(STALE_AFTER).toBe(25 * 60_000)
    const old = (ms: number) => fig(windows, { at: NOW - ms })
    expect(usableFigure(old(STALE_AFTER), { on: true }, NOW)).toBeDefined()
    expect(usableFigure(old(STALE_AFTER + 1), { on: true }, NOW)).toBeUndefined()
    expect(usableFigure(fig(windows, { at: NOW - 10 * HOUR, estimate: true }), { on: true }, NOW)).toBeDefined()
  })
})

describe('the window that holds a provider off at a threshold', () => {
  test('none while no window is at it; the one at it, with its share and refill, when one is', () => {
    const f = fig([
      { name: '5 h', usedPct: 62, resetAt: NOW + HOUR },
      { name: 'Week', usedPct: 41, resetAt: NOW + 24 * HOUR },
    ])
    expect(holdOf('claude', f, 80, NOW)).toBeUndefined()
    expect(holdOf('claude', f, 60, NOW)).toEqual({ provider: 'claude', window: '5 h', share: 62, at: 60, resetAt: NOW + HOUR })
    // exactly at the threshold holds: at or past it
    expect(holdOf('claude', f, 62, NOW)?.window).toBe('5 h')
  })

  test('the window at the highest share is the one named, and the hold lasts until the last window over the threshold refills', () => {
    const f = fig([
      { name: '5 h', usedPct: 86, resetAt: NOW + 2 * HOUR },
      { name: 'Week', usedPct: 91, resetAt: NOW + 48 * HOUR },
    ])
    expect(holdOf('claude', f, 80, NOW)).toEqual({ provider: 'claude', window: 'Week', share: 91, at: 80, resetAt: NOW + 48 * HOUR })
    // at 95 neither window is over it
    expect(holdOf('claude', f, 95, NOW)).toBeUndefined()
  })

  test('a window that refilled since its read says nothing of now', () => {
    const f = fig([
      { name: '5 h', usedPct: 99, resetAt: NOW - 1 },
      { name: 'Week', usedPct: 30, resetAt: NOW + HOUR },
    ])
    expect(holdOf('claude', f, 80, NOW)).toBeUndefined()
  })

  test('a window with no refill time (an estimate) ends the hold at a fresher reading below the threshold: no moment, and it says estimate', () => {
    const f = fig(
      [
        { name: '5 h', used: 183000, cap: 153000, usedPct: 120 },
        { name: 'Week', usedPct: 50, resetAt: NOW + HOUR },
      ],
      { estimate: true, source: "estimate from Shepherdr's ledger" },
    )
    const hold = holdOf('pi.opencode-go', f, 80, NOW)
    expect(hold).toEqual({ provider: 'pi.opencode-go', window: '5 h', share: 120, at: 80, estimate: true })
    expect(hold).not.toHaveProperty('resetAt')
  })

  test('one window over with a refill and another over without one: no moment (it ends when a reading falls below)', () => {
    const f = fig([
      { name: '5 h', usedPct: 90, resetAt: NOW + HOUR },
      { name: 'Week', usedPct: 85 },
    ])
    expect(holdOf('claude', f, 80, NOW)?.resetAt).toBeUndefined()
  })

  test('a window counted against a cap reads as its share; one with no cap has none and never holds', () => {
    const f = fig([
      { name: 'Week', used: 3, cap: 4, resetAt: NOW + HOUR },
      { name: 'Credits', left: 10 },
    ])
    expect(holdOf('pi.commandcode', f, 70, NOW)?.share).toBe(75)
    expect(holdOf('pi.commandcode', fig([{ name: 'Credits', left: 10 }]), 10, NOW)).toBeUndefined()
  })
})
