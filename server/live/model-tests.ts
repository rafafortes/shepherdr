// The results of the model tests (model-test.ts), one record per model key, kept in model-tests.json in Shepherdr's home: what a
// model passed or failed, when, and how many times it was tested. The policy reads them as its gate (model-policy.ts): a passed
// model is offered, a failed one is not, and due says when a model is worth testing again. Nothing here runs a test; the caller
// records the results of the tests it ran.
import { home, readJson, writeJson } from '../store.ts'
import { EXERCISE_VERSION, type ModelTest, type TestResult } from './model-test.ts'

const HOUR = 3_600_000
const DAY = 86_400_000
/** a record of a model untouched this long is dropped on the next write: a model that left every list is not kept for ever */
const KEEP_DAYS = 90
/** how long a model that did not answer, or whose provider said it is not there, waits before it is tested again. A pass waits for
 *  its own tasks instead, and a fail waits a week (or at once, when its exercise is old: see due) */
const RETRY: Record<Exclude<TestResult, 'pass'>, number> = { 'no-answer': HOUR, unavailable: DAY, fail: 7 * DAY }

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
