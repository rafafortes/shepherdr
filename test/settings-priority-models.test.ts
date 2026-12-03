// Models by priority: the Settings keys a task priority (high, critical) names its models with, for the tasks' agents and
// for their reviewers. Each level has a whole chain (a primary and ten backups, as every chain holds) or follows Normal ("Same as Normal", the
// default), nothing between. Validated like every other agent, model and effort key, shown by `shepherdr show` only while
// they say something, and never part of the Normal lists (REVIEWER_KEYS, MODEL_KEYS) the Models matrix reads.
import { describe, expect, test } from 'bun:test'
import { REVIEWER_KEYS, TASK_AGENT_KEYS, BACKUP_KEYS, waitingKind } from '../shared/apply-waiting.ts'
import { MAX_BACKUPS } from '../shared/chain-length.ts'
import { RAISED_LEVELS } from '../shared/priority.ts'
import { LEVEL_KEYS, LEVEL_ROLES, SAME_AS_NORMAL, levelKeyOf, levelPair, levelPairs } from '../shared/priority-keys.ts'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('settings-priority')
const { agentRow, CATALOG, defaultOf, optionsOf, Settings } = await import('../server/live/settings.ts')
const { MODEL_KEYS } = await import('../server/live/profiles.ts')

const fresh = () => new Settings({ everywhere: {}, machine: {}, spaces: {} })

describe('the keys', () => {
  test('132 of them: each of the two roles, two levels, eleven places of a chain (a primary and ten backups), three keys a place', () => {
    expect(LEVEL_KEYS).toHaveLength(132)
    expect(new Set(LEVEL_KEYS).size).toBe(132)
    expect(levelPair('task', 'high', 0)).toEqual({ cli: 'task.high.agent', model: 'task.high.model', effort: 'task.high.effort' })
    expect(levelPair('reviewer', 'critical', 1)).toEqual({ cli: 'reviewer.critical.fallback', model: 'reviewer.critical.fallbackModel', effort: 'reviewer.critical.fallbackEffort' })
    expect(levelPair('task', 'critical', 5)).toEqual({ cli: 'task.critical.fallback5', model: 'task.critical.fallback5Model', effort: 'task.critical.fallback5Effort' })
    // the chain is as long as every role's (shared/chain-length.ts): Backup 6 to 10 are keys of a level's chain too
    expect(levelPair('reviewer', 'high', 10)).toEqual({ cli: 'reviewer.high.fallback10', model: 'reviewer.high.fallback10Model', effort: 'reviewer.high.fallback10Effort' })
    expect(levelPairs('task', 'high').map((p) => p.cli)).toEqual(['task.high.agent', 'task.high.fallback', ...[2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => `task.high.fallback${n}`)])
    expect(levelPairs('task', 'high')).toHaveLength(MAX_BACKUPS + 1)
    expect(levelKeyOf('reviewer.high.fallback3Model')).toEqual({ role: 'reviewer', level: 'high', n: 3, what: 'model' })
    expect(levelKeyOf('task.agent')).toBeUndefined()
    expect(levelKeyOf('task.normal.agent')).toBeUndefined()
  })

  test('they are rows of the catalog, in a section of their own, and stay out of Normal’s lists', () => {
    const rows = CATALOG.flatMap((s) => s.rows.map((r) => ({ section: s.name, key: r.key })))
    for (const key of LEVEL_KEYS) expect(rows.filter((r) => r.key === key).map((r) => r.section)).toEqual(['Models by priority'])
    // the reviewer's list (33 keys) and the Models matrix's (132) are Normal's: a level's key is in neither
    expect(REVIEWER_KEYS).toHaveLength(33)
    expect(MODEL_KEYS).toHaveLength(132)
    for (const key of LEVEL_KEYS) {
      expect(REVIEWER_KEYS).not.toContain(key)
      expect(MODEL_KEYS).not.toContain(key)
      expect(TASK_AGENT_KEYS).not.toContain(key)
      expect(BACKUP_KEYS).not.toContain(key)
    }
    expect(CATALOG.find((s) => s.name === 'Models by priority')?.rows).toHaveLength(132)
  })

  test('a level key is the kind of waiting task it reaches: the primary an agent, the rest backups, the reviewer chain a reviewer', () => {
    expect(waitingKind('task.high.agent')).toBe('agent')
    expect(waitingKind('task.critical.effort')).toBe('agent')
    expect(waitingKind('task.high.fallback2Model')).toBe('backup')
    expect(waitingKind('reviewer.critical.agent')).toBe('reviewer')
    expect(waitingKind('reviewer.high.fallback5Effort')).toBe('reviewer')
    expect(waitingKind('reviewer.critical.fallback10Model')).toBe('reviewer')
    expect(waitingKind('task.critical.fallback10')).toBe('backup')
    expect(waitingKind('task.normal.agent')).toBeUndefined()
  })
})

describe('defaults and what a level reads', () => {
  test('every level’s agent is Same as Normal and its backups are off: a task of it runs as a normal one', () => {
    const s = fresh()
    for (const role of LEVEL_ROLES)
      for (const level of RAISED_LEVELS) {
        expect(s.get(`${role}.${level}.agent`)).toBe(SAME_AS_NORMAL)
        expect(s.get(`${role}.${level}.fallback`)).toBe('off')
        expect(s.levelOwns(role, level)).toBe(false)
        expect(s.harness(role, undefined, level)).toEqual(s.harness(role))
      }
    // Normal itself has no level to own
    expect(s.levelOwns('task', 'normal')).toBe(false)
    expect(s.levelOwns('task', undefined)).toBe(false)
  })

  test('a CLI picked for a level gives it a chain of its own; the other level, the other role and Normal read what they did', () => {
    const s = fresh()
    expect(s.set('task.high.agent', 'pi', 'machine').ok).toBe(true)
    expect(s.set('task.high.model', 'spark/qwen3.8', 'machine').ok).toBe(true)
    expect(s.set('task.high.effort', 'low', 'machine').ok).toBe(true)
    expect(s.harness('task', undefined, 'high')).toEqual({ kind: 'pi', model: 'spark/qwen3.8', effort: 'low' })
    expect(s.levelOwns('task', 'high')).toBe(true)
    expect(s.harness('task', undefined, 'critical')).toEqual(s.harness('task'))
    expect(s.harness('task')).toMatchObject({ kind: 'claude' })
    expect(s.harness('reviewer', undefined, 'high')).toEqual(s.harness('reviewer'))
    // another level's chain is never read for this one
    expect(s.harness('task', undefined, 'normal')).toEqual(s.harness('task'))
  })

  test('a level reads the most specific scope that names it: a space’s own beats the machine’s, which beats Everywhere’s', () => {
    const s = fresh()
    expect(s.set('task.critical.agent', 'codex', 'all').ok).toBe(true)
    expect(s.set('task.critical.agent', 'pi', 'machine').ok).toBe(true)
    expect(s.set('task.critical.agent', 'claude', { space: 'lyvora' }).ok).toBe(true)
    expect([s.harness('task', undefined, 'critical').kind, s.harness('task', 'other', 'critical').kind, s.harness('task', 'lyvora', 'critical').kind]).toEqual(['pi', 'pi', 'claude'])
    // a space that sets the sentinel follows Normal again, whatever the machine says
    expect(s.set('task.critical.agent', SAME_AS_NORMAL, { space: 'plain' }).ok).toBe(true)
    expect(s.levelOwns('task', 'critical', 'plain')).toBe(false)
    expect(s.harness('task', 'plain', 'critical')).toEqual(s.harness('task', 'plain'))
  })

  test('the reviewer’s chain is its own, and its backups are the level’s only unless the task keeps a backup of its own', () => {
    const s = fresh()
    expect(s.set('reviewer.fallback', 'codex', 'all').ok).toBe(true)
    expect(s.set('reviewer.high.agent', 'claude', 'machine').ok).toBe(true)
    expect(s.set('reviewer.high.fallback', 'pi', 'machine').ok).toBe(true)
    expect(s.harness('reviewer', undefined, 'high')).toMatchObject({ kind: 'claude' })
    expect(s.reviewerBackups(undefined, undefined, 'high')).toEqual([{ kind: 'pi' }])
    expect(s.levelBackups('reviewer', 'high')).toEqual([{ kind: 'pi' }])
    // a level that follows Normal has Normal's backups; one with a chain of its own never borrows them
    expect(s.reviewerBackups(undefined, undefined, 'critical')).toEqual([{ kind: 'codex' }])
    expect(s.reviewerBackups(undefined, undefined)).toEqual([{ kind: 'codex' }])
    // a backup reviewer this one task keeps for itself wins over its priority's
    expect(s.reviewerBackups(undefined, { 'reviewer.fallback': 'claude' }, 'high')).toEqual([{ kind: 'claude' }])
  })

  test('the task’s backups of a level: only the ones on, each with its model and effort, in turn', () => {
    const s = fresh()
    expect(s.set('task.high.agent', 'pi', 'machine').ok).toBe(true)
    expect(s.set('task.high.fallback', 'claude', 'machine').ok).toBe(true)
    expect(s.set('task.high.fallbackModel', 'claude-sonnet-5-5', 'machine').ok).toBe(true)
    expect(s.set('task.high.fallback3', 'codex', 'machine').ok).toBe(true)
    expect(s.levelBackups('task', 'high')).toEqual([{ kind: 'claude', model: 'claude-sonnet-5-5' }, { kind: 'codex' }])
  })

  test('the lines of a brief’s Settings block mark where a level’s agent and reviewer were set', () => {
    const s = fresh()
    expect(s.set('task.high.agent', 'pi', 'machine').ok).toBe(true)
    expect(s.set('reviewer.high.agent', 'claude', { space: 'lyvora' }).ok).toBe(true)
    expect(s.setBy('lyvora', undefined, 'high')).toEqual({ agent: 'machine', reviewer: 'space' })
    // Normal's marks are untouched by it
    expect(s.setBy('lyvora', undefined)).toEqual({})
    // a level that follows Normal is marked as Normal is
    expect(s.setBy('lyvora', undefined, 'critical')).toEqual({})
  })
})

describe('what a key accepts', () => {
  test('the agent keys say Same as Normal or a CLI, in any case, and the backups say off or a CLI', () => {
    const s = fresh()
    expect(s.set('task.high.agent', 'claude code', 'all').ok).toBe(true)
    expect(s.get('task.high.agent')).toBe('Claude Code')
    expect(s.set('task.high.agent', 'same as normal', 'all').ok).toBe(true)
    expect(s.get('task.high.agent')).toBe(SAME_AS_NORMAL)
    expect(s.set('task.high.agent', 'off', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('Pick Same as Normal or one of') })
    expect(s.set('task.high.agent', 'bogus', 'all').ok).toBe(false)
    expect(s.set('task.high.fallback', SAME_AS_NORMAL, 'all')).toMatchObject({ ok: false, error: expect.stringContaining('Pick off or one of') })
    expect(s.set('task.high.fallback', 'OFF', 'all').ok).toBe(true)
    expect(s.get('task.high.fallback')).toBe('off')
    expect(s.set('task.high.fallback', 'codex', 'all').ok).toBe(true)
    expect(s.get('task.high.fallback')).toBe('Codex')
    // the reviewer's chain takes the CLIs a reviewer can run on
    expect(s.set('reviewer.critical.agent', 'bogus', 'all')).toMatchObject({ ok: false, error: expect.stringContaining('Pick one of') })
    expect(s.set('reviewer.critical.agent', 'codex', 'all').ok).toBe(true)
  })

  test('a model or effort is refused when the CLI of its place does not have it, as for any other role', () => {
    const s = fresh()
    expect(s.set('task.high.agent', 'claude', 'all').ok).toBe(true)
    expect(s.set('task.high.model', 'nope-9', 'all').ok).toBe(false)
    expect(s.set('task.high.model', 'claude-sonnet-5-5', 'all').ok).toBe(true)
    expect(s.set('task.high.effort', 'zzz', 'all').ok).toBe(false)
    // a backup's pair follows the backup's CLI
    expect(s.set('task.high.fallback', 'pi', 'all').ok).toBe(true)
    expect(s.set('task.high.fallbackEffort', 'zzz', 'all').ok).toBe(false)
    expect(s.set('task.high.fallbackEffort', 'low', 'all').ok).toBe(true)
  })

  test('a level agent key offers Same as Normal first and a backup offers off, and its row reads as the matrix draws it', () => {
    expect(defaultOf('task.high.agent')).toBe(SAME_AS_NORMAL)
    expect(optionsOf('task.high.agent')?.[0]).toBe(SAME_AS_NORMAL)
    expect(optionsOf('reviewer.critical.agent')?.[0]).toBe(SAME_AS_NORMAL)
    expect(optionsOf('task.high.fallback')?.[0]).toBe('off')
    expect(defaultOf('task.high.fallback')).toBe('off')
    const row = (key: string) => {
      const found = CATALOG.find((x) => x.name === 'Models by priority')?.rows.find((r) => r.key === key)
      if (!found) throw new Error(`no row ${key} in Models by priority`)
      return found
    }
    // the row of a level's agent offers the CLIs that offer a model, the one it names always
    expect(agentRow({ ...row('task.high.agent'), value: SAME_AS_NORMAL }, () => 'default').options?.[0]).toBe(SAME_AS_NORMAL)
    // a model or effort row of a level that is Same as Normal has nothing to pick: it says so, as a backup's says off
    const same = (key: string) => (key === 'task.high.agent' ? SAME_AS_NORMAL : 'default')
    expect(agentRow(row('task.high.model'), same)).toMatchObject({ value: SAME_AS_NORMAL, fixed: true, text: false })
    expect(agentRow(row('task.high.effort'), same)).toMatchObject({ value: SAME_AS_NORMAL, fixed: true })
    // once it names a CLI, its model row offers that CLI's models
    const claude = (key: string) => (key === 'task.high.agent' ? 'claude' : 'default')
    expect(agentRow(row('task.high.model'), claude).options).toEqual(expect.arrayContaining(['default', 'Sonnet 5.5']))
    // a backup that is off has none either
    expect(agentRow(row('task.high.fallbackModel'), () => 'off')).toMatchObject({ value: 'off', fixed: true })
  })
})

describe('what a snapshot carries', () => {
  const carried = (s: InstanceType<typeof Settings>) => s.sections([], [], null, 'host', ['~', 'a', 'b'], 'host', () => '')

  test('none of the level keys: their page is drawn from the models matrix, so nobody who sets no level pays for 132 rows at every level', () => {
    const sections = carried(fresh())
    expect(sections.some((x) => x.name === 'Models by priority')).toBe(false)
    const keys = new Set(sections.flatMap((x) => x.rows.map((r) => r.key)))
    for (const key of LEVEL_KEYS) expect(keys.has(key)).toBe(false)
    // every other section of the catalog is there, at each level it is for
    for (const s of CATALOG.filter((x) => x.name !== 'Models by priority')) expect(sections.some((x) => x.name === s.name)).toBe(true)
  })

  test('setting a level key changes no page of the snapshot, and the key still reads, writes and resets at every level', () => {
    const s = fresh()
    const before = JSON.stringify(carried(s))
    expect(s.set('task.high.agent', 'pi', { space: 'a' }).ok).toBe(true)
    expect(s.set('task.high.model', 'default', 'machine').ok).toBe(true)
    expect(JSON.stringify(carried(s))).toBe(before)
    expect(s.pick('task.high.agent', { space: 'a' })).toEqual({ value: 'pi', from: 'space' })
    expect(s.pick('task.high.agent', { space: 'b' })).toEqual({ value: SAME_AS_NORMAL, from: 'default' })
    expect(s.set('task.high.agent', null, { space: 'a' }).ok).toBe(true)
    expect(s.get('task.high.agent', 'a')).toBe(SAME_AS_NORMAL)
  })

  test('a key is found by name: its row, and the levels its row or its section allows', () => {
    const rowOf = (key: string) => CATALOG.flatMap((x) => x.rows).find((r) => r.key === key)
    expect(optionsOf('task.agent')).toEqual(rowOf('task.agent')?.options)
    expect(defaultOf('task.agent')).toBe(rowOf('task.agent')?.value)
    expect(optionsOf('no.such.key')).toBeUndefined()
    expect(defaultOf('no.such.key')).toBeUndefined()
    const s = fresh()
    // a key whose section is for Everywhere and a machine only (Machine), one whose row is for a space only (space.priority), one with no
    // narrower levels (task.agent): a write at a level they are not for is refused, at one they are for it goes through
    expect(s.set('machine.maxTasks', '3', { space: 'a' }).ok).toBe(false)
    expect(s.set('machine.maxTasks', '3', 'machine').ok).toBe(true)
    expect(s.set('space.priority', '1', 'machine').ok).toBe(false)
    expect(s.set('space.priority', '1', { space: 'a' }).ok).toBe(true)
    expect(s.set('task.agent', 'pi', { space: 'a' }).ok).toBe(true)
    // a key nothing names reads at every level, as its own default
    expect(s.pick('no.such.key', { space: 'a' })).toEqual({ value: '', from: 'default' })
  })
})

describe('shepherdr show', () => {
  /** the lines `shepherdr show` prints for the level keys of one role and level */
  const shown = (s: InstanceType<typeof Settings>, prefix: string) =>
    s
      .lines(undefined, 'host')
      .split('\n')
      .map((l) => l.split(/\s+/)[0])
      .filter((k) => k.startsWith(prefix))

  test('only the agent while it is Same as Normal (nothing else of the chain is read), the chain once it names a CLI', () => {
    const s = fresh()
    expect(shown(s, 'task.high.')).toEqual(['task.high.agent'])
    expect(shown(s, 'reviewer.critical.')).toEqual(['reviewer.critical.agent'])
    expect(s.set('task.high.agent', 'pi', 'machine').ok).toBe(true)
    expect(shown(s, 'task.high.')).toEqual(['task.high.agent', 'task.high.model', 'task.high.effort', 'task.high.fallback', 'task.high.fallbackModel', 'task.high.fallbackEffort'])
    // the 2nd to 10th backups say nothing until they are on
    expect(s.set('task.high.fallback2', 'claude', 'machine').ok).toBe(true)
    expect(shown(s, 'task.high.')).toContain('task.high.fallback2')
    expect(shown(s, 'task.high.')).not.toContain('task.high.fallback3')
    // the other level is untouched
    expect(shown(s, 'task.critical.')).toEqual(['task.critical.agent'])
  })
})
