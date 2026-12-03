// A task's priority level (normal, high, critical), beside first in line and never the same thing: the record (absent is
// normal, `normal` is never written, anything unknown reads as normal), the log of its changes, the one helper every
// ordering site asks (critical is first in line as well), the Queue view's stamp, the view model and the brief's line.
// What a level runs on is Settings' business and comes later; nothing here moves a model. On a real git repo (engine-world.ts).
import { describe, expect, test } from 'bun:test'
import { readBrief } from '../shared/brief.ts'
import { PRIORITY_LOG_MAX, firstInLine, priorityLevelOf, raisedLevelOf } from '../shared/priority.ts'
import { repo, started, until, world, writeJson } from './engine-world.ts'

/** a world with its machine's limits as given (as engine-start-now.test.ts has it) */
function fresh(limits: Record<string, string> = {}) {
  const w = world()
  w.engine.tasks.splice(0)
  for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
  for (const [k, v] of Object.entries({ 'machine.startEvery': '0', ...limits })) expect(w.settings.set(k, v).ok).toBe(true)
  let m: { busy?: 'cpu' | 'memory'; herdr: boolean } = { herdr: true }
  w.engine.machine = () => m
  const machine = (x: typeof m) => (m = x)
  const startedOf = (id: string) => w.started.some((s) => s.key === `${id}/Agent`)
  return { w, machine, startedOf }
}

/** a value the test needs to be there, or it fails saying so (no `!`: the lint ratchet counts them) */
function must<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error('expected a value, found none')
  return x
}

const record = (id: string, extra: Record<string, unknown> = {}) => ({ id, n: 1, project: 'p:x:old', title: 'Old', desc: '', by: 'x', created: 1, updated: 1, ...extra })

describe('the level and its readers', () => {
  test('anything that is not high or critical reads as normal; only a raised level is kept', () => {
    expect(['normal', 'high', 'critical'].map(priorityLevelOf)).toEqual(['normal', 'high', 'critical'])
    for (const odd of [undefined, null, '', 'urgent', 'HIGH', 3, true, {}]) expect(priorityLevelOf(odd)).toBe('normal')
    expect(['normal', 'high', 'critical', 'urgent', undefined].map(raisedLevelOf)).toEqual([undefined, 'high', 'critical', undefined, undefined])
  })

  test('critical is first in line, as the older mark is; high and normal are not', () => {
    expect([{}, { priorityLevel: 'high' }, { priorityLevel: 'normal' }, { priorityLevel: 'urgent' }].map(firstInLine)).toEqual([false, false, false, false])
    expect([{ priority: true }, { priorityLevel: 'critical' }, { priority: true, priorityLevel: 'high' }].map(firstInLine)).toEqual([true, true, true])
  })
})

describe('the record', () => {
  test('a task added without a level carries no key for it; one added at a level carries it with a log of one', async () => {
    const { w } = fresh()
    const p = await w.places.add(repo(), 'level-add')
    w.engine.machine = () => ({ herdr: false })
    const plain = w.engine.add({ project: p.name, title: 'Plain', desc: 'Add a.txt.', by: 'test' })
    expect(Object.keys(plain).filter((k) => k.startsWith('priority'))).toEqual([])
    // a level of normal is never written either
    const normal = w.engine.add({ project: p.name, title: 'Normal', desc: 'Add n.txt.', by: 'test', level: { level: 'normal', by: 'x' } })
    expect(Object.keys(normal).filter((k) => k.startsWith('priority'))).toEqual([])
    const high = w.engine.add({ project: p.name, title: 'High', desc: 'Add h.txt.', by: 'test', level: { level: 'high', by: 'the human', why: '  blocks\nthree others ' } })
    expect([high.priorityLevel, high.priority]).toEqual(['high', undefined])
    expect(high.priorityLog).toEqual([{ at: expect.any(Number), by: 'the human', from: 'normal', to: 'high', why: 'blocks three others' }])
    // a log entry with no reason has no why key
    const bare = w.engine.add({ project: p.name, title: 'No reason', desc: 'Add b.txt.', by: 'test', level: { level: 'critical', by: 'the human', why: '   ' } })
    expect(bare.priorityLog?.[0]).not.toHaveProperty('why')
    // the bare mark and a level are two keys
    const both = w.engine.add({ project: p.name, title: 'Both', desc: 'Add c.txt.', by: 'test', priority: true, level: { level: 'high', by: 'x' } })
    expect([both.priority, both.priorityLevel]).toEqual([true, 'high'])
  })

  test('the setter changes the level, logs who, from, to and why, and normal takes the key away; the same level logs nothing', async () => {
    const { w } = fresh()
    const p = await w.places.add(repo(), 'level-set')
    w.engine.machine = () => ({ herdr: false })
    const t = w.engine.add({ project: p.name, title: 'Task', desc: 'Add a.txt.', by: 'test' })
    expect(w.engine.setPriorityLevel(t.id, 'normal', { by: 'me' })).toMatchObject({ from: 'normal', to: 'normal', changed: false })
    expect(t.priorityLog).toBeUndefined()
    const up = w.engine.setPriorityLevel(t.id, 'high', { by: 'the human', why: 'a customer waits' })
    expect(up).toMatchObject({ from: 'normal', to: 'high', changed: true })
    expect(up.task).toBe(t)
    expect(w.engine.setPriorityLevel(t.id, 'high', { by: 'the human' }).changed).toBe(false)
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'polylog coordinator', why: 'main is red' })
    expect(t.priorityLevel).toBe('critical')
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    // normal is never written: the key is gone, the log stays
    expect('priorityLevel' in t).toBe(false)
    expect(JSON.stringify(t)).not.toContain('"priorityLevel"')
    expect(t.priorityLog?.map((c) => [c.by, c.from, c.to, c.why])).toEqual([
      ['the human', 'normal', 'high', 'a customer waits'],
      ['polylog coordinator', 'high', 'critical', 'main is red'],
      ['the human', 'critical', 'normal', undefined],
    ])
    expect(() => w.engine.setPriorityLevel('NOPE-1', 'high', { by: 'x' })).toThrow()
  })

  test('the log keeps the last PRIORITY_LOG_MAX changes, a reason is one line cut at 300, and a Done task is refused', async () => {
    const { w } = fresh()
    const p = await w.places.add(repo(), 'level-log')
    w.engine.machine = () => ({ herdr: false })
    const t = w.engine.add({ project: p.name, title: 'Task', desc: 'Add a.txt.', by: 'test' })
    for (let i = 0; i < PRIORITY_LOG_MAX + 5; i++) w.engine.setPriorityLevel(t.id, i % 2 ? 'normal' : 'high', { by: `n${i}` })
    expect(t.priorityLog).toHaveLength(PRIORITY_LOG_MAX)
    expect(t.priorityLog?.[0]?.by).toBe('n5')
    expect(t.priorityLog?.at(-1)?.by).toBe(`n${PRIORITY_LOG_MAX + 4}`)
    const why = must(w.engine.setPriorityLevel(t.id, 'critical', { by: 'x', why: `${'word '.repeat(80)}\n` }).task.priorityLog?.at(-1)?.why)
    expect(why.length).toBeLessThanOrEqual(300)
    expect(why).toEndWith('word…')
    expect(why).not.toContain('\n')
    // one long word has no break to cut at
    expect(w.engine.setPriorityLevel(t.id, 'high', { by: 'x', why: 'w'.repeat(400) }).task.priorityLog?.at(-1)?.why).toBe(`${'w'.repeat(299)}…`)
    t.closed = true
    expect(() => w.engine.setPriorityLevel(t.id, 'normal', { by: 'x' })).toThrow(`${t.id} is Done already (nothing to merge)`)
    t.merged = true
    t.closed = false
    expect(() => w.engine.setPriorityLevel(t.id, 'normal', { by: 'x' })).toThrow(`${t.id} is Done already (merged)`)
  })

  test('it is saved the way setPriority saves: a restart reads the level and the log back', async () => {
    const { w } = fresh()
    const p = await w.places.add(repo(), 'level-save')
    w.engine.machine = () => ({ herdr: false })
    const t = w.engine.add({ project: p.name, title: 'Task', desc: 'Add a.txt.', by: 'test' })
    w.engine.setPriorityLevel(t.id, 'high', { by: 'the human', why: 'soon' })
    const again = must(world().engine.task(t.id))
    expect(again.priorityLevel).toBe('high')
    expect(again.priorityLog).toEqual(t.priorityLog)
    // and back to normal: nothing of the level is on disk, only the log
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    const back = must(world().engine.task(t.id))
    expect(back.priorityLevel).toBeUndefined()
    expect(back.priorityLog).toHaveLength(2)
  })

  test('records from before read as normal, and a level or log this release cannot read is dropped, not carried', () => {
    const log = (to: string, extra: Record<string, unknown> = {}) => ({ at: 5, by: 'x', from: 'normal' as const, to: to as 'high', ...extra })
    writeJson('tasks.json', {
      next: { OLD: 9 },
      tasks: [
        // an older shape: no key at all
        record('OLD-1'),
        // a level a newer release writes, a stored normal, a number
        record('OLD-2', { priorityLevel: 'urgent' }),
        record('OLD-3', { priorityLevel: 'normal' }),
        record('OLD-4', { priorityLevel: 7, scheduled: { at: 99, priorityLevel: 'urgent' } }),
        // a whole record: kept as it is
        record('OLD-5', { priorityLevel: 'high', priorityLog: [log('high', { why: 'ok' })] }),
        // a log that is not a list, entries with a part wrong, and one that is empty after that
        record('OLD-6', { priorityLog: 'nope' }),
        record('OLD-7', {
          priorityLevel: 'critical',
          priorityLog: [log('high'), null, { at: 'x', by: 'x', from: 'normal', to: 'high' }, log('urgent'), { at: 1, by: 'x', from: 'normal' }, log('critical')],
        }),
        // a log longer than the cap keeps its newest entries
        record('OLD-8', { priorityLevel: 'high', priorityLog: Array.from({ length: PRIORITY_LOG_MAX + 3 }, (_, i) => log('high', { at: i })) }),
        record('OLD-9', { priorityLog: [null] }),
      ],
    })
    const w = world()
    const t = (id: string) => must(w.engine.task(id))
    expect(['OLD-1', 'OLD-2', 'OLD-3', 'OLD-4'].map((id) => priorityLevelOf(t(id).priorityLevel))).toEqual(['normal', 'normal', 'normal', 'normal'])
    expect(['OLD-1', 'OLD-2', 'OLD-3', 'OLD-4'].map((id) => 'priorityLevel' in t(id))).toEqual([false, false, false, false])
    expect(t('OLD-4').scheduled).toEqual({ at: 99 })
    expect([t('OLD-5').priorityLevel, t('OLD-5').priorityLog]).toEqual(['high', [log('high', { why: 'ok' })]])
    expect('priorityLog' in t('OLD-6')).toBe(false)
    expect(t('OLD-7').priorityLevel).toBe('critical')
    expect(t('OLD-7').priorityLog?.map((c) => c.to)).toEqual(['high', 'critical'])
    expect(t('OLD-8').priorityLog?.map((c) => c.at)).toEqual(Array.from({ length: PRIORITY_LOG_MAX }, (_, i) => i + 3))
    expect('priorityLog' in t('OLD-9')).toBe(false)
    // the tidy record is on disk now, so the next start reads what this one made
    w.engine.flush()
    expect(world().engine.task('OLD-2')).not.toHaveProperty('priorityLevel')
    // none of it touched the older mark
    expect(['OLD-1', 'OLD-2', 'OLD-5'].map((id) => t(id).priority)).toEqual([undefined, undefined, undefined])
  })
})

describe('first in line', () => {
  test('a critical task goes past the machine load and ahead of older held ones, as a marked one does; a high one does not', async () => {
    const { w, machine, startedOf } = fresh()
    const p = await w.places.add(repo(), 'level-first')
    machine({ busy: 'cpu', herdr: true })
    const old = w.engine.add({ project: p.name, title: 'Older', desc: 'Add a.txt.', by: 'test' })
    const high = w.engine.add({ project: p.name, title: 'High', desc: 'Add h.txt.', by: 'test', level: { level: 'high', by: 'x' } })
    expect([old.held?.why, high.held?.why]).toEqual(['machine', 'machine'])
    expect(w.engine.subOf(high)).toStartWith('Waiting for the machine')
    const fix = w.engine.add({ project: p.name, title: 'Fix main', desc: 'Fix it.', by: 'test', level: { level: 'critical', by: 'x' } })
    await until(() => startedOf(fix.id))
    expect([startedOf(old.id), startedOf(high.id), fix.priority]).toEqual([false, false, undefined])
    // herdr not answering holds even a critical one, and it leads the line, by its level alone
    machine({ herdr: false })
    const next = w.engine.add({ project: p.name, title: 'Fix more', desc: 'Fix another.', by: 'test', level: { level: 'critical', by: 'x' } })
    expect(next.held?.why).toBe('machine')
    expect(w.engine.subOf(next)).toStartWith('First in line · Waiting for the machine')
    expect(w.engine.heldTasks().map((t) => t.id)).toEqual([next.id, old.id, high.id])
  })

  test('raising a held task to critical starts it past the load at once; to high it stays where it waits', async () => {
    const { w, machine, startedOf } = fresh()
    const p = await w.places.add(repo(), 'level-raise')
    machine({ busy: 'cpu', herdr: true })
    const a = w.engine.add({ project: p.name, title: 'A', desc: 'Add a.txt.', by: 'test' })
    const b = w.engine.add({ project: p.name, title: 'B', desc: 'Add b.txt.', by: 'test' })
    w.engine.setPriorityLevel(a.id, 'high', { by: 'x' })
    expect([a.held?.why, startedOf(a.id)]).toEqual(['machine', false])
    expect(w.engine.heldTasks().map((t) => t.id)).toEqual([a.id, b.id])
    w.engine.setPriorityLevel(b.id, 'critical', { by: 'x' })
    await until(() => startedOf(b.id))
    expect(startedOf(a.id)).toBe(false)
    // lowering a task that waits puts it back in line by its age
    const c = w.engine.add({ project: p.name, title: 'C', desc: 'Add c.txt.', by: 'test' })
    machine({ herdr: false })
    w.engine.setPriorityLevel(c.id, 'critical', { by: 'x' })
    expect(w.engine.heldTasks().map((t) => t.id)).toEqual([c.id, a.id])
    w.engine.setPriorityLevel(c.id, 'normal', { by: 'x' })
    expect(w.engine.heldTasks().map((t) => t.id)).toEqual([a.id, c.id])
  })

  test("a critical task passes a cut-off task's way back, as a marked one does", async () => {
    const { w, startedOf } = fresh()
    const p = await w.places.add(repo(), 'level-resume')
    w.engine.startsWait = () => 'resume'
    const plain = w.engine.add({ project: p.name, title: 'New', desc: 'Add a.txt.', by: 'test' })
    expect(plain.held?.why).toBe('resume')
    const fix = w.engine.add({ project: p.name, title: 'Fix main', desc: 'Fix it.', by: 'test', level: { level: 'critical', by: 'x' } })
    await until(() => startedOf(fix.id))
  })

  test("the Queue view's stamp changes with a held task's level, and with nothing else of it", async () => {
    const { w, machine } = fresh()
    const p = await w.places.add(repo(), 'level-stamp')
    machine({ herdr: false })
    const t = w.engine.add({ project: p.name, title: 'Held', desc: 'Add a.txt.', by: 'test' })
    const stamps = [w.engine.heldStamp()]
    for (const level of ['high', 'critical', 'normal'] as const) {
      w.engine.setPriorityLevel(t.id, level, { by: 'x' })
      stamps.push(w.engine.heldStamp())
    }
    // normal again reads as it did; each level is a stamp of its own, and a same-level call changes nothing
    expect(stamps[3]).toBe(stamps[0])
    expect(new Set(stamps).size).toBe(3)
    w.engine.setPriorityLevel(t.id, 'high', { by: 'x' })
    const high = w.engine.heldStamp()
    w.engine.setPriorityLevel(t.id, 'high', { by: 'y' })
    expect(w.engine.heldStamp()).toBe(high)
  })
})

describe('what a row and the brief say', () => {
  test('the view model carries the level only when it is not normal', async () => {
    const { w, machine } = fresh()
    const p = await w.places.add(repo(), 'level-view')
    machine({ herdr: false })
    const t = w.engine.add({ project: p.name, title: 'Task', desc: 'Add a.txt.', by: 'test' })
    expect(w.engine.view(t)).not.toHaveProperty('priorityLevel')
    w.engine.setPriorityLevel(t.id, 'high', { by: 'x' })
    expect(w.engine.view(t).priorityLevel).toBe('high')
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'x' })
    expect(w.engine.view(t)).toMatchObject({ priorityLevel: 'critical', sub: expect.stringContaining('First in line') })
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'x' })
    expect(w.engine.view(t)).not.toHaveProperty('priorityLevel')
  })

  test("a task added at a level has one line for it in its brief's Settings block, who set it and why; a normal one has none", async () => {
    const { w, machine } = fresh()
    const p = await w.places.add(repo(), 'level-brief')
    machine({ herdr: false })
    const normal = w.engine.add({ project: p.name, title: 'Plain', desc: 'Add a.txt.', by: 'test' })
    expect(readBrief(normal.desc)?.lines.map((l) => l.label)).not.toContain('Priority')
    const high = w.engine.add({ project: p.name, title: 'High', desc: 'Add h.txt.', by: 'test', level: { level: 'high', by: 'polylog coordinator', why: 'It blocks the release.' } })
    const line = readBrief(high.desc)?.lines.find((l) => l.label === 'Priority')
    expect(line?.text).toBe('high, set by polylog coordinator: It blocks the release. Only so you know how much rides on this task.')
    const critical = w.engine.add({ project: p.name, title: 'Critical', desc: 'Add c.txt.', by: 'test', level: { level: 'critical', by: 'the human' } })
    expect(readBrief(critical.desc)?.lines.find((l) => l.label === 'Priority')?.text).toBe(
      'critical, set by the human. It also goes first in line to start. Only so you know how much rides on this task.',
    )
    // the block still ends where it did, with the lines after it intact
    expect(readBrief(critical.desc)?.lines.at(-1)?.label).toBe('Priority')
  })

  test('a task added for a time takes its level to the start: the brief says the last change, even one made while it waited', async () => {
    const { w, machine, startedOf } = fresh()
    const p = await w.places.add(repo(), 'level-scheduled')
    machine({ herdr: false })
    const later = Date.now() + 86_400_000
    const t = w.engine.add({ project: p.name, title: 'Tomorrow', desc: 'Add t.txt.', by: 'test', at: later, level: { level: 'high', by: 'the human', why: 'first reason' } })
    expect([t.priorityLevel, t.scheduled?.priorityLevel]).toEqual(['high', 'high'])
    // no Settings block yet: it is built when the task starts
    expect(t.desc).toBe('Add t.txt.')
    // changed while it waits: both places follow, and a normal level takes the key from both
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'polylog coordinator', why: 'second reason' })
    expect([t.priorityLevel, t.scheduled?.priorityLevel]).toEqual(['critical', 'critical'])
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'x' })
    expect([t.scheduled?.priorityLevel, 'priorityLevel' in must(t.scheduled)]).toEqual([undefined, false])
    w.engine.setPriorityLevel(t.id, 'critical', { by: 'polylog coordinator', why: 'third reason' })
    machine({ herdr: true })
    expect(await w.engine.startNow(t.id)).toEqual({})
    await until(() => startedOf(t.id))
    expect(t.scheduled).toBeUndefined()
    expect(readBrief(t.desc)?.lines.find((l) => l.label === 'Priority')?.text).toStartWith('critical, set by polylog coordinator: third reason.')
    // one scheduled at a level and lowered before it starts has no line
    const u = w.engine.add({ project: p.name, title: 'Lowered', desc: 'Add u.txt.', by: 'test', at: later, level: { level: 'high', by: 'x' } })
    w.engine.setPriorityLevel(u.id, 'normal', { by: 'x' })
    await w.engine.startNow(u.id)
    expect(u.desc).not.toContain('Priority:')
    expect(u.priorityLevel).toBeUndefined()
    // a level kept on the task but missing from its schedule (an older record) reads as normal at the start
    const v = w.engine.add({ project: p.name, title: 'Odd', desc: 'Add v.txt.', by: 'test', at: later, level: { level: 'high', by: 'x' } })
    delete must(v.scheduled).priorityLevel
    await w.engine.startNow(v.id)
    expect(v.priorityLevel).toBeUndefined()
    expect(v.desc).not.toContain('Priority:')
  })

  test('a started task keeps a level set after its brief was written: the brief is not rewritten', async () => {
    const { w } = fresh()
    const { t } = await started(w, repo(), 'level-late')
    const brief = t.desc
    w.engine.setPriorityLevel(t.id, 'high', { by: 'the human', why: 'later' })
    expect(t.desc).toBe(brief)
    expect(t.priorityLevel).toBe('high')
  })
})
