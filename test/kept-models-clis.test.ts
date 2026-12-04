// models.minPriority per chat CLI (SHE-212): the rule is the same for every CLI, but each CLI names its models its own way, and
// a pattern must match the key the engine reads for a run on that CLI. One case per CLI: Claude Code (claude, and a profile's
// claude-ceo), pi (pi.anthropic), OpenCode (opencode.opencode-go), Antigravity (agy) and Codex (codex). Each names its model
// (claude-haiku-5-5 where the CLI has it), keeps it by its model entry and by its provider or CLI entry, and is refused below.
import { describe, expect, test } from 'bun:test'
import { choose, type Option } from '../server/live/engine/choose.ts'
import { keyOf } from '../server/live/models-summary.ts'
import { keptFor, parseMinPriority } from '../shared/kept-models.ts'

const CASES = [
  { cli: 'Claude Code', kind: 'claude', model: 'claude-haiku-5-5', key: 'claude/claude-haiku-5-5', provider: 'claude' },
  { cli: 'Claude Code (ceo)', kind: 'claude-ceo', model: 'claude-haiku-5-5', key: 'claude-ceo/claude-haiku-5-5', provider: 'claude-ceo' },
  { cli: 'pi', kind: 'pi', model: 'anthropic/claude-haiku-5-5', key: 'pi.anthropic/claude-haiku-5-5', provider: 'pi.anthropic' },
  { cli: 'OpenCode', kind: 'opencode', model: 'opencode-go/claude-haiku-5-5', key: 'opencode.opencode-go/claude-haiku-5-5', provider: 'opencode.opencode-go' },
  { cli: 'Antigravity', kind: 'agy', model: 'claude-haiku-5-5', key: 'agy/claude-haiku-5-5', provider: 'agy' },
  { cli: 'Codex', kind: 'codex', model: 'gpt-5-5', key: 'codex/gpt-5-5', provider: 'codex' },
] as const

describe('models.minPriority names a model the way each CLI keys its runs', () => {
  for (const c of CASES) {
    test(`${c.cli}: its key is ${c.key}; a model entry keeps it, and its provider or CLI entry keeps it too`, () => {
      expect(keyOf(c.kind, c.model)).toBe(c.key)
      const byModel = parseMinPriority(`${c.key}=high`)
      expect(byModel.ok && keptFor(byModel.entries, c.key)?.level).toBe('high')
      const byProvider = parseMinPriority(`${c.provider}=critical`)
      expect(byProvider.ok && keptFor(byProvider.entries, c.key)?.level).toBe('critical')
    })

    test(`${c.cli}: a normal task skips it to its next backup, a high one runs on it`, () => {
      const entries = parseMinPriority(`${c.key}=high`)
      if (!entries.ok) throw new Error('bad text')
      const options: Option<string>[] = [
        { harness: 'primary', key: c.key, label: `${c.cli} · ${c.model}` },
        { harness: 'backup', key: c.kind === 'codex' ? 'claude/claude-opus-5-5' : 'codex/gpt-5-5', label: 'a backup' },
      ]
      const kept = (key: string) => keptFor(entries.entries, key)
      expect(choose<string>({ space: 's', options, runs: [], machine: [], own: [], level: 'normal', kept })).toMatchObject({ harness: 'backup', index: 1 })
      expect(choose<string>({ space: 's', options, runs: [], machine: [], own: [], level: 'high', kept })).toMatchObject({ harness: 'primary', index: 0 })
    })
  }
})

describe('the kept-model picker builds CLI, provider and model choices from keepable', () => {
  test('groups single-account CLIs and multi-provider harnesses, with readable labels', async () => {
    const { buildKeptPicker } = await import('../shared/kept-models.ts')
    const keepable = [
      { pattern: 'claude', words: 'Claude Code' },
      { pattern: 'claude/claude-haiku-5-5', words: 'Claude Code · Haiku 5.5' },
      { pattern: 'claude-ceo', words: 'Claude Code (ceo)' },
      { pattern: 'claude-ceo/claude-opus-5-5', words: 'Claude Code (ceo) · Opus 5.5' },
      { pattern: 'pi.anthropic', words: 'pi · Anthropic API' },
      { pattern: 'pi.anthropic/claude-haiku-5-5', words: 'pi · Anthropic API · Haiku 5.5' },
      { pattern: 'pi.spark', words: 'pi · Spark (local)' },
      { pattern: 'pi.spark/qwen3.8-flash', words: 'pi · Spark (local) · Qwen 3.8 Flash' },
      { pattern: 'opencode.opencode-go', words: 'OpenCode · OpenCode Go' },
      { pattern: 'opencode.opencode-go/deepseek-v4.1-flash', words: 'OpenCode · OpenCode Go · DeepSeek V4.1 Flash' },
    ]
    const clis = buildKeptPicker(keepable)
    expect(clis.map((c) => c.id)).toEqual(['claude', 'claude-ceo', 'pi', 'opencode'])
    expect(clis[0]).toMatchObject({ label: 'Claude Code', whole: 'claude' })
    expect(clis[0].models).toEqual([{ pattern: 'claude/claude-haiku-5-5', label: 'Haiku 5.5' }])
    expect(clis[1]).toMatchObject({ label: 'Claude Code (ceo)', whole: 'claude-ceo' })
    const pi = clis[2]
    expect(pi?.label).toBe('pi')
    expect(pi?.providers?.map((p) => [p.pattern, p.label])).toEqual([
      ['pi.anthropic', 'Anthropic API'],
      ['pi.spark', 'Spark (local)'],
    ])
    expect(pi?.providers?.[0]?.models).toEqual([{ pattern: 'pi.anthropic/claude-haiku-5-5', label: 'Haiku 5.5' }])
    const oc = clis[3]
    expect(oc?.label).toBe('OpenCode')
    expect(oc?.providers?.[0]).toMatchObject({ pattern: 'opencode.opencode-go', label: 'OpenCode Go' })
  })
})
