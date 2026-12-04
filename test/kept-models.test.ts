// models.minPriority's text (shared/kept-models.ts): what it reads, what it refuses and how a model entry wins over its
// provider's, and the chooser's rule (choose.ts) on a chain: a task below a kept model's level skips it as blocked, for
// that task alone, and a task at or above the level, or one whose human picked the model, runs on it.
import { describe, expect, test } from 'bun:test'
import { formatMinPriority, keptFor, keptLevelWords, mayRun, parseMinPriority, type KeptEntry } from '../shared/kept-models.ts'
import { blockedWords, choose, type Blocked, type Option, waitShort, waitWords } from '../server/live/engine/choose.ts'
import { MAX_CAP_ENTRIES } from '../shared/model-caps.ts'

describe('models.minPriority reads a text of entries: provider or model, =high or =critical', () => {
  test('off, empty and blank are no entries', () => {
    expect(parseMinPriority('')).toEqual({ ok: true, entries: [] })
    expect(parseMinPriority('  OFF ')).toEqual({ ok: true, entries: [] })
    expect(parseMinPriority('   ')).toEqual({ ok: true, entries: [] })
  })

  test('a model, a provider and a CLI, each with its level, lowercased and in the order written', () => {
    const p = parseMinPriority('Claude/Claude-Haiku-5-5=High, pi.anthropic=critical,  claude-ceo=high')
    expect(p).toEqual({
      ok: true,
      entries: [
        { pattern: 'claude/claude-haiku-5-5', level: 'high' },
        { pattern: 'pi.anthropic', level: 'critical' },
        { pattern: 'claude-ceo', level: 'high' },
      ],
    })
  })

  test('refuses a level that is not high or critical, with the entry named', () => {
    for (const bad of ['claude=normal', 'claude=2', 'claude=', 'claude=urgent']) {
      const r = parseMinPriority(bad)
      expect(r.ok).toBe(false)
      if (!r.ok) expect(r.error).toContain('needs a level, high or critical')
    }
  })

  test('refuses a pattern that is no provider or model, a missing "=", an empty entry, and a pattern given twice', () => {
    expect(parseMinPriority('claude/ =high').ok).toBe(false)
    expect(parseMinPriority('Haiku 5.5=high').ok).toBe(false)
    expect(parseMinPriority('claude').ok).toBe(false)
    expect(parseMinPriority('claude=high,,pi=high').ok).toBe(false)
    const twice = parseMinPriority('claude/claude-haiku-5-5=high, CLAUDE/Claude-Haiku-5-5=critical')
    expect(twice.ok).toBe(false)
    if (!twice.ok) expect(twice.error).toContain('is set twice')
  })

  test('refuses more entries than a setting holds', () => {
    const many = Array.from({ length: MAX_CAP_ENTRIES + 1 }, (_, i) => `m${i}=high`).join(', ')
    expect(parseMinPriority(many).ok).toBe(false)
  })

  test('formats back to the text it reads', () => {
    const entries: KeptEntry[] = [
      { pattern: 'claude/claude-haiku-5-5', level: 'high' },
      { pattern: 'pi.anthropic', level: 'critical' },
    ]
    expect(formatMinPriority(entries)).toBe('claude/claude-haiku-5-5=high, pi.anthropic=critical')
    expect(formatMinPriority([])).toBe('')
  })
})

describe('a model entry wins over its provider entry, and a level says what runs where', () => {
  const entries: KeptEntry[] = [
    { pattern: 'claude', level: 'critical' },
    { pattern: 'claude/claude-haiku-5-5', level: 'high' },
  ]

  test('keptFor: the model entry of a key first, else its provider or CLI', () => {
    expect(keptFor(entries, 'claude/claude-haiku-5-5')?.level).toBe('high')
    expect(keptFor(entries, 'claude/claude-opus-5-5')?.level).toBe('critical')
    expect(keptFor(entries, 'pi.anthropic/claude-haiku-5-5')).toBeUndefined()
  })

  test('mayRun: a task runs on a model kept for a level at or above that level only', () => {
    const high = { pattern: 'x', level: 'high' } as KeptEntry
    expect(mayRun('normal', high)).toBe(false)
    expect(mayRun('high', high)).toBe(true)
    expect(mayRun('critical', high)).toBe(true)
    expect(keptLevelWords('high')).toBe('high priority and above')
    expect(keptLevelWords('critical')).toBe('critical priority')
  })
})

describe('the chooser: a model kept for a higher level is blocked for a task below it, alone', () => {
  const kept = (entries: KeptEntry[]) => (key: string) => keptFor(entries, key)
  const opt = (key: string, label?: string, allow?: true): Option<string> => ({ harness: key, key, ...(label ? { label } : {}), ...(allow ? { allow } : {}) })

  test('a normal task skips the kept primary to its backup, and says why when it waits', () => {
    const entries = [{ pattern: 'claude/claude-haiku-5-5', level: 'high' as const }]
    const c = choose<string>({
      space: 's',
      options: [opt('claude/claude-haiku-5-5', 'Claude Code · Haiku 5.5'), opt('codex/gpt-5-5')],
      runs: [],
      machine: [],
      own: [],
      level: 'normal',
      kept: kept(entries),
    })
    expect('harness' in c && c.harness).toBe('codex/gpt-5-5')
    const only = choose<string>({ space: 's', options: [opt('claude/claude-haiku-5-5', 'Claude Code · Haiku 5.5')], runs: [], machine: [], own: [], level: 'normal', kept: kept(entries) })
    expect('wait' in only && only.wait[0]?.kept).toEqual({ level: 'high', pattern: 'claude/claude-haiku-5-5', label: 'Claude Code · Haiku 5.5' })
    expect('wait' in only && only.wait[0]?.why).toBe('blocked')
  })

  test('a task at the level runs on the kept model; a task the human chose for it runs on it too', () => {
    const entries = [{ pattern: 'claude/claude-haiku-5-5', level: 'high' as const }]
    const high = choose<string>({ space: 's', options: [opt('claude/claude-haiku-5-5')], runs: [], machine: [], own: [], level: 'high', kept: kept(entries) })
    expect('harness' in high).toBe(true)
    const chosen = choose<string>({ space: 's', options: [opt('claude/claude-haiku-5-5', undefined, true)], runs: [], machine: [], own: [], level: 'normal', kept: kept(entries) })
    expect('harness' in chosen).toBe(true)
  })

  test('a coordinator (no level) is outside the rule', () => {
    const entries = [{ pattern: 'claude/claude-haiku-5-5', level: 'critical' as const }]
    const c = choose<string>({ space: 's', options: [opt('claude/claude-haiku-5-5')], runs: [], machine: [], own: [], kept: kept(entries) })
    expect('harness' in c).toBe(true)
  })

  test('a kept model is never waited for: with a full backup, the task waits for the backup, not for the kept primary', () => {
    const entries = [{ pattern: 'claude/claude-haiku-5-5', level: 'high' as const }]
    const c = choose<string>({
      space: 's',
      options: [opt('claude/claude-haiku-5-5'), opt('codex/gpt-5-5')],
      runs: [{ key: 'codex/gpt-5-5', space: 's', role: 'task', id: 'X-1' }],
      machine: [{ pattern: 'codex', max: 1 }],
      own: [],
      level: 'normal',
      kept: kept(entries),
    })
    expect('wait' in c && c.wait.map((b) => b.why)).toEqual(['full'])
  })
})

describe('a model kept for a priority reads in the wait words, beside the caps', () => {
  const keptB: Blocked<string> = { harness: 'a', why: 'blocked', name: 'claude/claude-haiku-5-5', kept: { level: 'high', pattern: 'claude/claude-haiku-5-5', label: 'Claude Code · Haiku 5.5' } }
  const zeroB: Blocked<string> = { harness: 'b', why: 'blocked', name: 'codex', cap: { scope: 'machine', count: 0, max: 0 } }

  test('one kept model: its label and level, in the wait list and the short line', () => {
    expect(waitWords([keptB])).toBe('a (kept for high priority and above)')
    expect(waitShort([keptB])).toBe('claude-haiku-5-5 kept for high')
  })

  test('kept beside a 0: the words say both, and the row is not "0 allowed" alone', () => {
    expect(blockedWords([keptB, zeroB])).toEqual({
      is: 'blocked (0 allowed, or kept for a higher priority)',
      fix: 'change its agent, a limit, the models kept, or raise the task',
      at: ' in Settings',
      row: 'Blocked: every model it may use is 0 allowed, or kept for a higher priority',
    })
    expect(blockedWords([keptB]).row).toBe('Claude Code · Haiku 5.5 is kept for high priority and above')
  })
})
