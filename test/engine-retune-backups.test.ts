// Settings' task backups changed (task.fallback…, backup.*, task.fallback<n>…): a waiting task reads Settings' backups when
// it starts or falls back, so only one with backups of its own (task add --set, or a scheduled one's) takes what Settings
// name now, and it drops its own; the others are counted as following Settings. Running tasks keep what they run on. A
// space with its own backup setting keeps it when the change is Everywhere or this machine's.
import { describe, expect, test } from 'bun:test'
import { type Retune, retuneBackupLine, waitingLine } from '../server/live/engine/engine.ts'
import { BACKUP_KEYS, backupDone, backupQuestion, waitingKind } from '../shared/apply-waiting.ts'
import { repo, until, world } from './engine-world.ts'

/** a world where one task at a time runs on this machine: the rest wait for a slot */
function fresh() {
  const w = world()
  expect(w.settings.set('machine.maxTasks', '1').ok).toBe(true)
  const startedOf = (id: string) => w.started.some((s) => s.key === `${id}/Agent`)
  return { w, startedOf }
}

describe('the backup keys are a kind of their own', () => {
  test('every backup of the task chain is "backup"; the other keys keep theirs', () => {
    expect(BACKUP_KEYS).toHaveLength(3 + 9 * 3)
    expect(BACKUP_KEYS).toContain('backup.model')
    expect(BACKUP_KEYS).toContain('task.fallback10Effort')
    for (const k of BACKUP_KEYS) expect(waitingKind(k)).toBe('backup')
    expect(waitingKind('task.agent')).toBe('agent')
    expect(waitingKind('reviewer.fallback2')).toBe('reviewer')
    expect(waitingKind('advisor.fallback')).toBeUndefined()
  })
})

describe('Settings changed: the waiting tasks with backups of their own take what Settings name', () => {
  test('a space: only the waiting tasks with backups of their own change and drop them; the rest follow Settings; a second run finds nothing to change', async () => {
    const { w, startedOf } = fresh()
    const p = await w.places.add(repo(), 'backups-space')
    const first = w.engine.add({ project: p.name, title: 'At work', desc: 'Add a.txt.', by: 'test' })
    await until(() => startedOf(first.id))
    const follows = w.engine.add({ project: p.name, title: 'Follows', desc: 'Add b.txt.', by: 'test' })
    // task add --set: this one keeps the backup it was given (Codex), whatever Settings name later
    const own = w.engine.add({ project: p.name, title: 'Own', desc: 'Add c.txt.', by: 'test', set: { 'task.fallback': 'Codex' } })
    const same = w.engine.add({ project: p.name, title: 'Same', desc: 'Add d.txt.', by: 'test', set: { 'task.fallback': 'pi' } })
    const later = w.engine.add({ project: p.name, title: 'Tomorrow', desc: 'Add e.txt.', by: 'test', at: Date.now() + 86_400_000, set: { 'backup.model': 'gpt-5' } })
    expect([follows, own, same].map((t) => w.engine.statusOf(t))).toEqual(['queued', 'queued', 'queued'])
    expect(w.engine.statusOf(first)).toBe('work')

    // Settings: this space's Backup 1 is pi
    expect(w.settings.set('task.fallback', 'pi', { space: p.name }).ok).toBe(true)
    const dry = { changed: 2, same: 1, follow: 1, pinned: 2, running: 1, started: 0, kept: [], spaces: [{ name: p.name, changed: 2 }] }
    expect(w.engine.retuneBackups({ space: p.name }, true)).toMatchObject(dry)
    // a dry run changes nothing
    expect(own.set).toEqual({ 'task.fallback': 'Codex' })
    expect(later.scheduled?.set).toEqual({ 'backup.model': 'gpt-5' })

    expect(w.engine.retuneBackups({ space: p.name })).toMatchObject(dry)
    // the two with their own backups drop them (a set left empty goes); the one already on Settings' keeps its own
    expect(own.set).toBeUndefined()
    expect(later.scheduled?.set).toBeUndefined()
    expect(same.set).toEqual({ 'task.fallback': 'pi' })
    expect(follows.set).toBeUndefined()
    // what runs keeps what it runs on
    expect(first.set).toBeUndefined()
    // the card in the chat says so
    expect(w.posted.some((x) => x.key === `${own.id}/Agent` && x.card?.text === 'Backups take what Settings name now (its own from task add are dropped)')).toBe(true)

    // nothing left to change: all on Settings' backups already
    expect(w.engine.retuneBackups({ space: p.name })).toMatchObject({ changed: 0, same: 1, follow: 3, running: 1 })
  })

  test('Everywhere: a space with its own backup setting keeps it; the others take the new one', async () => {
    const { w, startedOf } = fresh()
    const own = await w.places.add(repo(), 'backups-own')
    const plain = await w.places.add(repo(), 'backups-plain')
    // a task at work holds the one slot, so the ones after it wait
    const blocker = w.engine.add({ project: plain.name, title: 'At work', desc: 'Add z.txt.', by: 'test' })
    await until(() => startedOf(blocker.id))
    // this space set its own backups before its tasks were added
    expect(w.settings.set('task.fallback', 'Codex', { space: own.name }).ok).toBe(true)
    const kept = w.engine.add({ project: own.name, title: 'Kept', desc: 'Add a.txt.', by: 'test', set: { 'task.fallback': 'pi' } })
    const moves = w.engine.add({ project: plain.name, title: 'Moves', desc: 'Add b.txt.', by: 'test', set: { 'task.fallback': 'Codex' } })
    expect([kept, moves].map((t) => w.engine.statusOf(t))).toEqual(['queued', 'queued'])
    expect(w.settings.set('task.fallback', 'pi').ok).toBe(true)

    expect(w.engine.retuneBackups({ key: 'task.fallback' }, true)).toMatchObject({ kept: [own.name], changed: 1 })
    expect(w.engine.retuneBackups({ key: 'task.fallback' })).toMatchObject({ kept: [own.name], changed: 1 })
    expect(moves.set).toBeUndefined()
    expect(kept.set).toEqual({ 'task.fallback': 'pi' })
  })

  test('the answer in words: the waiting tasks that take Settings, those that follow them, the ones on it, and a space that keeps its own', () => {
    const one: Retune = { changed: 1, same: 0, follow: 0, pinned: 1, running: 0, started: 0, kept: [], spaces: [{ name: 'gtm', on: { kind: 'pi' }, changed: 1 }] }
    expect(retuneBackupLine(one)).toBe('1 waiting task in gtm has backups of its own from task add and takes what Settings name.')
    const many: Retune = {
      changed: 2,
      same: 1,
      follow: 3,
      pinned: 2,
      running: 1,
      started: 0,
      kept: ['host-ops'],
      spaces: [
        { name: 'a', on: { kind: 'pi' }, changed: 1 },
        { name: 'b', on: { kind: 'pi' }, changed: 1 },
      ],
    }
    expect(retuneBackupLine(many)).toBe(
      "2 waiting tasks in 2 spaces have backups of their own from task add and take what Settings name; 3 waiting tasks read Settings' backups at their turn anyway; 1 already on Settings' backups; host-ops keeps its own setting.",
    )
    const none: Retune = { changed: 0, same: 0, follow: 0, pinned: 0, running: 2, started: 0, kept: [], spaces: [] }
    expect(retuneBackupLine(none)).toBe('no waiting task changes.')
    // the command line and a profile name the kind of change, so a backup's words are not the agent's
    expect(waitingLine('backup', one)).toBe(retuneBackupLine(one))
    expect(waitingLine(undefined, one)).toContain('will start on')
  })
})

describe('a backup change, in the words of its question and its answer', () => {
  test('the waiting tasks that follow Settings, alone, say they read Settings at their turn', () => {
    const follow: Retune = { changed: 0, same: 0, follow: 2, pinned: 0, running: 0, started: 0, kept: [], spaces: [] }
    expect(retuneBackupLine(follow)).toBe("2 waiting tasks read Settings' backups at their turn anyway.")
  })

  test('the question: one space names it, several count them, and nothing to apply has no change line', () => {
    expect(backupQuestion({ changed: 1, same: 0, follow: 0, spaces: [{ name: 'gtm' }], kept: [] })).toEqual([
      '1 waiting task of gtm (queued, To do, scheduled) has backups of its own from task add: it takes what Settings name when its turn comes or it falls back.',
    ])
    expect(backupQuestion({ changed: 3, same: 0, follow: 0, spaces: [{ name: 'a' }, { name: 'b' }], kept: ['host-ops'] })).toEqual([
      '3 waiting tasks in 2 spaces (queued, To do, scheduled) have backups of their own from task add: they take what Settings name when their turn comes or it falls back.',
      'host-ops keeps its own setting.',
    ])
    expect(backupQuestion({ changed: 0, same: 1, follow: 1, spaces: [], kept: [] })).toEqual(["1 waiting task read Settings' backups at their turn anyway.", "1 is already on Settings' backups."])
  })

  test('the answer: what changed, what was on it, and what read Settings anyway', () => {
    expect(backupDone({ changed: 1, same: 0, follow: 0 })).toBe('Backups applied to 1 waiting task.')
    expect(backupDone({ changed: 2, same: 1, follow: 3 })).toBe("Backups applied to 2 waiting tasks. 1 was already on them. 3 read Settings' backups at their turn anyway.")
    expect(backupDone({ changed: 0, same: 0, follow: 1 })).toBe("No waiting task had backups of its own. 1 read Settings' backups at its turn anyway.")
  })
})
