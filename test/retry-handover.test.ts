// biome-ignore-all lint/style/noNonNullAssertion: the index and regex captures were checked just above
// A provider error that passes by itself, where a backup can take the agent over: one wait of a minute and one "carry
// on", and the second cut of that model in that chat within half an hour hands it over, whatever turn that ended well or
// message came between; a wait the provider states that is longer than the minute hands over at once; an in-turn retry
// loop hands over once it has run past the minute. With no backup nothing changes: 1, 2, 4 and 8 minutes, then the human.
// Each CLI's own cut is the one its reader reads from a recorded or hand-made ending (samples/endings).
import { describe, expect, test } from 'bun:test'
import { cutter } from './ending-cut.ts'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('retry-handover')
const { readerFor } = await import('../server/live/readers/index.ts')
const { carryOn, CUT_WINDOW, HOLD, Retries, WAITS } = await import('../server/live/retry.ts')
const { screenRetry } = await import('../server/live/retry-loop.ts')
type Retry = import('../server/live/retry.ts').Retry

const MIN = 60_000

/** each CLI, the ending its reader reads as a passing error, and what the status line says of it. Codex's is its capacity
 *  error: it has no rate-limit ending of its own (its rate limits are `usage_limit_exceeded`, an allowance that waiting
 *  cannot fix), and agy's overload is hand-made in the shape of its recorded quota ending. */
const CLIS = [
  { cli: 'claude', sample: 'claude-rate-limit-made', reason: 'Rate limited' },
  { cli: 'codex', sample: 'codex-at-capacity', reason: 'Model at capacity' },
  { cli: 'pi', sample: 'pi-overloaded', reason: 'Provider overloaded' },
  { cli: 'opencode', sample: 'opencode-provider-rate-limit-made', reason: 'Rate limited' },
  { cli: 'agy', sample: 'agy-overloaded-made', reason: 'Provider overloaded' },
]

const cutOf = cutter(readerFor)

let chats = 0
/** a chat of its own in every test: the cuts are kept per chat, in one file for the whole test run */
const chat = (tag: string) => `${tag}-${++chats}/Agent`

function world(o: { backup?: boolean; waits?: number[]; model?: () => string } = {}) {
  const nudged: string[] = []
  const over: { key: string; r: Retry }[] = []
  const state = { backup: o.backup ?? true }
  const r = new Retries(
    { nudge: (key, text) => nudged.push(`${key} ${text}`), over: (key, x) => over.push({ key, r: x }), changed: () => undefined, backup: () => state.backup, model: o.model ?? (() => 'claude/model') },
    o.waits ?? WAITS,
  )
  return { r, nudged, over, state }
}

/** a wait is over: however slow the machine, its timer has fired */
const until = async (f: () => boolean) => {
  for (const t0 = Date.now(); !f(); await Bun.sleep(5)) if (Date.now() - t0 > 8000) throw new Error('timed out')
}

for (const { cli, sample, reason } of CLIS)
  describe(`${cli}: its own passing cut, with a backup to take it over`, () => {
    test('the first cut is waited out once and the agent told to carry on; the second within 30 minutes hands it over', async () => {
      const w = world({ waits: [30, 60, 90, 120] })
      const key = chat(cli)
      const t0 = Date.now()
      w.r.seen(key, cutOf(sample, 1), t0)
      expect(w.r.get(key)).toMatchObject({ tries: 1, reason, due: t0 + 30 })
      expect(w.over).toEqual([])
      await until(() => w.nudged.length > 0)
      expect(w.nudged).toEqual([`${key} ${carryOn(reason)}`])
      // cut again, ten minutes on: no second wait, it goes to its backup, and the model it leaves is held out for a while
      const at = t0 + 10 * MIN
      w.r.seen(key, cutOf(sample, 2), at)
      expect(w.over).toHaveLength(1)
      expect(w.over[0]!.r).toMatchObject({ over: true, tries: 2, reason: `${reason} twice in 30 min`, holdUntil: at + HOLD })
      // a passing error is never lasting: no outage, no run-out record, only the hold
      expect(w.over[0]!.r.lasting).toBeUndefined()
      expect(w.r.get(key)).toMatchObject({ over: true })
      expect(w.r.get(key)!.due).toBeUndefined()
      w.r.stop()
    })

    test('a turn that ended well and a message in between leave the count: the second cut still hands over', () => {
      const w = world()
      const key = chat(cli)
      const t0 = Date.now() + 5 * MIN
      w.r.seen(key, cutOf(sample, 1), t0)
      // the turn after it ended well, then you wrote to it: nothing is pending any more
      w.r.seen(key, undefined, t0 + 2 * MIN)
      w.r.clear(key)
      expect(w.r.get(key)).toBeUndefined()
      w.r.seen(key, cutOf(sample, 2), t0 + 12 * MIN)
      expect(w.over).toHaveLength(1)
      expect(w.over[0]!.r).toMatchObject({ over: true, reason: `${reason} twice in 30 min`, holdUntil: t0 + 12 * MIN + HOLD })
      w.r.stop()
    })

    test('a cut older than 30 minutes no longer counts: the next one is a first again', () => {
      const w = world()
      const key = chat(cli)
      const t0 = Date.now() + 5 * MIN
      w.r.seen(key, cutOf(sample, 1), t0)
      w.r.clear(key)
      w.r.seen(key, cutOf(sample, 2), t0 + CUT_WINDOW + MIN)
      expect(w.over).toEqual([])
      expect(w.r.get(key)).toMatchObject({ tries: 1, due: t0 + CUT_WINDOW + 2 * MIN })
      // the third, five minutes after that, is the second of the window: the first one aged out
      w.r.seen(key, cutOf(sample, 3), t0 + CUT_WINDOW + 6 * MIN)
      expect(w.over).toHaveLength(1)
      expect(w.over[0]!.r.reason).toBe(`${reason} twice in 30 min`)
      w.r.stop()
    })

    test('with no backup that can take it over nothing changes: 1, 2, 4 and 8 minutes, then the human', () => {
      const w = world({ backup: false })
      const key = chat(cli)
      const t0 = Date.now() + 5 * MIN
      for (const [i, wait] of WAITS.entries()) {
        w.r.seen(key, cutOf(sample, i + 1), t0 + i * MIN)
        expect(w.r.get(key)).toMatchObject({ tries: i + 1, reason, due: t0 + i * MIN + wait })
      }
      expect(w.over).toEqual([])
      w.r.seen(key, cutOf(sample, 5), t0 + 5 * MIN)
      expect(w.over).toHaveLength(1)
      expect(w.over[0]!.r).toMatchObject({ over: true, tries: 5, reason: `${reason}, still after 5 tries` })
      w.r.stop()
    })

    test('a wait the provider states that is longer than the minute hands over at once, and holds the model as long', () => {
      const w = world()
      const key = chat(cli)
      const t0 = Date.now() + 5 * MIN
      // its words say when to try again: the same words in every CLI's cut
      w.r.seen(key, cutOf(sample, 1, ' Please try again in 40 minutes.'), t0)
      expect(w.over).toHaveLength(1)
      expect(w.over[0]!.r).toMatchObject({ over: true, tries: 1, reason: `${reason}, asks for a 40m wait`, holdUntil: t0 + 40 * MIN })
      // a stated wait that is shorter than the minute is waited out like any first cut
      const short = world()
      short.r.seen(chat(cli), cutOf(sample, 2, ' Please try again in 20 seconds.'), t0)
      expect(short.over).toEqual([])
      w.r.stop()
      short.r.stop()
    })

    test("another model's cuts say nothing of this one, and a restart of Shepherdr keeps the count", () => {
      let model = 'one/model'
      const w = world({ model: () => model })
      const key = chat(cli)
      const t0 = Date.now() + 5 * MIN
      w.r.seen(key, cutOf(sample, 1), t0)
      // it runs on another model now (a backup took it over, or you switched it): its first cut waits
      model = 'two/model'
      w.r.seen(key, cutOf(sample, 2), t0 + MIN)
      expect(w.over).toEqual([])
      w.r.stop()
      // a new Retries reads what the old one kept: the same model's second cut hands over
      const again = world({ model: () => 'two/model' })
      again.r.seen(key, cutOf(sample, 3), t0 + 2 * MIN)
      expect(again.over).toHaveLength(1)
      expect(again.over[0]!.r.reason).toBe(`${reason} twice in 30 min`)
      again.r.stop()
    })
  })

describe('what does not hand over quickly', () => {
  test('the same cut seen again after a message is one cut, not two', () => {
    const w = world()
    const key = chat('same')
    const t0 = Date.now() + 5 * MIN
    const cut = cutOf('claude-rate-limit-made', 1)
    w.r.seen(key, cut, t0)
    w.r.clear(key)
    w.r.seen(key, cut, t0 + MIN)
    expect(w.over).toEqual([])
    w.r.stop()
  })

  test('an error waiting cannot fix goes at once as it always did, with no hold', () => {
    const w = world()
    w.r.seen(chat('allowance'), { id: 'a1', at: Date.now(), text: "You've hit your session limit · resets 5pm", status: 429 })
    expect(w.over[0]!.r).toMatchObject({ over: true, lasting: true, reason: 'Out of allowance until 5pm' })
    expect(w.over[0]!.r.holdUntil).toBeUndefined()
    w.r.stop()
  })

  test('a backup that appears after the first cut hands over at the second; one that goes after it leaves the old waits', () => {
    const w = world({ backup: false })
    const key = chat('appears')
    const t0 = Date.now() + 5 * MIN
    w.r.seen(key, cutOf('pi-overloaded', 1), t0)
    expect(w.r.get(key)).toMatchObject({ tries: 1, due: t0 + WAITS[0]! })
    w.state.backup = true
    w.r.seen(key, cutOf('pi-overloaded', 2), t0 + MIN)
    expect(w.over).toHaveLength(1)
    w.state.backup = false
    w.r.clear(key)
    w.r.seen(key, cutOf('pi-overloaded', 3), t0 + 2 * MIN)
    expect(w.over).toHaveLength(1)
    expect(w.r.get(key)).toMatchObject({ tries: 1, due: t0 + 2 * MIN + WAITS[0]! })
    w.r.stop()
  })
})

describe('a CLI retrying inside its turn, with a backup to take it over', () => {
  const T0 = Date.now() + 5 * MIN
  /** each CLI's own waiting line, as its screen prints it (retry-loop.test.ts checks them against the CLIs' own strings) */
  const LINES: { cli: string; line: (attempt: number) => string; first: number }[] = [
    { cli: 'claude', line: (n) => `· retrying in 25s · attempt ${n}/8`, first: 25_000 },
    { cli: 'pi', line: (n) => `Retrying (${n}/8) in 30s... (Ctrl+C to interrupt)`, first: 30_000 },
    { cli: 'opencode', line: (n) => `⚠ Retrying in 20s · attempt ${n} · Rate limit exceeded. Please try again later.`, first: 20_000 },
    { cli: 'agy', line: (n) => `Retrying in 12s (attempt ${n}/8)...`, first: 12_000 },
  ]
  for (const { cli, line } of LINES) {
    test(`${cli}: a loop past the minute hands over, with the model held out; before it, it waits`, () => {
      const w = world()
      const key = chat(`loop-${cli}`)
      w.r.loop(key, screenRetry(line(2), T0, cli)!, T0)
      expect(w.over).toEqual([])
      w.r.loop(key, screenRetry(line(3), T0 + 30_000, cli)!, T0 + 30_000)
      expect(w.over).toEqual([])
      const at = T0 + MIN + 1_000
      w.r.loop(key, screenRetry(line(4), at, cli)!, at)
      expect(w.over).toHaveLength(1)
      expect(w.over[0]!.r).toMatchObject({ over: true, inTurn: true, attempt: 4, holdUntil: at + HOLD, reason: expect.stringContaining('still after 4 tries') })
      w.r.stop()
    })

    test(`${cli}: with no backup the loop waits the old fifteen minutes`, () => {
      const w = world({ backup: false })
      const key = chat(`loop-${cli}-none`)
      w.r.loop(key, screenRetry(line(2), T0, cli)!, T0)
      const at = T0 + MIN + 1_000
      w.r.loop(key, screenRetry(line(4), at, cli)!, at)
      expect(w.over).toEqual([])
      w.r.loop(key, screenRetry(line(9), T0 + 16 * MIN, cli)!, T0 + 16 * MIN)
      expect(w.over).toHaveLength(1)
      w.r.stop()
    })
  }

  test('opencode: a next try its waiting line says is beyond the minute hands over at once, the hold as long as that wait', () => {
    const w = world()
    const key = chat('loop-next')
    const state = screenRetry('⚠ Retrying in 836s · attempt 7 · Rate limit exceeded. Please try again later.', T0, 'opencode')!
    w.r.loop(key, state, T0)
    expect(w.over).toHaveLength(1)
    // 836 s is less than the hold: the quarter of an hour stands
    expect(w.over[0]!.r).toMatchObject({ over: true, inTurn: true, holdUntil: T0 + HOLD, next: T0 + 836_000 })
    // and one it says is longer than that holds the model as long
    const long = world()
    long.r.loop(chat('loop-long'), screenRetry('⚠ Retrying in 2400s · attempt 7 · Rate limit exceeded. Please try again later.', T0, 'opencode')!, T0)
    expect(long.over[0]!.r.holdUntil).toBe(T0 + 2_400_000)
    w.r.stop()
    long.r.stop()
  })

  test('codex has no in-turn retry line to read (checked in retry-loop.test.ts: its screen has none), so it never loops', () => {
    expect(screenRetry('Reconnecting to server... 2/5', T0, 'codex')).toBeUndefined()
  })
})
