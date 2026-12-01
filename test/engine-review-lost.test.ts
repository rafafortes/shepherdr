// biome-ignore-all lint/style/noNonNullAssertion: the test world's task and worktree are known to exist once started
// A round whose reviewer reviewed nothing (it errored, was cut off or wrote nothing) is given back: it does not count
// against the brief's Review rounds, records no commit and frees its reviewer, up to LOST_ROUNDS_MAX rounds of one task
// (a reviewer that always fails must not keep a task reviewing for ever). A lease that only timed out stays counted, and so
// does a round that was recorded, while a short rebase review never counted at all.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LOST_ROUNDS_MAX } from '../server/live/engine/engine.ts'
import { repo, sh, started, world } from './engine-world.ts'

setDefaultTimeout(60_000)

type World = ReturnType<typeof world>

/** a started task with a commit of its own, at most `rounds` review rounds */
async function reviewed(w: World, name: string, rounds: number) {
  const { t } = await started(w, repo(), name)
  writeFileSync(join(t.worktree!, 'hello.txt'), 'hello\n')
  sh('git add -A && git commit -qm "add hello"', t.worktree!)
  t.rounds = rounds
  return t
}
type Task = Awaited<ReturnType<typeof reviewed>>

/** count a round, as `shepherdr review <id>` does */
async function count(w: World, t: Task) {
  const r = await w.engine.reviewRound(t.id)
  if ('wait' in r) throw new Error('no reviewer free for the round')
  return r
}

describe('a round that reviewed nothing is given back', () => {
  test('it frees its reviewer, records no commit and is not counted against the rounds', async () => {
    const w = world()
    const t = await reviewed(w, 'given-back', 2)
    await count(w, t)
    expect(w.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(1)
    const v = w.engine.reviewFailed(t.id)
    expect(v).toEqual({ why: 'given', round: 1, lost: 1, freed: true })
    // the round number was used (files and records stay unique) but the round is not counted
    expect(t.reviews).toBe(1)
    expect(t.lostReviews).toBe(1)
    expect(w.engine.normalReviews(t)).toBe(0)
    expect(w.engine.reviewsLeft(t)).toBe(2)
    expect(t.reviewed).toBeUndefined()
    expect(w.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
    // the next round is the second number and the first of the brief's rounds
    expect(await count(w, t)).toMatchObject({ round: 2, rounds: 2 })
    expect(w.engine.normalReviews(t)).toBe(1)
  })

  test('with one round, the round given back leaves the task its only round, and its commit still needs it', async () => {
    const w = world()
    const t = await reviewed(w, 'only-round', 1)
    await count(w, t)
    expect(w.engine.reviewsLeft(t)).toBe(0)
    w.engine.reviewFailed(t.id)
    expect(w.engine.reviewsLeft(t)).toBe(1)
    // a round is left, so the unreviewed commit is refused (not taken as the last fix) until one reviews it
    expect(await w.engine.reviewGate(t)).toContain('Review is on and your final commit')
    expect(t.unreviewed).toBeUndefined()
    await count(w, t)
    expect(w.engine.reviewDone(t.id)).toBe(true)
    expect(await w.engine.reviewGate(t)).toBeUndefined()
    expect(w.engine.reviewsLeft(t)).toBe(0)
  })

  test(`at most ${LOST_ROUNDS_MAX} rounds of one task are given back: the next such round counts`, async () => {
    const w = world()
    const t = await reviewed(w, 'bound', 3)
    for (let i = 1; i <= LOST_ROUNDS_MAX; i++) {
      await count(w, t)
      expect(w.engine.reviewFailed(t.id)).toMatchObject({ why: 'given', round: i, lost: i })
    }
    expect(w.engine.reviewsLeft(t)).toBe(3)
    await count(w, t)
    expect(w.engine.reviewFailed(t.id)).toMatchObject({ why: 'bound', round: LOST_ROUNDS_MAX + 1, lost: LOST_ROUNDS_MAX, freed: true })
    // it counts: three rounds were started, two given back, one used
    expect(t.reviews).toBe(3)
    expect(w.engine.normalReviews(t)).toBe(1)
    expect(w.engine.reviewsLeft(t)).toBe(2)
    expect(w.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
    // and a reviewer that always fails ends the rounds, as a reviewer that always answered would
    await count(w, t)
    w.engine.reviewFailed(t.id)
    await count(w, t)
    w.engine.reviewFailed(t.id)
    expect(w.engine.reviewsLeft(t)).toBe(0)
    await expect(w.engine.reviewRound(t.id)).rejects.toThrow('review rounds are used')
  })

  test('the same round is given back once, and a round recorded on a commit never is', async () => {
    const w = world()
    const t = await reviewed(w, 'once', 3)
    await count(w, t)
    expect(w.engine.reviewFailed(t.id)).toMatchObject({ why: 'given', lost: 1 })
    expect(w.engine.reviewFailed(t.id)).toMatchObject({ why: 'again', round: 1, lost: 1 })
    expect(t.lostReviews).toBe(1)
    await count(w, t)
    expect(w.engine.reviewDone(t.id)).toBe(true)
    expect(w.engine.reviewFailed(t.id)).toMatchObject({ why: 'recorded', round: 2, lost: 1 })
    expect(t.lostReviews).toBe(1)
    expect(w.engine.normalReviews(t)).toBe(1)
  })

  test('nothing to give back before any round, and a short rebase review never counted in the first place', async () => {
    const w = world()
    const t = await reviewed(w, 'nothing', 2)
    expect(w.engine.reviewFailed(t.id)).toEqual({ why: 'none', lost: 0 })
    await count(w, t)
    expect(w.engine.reviewDone(t.id)).toBe(true)
    // a short rebase review: counted in `reviews` and `rebaseReviews`, never against the rounds, so nothing is given back
    t.reviewLast = { ...t.reviewLast!, round: 2, rebase: true }
    t.reviews = 2
    t.rebaseReviews = 1
    expect(w.engine.reviewFailed(t.id)).toMatchObject({ why: 'rebase', round: 2, lost: 0 })
    expect(t.lostReviews).toBeUndefined()
    expect(w.engine.normalReviews(t)).toBe(1)
  })

  test('a lease that only timed out stays counted: only a reviewer that reviewed nothing gives a round back', async () => {
    const w = world()
    const t = await reviewed(w, 'timed-out', 2)
    await count(w, t)
    w.engine.release(Date.now() + 60 * 60_000)
    expect(w.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
    expect(t.lostReviews).toBeUndefined()
    expect(w.engine.normalReviews(t)).toBe(1)
  })

  test('a round given back that is recorded after all counts again', async () => {
    const w = world()
    const t = await reviewed(w, 'recorded-after', 2)
    await count(w, t)
    w.engine.reviewFailed(t.id)
    expect(w.engine.normalReviews(t)).toBe(0)
    // its agent then says it was done after all (its reviewer had reviewed): the commit is recorded and the round counts
    w.engine.reviewDone(t.id)
    expect(t.reviewed).toMatchObject([{ round: 1 }])
    expect(t.lostReviews).toBe(0)
    expect(t.reviewLast?.lost).toBeUndefined()
    expect(w.engine.normalReviews(t)).toBe(1)
  })

  test('the words after it say it was not counted, what to do, and the backup', async () => {
    const w = world()
    const t = await reviewed(w, 'words', 3)
    await count(w, t)
    const given = w.engine.lostWords(t.id, w.engine.reviewFailed(t.id))
    expect(given).toContain('Round 1 reviewed nothing (its reviewer gave no review), so it is not counted against your 3 Review rounds')
    expect(given).toContain('0 of 3 used; 1 of the at most 2 such rounds given back')
    expect(given).toContain(`Run \`shepherdr review ${t.id}\` again`)
    expect(given).toContain('the backup your Reviewer line names')
    // past the bound it counts, and says so; with no round left it says what the rounds' end means
    for (let i = 0; i < 4; i++) {
      await count(w, t)
      w.engine.reviewFailed(t.id)
    }
    const last = w.engine.lostWords(t.id, { why: 'bound', round: 5, lost: 2 })
    expect(last).toContain('2 rounds of')
    expect(last).toContain('were given back already, the most one task gets, so this one counts')
    expect(last).toContain('review rounds are used')
    expect(w.engine.lostWords(t.id, { why: 'none', lost: 0 })).toContain('nothing to give back')
    expect(w.engine.lostWords(t.id, { why: 'again', round: 1, lost: 1 })).toContain('was given back already')
    expect(w.engine.lostWords(t.id, { why: 'recorded', round: 1, lost: 1 })).toContain('it reviewed something, so nothing is given back')
    expect(w.engine.lostWords(t.id, { why: 'rebase', round: 1, lost: 1 })).toContain('never counted against your Review rounds')
  })

  test('the count survives a restart: what was given back stays given back', async () => {
    const w = world()
    const t = await reviewed(w, 'restart', 2)
    await count(w, t)
    w.engine.reviewFailed(t.id)
    w.engine.stop()
    const again = world()
    const back = again.engine.task(t.id)!
    expect(back.lostReviews).toBe(1)
    expect(again.engine.normalReviews(back)).toBe(0)
    expect(back.reviewLast?.lost).toBe(true)
    expect(again.engine.reviewFailed(back.id)).toMatchObject({ why: 'again' })
  })
})
