// The results of the model tests (model-test.ts), one record per model key, kept in model-tests.json in Shepherdr's home: what a
// model passed or failed, when, and how many times it was tested. The policy reads them as its gate (model-policy.ts): a passed
// model is offered, a failed one is not, and due says when a model is worth testing again. Nothing here runs a test; the caller
// records the results of the tests it ran.
import type { ModelTestRow, ModelTestsView, ModelTestState, PolicyTestCounts } from '../../shared/model-policy.ts'
import { home, readJson, writeJson } from '../store.ts'
import { EXERCISE_VERSION, type ModelTest, type TestResult } from './model-test.ts'
import { dayOf } from './usage-ledger.ts'

const HOUR = 3_600_000
const DAY = 86_400_000
/** a record of a model untouched this long is dropped on the next write: a model that left every list is not kept for ever */
const KEEP_DAYS = 90
/** how long a model that did not answer, or whose provider said it is not there, waits before it is tested again. A pass waits for
 *  its own tasks instead, and a fail waits a week (or at once, when its exercise is old: see due) */
const RETRY: Record<Exclude<TestResult, 'pass'>, number> = { 'no-answer': HOUR, unavailable: DAY, fail: 7 * DAY }
/** how many models the queue tests in one call: each is a CLI run of up to three minutes, so one read of the catalog tests two at most and
 *  the rest wait for the next read */
export const TESTS_PER_TICK = 2

/** one model's last test: when it ran, what it found, its time, the exercise it ran on, and how many tests the model has had */
export interface TestRecord {
  at: number
  result: TestResult
  why: string
  ms: number
  exercise: number
  tries: number
}

/** the test records, by lower-case model key. A memory store (the demo's, a test's) writes nothing */
export class ModelTests {
  private f: Record<string, TestRecord>
  private dir: string | null

  constructor(memory = false, dir?: string) {
    this.dir = memory ? null : (dir ?? home())
    this.f = this.dir ? readJson<Record<string, TestRecord>>('model-tests.json', {}, this.dir) : {}
  }

  /** the last record of a model, if it was ever tested */
  get(key: string): TestRecord | undefined {
    return this.f[key.toLowerCase()]
  }

  /** every record, by key: a copy, so a caller cannot change the store */
  all(): Record<string, TestRecord> {
    return { ...this.f }
  }

  /** keeps the result of one test of a model, counting it as one more test of that model, and drops the records of models
   *  untouched for KEEP_DAYS */
  record(key: string, t: ModelTest, now: number): TestRecord {
    const k = key.toLowerCase()
    const rec: TestRecord = { at: now, result: t.result, why: t.why, ms: t.ms, exercise: t.exercise, tries: (this.f[k]?.tries ?? 0) + 1 }
    this.f[k] = rec
    this.f = Object.fromEntries(Object.entries(this.f).filter(([, r]) => now - r.at < KEEP_DAYS * DAY))
    if (this.dir) writeJson('model-tests.json', this.f, this.dir)
    return rec
  }

  /** whether a model is worth testing now: never tested, or its last result has waited long enough. A pass is never due (its
   *  own tasks judge it from there), and a fail is due at once when its exercise is older than the one now in use */
  due(key: string, now: number): boolean {
    const rec = this.get(key)
    if (!rec) return true
    if (rec.result === 'pass') return false
    if (rec.result === 'fail' && rec.exercise < EXERCISE_VERSION) return true
    return now - rec.at >= RETRY[rec.result]
  }

  /** puts a record in as it is, with no write: the demo and the tests set their results this way */
  seed(key: string, rec: TestRecord): void {
    this.f[key.toLowerCase()] = rec
  }
}

/** what the tests' view and the command say when the human asks for a test the server cannot start */
export const TESTS_ON_MAIN = 'Model tests run on the main machine.'
export const TEST_BUSY = 'A test is running: try again in a moment.'
export const NO_SUCH_MODEL = 'No such model in the catalog: shepherdr models catalog lists them.'
/** what the demo answers to a test: it never runs a model */
export const DEMO_NO_TEST = 'The demo never tests a model.'
export const TEST_HUMAN = "A model test is the human's to start: tell the human which model and why."

/** a test that ended with a limit of the provider's plan or rate: the queue stops that provider for the call, since another model of
 *  it would only spend the same limit */
export const limitWhy = (why: string): boolean => /^(Out of allowance|Out of credit|Rate limited)/.test(why)

/** the state of a test's result, in the tests' rows: pass is passed, fail is failed, the others keep their names */
const STATE: Record<TestResult, ModelTestState> = { pass: 'passed', fail: 'failed', unavailable: 'unavailable', 'no-answer': 'no-answer' }

/** the state in words: `no-answer` reads as the words the catalog's column and the command use */
const STATE_WORDS: Record<ModelTestState, string> = { waiting: 'waiting', passed: 'passed', failed: 'failed', unavailable: 'unavailable', 'no-answer': 'no answer' }

/** a duration in seconds, to one decimal: 21000 ms is "21", 21300 is "21.3" */
const secondsWords = (ms: number): string => String(Math.round(ms / 100) / 10)

/**
 * The tests' view: one row for each model with a record (the newest result first, then by key), and then the queue's models that were never
 * tested, in the queue's order. The counts say what is still to test (never tested, or last no answer or unavailable: the policy's own
 * `waiting`), what passed and what failed. Pure: the caller gives the queue's keys, the records and the labels.
 */
export function testsView(o: { on: boolean; running?: string; queue: string[]; records: Record<string, TestRecord>; label: (key: string) => string; at: number }): ModelTestsView {
  const tested = Object.entries(o.records).sort(([ka, a], [kb, b]) => b.at - a.at || (ka < kb ? -1 : ka > kb ? 1 : 0))
  const rows: ModelTestRow[] = tested.map(([key, r]) => ({ key, label: o.label(key), state: STATE[r.result], at: r.at, ms: r.ms, why: r.why, tries: r.tries }))
  for (const key of o.queue) if (!Object.hasOwn(o.records, key.toLowerCase())) rows.push({ key, label: o.label(key), state: 'waiting' })
  const count = (...states: ModelTestState[]) => rows.filter((r) => states.includes(r.state)).length
  const counts: PolicyTestCounts = { waiting: count('waiting', 'no-answer', 'unavailable'), passed: count('passed'), failed: count('failed') }
  return { on: o.on, ...(o.running ? { running: o.running } : {}), rows, counts, at: o.at }
}

/** one row in words: its key, its state, the day and the seconds of its test when it has them, and why */
function rowWords(r: ModelTestRow, zone: string): string {
  const parts = [STATE_WORDS[r.state]]
  if (r.at !== undefined) parts.push(dayOf(r.at, zone))
  if (r.ms !== undefined) parts.push(`in ${secondsWords(r.ms)} s`)
  const line = `${r.key}: ${parts.join(' ')}`
  return r.why ? `${line}: ${r.why}` : line
}

/** the view in the words of `shepherdr models test`: whether the queue runs, the counts, the model under test now, and one line for each
 *  model; no model tested yet says so in a sentence */
export function testsWords(view: ModelTestsView, zone: string): string {
  const head = view.on ? 'Model tests: on.' : 'Model tests: off (a test runs only when you ask: shepherdr models test <model>).'
  const lines = [head, `${view.counts.waiting} waiting, ${view.counts.passed} passed, ${view.counts.failed} failed.`]
  if (view.running) lines.push(`Testing now: ${view.running}.`)
  if (!view.rows.length) lines.push('No model was tested yet.')
  for (const r of view.rows) lines.push(rowWords(r, zone))
  return lines.join('\n')
}

/** a test the human started, in words: `<key>: <state> in <s> s: <why>` */
export function testedWords(key: string, r: TestRecord): string {
  return `${key}: ${STATE_WORDS[STATE[r.result]]} in ${secondsWords(r.ms)} s: ${r.why}`
}
