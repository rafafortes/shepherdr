// What a restart says and offers: the hint once Settings say other than what an agent runs on, a harness in words,
// and what an agent taking over on another CLI is told.
import { describe, expect, test } from 'bun:test'
import { fitHarness, harnessProblem, harnessWords, launchHarness, restartInfo, recentChat, restartHint, sameHarness } from '../server/live/restart.ts'
import { setModels, TABLE } from '../server/live/models.ts'
import { movedCardWords, restartLine, resumedLine } from '../server/live/prompts.ts'

describe('the restart hint', () => {
  test('says the first that differs: the CLI, the model, the effort', () => {
    expect(restartHint({ kind: 'claude' }, undefined, { kind: 'codex' })).toEqual({ on: 'Claude Code', want: 'Codex' })
    expect(restartHint({ kind: 'claude', model: 'Opus 5.5' }, undefined, { kind: 'claude', model: 'claude-sonnet-5-5' })).toEqual({ on: 'Opus 5.5', want: 'Sonnet 5.5' })
    expect(restartHint({ kind: 'claude', effort: 'high' }, undefined, { kind: 'claude' })).toEqual({ on: 'high effort', want: 'default effort' })
    expect(restartHint({ kind: 'claude', model: '' }, undefined, { kind: 'claude', model: 'claude-opus-5-5' })).toEqual({ on: "Claude Code's default model", want: 'Opus 5.5' })
  })

  test('none while they agree, a model by its name or id, a level as its model takes it', () => {
    expect(restartHint({ kind: 'claude', model: 'Opus 5.5', effort: 'high' }, undefined, { kind: 'claude', model: 'claude-opus-5-5', effort: 'high' })).toBeUndefined()
    expect(restartHint({ kind: 'claude', model: '', effort: '' }, undefined, { kind: 'claude' })).toBeUndefined()
    expect(sameHarness({ kind: 'claude', effort: 'ultra' }, { kind: 'claude', effort: 'max' })).toBe(true)
  })

  test('none while Settings say what they said when it started: a pick of its own is no change of Settings', () => {
    // started on Settings' Opus, then switched to Sonnet in the chat's + menu
    expect(restartHint({ kind: 'claude', model: 'Sonnet 5.5' }, { kind: 'claude', model: 'claude-opus-5-5' }, { kind: 'claude', model: 'claude-opus-5-5' })).toBeUndefined()
    // Settings changed since
    expect(restartHint({ kind: 'claude', model: 'Sonnet 5.5' }, { kind: 'claude', model: 'claude-opus-5-5' }, { kind: 'codex' })).toEqual({ on: 'Claude Code', want: 'Codex' })
  })
})

describe('a harness', () => {
  test('in words, and as Shepherdr passes it', () => {
    expect(harnessWords({ kind: 'codex' })).toBe('Codex')
    expect(harnessWords({ kind: 'claude', model: 'sonnet', effort: 'high' })).toBe('Claude Code (Sonnet 5.5, high)')
    expect(harnessWords({ kind: 'claude', effort: 'xhigh' })).toBe('Claude Code (xhigh)')
    expect(fitHarness({ kind: 'claude', model: 'Opus 5.5', effort: 'default' })).toEqual({ kind: 'claude', model: 'claude-opus-5-5' })
    expect(fitHarness({ kind: 'claude', model: 'default', effort: '' })).toEqual({ kind: 'claude' })
  })
})

describe('what the agent is told', () => {
  test('another CLI takes over: who ran it, a task its commits and changes, the chat so far', () => {
    const chat = recentChat(
      [
        { id: '1', who: 'you', text: 'The brief', at: 1 },
        { id: '2', who: 'you', text: 'Use blue', at: 2 },
        { id: '3', who: 'agent', text: 'On it', at: 3 },
        { id: '4', who: 'agent', card: { id: 'c', text: 'Restarted' }, at: 4 },
      ] as never,
      'Claude Code',
      'The brief',
    )
    expect(chat).toBe('Human: Use blue\n\nClaude Code: On it')
    const task = restartLine({ from: 'Claude Code', to: 'Codex (GPT-6-Sol, high)', chat, commits: 'a1 Add x', changes: '' })
    expect(task).toContain('restarted this task on Codex (GPT-6-Sol, high). Claude Code ran it until now')
    expect(task).toContain('same worktree and branch')
    expect(task).toContain('Commits on the branch so far:\na1 Add x')
    expect(task).toContain('Uncommitted changes:\nnone')
    expect(task).toContain('Human: Use blue')
    const coord = restartLine({ from: 'Claude Code', to: 'Codex', chat })
    expect(coord).toContain('restarted this chat on Codex')
    expect(coord).not.toContain('Commits')
  })

  test('its own CLI resumes: carry on, or say nothing', () => {
    expect(resumedLine('Claude Code (Opus 5.5, high)')).toContain('<no-reply>restarted</no-reply>')
  })

  test('a move for its priority says so, to the same CLI that resumes and to another that takes over, and never says the human did it', () => {
    const move = { priority: 'critical', by: 'the human', why: '  main is red,\nthree tasks wait on it. ' } as const
    // the reason on one line, no full stop doubled, the person named
    const same = resumedLine('Claude Code (Opus 5.5, max)', undefined, move)
    expect(same).toContain('Shepherdr moved you to Claude Code (Opus 5.5, max) because its priority is now critical, set by the human: main is red, three tasks wait on it:')
    expect(same).toContain('Your session is as it was')
    expect(same).toContain('<no-reply>moved</no-reply>')
    expect(same).not.toContain('restarted')
    const other = restartLine({ from: 'Claude Code', to: 'pi (spark, low)', chat: 'Human: Use blue', commits: 'a1 Add x', changes: '', moved: move })
    expect(other).toContain('Shepherdr moved this task to pi (spark, low) because its priority is now critical, set by the human: main is red, three tasks wait on it. Claude Code ran it until now')
    expect(other).toContain('Commits on the branch so far:\na1 Add x')
    expect(other).not.toContain('the human restarted')
    expect(other).not.toContain('back to its primary')
    // a move with no person or no reason named says what it has
    expect(resumedLine('pi', undefined, { priority: 'high' })).toContain('because its priority is now high: a priority has models of its own')
    expect(restartLine({ from: 'Codex', to: 'pi', chat: '', commits: '', moved: { priority: 'high', why: 'wanted' } })).toContain('because its priority is now high: wanted. Codex ran it until now')
    // the card in the chat
    expect(movedCardWords('pi (spark, low)', move)).toBe('Moved to pi (spark, low): its priority is critical now (main is red, three tasks wait on it)')
    expect(movedCardWords('pi', { priority: 'high', by: 'the coordinator' })).toBe('Moved to pi: its priority is high now')
  })
})

describe('visible launch settings and supported restart choices', () => {
  test('both roles keep recorded launch separate from inherited Settings', () => {
    for (const role of ['task', 'coordinator'] as const) {
      const info = restartInfo({ role, on: { kind: 'codex' }, want: { kind: 'claude', model: 'sonnet', effort: 'high' }, kinds: ['claude', 'codex'], working: true })
      expect(info.on).toEqual({ kind: 'codex' })
      expect(info.want).toEqual({ kind: 'claude', model: 'claude-sonnet-5-5', effort: 'high' })
      expect(info.clis.find((c) => c.kind === 'claude')).toMatchObject({ defaultModel: 'claude-opus-5-5', defaultEffort: 'medium' })
    }
  })
  test('launch metadata matches CLI flags, including unsupported and rounded effort', () => {
    expect(launchHarness({ kind: 'gemini', model: 'saved-only', effort: 'high' })).toEqual({ kind: 'gemini' })
    expect(launchHarness({ kind: 'codex', model: 'gpt-6-luna', effort: 'ultra' })).toEqual({ kind: 'codex', model: 'gpt-6-luna', effort: 'max' })
    expect(launchHarness({ kind: 'claude', model: 'default', effort: 'default' })).toEqual({ kind: 'claude' })
  })
  test('recognized older launch models remain selectable with their own effort defaults', () => {
    const old = { id: 'claude-opus-old', label: 'Older Opus', efforts: ['low', 'high'], effort: 'high' }
    setModels('claude', { ...TABLE.claude!, others: [old] })
    try {
      const info = restartInfo({ role: 'task', on: { kind: 'claude', model: old.id }, want: { kind: 'claude' }, kinds: ['claude'], working: false })
      expect(info.clis[0]!.models).toContainEqual({ id: old.id, label: old.label, efforts: old.efforts, defaultEffort: 'high' })
      expect(info.clis[0]!.models!.find((m) => m.id === 'claude-fable-5-1')?.defaultEffort).toBe('high')
      expect(harnessProblem({ kind: 'claude', model: old.id })).toBeUndefined()
    } finally {
      setModels('claude', undefined)
    }
  })
  test('unavailable models, cross-CLI models, and unsupported effort are refused instead of rounded', () => {
    expect(harnessProblem({ kind: 'codex', model: 'retired-model' })).toContain('no available model')
    expect(harnessProblem({ kind: 'codex', model: 'claude-opus-5-5' })).toContain('no available model')
    expect(harnessProblem({ kind: 'codex', model: 'gpt-6-luna', effort: 'ultra' })).toContain('does not support')
    expect(harnessProblem({ kind: 'gemini', effort: 'high' })).toContain('does not support')
    expect(harnessProblem({ kind: 'gemini', model: 'default', effort: 'default' })).toContain('no chat log reader')
    expect(harnessProblem({ kind: 'pi', model: 'provider/model', effort: 'high' })).toBeUndefined()
    expect(harnessProblem({ kind: 'codex', effort: 'high' })).toBeUndefined()
  })
})

test('the restart sheet offers a live switch only for an idle agent whose CLI has one', () => {
  // claude, pi and codex switch through their own commands (SHE-45); opencode and agy keep the restart
  const base = { role: 'task' as const, want: { kind: 'claude' }, kinds: ['claude', 'codex', 'pi', 'opencode', 'agy'] }
  expect(restartInfo({ ...base, on: { kind: 'claude' }, working: false }).live).toBe(true)
  expect(restartInfo({ ...base, on: { kind: 'pi' }, working: false }).live).toBe(true)
  expect(restartInfo({ ...base, on: { kind: 'codex' }, working: false }).live).toBe(true)
  expect(restartInfo({ ...base, on: { kind: 'opencode' }, working: false }).live).toBe(false)
  expect(restartInfo({ ...base, on: { kind: 'agy' }, working: false }).live).toBe(false)
  // a working agent's turn is never cut for a switch: the restart path stays
  expect(restartInfo({ ...base, on: { kind: 'claude' }, working: true }).live).toBe(false)
})

test('restart offers readable chat kinds, including when the current agent has no reader', () => {
  const info = restartInfo({ role: 'task', on: { kind: 'cursor' }, want: { kind: 'codex' }, kinds: ['cursor', 'gemini', 'agy', 'claude', 'codex', 'pi'], working: false })
  expect(info.on.kind).toBe('cursor')
  expect(info.clis.map((c) => c.kind)).toEqual(['agy', 'claude', 'codex', 'pi'])
  expect(harnessProblem({ kind: 'cursor' })).toContain('Headless review support is separate')
})
