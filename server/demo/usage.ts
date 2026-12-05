// The demo's usage: a week of model calls for the providers the demo's settings and chats use, and a run-out or two, so
// Settings → Models → Summary shows a believable week. No random numbers: each hour's calls follow the hour of the day,
// and the run-outs are at fixed times back from now. Kept in memory, as the demo's settings are. A key is its harness
// and provider: OpenCode Go is counted twice, under pi and under OpenCode, as its own row in each.
import { HOUR, providerOf, UsageLedger } from '../live/usage-ledger.ts'
import { holdOf, switchShare, usableFigure, type QuotaHold } from '../live/quota-switch.ts'
import type { Level, Settings } from '../live/settings.ts'
import { clockWords } from '../../shared/when.ts'
import { opencodeEstimate, OPENCODE_ROWS } from '../live/quota-estimate.ts'
import type { QuotaInput } from '../live/models-summary.ts'

/** OpenCode Go under pi: the row the demo shows out now, with a run-out whose reset has not come yet */
const OUT_NOW_KEY = 'pi.opencode-go/deepseek-v4.1-flash'
/** how many hours back it ran out: no call of it after that, or outState (SHE-167) says the provider is back. The
 *  run-out's time and the call-free hours are this one number, so they cannot drift apart. */
const OUT_NOW_BACK = 2

/** per model key: tokens per call, its cost estimate per call (pi's), and how many calls in a working hour */
const MODELS: { key: string; tokens: number; cost?: number; busy: number; chat: string }[] = [
  { key: 'claude/claude-opus-5-5', tokens: 42_000, busy: 3, chat: 'GTM-15/Agent' },
  { key: 'claude/claude-haiku-5-5', tokens: 18_000, busy: 1, chat: 'HP-201/Reviewer' },
  { key: 'codex/gpt-6-sol', tokens: 26_000, busy: 1, chat: 'HP-202/Agent' },
  // OpenCode Go's plan, used from pi and from OpenCode: two rows, each with its own calls
  { key: OUT_NOW_KEY, tokens: 15_000, cost: 0.0009, busy: 2, chat: 'LV-3/Agent' },
  { key: 'opencode.opencode-go/deepseek-v4.1-flash', tokens: 11_000, cost: 0.0007, busy: 1, chat: 'HP-204/Agent' },
  { key: 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', tokens: 22_000, busy: 2, chat: 'GTM-16/Agent' },
  // OpenCode's free Zen models: a provider of its own with no quota, its row says so
  { key: 'opencode.opencode/minimax-m3.1-flash-free', tokens: 12_000, busy: 1, chat: 'HP-204/Agent' },
  // Command Code's account has no quota read yet (no key in Secrets): its row shows the hint that asks for one
  { key: 'pi.commandcode/deepseek/deepseek-v4.1-flash', tokens: 9_000, busy: 1, chat: 'HP-203/Agent' },
]

/** how long ago the demo's Claude Code read was taken, and how long ago its last try failed: counted back from the moment a
 *  page asks for the quota side (demoQuota), never from the demo world's creation. A screen turns a read's time into words
 *  with its own clock a moment after it asks, so a fixed distance from the ask keeps those words exact however long the
 *  world has stood: a loaded machine can take a minute to reach the page, and a read seeded at creation then reads a
 *  minute older than the test expects (SHE-220). */
const READ_BACK = 7 * 60_000
const FAILED_BACK = 2 * 60_000

/** the demo's ledger: the week before `now`, hour by hour, and the run-outs of the week. Every time is relative to
 *  `now`, so the out-now row keeps its meaning at every wall clock hour. */
export function demoUsage(now = Date.now()): UsageLedger {
  const l = new UsageLedger('', true)
  for (let back = 7 * 24 - 1; back >= 0; back--) {
    const hour = new Date(now - back * HOUR).getHours()
    const working = hour >= 9 && hour <= 18 ? 1 : 0
    MODELS.forEach((m, i) => {
      // a call after a run-out says the provider works again (outState, SHE-167): leave the out-now row without calls
      // since its run-out OUT_NOW_BACK hours back, so the demo still shows a run-out that is out now until its reset
      if (m.key === OUT_NOW_KEY && back <= OUT_NOW_BACK) return
      // the calls of this hour: a working hour's share, a little more on the weekdays' busy hours
      const calls = working * m.busy + ((back * 3 + i * 5) % 3)
      for (let c = 0; c < calls; c++) {
        const at = now - back * HOUR + c * 60_000 + i * 1000
        l.count(m.chat, m.key, { id: `demo-${m.key}-${back}-${c}`, at, tokens: m.tokens + ((back + c) % 5) * 1000, ...(m.cost !== undefined ? { cost: m.cost } : {}) }, now)
      }
    })
  }
  // OpenCode Go's calls under pi before its run-outs, whatever the hour the demo is looked at: the learned limit reads from them
  for (const h of [2.5, 4, 6]) l.count('LV-3/Agent', OUT_NOW_KEY, { id: `demo-opencode-before-${h}`, at: now - h * HOUR, tokens: 15_000, cost: 0.0009 }, now)
  // one of OpenCode Go's calls from ten days back, so the 35 days hold a call the 7 days do not. The Requests column's "Last 7 days"
  // starts at the demo zone's midnight six days back, between six and seven days before now, and the week's hourly calls reach
  // no further back than seven days: at some hours the week's oldest calls all fall after that midnight (on a UTC clock, from
  // 18:00 to 23:00, with no working hour among them), so the 35-day and the 7-day totals held the same calls (SHE-220's family).
  // Ten days back is outside the 7-day window at every hour, and before the week the first run-out's learned limit reads (nine
  // days and two hours back), so the OpenCode estimate does not move.
  l.count('LV-3/Agent', OUT_NOW_KEY, { id: 'demo-opencode-older', at: now - 10 * 24 * HOUR, tokens: 15_000, cost: 0.0009 }, now)
  // OpenCode Go ran out twice this week under pi: the second time, now, until a reset three hours on (out now)
  l.runOut(
    {
      at: now - 50 * HOUR,
      key: OUT_NOW_KEY,
      chat: 'LV-3/Agent',
      role: 'task',
      reason: 'Out of allowance until 6pm',
      words: 'You have hit your usage limit · resets 6pm',
      reset: '6pm',
      resetAt: now - 40 * HOUR,
    },
    now,
  )
  l.runOut(
    {
      at: now - OUT_NOW_BACK * HOUR,
      key: OUT_NOW_KEY,
      chat: 'LV-3/Agent',
      role: 'task',
      reason: 'Out of allowance until 5pm',
      words: 'You have hit your usage limit · resets 5pm',
      reset: '5pm',
      resetAt: now + 3 * HOUR,
    },
    now,
  )
  // the demo's week was read already: no backfill notice. Claude Code's plan limits, as a read of its own would give them
  // (fictional, as the rest of the demo, read seven minutes ago): one window refilled since, which says nothing of now
  l.setQuota('claude', {
    windows: [
      { name: '5 h', usedPct: 62, resetAt: now + 2 * HOUR },
      { name: 'Week', usedPct: 41, resetAt: now + 3 * 24 * HOUR },
      { name: 'Last month', usedPct: 10, resetAt: now - HOUR },
    ],
    source: "from Claude Code's /usage",
    at: now - READ_BACK,
  })
  l.markBackfilled(now)
  return l
}

/** the demo's quota side (quotas.ts's summary): OpenCode Go's estimate from the demo ledger on both of its rows, and each read
 *  as it stands: Claude Code's read seven minutes ago, Command Code with no key yet (its hint asks for one, unless the demo
 *  ledger holds a figure of its own, as a key's read would leave), the warning share at its default. Every age here is
 *  counted back from `now`, the moment the page asks: the screen gives it words with its own clock just after, so the
 *  words are the same ones whatever the world's age or the machine's load (READ_BACK, SHE-220). The ledger's own `at` for
 *  Claude Code is replaced here, as its seed is the demo's and not a reader's: a provider a test gives a figure of its own
 *  (Command Code below, in the screen's tests) keeps the time it wrote */
export function demoQuota(usage: UsageLedger, now = Date.now()): QuotaInput {
  const est = opencodeEstimate(usage, now)
  const commandCode = usage.quota('pi.commandcode')
  const claude = usage.quota('claude')
  return {
    figures: {
      ...(est ? Object.fromEntries(OPENCODE_ROWS.map((p) => [p, est])) : {}),
      // the figure the demo's ledger seeds for Claude Code, its windows the world's and its age the ask's: only this
      // provider is re-stamped here, so a figure a test sets itself keeps the time it wrote
      ...(claude ? { claude: { ...claude, at: now - READ_BACK } } : {}),
    },
    reads: {
      // Claude Code's last try failed two minutes ago; its figure is the one read seven minutes ago, kept
      claude: { on: true, tried: now - FAILED_BACK, failed: 'Claude Code took longer than a minute to answer.' },
      'pi.commandcode': commandCode ? { on: true, tried: now - READ_BACK } : { on: true, tried: now - READ_BACK, hint: "Add COMMANDCODE_API_KEY in Settings → Secrets to read Command Code's quota." },
      ...Object.fromEntries(OPENCODE_ROWS.map((p) => [p, { on: true }])),
    },
    alertAt: 80,
  }
}

/** the quota switch's hold on a model key at a level of the demo's settings, over the demo's own readings (the ledger's figures
 *  and the quota side's reads), as the live source reads it (source.ts quotaAt): only a usable reading holds a start off. The
 *  demo's Claude Code read failed, its Command Code read has no key: only OpenCode Go's estimate can hold one here */
export function demoQuotaHold(s: Settings, usage: UsageLedger, q: QuotaInput, key: string, level: Level, zone: string, now = Date.now()): QuotaHold | undefined {
  const at = switchShare(s.pick('quota.switchAt', level).value)
  if (at === undefined) return undefined
  const provider = providerOf(key)
  const figure = usableFigure(q.figures[provider] ?? usage.quota(provider), q.reads[provider], now)
  const hold = figure ? holdOf(provider, figure, at, now) : undefined
  return hold && hold.resetAt !== undefined ? { ...hold, until: clockWords(hold.resetAt, now, zone) } : hold
}
