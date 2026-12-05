// The model tests on the live source and in the demo: the queue runs only in suggest mode with models.policy.test on, two models a
// read, one at a time, only for a provider with room under its cap, and it stops a provider that answers with a limit; a pass tells
// the policy's card; the human's own run (model-test-run) and `shepherdr models test` refuse what they must. Every test is run by a
// fake runner in place of a model's CLI: runModelTest is never called, and no model is asked anything.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { EXERCISE_VERSION, type ModelTest, type TestResult } from '../server/live/model-test.ts'
import type { Model } from '../server/live/models.ts'
import type { Harness } from '../server/live/restart.ts'
import { type ModelTestsView, POLICY_KEY, POLICY_TEST_KEY } from '../shared/model-policy.ts'
import { tmp } from './tmp.ts'

const home = tmp('model-tests-source')
process.env.SHEPHERDR_HOME = home
process.env.HERDR_SOCKET_PATH = join(home, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN

const { LiveSource } = await import('../server/live/source.ts')
const { DemoWorld } = await import('../server/demo/world.ts')
const { ModelCatalog } = await import('../server/live/model-catalog.ts')
const { ModelTests } = await import('../server/live/model-tests.ts')
const { placeId } = await import('../server/live/places.ts')

const src = new LiveSource()
const realRunner = src.testRunner
const realRuns = src.engine.runs
afterAll(() => {
  src.testRunner = realRunner
  src.engine.runs = realRuns
  src.stop()
})

const DAY = 86_400_000
const NOW = Date.parse('2026-12-05T12:00:00Z')
const FREE = { cost: { input: 0, output: 0 } }
const DEFAULT_ADMIT = 'opencode.opencode/*, opencode.opencode-go/*, pi.commandcode/*, pi.openrouter/*'
const NOT_TESTED = `Tests are for the models models.policy.admit names (${DEFAULT_ADMIT}): a Claude Code, an Antigravity or a local model is not tested.`
const TEST_MESSAGE = "A model test is the human's to start: tell the human which model and why."
const BUSY = 'A test is running: try again in a moment.'

const m = (id: string, meta?: Model['meta']): Model => ({ id, label: id, efforts: [], ...(meta ? { meta } : {}) })
/** a fake read: the list each CLI is given, and nothing (a failed read) for a CLI that is not */
const reading = (lists: Partial<Record<string, Model[]>>) => async (kind: string) => {
  const models = lists[kind]
  return models ? { models, efforts: [] as string[] } : undefined
}
/** a test's result as model-test.ts returns it, on the exercise in use */
const RESULT = (result: TestResult, why = '13 of 13 cases', ms = 20_000): ModelTest => ({ result, why, ms, exercise: EXERCISE_VERSION })
/** a stored record, as the store keeps it */
const rec = (result: TestResult, at: number, over: Partial<{ why: string; ms: number; tries: number }> = {}) => ({
  at,
  result,
  why: 'why',
  ms: 20_000,
  exercise: EXERCISE_VERSION,
  tries: 1,
  ...over,
})
/** a fake runner: the result each model id gets (a pass by default), and the model ids it was asked for, in order */
function fake(results: Record<string, ModelTest | 'throw'> = {}) {
  const asked: string[] = []
  const run = async (h: Harness): Promise<ModelTest> => {
    asked.push(h.model ?? '')
    const r = results[h.model ?? '']
    if (r === 'throw') throw new Error('boom')
    return r ?? RESULT('pass')
  }
  return { run, asked }
}
/** the cards the policy posted to the home chat */
const policyCards = () =>
  src.chats
    .log(placeId.home())
    .posted.filter((p) => p.id.startsWith('model-policy:'))
    .map((p) => p.card?.text ?? '')
const setRuns = (keys: string[]) => {
  src.engine.runs = () => keys.map((key) => ({ key, space: '~', role: 'task' as const }))
}

beforeEach(() => {
  // a fresh start for each test: suggest mode and the queue on, no results, no catalog, no caps, and a runner that passes
  src.tests = new ModelTests(true)
  src.catalog = new ModelCatalog(true)
  src.testRunner = async () => RESULT('pass')
  src.engine.runs = realRuns
  expect(src.settings.set(POLICY_KEY, 'suggest', 'all').ok).toBe(true)
  expect(src.settings.set(POLICY_TEST_KEY, 'on', 'all').ok).toBe(true)
  expect(src.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
})

describe('the queue runs only in suggest mode, with models.policy.test on', () => {
  test('nothing is tested while the policy is off', async () => {
    expect(src.settings.set(POLICY_KEY, 'off', 'all').ok).toBe(true)
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/x1-free', FREE)] }))
    const f = fake()
    expect(await src.testModels(NOW, f.run)).toEqual([])
    expect(f.asked).toEqual([])
  })

  test('nothing is tested while models.policy.test is off, though the policy is in suggest mode', async () => {
    expect(src.settings.set(POLICY_TEST_KEY, 'off', 'all').ok).toBe(true)
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/x2-free', FREE)] }))
    const f = fake()
    expect(await src.testModels(NOW, f.run)).toEqual([])
    expect(f.asked).toEqual([])
    expect(src.tests.get('opencode.opencode/x2-free')).toBeUndefined()
  })

  test('the queue runs two models a read, in the queue’s order, and the next read takes the rest', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/q3-free', FREE), m('opencode/q1-free', FREE), m('opencode/q2-free', FREE)] }))
    const f = fake()
    const first = await src.testModels(NOW, f.run)
    expect(f.asked).toEqual(['opencode/q1-free', 'opencode/q2-free'])
    expect(first.map((d) => d.key)).toEqual(['opencode.opencode/q1-free', 'opencode.opencode/q2-free'])
    const second = await src.testModels(NOW, f.run)
    expect(f.asked).toEqual(['opencode/q1-free', 'opencode/q2-free', 'opencode/q3-free'])
    expect(second.map((d) => d.key)).toEqual(['opencode.opencode/q3-free'])
  })

  test('a model that is not due is not run: a pass waits for its own tasks, a fail for seven days', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/d1-free', FREE), m('opencode/d2-free', FREE), m('opencode/d3-free', FREE)] }))
    src.tests.seed('opencode.opencode/d1-free', rec('pass', NOW - 100 * DAY))
    src.tests.seed('opencode.opencode/d2-free', rec('fail', NOW - DAY))
    const f = fake()
    expect((await src.testModels(NOW, f.run)).map((d) => d.key)).toEqual(['opencode.opencode/d3-free'])
    expect(f.asked).toEqual(['opencode/d3-free'])
  })

  test('a provider at its cap is skipped and stays due, and the next provider’s model runs', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/e1-free', FREE)] }))
    await src.refreshCatalog(NOW - DAY, reading({ pi: [m('openrouter/e2-free', FREE)] }))
    expect(src.settings.set('models.maxAtOnce', 'pi.openrouter=1', 'all').ok).toBe(true)
    setRuns(['pi.openrouter/e9-free'])
    const f = fake()
    // the openrouter model is the newest, so it is first in the queue, and the cap keeps it out
    expect(src.policy.testCandidates(NOW).map((x) => x.key)).toEqual(['pi.openrouter/e2-free', 'opencode.opencode/e1-free'])
    expect((await src.testModels(NOW, f.run)).map((d) => d.key)).toEqual(['opencode.opencode/e1-free'])
    expect(f.asked).toEqual(['opencode/e1-free'])
    expect(src.tests.get('pi.openrouter/e2-free')).toBeUndefined()
  })

  test('a provider blocked by a cap of 0 never has room, and a provider with no cap entry always has', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/b1-free', FREE)] }))
    await src.refreshCatalog(NOW - DAY, reading({ pi: [m('openrouter/b2-free', FREE)] }))
    expect(src.settings.set('models.maxAtOnce', 'pi.openrouter=0', 'all').ok).toBe(true)
    let f = fake()
    expect((await src.testModels(NOW, f.run)).map((d) => d.key)).toEqual(['opencode.opencode/b1-free'])
    expect(src.settings.set('models.maxAtOnce', 'off', 'all').ok).toBe(true)
    // the first read tested b1 (a pass is not due again): a fresh store asks the same two models as before
    src.tests = new ModelTests(true)
    f = fake()
    expect((await src.testModels(NOW, f.run)).map((d) => d.key)).toEqual(['pi.openrouter/b2-free', 'opencode.opencode/b1-free'])
  })

  test('a run that ends with a provider limit stops that provider for the read, and another provider’s model still runs', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/g3-free', FREE)] }))
    await src.refreshCatalog(NOW - DAY, reading({ pi: [m('openrouter/g1-free', FREE), m('openrouter/g2-free', FREE)] }))
    const f = fake({ 'openrouter/g1-free': RESULT('no-answer', 'Out of allowance until 12:00', 0) })
    expect((await src.testModels(NOW, f.run)).map((d) => d.key)).toEqual(['pi.openrouter/g1-free', 'opencode.opencode/g3-free'])
    expect(f.asked).toEqual(['openrouter/g1-free', 'opencode/g3-free'])
    expect(src.tests.get('pi.openrouter/g1-free')).toMatchObject({ result: 'no-answer', why: 'Out of allowance until 12:00' })
    expect(src.tests.get('pi.openrouter/g2-free')).toBeUndefined()
  })

  test('a no answer that is not a limit does not stop its provider: the next model of it is tested', async () => {
    await src.refreshCatalog(NOW - DAY, reading({ pi: [m('openrouter/h1-free', FREE), m('openrouter/h2-free', FREE)] }))
    const f = fake({ 'openrouter/h1-free': RESULT('no-answer', 'timed out', 0) })
    expect((await src.testModels(NOW, f.run)).map((d) => d.key)).toEqual(['pi.openrouter/h1-free', 'pi.openrouter/h2-free'])
    expect(f.asked).toEqual(['openrouter/h1-free', 'openrouter/h2-free'])
  })

  test('each result is kept under its key, counted as one more try', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/i1-free', FREE), m('opencode/i2-free', FREE)] }))
    const f = fake({ 'opencode/i1-free': RESULT('pass'), 'opencode/i2-free': RESULT('fail', '1 of 13 cases; first: slugify("a") gave "b", not "c"') })
    await src.testModels(NOW, f.run)
    expect(src.tests.get('opencode.opencode/i1-free')).toMatchObject({ result: 'pass', why: '13 of 13 cases', tries: 1, exercise: EXERCISE_VERSION })
    expect(src.tests.get('opencode.opencode/i2-free')).toMatchObject({ result: 'fail', tries: 1 })
  })

  test('a pass tells the card of the proposal it makes possible, and a fail posts none', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/j1-free', FREE), m('opencode/j2-free', FREE)] }))
    const before = policyCards().length
    const f = fake({ 'opencode/j2-free': RESULT('fail', '1 of 13 cases') })
    await src.testModels(NOW, f.run)
    const news = policyCards().slice(before)
    expect(news).toHaveLength(1)
    expect(news[0]).toContain('Try opencode/j1-free, a free model')
    expect(news[0]).not.toContain('j2-free')
  })

  test('a runner that throws is a no answer for that model, and the queue goes on', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/l1-free', FREE), m('opencode/l2-free', FREE)] }))
    const f = fake({ 'opencode/l1-free': 'throw' })
    await src.testModels(NOW, f.run)
    expect(f.asked).toEqual(['opencode/l1-free', 'opencode/l2-free'])
    expect(src.tests.get('opencode.opencode/l1-free')).toMatchObject({ result: 'no-answer', why: 'the test threw: boom' })
    expect(src.tests.get('opencode.opencode/l2-free')).toMatchObject({ result: 'pass' })
  })

  test('two calls started together run the queue once: the second one returns nothing', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/k1-free', FREE), m('opencode/k2-free', FREE)] }))
    const f = fake()
    const [x, y] = await Promise.all([src.testModels(NOW, f.run), src.testModels(NOW, f.run)])
    expect(f.asked).toEqual(['opencode/k1-free', 'opencode/k2-free'])
    expect([x.length, y.length].sort()).toEqual([0, 2])
  })
})

describe('the human’s run and the view on the source', () => {
  test('model-tests answers the view: the queue waiting, nothing running, and the model under test while one runs', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/o1-free', FREE), m('opencode/o2-free', FREE)] }))
    const waiting = (await src.act({ type: 'model-tests' })) as ModelTestsView
    expect(waiting).toMatchObject({ on: true, counts: { waiting: 2, passed: 0, failed: 0 } })
    expect(waiting).not.toHaveProperty('running')
    expect(waiting.rows.map((r) => [r.key, r.state])).toEqual([
      ['opencode.opencode/o1-free', 'waiting'],
      ['opencode.opencode/o2-free', 'waiting'],
    ])
    let during: ModelTestsView | undefined
    src.testRunner = async () => {
      during = (await src.act({ type: 'model-tests' })) as ModelTestsView
      return RESULT('pass')
    }
    await src.act({ type: 'model-test-run', key: 'opencode.opencode/o1-free' })
    expect(during?.running).toBe('opencode.opencode/o1-free')
    expect(((await src.act({ type: 'model-tests' })) as ModelTestsView).running).toBeUndefined()
  })

  test('model-test-run answers the record it kept, and ignores due: a passed model is tested again', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/p1-free', FREE)] }))
    src.tests.seed('opencode.opencode/p1-free', rec('pass', NOW - DAY))
    const f = fake()
    src.testRunner = f.run
    expect(await src.act({ type: 'model-test-run', key: 'opencode.opencode/p1-free' })).toMatchObject({
      ok: true,
      key: 'opencode.opencode/p1-free',
      record: { result: 'pass', tries: 2 },
    })
    expect(f.asked).toEqual(['opencode/p1-free'])
  })

  test('model-test-run ignores the provider’s room: a blocked provider is tested by the human', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/q9-free', FREE)] }))
    expect(src.settings.set('models.maxAtOnce', 'opencode.opencode=0', 'all').ok).toBe(true)
    expect(await src.act({ type: 'model-test-run', key: 'opencode.opencode/q9-free' })).toMatchObject({ ok: true, record: { result: 'pass' } })
  })

  test('model-test-run posts the card of a pass, as the queue does', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/s1-free', FREE)] }))
    const before = policyCards().length
    await src.act({ type: 'model-test-run', key: 'opencode.opencode/s1-free' })
    expect(
      policyCards()
        .slice(before)
        .some((t) => t.includes('Try opencode/s1-free, a free model')),
    ).toBe(true)
  })

  test('model-test-run is refused with the reasons: an unknown key, a Claude Code, an Antigravity and a local model, and a test already running', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/u1-free', FREE)], claude: [m('claude-opus-5-5')], agy: [m('gemini-3.8-flash')], pi: [m('spark/qwen3.8-flash')] }))
    const refused = (key: string) => src.act({ type: 'model-test-run', key })
    expect(await refused('opencode.opencode/none')).toEqual({ ok: false, error: 'No such model in the catalog: shepherdr models catalog lists them.' })
    expect(await refused('claude/claude-opus-5-5')).toEqual({ ok: false, error: NOT_TESTED })
    expect(await refused('agy/gemini-3.8-flash')).toEqual({ ok: false, error: NOT_TESTED })
    expect(await refused('pi.spark/qwen3.8-flash')).toEqual({ ok: false, error: NOT_TESTED })
    let release = (): void => undefined
    const gate = new Promise<void>((r) => {
      release = r
    })
    const queue = src.testModels(NOW, async () => {
      await gate
      return RESULT('pass')
    })
    expect(await refused('opencode.opencode/u1-free')).toEqual({ ok: false, error: BUSY })
    release()
    await queue
  })
})

describe('shepherdr models test, on the command line', () => {
  const cli = (args: string[], ctx: { chat?: string } = {}) => src.cli(['models', 'test', ...args], ctx)

  test('with no model, the view in words: on or off, the counts, and each model', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/t1-free', FREE), m('opencode/t2-free', FREE)] }))
    const out = await src.cli(['models', 'test'], {})
    expect(out.code).toBe(0)
    const lines = out.out.split('\n')
    expect(lines[0]).toBe('Model tests: on.')
    expect(lines[1]).toBe('2 waiting, 0 passed, 0 failed.')
    expect(lines).toContain('opencode.opencode/t1-free: waiting')
  })

  test('--json is the whole view', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/t3-free', FREE)] }))
    const json = JSON.parse((await src.cli(['models', 'test', '--json'], {})).out) as ModelTestsView
    expect(json).toMatchObject({ on: true, counts: { waiting: 1, passed: 0, failed: 0 } })
    expect(json.rows.map((r) => r.key)).toEqual(['opencode.opencode/t3-free'])
  })

  test('with a model, its test runs now and prints its result in one line', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/v1-free', FREE)] }))
    src.testRunner = async () => RESULT('pass', '13 of 13 cases', 20_000)
    expect(await cli(['opencode.opencode/v1-free'])).toEqual({ out: 'opencode.opencode/v1-free: passed in 20 s: 13 of 13 cases\n', code: 0 })
    expect(src.tests.get('opencode.opencode/v1-free')).toMatchObject({ result: 'pass' })
  })

  test("a chat is refused the test, with the human's sentence, and it still reads the view", async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ opencode: [m('opencode/w1-free', FREE)] }))
    expect(await cli(['opencode.opencode/w1-free'], { chat: placeId.home() })).toEqual({ out: `${TEST_MESSAGE}\n`, code: 1 })
    expect(src.tests.get('opencode.opencode/w1-free')).toBeUndefined()
    expect(await cli([], { chat: placeId.home() })).toMatchObject({ code: 0 })
  })

  test('a refusal of model-test-run is the command’s error, on one line', async () => {
    await src.refreshCatalog(NOW - 2 * DAY, reading({ claude: [m('claude-opus-5-5')] }))
    expect(await cli(['claude/claude-opus-5-5'])).toEqual({ out: `${NOT_TESTED}\n`, code: 1 })
  })
})

describe("the demo's model tests", () => {
  test('model-tests lists its two seeded passes, with the queue off', async () => {
    const demo = new DemoWorld()
    const view = (await demo.act({ type: 'model-tests' })) as ModelTestsView
    expect(view).toMatchObject({ on: false, counts: { waiting: 0, passed: 2, failed: 0 } })
    expect(view.rows.map((r) => [r.key, r.state]).sort()).toEqual([
      ['opencode.opencode/demo-nova-free', 'passed'],
      ['opencode.opencode/minimax-m3.1-flash-free', 'passed'],
    ])
  })

  test('model-test-run is refused: the demo never tests a model', async () => {
    const demo = new DemoWorld()
    expect(await demo.act({ type: 'model-test-run', key: 'opencode.opencode/demo-nova-free' })).toEqual({ ok: false, error: 'The demo never tests a model.' })
  })
})
