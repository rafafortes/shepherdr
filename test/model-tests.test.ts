// The model test results (server/live/model-tests.ts): one record per model key, lower-cased; the tries count every test of the
// model; each due rule at its boundary on a fixed clock; the records of models untouched for 90 days dropped on a write; the file
// round trip in a folder; and a memory store that writes nothing.
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { EXERCISE_VERSION, type ModelTest } from '../server/live/model-test.ts'
import { ModelTests, type TestRecord } from '../server/live/model-tests.ts'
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
