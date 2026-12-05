// tasks.contextFilesByModel and tasks.hostRulesByModel as texts: the entries they hold, what a bad one says, how a model key
// picks its entry (its own model's, else its provider's, else nothing), and how a text is kept. The patterns are those of
// models.maxAtOnce, so the cases that matter there matter here too.
import { describe, expect, test } from 'bun:test'

const { byModel, CONTEXT_BY_MODEL_HINT, CONTEXT_FILES, formatByModel, parseContextFilesByModel, parseHostRulesByModel, RULES_BY_MODEL_HINT } = await import('../server/live/context-by-model.ts')

/** the entries of a text that must be good: fail with the refusal rather than tell TypeScript to trust it */
function levels(text: string) {
  const p = parseContextFilesByModel(text)
  if (!p.ok) throw new Error(p.error)
  return p.entries
}
function rules(text: string) {
  const p = parseHostRulesByModel(text)
  if (!p.ok) throw new Error(p.error)
  return p.entries
}
const refusal = (p: { ok: boolean; error?: string }) => (p.ok ? undefined : (p as { error: string }).error)

describe('the levels', () => {
  test('all, worktree and project, in that order of narrowing', () => {
    expect([...CONTEXT_FILES]).toEqual(['all', 'worktree', 'project'])
  })
})

describe('tasks.contextFilesByModel: pattern=level entries', () => {
  test('a provider, a model and a single-account harness, each with its level; patterns and levels are lowercased', () => {
    expect(levels('pi.spark/inkling-2-mini-tf-v3=project, Claude=Worktree, PI.Radeon=ALL')).toEqual([
      { pattern: 'pi.spark/inkling-2-mini-tf-v3', value: 'project' },
      { pattern: 'claude', value: 'worktree' },
      { pattern: 'pi.radeon', value: 'all' },
    ])
  })

  test('empty, off and none are no entries', () => {
    for (const text of ['', '  ', 'off', 'OFF', 'none']) expect(levels(text)).toEqual([])
  })

  test('a level that is none of the three is refused, naming the pattern and the choices', () => {
    const error = refusal(parseContextFilesByModel('pi.spark=everything'))
    expect(error).toContain('pi.spark needs all, worktree, project, not "everything"')
    expect(error).toContain(CONTEXT_BY_MODEL_HINT)
    expect(refusal(parseContextFilesByModel('pi.spark='))).toContain('not "nothing"')
  })

  test('an entry that is not pattern=level, an empty entry, a pattern that is no provider or model, and a repeat are refused', () => {
    expect(refusal(parseContextFilesByModel('pi.spark'))).toContain('"pi.spark" is not pattern=value')
    expect(refusal(parseContextFilesByModel('pi.spark=project,'))).toContain('An entry is empty')
    expect(refusal(parseContextFilesByModel('pi.spark=project,,claude=all'))).toContain('An entry is empty')
    expect(refusal(parseContextFilesByModel('=project'))).toContain('is no provider or model')
    expect(refusal(parseContextFilesByModel('/etc/x=project'))).toContain('/etc/x is no provider or model')
    expect(refusal(parseContextFilesByModel('pi spark=project'))).toContain('pi spark is no provider or model')
    expect(refusal(parseContextFilesByModel('pi.spark=project, PI.SPARK=all'))).toContain('pi.spark is set twice')
  })

  test('at most 200 entries', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => `pi.p${i}=project`).join(', ')
    expect(levels(many(200))).toHaveLength(200)
    expect(refusal(parseContextFilesByModel(many(201)))).toContain('At most 200 entries')
  })
})

describe('tasks.hostRulesByModel: pattern=path entries', () => {
  test('an absolute path keeps its case, its spaces and any later =; a pattern is lowercased', () => {
    expect(rules('PI.Spark/Inkling-2=/Home/You/Task Rules=v2.md, claude=/etc/rules.md')).toEqual([
      { pattern: 'pi.spark/inkling-2', value: '/Home/You/Task Rules=v2.md' },
      { pattern: 'claude', value: '/etc/rules.md' },
    ])
  })

  test('none and off mean no file for that model: an entry of its own, with the value empty', () => {
    expect(rules('claude=none, pi.spark=OFF')).toEqual([
      { pattern: 'claude', value: '' },
      { pattern: 'pi.spark', value: '' },
    ])
    expect(rules('off')).toEqual([])
    expect(rules('')).toEqual([])
  })

  test('a relative path, a ~ path, a null character, a path past 4096 characters and an empty one are refused, with the words of the setting', () => {
    for (const bad of ['rules.md', '~/rules.md', './rules.md', 'a\0b', `/${'x'.repeat(4100)}`, '']) {
      const error = refusal(parseHostRulesByModel(`pi.spark=${bad}`))
      expect(error).toContain('pi.spark needs the absolute path of a text file, or none')
      expect(error).toContain(RULES_BY_MODEL_HINT)
    }
    // default is not a word of this setting (it would be read as the base key's "no file", which is no entry here)
    expect(refusal(parseHostRulesByModel('pi.spark=default'))).toContain('needs the absolute path')
  })

  test('a path with a comma splits into entries and is refused: the words say a path has no comma', () => {
    const error = refusal(parseHostRulesByModel('pi.spark=/home/you/rules, v2.md'))
    expect(error).toContain('"v2.md" is not pattern=value')
    expect(error).toContain('with no comma in it')
  })

  test('an entry that is not pattern=path, a bad pattern and a repeat are refused', () => {
    expect(refusal(parseHostRulesByModel('/etc/rules.md'))).toContain('is not pattern=value')
    expect(refusal(parseHostRulesByModel('Pi Spark=/etc/rules.md'))).toContain('is no provider or model')
    expect(refusal(parseHostRulesByModel('claude=/a.md, claude=none'))).toContain('claude is set twice')
  })
})

describe('keeping a text', () => {
  test('entries are written back with lowercase patterns and levels, none for no file, in their order; no entries are empty', () => {
    expect(formatByModel(levels('PI.spark/X-1=Project,claude=worktree'))).toBe('pi.spark/x-1=project, claude=worktree')
    expect(formatByModel(rules('Claude=NONE, pi.spark=/A/B.md'))).toBe('claude=none, pi.spark=/A/B.md')
    expect(formatByModel([])).toBe('')
  })

  test('what is written back reads as the same entries', () => {
    const text = 'pi.spark/inkling-2-mini-tf-v3=/home/you/a=b.md, claude=none'
    expect(rules(formatByModel(rules(text)))).toEqual(rules(text))
  })

  test('context files round-trip: format then parse gives the same entries', () => {
    const text = 'PI.spark/Inkling-2=project, claude=worktree, opencode.opencode-go=all'
    expect(levels(formatByModel(levels(text)))).toEqual(levels(text))
  })
})

describe('the entry a model key picks', () => {
  const entries = levels('pi.spark=worktree, pi.spark/inkling-2-mini-tf-v3=project, claude=all, claude/claude-opus-5-5=worktree')

  test('its own model’s entry first', () => {
    expect(byModel(entries, 'pi.spark/inkling-2-mini-tf-v3')).toBe('project')
    expect(byModel(entries, 'claude/claude-opus-5-5')).toBe('worktree')
  })

  test('else its provider’s: every other model of pi’s spark provider, every other Claude Code model', () => {
    expect(byModel(entries, 'pi.spark/qwen3.8-flash-next-mlx4-mtp-tensorfold')).toBe('worktree')
    expect(byModel(entries, 'claude/claude-sonnet-5-5')).toBe('all')
  })

  test('the order of the entries does not decide: the model wins whichever is written first', () => {
    expect(byModel(levels('pi.spark/inkling-2-mini-tf-v3=project, pi.spark=all'), 'pi.spark/inkling-2-mini-tf-v3')).toBe('project')
    expect(byModel(levels('pi.spark=all, pi.spark/inkling-2-mini-tf-v3=project'), 'pi.spark/inkling-2-mini-tf-v3')).toBe('project')
  })

  test('a key with a capital matches its lowercase pattern, as a model of the CLI’s list does in models.maxAtOnce', () => {
    expect(byModel(levels('pi.spark/qwen3.8-27b=project'), 'pi.spark/Qwen3.8-27B')).toBe('project')
  })

  test('nothing for a model no entry covers, and a provider of another harness is no match: pi.spark is not opencode.spark', () => {
    expect(byModel(entries, 'pi.radeon/x')).toBeUndefined()
    expect(byModel(entries, 'codex/gpt-6-sol')).toBeUndefined()
    expect(byModel(entries, 'opencode.spark/inkling-2-mini-tf-v3')).toBeUndefined()
    expect(byModel([], 'claude/claude-opus-5-5')).toBeUndefined()
  })

  test('a bare harness is a provider only where the key has no provider after it, as in models.maxAtOnce: pi alone covers no pi model', () => {
    expect(byModel(levels('pi=project'), 'pi.spark/inkling-2-mini-tf-v3')).toBeUndefined()
    expect(byModel(levels('pi=project'), 'pi/unknown')).toBe('project')
  })

  test('a model with no file (an empty value) is an answer of its own, not "no entry"', () => {
    const files = rules('claude=/etc/rules.md, claude/claude-opus-5-5=none')
    expect(byModel(files, 'claude/claude-opus-5-5')).toBe('')
    expect(byModel(files, 'claude/claude-sonnet-5-5')).toBe('/etc/rules.md')
  })
})
