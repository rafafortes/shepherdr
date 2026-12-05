// The demo fixture behind Settings → Models → Summary must read the same whatever hour it is opened at. At base 8aabbc3b
// its working-hour calls let the "Out until" row come back during 09-18 (SHE-167's outState; SHE-98's repair already
// landed on herdr-tui). This pins that repair across every hour and minute, in every time zone. Its quota side is the
// same: the ages it gives are counted back from the moment a page asks, never from the world's creation, so a screen
// that words them with its own clock a moment later reads the same minutes on a loaded machine (SHE-220).
import { describe, expect, test } from 'bun:test'
import { DEMO_ZONE } from '../server/demo/data.ts'
import { demoQuota, demoUsage } from '../server/demo/usage.ts'
import { type UsagePeriod, usageWindow } from '../server/live/usage-ledger.ts'
import { ageWords } from '../shared/quota-words.ts'

const KEY = 'pi.opencode-go/deepseek-v4.1-flash'
const PROVIDER = KEY.slice(0, KEY.indexOf('/'))

describe('the demo usage fixture', () => {
  test('the 35-day, 7-day, today and yesterday totals of the OpenCode Go row are four different figures at every hour of the day', () => {
    for (let hour = 0; hour < 24; hour++) {
      for (const minute of [0, 45]) {
        const now = new Date(2026, 10, 20, hour, minute, 0, 0).getTime()
        const usage = demoUsage(now)
        // the calls the Requests column sums for a period, on the demo's own zone, as the page reads them
        const calls = (period: UsagePeriod) => {
          const w = usageWindow(period, now, DEMO_ZONE)
          return usage.byKey(w.from, w.to).get(KEY)?.calls ?? 0
        }
        const totals = { days35: calls({ kind: 'all' }), days7: calls({ kind: 'd7' }), today: calls({ kind: 'today' }), yesterday: calls({ kind: 'yesterday' }) }
        expect(new Set(Object.values(totals)).size, `${hour}:${minute} ${JSON.stringify(totals)}`).toBe(4)
      }
    }
  })

  test('the out-now row stays out, until a future reset, with two run-outs, at every hour of the day', () => {
    for (let hour = 0; hour < 24; hour++) {
      for (const minute of [0, 45]) {
        const now = new Date(2026, 10, 20, hour, minute, 0, 0).getTime()
        const usage = demoUsage(now)
        const st = usage.outOf(PROVIDER, now)
        expect(st.out, `out at ${hour}:${minute}`).toBe(true)
        expect(st.last?.resetAt, `reset ahead of now at ${hour}:${minute}`).toBeGreaterThan(now)
        expect(
          usage.runOuts((k) => k === KEY),
          `two run-outs at ${hour}:${minute}`,
        ).toHaveLength(2)
      }
    }
  })

  test('the quota side counts its ages back from the ask, not from the world: a page reached a minute late and two hours late reads the same minutes', () => {
    const born = new Date(2026, 10, 20, 14, 0, 0, 0).getTime()
    const usage = demoUsage(born)
    // a loaded machine can reach the page a minute after the world was made, and the demo's own server can stand for hours
    for (const late of [0, 61_000, 2 * 60 * 60_000]) {
      const now = born + late
      const quota = demoQuota(usage, now)
      const figure = quota.figures.claude
      const read = quota.reads.claude
      if (!figure || read?.tried === undefined) throw new Error('the demo has no Claude Code read')
      // Claude Code's figure is the one read seven minutes ago, and its last try failed two minutes ago: as the screen
      // words them with its own clock a moment later, they are the same words at every ask
      expect(ageWords(figure.at, now), `the read ${late} ms late`).toBe('7 min ago')
      expect(ageWords(read.tried, now), `the failed try ${late} ms late`).toBe('2 min ago')
      expect(read.failed).toBe('Claude Code took longer than a minute to answer.')
    }
  })
})
