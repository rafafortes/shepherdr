// biome-ignore-all lint/style/noNonNullAssertion: the test world's task and worktree are known to exist once started
// Once every review round is used, ready and merge take the final commit unreviewed (upstream's #1557, ported): the fix of
// the last findings must not cost a round of its own. It is never taken silently: Shepherdr puts a line in the task's
// Facts (the PR body, the merge commit, the ready news) and on its chat's card, once, whichever of ready and merge comes
// first. A round the human adds later is judged like any other, and the rebase and dropped refusals hold at the cap.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { factsOf } from '../server/live/engine/engine.ts'
import { repo, sh, started, world } from './engine-world.ts'

setDefaultTimeout(60_000)

type World = ReturnType<typeof world>
type Task = Awaited<ReturnType<typeof started>>['t']

/** a started task whose one round is spent on a first commit, then a fix committed after it: the last fix, unreviewed */
async function lastFix(w: World, name: string, rounds = 1) {
  const dir = repo()
  const { t } = await started(w, dir, name)
  writeFileSync(join(t.worktree!, 'hello.txt'), 'hello\n')
  sh('git add -A && git commit -qm "add hello"', t.worktree!)
  t.rounds = rounds
  await spend(w, t)
  const reviewed = head(t)
  writeFileSync(join(t.worktree!, 'fix.txt'), 'fix one\nfix two\n')
  writeFileSync(join(t.worktree!, 'hello.txt'), 'hello there\n')
  sh('git add -A && git commit -qm "fix the findings"', t.worktree!)
  return { t, dir, reviewed }
}

const head = (t: Task) => sh('git rev-parse HEAD', t.worktree!)

/** count and finish one round on HEAD, as `shepherdr review` then `--done` do */
async function spend(w: World, t: Task) {
  const counted = await w.engine.reviewRound(t.id)
  if ('wait' in counted) throw new Error('no reviewer free for the round')
  expect(w.engine.reviewDone(t.id)).toBe(true)
}

/** the cards Shepherdr posted on a task's chat for its unreviewed fix */
const cards = (w: World) => w.posted.filter((p) => p.id.startsWith('unreviewed:'))

describe('the last fix, taken unreviewed once the rounds are used', () => {
  test('ready takes it, and says so in the Facts, on the card and to its agent, with the range and its size', async () => {
    const w = world()
    const { t, reviewed } = await lastFix(w, 'ready-takes-it')
    const line = `review: all 1 review round used; the last fix (${reviewed.slice(0, 7)}..${head(t).slice(0, 7)}, 2 files, +3 -1) was not reviewed again`
    const r = await w.engine.done(t.id, 'Changed hello', 'checks passed · not proven: iOS')
    expect(r).toEqual({ state: 'ready', note: line })
    expect(t.reported).toBe(true)
    // Shepherdr's line leads the Facts, whatever its agent wrote there, and the agent's own words follow
    expect(w.engine.view(t).facts).toBe(`${line} · checks passed · not proven: iOS`)
    expect(factsOf(t)).toBe(w.engine.view(t).facts)
    // one card in the task's chat, with the same words
    expect(cards(w)).toHaveLength(1)
    expect(cards(w)[0]).toMatchObject({ key: `${t.id}/Agent`, card: { task: t.id, text: line } })
  })

  test('the same commit said again says nothing new: one card, one line, whatever is asked again', async () => {
    const w = world()
    const { t } = await lastFix(w, 'said-once')
    await w.engine.done(t.id, 'Changed hello', 'checks passed')
    const text = t.unreviewed!.text
    expect(await w.engine.reviewGate(t)).toBeUndefined()
    await w.engine.done(t.id, 'Changed hello again', 'checks passed again')
    expect(cards(w)).toHaveLength(1)
    expect(t.unreviewed!.text).toBe(text)
    // the agent's facts are replaced by the next ready, Shepherdr's line is not its to drop or repeat
    expect(w.engine.view(t).facts).toBe(`${text} · checks passed again`)
    expect(w.engine.view(t).facts!.split(text)).toHaveLength(2)
  })

  test('a task with no facts of its own still carries the line', async () => {
    const w = world()
    const { t } = await lastFix(w, 'no-facts')
    await w.engine.done(t.id, 'Changed hello')
    expect(t.facts).toBeUndefined()
    expect(w.engine.view(t).facts).toBe(t.unreviewed!.text)
  })

  test('a further fix moves the line to its own range, and its card is a new one', async () => {
    const w = world()
    const { t, reviewed } = await lastFix(w, 'moved-on')
    await w.engine.done(t.id, 'Changed hello', 'checks passed')
    const first = head(t)
    writeFileSync(join(t.worktree!, 'more.txt'), 'more\n')
    sh('git add -A && git commit -qm "one more"', t.worktree!)
    await w.engine.done(t.id, 'Changed hello', 'checks passed')
    expect(t.unreviewed).toMatchObject({ head: head(t), since: reviewed })
    expect(t.unreviewed!.text).toContain(`${reviewed.slice(0, 7)}..${head(t).slice(0, 7)}, 3 files`)
    expect(t.unreviewed!.text).not.toContain(first.slice(0, 7))
    expect(cards(w).map((c) => c.id)).toEqual([`unreviewed:${t.id}:${first.slice(0, 7)}`, `unreviewed:${t.id}:${head(t).slice(0, 7)}`])
  })

  test('a fix taken back (the branch back on its reviewed commit) takes the line away from its Facts', async () => {
    const w = world()
    const { t, reviewed } = await lastFix(w, 'fix-taken-back')
    await w.engine.done(t.id, 'Changed hello', 'checks passed')
    expect(t.unreviewed).toBeDefined()
    sh(`git reset -q --hard ${reviewed}`, t.worktree!)
    expect(await w.engine.reviewGate(t)).toBeUndefined()
    expect(t.unreviewed).toBeUndefined()
    expect(w.engine.view(t).facts).toBe('checks passed')
  })

  test('while a round is left the fix is refused as always, and nothing is said', async () => {
    const w = world()
    const { t } = await lastFix(w, 'round-left', 2)
    const refused = await w.engine.done(t.id, 'Changed hello', 'checks passed').catch((e: Error) => e.message)
    expect(refused).toContain('Review is on and your final commit')
    expect(refused).toContain('1 of 2 rounds left')
    expect(t.unreviewed).toBeUndefined()
    expect(t.reported).toBeUndefined()
    expect(cards(w)).toHaveLength(0)
    expect(w.engine.view(t).facts).toBeUndefined()
  })

  test('a round its coordinator added is the last: after it the fix is taken again, and a reviewed one carries no line', async () => {
    const w = world()
    const { t } = await lastFix(w, 'added-round')
    await w.engine.done(t.id, 'Changed hello', 'checks passed')
    expect(t.unreviewed).toBeDefined()
    // the human asks for a round: it is refused again until the round is run, and the line goes once the fix is reviewed
    await w.engine.reviewMore(t.id, t.project)
    expect(await w.engine.reviewGate(t)).toContain('1 of 2 rounds left')
    await spend(w, t)
    expect(t.unreviewed).toBeUndefined()
    expect(await w.engine.done(t.id, 'Changed hello', 'checks passed')).toEqual({ state: 'ready' })
    expect(w.engine.view(t).facts).toBe('checks passed')
    // a fix after that round has no round left again (one added, ever): taken, with the words for two rounds
    writeFileSync(join(t.worktree!, 'later.txt'), 'later\n')
    sh('git add -A && git commit -qm "a later fix"', t.worktree!)
    const r = await w.engine.done(t.id, 'Changed hello', 'checks passed')
    expect(r.note).toContain('review: all 2 review rounds used; the last fix (')
    expect(r.note).toContain('1 file, +1 -0) was not reviewed again')
  })

  test('a rebase that moved the reviewed commit off the branch is named, with no range to give', async () => {
    const w = world()
    const { t, dir } = await lastFix(w, 'rebased-away')
    const reviewed = t.reviewed!.at(-1)!.commit
    writeFileSync(join(dir, 'elsewhere.txt'), 'other\n')
    sh('git add -A && git commit -qm "main moves"', dir)
    sh('git rebase main', t.worktree!)
    expect(await w.engine.reviewGate(t)).toBeUndefined()
    expect(t.unreviewed!.text).toBe(
      `review: all 1 review round used; the final commit ${head(t).slice(0, 7)} was not reviewed (the last reviewed commit ${reviewed.slice(0, 7)} is no longer on this branch)`,
    )
  })

  test('a task with no round recorded at all says so', async () => {
    const w = world()
    const dir = repo()
    const { t } = await started(w, dir, 'never-recorded')
    writeFileSync(join(t.worktree!, 'hello.txt'), 'hello\n')
    sh('git add -A && git commit -qm "add hello"', t.worktree!)
    t.rounds = 1
    // its one round was counted, but its lease ran out and nothing recorded a commit on it (a reviewer that reviewed nothing
    // would have given the round back; one that only timed out keeps it counted)
    await w.engine.reviewRound(t.id)
    w.engine.release(Date.now() + 60 * 60_000)
    expect(t.reviewed).toBeUndefined()
    expect(await w.engine.reviewGate(t)).toBeUndefined()
    expect(t.unreviewed!.text).toBe(`review: all 1 review round used; the final commit ${head(t).slice(0, 7)} was not reviewed (no round was recorded on it)`)
  })

  test('the rebase and dropped refusals hold at the cap: a short review, or the work back first', async () => {
    const w = world()
    const dir = repo()
    writeFileSync(join(dir, 'docs.md'), 'a\nb\nremove-me\nc\nd\ne\nf\n')
    sh('git add -A && git commit -qm "add docs"', dir)
    const { t } = await started(w, dir, 'dropped-at-the-cap')
    writeFileSync(join(t.worktree!, 'hello.txt'), 'hello\n')
    writeFileSync(join(t.worktree!, 'docs.md'), 'a\nb\nc\nd\ne\nf\n')
    sh('git add -A && git commit -qm "remove a line"', t.worktree!)
    t.rounds = 1
    await spend(w, t)
    writeFileSync(join(dir, 'docs.md'), 'a\nb\nremove-me\nc\nd\ne\nbase f\n')
    sh('git add -A && git commit -qm "base f"', dir)
    sh('git rebase main', t.worktree!)
    writeFileSync(join(t.worktree!, 'docs.md'), 'a\nb\nremove-me\nc\nd\ne\nbase f\n')
    sh('git add -A && git commit -qm "restore the line"', t.worktree!)
    expect(w.engine.reviewsLeft(t)).toBe(0)
    // the work the rebase dropped is named and refused, never taken as the last fix
    expect(await w.engine.reviewGate(t)).toContain('dropped')
    expect(t.unreviewed).toBeUndefined()
    expect(cards(w)).toHaveLength(0)
    await expect(w.engine.done(t.id, 'done')).rejects.toThrow('dropped')
  })
})

describe('merge takes the last fix too, and the line reaches the merge commit once', () => {
  test('merge without a ready first: the merge commit carries the line', async () => {
    const w = world()
    const { t, dir, reviewed } = await lastFix(w, 'merge-first')
    t.said = 'Changed hello'
    t.facts = 'checks passed'
    expect(await w.engine.merge(t.id, { self: true })).toMatchObject({ ok: true })
    const message = sh('git log -1 --format=%B', dir)
    expect(message).toContain(`Facts: review: all 1 review round used; the last fix (${reviewed.slice(0, 7)}..`)
    expect(message).toContain('2 files, +3 -1) was not reviewed again · checks passed')
    expect(message.split('was not reviewed again')).toHaveLength(2)
    expect(cards(w)).toHaveLength(1)
  })

  test('ready first and merge after: one line, one card, and the commit says it once', async () => {
    const w = world()
    const { t, dir } = await lastFix(w, 'ready-then-merge')
    await w.engine.done(t.id, 'Changed hello', 'checks passed')
    const line = t.unreviewed!.text
    expect(await w.engine.merge(t.id, { self: true })).toMatchObject({ ok: true })
    const message = sh('git log -1 --format=%B', dir)
    expect(message).toContain(`Facts: ${line} · checks passed`)
    expect(message.split(line)).toHaveLength(2)
    expect(cards(w)).toHaveLength(1)
    // once it went in, the gate has nothing left to judge: the line its merge carried stays in its Facts
    expect(await w.engine.reviewGate(t)).toBeUndefined()
    expect(t.unreviewed?.text).toBe(line)
    expect(w.engine.view(t).facts).toBe(`${line} · checks passed`)
  })

  test('a merge while a round is left is refused, and carries no line', async () => {
    const w = world()
    const { t, dir } = await lastFix(w, 'merge-refused', 2)
    const refused = await w.engine.merge(t.id, { self: true })
    expect(refused.ok).toBe(false)
    expect(refused.error).toContain('is not reviewed')
    expect(sh('git log -1 --format=%s', dir)).toBe('init')
    expect(t.unreviewed).toBeUndefined()
  })
})
