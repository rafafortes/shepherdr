// The model test results (server/live/model-tests.ts): one record per model key, lower-cased; the tries count every test of the
// model; each due rule at its boundary on a fixed clock; the records of models untouched for 90 days dropped on a write; the file
// round trip in a folder; and a memory store that writes nothing.
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { EXERCISE_VERSION, type ModelTest } from '../server/live/model-test.ts'
import { limitWhy, ModelTests, testedWords, testsView, testsWords, type TestRecord } from '../server/live/model-tests.ts'
import { tmp } from './tmp.ts'

const DAY = 86_400_000
const HOUR = 3_600_000
const NOW = Date.parse('2026-12-05T12:00:00Z')
const KEY = 'opencode.opencode/minimax-free'

/** a test's result as model-test.ts returns it, on the exercise in use */
const result = (r: ModelTest['result'], why = 'why', ms = 20_000, exercise = EXERCISE_VERSION): ModelTest => ({ result: r, why, ms, exercise })

/** a stored record, as the store keeps it, for a result at a moment */
const rec = (r: TestRecord['result'], at: number, over: Partial<TestRecord> = {}): TestRecord => ({ at, result: r, why: 'why', ms: 20_000, exercise: EXERCISE_VERSION, tries: 1, ...over })

describe('record, get and all: one record per model key, lower-cased', () => {
  test('the key is read in any case, and the record keeps what the test said and when', () => {
    const store = new ModelTests(true)
    expect(store.get(KEY)).toBeUndefined()
    const made = store.record('Opencode.Opencode/MiniMax-Free', result('pass', '13 of 13 cases', 21_000), NOW)
    expect(made).toEqual({ at: NOW, result: 'pass', why: '13 of 13 cases', ms: 21_000, exercise: EXERCISE_VERSION, tries: 1 })
    expect(store.get(KEY)).toEqual(made)
    expect(store.all()).toEqual({ [KEY]: made })
  })

  test('tries counts every test of the model, and a new result replaces the one before it', () => {
    const store = new ModelTests(true)
    store.record(KEY, result('no-answer', 'timed out'), NOW)
    store.record(KEY, result('fail', 'the check ran out of time (10 s)'), NOW + DAY)
    expect(store.get(KEY)).toMatchObject({ at: NOW + DAY, result: 'fail', why: 'the check ran out of time (10 s)', tries: 2 })
  })

  test('all is a copy: a change to it does not change the store', () => {
    const store = new ModelTests(true)
    store.record(KEY, result('pass'), NOW)
    delete store.all()[KEY]
    expect(store.get(KEY)?.result).toBe('pass')
  })
})

describe('due: when a model is worth testing again', () => {
  test('a model never tested is due', () => {
    expect(new ModelTests(true).due(KEY, NOW)).toBe(true)
  })

  test('a pass is never due: its own tasks judge it from there', () => {
    const store = new ModelTests(true)
    store.seed(KEY, rec('pass', NOW - 1000 * DAY))
    expect(store.due(KEY, NOW)).toBe(false)
  })

  test('a no-answer is due after one hour, not before', () => {
    const store = new ModelTests(true)
    store.seed(KEY, rec('no-answer', NOW))
    expect(store.due(KEY, NOW + HOUR - 1)).toBe(false)
    expect(store.due(KEY, NOW + HOUR)).toBe(true)
  })

  test('an unavailable model is due after one day, not before', () => {
    const store = new ModelTests(true)
    store.seed(KEY, rec('unavailable', NOW))
    expect(store.due(KEY, NOW + DAY - 1)).toBe(false)
    expect(store.due(KEY, NOW + DAY)).toBe(true)
  })

  test('a fail is due after seven days, not before', () => {
    const store = new ModelTests(true)
    store.seed(KEY, rec('fail', NOW))
    expect(store.due(KEY, NOW + 7 * DAY - 1)).toBe(false)
    expect(store.due(KEY, NOW + 7 * DAY)).toBe(true)
  })

  test('a fail on an older exercise is due at once, whatever its age', () => {
    const store = new ModelTests(true)
    store.seed(KEY, rec('fail', NOW, { exercise: EXERCISE_VERSION - 1 }))
    expect(store.due(KEY, NOW)).toBe(true)
  })

  test('an older exercise changes nothing for a no-answer: it is not a verdict on the exercise', () => {
    const store = new ModelTests(true)
    store.seed(KEY, rec('no-answer', NOW, { exercise: EXERCISE_VERSION - 1 }))
    expect(store.due(KEY, NOW)).toBe(false)
  })

  test('the key is read the same way for due as for get', () => {
    const store = new ModelTests(true)
    store.record(KEY.toUpperCase(), result('fail'), NOW)
    expect(store.due(KEY, NOW + DAY)).toBe(false)
    expect(store.due(KEY.toUpperCase(), NOW + 7 * DAY)).toBe(true)
  })
})

describe('the records of models untouched for 90 days are dropped on a write', () => {
  test('a model untouched for 90 days or more goes on the next write; one touched within 89 days stays', () => {
    const store = new ModelTests(true)
    store.seed('old-free', rec('fail', NOW - 90 * DAY))
    store.seed('recent-free', rec('pass', NOW - 89 * DAY))
    store.record('new-free', result('pass'), NOW)
    expect(Object.keys(store.all()).sort()).toEqual(['new-free', 'recent-free'])
    expect(store.get('old-free')).toBeUndefined()
  })

  test('a model dropped for its age starts its tries from one when it is tested again', () => {
    const store = new ModelTests(true)
    store.record(KEY, result('no-answer'), NOW - 100 * DAY)
    store.record('other-free', result('pass'), NOW)
    expect(store.get(KEY)).toBeUndefined()
    expect(store.record(KEY, result('no-answer'), NOW).tries).toBe(1)
  })
})

describe("the file in Shepherdr's home: a folder round trip", () => {
  test('a record kept in model-tests.json is read back by another store, with its tries', () => {
    const dir = tmp('model-tests')
    const first = new ModelTests(false, dir)
    const made = first.record(KEY, result('fail', 'the check ran out of time (10 s)', 9_000), NOW)
    expect(existsSync(join(dir, 'model-tests.json'))).toBe(true)
    const second = new ModelTests(false, dir)
    expect(second.get(KEY)).toEqual(made)
    expect(second.record(KEY, result('pass'), NOW + DAY).tries).toBe(2)
    expect(new ModelTests(false, dir).all()[KEY]).toMatchObject({ result: 'pass', tries: 2 })
  })

  test('a memory store writes nothing, and reads nothing from the file a folder holds', () => {
    const dir = tmp('model-tests-memory')
    new ModelTests(false, dir).record(KEY, result('pass'), NOW)
    const memory = new ModelTests(true)
    expect(memory.all()).toEqual({})
    memory.record('other-free', result('fail'), NOW)
    memory.seed('third-free', rec('pass', NOW))
    expect(memory.get('third-free')?.result).toBe('pass')
    expect(new ModelTests(false, dir).get('other-free')).toBeUndefined()
    expect(existsSync(join(dir, 'model-tests.json'))).toBe(true)
  })
})

const LABEL = (key: string) => `label of ${key}`

describe('testsView: one row for each model, the newest result first, then the queue waiting', () => {
  test('the models with a record come newest first, then the queue’s models never tested, in the queue’s order', () => {
    const records = {
      'opencode.opencode/a': rec('pass', NOW - DAY),
      'opencode.opencode/b': rec('fail', NOW - 3 * DAY),
      'opencode.opencode/c': rec('no-answer', NOW, { ms: 4_000, why: 'timed out', tries: 2 }),
    }
    const view = testsView({ on: true, queue: ['opencode.opencode/w1', 'opencode.opencode/a', 'opencode.opencode/w2', 'opencode.opencode/b'], records, label: LABEL, at: NOW })
    expect(view.rows.map((r) => [r.key, r.state])).toEqual([
      ['opencode.opencode/c', 'no-answer'],
      ['opencode.opencode/a', 'passed'],
      ['opencode.opencode/b', 'failed'],
      ['opencode.opencode/w1', 'waiting'],
      ['opencode.opencode/w2', 'waiting'],
    ])
    expect(view.rows[0]).toEqual({ key: 'opencode.opencode/c', label: LABEL('opencode.opencode/c'), state: 'no-answer', at: NOW, ms: 4_000, why: 'timed out', tries: 2 })
    expect(view.rows[3]).toEqual({ key: 'opencode.opencode/w1', label: LABEL('opencode.opencode/w1'), state: 'waiting' })
    expect(view.on).toBe(true)
    expect(view).not.toHaveProperty('running')
    expect(view.at).toBe(NOW)
  })

  test('the counts: waiting is what is still to test (never tested, no answer, unavailable), passed and failed the rest', () => {
    const records = {
      'opencode.opencode/p': rec('pass', NOW),
      'opencode.opencode/f': rec('fail', NOW),
      'opencode.opencode/u': rec('unavailable', NOW),
    }
    const view = testsView({ on: false, queue: ['opencode.opencode/w'], records, label: LABEL, at: NOW })
    expect(view.counts).toEqual({ waiting: 2, passed: 1, failed: 1 })
  })

  test('the running model is named in the view, and a record is matched to the queue in any case', () => {
    const view = testsView({ on: true, running: 'opencode.opencode/w', queue: ['Opencode.Opencode/A'], records: { 'opencode.opencode/a': rec('pass', NOW) }, label: LABEL, at: NOW })
    expect(view.running).toBe('opencode.opencode/w')
    expect(view.rows.map((r) => r.state)).toEqual(['passed'])
    expect(testsView({ on: false, queue: [], records: {}, label: LABEL, at: NOW })).toEqual({ on: false, rows: [], counts: { waiting: 0, passed: 0, failed: 0 }, at: NOW })
  })
})

describe('testsWords: the view in the words of shepherdr models test', () => {
  const BOTH = { 'opencode.opencode/p': rec('pass', NOW, { ms: 21_300, why: '13 of 13 cases' }) }

  test('the first line says whether the queue runs, and the counts line follows it', () => {
    const on = testsWords(testsView({ on: true, queue: [], records: BOTH, label: LABEL, at: NOW }), 'UTC').split('\n')
    expect(on[0]).toBe('Model tests: on.')
    expect(on[1]).toBe('0 waiting, 1 passed, 0 failed.')
    const off = testsWords(testsView({ on: false, queue: [], records: BOTH, label: LABEL, at: NOW }), 'UTC').split('\n')
    expect(off[0]).toBe('Model tests: off (a test runs only when you ask: shepherdr models test <model>).')
  })

  test('no model tested says so after the counts; the model under test is named', () => {
    expect(testsWords(testsView({ on: false, queue: [], records: {}, label: LABEL, at: NOW }), 'UTC')).toBe(
      'Model tests: off (a test runs only when you ask: shepherdr models test <model>).\n0 waiting, 0 passed, 0 failed.\nNo model was tested yet.',
    )
    const running = testsWords(testsView({ on: true, running: 'opencode.opencode/w', queue: [], records: {}, label: LABEL, at: NOW }), 'UTC')
    expect(running.split('\n')[2]).toBe('Testing now: opencode.opencode/w.')
  })

  test('each state in words, with its day, its seconds and why; a model never tested is one line with its state', () => {
    const records = {
      'opencode.opencode/p': rec('pass', NOW, { ms: 21_300, why: '13 of 13 cases' }),
      'opencode.opencode/f': rec('fail', NOW - DAY, { ms: 9_000, why: 'slugify("x") gave "y", not "x"' }),
      'opencode.opencode/u': rec('unavailable', NOW - 2 * DAY, { ms: 500, why: 'Model not available' }),
      'opencode.opencode/n': rec('no-answer', NOW - 3 * DAY, { ms: 180_000, why: 'Out of allowance until 12:00' }),
    }
    const out = testsWords(testsView({ on: true, running: 'opencode.opencode/w', queue: ['opencode.opencode/w'], records, label: LABEL, at: NOW }), 'UTC')
    expect(out.split('\n')).toEqual([
      'Model tests: on.',
      '3 waiting, 1 passed, 1 failed.',
      'Testing now: opencode.opencode/w.',
      'opencode.opencode/p: passed 2026-12-05 in 21.3 s: 13 of 13 cases',
      'opencode.opencode/f: failed 2026-12-04 in 9 s: slugify("x") gave "y", not "x"',
      'opencode.opencode/u: unavailable 2026-12-03 in 0.5 s: Model not available',
      'opencode.opencode/n: no answer 2026-12-02 in 180 s: Out of allowance until 12:00',
      'opencode.opencode/w: waiting',
    ])
  })

  test('the days are the settings zone', () => {
    const late = { 'opencode.opencode/p': rec('pass', Date.parse('2026-12-02T01:00:00Z')) }
    const view = testsView({ on: true, queue: [], records: late, label: LABEL, at: NOW })
    expect(testsWords(view, 'America/Sao_Paulo')).toContain('passed 2026-12-01 ')
    expect(testsWords(view, 'UTC')).toContain('passed 2026-12-02 ')
  })
})

describe('testedWords and limitWhy', () => {
  test('a test the human ran, in one line: its state in words, its seconds and why', () => {
    expect(testedWords('opencode.opencode/a', rec('pass', NOW, { ms: 20_000, why: '13 of 13 cases' }))).toBe('opencode.opencode/a: passed in 20 s: 13 of 13 cases')
    expect(testedWords('k', rec('fail', NOW, { ms: 9_000, why: 'no' }))).toBe('k: failed in 9 s: no')
    expect(testedWords('k', rec('unavailable', NOW, { ms: 1_000, why: 'gone' }))).toBe('k: unavailable in 1 s: gone')
    expect(testedWords('k', rec('no-answer', NOW, { ms: 4_000, why: 'timed out' }))).toBe('k: no answer in 4 s: timed out')
  })

  test('a provider limit is one of the three plan or rate words, with its reset time; any other no answer is not', () => {
    expect(limitWhy('Out of allowance until 12:00')).toBe(true)
    expect(limitWhy('Out of credit')).toBe(true)
    expect(limitWhy('Rate limited')).toBe(true)
    expect(limitWhy('timed out')).toBe(false)
    expect(limitWhy('the test threw: boom')).toBe(false)
  })
})
