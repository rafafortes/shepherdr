// A review round runs in a herdr pane (SHE-182): one verb, five CLIs, each with its own read-only launch words, the
// reviewer's final message read from its own log, the pane closed on done and on a cut, and headless as the fallback
// when a pane cannot open. The herdr here is a fake with the PaneHerdr shape; the transcript is a real Claude log read
// by the same reader a task's chat uses.
import { afterEach, describe, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { HerdrError } from '../server/live/herdr.ts'
import { sendWhenReady, startInPane } from '../server/live/pane-agent.ts'
import { opencodeDb, opencodeLogPath } from '../server/live/opencode.ts'
import { reviewerPaneArgs } from '../server/live/prompts.ts'
import { claudeLogPath, piSessionDir } from '../server/live/readers/find.ts'
import { readFindings, REVIEW_ERROR_GRACE, runReviewInPane, type Findings, type PaneHerdr } from '../server/live/review-pane.ts'
import { home } from '../server/store.ts'
import { agentPayload, genRow, makeConversation, makeSummaries, pb, stepAt, toolPayload, userPayload } from './agy-fixture.ts'
import { taskTmpDir } from '../server/live/task-tmp.ts'
import { tmp } from './tmp.ts'

const KINDS = ['claude', 'codex', 'pi', 'opencode', 'agy']
const envSince = process.env.CLAUDE_CONFIG_DIR
afterEach(() => {
  if (envSince === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = envSince
})

describe('the interactive pane launch is read-only for every reviewer CLI', () => {
  test('claude: plan mode, edit tools refused, model and effort in the pane', () => {
    expect(reviewerPaneArgs({ kind: 'claude', model: 'claude-sonnet-5-5', effort: 'high' }, { sessionId: 's1' })).toEqual([
      '--session-id',
      's1',
      '--permission-mode',
      'plan',
      '--model',
      'claude-sonnet-5-5',
      '--effort',
      'high',
      '--disallowedTools',
      'Edit,Write,NotebookEdit',
    ])
  })

  test('codex: its documented read-only sandbox and effort setting (unverified here: not installed)', () => {
    expect(reviewerPaneArgs({ kind: 'codex', model: 'gpt-5.5', effort: 'high' })).toEqual(['--sandbox', 'read-only', '-m', 'gpt-5.5', '-c', 'model_reasoning_effort="high"'])
  })

  test('pi: no permission system, so a read-tool allowlist plus bash for git, and no trust dialog left up', () => {
    const a = reviewerPaneArgs({ kind: 'pi', model: 'opencode-go/deepseek-v4.1-flash' }, { sessionId: 's2' })
    expect(a).toContain('--approve')
    expect(a).toContain('--no-mcp')
    expect(a).toContain('--tools')
    expect(a[a.indexOf('--tools') + 1]).toBe('read,grep,find,ls,bash')
    expect(a).toContain('--model')
    expect(a).not.toContain('edit')
  })

  test('opencode: the prepared session carries the model, effort and denied edit/write; no TUI flag does', () => {
    expect(reviewerPaneArgs({ kind: 'opencode', model: 'opencode/hy4-flash-free', effort: 'high' }, { session: 'ses-1' })).toEqual(['--standalone', '--session', 'ses-1'])
  })

  test('agy: its plan prefix, the permission bypass for read-only commands, session trust and deny rules, effort in the id', () => {
    const args = reviewerPaneArgs({ kind: 'agy', model: 'gemini-4-hydrogen-high', effort: 'high' }, { cwd: '/work/tree', modelId: 'gemini-4-hydrogen-high' })
    expect(args).toEqual([
      '--mode',
      'plan',
      '--dangerously-skip-permissions',
      '--settings',
      JSON.stringify({
        trustedWorkspaces: ['/work/tree'],
        permissions: { deny: ['write_file(.)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'] },
      }),
      '--model',
      'gemini-4-hydrogen-high',
    ])
    expect(args).not.toContain('--effort')
  })

  test('every CLI has permission words that keep its reviewer read only (agy denied writes even with its bypass)', () => {
    expect(reviewerPaneArgs({ kind: 'claude' })).toEqual(expect.arrayContaining(['--permission-mode', 'plan', '--disallowedTools', 'Edit,Write,NotebookEdit']))
    expect(reviewerPaneArgs({ kind: 'codex' })).toEqual(expect.arrayContaining(['--sandbox', 'read-only']))
    const pi = reviewerPaneArgs({ kind: 'pi' })
    expect(pi).toContain('--tools')
    expect(pi[pi.indexOf('--tools') + 1]).toBe('read,grep,find,ls,bash')
    // OpenCode carries its permissions in the prepared session, not in a TUI flag (checked in its own test above)
    expect(reviewerPaneArgs({ kind: 'opencode' }, { session: 's1' })).toEqual(['--standalone', '--session', 's1'])
    const agy = reviewerPaneArgs({ kind: 'agy' })
    expect(agy).toEqual(expect.arrayContaining(['--mode', 'plan', '--dangerously-skip-permissions', '--settings']))
    const settings = JSON.parse(String(agy[agy.indexOf('--settings') + 1]))
    expect(settings.permissions.deny).toEqual(['write_file(.)', 'read_url(*)', 'execute_url(*)', 'download_url(*)', 'mcp(*)'])
  })
})

describe("the reviewer's own log", () => {
  test('an unknown CLI still gets a model flag when it has one', () => {
    expect(reviewerPaneArgs({ kind: 'other', model: 'm' })).toEqual(['--model', 'm'])
  })

  test('the findings come from the reviewer transcript, not the screen: last message, done on turn end', async () => {
    const dir = tmp('review-log')
    process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
    const cwd = join(dir, 'worktree')
    const session = 'ses-reviewer-1'
    const file = claudeLogPath(cwd, session)
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: object) => `${JSON.stringify({ sessionId: session, timestamp: '2026-01-01T00:00:00Z', ...o })}\n`
    writeFileSync(
      file,
      line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'review this change' } }) +
        line({ type: 'assistant', uuid: 'a1', message: { id: 'm1', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'an early thought' }], stop_reason: 'tool_use', usage: {} } }) +
        line({
          type: 'assistant',
          uuid: 'a2',
          message: { id: 'm2', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'major: it drops the user work' }], stop_reason: 'end_turn', usage: {} },
        }) +
        line({ type: 'result', uuid: 'r1', subtype: 'success' }),
    )
    expect(await readFindings('claude', cwd, 0, session)).toMatchObject({ text: 'major: it drops the user work', done: true })
  })

  test('pi and opencode read the named session, never the newest log in the worktree', async () => {
    const saved = process.env.SHEPHERDR_HOME
    const dir = tmp('review-sessions')
    process.env.SHEPHERDR_HOME = join(dir, 'home')
    const cwd = join(dir, 'worktree')
    const session = 'reviewer-session-9'
    const piDir = piSessionDir(cwd)
    mkdirSync(piDir, { recursive: true })
    const piFile = join(piDir, `2026-01-01T00-00-00-000Z_${session}.jsonl`)
    writeFileSync(piFile, '{"type":"session","id":"reviewer-session-9"}\n')
    expect((await readFindings('pi', cwd, 0, session)).file).toBe(piFile)
    const ocFile = opencodeLogPath(home(), session)
    mkdirSync(dirname(ocFile), { recursive: true })
    writeFileSync(ocFile, '{"type":"session","id":"ses_reviewer-session-9"}\n')
    expect((await readFindings('opencode', cwd, 0, session)).file).toBe(ocFile)
    if (saved === undefined) delete process.env.SHEPHERDR_HOME
    else process.env.SHEPHERDR_HOME = saved
  })

  test('a missing pi session folder and a broken OpenCode mirror are empty reads, not throws', async () => {
    const saved = process.env.SHEPHERDR_HOME
    const savedDb = process.env.SHEPHERDR_OPENCODE_DB
    const dir = tmp('review-broken')
    process.env.SHEPHERDR_HOME = join(dir, 'home')
    // the broken database goes to a path of this test's own: never let a test write ~/.local/share/opencode
    const db = join(dir, 'broken-opencode.db')
    process.env.SHEPHERDR_OPENCODE_DB = db
    const cwd = join(dir, 'worktree')
    expect((await readFindings('pi', cwd, 0, 'not-there-yet')).text).toBe('')
    const ocFile = opencodeLogPath(home(), 'broken-session')
    mkdirSync(dirname(ocFile), { recursive: true })
    writeFileSync(ocFile, '{"type":"session","id":"ses_broken-session"}\n')
    expect(opencodeDb()).toBe(db)
    mkdirSync(dirname(db), { recursive: true })
    writeFileSync(db, 'not a database')
    expect((await readFindings('opencode', cwd, 0, 'broken-session')).text).toBe('')
    if (saved === undefined) delete process.env.SHEPHERDR_HOME
    else process.env.SHEPHERDR_HOME = saved
    if (savedDb === undefined) delete process.env.SHEPHERDR_OPENCODE_DB
    else process.env.SHEPHERDR_OPENCODE_DB = savedDb
  })

  test('a provider error in the reviewer log fails the round instead of waiting for a turn end', async () => {
    const dir = tmp('review-error')
    const savedClaude = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
    const cwd = join(dir, 'worktree')
    const session = 'error-session'
    const file = claudeLogPath(cwd, session)
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: object) => `${JSON.stringify({ sessionId: session, timestamp: '2026-01-01T00:00:00Z', ...o })}\n`
    writeFileSync(
      file,
      line({
        type: 'assistant',
        uuid: 'e1',
        isApiErrorMessage: true,
        error: '402 Insufficient funds',
        message: { id: 'm1', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: '402 Insufficient funds' }], usage: {} },
      }),
    )
    expect(await readFindings('claude', cwd, 0, session)).toMatchObject({ done: true, error: '402 Insufficient funds' })
    if (savedClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = savedClaude
  })

  test('an error the reviewer goes on from is no error: nothing of its own work comes after it, or it is the end of its review', async () => {
    const dir = tmp('review-error-went-on')
    const savedClaude = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
    const cwd = join(dir, 'worktree')
    const session = 'went-on-session'
    const file = claudeLogPath(cwd, session)
    mkdirSync(dirname(file), { recursive: true })
    const line = (o: object) => `${JSON.stringify({ sessionId: session, timestamp: '2026-01-01T00:00:00Z', ...o })}\n`
    const failed = line({
      type: 'assistant',
      uuid: 'e1',
      isApiErrorMessage: true,
      error: 'server_error',
      apiErrorStatus: 500,
      message: { id: 'm1', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'API Error: 500' }], usage: {} },
    })
    writeFileSync(file, line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'review this change' } }) + failed)
    // the log ends in the error: the review ended with it
    expect(await readFindings('claude', cwd, 0, session)).toMatchObject({ done: true, error: 'API Error: 500', errorId: 'error-e1' })
    // the reviewer's next model response comes after it: it went on, and the turn it is in is not over
    writeFileSync(
      file,
      line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'review this change' } }) +
        failed +
        line({ type: 'assistant', uuid: 'a2', message: { id: 'm2', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'checking the diff' }], stop_reason: 'tool_use', usage: {} } }),
    )
    const going = await readFindings('claude', cwd, 0, session)
    expect(going).toMatchObject({ text: 'checking the diff', done: false })
    expect(going.error).toBeUndefined()
    expect(going.errorId).toBeUndefined()
    // and when that turn ends, its findings are the review
    writeFileSync(
      file,
      line({ type: 'user', uuid: 'u1', message: { role: 'user', content: 'review this change' } }) +
        failed +
        line({
          type: 'assistant',
          uuid: 'a2',
          message: { id: 'm2', model: 'claude-sonnet-5-5', content: [{ type: 'text', text: 'major: it drops the user work' }], stop_reason: 'end_turn', usage: {} },
        }),
    )
    const finished = await readFindings('claude', cwd, 0, session)
    expect(finished).toMatchObject({ text: 'major: it drops the user work', done: true })
    expect(finished.error).toBeUndefined()
    if (savedClaude === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = savedClaude
  })

  test('pi retries a failed request by itself: its error ends a turn and its reply starts the next, so the error stands only until then', async () => {
    const dir = tmp('review-pi-retry')
    // pi's sessions folder is this test's own, never the host's
    const savedPi = process.env.PI_CODING_AGENT_DIR
    process.env.PI_CODING_AGENT_DIR = join(dir, 'pi')
    const cwd = join(dir, 'worktree')
    const session = 'pi-retry-session'
    const piDir = piSessionDir(cwd)
    mkdirSync(piDir, { recursive: true })
    const file = join(piDir, `2026-01-01T00-00-00-000Z_${session}.jsonl`)
    const msg = (id: string, parent: string | null, message: object) => `${JSON.stringify({ type: 'message', id, parentId: parent, timestamp: '2026-01-01T00:00:00Z', message })}\n`
    const asked = msg('p1', null, { role: 'user', content: [{ type: 'text', text: 'review this change' }], timestamp: 1 })
    const failed = msg('p2', 'p1', { role: 'assistant', content: [], usage: {}, stopReason: 'error', errorMessage: '503 overloaded', timestamp: 2 })
    writeFileSync(file, asked + failed)
    expect(await readFindings('pi', cwd, 0, session)).toMatchObject({ done: true, error: '503 overloaded', errorId: 'error-p2' })
    writeFileSync(file, asked + failed + msg('p3', 'p2', { role: 'assistant', content: [{ type: 'text', text: 'minor: a typo' }], usage: {}, stopReason: 'stop', timestamp: 3 }))
    const went = await readFindings('pi', cwd, 0, session)
    expect(went).toMatchObject({ text: 'minor: a typo', done: true })
    expect(went.error).toBeUndefined()
    if (savedPi === undefined) delete process.env.PI_CODING_AGENT_DIR
    else process.env.PI_CODING_AGENT_DIR = savedPi
  })

  describe('an agy reviewer (the POL-1049 round)', () => {
    const savedAgy = process.env.SHEPHERDR_AGY_HOME
    afterEach(() => {
      if (savedAgy === undefined) delete process.env.SHEPHERDR_AGY_HOME
      else process.env.SHEPHERDR_AGY_HOME = savedAgy
    })
    /** a conversation in an agy store of its own, for a worktree of its own: what readFindings reads (since 0: any time) */
    const conversation = (id: string, steps: Parameters<typeof makeConversation>[1]) => {
      const store = tmp(`review-agy-${id}`)
      const cwd = `/w/${id}`
      mkdirSync(join(store, 'conversations'), { recursive: true })
      makeConversation(join(store, 'conversations', `${id}.db`), steps, [genRow({ label: 'Gemini 4 Hydrogen (High)', id: 'gemini-4-hydrogen-high', lastStep: 0 })])
      makeSummaries(join(store, 'conversation_summaries.db'), [{ id, uris: JSON.stringify([`file://${cwd}`]), last: '2026-11-13 19:55:57.9+00:00' }])
      process.env.SHEPHERDR_AGY_HOME = store
      return cwd
    }
    const user = { idx: 0, step_type: 14, payload: userPayload('review this change', 100) }
    const ask = (idx: number, sec: number) => ({ idx, step_type: 15, payload: agentPayload({ sec, tokensIn: 5, tokensOut: 1 }) })
    const failedRead = (idx: number, sec: number) => ({
      idx,
      step_type: 132,
      status: 7,
      payload: toolPayload({ tool: 'view_file', args: '{"AbsolutePath":"/w/a.png"}', sec }),
      error: pb({ '1': 'file does not exist', '2': 'file does not exist' }),
    })
    const unavailable = (idx: number, sec: number, attempt: number) => ({
      idx,
      step_type: 17,
      payload: pb({ ...stepAt(sec), '24.3.2': `API error (attempt ${attempt}): UNAVAILABLE (code 503): No capacity available for model`, '24.3.7': 503 }),
    })
    const said = (idx: number, text: string, sec: number) => ({ idx, step_type: 15, payload: agentPayload({ text, sec, tokensIn: 9, tokensOut: 4 }) })

    test('a failed tool call is not the end of its review: a file that is not there, then more tool calls and its findings', async () => {
      const cwd = conversation('conv-review-ok', [
        user,
        ask(1, 101),
        failedRead(2, 102),
        ask(3, 103),
        { idx: 4, step_type: 132, payload: toolPayload({ tool: 'run_command', args: '{"CommandLine":"git diff"}', output: 'Command exited with code 0.', sec: 104 }) },
        said(5, 'major: it drops the user work', 105),
      ])
      const got = await readFindings('agy', cwd, 0)
      expect(got.error).toBeUndefined()
      expect(got.text).toBe('major: it drops the user work')
      expect(got.done).toBe(true)
    })

    test('right after a failed tool call, the round has no error and is not done', async () => {
      const got = await readFindings('agy', conversation('conv-review-mid', [user, ask(1, 101), failedRead(2, 102), ask(3, 103)]), 0)
      expect(got.error).toBeUndefined()
      expect(got.done).toBe(false)
    })

    test('a provider 503 that agy retries by itself is an error until the model answers, and the latest error is the one named', async () => {
      const errors = [user, ask(1, 101), unavailable(2, 102, 1), unavailable(3, 114, 2)]
      expect(await readFindings('agy', conversation('conv-review-503', errors), 0)).toMatchObject({ done: true, error: expect.stringContaining('attempt 2'), errorId: 'error-3' })
      // the model answers agy's third try: the review goes on, and its findings are the review
      const went = await readFindings('agy', conversation('conv-review-503-went-on', [...errors, ask(4, 130), said(5, 'minor: a typo', 131)]), 0)
      expect(went).toMatchObject({ text: 'minor: a typo', done: true })
      expect(went.error).toBeUndefined()
      expect(went.errorId).toBeUndefined()
    })

    test('a quota error nothing follows is the end of its review', async () => {
      const quota = { idx: 2, step_type: 17, payload: pb({ ...stepAt(102), '24.3.2': 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.', '24.3.7': 429 }) }
      expect(await readFindings('agy', conversation('conv-review-quota', [user, ask(1, 101), quota]), 0)).toMatchObject({
        done: true,
        error: expect.stringContaining('RESOURCE_EXHAUSTED'),
        errorId: 'error-2',
      })
    })
  })

  test('a log already there is excluded for the CLIs that name their own session', async () => {
    const saved = process.env.SHEPHERDR_HOME
    const dir = tmp('review-exclude')
    process.env.SHEPHERDR_HOME = join(dir, 'home')
    const cwd = join(dir, 'worktree')
    const other = opencodeLogPath(home(), 'task-agent-session')
    mkdirSync(dirname(other), { recursive: true })
    writeFileSync(other, '{"type":"session","id":"ses_task-agent-session"}\n')
    expect((await readFindings('opencode', cwd, 0, undefined, other)).text).toBe('')
    if (saved === undefined) delete process.env.SHEPHERDR_HOME
    else process.env.SHEPHERDR_HOME = saved
  })
})

/**
 * A herdr that records what a round asked of it and finds nothing on its own. It also acts like the real herdr 0.9.5
 * (SHE-187): a tab's shell is not available on the first start, and a launched agent's name is registered only after a
 * client asks for it a couple of times. A round that skips the waits fails here, as it did on the machine.
 */
function fake(o: { notShellOnce?: boolean; registerAfter?: number } = {}) {
  const notShellOnce = o.notShellOnce ?? true
  const registerAfter = o.registerAfter ?? 2
  const calls: {
    tab?: [string, string, string, Record<string, string> | undefined]
    start?: [string, string, string, string[] | undefined]
    prompt?: [string, string]
    keys: string[][]
    closed: string[]
    visible: string[]
    agentAsks: string[]
    startTries: number
    promptTries: number
  } = {
    keys: [],
    closed: [],
    visible: [],
    agentAsks: [],
    startTries: 0,
    promptTries: 0,
  }
  const registered = new Set<string>()
  const h: PaneHerdr = {
    workspaces: async () => [{ workspace_id: 'w1', label: 'SHE-9 a task' }],
    createTab: async (ws, label, cwd, env) => {
      calls.tab = [ws, label, cwd, env]
      return { root_pane: { pane_id: 'w1:p9' } }
    },
    agent: async (target) => {
      calls.agentAsks.push(target)
      if (calls.agentAsks.length >= registerAfter) registered.add(target)
      return {}
    },
    start: async (name, kind, pane, args) => {
      calls.start = [name, kind, pane, args]
      if (++calls.startTries === 1 && notShellOnce) throw new Error(`agent target pane ${pane} is not an available shell`)
    },
    prompt: async (name, text) => {
      calls.prompt = [name, text]
      calls.promptTries++
      if (!registered.has(name)) throw new HerdrError('agent_not_found', `agent ${name} is not an active named agent`)
    },
    visible: async () => calls.visible.shift() ?? '',
    paneKeys: async (_pane, keys) => {
      calls.keys.push(keys)
    },
    closePane: async (pane) => {
      calls.closed.push(pane)
    },
  }
  return { h, calls }
}

const base = {
  id: 'SHE-9',
  round: 1,
  cwd: '/work/tree',
  workspace: 'SHE-9 a task',
  prompt: 'Review this, write your findings as your last plain message.',
  env: { SHEPHERDR_CHAT: 'SHE-9/Reviewer' },
  sleep: async () => undefined,
  poll: 1,
}

describe('a round in a pane', () => {
  for (const kind of KINDS) {
    test(`${kind}: opens a tab beside the task, starts read-only, sends the prompt, reads the log, closes the pane`, async () => {
      const { h, calls } = fake()
      const steps: string[] = []
      const got = await runReviewInPane({
        ...base,
        h,
        reviewer: { kind, model: 'm', effort: 'high' },
        onStep: (s) => steps.push(s),
        findings: async () => ({ text: 'major: it broke the build', done: true }),
      })
      expect(got.findings).toBe('major: it broke the build')
      expect(got.failed).toBeUndefined()
      expect(calls.tab).toEqual(['w1', 'SHE-9 reviewer', '/work/tree', { SHEPHERDR_CHAT: 'SHE-9/Reviewer' }])
      expect(calls.start?.[0]).toBe('shep-she-9-review')
      expect(calls.start?.[1]).toBe(kind)
      expect(calls.start?.[2]).toBe('w1:p9')
      expect(got.args).toEqual(calls.start?.[3])
      expect(got.args?.length).toBeGreaterThan(0)
      expect(calls.prompt).toEqual(['shep-she-9-review', base.prompt])
      expect(calls.closed).toEqual(['w1:p9'])
      expect(steps.join('\n')).toContain('Review round 1 running in a pane')
    })
  }

  // a later round reads the earlier round's findings file in the task's temp folder, outside the worktree (by reference,
  // never pasted): the reviewer must be able to read it without a permission card that would stall the round
  for (const kind of KINDS) {
    test(`${kind}: the earlier round's findings file in the task's temp folder is readable by the reviewer`, async () => {
      const { h, calls } = fake()
      await runReviewInPane({ ...base, h, reviewer: { kind, model: 'm', effort: 'high' }, findings: async () => ({ text: 'major: it broke the build', done: true }) })
      const args = calls.start?.[3] ?? []
      if (kind === 'claude') {
        // plan mode asks before it reads outside the worktree: the folder is named with --add-dir (variadic, so before the next flag)
        expect(args).toEqual(expect.arrayContaining(['--add-dir', taskTmpDir('SHE-9')]))
        expect(args[args.indexOf('--add-dir') + 2]).toStartWith('--')
        expect(args).toEqual(expect.arrayContaining(['--permission-mode', 'plan']))
      } else {
        // codex's read-only sandbox, pi's tools (no permission system), OpenCode's session (it denies edit only) and agy's
        // bypass of read-only commands let it read any file: nothing to add, and nothing wider is given
        expect(args).not.toContain('--add-dir')
        expect(args.join(' ')).not.toContain(taskTmpDir('SHE-9'))
      }
    })
  }

  // Claude Code 2.1.336 stops a start that adds a folder its config never trusted, at a screen whose default answer is No
  // (WEB-225): the folder is trusted before the start, and the screen, if it comes anyway, ends the round at once
  const NEW_DIR_SCREEN = [
    'Adding a new directory: /tmp/shepherdr-task/SHE-9',
    '',
    "This session hasn't worked here before. Is this a directory you created or one you trust?",
    '',
    '❯ No, start without it',
    '  Yes, add it',
    '',
    'Enter to confirm · Esc to exit',
  ].join('\n')
  const root = dirname(taskTmpDir('SHE-9'))

  for (const kind of KINDS) {
    test(`${kind}: the folder it is given is trusted only for a Claude Code reviewer, in the config it runs with`, async () => {
      const { h } = fake()
      const trusted: [string, string, Record<string, string>][] = []
      await runReviewInPane({
        ...base,
        h,
        reviewer: { kind },
        trustDir: (dir, k, env) => void trusted.push([dir, k, env]),
        findings: async () => ({ text: 'no findings', done: true }),
      })
      // the one folder that holds every task's own, never a folder of the human's; none for a CLI that is given no folder
      expect(trusted).toEqual(kind === 'claude' ? [[root, 'claude', expect.objectContaining({ SHEPHERDR_CHAT: 'SHE-9/Reviewer' })]] : [])
    })

    test(`${kind}: the new-directory screen at the start ends the round at once: no Enter, no prompt, the pane closed`, async () => {
      const { h, calls } = fake()
      calls.visible.push(NEW_DIR_SCREEN)
      const got = await runReviewInPane({ ...base, h, reviewer: { kind }, findings: async () => ({ text: 'never read', done: true }) })
      expect(got.failed).toContain('Adding a new directory')
      expect(got.failed).toContain(taskTmpDir('SHE-9'))
      expect(got.findings).toBe('')
      // a bare Enter on it is No: nothing is pressed, and the prompt was never typed into it
      expect(calls.keys).toEqual([])
      expect(calls.prompt).toBeUndefined()
      expect(calls.closed).toEqual(['w1:p9'])
    })

    test(`${kind}: the screen that comes up after the prompt was typed ends the round at once, with no Enter`, async () => {
      const { h, calls } = fake()
      // the start looked clear, the screen came when the prompt had gone in
      calls.visible.push('', NEW_DIR_SCREEN)
      const got = await runReviewInPane({ ...base, h, reviewer: { kind }, findings: async () => ({ text: '', done: false }) })
      expect(got.failed).toContain('Adding a new directory')
      expect(calls.prompt).toEqual(['shep-she-9-review', base.prompt])
      expect(calls.keys).toEqual([])
      expect(calls.closed).toEqual(['w1:p9'])
    })

    test(`${kind}: a prompt left in the input box fails the round at once, not after 15 minutes`, async () => {
      const { h, calls } = fake()
      const screen = `some banner\n❯ ${base.prompt.slice(0, 40)}\n  ${base.prompt.slice(40)}\n`
      h.visible = async () => screen
      const got = await runReviewInPane({ ...base, h, reviewer: { kind }, findings: async () => ({ text: '', done: false }) })
      expect(got.failed).toContain("stayed in the reviewer's input box")
      expect(calls.prompt).toEqual(['shep-she-9-review', base.prompt])
      expect(calls.closed).toEqual(['w1:p9'])
    })
  }

  test('a prompt its reviewer took is no failure, whatever the screen echoes of it: herdr says it works', async () => {
    const { h } = fake()
    h.visible = async () => `❯ ${base.prompt}\n`
    const asked = h.agent
    h.agent = async (target) => ({ ...((await asked(target)) as object), agent_status: 'working' })
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' }, findings: async () => ({ text: 'no findings', done: true }) })
    expect(got.failed).toBeUndefined()
    expect(got.findings).toBe('no findings')
  })

  test('a prompt its reviewer took shows in its own log: a quick turn that is over already is no failure', async () => {
    const { h } = fake()
    h.visible = async () => `❯ ${base.prompt}\n`
    let reads = 0
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      // nothing at the first look, its own work in the log by the next: done
      findings: async () => (++reads < 3 ? { text: '', done: false } : { file: '/log.jsonl', text: 'no findings', done: true }),
    })
    expect(got.failed).toBeUndefined()
    expect(got.findings).toBe('no findings')
  })

  test('a startup dialog is answered by Shepherdr, never left waiting', async () => {
    const { h, calls } = fake()
    calls.visible.push('Trust this folder?', '')
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' }, findings: async () => ({ text: 'no findings', done: true }) })
    expect(got.findings).toBe('no findings')
    expect(calls.keys).toEqual([['enter']])
  })

  test('on a timeout the pane closes and the partial findings come back marked cut short', async () => {
    const { h, calls } = fake()
    const steps: string[] = []
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      now: (() => {
        let n = 0
        return () => (n++ === 0 ? 1000 : 1000 + 900_001)
      })(),
      timeout: 900_000,
      onStep: (s) => steps.push(s),
      findings: async () => ({ text: 'major: unfinished but useful', done: false }),
    })
    expect(got.findings).toBe('major: unfinished but useful')
    expect(got.cutShort).toBe(true)
    expect(calls.closed).toEqual(['w1:p9'])
    expect(steps.join('\n')).toContain('timed out')
  })

  /** a round on a clock of its own: every sleep moves it, so a test reads how long the round waited without waiting */
  const clocked = () => {
    const clock = { at: 0 }
    return {
      clock,
      now: () => clock.at,
      sleep: async (ms: number) => {
        clock.at += ms
      },
    }
  }

  test('a provider error after some text keeps the partial findings and marks the round cut short, once the grace window has passed', async () => {
    const { h, calls } = fake()
    const { clock, now, sleep } = clocked()
    const steps: string[] = []
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      now,
      sleep,
      poll: 1000,
      onStep: (s) => steps.push(s),
      findings: async () => ({ text: 'Let me read the diff', done: true, error: '402 Insufficient funds', errorId: 'error-1' }),
    })
    expect(got.failed).toBeUndefined()
    expect(got.findings).toBe('Let me read the diff')
    expect(got.cutShort).toBe(true)
    expect(got.error).toBe('402 Insufficient funds')
    expect(calls.closed).toEqual(['w1:p9'])
    // it waited the window out, and well short of the 900 s timeout
    expect(clock.at).toBeGreaterThanOrEqual(REVIEW_ERROR_GRACE)
    expect(clock.at).toBeLessThan(REVIEW_ERROR_GRACE + 60_000)
    expect(steps.filter((x) => x.includes('logged an error (402 Insufficient funds); waiting 45 s'))).toHaveLength(1)
  })

  test('an error the reviewer goes on from within the grace window does not end the round: its later findings are a normal review', async () => {
    const { h, calls } = fake()
    const { clock, now, sleep } = clocked()
    const steps: string[] = []
    const seen: Findings[] = []
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'agy' },
      now,
      sleep,
      poll: 1000,
      onStep: (s) => steps.push(s),
      // agy logs a 503, retries by itself and its model answers 4 s later; its findings come at 30 s
      findings: async () => {
        const f: Findings =
          clock.at < 10_000
            ? { text: '', done: false }
            : clock.at < 14_000
              ? { text: '', done: true, error: 'API error (attempt 1): UNAVAILABLE (code 503)', errorId: 'error-2' }
              : clock.at < 30_000
                ? { text: 'Looking at the diff', done: false }
                : { text: 'major: it drops the user work', done: true }
        seen.push(f)
        return f
      },
    })
    expect(got).toEqual({ pane: 'w1:p9', args: expect.any(Array), findings: 'major: it drops the user work' })
    expect(got.cutShort).toBeUndefined()
    expect(got.error).toBeUndefined()
    expect(seen.some((f) => f.error)).toBe(true)
    expect(steps.join('\n')).toContain('logged an error (API error (attempt 1): UNAVAILABLE (code 503)); waiting 45 s to see whether it goes on')
    expect(calls.closed).toEqual(['w1:p9'])
  })

  test('each new error starts the window again: four tries 12 to 22 s apart (more than the window in all) still end in a review', async () => {
    const { h } = fake()
    const { clock, now, sleep } = clocked()
    // agy's real chain, gaps of 11.7, 15.4, 19.0 and 21.8 s: the first error is at 10 s and the model answers at 80 s, 70 s later
    const errorAt = [10_000, 21_700, 37_100, 56_100, 77_900]
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'agy' },
      now,
      sleep,
      poll: 1000,
      findings: async () => {
        const n = errorAt.filter((t) => clock.at >= t).length
        if (clock.at >= 80_000) return { text: 'minor: a typo', done: true }
        return n ? { text: '', done: true, error: `API error (attempt ${n}): UNAVAILABLE (code 503)`, errorId: `error-${n}` } : { text: '', done: false }
      },
    })
    expect(got.findings).toBe('minor: a typo')
    expect(got.error).toBeUndefined()
    expect(got.cutShort).toBeUndefined()
  })

  test('an error nothing follows ends the round with that error after the grace window, whatever the CLI: here a quota', async () => {
    for (const kind of KINDS) {
      const { h, calls } = fake()
      const { clock, now, sleep } = clocked()
      const got = await runReviewInPane({
        ...base,
        h,
        reviewer: { kind },
        now,
        sleep,
        poll: 1000,
        findings: async () => (clock.at < 5_000 ? { text: '', done: false } : { text: '', done: true, error: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.', errorId: 'error-3' }),
      })
      expect(got).toMatchObject({ findings: '', cutShort: true, error: 'RESOURCE_EXHAUSTED (code 429): Individual quota reached.' })
      expect(clock.at).toBeGreaterThanOrEqual(5_000 + REVIEW_ERROR_GRACE)
      expect(clock.at).toBeLessThan(5_000 + REVIEW_ERROR_GRACE + 10_000)
      expect(calls.closed).toEqual(['w1:p9'])
    }
  })

  test('the grace window is a dep of the round: none fails on the first error, as before', async () => {
    const { h } = fake()
    const { clock, now, sleep } = clocked()
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      now,
      sleep,
      poll: 1000,
      errorGrace: 0,
      findings: async () => ({ text: '', done: true, error: '401 Unauthorized' }),
    })
    expect(got).toMatchObject({ cutShort: true, error: '401 Unauthorized' })
    // a Findings with no error id (a fake's) is told apart by its words
    expect(clock.at).toBeLessThan(5_000)
  })

  test('an error still standing when the timeout comes is returned with the timeout', async () => {
    const { h } = fake()
    const { now, sleep } = clocked()
    const steps: string[] = []
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      now,
      sleep,
      poll: 1000,
      timeout: 20_000,
      errorGrace: 600_000,
      onStep: (x) => steps.push(x),
      findings: async () => ({ text: 'partial', done: true, error: '503 overloaded', errorId: 'error-1' }),
    })
    expect(got).toMatchObject({ findings: 'partial', cutShort: true, error: '503 overloaded' })
    expect(steps.join('\n')).toContain('timed out')
  })

  test('a long round keeps the CLI stream alive with an interim line each minute', async () => {
    const { h } = fake()
    const steps: string[] = []
    let clock = 0
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      now: () => clock,
      sleep: async () => {
        clock += 30_000
      },
      timeout: 900_000,
      onStep: (s) => steps.push(s),
      findings: async () => ({ text: '', done: false }),
    })
    expect(got.cutShort).toBe(true)
    expect(steps.filter((s) => s.includes('still running in')).length).toBeGreaterThan(1)
    expect(steps.join('\n')).toContain('timed out')
  })

  test('no herdr space for the task: nothing starts, the round reports a fallback with no pane', async () => {
    const { h, calls } = fake()
    h.workspaces = async () => []
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' } })
    expect(got.failed).toContain('no herdr space')
    expect(got.pane).toBeUndefined()
    expect(calls.start).toBeUndefined()
    expect(calls.closed).toEqual([])
  })

  test('a CLI that will not start interactively is a fallback too, and the pane it opened still closes', async () => {
    const { h, calls } = fake()
    h.start = async () => {
      throw new Error('agent_not_ready')
    }
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' } })
    expect(got.failed).toContain('agent_not_ready')
    expect(calls.closed).toEqual(['w1:p9'])
  })

  for (const kind of KINDS) {
    test(`${kind}: a pane that is not a shell yet and a name herdr registers late still run the round`, async () => {
      const { h, calls } = fake({ notShellOnce: true, registerAfter: 2 })
      const steps: string[] = []
      const got = await runReviewInPane({
        ...base,
        h,
        reviewer: { kind },
        onStep: (s) => steps.push(s),
        findings: async () => ({ text: 'no findings', done: true }),
      })
      expect(got.failed).toBeUndefined()
      expect(got.findings).toBe('no findings')
      expect(calls.startTries).toBe(2)
      expect(calls.promptTries).toBe(2)
      expect(calls.agentAsks.length).toBeGreaterThanOrEqual(2)
      expect(steps.join('\n')).toContain('running in a pane')
      expect(calls.closed).toEqual(['w1:p9'])
    })
  }

  test('a start herdr leaves pending (agent_not_ready) is accepted, not a failed round', async () => {
    const { h, calls } = fake({ notShellOnce: false, registerAfter: 1 })
    let once = true
    const start = h.start
    h.start = async (...a) => {
      const result = await start(...a)
      if (once) {
        once = false
        throw new HerdrError('agent_not_ready', 'agent shep-she-9-review is not an active named agent yet')
      }
      return result
    }
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' }, findings: async () => ({ text: 'no findings', done: true }) })
    expect(got.failed).toBeUndefined()
    expect(got.findings).toBe('no findings')
    expect(calls.startTries).toBe(1)
    expect(calls.promptTries).toBe(1)
  })

  test('a slow herdr start keeps the caller stream warm without saying the pane runs', async () => {
    const { h, calls } = fake({ notShellOnce: false, registerAfter: 2 })
    let clock = 0
    const start = h.start
    h.start = async (...a) => {
      if (calls.startTries === 0) clock += 70_000 // one herdr.start call can take 70 s
      return start(...a)
    }
    const steps: string[] = []
    const got = await runReviewInPane({
      ...base,
      h,
      reviewer: { kind: 'claude' },
      now: () => clock,
      onStep: (s) => steps.push(s),
      findings: async () => ({ text: 'no findings', done: true }),
    })
    expect(got.failed).toBeUndefined()
    expect(got.findings).toBe('no findings')
    expect(steps.findIndex((s) => s.includes('still waiting'))).toBeLessThan(steps.findIndex((s) => s.includes('running in a pane')))
  })

  test('a start herdr drops is retried by the reviewer too', async () => {
    const { h, calls } = fake({ notShellOnce: false, registerAfter: 1 })
    const start = h.start
    let once = true
    h.start = async (...a) => {
      if (once) {
        once = false
        throw new HerdrError('closed', 'herdr closed the connection during start')
      }
      return start(...a)
    }
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' }, findings: async () => ({ text: 'no findings', done: true }) })
    expect(got.failed).toBeUndefined()
    expect(calls.startTries).toBe(1)
  })

  test('a name that never registers falls back, and never says the pane was running', async () => {
    const { h, calls } = fake({ notShellOnce: false })
    h.prompt = async () => {
      throw new Error('agent shep-she-9-review is not an active named agent')
    }
    const steps: string[] = []
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' }, onStep: (s) => steps.push(s) })
    expect(got.failed).toContain('not an active named agent')
    expect(steps.join('\n')).not.toContain('running in a pane')
    expect(calls.agentAsks.length).toBeGreaterThan(1)
    expect(calls.closed).toEqual(['w1:p9'])
  })

  test('a prompt that fails for another reason fails the round at once', async () => {
    const { h, calls } = fake({ notShellOnce: false })
    let tries = 0
    h.prompt = async () => {
      tries++
      throw new Error('the pane went away')
    }
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' } })
    expect(got.failed).toBe('the pane went away')
    expect(tries).toBe(1)
    expect(calls.closed).toEqual(['w1:p9'])
  })

  test('a herdr ask that fails does not fail the round', async () => {
    const { h, calls } = fake({ registerAfter: 1 })
    const agent = h.agent
    let once = true
    h.agent = async (target) => {
      if (once) {
        once = false
        throw new Error('herdr dropped the ask')
      }
      return agent(target)
    }
    const got = await runReviewInPane({ ...base, h, reviewer: { kind: 'claude' }, findings: async () => ({ text: 'no findings', done: true }) })
    expect(got.failed).toBeUndefined()
    expect(got.findings).toBe('no findings')
    expect(calls.promptTries).toBe(2)
  })
})

describe('the pane waits are bounded', () => {
  const notNamed = () => ({
    agent: async () => undefined,
    start: async () => undefined,
    prompt: async () => {
      throw new Error('agent x is not an active named agent')
    },
  })

  test('sendWhenReady stops at its wall-clock deadline, not just after a number of tries', async () => {
    let clock = 0
    const a = notNamed()
    let prompts = 0
    a.prompt = async () => {
      prompts++
      throw new Error('agent x is not an active named agent')
    }
    await expect(
      sendWhenReady(a, 'x', 'prompt', {
        now: () => clock,
        sleep: async () => {
          clock += 30_000
        },
        poll: 1,
        forMs: 60_000,
      }),
    ).rejects.toThrow('not an active named agent')
    expect(prompts).toBe(3)
  })

  test('sendWhenReady also stops at its try cap when the clock does not move', async () => {
    const a = notNamed()
    let prompts = 0
    a.prompt = async () => {
      prompts++
      throw new Error('agent x is not an active named agent')
    }
    await expect(sendWhenReady(a, 'x', 'prompt', { now: () => 0, sleep: async () => undefined, poll: 1, tries: 2 })).rejects.toThrow('not an active named agent')
    expect(prompts).toBe(2)
  })

  test('startInPane gives up at its time cap and says why', async () => {
    let clock = 0
    const a = notNamed()
    a.start = async () => {
      throw new Error('agent target pane p is not an available shell')
    }
    const given: string[] = []
    await expect(
      startInPane(a, 'x', 'claude', 'p', [], {
        now: () => clock,
        sleep: async () => {
          clock += 100_000
        },
        forMs: 60_000,
        giveUp: (e) => given.push((e as Error).message),
      }),
    ).rejects.toThrow('not an available shell')
    expect(given).toEqual(['agent target pane p is not an available shell'])
  })
})
