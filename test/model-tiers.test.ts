// Model tiers (shared/model-tiers.ts) and their setting (models.tiers, settings.ts): the text's parse and its refusals, the rules
// of tierOf in their order, how a pattern matches a whole model key, the default's tiers for Claude Code's models, and the
// setting's own levels, stored text and reading.
import { describe, expect, test } from 'bun:test'
import { Settings } from '../server/live/settings.ts'
import { formatTiers, matchesKey, MID_MAX_OUTPUT, parseTiers, TIERS, TIERS_DEFAULT, TIERS_HINT, TIERS_KEY, type TierEntry, tierOf } from '../shared/model-tiers.ts'

/** the entries of a text that must read */
const parsed = (text: string): TierEntry[] => {
  const p = parseTiers(text)
  if (!p.ok) throw new Error(p.error)
  return p.entries
}

describe('models.tiers reads a text of pattern=tier entries', () => {
  test('off, empty and blank are no entries', () => {
    expect(parseTiers('')).toEqual({ ok: true, entries: [] })
    expect(parseTiers('  OFF ')).toEqual({ ok: true, entries: [] })
    expect(parseTiers('   ')).toEqual({ ok: true, entries: [] })
  })

  test('a pattern is lowercased, a tier is one of the four in any case, and the entries keep their order', () => {
    expect(parseTiers('Claude*/*Haiku*=Mid, pi.spark/*=LOCAL')).toEqual({
      ok: true,
      entries: [
        { pattern: 'claude*/*haiku*', tier: 'mid' },
        { pattern: 'pi.spark/*', tier: 'local' },
      ],
    })
    expect(TIERS).toEqual(['free', 'local', 'mid', 'top'])
  })

  test('a pattern may hold letters, digits and . _ - / : and *', () => {
    expect(parsed('opencode.opencode-go/deepseek_v4:1*=top')).toEqual([{ pattern: 'opencode.opencode-go/deepseek_v4:1*', tier: 'top' }])
  })

  test('refuses each bad entry with the words of the rule, and the hint after them', () => {
    const refused: [string, string][] = [
      ['claude=mid,,pi=local', 'An entry is empty.'],
      ['claude', 'claude has no tier: write pattern=tier.'],
      ['=mid', '=mid is no model pattern.'],
      ['cl@ude=mid', 'cl@ude is no model pattern.'],
      ['claude=gold', 'claude needs a tier, free, local, mid or top, not "gold".'],
      ['claude=', 'claude needs a tier, free, local, mid or top, not "nothing".'],
      ['claude=mid, CLAUDE=top', 'claude is set twice.'],
    ]
    for (const [text, words] of refused) {
      const r = parseTiers(text)
      expect(r.ok).toBe(false)
      if (!r.ok) {
        expect(r.error).toContain(words)
        expect(r.error.endsWith(TIERS_HINT)).toBe(true)
      }
    }
  })

  test('at most 100 entries: the 101st is refused', () => {
    const hundred = Array.from({ length: 100 }, (_, i) => `m${i}=mid`).join(', ')
    expect(parseTiers(hundred).ok).toBe(true)
    expect(parseTiers(`${hundred}, m100=top`)).toMatchObject({ ok: false, error: expect.stringContaining('At most 100 entries.') })
  })
})

describe('formatTiers: the text parseTiers reads back the same', () => {
  test('entries are written in order, and no entry is off', () => {
    const text = 'claude*/*haiku*=mid, pi.spark/*=local'
    expect(formatTiers(parsed(text))).toBe(text)
    expect(formatTiers(parsed(formatTiers(parsed(text))))).toBe(text)
    expect(formatTiers([])).toBe('off')
    expect(parsed(formatTiers([]))).toEqual([])
  })
})

describe('tierOf: the rules, in their order', () => {
  test('an entry beats local, free and price', () => {
    expect(tierOf('pi.spark/inkling', { local: true }, parsed('pi.spark/*=top'))).toBe('top')
    expect(tierOf('opencode.opencode/hy4-flash-free', { free: 'cost', cost: { input: 0, output: 0 } }, parsed('opencode.opencode/*=mid'))).toBe('mid')
    expect(tierOf('opencode.opencode-go/deepseek', { cost: { input: 0.8, output: 2.5 } }, parsed('opencode.opencode-go/*=top'))).toBe('top')
  })

  test('the first entry written that matches wins', () => {
    expect(tierOf('pi.spark/qwen', {}, parsed('pi.spark/*=mid, pi.spark/qwen=top'))).toBe('mid')
    expect(tierOf('pi.spark/qwen', {}, parsed('pi.spark/qwen=top, pi.spark/*=mid'))).toBe('top')
  })

  test('local beats free, and free beats price', () => {
    expect(tierOf('pi.spark/inkling', { local: true, free: 'name' }, [])).toBe('local')
    expect(tierOf('x/y', { free: 'cost', cost: { input: 9, output: 20 } }, [])).toBe('free')
  })

  test('a price at MID_MAX_OUTPUT is mid, above it top; only the output price counts', () => {
    expect(MID_MAX_OUTPUT).toBe(6)
    expect(tierOf('x/y', { cost: { input: 0.5, output: 6 } }, [])).toBe('mid')
    expect(tierOf('x/y', { cost: { input: 0.5, output: 6.01 } }, [])).toBe('top')
    expect(tierOf('x/y', { cost: { input: 50, output: 6 } }, [])).toBe('mid')
  })

  test('nothing known gives no tier, so a model is never ranked by one', () => {
    expect(tierOf('codex/gpt-6-sol', {}, [])).toBeUndefined()
    expect(tierOf('codex/gpt-6-sol', { free: undefined, local: false }, [])).toBeUndefined()
  })
})

describe('tierOf: a pattern matches the whole model key, in any case', () => {
  test('a * is any run of characters, a / included', () => {
    expect(tierOf('opencode.opencode-go/deepseek-v4.1-flash', {}, parsed('opencode.opencode-go/*=mid'))).toBe('mid')
    expect(tierOf('claude-ceo/claude-haiku-5-5', {}, parsed('claude*/*haiku*=mid'))).toBe('mid')
  })

  test('the whole key: a pattern without a trailing * does not match a longer key', () => {
    expect(tierOf('claude/claude-haiku-5-5', {}, parsed('claude/*haiku=mid'))).toBeUndefined()
    expect(tierOf('claude/claude-haiku-5-5', {}, parsed('claude/*haiku*=mid'))).toBe('mid')
  })

  test('a . in a pattern is a dot, not any character', () => {
    expect(tierOf('pi.spark/qwen3.8', {}, parsed('pi.spark/qwen3.8=top'))).toBe('top')
    expect(tierOf('pi.spark/qwen3x8', {}, parsed('pi.spark/qwen3.8=top'))).toBeUndefined()
  })

  test('the case of the key does not matter', () => {
    expect(tierOf('Claude/Claude-Haiku-5-5', {}, parsed('claude/claude-haiku-5-5=mid'))).toBe('mid')
  })

  test('matchesKey is the matcher tierOf uses, exported for the model policy', () => {
    expect(matchesKey('claude*/*haiku*', 'Claude-CEO/Claude-Haiku-5-5')).toBe(true)
    expect(matchesKey('pi.spark/qwen3.8', 'pi.spark/qwen3x8')).toBe(false)
  })
})

describe('tierOf: one realistic key per CLI kind', () => {
  test('Claude Code: the default text gives its models their tiers, by name', () => {
    expect(tierOf('claude/claude-opus-5-5', {}, parsed(TIERS_DEFAULT))).toBe('top')
    expect(tierOf('claude/claude-haiku-5-5', {}, parsed(TIERS_DEFAULT))).toBe('mid')
    expect(tierOf('claude-ceo/claude-sonnet-5-5', {}, parsed(TIERS_DEFAULT))).toBe('top')
    // the default names Claude Code's models only: pi's Anthropic models keep no tier of it
    expect(tierOf('pi.anthropic/claude-haiku-5-5', {}, parsed(TIERS_DEFAULT))).toBeUndefined()
  })

  test('Codex: no price and no entry gives no tier; an entry gives one', () => {
    expect(tierOf('codex/gpt-6-sol', {}, [])).toBeUndefined()
    expect(tierOf('codex/gpt-6-sol', {}, parsed('codex/*=top'))).toBe('top')
  })

  test('Antigravity: no tier of its own, and an entry gives it one', () => {
    expect(tierOf('agy/gemini-4-neon', {}, [])).toBeUndefined()
    expect(tierOf('agy/gemini-4-neon', {}, parsed('agy/*=mid'))).toBe('mid')
  })

  test('pi on this machine: a local server by its provider', () => {
    expect(tierOf('pi.spark/inkling-2-mini-tf-v3', { local: true }, [])).toBe('local')
  })

  test('pi: a free model by its :free name, and a priced one by its output price', () => {
    expect(tierOf('pi.commandcode/recursive/flint-v1.1:free', { free: 'name' }, [])).toBe('free')
    expect(tierOf('opencode.opencode-go/deepseek-v4.1-flash', { cost: { input: 0.834, output: 2.501 } }, [])).toBe('mid')
  })

  test('OpenCode: a model that costs nothing is free', () => {
    expect(tierOf('opencode.opencode/hy4-flash-free', { free: 'cost', cost: { input: 0, output: 0 } }, [])).toBe('free')
  })
})

describe('models.tiers: the setting', () => {
  test('the default is the default text, read at this machine', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.get(TIERS_KEY)).toBe(TIERS_DEFAULT)
    expect(s.tiers()).toEqual(parsed(TIERS_DEFAULT))
    expect(s.tiers()).toHaveLength(4)
  })

  test('a refused value is refused with the reason, and the value kept stays', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(TIERS_KEY, 'claude=gold', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('not "gold"') })
    expect(s.get(TIERS_KEY)).toBe(TIERS_DEFAULT)
  })

  test('the stored text is the parsed one: lowercased, in the order written; off keeps no entry', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(TIERS_KEY, 'Pi.Spark/*=LOCAL,  claude*/*opus*=top', 'all').ok).toBe(true)
    expect(s.get(TIERS_KEY)).toBe('pi.spark/*=local, claude*/*opus*=top')
    expect(s.tiers()).toEqual([
      { pattern: 'pi.spark/*', tier: 'local' },
      { pattern: 'claude*/*opus*', tier: 'top' },
    ])
    expect(s.set(TIERS_KEY, 'OFF', 'all').ok).toBe(true)
    expect(s.get(TIERS_KEY)).toBe('off')
    expect(s.tiers()).toEqual([])
  })

  test('this machine reads its own value, else Everywhere’s, else the default', () => {
    const everywhere = new Settings({ everywhere: { [TIERS_KEY]: 'pi.spark/*=local' }, machine: {}, spaces: {} })
    expect(everywhere.tiers()).toEqual([{ pattern: 'pi.spark/*', tier: 'local' }])
    expect(everywhere.set(TIERS_KEY, 'opencode/*=mid', 'machine').ok).toBe(true)
    expect(everywhere.tiers()).toEqual([{ pattern: 'opencode/*', tier: 'mid' }])
    expect(everywhere.set(TIERS_KEY, null, 'machine').ok).toBe(true)
    expect(everywhere.tiers()).toEqual([{ pattern: 'pi.spark/*', tier: 'local' }])
  })

  test('a space cannot set it: only Everywhere and this machine', () => {
    const s = new Settings({ everywhere: {}, machine: {}, spaces: {} })
    expect(s.set(TIERS_KEY, 'pi=local', { space: 'gtm' })).toMatchObject({ ok: false })
    expect(s.get(TIERS_KEY)).toBe(TIERS_DEFAULT)
  })

  test('a stored value that can not be read is dropped at load, so the default applies', () => {
    const s = new Settings({ everywhere: {}, machine: { [TIERS_KEY]: 'claude=gold' }, spaces: {} })
    expect(s.get(TIERS_KEY)).toBe(TIERS_DEFAULT)
    expect(s.tiers()).toEqual(parsed(TIERS_DEFAULT))
  })
})
