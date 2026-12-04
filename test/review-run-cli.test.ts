// `shepherdr review <id> --run` at the command boundary: counts the round, prints the pane's findings on stdout, frees
// the reviewer itself, marks a cut-short round, and refuses a missing prompt without burning a round. The pane runner
// is mocked here; its own five-CLI tests are in review-pane.test.ts.
import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { execSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

const calls: { opts?: Record<string, unknown>; steps: string[] } = { steps: [] }
let next: { findings: string; cutShort?: boolean; failed?: string; error?: string; pane?: string } = { findings: 'major: the pane works' }
mock.module('../server/live/review-pane.ts', () => ({
  readPromptFile: (path: string) => {
    if (!existsSync(path)) throw new Error(`No prompt file ${path}`)
    return readFileSync(path, 'utf8')
  },
  runReviewInPane: async (opts: Record<string, unknown>) => {
    calls.opts = opts
    ;(opts.onStep as (s: string) => void)?.(`Review round 1 running in a pane: RV-CLI reviewer (claude).`)
    return next
  },
}))

process.env.SHEPHERDR_HOME = tmp('review-run-cli')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')
delete process.env.SHEPHERDR_MAIN
const { LiveSource } = await import('../server/live/source.ts')
const { placeId } = await import('../server/live/places.ts')
const { HELP } = await import('../server/live/args.ts')
const { reviewerFindingsPath } = await import('../server/live/reviewer-prompt.ts')

let src: InstanceType<typeof LiveSource>
let n = 0
let space: string
beforeEach(async () => {
  calls.opts = undefined
  calls.steps = []
  next = { findings: 'major: the pane works' }
  if (src) src.stop()
  process.env.SHEPHERDR_HOME = tmp(`review-run-cli-${++n}`)
  src = new LiveSource()
  src.engine.installed = () => true
  src.settings.set('models.maxAtOnce', null, 'machine')
  const dir = tmp('review-run-repo')
  execSync('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > README.md && git add -A && git commit -qm init', { cwd: dir, shell: '/bin/sh' })
  const p = await src.places.add(dir, `runcli-${n}`)
  space = placeId.space(p.name)
})
afterAll(() => src?.stop())

function task() {
  const id = `RC-${++n}`
  src.engine.tasks.push({
    id,
    project: space,
    base: 'main',
    title: 'Paned review',
    desc: 'Add b.txt.',
    by: 'test',
    created: Date.now(),
    updated: Date.now(),
    told: 'work',
    worktree: tmp(`runcli-wt-${n}`),
    agent: { kind: 'claude' },
    reviewer: { kind: 'claude' },
  } as never)
  return (
    src.engine.task(id) ??
    (() => {
      throw new Error(`task ${id} was not added`)
    })()
  )
}

const promptFile = () => {
  const dir = tmp(`runcli-prompt-${++n}`)
  const f = join(dir, 'prompt.md')
  mkdirSync(dir, { recursive: true })
  writeFileSync(f, 'brief')
  return f
}

describe('shepherdr review --run', () => {
  test('a pane round prints its findings, frees the reviewer and posts a card while it runs', async () => {
    const t = task()
    const r = await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` }, (s) => calls.steps.push(s))
    expect(r.code).toBe(0)
    expect(r.out).toContain('major: the pane works')
    expect(r.out).toContain('ran in a herdr pane')
    expect(r.out).toContain('its pane is closed and its reviewer is free')
    expect(t.reviews).toBe(1)
    expect(src.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
    expect(calls.opts).toMatchObject({ id: t.id, round: 1, cwd: t.worktree, workspace: `${t.id} Paned review` })
    // the running card is replaced by the finished one, with the same id: no stale "running" line in the chat
    const cards = src.chats.log(`${t.id}/Agent`).posted.filter((p) => p.card?.id === `review-pane:${t.id}:1`)
    expect(cards).toHaveLength(1)
    expect(cards[0]?.card?.text).toContain('finished in its reviewer pane')
    expect(calls.steps.join('\n')).toContain('running in a pane')
  })

  test('a cut-short round says its findings are partial', async () => {
    const t = task()
    next = { findings: 'minor: unfinished thought', cutShort: true, pane: 'w1:p2' }
    const r = await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` })
    expect(r.out).toContain('Cut short at the 900 s timeout')
    expect(r.out).toContain('minor: unfinished thought')
    expect(t.reviews).toBe(1)
  })

  test('a pane round records the commit it reviewed, and one that errored with nothing written records none', async () => {
    const withRepo = () => {
      const t = task()
      const wt = t.worktree as string
      mkdirSync(wt, { recursive: true })
      execSync('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > a.txt && git add -A && git commit -qm init', { cwd: wt, shell: '/bin/sh' })
      return { t, head: execSync('git rev-parse HEAD', { cwd: wt, encoding: 'utf8' }).trim() }
    }
    const first = withRepo()
    expect((await src.cli(['review', first.t.id, '--run'], { chat: `${first.t.id}/Agent` })).code).toBe(0)
    expect(first.t.reviewed).toMatchObject([{ round: 1, commit: first.head }])

    // a provider error with no words written: the reviewer is freed, and no commit is recorded as reviewed
    const second = withRepo()
    next = { findings: '', error: '402 Insufficient funds' }
    const r = await src.cli(['review', second.t.id, '--run'], { chat: `${second.t.id}/Agent` })
    expect(r.code).toBe(0)
    expect(r.out).toContain('it wrote no findings before the error')
    expect(r.out).toContain('not recorded as a review')
    expect(r.out).toContain('not counted against your')
    expect(second.t.reviewed).toBeUndefined()
    expect(src.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
  })

  test('a reviewer error keeps partial findings, marks them cut short and posts an error card', async () => {
    const t = task()
    next = { findings: 'Let me read the diff', error: '402 Insufficient funds', cutShort: true }
    const r = await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` })
    expect(r.out).toContain('The reviewer gave an error (402 Insufficient funds)')
    expect(r.out).toContain('these are its partial findings')
    expect(r.out).toContain('Let me read the diff')
    const cards = src.chats.log(`${t.id}/Agent`).posted.filter((p) => p.card?.id === `review-pane:${t.id}:1`)
    expect(cards[0]?.card?.text).toContain('ended early: its reviewer gave an error')
    // an error still frees the reviewer, so the round does not hold a slot
    expect(src.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
  })

  test('the setup callback gives codex its tool environment and does not pass agy a conflicting effort', async () => {
    const t = task()
    await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` })
    const prepare = calls.opts?.prepare as ((k: string, c: string, r: { kind: string; model?: string; effort?: string }) => Promise<Record<string, unknown>>) | undefined
    if (!prepare) throw new Error('the round had no setup callback')
    const codex = await prepare('codex', `${t.id}/Reviewer`, { kind: 'codex', model: 'gpt-5.5', effort: 'high' })
    const policy = (codex.extra as string[])[1]
    expect(codex.extra).toMatchObject(['-c', expect.stringContaining('shell_environment_policy.set=')])
    expect(String(policy)).toContain('SHEPHERDR_CHAT')
    // claude and pi fall through to the plain session id
    const claude = await prepare('claude', `${t.id}/Reviewer`, { kind: 'claude' })
    expect(typeof claude.sessionId).toBe('string')
    const agy = await prepare('agy', `${t.id}/Reviewer`, { kind: 'agy' })
    expect(agy.modelId).toBeUndefined()
    expect(typeof agy.sessionId).toBe('string')
    // a named model is resolved to the id agy takes for it and its effort, never as a conflicting --effort pair
    const named = await prepare('agy', `${t.id}/Reviewer`, { kind: 'agy', model: 'gemini-4-hydrogen', effort: 'high' })
    expect(typeof named.modelId).toBe('string')
  })

  test("a foreign prompt file is ignored: the round gets Shepherdr's prompt instead", async () => {
    const t = task()
    const r = await src.cli(['review', t.id, '--run', join(tmp('missing-prompt'), 'none.md')], { chat: `${t.id}/Agent` })
    expect(r.code).toBe(0)
    expect(t.reviews).toBe(1)
    expect(calls.opts?.prompt).toContain(`Task: ${t.id}`)
    expect(calls.opts?.prompt).not.toContain('No prompt file')
  })

  test('--run with no file uses the prompt Shepherdr wrote, counts one round and names the file', async () => {
    const t = task()
    const r = await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` })
    expect(r.code).toBe(0)
    expect(t.reviews).toBe(1)
    expect(r.out).toContain(`reviewer-${t.id}-1.md`)
    const prompt = calls.opts?.prompt as string
    expect(prompt).toContain(`Task: ${t.id}`)
    expect(prompt).toContain('Paned review')
    expect(prompt).toContain('git diff main...HEAD')
    expect(prompt).toContain('Shepherdr feedback:')
    expect(prompt).toContain('Not run in my sandbox:')
    expect(prompt).not.toContain('diff --git')
  })

  test('a round asked for with plain review passes its named file to --run and is not counted twice', async () => {
    const t = task()
    const asked = await src.cli(['review', t.id], { chat: `${t.id}/Agent` })
    expect(asked.code).toBe(0)
    const named = new RegExp(`shepherdr review ${t.id} --run (\\S*reviewer-${t.id}-1\\.md)`).exec(asked.out)?.[1]
    if (!named) throw new Error('the round answer did not name a prompt file')
    const r = await src.cli(['review', t.id, '--run', named], { chat: `${t.id}/Agent` })
    expect(r.code).toBe(0)
    expect(t.reviews).toBe(1)
    expect(calls.opts?.prompt as string).toContain(`Task: ${t.id}`)
    expect(asked.out).toContain('write no prompt of your own')
  })

  test('a brief with a Settings block gives the reviewer only the coordinator words', async () => {
    const t = task()
    t.desc = `${t.desc}\n\nSettings: (from shepherdr show; where the brief above says otherwise, it wins)\n- Reviewer: a headless Codex or a Codex subagent. Each round, run \`shepherdr review ${t.id}\` first`
    const r = await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` })
    expect(r.code).toBe(0)
    const prompt = calls.opts?.prompt as string
    expect(prompt).toContain('Add b.txt.')
    expect(prompt).not.toContain('Settings:')
    expect(prompt).not.toContain('a headless Codex')
  })

  test('--run with a stale prompt file while a round is open counts a fresh round and sends its prompt', async () => {
    const t = task()
    expect((await src.cli(['review', t.id], { chat: `${t.id}/Agent` })).code).toBe(0)
    expect(t.reviews).toBe(1)
    const r = await src.cli(['review', t.id, '--run', promptFile()], { chat: `${t.id}/Agent` })
    expect(r.code).toBe(0)
    expect(t.reviews).toBe(2)
    // never the stale file's 'brief': the fresh round's own file, with the right round number
    expect(calls.opts?.prompt).toContain('Review round: 2')
    expect(calls.opts?.prompt).toContain(`Task: ${t.id}`)
  })

  for (const kind of ['claude', 'codex', 'pi', 'opencode', 'agy']) {
    test(`${kind}: the pane round gets the same Shepherdr-written prompt file`, async () => {
      const t = task()
      t.reviewer = { kind }
      const r = await src.cli(['review', t.id, '--run'], { chat: `${t.id}/Agent` })
      expect(r.code).toBe(0)
      expect(calls.opts).toMatchObject({ id: t.id, reviewer: { kind } })
      const prompt = calls.opts?.prompt as string
      expect(prompt).toContain(`Task: ${t.id}`)
      expect(prompt).toContain("critical (breaks or loses people's work)")
      expect(prompt).toContain('No praise, no summary of the diff')
      expect(prompt).toContain('LAST plain message')
    })
  }
})

/** each reviewer CLI's own provider error, as its reader reports it with nothing written before it */
const ERRORS: Record<string, string> = {
  claude: '402 Insufficient funds',
  codex: "You've hit your usage limit. Try again later.",
  pi: '429 Rate limit exceeded: too many requests',
  opencode: 'ProviderAuthError: the provider needs you to sign in again',
  agy: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.',
}

describe('a round that reviewed nothing is given back, not counted', () => {
  const run = (t: { id: string }, ...args: string[]) => src.cli(['review', t.id, ...args], { chat: `${t.id}/Agent` })

  for (const [kind, error] of Object.entries(ERRORS)) {
    test(`${kind}: its error with no findings gives the round back, frees the reviewer and records nothing`, async () => {
      const t = task()
      t.reviewer = { kind }
      next = { findings: '', error, cutShort: true }
      const r = await run(t, '--run')
      expect(r.code).toBe(0)
      expect(calls.opts).toMatchObject({ reviewer: { kind } })
      expect(r.out).toContain(`The reviewer gave an error (${error}); it wrote no findings before the error.`)
      expect(r.out).toContain('Round 1 reviewed nothing (its reviewer gave no review), so it is not counted against your 3 Review rounds')
      expect(r.out).toContain(`Run \`shepherdr review ${t.id}\` again`)
      expect(r.out).toContain('the backup your Reviewer line names')
      // the round number was used, the round was not: it is not one of the brief's
      expect(t.reviews).toBe(1)
      expect(t.lostReviews).toBe(1)
      expect(src.engine.normalReviews(t)).toBe(0)
      expect(t.reviewed).toBeUndefined()
      expect(src.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
      expect((await src.cli(['task', 'show', t.id], {})).out).toContain('Review rounds: 0 of 3 used, 1 given back (its reviewer gave no review)')
    })
  }

  test('a round cut at the timeout with nothing written, or a turn that ended with no words, is given back too', async () => {
    const t = task()
    next = { findings: '', cutShort: true }
    const r = await run(t, '--run')
    expect(r.out).toContain('The reviewer wrote no findings before its turn ended.')
    expect(r.out).toContain('is not counted against your 3 Review rounds')
    expect(src.engine.normalReviews(t)).toBe(0)
    next = { findings: '' }
    expect((await run(t, '--run')).out).toContain('Round 2 reviewed nothing')
    expect(t.lostReviews).toBe(2)
  })

  test('at most two rounds of a task are given back: the third such round counts, and says so', async () => {
    const t = task()
    t.rounds = 3
    next = { findings: '', error: ERRORS.claude, cutShort: true }
    expect((await run(t, '--run')).out).toContain('1 of the at most 2 such rounds given back')
    expect((await run(t, '--run')).out).toContain('2 of the at most 2 such rounds given back')
    const third = await run(t, '--run')
    expect(third.out).toContain('Round 3 reviewed nothing, but 2 rounds of')
    expect(third.out).toContain('were given back already, the most one task gets, so this one counts (1 of 3 used)')
    expect(t.reviews).toBe(3)
    expect(t.lostReviews).toBe(2)
    expect(src.engine.normalReviews(t)).toBe(1)
    expect((await src.cli(['task', 'show', t.id], {})).out).toContain('Review rounds: 1 of 3 used, 2 given back')
  })

  test('partial findings from a round the reviewer cut short are a review, so the round counts and records its commit', async () => {
    const wt = tmp('runcli-partial')
    mkdirSync(wt, { recursive: true })
    execSync('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > a.txt && git add -A && git commit -qm init', { cwd: wt, shell: '/bin/sh' })
    const t = task()
    t.worktree = wt
    next = { findings: 'Let me read the diff', error: ERRORS.claude, cutShort: true }
    const r = await run(t, '--run')
    expect(r.out).toContain('these are its partial findings')
    expect(r.out).not.toContain('reviewed nothing')
    expect(t.lostReviews).toBeUndefined()
    expect(src.engine.normalReviews(t)).toBe(1)
    expect(t.reviewed).toHaveLength(1)
  })

  test("the folder a Claude Code reviewer is added is trusted in the config the round runs with: the one that holds every task's own", async () => {
    const { setTaskTmpBase, taskTmpBase } = await import('../server/live/task-tmp.ts')
    const was = taskTmpBase()
    const root = tmp('runcli-tmp-root')
    const config = tmp('runcli-claude-config')
    setTaskTmpBase(() => root)
    try {
      const t = task()
      await run(t, '--run')
      const trustDir = calls.opts?.trustDir as (dir: string, kind: string, env: Record<string, string>) => void
      expect(typeof trustDir).toBe('function')
      trustDir(root, 'claude', { CLAUDE_CONFIG_DIR: config })
      expect(JSON.parse(readFileSync(join(config, '.claude.json'), 'utf8')).projects[root]).toEqual({ hasTrustDialogAccepted: true })
      // the task's own folder exists to be read, under that root
      expect(existsSync(join(root, t.id))).toBe(true)
    } finally {
      setTaskTmpBase(() => was)
    }
  })

  test('a pane that could not open is no round given back: the round stays counted for its headless review', async () => {
    const t = task()
    next = { findings: '', failed: 'no herdr space for the task' }
    const r = await run(t, '--run')
    expect(r.out).toContain('fell back to headless')
    // the task's chat says why at once, in the card that replaces the running one
    const cards = src.chats.chat(`${t.id}/Agent`).messages.flatMap((m) => (m.card ? [m.card.text] : []))
    expect(cards).toContain('Review round 1 fell back to headless: its pane could not open (no herdr space for the task).')
    expect(r.out).not.toContain('reviewed nothing')
    expect(t.lostReviews).toBeUndefined()
    expect(src.engine.normalReviews(t)).toBe(1)
    // the headless review runs, and --done records it as ever
    expect((await run(t, '--done')).out).toContain('Review of')
  })

  test('--done --failed: the headless reviewer errored or wrote nothing, so no commit is recorded and the round is given back', async () => {
    const t = task()
    expect((await run(t)).code).toBe(0)
    expect(src.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(1)
    const r = await run(t, '--done', '--failed')
    expect(r.code).toBe(0)
    expect(r.out).toContain(`Review of ${t.id} is over: its reviewer is free again, and no commit is recorded.`)
    expect(r.out).toContain('Round 1 reviewed nothing')
    expect(r.out).toContain('not counted against your 3 Review rounds')
    expect(t.lostReviews).toBe(1)
    expect(t.reviewed).toBeUndefined()
    expect(src.engine.runs().filter((x) => x.role === 'reviewer')).toHaveLength(0)
    // asked again, the round is given back once: there is nothing more to release
    const again = await run(t, '--done', '--failed')
    expect(again.out).toContain('No review of')
    expect(again.out).toContain('was given back already')
    expect(t.lostReviews).toBe(1)
    // a round with no review behind it has nothing to give back
    const none = task()
    expect((await run(none, '--done', '--failed')).out).toContain('No review round of')
    // only the task's own agent does it
    expect((await src.cli(['review', t.id, '--done', '--failed'], {})).code).toBe(1)
  })

  test('the help and the brief name --done --failed, and say a round given back is not counted', async () => {
    expect(HELP).toContain('shepherdr review <id> --done --failed')
    expect(HELP).toContain('given back (not')
    const t = task()
    const { reviewerLine } = await import('../server/live/prompts.ts')
    const line = reviewerLine({ kind: 'claude' }, undefined, t.id)
    expect(line).toContain(`run \`shepherdr review ${t.id} --done --failed\` instead (a pane round does it itself)`)
    expect(line).toContain('gives the round back (it is not counted against Review rounds, up to 2 times for one task)')
  })
})

describe("the findings a round keeps for the next round's reviewer to check the fixes against", () => {
  const run = (t: { id: string }, ...args: string[]) => src.cli(['review', t.id, ...args], { chat: `${t.id}/Agent` })
  /** a task whose worktree is a git repo with a commit, so its rounds record the commit they reviewed */
  const repoTask = () => {
    const t = task()
    const wt = t.worktree as string
    mkdirSync(wt, { recursive: true })
    execSync('git init -q -b main && git config user.email t@t && git config user.name T && echo hi > a.txt && git add -A && git commit -qm init', { cwd: wt, shell: '/bin/sh' })
    return { t, wt }
  }

  test('a pane round keeps its findings beside its prompt, says so, and the next round names the file, never its text', async () => {
    const { t, wt } = repoTask()
    next = { findings: 'major a.txt:1: it drops the user work\nFix: keep it' }
    const first = await run(t, '--run')
    const file = reviewerFindingsPath(t.id, 1)
    expect(first.out).toContain(`Its findings are kept in ${file}: the next round's reviewer checks your fixes against them.`)
    expect(readFileSync(file, 'utf8')).toBe('major a.txt:1: it drops the user work\nFix: keep it\n')
    execSync('echo fix > fix.txt && git add -A && git commit -qm fix', { cwd: wt, shell: '/bin/sh' })
    next = { findings: 'no findings' }
    await run(t, '--run')
    const prompt = calls.opts?.prompt as string
    expect(prompt).toContain('Later round: this round checks the fixes.')
    expect(prompt).toContain(`Round 1's findings are in ${file}: read that file.`)
    expect(prompt).not.toContain('it drops the user work')
    // the second round's own findings are kept too, under its own number
    expect(readFileSync(reviewerFindingsPath(t.id, 2), 'utf8')).toBe('no findings\n')
  })

  test('partial findings a cut-short round wrote are kept too; a round that wrote none keeps no file', async () => {
    const { t } = repoTask()
    next = { findings: 'minor a.txt:1: a typo', cutShort: true }
    expect((await run(t, '--run')).out).toContain(`Its findings are kept in ${reviewerFindingsPath(t.id, 1)}`)
    expect(readFileSync(reviewerFindingsPath(t.id, 1), 'utf8')).toBe('minor a.txt:1: a typo\n')
    next = { findings: '', error: '402 Insufficient funds', cutShort: true }
    const empty = await run(t, '--run')
    expect(empty.out).not.toContain('Its findings are kept')
    expect(existsSync(reviewerFindingsPath(t.id, 2))).toBe(false)
  })
})
