// A role's model chain is rewritten as one scoped write: a move carries each CLI with its own model and effort, an insert
// starts on the chosen CLI, and a refused entry leaves every position as it was.
import { describe, expect, test } from 'bun:test'
import { effortFor, findModel, knowsModels } from '../server/live/models.ts'
import { chainPairs, kindOf, Settings } from '../server/live/settings.ts'

const fresh = (seed: Partial<{ everywhere: Record<string, string>; machine: Record<string, string>; spaces: Record<string, Record<string, string>> }> = {}) =>
  new Settings({ everywhere: {}, machine: {}, spaces: {}, ...seed })
const mixed = () =>
  fresh({
    everywhere: {
      'task.agent': 'Claude Code',
      'task.model': 'claude-opus-5-5',
      'task.effort': 'high',
      'task.fallback': 'Codex',
      'backup.model': 'gpt-6-sol',
      'backup.effort': 'xhigh',
      'task.fallback2': 'pi',
      'task.fallback2Model': 'opencode-go/deepseek-v4.1-flash',
      'task.fallback2Effort': 'medium',
      'task.fallback3': 'OpenCode',
      'task.fallback3Model': 'opencode-go/hungerg-free',
      'task.fallback3Effort': 'default',
      'task.fallback4': 'Antigravity',
      'task.fallback4Model': 'gemini-4-hydrogen',
      'task.fallback4Effort': 'default',
    },
  })
const chain = (s: Settings, role: 'task' | 'coordinator' | 'reviewer' | 'advisor' = 'task', space?: string) => s.chainAt(role, space ? { space } : 'all')
/** a position with no entry, and so many of them (a chain is a primary and ten backups: eleven positions) */
const OFF = { cli: 'off', model: 'default', effort: 'default' }
const offs = (n: number) => Array.from({ length: n }, () => OFF)
const POSITIONS = 11

describe('a model chain moves and inserts whole entries', () => {
  test('a mixed chain keeps every CLI with its own model and effort when an entry moves to Primary', () => {
    const s = mixed()
    const before = chain(s)
    expect(s.moveChain('task', 4, 0, 'all')).toEqual({ ok: true })
    expect(chain(s)).toHaveLength(POSITIONS)
    expect(chain(s)).toEqual([before[4], before[0], before[1], before[2], before[3], ...before.slice(5)])
    for (const entry of chain(s)) {
      const kind = kindOf(entry.cli)
      if (!kind) continue
      if (knowsModels(kind) && entry.model !== 'default') expect(findModel(kind, entry.model)).toBeDefined()
      if (entry.effort !== 'default') expect(effortFor(kind, entry.effort, entry.model === 'default' ? undefined : entry.model)).toBeDefined()
    }
    expect(s.harness('task')).toMatchObject({ kind: 'agy', model: 'gemini-4-hydrogen' })
  })

  test('the Primary can move down, and the entries below it shift up together', () => {
    const s = mixed()
    const before = chain(s)
    expect(s.moveChain('task', 0, 2, 'all')).toEqual({ ok: true })
    expect(chain(s)).toEqual([before[1], before[2], before[0], ...before.slice(3)])
  })

  test('Insert above adds a default entry on the chosen CLI at that position and shifts the rest down', () => {
    const s = mixed()
    const before = chain(s)
    expect(s.insertChain('task', 1, 'OpenCode', 'all')).toEqual({ ok: true })
    expect(chain(s)).toEqual([before[0], { cli: 'OpenCode', model: 'default', effort: 'default' }, ...before.slice(1, POSITIONS - 1)])
  })

  test('Insert above keeps its position when an off entry before it is removed', () => {
    const s = fresh({
      everywhere: {
        'task.agent': 'Claude Code',
        'task.fallback': 'off',
        'task.fallback2': 'pi',
        'task.fallback3': 'OpenCode',
        'task.fallback4': 'Antigravity',
        'task.fallback5': 'Codex',
        // every later position is taken, so the one off entry, before the insert, is the one that makes room
        ...Object.fromEntries([6, 7, 8, 9, 10].map((n) => [`task.fallback${n}`, 'Codex'])),
      },
    })
    expect(s.insertChain('task', 4, 'OpenCode', 'all')).toEqual({ ok: true })
    expect(chain(s).map((x) => x.cli)).toEqual(['Claude Code', 'pi', 'OpenCode', 'OpenCode', 'Antigravity', 'Codex', 'Codex', 'Codex', 'Codex', 'Codex', 'Codex'])
  })

  test('a moved coordinator backup carries the model and effort it was reading from the tasks backup', () => {
    const s = fresh({ everywhere: { 'backup.model': 'gpt-6-sol', 'backup.effort': 'xhigh', 'coordinator.fallback': 'pi' } })
    const before = chain(s, 'coordinator')
    expect(before[1]).toEqual({ cli: 'pi', model: 'gpt-6-sol', effort: 'xhigh' })
    expect(s.moveChain('coordinator', 1, 2, 'all')).toEqual({ ok: true })
    expect(chain(s, 'coordinator')[2]).toEqual(before[1])
  })

  test('a default entry moved to Coordinator Backup 1 keeps meaning its own CLI default, not the tasks backup model', () => {
    const s = fresh({
      everywhere: {
        'backup.model': 'gpt-6-sol',
        'backup.effort': 'xhigh',
        'coordinator.agent': 'Claude Code',
        'coordinator.fallback2': 'Codex',
      },
    })
    expect(s.moveChain('coordinator', 2, 1, 'all')).toEqual({ ok: true })
    expect(chain(s, 'coordinator')[1]).toEqual({ cli: 'Codex', model: 'default', effort: 'default' })
    expect(s.modelOf('coordinatorBackup', 'codex')).toEqual({ model: undefined, effort: undefined })
    expect(s.readAt('coordinator.fallbackModel', 'all')).toEqual({ value: 'default', from: 'all' })
  })

  test('Insert above Coordinator Backup 1 starts on its row CLI without adopting a model that CLI cannot run', () => {
    const s = fresh({ everywhere: { 'backup.model': 'gpt-6-sol', 'backup.effort': 'xhigh', 'coordinator.agent': 'Claude Code' } })
    expect(s.insertChain('coordinator', 1, 'Claude Code', 'all')).toEqual({ ok: true })
    expect(chain(s, 'coordinator')[1]).toEqual({ cli: 'Claude Code', model: 'default', effort: 'default' })
    expect(s.modelOf('coordinatorBackup', 'claude')).toEqual({ model: undefined, effort: undefined })
  })
})

describe('a model chain writes only the scope being edited', () => {
  test('a space move materializes its whole effective chain there and leaves Everywhere, the machine and another space alone', () => {
    const s = mixed()
    s.set('task.effort', 'low', 'machine')
    s.set('task.model', 'claude-sonnet-5-5', { space: 'gtm' })
    const everywhere = s.everywhere()
    const other = chain(s, 'task', 'docs')
    const before = chain(s, 'task', 'gtm')
    expect(s.moveChain('task', 3, 0, { space: 'gtm' })).toEqual({ ok: true })
    expect(s.everywhere()).toEqual(everywhere)
    expect(s.pick('task.effort', 'machine')).toEqual({ value: 'low', from: 'machine' })
    expect(chain(s, 'task', 'docs')).toEqual(other)
    expect(chain(s, 'task', 'gtm')).toEqual([before[3], before[0], before[1], before[2], ...before.slice(4)])
    for (const pair of chainPairs('task')) expect(s.pick(pair.cli, { space: 'gtm' }).from).toBe('space')
  })

  test('a refused move writes no key, and a full chain refuses an insert', () => {
    const s = fresh({ everywhere: { 'task.agent': 'Claude Code', 'task.fallback': 'off' } })
    const before = chain(s)
    expect(s.moveChain('task', 1, 0, 'all')).toMatchObject({ ok: false })
    expect(chain(s)).toEqual(before)
    expect(s.moveChain('task', -1, 0, 'all')).toEqual({ ok: false, error: 'Choose two positions in this chain.' })
    expect(s.insertChain('task', POSITIONS, 'pi', 'all')).toEqual({ ok: false, error: 'Choose a position in this chain.' })
    // the last position is one: Backup 10
    expect(s.insertChain('task', POSITIONS - 1, 'pi', 'all')).toEqual({ ok: true })
    expect(chain(s)[POSITIONS - 1]).toEqual({ cli: 'pi', model: 'default', effort: 'default' })
    expect(s.insertChain('task', 1, 'off', 'all')).toEqual({ ok: false, error: 'Choose an agent CLI for the new entry.' })

    const full = mixed()
    for (const n of [5, 6, 7, 8, 9]) full.set(`task.fallback${n}`, 'Claude Code', 'all')
    // nine backups: one more fits
    expect(full.insertChain('task', 1, 'pi', 'all')).toEqual({ ok: true })
    const fullBefore = chain(full)
    expect(fullBefore.every((x) => !!kindOf(x.cli))).toBe(true)
    expect(full.insertChain('task', 1, 'pi', 'all')).toEqual({ ok: false, error: 'This chain already has a primary and 10 backups.' })
    expect(chain(full)).toEqual(fullBefore)
  })
})

describe('a model chain removes an entry and compacts itself', () => {
  test('Remove takes an entry out and the later ones move up: no off entry is left between them', () => {
    const s = mixed()
    const before = chain(s)
    expect(s.removeChain('task', 1, 'all')).toEqual({ ok: true })
    expect(chain(s)).toEqual([before[0], before[2], before[3], before[4], ...offs(POSITIONS - 4)])
    expect(chain(s).map((x) => x.cli)).toEqual(['Claude Code', 'pi', 'OpenCode', 'Antigravity', ...offs(POSITIONS - 4).map((x) => x.cli)])
  })

  test('Remove on the Primary promotes the first backup, with its own model and effort', () => {
    const s = mixed()
    const before = chain(s)
    expect(s.removeChain('task', 0, 'all')).toEqual({ ok: true })
    expect(chain(s)[0]).toEqual(before[1])
    expect(s.harness('task')).toMatchObject({ kind: 'codex', model: 'gpt-6-sol' })
    expect(chain(s).filter((x) => kindOf(x.cli))).toHaveLength(4)
  })

  test('a gap in the chain is closed by a remove, and the chain after it is the entries that were on, in order', () => {
    const s = fresh({ everywhere: { 'task.agent': 'Claude Code', 'task.fallback': 'off', 'task.fallback2': 'pi', 'task.fallback3': 'OpenCode', 'task.fallback4': 'Antigravity' } })
    expect(s.removeChain('task', 3, 'all')).toEqual({ ok: true })
    expect(chain(s).map((x) => x.cli)).toEqual(['Claude Code', 'pi', 'Antigravity', ...offs(POSITIONS - 3).map((x) => x.cli)])
  })

  test("a coordinator's backup moved up by a remove keeps meaning its own CLI default, not the tasks' backup model", () => {
    const s = fresh({ everywhere: { 'backup.model': 'gpt-6-sol', 'coordinator.agent': 'Claude Code', 'coordinator.fallback': 'Codex', 'coordinator.fallback2': 'Claude Code' } })
    expect(chain(s, 'coordinator')[1]).toEqual({ cli: 'Codex', model: 'gpt-6-sol', effort: 'default' })
    expect(s.removeChain('coordinator', 1, 'all')).toEqual({ ok: true })
    expect(chain(s, 'coordinator')[1]).toEqual({ cli: 'Claude Code', model: 'default', effort: 'default' })
    expect(s.readAt('coordinator.fallbackModel', 'all')).toEqual({ value: 'default', from: 'all' })
  })

  test('a chain needs its Primary: the only entry stays, an off position is no entry, a bad one is refused; the advisor may have none', () => {
    const only = fresh({ everywhere: { 'task.agent': 'Claude Code', 'task.fallback': 'off' } })
    const before = chain(only)
    expect(only.removeChain('task', 0, 'all')).toEqual({ ok: false, error: 'The Primary is the only entry: change its agent instead, a chain needs one.' })
    expect(only.removeChain('task', 1, 'all')).toEqual({ ok: false, error: 'That position has no entry to remove.' })
    expect(only.removeChain('task', POSITIONS, 'all')).toEqual({ ok: false, error: 'Choose a position in this chain.' })
    expect(only.removeChain('task', -1, 'all')).toEqual({ ok: false, error: 'Choose a position in this chain.' })
    expect(chain(only)).toEqual(before)
    // the advisor's Primary can be off: no advisor
    const advisor = fresh({ everywhere: { 'advisor.agent': 'Codex' } })
    expect(advisor.removeChain('advisor', 0, 'all')).toEqual({ ok: true })
    expect(advisor.get('advisor.agent')).toBe('off')
  })

  test('a remove writes only the scope being edited: a space takes the whole chain, and the others are as they were', () => {
    const s = mixed()
    const everywhere = s.everywhere()
    const other = chain(s, 'task', 'docs')
    const before = chain(s, 'task', 'gtm')
    expect(s.removeChain('task', 2, { space: 'gtm' })).toEqual({ ok: true })
    expect(s.everywhere()).toEqual(everywhere)
    expect(chain(s, 'task', 'docs')).toEqual(other)
    expect(chain(s, 'task', 'gtm').map((x) => x.cli)).toEqual([
      ...before
        .filter((_, i) => i !== 2)
        .map((x) => x.cli)
        .slice(0, 4),
      ...offs(POSITIONS - 4).map((x) => x.cli),
    ])
    for (const pair of chainPairs('task')) expect(s.pick(pair.cli, { space: 'gtm' }).from).toBe('space')
  })
})

describe('a model chain gives itself back to what the level above gives', () => {
  test('Reset takes out every key of the chain that the level sets, and only those, in one save', () => {
    const s = fresh({
      everywhere: { 'task.agent': 'Claude Code', 'task.fallback': 'Codex' },
      spaces: { gtm: { 'task.agent': 'pi', 'task.model': 'opencode-go/deepseek-v4.1-flash', 'task.fallback3': 'OpenCode', 'coordinator.agent': 'Codex' } },
    })
    expect(s.resetChain('task', { space: 'gtm' })).toEqual({ ok: true })
    expect(chain(s, 'task', 'gtm')).toEqual(chain(s, 'task'))
    expect(s.pick('task.agent', { space: 'gtm' }).from).toBe('all')
    expect(s.pick('task.fallback3', { space: 'gtm' }).from).toBe('default')
    // another role of the same level is not its business
    expect(s.pick('coordinator.agent', { space: 'gtm' })).toEqual({ value: 'Codex', from: 'space' })
    // a level that sets nothing of it has nothing to take out: a write of nothing
    expect(s.resetChain('task', { space: 'docs' })).toEqual({ ok: true })
    expect(s.resetChain('nonsense' as 'task', 'all')).toEqual({ ok: false, error: 'No such model chain.' })
  })

  test('Reset at Everywhere is the defaults again, and at this machine it gives back what Everywhere says', () => {
    const s = fresh({ everywhere: { 'task.agent': 'Codex' }, machine: { 'task.effort': 'low', 'task.fallback2': 'pi' } })
    expect(s.resetChain('task', 'machine')).toEqual({ ok: true })
    expect(s.pick('task.effort', 'machine').from).toBe('default')
    expect(s.get('task.agent')).toBe('Codex')
    expect(s.resetChain('task', 'all')).toEqual({ ok: true })
    expect(s.pick('task.agent', 'all')).toEqual({ value: s.pick('task.agent', 'all').value, from: 'default' })
  })

  test('chainOp does what the model-chain action names: a move, an insert, a remove and a reset', () => {
    const s = mixed()
    const before = chain(s)
    expect(s.chainOp('task', { op: 'move', from: 4, to: 0 }, 'all')).toEqual({ ok: true })
    expect(chain(s)[0]).toEqual(before[4])
    expect(s.chainOp('task', { op: 'insert', at: 1, cli: 'OpenCode' }, 'all')).toEqual({ ok: true })
    expect(chain(s)[1]).toEqual({ cli: 'OpenCode', model: 'default', effort: 'default' })
    expect(s.chainOp('task', { op: 'remove', at: 1 }, 'all')).toEqual({ ok: true })
    expect(chain(s)[1]).toEqual(before[0])
    expect(s.chainOp('task', { op: 'reset' }, 'all')).toEqual({ ok: true })
    expect(s.pick('task.agent', 'all').from).toBe('default')
  })
})
