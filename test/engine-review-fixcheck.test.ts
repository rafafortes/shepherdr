// biome-ignore-all lint/style/noNonNullAssertion: the test world's task and worktree are known to exist once started
// A later round checks the fixes (upstream's #1557, #1116) instead of hunting afresh: its prompt names the last recorded
// round's findings by file (never pasted), says for each finding at or above Must fix whether it is fixed, not fixed or
// broke something, treats the whole change as context only, and calls a new problem in code an earlier round passed a
// follow-up. Without a findings file it says they are not at hand; a round after one that reviewed nothing is a first
// round; a short rebase review is as it was.
import { describe, expect, setDefaultTimeout, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keepFindings, reviewerFindingsPath, reviewerPromptPath } from '../server/live/reviewer-prompt.ts'
import { repo, sh, started, world } from './engine-world.ts'

setDefaultTimeout(60_000)

type World = ReturnType<typeof world>

/** a started task with a commit of its own and room for three rounds */
async function withCommit(w: World, name: string) {
  const { t, p } = await started(w, repo(), name)
  writeFileSync(join(t.worktree!, 'hello.txt'), 'hello\n')
  sh('git add -A && git commit -qm "add hello"', t.worktree!)
  t.rounds = 3
  return { t, p }
}
type Task = Awaited<ReturnType<typeof withCommit>>['t']

/** count a round and finish it on HEAD, as `review` and `--done` do; the findings kept as the command keeps them */
async function round(w: World, t: Task, findings?: string) {
  const counted = await w.engine.reviewRound(t.id)
  if ('wait' in counted) throw new Error('no reviewer free')
  expect(w.engine.reviewDone(t.id)).toBe(true)
  if (findings) keepFindings(t.id, counted.round, findings)
  return counted
}

/** the next round, counted: its answer to the agent and the prompt Shepherdr wrote for its reviewer */
async function next(w: World, t: Task) {
  const r = await w.engine.reviewRound(t.id)
  if ('wait' in r) throw new Error('no reviewer free')
  return { r, answer: w.engine.reviewWords(t.id, r), prompt: readFileSync(reviewerPromptPath(t.id, r.round), 'utf8') }
}

const fix = (t: Task) => {
  writeFileSync(join(t.worktree!, 'fix.txt'), 'fix\n')
  sh('git add -A && git commit -qm "fix the findings"', t.worktree!)
}

describe('a later round checks the fixes of the earlier findings', () => {
  test("it names the last round's findings file, what changed since, and starts no fresh hunt; the findings are not pasted", async () => {
    const w = world()
    const { t } = await withCommit(w, 'fix-check')
    const first = await round(w, t, 'major hello.txt:1: it drops the user work\nFix: keep it\n')
    const file = reviewerFindingsPath(t.id, first.round)
    fix(t)
    const { answer, prompt } = await next(w, t)
    const since = t.reviewed![0].commit
    for (const words of [answer, prompt]) {
      expect(words).toContain('Later round: this round checks the fixes.')
      expect(words).toContain(`Round 1's findings are in ${file}: read that file.`)
      expect(words).toContain('For each finding in it at or above Must fix (major), say whether it is fixed, not fixed, or the fix broke something it touches')
      expect(words).toContain(`Review what changed since the last reviewed commit ${since.slice(0, 7)} (git diff ${since}..HEAD`)
      expect(words).toContain('the whole change above is context only')
      expect(words).toContain('No fresh hunt: a new problem in code an earlier round already passed is a follow-up, tagged minor or trivial (below Must fix (major)), never at or above it.')
    }
    // the answer to the agent names the file too, and the whole change as context
    expect(answer).toContain(`round 1's findings to check the fixes against`)
    expect(answer).toContain('whole change against the base')
    // by reference: the prompt carries the file's name, never its text
    expect(prompt).not.toContain('it drops the user work')
    expect(prompt).toContain('Report only what could plausibly go wrong in this repo')
    expect(prompt).not.toContain('{{')
    expect(readFileSync(file, 'utf8')).toContain('it drops the user work')
  })

  test("the Must fix level it names is the brief's, and Settings' when the brief has no Settings block", async () => {
    const w = world()
    const { t } = await withCommit(w, 'fix-check-level')
    t.rounds = 5
    await round(w, t, 'critical a:1: bad')
    fix(t)
    t.desc = t.desc.replace(/^- Must fix: \w+\./m, '- Must fix: critical.')
    const a = await next(w, t)
    expect(a.prompt).toContain('at or above Must fix (critical)')
    expect(a.prompt).toContain('tagged major, minor or trivial (below Must fix (critical))')
    // a brief with no Settings block follows Settings (and the task's own --set over it)
    expect(w.engine.reviewDone(t.id)).toBe(true)
    fix2(t)
    t.desc = 'Add hello.txt.'
    w.settings.set('review.mustFix', 'minor')
    const b = await next(w, t)
    expect(b.prompt).toContain('tagged trivial (below Must fix (minor))')
    expect(w.engine.reviewDone(t.id)).toBe(true)
    fix2(t, 'third.txt')
    t.set = { 'review.mustFix': 'trivial' }
    const c = await next(w, t)
    expect(c.prompt).toContain('tagged trivial (below Must fix (trivial))')
  })

  test('a recorded round with no findings file (an older task, a headless round without --findings) says they are not at hand', async () => {
    const w = world()
    const { t } = await withCommit(w, 'no-file')
    await round(w, t)
    fix(t)
    const { answer, prompt } = await next(w, t)
    for (const words of [answer, prompt]) {
      expect(words).toContain('The earlier findings are not at hand (an older task, or a round run headless without --findings), so judge the change since the last reviewed commit on its own.')
      expect(words).toContain('No fresh hunt')
    }
    expect(prompt).not.toContain('findings.md')
    expect(answer).not.toContain('to check the fixes against')
    expect(prompt).not.toContain('Earlier findings:')
  })

  test("the findings the round names are the newest recorded round's, not an older one's", async () => {
    const w = world()
    const { t } = await withCommit(w, 'newest')
    await round(w, t, 'major a:1: first round finding')
    fix(t)
    await round(w, t, 'minor b:2: second round finding')
    fix2(t)
    const { prompt } = await next(w, t)
    expect(prompt).toContain(`Round 2's findings are in ${reviewerFindingsPath(t.id, 2)}`)
    expect(prompt).not.toContain(reviewerFindingsPath(t.id, 1))
  })

  test('a round after one that reviewed nothing is a first round: nothing was recorded, so there is nothing to check', async () => {
    const w = world()
    const { t } = await withCommit(w, 'after-lost')
    await w.engine.reviewRound(t.id)
    w.engine.reviewFailed(t.id)
    const { r, answer, prompt } = await next(w, t)
    expect(r.round).toBe(2) // the number was used; the round is the first of the brief's
    expect(w.engine.normalReviews(t)).toBe(1)
    for (const words of [answer, prompt]) {
      expect(words).toContain('First round: review the whole change above.')
      expect(words).not.toContain('no longer on this branch')
      expect(words).not.toContain('Later round')
    }
  })

  test('a reviewed commit a rebase left off the branch still points the round at the findings', async () => {
    const w = world()
    const { t } = await withCommit(w, 'rebased-away')
    const dir = sh('git rev-parse --git-common-dir', t.worktree!).replace(/\/\.git$/, '')
    await round(w, t, 'major hello.txt:1: it breaks')
    writeFileSync(join(dir, 'other.txt'), 'other\n')
    sh('git add -A && git commit -qm other', dir)
    writeFileSync(join(t.worktree!, 'hello.txt'), 'hello there\n')
    sh('git add -A && git commit -qm "fix the findings"', t.worktree!)
    sh('git rebase main', t.worktree!)
    const { answer, prompt } = await next(w, t)
    for (const words of [answer, prompt]) {
      expect(words).toContain('the commit the last round reviewed is no longer on this branch (it was rebased)')
      expect(words).toContain(`Round 1's findings are in ${reviewerFindingsPath(t.id, 1)}`)
      expect(words).not.toContain('First round')
    }
  })
})

/** a second commit that is a fix, whatever came before it */
function fix2(t: Task, name = 'second.txt') {
  writeFileSync(join(t.worktree!, name), 'second\n')
  sh(`git add -A && git commit -qm "fix ${name}"`, t.worktree!)
}
