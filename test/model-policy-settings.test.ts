// The model policy's four settings (shared/model-policy.ts, read and kept in settings.ts): each text's parse and its refusals
// in the words of the rule, the stored text as it is normalised, the defaults, the levels each one is set at, and that only
// the human sets them. The admit default is the free models of OpenCode, Command Code and OpenRouter, so no Claude, Antigravity
// or local model is ever tested by it.
import { describe, expect, test } from 'bun:test'
import { matchesKey } from '../shared/model-tiers.ts'
import { humanOnlyKey } from '../shared/priority-keys.ts'
import {
  ADMIT_HINT,
  formatAdmit,
  formatOrder,
  ORDER_HINT,
  parseAdmit,
  parseOrder,
  POLICY_ADMIT_DEFAULT,
  POLICY_ADMIT_KEY,
  POLICY_KEY,
  POLICY_KEYS,
  POLICY_MODES,
  POLICY_ORDER_DEFAULT,
  POLICY_ORDER_KEY,
  POLICY_TEST_KEY,
  POLICY_TEST_MODES,
} from '../shared/model-policy.ts'
import { CATALOG, Settings } from '../server/live/settings.ts'

/** the patterns of an admit text that must read */
const admitted = (text: string) => {
  const p = parseAdmit(text)
  if (!p.ok) throw new Error(p.error)
  return p.patterns
}

/** the tiers of an order text that must read */
const ordered = (text: string) => {
  const p = parseOrder(text)
  if (!p.ok) throw new Error(p.error)
  return p.tiers
}

/** the row a key has in the Settings catalogue */
const rowOf = (key: string) => CATALOG.flatMap((s) => s.rows).find((r) => r.key === key)

describe('the model policy settings: their rows and defaults', () => {
  test('the four keys are rows at Everywhere and this machine; the policy and the tests are off by default', () => {
    for (const key of POLICY_KEYS) expect(rowOf(key)?.levels).toEqual(['all', 'machine'])
    expect(rowOf(POLICY_KEY)?.options).toEqual(['off', 'suggest'])
    expect(POLICY_MODES).toEqual(['off', 'suggest'])
    expect(rowOf(POLICY_TEST_KEY)).toMatchObject({ label: 'Test new free models', options: ['off', 'on'] })
    expect(POLICY_TEST_MODES).toEqual(['off', 'on'])
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.get(POLICY_KEY)).toBe('off')
    expect(s.get(POLICY_TEST_KEY)).toBe('off')
    expect(s.get(POLICY_ADMIT_KEY)).toBe(POLICY_ADMIT_DEFAULT)
    expect(s.get(POLICY_ORDER_KEY)).toBe(POLICY_ORDER_DEFAULT)
  })

  test('the defaults read as the planner expects them: the free models of OpenCode, Command Code and OpenRouter, and the tiers', () => {
    expect(admitted(POLICY_ADMIT_DEFAULT)).toEqual(['opencode.opencode/*', 'opencode.opencode-go/*', 'pi.commandcode/*', 'pi.openrouter/*'])
    expect(ordered(POLICY_ORDER_DEFAULT)).toEqual(['free', 'local', 'mid'])
    // no Claude, Antigravity or local model is named by the default: none is ever tested or offered by it
    for (const key of ['claude/claude-opus-5-5', 'claude-ceo/claude-free', 'agy/gemini-4-neon', 'pi.spark/qwen-a', 'pi.radeon/qwen-b', 'pi.nvidia/nim-free']) {
      expect(admitted(POLICY_ADMIT_DEFAULT).some((p) => matchesKey(p, key))).toBe(false)
    }
  })

  test('the human alone sets all four', () => {
    for (const key of POLICY_KEYS) expect(humanOnlyKey(key)).toBe(true)
    expect(POLICY_KEYS).toContain(POLICY_TEST_KEY)
    expect(humanOnlyKey('models.tiers.other')).toBe(false)
  })
})

describe('models.policy: off or suggest', () => {
  test('suggest is kept, and any other word is refused with the two named', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_KEY, 'suggest', 'all').ok).toBe(true)
    expect(s.get(POLICY_KEY)).toBe('suggest')
    expect(s.set(POLICY_KEY, 'Suggest', 'all')).toMatchObject({ ok: false, error: 'Pick one of: off · suggest.' })
    expect(s.get(POLICY_KEY)).toBe('suggest')
  })

  test('a space cannot set it: only Everywhere and this machine', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_KEY, 'suggest', { space: 'gtm' })).toMatchObject({ ok: false, error: expect.stringContaining('not a space') })
    expect(s.get(POLICY_KEY)).toBe('off')
  })

  test('this machine reads its own value, else Everywhere’s', () => {
    const s = new Settings({ everywhere: { [POLICY_KEY]: 'suggest' }, machine: {}, spaces: {} })
    expect(s.get(POLICY_KEY)).toBe('suggest')
    expect(s.set(POLICY_KEY, 'off', 'machine').ok).toBe(true)
    expect(s.get(POLICY_KEY)).toBe('off')
  })
})

describe('models.policy.admit: the patterns the policy may offer', () => {
  test('off, empty and blank are no pattern', () => {
    expect(parseAdmit('')).toEqual({ ok: true, patterns: [] })
    expect(parseAdmit('  OFF ')).toEqual({ ok: true, patterns: [] })
    expect(formatAdmit([])).toBe('off')
  })

  test('a pattern is lowercased, the patterns keep their order, and formatAdmit reads back the same', () => {
    const patterns = admitted('Opencode.Opencode/*,  PI.commandcode/* ')
    expect(patterns).toEqual(['opencode.opencode/*', 'pi.commandcode/*'])
    expect(admitted(formatAdmit(patterns))).toEqual(patterns)
    expect(formatAdmit(patterns)).toBe('opencode.opencode/*, pi.commandcode/*')
  })

  test('refuses an empty entry, a pattern with other characters, a pattern given twice, and more than 50 patterns', () => {
    const refused: [string, string][] = [
      ['opencode/*,,pi/*', 'An entry is empty.'],
      ['cl@ude/*', 'cl@ude/* is no model pattern.'],
      ['pi/x?', 'pi/x? is no model pattern.'],
      ['pi/*, PI/*', 'pi/* is set twice.'],
    ]
    for (const [text, words] of refused) {
      const r = parseAdmit(text)
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.error).toContain(words)
        expect(r.error.endsWith(ADMIT_HINT)).toBe(true)
      }
    }
    const fifty = Array.from({ length: 50 }, (_, i) => `m${i}/*`).join(', ')
    expect(parseAdmit(fifty).ok).toBe(true)
    expect(parseAdmit(`${fifty}, m50/*`)).toMatchObject({ ok: false, error: expect.stringContaining('At most 50 patterns.') })
  })

  test('the stored text is the parsed one; a refused text keeps the value it had', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_ADMIT_KEY, ' OPENCODE.opencode/*  ,pi.x/* ', 'all').ok).toBe(true)
    expect(s.get(POLICY_ADMIT_KEY)).toBe('opencode.opencode/*, pi.x/*')
    expect(s.set(POLICY_ADMIT_KEY, 'a,,b', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('An entry is empty.') })
    expect(s.get(POLICY_ADMIT_KEY)).toBe('opencode.opencode/*, pi.x/*')
    expect(s.set(POLICY_ADMIT_KEY, 'OFF', 'all').ok).toBe(true)
    expect(s.get(POLICY_ADMIT_KEY)).toBe('off')
  })

  test('a space cannot set it', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_ADMIT_KEY, 'pi/*', { space: 'gtm' })).toMatchObject({ ok: false })
  })
})

describe('models.policy.order: the tiers of the tasks’ chain, in order', () => {
  test('the tiers are read in the order written, in any case', () => {
    expect(ordered('Local, FREE')).toEqual(['local', 'free'])
    expect(ordered('top')).toEqual(['top'])
    expect(formatOrder(['local', 'free'])).toBe('local, free')
  })

  test('refuses an empty text, an empty entry, a word that is no tier, and a tier given twice, with the hint', () => {
    const refused: [string, string][] = [
      ['', 'Write at least one tier.'],
      ['   ', 'Write at least one tier.'],
      ['free,,mid', 'An entry is empty.'],
      ['gold', 'gold is no tier: write free, local, mid or top.'],
      ['off', 'off is no tier: write free, local, mid or top.'],
      ['free, FREE', 'free is set twice.'],
    ]
    for (const [text, words] of refused) {
      const r = parseOrder(text)
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.error).toContain(words)
        expect(r.error.endsWith(ORDER_HINT)).toBe(true)
      }
    }
  })

  test('the stored text is the parsed one, and a refused text keeps the value it had', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_ORDER_KEY, 'Local,  MID', 'all').ok).toBe(true)
    expect(s.get(POLICY_ORDER_KEY)).toBe('local, mid')
    expect(s.set(POLICY_ORDER_KEY, '', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('Write at least one tier.') })
    expect(s.get(POLICY_ORDER_KEY)).toBe('local, mid')
    expect(s.set(POLICY_ORDER_KEY, 'top', 'machine').ok).toBe(true)
    expect(s.get(POLICY_ORDER_KEY)).toBe('top')
  })
})

describe('models.policy.test: whether the free models are tested', () => {
  test('off or on, and no other word: a set answers at once, the refusal names the two', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_TEST_KEY, 'on', 'all').ok).toBe(true)
    expect(s.get(POLICY_TEST_KEY)).toBe('on')
    expect(s.set(POLICY_TEST_KEY, 'ON', 'all')).toMatchObject({ ok: false, error: 'Pick one of: off · on.' })
    expect(s.get(POLICY_TEST_KEY)).toBe('on')
  })

  test('set at this machine it is read there, and Everywhere is left as it was', () => {
    const s = new Settings({ everywhere: { [POLICY_TEST_KEY]: 'off' }, machine: {}, spaces: {} })
    expect(s.set(POLICY_TEST_KEY, 'on', 'machine').ok).toBe(true)
    expect(s.get(POLICY_TEST_KEY)).toBe('on')
    expect(s.pick(POLICY_TEST_KEY, 'all').value).toBe('off')
  })

  test("a space cannot set it: the test is the human's choice for the machine", () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(POLICY_TEST_KEY, 'on', { space: 'gtm' })).toMatchObject({ ok: false })
    expect(s.get(POLICY_TEST_KEY)).toBe('off')
  })
})
