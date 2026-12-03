// A model that is not on its CLI's list of available models (Settings → Models → Available models) is blocked the way a model
// at 0 is (server/live/engine/choose.ts): skipped in a chain for the next one with room, never waited for, held as blocked
// when every option is, and said in its own words: "not on the available models list".
import { describe, expect, test } from 'bun:test'
import { allBlocked, blockedOnly, blockedWords, capWords, choose, waitShort, waitWords, type Blocked, type ChooseInput, type Option, type Run } from '../server/live/engine/choose.ts'
import type { MaxEntry } from '../shared/model-caps.ts'

const SPARK = 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'
const CLAUDE = 'claude/claude-haiku-5-5'
const CODEX = 'codex/gpt-6-sol'

const opt = (name: string, key: string, out?: { until?: string }): Option<string> => ({ harness: name, key, ...(out ? { out } : {}) })
const run = (key: string, space = 'app'): Run => ({ key, space, role: 'task' })
const e = (pattern: string, max: number): MaxEntry => ({ pattern, max })
/** a list that leaves these keys out */
const off =
  (...keys: string[]) =>
  (key: string) =>
    keys.includes(key)

function pick(options: Option<string>[], o: Partial<Omit<ChooseInput<string>, 'options'>> = {}) {
  return choose<string>({ space: 'app', options, runs: [], machine: [], own: [], ...o })
}

describe('a model off the available list is skipped as blocked', () => {
  test('an unavailable primary is skipped, and the backup with room is the one', () => {
    const c = pick([opt('primary', CLAUDE), opt('backup', CODEX)], { unavailable: off(CLAUDE) })
    expect(c).toEqual({ harness: 'backup', index: 1, skipped: [{ harness: 'primary', why: 'blocked', name: CLAUDE, unavailable: true }] })
    // a skipped one has no cap: it is not at a limit, it is not on the list
    expect(c).not.toHaveProperty('skipped.0.cap')
  })

  test('nothing is left out: the choice is the one the caps make, whatever the predicate says of other keys', () => {
    expect(pick([opt('primary', CLAUDE), opt('backup', CODEX)], { unavailable: off('claude/other') })).toEqual({ harness: 'primary', index: 0, skipped: [] })
    expect(pick([opt('primary', CLAUDE)])).toEqual({ harness: 'primary', index: 0, skipped: [] })
  })

  test('every option off the list: the wait holds them as blocked, and blockedOnly says nothing will free up', () => {
    const c = pick([opt('primary', CLAUDE), opt('backup', CODEX)], { unavailable: off(CLAUDE, CODEX) })
    expect(c).toEqual({
      wait: [
        { harness: 'primary', why: 'blocked', name: CLAUDE, unavailable: true },
        { harness: 'backup', why: 'blocked', name: CODEX, unavailable: true },
      ],
    })
    expect(blockedOnly(c)).toBe(true)
    if ('wait' in c) expect(allBlocked(c.wait)).toBe(true)
  })

  test('one off the list beside one that is full: it waits for the full one only, never for the one off the list', () => {
    const c = pick([opt('primary', CLAUDE), opt('backup', SPARK)], { unavailable: off(CLAUDE), machine: [e('pi.spark', 1)], runs: [run(SPARK)] })
    expect(c).toMatchObject({ wait: [{ harness: 'backup', why: 'full', name: 'pi.spark' }] })
    expect(blockedOnly(c)).toBe(false)
  })

  test('one off the list beside one that is out: it waits for the out one, which comes back', () => {
    const c = pick([opt('primary', CLAUDE), opt('backup', CODEX, { until: '17:00' })], { unavailable: off(CLAUDE) })
    expect(c).toMatchObject({ wait: [{ harness: 'backup', why: 'out', name: 'codex', until: '17:00' }] })
    expect(blockedOnly(c)).toBe(false)
  })

  test('a 0 in the caps is named before the list is looked at; off the list counts before out and full', () => {
    // both: the cap's entry is the reason named
    expect(pick([opt('p', CLAUDE)], { unavailable: off(CLAUDE), machine: [e(CLAUDE, 0)] })).toMatchObject({ wait: [{ why: 'blocked', name: CLAUDE, cap: { scope: 'machine', max: 0 } }] })
    // off the list and out: blocked (it would not start when it came back)
    expect(pick([opt('p', CLAUDE, { until: '17:00' })], { unavailable: off(CLAUDE) })).toEqual({ wait: [{ harness: 'p', why: 'blocked', name: CLAUDE, unavailable: true }] })
    // off the list and full: blocked, not full
    expect(pick([opt('p', SPARK)], { unavailable: off(SPARK), machine: [e('pi.spark', 1)], runs: [run(SPARK)] })).toEqual({ wait: [{ harness: 'p', why: 'blocked', name: SPARK, unavailable: true }] })
  })

  test('the keys are asked as they are written, so the engine hands in the model key it runs on', () => {
    const asked: string[] = []
    pick([opt('a', CLAUDE), opt('b', CODEX)], {
      unavailable: (key) => {
        asked.push(key)
        return false
      },
    })
    expect(asked).toEqual([CLAUDE])
  })
})

describe('the words of a model off the available list', () => {
  const gone: Blocked<string> = { harness: 'a', why: 'blocked', name: CLAUDE, unavailable: true }
  const zero: Blocked<string> = { harness: 'a', why: 'blocked', name: 'spark', cap: { scope: 'machine', count: 0, max: 0 } }

  test('a card or a refusal: the model is not on the available models list', () => {
    expect(capWords(gone)).toBe('claude/claude-haiku-5-5 is not on the available models list')
    expect(capWords(zero)).toBe('spark is blocked (0 allowed)')
    expect(capWords({ ...gone, name: SPARK })).toBe('pi · spark/qwen3.8-flash-next-mlx4-mtp-tensorfold is not on the available models list')
  })

  test('a wait in words and in one short line', () => {
    expect(waitWords([gone], { words: (h) => h })).toBe('a (not on the available models list)')
    expect(waitWords([gone, zero], { words: (h) => h })).toBe('a (not on the available models list), a (blocked · 0 allowed)')
    expect(waitShort([gone])).toBe('claude-haiku-5-5 not available')
    expect(waitShort([gone, zero])).toBe('claude-haiku-5-5 not available · spark blocked')
  })

  test('why every option is blocked, and what to change: 0 allowed, off the list, or both', () => {
    expect(blockedWords([zero])).toEqual({
      is: 'blocked (0 allowed)',
      fix: 'change its agent or a limit',
      at: ' in Settings → Models → Limits & usage',
      row: 'Blocked: every model it may use is 0 allowed',
    })
    expect(blockedWords([gone])).toEqual({
      is: 'not on the available models list',
      fix: 'change its agent or the available models',
      at: ' in Settings → Models',
      row: 'Blocked: every model it may use is not on the available models list',
    })
    expect(blockedWords([gone, zero])).toEqual({
      is: 'blocked (0 allowed, or not on the available models list)',
      fix: 'change its agent, a limit or the available models',
      at: ' in Settings → Models → Limits & usage',
      row: 'Blocked: every model it may use is 0 allowed or not on the available models list',
    })
  })
})
