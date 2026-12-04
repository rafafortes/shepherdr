// Models by priority in the engine: who runs a task and who reviews it follows its priority where Settings name a chain for
// that priority (task.critical.agent…, reviewer.critical.agent…): what task add or Start with… chose beats it, it beats
// Settings' own, and a priority that names none (Same as Normal) is a normal task all the way: the same agent, the same
// backups. A priority change on a task that has not started picks its agent and reviewer again and writes its brief's lines;
// on one that has started it keeps the agent and gives the new reviewer from the next round. A Settings change to a
// priority's keys reaches only the waiting tasks of that priority (engine-world.ts).
import { describe, expect, test } from 'bun:test'
import { readBrief } from '../shared/brief.ts'
import { levelPairs } from '../shared/priority-keys.ts'
import { repo, started, until, world } from './engine-world.ts'

const SPARK = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'

/** a world where one task at a time runs on this machine, every CLI is installed and the tasks' backups are real */
function fresh() {
  const w = world()
  w.engine.tasks.splice(0)
  w.engine.installed = () => true
  expect(w.settings.set('machine.maxTasks', '1').ok).toBe(true)
  return w
}

/** critical's chain: tasks on pi (the Spark) with Claude Code as their one backup, reviewed by Claude Code with a pi backup.
 *  High is left alone, so it follows Normal (Claude Code, backed up by Codex, reviewed by Codex) */
function chain(w: ReturnType<typeof world>, at: 'machine' | { space: string } = 'machine') {
  for (const [k, v] of [
    ['task.critical.agent', 'pi'],
    ['task.critical.model', SPARK],
    ['task.critical.effort', 'low'],
    ['task.critical.fallback', 'claude'],
    ['reviewer.critical.agent', 'claude'],
    ['reviewer.critical.fallback', 'pi'],
  ])
    expect(w.settings.set(k, v, at).ok).toBe(true)
}

/** a line of a brief's Settings block: its text and the mark that says where it was set */
const lineOf = (desc: string, label: string) => readBrief(desc)?.lines.find((l) => l.label === label)

describe('who runs a task, and who reviews it', () => {
  test('a task added at a priority with a chain runs on it and is reviewed by its reviewer; its brief says so', async () => {
    const w = fresh()
    chain(w)
    const p = await w.places.add(repo(), 'pm-add')
    const plain = w.engine.add({ project: p.name, title: 'Plain', desc: 'Add a.txt.', by: 'test' })
    const crit = w.engine.add({ project: p.name, title: 'Critical', desc: 'Add b.txt.', by: 'test', level: { level: 'critical', by: 'the human' } })
    expect(crit.agent).toMatchObject({ kind: 'pi', model: SPARK, effort: 'low' })
    expect(crit.reviewer).toMatchObject({ kind: 'claude' })
    // a normal task of the same space is what it always was
    expect(plain.agent).toMatchObject({ kind: 'claude' })
    expect(plain.reviewer).toMatchObject({ kind: 'codex' })
    // the brief's Agent and Reviewer lines name the priority's, marked as the machine's setting; the Priority line is there
    expect(lineOf(crit.desc, 'Agent')?.text).toContain(`pi (model ${SPARK}, low effort)`)
    expect(lineOf(crit.desc, 'Agent')?.by).toBeDefined()
    expect(lineOf(crit.desc, 'Reviewer')?.text).toContain('Claude Code')
    expect(lineOf(crit.desc, 'Priority')?.text).toStartWith('critical, set by the human')
    expect(lineOf(plain.desc, 'Agent')?.text).toContain('Claude Code')
    expect(lineOf(plain.desc, 'Priority')).toBeUndefined()
  })

  test('a priority that names no chain follows Normal: the same agent, the same reviewer, byte for byte what a normal task has', async () => {
    const w = fresh()
    chain(w)
    const p = await w.places.add(repo(), 'pm-follow')
    const plain = w.engine.add({ project: p.name, title: 'Plain', desc: 'Add a.txt.', by: 'test' })
    const high = w.engine.add({ project: p.name, title: 'High', desc: 'Add a.txt.', by: 'test', level: { level: 'high', by: 'the human' } })
    expect(high.agent).toEqual(plain.agent)
    expect(high.reviewer).toEqual(plain.reviewer)
    // its brief differs by the Priority line alone
    expect(high.desc.replace(/\n- Priority: [^\n]*/, '')).toBe(plain.desc.replaceAll(plain.id, high.id))
    expect(w.engine.chainLevel(high, 'task')).toBe('normal')
    expect(w.engine.chainLevel(high, 'reviewer')).toBe('normal')
    // a priority that does name one is its own
    const crit = w.engine.add({ project: p.name, title: 'Crit', desc: 'Add c.txt.', by: 'test', level: { level: 'critical', by: 'the human' } })
    expect([w.engine.chainLevel(crit, 'task'), w.engine.chainLevel(crit, 'reviewer')]).toEqual(['critical', 'critical'])
  })

  test('what task add chose for one task beats its priority’s chain, which beats Settings’: the agent and the reviewer each', async () => {
    const w = fresh()
    chain(w)
    const p = await w.places.add(repo(), 'pm-chosen')
    const own = w.engine.add({
      project: p.name,
      title: 'Own',
      desc: 'Add a.txt.',
      by: 'test',
      level: { level: 'critical', by: 'the human' },
      agent: { kind: 'codex' },
      reviewer: { kind: 'pi' },
    })
    expect(own.agent).toMatchObject({ kind: 'codex' })
    expect(own.chosen).toBeTruthy()
    expect(own.reviewer).toMatchObject({ kind: 'pi' })
    expect(own.reviewerChosen).toBeTruthy()
    // only the effort chosen: the priority's CLI and model stay
    const effort = w.engine.add({ project: p.name, title: 'Effort', desc: 'Add b.txt.', by: 'test', level: { level: 'critical', by: 'the human' }, agent: { effort: 'high' } })
    expect(effort.agent).toMatchObject({ kind: 'pi', model: SPARK, effort: 'high' })
  })

  test('a space’s own chain for a priority is its tasks’, and another space’s tasks follow what theirs name', async () => {
    const w = fresh()
    const own = await w.places.add(repo(), 'pm-space-own')
    const other = await w.places.add(repo(), 'pm-space-other')
    chain(w, { space: own.name })
    const a = w.engine.add({ project: own.name, title: 'Own', desc: 'Add a.txt.', by: 'test', level: { level: 'critical', by: 'x' } })
    const b = w.engine.add({ project: other.name, title: 'Other', desc: 'Add b.txt.', by: 'test', level: { level: 'critical', by: 'x' } })
    expect(a.agent).toMatchObject({ kind: 'pi' })
    expect(b.agent).toMatchObject({ kind: 'claude' })
  })
})

describe('a task held for room starts on its own priority’s models', () => {
  // upstream issue #1445 (a task held by the start limit started later on the default model, not the one set for it): here the
  // agent is chosen when the task is added and kept on it, so what starts when its turn comes is that choice
  test('a high task held behind the machine’s one slot starts on its priority’s chain when the slot frees, not on Normal’s', async () => {
    const w = fresh()
    for (const [k, v] of [
      ['task.high.agent', 'pi'],
      ['task.high.model', SPARK],
      ['task.high.effort', 'low'],
    ])
      expect(w.settings.set(k, v, 'machine').ok).toBe(true)
    const first = await started(w, repo(), 'pm-held', 'At work', 'Add a.txt.')
    const held = w.engine.add({ project: first.p.name, title: 'Held', desc: 'Add b.txt.', by: 'test', level: { level: 'high', by: 'the human' } })
    expect(w.engine.statusOf(held)).toBe('queued')
    expect(held.agent).toMatchObject({ kind: 'pi', model: SPARK, effort: 'low' })
    expect(w.started.some((s) => s.key === `${held.id}/Agent`)).toBe(false)
    // the slot frees: it starts, on that agent
    first.t.closed = true
    w.engine.release()
    await until(() => w.started.some((s) => s.key === `${held.id}/Agent`))
    expect(w.started.find((s) => s.key === `${held.id}/Agent`)).toMatchObject({ kind: 'pi', model: SPARK })
  })
})

describe('the backups of a task', () => {
  test('a priority with a chain has its own backups only; one that follows Normal has Normal’s; a backup the task keeps for itself wins', async () => {
    const w = fresh()
    chain(w)
    const p = await w.places.add(repo(), 'pm-backups')
    const own = (level?: 'high' | 'critical', set?: Record<string, string>) => w.engine.backupsFor('task', p.name, set, level)
    // Normal's backup is Codex unless set; critical names Claude Code, which Normal's chain never sees
    expect(own()).toEqual([{ n: 1, to: { kind: 'codex' } }])
    expect(own('critical')).toEqual([{ n: 1, to: { kind: 'claude' } }])
    expect(own('high')).toEqual([{ n: 1, to: { kind: 'codex' } }])
    expect(w.engine.backupHarnesses('task', p.name, undefined, 'critical')).toEqual([{ kind: 'claude' }])
    // a priority whose chain has no backup has none, even where Normal has: it never borrows
    expect(w.settings.set('task.critical.fallback', 'off', 'machine').ok).toBe(true)
    expect(own('critical')).toEqual([])
    expect(own()).toEqual([{ n: 1, to: { kind: 'codex' } }])
    // the task's own backup (task add --set task.fallback=…) beats its priority's
    expect(own('critical', { 'task.fallback': 'pi' })).toEqual([{ n: 1, to: { kind: 'pi' } }])
  })

  test('a backup of the priority’s chain that cannot go in says why, with the row to change', async () => {
    const w = fresh()
    chain(w)
    const p = await w.places.add(repo(), 'pm-why')
    w.engine.installed = (kind: string) => kind !== 'claude'
    expect(w.engine.backupsFor('task', p.name, undefined, 'critical')).toEqual([{ n: 1, why: "Claude Code isn't installed on this machine" }])
    w.engine.installed = () => true
    // the backup's model is one its CLI lacks (Settings accepts it while the CLI was another): the plan says why, and where
    const [pair] = levelPairs('task', 'critical').slice(1)
    expect(w.settings.set(pair.cli, 'pi', 'machine').ok).toBe(true)
    expect(w.settings.set(pair.model, 'spark/qwen', 'machine').ok).toBe(true)
    expect(w.settings.set(pair.cli, 'claude', 'machine').ok).toBe(true)
    expect(w.engine.backupsFor('task', p.name, undefined, 'critical')).toEqual([
      { n: 1, why: "Claude Code has no model spark/qwen: Settings → Models → Priority → Tasks · Critical → Backup model is set to one it doesn't have" },
    ])
  })

  test('a running task that cannot go on goes to its priority’s backup, and a normal one to Normal’s', async () => {
    const w = fresh()
    expect(w.settings.set('machine.maxTasks', '10').ok).toBe(true)
    chain(w)
    const p = await w.places.add(repo(), 'pm-takeover')
    const crit = w.engine.add({ project: p.name, title: 'Critical', desc: 'Add a.txt.', by: 'test', level: { level: 'critical', by: 'x' } })
    const plain = w.engine.add({ project: p.name, title: 'Plain', desc: 'Add b.txt.', by: 'test' })
    await until(() => [crit, plain].every((t) => w.started.some((s) => s.key === `${t.id}/Agent`)))
    w.brief(`${crit.id}/Agent`)
    w.brief(`${plain.id}/Agent`)
    const kindOf = (id: string) => ([...w.started].reverse().find((s) => s.key === `${id}/Agent`) as { kind?: string } | undefined)?.kind
    expect([kindOf(crit.id), kindOf(plain.id)]).toEqual(['pi', 'claude'])
    await w.engine.cantGoOn(crit.id, 'Out of allowance')
    await w.engine.cantGoOn(plain.id, 'Out of allowance')
    // critical: Claude Code, its chain's one backup; normal: Codex, Normal's
    expect([kindOf(crit.id), kindOf(plain.id)]).toEqual(['claude', 'codex'])
    expect(crit.tookOver).toMatchObject({ from: 'pi', to: 'claude', step: 1 })
    expect(plain.tookOver).toMatchObject({ from: 'claude', to: 'codex', step: 1 })
  })

  test('the reviewer’s backups follow the task’s priority the same way', async () => {
    const w = fresh()
    chain(w)
    const p = await w.places.add(repo(), 'pm-review-chain')
    const crit = w.engine.add({ project: p.name, title: 'Critical', desc: 'Add a.txt.', by: 'test', level: { level: 'critical', by: 'x' } })
    const plain = w.engine.add({ project: p.name, title: 'Plain', desc: 'Add b.txt.', by: 'test' })
    expect(w.engine.reviewChain(crit)).toEqual([
      { n: 0, h: expect.objectContaining({ kind: 'claude' }) },
      { n: 1, h: expect.objectContaining({ kind: 'pi' }) },
    ])
    expect(w.engine.reviewChain(plain).map((x) => x.h.kind)).toEqual(['codex'])
  })
})

describe('a priority change on a task that has not started', () => {
  test('its agent and reviewer are its new priority’s, its brief says so and a card says where it starts', async () => {
    const w = fresh()
    chain(w)
    const first = await started(w, repo(), 'pm-waiting', 'At work', 'Add a.txt.')
    w.brief(first.key)
    const q = w.engine.add({ project: first.p.name, title: 'Waits', desc: 'Add b.txt.\n\nKeep it small.', by: 'test' })
    expect(w.engine.statusOf(q)).toBe('queued')
    expect(q.agent).toMatchObject({ kind: 'claude' })
    const before = q.desc

    const up = w.engine.setPriorityLevel(q.id, 'critical', { by: 'the human', why: 'main is red' })
    expect(up.runs).toMatchObject({ waiting: true, unbuilt: false, agentChosen: false, agent: { kind: 'pi', model: SPARK }, reviewer: { kind: 'claude' } })
    expect(q.agent).toMatchObject({ kind: 'pi', model: SPARK, effort: 'low' })
    expect(q.reviewer).toMatchObject({ kind: 'claude' })
    expect(lineOf(q.desc, 'Agent')?.text).toContain('pi (')
    expect(lineOf(q.desc, 'Reviewer')?.text).toContain('Claude Code')
    expect(lineOf(q.desc, 'Priority')?.text).toStartWith('critical, set by the human: main is red')
    // the words above the block stay byte for byte
    expect(q.desc.startsWith('Add b.txt.\n\nKeep it small.\n\nSettings:')).toBe(true)
    expect(readBrief(q.desc)?.before).toBe(readBrief(before)?.before)
    // it was never started, and nothing was sent to it
    expect(w.started.some((s) => s.key === `${q.id}/Agent`)).toBe(false)
    expect(w.posted.some((x) => x.key === `${q.id}/Agent` && x.card?.text === `Starts on pi (${SPARK}, low) when its turn comes`)).toBe(true)
    expect(w.posted.some((x) => x.key === `${q.id}/Agent` && x.card?.text === 'Reviewed by Claude Code when its turn comes')).toBe(true)

    // lowered again: back on Normal's, the Priority line gone, the same bytes as before
    const down = w.engine.setPriorityLevel(q.id, 'normal', { by: 'the human' })
    expect(down.runs).toMatchObject({ waiting: true, agent: { kind: 'claude' }, reviewer: { kind: 'codex' } })
    expect(q.agent).toMatchObject({ kind: 'claude' })
    expect(q.reviewer).toMatchObject({ kind: 'codex' })
    expect(q.desc).toBe(before)
  })

  test('what task add chose stays; the same priority again and a priority that follows Normal change nothing the task runs on', async () => {
    const w = fresh()
    chain(w)
    const first = await started(w, repo(), 'pm-chosen-change', 'At work', 'Add a.txt.')
    w.brief(first.key)
    const q = w.engine.add({ project: first.p.name, title: 'Chosen', desc: 'Add b.txt.', by: 'test', agent: { kind: 'codex' }, reviewer: { kind: 'pi' } })
    const r = w.engine.setPriorityLevel(q.id, 'critical', { by: 'the human' })
    expect(r.runs).toMatchObject({ waiting: true, agentChosen: true })
    expect(q.agent).toMatchObject({ kind: 'codex' })
    expect(q.reviewer).toMatchObject({ kind: 'pi' })
    // only the Priority line changed in its brief
    expect(lineOf(q.desc, 'Priority')?.text).toStartWith('critical, set by the human')
    expect(lineOf(q.desc, 'Agent')?.text).toContain('Codex')
    // high names no chain: the task's agent and reviewer are Normal's, and no card says it moves
    const plain = w.engine.add({ project: first.p.name, title: 'Plain', desc: 'Add c.txt.', by: 'test' })
    const cards = w.posted.length
    const high = w.engine.setPriorityLevel(plain.id, 'high', { by: 'the human' })
    expect(high.runs).toMatchObject({ agent: { kind: 'claude' }, reviewer: { kind: 'codex' } })
    expect(w.posted.length).toBe(cards)
    // the same priority again changes nothing and still says what it runs on
    const same = w.engine.setPriorityLevel(plain.id, 'high', { by: 'the human' })
    expect(same).toMatchObject({ changed: false, runs: { waiting: true, agent: { kind: 'claude' } } })
  })

  test('a task added for a time reads its priority’s models when it starts, whichever priority it has then', async () => {
    const w = fresh()
    chain(w)
    expect(w.settings.set('machine.maxTasks', '10').ok).toBe(true)
    const p = await w.places.add(repo(), 'pm-scheduled')
    const t = w.engine.add({ project: p.name, title: 'Tonight', desc: 'Add hi.txt.', by: 'test', at: Date.now() + 3_600_000 })
    // nothing of Settings is read yet: the brief is the words it was added with
    const up = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human', why: 'tonight matters' })
    expect(up.runs).toMatchObject({ waiting: true, unbuilt: true, agentChosen: false, agent: { kind: 'pi' }, reviewer: { kind: 'claude' } })
    expect(t.desc).toBe('Add hi.txt.')
    expect(t.scheduled?.priorityLevel).toBe('critical')
    // its time is now: it starts on its priority's agent, with its brief's lines to match
    w.engine.schedule(t.id, null)
    await until(() => w.started.some((s) => s.key === `${t.id}/Agent`))
    const go = w.started.find((s) => s.key === `${t.id}/Agent`)
    expect(go).toMatchObject({ kind: 'pi', model: SPARK })
    expect(go?.first).toContain('- Priority: critical, set by the human: tonight matters')
    expect(t.reviewer).toMatchObject({ kind: 'claude' })
    // a scheduled task whose priority came back to normal before it starts reads Normal's
    const u = w.engine.add({ project: p.name, title: 'Later', desc: 'Add u.txt.', by: 'test', at: Date.now() + 3_600_000, level: { level: 'critical', by: 'x' } })
    const down = w.engine.setPriorityLevel(u.id, 'normal', { by: 'x' })
    expect(down.runs).toMatchObject({ unbuilt: true, agent: { kind: 'claude' }, reviewer: { kind: 'codex' } })
    expect(u.scheduled?.priorityLevel).toBeUndefined()
  })
})

describe('a priority change on a To do task, whose agent has its brief already', () => {
  test('it is told its new reviewer and its new priority with its go, once, and is not started before', async () => {
    const w = fresh()
    chain(w)
    expect(w.settings.set('machine.maxTasks', '10').ok).toBe(true)
    const p = await w.places.add(repo(), 'pm-todo')
    const t = w.engine.add({ project: p.name, title: 'Todo', desc: 'Add a.txt.\n\nWait for my go.', by: 'test' })
    await until(() => w.started.some((s) => s.key === `${t.id}/Agent`))
    w.brief(`${t.id}/Agent`)
    w.engine.todo(t.id)
    expect(w.engine.statusOf(t)).toBe('todo')
    const sentBefore = w.sent.length
    const up = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human', why: 'the release waits' })
    expect(up.runs.waiting).toBe(true)
    // nothing reaches its agent now; the note it will read at its go says both changes
    expect(w.sent.length).toBe(sentBefore)
    expect(t.reviewerNote).toContain('Your reviewer changed while you waited')
    expect(t.reviewerNote).toContain("Your task's priority changed while you waited: it is critical now, as your brief's Settings block says.")
    expect(w.posted.some((x) => x.key === `${t.id}/Agent` && x.card?.text === 'Reviewed by Claude Code: its agent is told at its go')).toBe(true)
    // lowered before its go: the note says it is normal again, and that its brief has no Priority line
    w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    expect(t.reviewerNote).toContain("Your task's priority changed while you waited: it is normal now, so your brief's Settings block has no Priority line.")
    // its go carries the note, once
    w.engine.startNow(t.id)
    await until(() => w.sent.some((s) => s.key === `${t.id}/Agent` && s.text.includes("Your task's priority changed")))
    expect(t.reviewerNote).toBeUndefined()
  })
})

describe('a priority change on a task that has started', () => {
  test('its agent stays where it is; its reviewer is the new priority’s from its next round, and the brief it read keeps its Priority line', async () => {
    const w = fresh()
    chain(w)
    const { t, key } = await started(w, repo(), 'pm-started', 'At work', 'Add a.txt.')
    w.brief(key)
    expect(w.engine.statusOf(t)).toBe('work')
    const brief = t.desc
    const up = w.engine.setPriorityLevel(t.id, 'critical', { by: 'the human', why: 'the release waits' })
    expect(up.runs).toMatchObject({ waiting: false, agent: { kind: 'claude' }, reviewer: { kind: 'claude' } })
    // the agent is where it was, and nothing was restarted or sent
    expect(t.agent).toMatchObject({ kind: 'claude' })
    expect(w.started.filter((s) => s.key === key)).toHaveLength(1)
    expect(w.sent.filter((s) => s.key === key)).toHaveLength(0)
    // the review round to come is the new reviewer's; its brief's Reviewer line follows, the Priority line it read stays as written
    expect(t.reviewer).toMatchObject({ kind: 'claude' })
    expect(lineOf(t.desc, 'Reviewer')?.text).toContain('Claude Code')
    expect(lineOf(t.desc, 'Priority')).toBeUndefined()
    expect(t.reviewerNote).toBeUndefined()
    expect(w.posted.some((x) => x.key === key && x.card?.text === 'Reviewed by Claude Code from its next review round')).toBe(true)
    // lowering never moves a running agent, and the reviewer goes back
    const down = w.engine.setPriorityLevel(t.id, 'normal', { by: 'the human' })
    expect(down.runs).toMatchObject({ waiting: false, agent: { kind: 'claude' }, reviewer: { kind: 'codex' } })
    expect(w.started.filter((s) => s.key === key)).toHaveLength(1)
    expect(t.desc).toBe(brief)
  })
})

describe('Settings changed for a priority: only its waiting tasks', () => {
  /** a space with a task at work and three waiting: a normal one, a high one (follows Normal) and a critical one (a chain) */
  async function tasks(name: string) {
    const w = fresh()
    chain(w)
    const first = await started(w, repo(), name, 'At work', 'Add a.txt.')
    w.brief(first.key)
    const add = (title: string, level?: 'high' | 'critical') => w.engine.add({ project: first.p.name, title, desc: `Add ${title}.`, by: 'test', ...(level ? { level: { level, by: 'x' } } : {}) })
    return { w, p: first.p, normal: add('normal'), high: add('high', 'high'), crit: add('crit', 'critical'), first: first.t }
  }

  test('a critical key reaches the critical tasks and nothing else; Normal’s key reaches what reads Normal’s chain, a priority that follows it included', async () => {
    const { w, p, normal, high, crit } = await tasks('pm-retune')
    expect([normal, high, crit].map((t) => t.agent?.kind)).toEqual(['claude', 'claude', 'pi'])
    // critical's primary changes: only critical's waiting task takes it
    expect(w.settings.set('task.critical.agent', 'codex', 'machine').ok).toBe(true)
    expect(w.settings.set('task.critical.model', 'default', 'machine').ok).toBe(true)
    const dry = w.engine.retuneWaiting({ space: p.name }, true, 'critical')
    expect(dry).toMatchObject({ changed: 1, spaces: [{ name: p.name, on: { kind: 'codex' }, changed: 1 }] })
    expect([crit.agent?.kind, normal.agent?.kind]).toEqual(['pi', 'claude'])
    w.engine.retuneWaiting({ space: p.name }, false, 'critical')
    expect([normal, high, crit].map((t) => t.agent?.kind)).toEqual(['claude', 'claude', 'codex'])
    // Normal's primary changes: the normal task and the high one (which follows Normal) take it, never the critical one
    expect(w.settings.set('task.agent', 'pi', { space: p.name }).ok).toBe(true)
    const normals = w.engine.retuneWaiting({ space: p.name })
    expect(normals).toMatchObject({ changed: 2, spaces: [{ name: p.name, changed: 2 }] })
    expect([normal, high, crit].map((t) => t.agent?.kind)).toEqual(['pi', 'pi', 'codex'])
  })

  test('the same through the keys a scope names (Everywhere or the machine), where a space with its own setting keeps it', async () => {
    const { w, normal, crit } = await tasks('pm-retune-scope')
    expect(w.settings.set('task.critical.agent', 'opencode', 'machine').ok).toBe(true)
    expect(w.engine.retuneWaiting({ key: 'task.critical.agent' }, false, 'critical')).toMatchObject({ changed: 1 })
    expect(crit.agent?.kind).toBe('opencode')
    expect(normal.agent?.kind).toBe('claude')
  })

  test('a critical backup and a critical reviewer change only the critical tasks too', async () => {
    const { w, p, normal, high, crit } = await tasks('pm-retune-more')
    // the reviewer chain of critical: its own reviewer, written into the brief of the critical task only
    expect(w.settings.set('reviewer.critical.agent', 'pi', 'machine').ok).toBe(true)
    const rv = w.engine.retuneReviewers({ space: p.name }, false, 'critical')
    expect(rv).toMatchObject({ changed: 1 })
    expect([normal, high, crit].map((t) => t.reviewer?.kind)).toEqual(['codex', 'codex', 'pi'])
    // Normal's reviewer reaches the normal and high tasks (high follows Normal) and leaves the critical one on its own
    expect(w.settings.set('reviewer.agent', 'claude', { space: p.name }).ok).toBe(true)
    expect(w.engine.retuneReviewers({ space: p.name })).toMatchObject({ changed: 2 })
    expect([normal, high, crit].map((t) => t.reviewer?.kind)).toEqual(['claude', 'claude', 'pi'])
    // backups: critical's chain has its own, the dry run counts the waiting critical task alone
    expect(w.settings.set('task.critical.fallback', 'codex', 'machine').ok).toBe(true)
    const bk = w.engine.retuneBackups({ space: p.name }, true, 'critical')
    expect(bk.changed + bk.same + bk.follow).toBe(1)
    const normalBackups = w.engine.retuneBackups({ space: p.name }, true)
    expect(normalBackups.changed + normalBackups.same + normalBackups.follow).toBe(2)
  })
})
