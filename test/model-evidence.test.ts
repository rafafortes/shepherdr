// The evidence a model policy reads: which model did the work of a finished task, and the counts and bounds that follow. The
// records are built the way eval-ledger.ts keeps them, on a fixed clock, so each rule is checked on the record shape it is
// about: a live record with its slices, a backfilled one with none, a takeover for a fault, one for a run-out, and one that
// left a model its record has no slice of.
import { describe, expect, test } from 'bun:test'
import type { EvalModelSlice, EvalTaskRecord } from '../server/live/eval-ledger.ts'
import { canonicalModel, modelEvidence, wilson } from '../server/live/model-evidence.ts'

const DAY = 86_400_000
const at = (iso: string) => Date.parse(iso)
const NOW = at('2026-12-01T12:00:00Z')
const A = 'pi.spark/qwen-a'
const B = 'pi.opencode-go/deepseek-v4.1-flash'

/** a finished task's record, as the ledger keeps it: merged, reviewed once, on model A, with what a test needs changed */
function rec(over: Partial<EvalTaskRecord> = {}): EvalTaskRecord {
  return {
    id: 'task',
    title: 'task',
    space: 'gtm',
    created: NOW - 4 * DAY,
    doneAt: NOW - DAY,
    outcome: 'merged',
    primaryKey: A,
    models: [],
    switched: false,
    reviews: 1,
    rebaseReviews: 0,
    lostReviews: 0,
    reviewsAdded: 0,
    unreviewed: false,
    stalled: false,
    trouble: false,
    gatePassed: 1,
    gateRefused: 0,
    preflightPassed: 1,
    preflightRefused: 0,
    advisorCalls: 0,
    humanTurns: 0,
    reviewerRuns: [],
    ...over,
  }
}

/** one model's slice of a chat, as the usage feed keeps it */
function slice(key: string, over: Partial<EvalModelSlice> = {}): EvalModelSlice {
  return { key, tokens: 100, calls: 1, activeMs: 60_000, errors: 0, firstAt: NOW - 2 * DAY, lastAt: NOW - DAY, ...over }
}

describe('modelEvidence: the window', () => {
  test('counts the tasks finished in the last 14 days by default, the edge included', () => {
    const tasks = [rec({ doneAt: NOW - 14 * DAY }), rec({ doneAt: NOW - 14 * DAY - 1 })]
    expect(modelEvidence(tasks, { now: NOW }).byKey.get(A)?.ran).toBe(1)
  })

  test('takes the days from the query', () => {
    const tasks = [rec({ doneAt: NOW - 3 * DAY }), rec({ doneAt: NOW - 3 * DAY - 1 })]
    expect(modelEvidence(tasks, { now: NOW, days: 3 }).byKey.get(A)?.ran).toBe(1)
    expect(modelEvidence(tasks, { now: NOW, days: 4 }).byKey.get(A)?.ran).toBe(2)
  })

  test('keeps one space when the query names it, and every space when it does not', () => {
    const tasks = [rec({ space: 'gtm' }), rec({ space: 'herdr-projects' })]
    expect(modelEvidence(tasks, { now: NOW, space: 'gtm' }).byKey.get(A)?.ran).toBe(1)
    expect(modelEvidence(tasks, { now: NOW }).byKey.get(A)?.ran).toBe(2)
  })
})

describe('modelEvidence: a live record', () => {
  test('every model with a slice ran the task once, however many slices it has', () => {
    const r = rec({ models: [slice(A, { tokens: 300, effort: 'low' }), slice(A, { tokens: 100, effort: 'high' }), slice(B, { tokens: 50 })] })
    const ev = modelEvidence([r], { now: NOW })
    expect(ev.byKey.get(A)).toMatchObject({ ran: 1, owned: 1, merged: 1 })
    expect(ev.byKey.get(B)).toMatchObject({ ran: 1, owned: 0 })
  })

  test('the owner is the slice with most tokens, then most time at work, then the latest', () => {
    const byTokens = rec({ id: 'tokens', models: [slice(A, { tokens: 500 }), slice(B, { tokens: 100 })] })
    const byActive = rec({ id: 'active', models: [slice(A, { activeMs: 500 }), slice(B, { activeMs: 900 })] })
    const byLast = rec({ id: 'last', models: [slice(A, { lastAt: NOW - 2 * DAY }), slice(B, { lastAt: NOW - DAY })] })
    const ev = modelEvidence([byTokens, byActive, byLast], { now: NOW })
    expect(ev.byKey.get(A)?.owned).toBe(1)
    expect(ev.byKey.get(B)?.owned).toBe(2)
  })

  test("the regression: a task that started on A and did its work on B is B's, and A only ran it", () => {
    const r = rec({ primaryKey: A, models: [slice(A, { tokens: 100 }), slice(B, { tokens: 900 })] })
    const ev = modelEvidence([r], { now: NOW })
    expect(ev.byKey.get(B)).toMatchObject({ ran: 1, owned: 1, merged: 1, mergeRate: 1, left: 0 })
    expect(ev.byKey.get(A)).toMatchObject({ ran: 1, owned: 0, merged: 0, left: 0, mergeRate: null })
  })

  test('the regression: taken off A for a run-out does not blame A, but taken off it for a fault does', () => {
    const models = [slice(A, { tokens: 100 }), slice(B, { tokens: 900 })]
    const allowance = rec({ primaryKey: A, models, switched: true, tookOverFrom: A, tookOverWhy: 'out of allowance · resets 14:00' })
    expect(modelEvidence([allowance], { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, left: 0 })
    const unavailable = rec({ primaryKey: A, models, switched: true, tookOverFrom: A, tookOverWhy: 'model not available' })
    const a = modelEvidence([unavailable], { now: NOW }).byKey.get(A)
    expect(a).toMatchObject({ ran: 1, left: 1, leftRate: 1 })
    expect(a?.leftHigh).toBeCloseTo(1, 6)
  })

  test('a live takeover for a fault blames the model its slice names', () => {
    const r = rec({ primaryKey: A, models: [slice(A), slice(B, { tokens: 900 })], switched: true, tookOverFrom: A, tookOverWhy: 'rate limited' })
    expect(modelEvidence([r], { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, owned: 0, left: 1, leftRate: 1 })
  })

  test('a live takeover off a model with no slice in the record blames nobody: it never ran there', () => {
    // a task that started on a backup because its primary was full: the backup is what ran and what failed
    const r = rec({ primaryKey: A, models: [slice(B)], switched: true, tookOverFrom: A, tookOverWhy: 'model not available' })
    const ev = modelEvidence([r], { now: NOW })
    expect(ev.byKey.has(A)).toBe(false)
    expect(ev.byKey.get(B)).toMatchObject({ ran: 1, owned: 1, left: 0 })
  })

  test('a model left with no slice is in the maps only where it ran in another task', () => {
    const tasks = [rec({ id: 'backup', primaryKey: A, models: [slice(B)], switched: true, tookOverFrom: A, tookOverWhy: 'model not available' }), rec({ id: 'ran', primaryKey: A, models: [slice(A)] })]
    expect(modelEvidence(tasks, { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, owned: 1, merged: 1, left: 0 })
  })

  test('a run-out and a sign-out are not blamed on the model, whatever the case of their words', () => {
    for (const why of ['out of allowance · resets 14:00', 'Out of credit', 'signed out']) {
      const r = rec({ primaryKey: A, models: [slice(A), slice(B, { tokens: 900 })], switched: true, tookOverFrom: A, tookOverWhy: why })
      expect(modelEvidence([r], { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, left: 0 })
    }
  })

  test('a takeover with no reason is not blamed on the model', () => {
    const r = rec({ primaryKey: A, models: [slice(A), slice(B, { tokens: 900 })], switched: true, tookOverFrom: A })
    expect(modelEvidence([r], { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, left: 0 })
  })

  test('a start on a backup with no takeover blames nobody: the primary never ran and is not in the maps', () => {
    const r = rec({ primaryKey: A, onBackup: true, models: [slice(B)] })
    const ev = modelEvidence([r], { now: NOW })
    expect(ev.byKey.has(A)).toBe(false)
    expect(ev.byKey.get(B)).toMatchObject({ ran: 1, owned: 1, left: 0 })
  })
})

describe('modelEvidence: a backfilled record', () => {
  test('its primary ran it and owns it when no takeover moved it', () => {
    const r = rec({ primaryKey: A, models: [], reviews: 2 })
    expect(modelEvidence([r], { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, owned: 1, merged: 1, rounds: 2 })
  })

  test('a switched one has no owner, and its primary still ran it once', () => {
    const r = rec({ primaryKey: A, models: [], switched: true, outcome: 'closed' })
    const ev = modelEvidence([r], { now: NOW })
    expect(ev.byKey.size).toBe(1)
    expect(ev.byKey.get(A)).toMatchObject({ ran: 1, owned: 0, merged: 0, rounds: null, mergeRate: null })
  })

  test('a takeover for a fault blames its primary, which ran it once, since there are no slices to say otherwise', () => {
    const r = rec({ primaryKey: A, models: [], switched: true, outcome: 'closed', tookOverFrom: A, tookOverWhy: 'model not available' })
    expect(modelEvidence([r], { now: NOW }).byKey.get(A)).toMatchObject({ ran: 1, owned: 0, left: 1, leftRate: 1 })
  })
})

describe('modelEvidence: rounds and rates', () => {
  test('rounds is the mean over the owned tasks that had a review, and null with none', () => {
    const tasks = [rec({ id: 'a', reviews: 2 }), rec({ id: 'b', reviews: 0, outcome: 'closed' }), rec({ id: 'c', reviews: 4 })]
    expect(modelEvidence(tasks, { now: NOW }).byKey.get(A)).toMatchObject({ owned: 3, merged: 2, rounds: 3 })
    expect(modelEvidence([rec({ reviews: 0 })], { now: NOW }).byKey.get(A)?.rounds).toBeNull()
  })

  test('the merge share with its lower bound, the left share with its upper bound, and the last moment it ran', () => {
    const tasks = [
      rec({ id: 'merged', doneAt: NOW - 2 * DAY, models: [slice(A)] }),
      rec({ id: 'closed', outcome: 'closed', models: [slice(A)] }),
      rec({ id: 'left', doneAt: NOW - 3 * DAY, switched: true, tookOverFrom: A, tookOverWhy: 'model not available', models: [slice(A, { tokens: 50 }), slice(B, { tokens: 900 })] }),
      rec({ id: 'other', primaryKey: B, models: [slice(B)] }),
    ]
    const ev = modelEvidence(tasks, { now: NOW })
    const a = ev.byKey.get(A)
    expect(a).toMatchObject({ ran: 3, owned: 2, merged: 1, left: 1, mergeRate: 0.5, leftRate: 1 / 3, lastAt: NOW - DAY })
    expect(a?.mergeLow).toBeCloseTo(0.0945, 3)
    expect(a?.leftHigh).toBeCloseTo(0.7923, 3)
    expect(ev.byKey.get(B)).toMatchObject({ ran: 2, owned: 2, merged: 2 })
  })
})

describe('modelEvidence: provider keys', () => {
  test('a bare pi or opencode key takes the one provider the window names for its model', () => {
    const tasks = [
      rec({ id: '1', primaryKey: 'pi.spark/inkling-2-mini-tf-v3' }),
      rec({ id: '2', primaryKey: 'pi/inkling-2-mini-tf-v3' }),
      rec({ id: '3', primaryKey: 'opencode.opencode/hy4-flash-free' }),
      rec({ id: '4', primaryKey: 'opencode/hy4-flash-free' }),
    ]
    const ev = modelEvidence(tasks, { now: NOW })
    expect(ev.byKey.get('pi.spark/inkling-2-mini-tf-v3')?.ran).toBe(2)
    expect(ev.byKey.get('opencode.opencode/hy4-flash-free')?.ran).toBe(2)
    expect(ev.byKey.has('pi/inkling-2-mini-tf-v3')).toBe(false)
  })

  test('a bare key stays bare when the window names several providers or none', () => {
    const tasks = [rec({ id: '1', primaryKey: 'pi.spark/x' }), rec({ id: '2', primaryKey: 'pi.opencode-go/x' }), rec({ id: '3', primaryKey: 'pi/x' }), rec({ id: '4', primaryKey: 'pi/y' })]
    const ev = modelEvidence(tasks, { now: NOW })
    expect(ev.byKey.get('pi/x')?.ran).toBe(1)
    expect(ev.byKey.get('pi/y')?.ran).toBe(1)
  })

  test('a provider key outside the window names nothing, and a harness without providers is never aliased', () => {
    const tasks = [
      rec({ id: 'old', primaryKey: 'pi.spark/z', doneAt: NOW - 30 * DAY }),
      rec({ id: 'bare', primaryKey: 'pi/z' }),
      rec({ id: 'claude', primaryKey: 'claude-ceo.acct/claude-haiku-5-5' }),
      rec({ id: 'claude-bare', primaryKey: 'claude-ceo/claude-haiku-5-5' }),
    ]
    const ev = modelEvidence(tasks, { now: NOW })
    expect(ev.byKey.get('pi/z')?.ran).toBe(1)
    expect(ev.byKey.has('pi.spark/z')).toBe(false)
    expect(ev.byKey.get('claude-ceo/claude-haiku-5-5')?.ran).toBe(1)
  })
})

describe('modelEvidence: by model', () => {
  test('one canonical model sums its keys: a task counts once, and the rates and the rounds come from the sums', () => {
    const k1 = 'pi.opencode-go/deepseek-v4.1-flash'
    const k2 = 'pi.commandcode/deepseek/deepseek-v4.1-flash'
    const k3 = 'opencode.opencode-go/deepseek-v4.1-flash'
    const tasks = [
      rec({ id: 'one', reviews: 1, models: [slice(k1, { tokens: 900 }), slice(k2, { tokens: 100 })] }),
      rec({ id: 'two', reviews: 2, outcome: 'closed', models: [slice(k3)] }),
      rec({ id: 'three', reviews: 3, models: [slice(k3)] }),
    ]
    const ev = modelEvidence(tasks, { now: NOW })
    expect(ev.byKey.get(k2)).toMatchObject({ ran: 1, owned: 0, mergeRate: null })
    expect(ev.byKey.get(k3)).toMatchObject({ ran: 2, owned: 2, merged: 1, rounds: 2.5 })
    expect(ev.byModel.get('deepseek-v4.1-flash')).toMatchObject({
      key: 'deepseek-v4.1-flash',
      model: 'deepseek-v4.1-flash',
      ran: 3,
      owned: 3,
      merged: 2,
      rounds: 2,
      mergeRate: 2 / 3,
    })
    expect(ev.byModel.size).toBe(1)
  })
})

describe('canonicalModel', () => {
  test('drops the harness, the account, the provider and the vendor folder, and the free offer', () => {
    expect(canonicalModel('pi.opencode-go/deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
    expect(canonicalModel('pi.commandcode/deepseek/deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
    expect(canonicalModel('opencode.opencode-go/deepseek-v4.1-flash')).toBe('deepseek-v4.1-flash')
    expect(canonicalModel('opencode.opencode/hy4-flash-free')).toBe('hy4-flash')
    expect(canonicalModel('pi.commandcode/recursive/flint-v1.1:free')).toBe('flint-v1.1')
    expect(canonicalModel('claude-ceo/claude-haiku-5-5')).toBe('claude-haiku-5-5')
    expect(canonicalModel('pi.anthropic/claude-haiku-5-5')).toBe('claude-haiku-5-5')
    expect(canonicalModel('agy/gemini-4-neon')).toBe('gemini-4-neon')
    expect(canonicalModel('pi.spark/Qwen-A')).toBe('qwen-a')
  })

  test('a key with no "/" is only lower-cased', () => {
    expect(canonicalModel('Gemini-4-Neon')).toBe('gemini-4-neon')
  })

  test('only one trailing free mark goes, and one in the middle of a name stays', () => {
    expect(canonicalModel('pi/x-free-free')).toBe('x-free')
    expect(canonicalModel('pi/free-model')).toBe('free-model')
  })
})

describe('wilson', () => {
  test('pins the 95 % interval of known shares', () => {
    const none = wilson(0, 10)
    expect(none?.low).toBeCloseTo(0, 3)
    expect(none?.high).toBeCloseTo(0.2775, 3)
    const all = wilson(10, 10)
    expect(all?.low).toBeCloseTo(0.7225, 3)
    expect(all?.high).toBeCloseTo(1, 6)
    const half = wilson(5, 10)
    expect(half?.low).toBeCloseTo(0.2366, 3)
    expect(half?.high).toBeCloseTo(0.7634, 3)
  })

  test('is null with no trial, and both ends stay within 0 and 1', () => {
    expect(wilson(0, 0)).toBeNull()
    const one = wilson(1, 1)
    expect(one?.high).toBeLessThanOrEqual(1)
    expect(one?.low).toBeGreaterThanOrEqual(0)
  })
})
