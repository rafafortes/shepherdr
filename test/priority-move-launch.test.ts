// What the real agents do with the spec a priority's move gives them (engine.ts restart, moved): the same CLI resumes its
// own session on the new model and effort, with the flags each CLI takes for them (Claude Code --resume --model --effort, Codex
// resume -m -c model_reasoning_effort, pi --session-id --model --thinking, Antigravity --conversation with the effort in the
// model's id and never --effort, OpenCode --session with the model and its variant switched in the session through its API
// because its TUI has no model flag), and a move that leaves a model or an effort at `default` puts no flag for it, so what
// Normal says never leaks in. Where a CLI cannot take something the comment says so. herdr is a fake socket and spies, as in
// agent-restart-pane.test.ts; OpenCode's API is the fake script of opencode-launch.test.ts. Codex is not installed on this
// machine: its flags are read from the spec the real code builds, never from a real run.
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('priority-move-launch')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'herdr.sock')
const { Agents } = await import('../server/live/agents.ts')
const { herdr } = await import('../server/live/herdr.ts')
const { writeJson, home } = await import('../server/store.ts')
const { opencodeLogPath } = await import('../server/live/opencode.ts')
const { fitHarness } = await import('../server/live/restart.ts')
const { opencodeList, parseAgy, setModels } = await import('../server/live/models.ts')
type AgentInfo = import('../server/live/herdr.ts').AgentInfo
type Spec = import('../server/live/agents.ts').Spec

// herdr's socket, standing in: the subscription every look at herdr opens is answered, so it stays open
const server = createServer((c) => {
  c.on('data', (d) => {
    for (const line of String(d).split('\n').filter(Boolean)) {
      const { id } = JSON.parse(line)
      c.write(`${JSON.stringify({ id, result: { type: 'subscription_started' } })}\n`)
    }
  })
}).listen(process.env.HERDR_SOCKET_PATH)

const dir = tmp('priority-move-launch-files')
const cwd = join(dir, 'worktree')
const bin = join(dir, 'fake-opencode')
const calls = join(dir, 'fake-calls.jsonl')
const db = join(dir, 'opencode.db')
const savedEnv: Record<string, string | undefined> = {}
const setEnv = (k: string, v: string | undefined) => {
  if (!(k in savedEnv)) savedEnv[k] = process.env[k]
  if (v === undefined) delete process.env[k]
  else process.env[k] = v
}

beforeAll(() => {
  // the fake `opencode`: every call it gets goes in a file, and it answers like the real API would
  writeFileSync(
    bin,
    [
      `#!${process.execPath}`,
      "import { appendFileSync } from 'node:fs'",
      'appendFileSync(process.env.FAKE_LOG, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }) + "\\n")',
      'process.stdout.write(process.env.FAKE_OUT ?? "")',
      'process.exit(0)',
      '',
    ].join('\n'),
  )
  chmodSync(bin, 0o755)
  const d = new Database(db, { create: true })
  d.run('CREATE TABLE session_v2 (id text primary key, directory text, parent_id text, time_archived integer, time_updated integer)')
  d.run('CREATE TABLE session_message (id text primary key, session_id text, type text, seq integer, time_created integer, time_updated integer, data text)')
  d.close()
  setEnv('SHEPHERDR_OPENCODE_BIN', bin)
  setEnv('SHEPHERDR_OPENCODE_DB', db)
  setEnv('FAKE_LOG', calls)
  setEnv('FAKE_OUT', JSON.stringify({ data: { id: 'ses_fake1' } }))
  setModels('opencode', opencodeList([{ id: 'opencode-go/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', efforts: ['low', 'high'] }]))
  setModels('agy', parseAgy(['Fetching available models...', 'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)', 'gemini-3.8-flash-high\tGemini 3.8 Flash (High)'].join('\n')))
})

afterAll(() => {
  server.close()
  setModels('opencode', undefined)
  setModels('agy', undefined)
  for (const k of Object.keys(savedEnv)) setEnv(k, savedEnv[k])
})

const KEY = 'T-901/Agent'
const NAME = 'shep-t-901'
const OLD = 'w1:p1'
const NEW = 'w1:p2'
const UUID = '1a2b3c4d-1111-2222-3333-444455556666'

const listing: AgentInfo[] = []
const started: { name: string; kind: string; pane: string; args: string[] }[] = []
const switches = () =>
  existsSync(calls)
    ? readFileSync(calls, 'utf8')
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { argv: string[]; cwd: string })
        .filter((c) => c.argv[2] === 'session.switchModel')
    : []

/** herdr, standing in: the old pane is the agent's, the new tab holds the pane the run goes in */
function spies() {
  return {
    agents: spyOn(herdr, 'agents').mockImplementation(async () => listing.map((a) => ({ ...a }))),
    start: spyOn(herdr, 'start').mockImplementation(async (name: string, kind: string, pane: string, args: string[] = []) => {
      started.push({ name, kind, pane, args })
      return { agent: null } as never
    }),
    processInfo: spyOn(herdr, 'processInfo').mockResolvedValue({} as never),
    paneIdle: spyOn(herdr, 'paneIdle').mockResolvedValue(true),
    closePane: spyOn(herdr, 'closePane').mockImplementation(async (pane: string) => {
      const at = listing.findIndex((a) => a.pane_id === pane)
      if (at >= 0) listing.splice(at, 1)
    }),
    createTab: spyOn(herdr, 'createTab').mockImplementation(async () => ({ tab: { tab_id: 't2' }, root_pane: { pane_id: NEW } }) as never),
    workspaces: spyOn(herdr, 'workspaces').mockResolvedValue([{ workspace_id: 'w1', label: 'T-901: priority' }] as never),
  }
}

/** the five CLIs Shepherdr runs: what each ran on before the move, its own conversation, and the flags a move to
 *  `to` must give it. `to` leaves the effort out where noted: that is `default`, and no flag is passed for it */
const CASES: {
  kind: string
  from: { model?: string; effort?: string }
  logs: string[]
  to: { model?: string; effort?: string }
  flags: string[]
  /** the flags of a fresh start on `to` (what a move from another CLI starts with): no session of the other CLI */
  fresh: string[]
  absent?: string[]
}[] = [
  {
    kind: 'claude',
    from: { model: 'claude-sonnet-5-5', effort: 'medium' },
    logs: ['/tmp/logs/sess-1.jsonl'],
    to: { model: 'claude-opus-5-5', effort: 'max' },
    flags: ['--resume', 'sess-1', '--model', 'claude-opus-5-5', '--effort', 'max'],
    fresh: ['--model', 'claude-opus-5-5', '--effort', 'max'],
  },
  {
    kind: 'codex',
    from: { model: 'gpt-6-sol', effort: 'medium' },
    logs: [`/tmp/logs/${UUID}.jsonl`],
    to: { model: 'gpt-6.1-sol', effort: 'xhigh' },
    flags: ['resume', UUID, '-m', 'gpt-6.1-sol', '-c', 'model_reasoning_effort="xhigh"'],
    fresh: ['-m', 'gpt-6.1-sol', '-c', 'model_reasoning_effort="xhigh"'],
  },
  {
    kind: 'pi',
    from: { model: 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold', effort: 'low' },
    logs: ['/tmp/logs/sess-1.jsonl'],
    to: { model: 'opencode-go/deepseek-v4.1-flash', effort: 'high' },
    flags: ['--session-id', 'sess-1', '--model', 'opencode-go/deepseek-v4.1-flash', '--thinking', 'high'],
    fresh: ['--model', 'opencode-go/deepseek-v4.1-flash', '--thinking', 'high'],
  },
  {
    // the TUI has no model flag: the model and its variant go into the session through the API (checked below)
    kind: 'opencode',
    from: { model: 'opencode-go/deepseek-v4.1-flash', effort: 'low' },
    logs: [opencodeLogPath(home(), 'sess-1')],
    to: { model: 'opencode-go/deepseek-v4.1-flash', effort: 'high' },
    flags: ['--standalone', '--session', 'sess-1', '--auto'],
    fresh: ['--standalone', '--auto'],
    absent: ['--model', '-m', '--effort', '--thinking'],
  },
  {
    // agy takes the effort in the model's id, and --effort conflicts with that: it is never passed
    kind: 'agy',
    from: { model: 'gemini-3.8-flash', effort: 'low' },
    logs: ['/tmp/logs/sess-1.jsonl'],
    to: { model: 'gemini-3.8-flash', effort: 'high' },
    flags: ['--conversation', 'sess-1', '--model', 'gemini-3.8-flash-high'],
    fresh: ['--model', 'gemini-3.8-flash-high'],
    absent: ['--effort'],
  },
]

/** whether the flags are all there, in this order, each with its value right after it (other flags may come between them:
 *  a CLI's launch adds its own settings, hooks and environment) */
function carries(args: string[], tokens: string[]): boolean {
  let at = -1
  for (let i = 0; i < tokens.length; i++) {
    const found = args.indexOf(tokens[i], at + 1)
    if (found < 0) return false
    at = found
    const value = tokens[i + 1]
    // a flag, or Codex's `resume`, is followed by its value
    if ((tokens[i].startsWith('-') || tokens[i] === 'resume') && value !== undefined && !value.startsWith('-')) {
      if (args[found + 1] !== value) return false
      at = found + 1
      i++
    }
  }
  return true
}

/** a chat that ran once, on `from`: its record, and the agent herdr still has in the pane it ran in */
function chat(c: (typeof CASES)[number]) {
  listing.splice(0, listing.length, { agent: c.kind, agent_status: 'idle', name: NAME, pane_id: OLD, tab_id: 't1', workspace_id: 'w1', cwd } as AgentInfo)
  writeJson('agents.json', {
    [KEY]: { key: KEY, name: NAME, kind: c.kind, cwd, workspace: 'T-901: priority', tab: 'Agent', logs: c.logs, sessionId: 'sess-1', started: Date.now() - 60_000, access: 'full', ...c.from },
  })
  writeJson('outbox.json', [])
  started.length = 0
  writeFileSync(calls, '')
}

beforeEach(() => {
  writeFileSync(calls, '')
})

/** the spec a move gives a restart, as engine.restart builds it from the target: a model or an effort at `default` is the empty
 *  string, never absent (an absent one is read from the record, which is what the agent ran on before the move) */
const specOf = (kind: string, to: { model?: string; effort?: string }): Spec => {
  const h = fitHarness({ kind, model: to.model ?? 'default', effort: to.effort ?? 'default' })
  return { key: KEY, name: NAME, kind, cwd, workspace: 'T-901: priority', tab: 'Agent', env: {}, access: 'full', model: h.model ?? '', effort: h.effort ?? '', pane: async () => NEW } as Spec
}

describe('the same CLI resumes its own session on the model and effort of its priority', () => {
  for (const c of CASES) {
    test(`${c.kind}: its session is resumed (not a new one) with ${c.flags.filter((f) => f.startsWith('-')).join(' ')}`, async () => {
      const s = spies()
      try {
        chat(c)
        const a = new Agents()
        try {
          await a.refresh()
          await a.restart(specOf(c.kind, c.to), async () => 'Shepherdr moved you to a new model: carry on')
          expect(started).toHaveLength(1)
          expect(started[0]).toMatchObject({ name: NAME, kind: c.kind, pane: NEW })
          // the flags, in the order the CLI is given them: the resume of its own session first or at its place, then model and effort
          expect(carries(started[0].args, c.flags)).toBe(true)
          for (const flag of c.absent ?? []) expect(started[0].args).not.toContain(flag)
          // the record says what it runs on now: a later resume (a crash's, a restart of Shepherdr's) keeps it
          expect(a.record(KEY)).toMatchObject({ kind: c.kind, sessionId: 'sess-1' })
          if (c.kind !== 'opencode') expect(a.record(KEY)?.model).toBe(c.to.model)
          expect(a.record(KEY)?.effort).toBe(c.to.effort)
        } finally {
          a.stop()
        }
      } finally {
        for (const spy of Object.values(s)) spy.mockRestore()
      }
    })
  }

  test('opencode: the model and its variant are switched in its own session through the API, which the TUI resumes', async () => {
    const s = spies()
    const c = CASES[3]
    try {
      chat(c)
      const a = new Agents()
      try {
        await a.refresh()
        await a.restart(specOf('opencode', c.to), async () => 'carry on')
        const [sw] = switches()
        expect(sw).toBeDefined()
        expect(sw.argv.slice(3, 5)).toEqual(['--param', 'sessionID=sess-1'])
        expect(JSON.parse(sw.argv[6])).toEqual({ model: { providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' } })
        // no new session: the one it had is the one it runs
        expect(a.record(KEY)?.sessionId).toBe('sess-1')
      } finally {
        a.stop()
      }
    } finally {
      for (const spy of Object.values(s)) spy.mockRestore()
    }
  })
})

describe('another CLI starts a fresh session on the model and effort of the priority, not resuming the one it takes over from', () => {
  for (const [i, c] of CASES.entries()) {
    const from = CASES[(i + 1) % CASES.length]
    test(`${from.kind} to ${c.kind}: a session of its own with the new flags, none of ${from.kind}'s conversation`, async () => {
      const s = spies()
      try {
        // the chat ran on the other CLI: its record carries that CLI's conversation, which this one must not be given
        chat(from)
        const a = new Agents()
        try {
          await a.refresh()
          await a.restart(specOf(c.kind, c.to), async () => 'the brief, the commits and the chat')
          expect(started).toHaveLength(1)
          expect(started[0]).toMatchObject({ kind: c.kind, pane: NEW })
          expect(carries(started[0].args, c.fresh)).toBe(true)
          // never the other CLI's conversation: not its session id, not its codex log's uuid, no resume of a session it never had
          expect(started[0].args).not.toContain('sess-1')
          expect(started[0].args).not.toContain(UUID)
          if (c.kind === 'agy') expect(started[0].args).not.toContain('--conversation')
          if (c.kind === 'codex') expect(started[0].args).not.toContain('resume')
          if (c.kind === 'claude') expect(started[0].args).not.toContain('--resume')
          if (c.kind === 'opencode') {
            // its session is made through the API, with the model and its variant in it
            const create = JSON.parse(
              readFileSync(calls, 'utf8')
                .trim()
                .split('\n')
                .map((l) => JSON.parse(l) as { argv: string[] })
                .find((x) => x.argv[2] === 'session.create')?.argv[4] ?? 'null',
            )
            expect(create.model).toEqual({ providerID: 'opencode-go', id: 'deepseek-v4.1-flash', variant: 'high' })
            expect(a.record(KEY)?.sessionId).toBe('ses_fake1')
          }
          expect(a.record(KEY)?.kind).toBe(c.kind)
        } finally {
          a.stop()
        }
      } finally {
        for (const spy of Object.values(s)) spy.mockRestore()
      }
    })
  }
})

describe('the flag check itself', () => {
  test('carries() finds flags with their values in order and rejects a wrong value, a missing flag and the wrong order', () => {
    const args = ['--approve', '--session-id', 'sess-1', '--model', 'a', '--thinking', 'high']
    expect(carries(args, ['--session-id', 'sess-1', '--model', 'a', '--thinking', 'high'])).toBe(true)
    expect(carries(args, ['--model', 'b'])).toBe(false)
    expect(carries(args, ['--effort', 'high'])).toBe(false)
    expect(carries(args, ['--thinking', 'high', '--model', 'a'])).toBe(false)
    expect(carries(['resume', 'u', '-m', 'x'], ['resume', 'u', '-m', 'x'])).toBe(true)
    expect(carries(['--standalone', '--session', 'x', '--auto'], ['--standalone', '--session', 'x', '--auto'])).toBe(true)
  })
})

describe('a priority that leaves a model or an effort at default puts no flag for it', () => {
  // a priority's primary says `default` for what its chain leaves open (the engine's explicit target), and what Normal sets
  // is never read: the restart of a move builds its spec from the target alone
  const OPEN = [
    { kind: 'claude', args: ['--resume', 'sess-1'], none: ['--model', '--effort'] },
    { kind: 'codex', args: ['resume', UUID], none: ['-m'] },
    { kind: 'pi', args: ['--session-id', 'sess-1'], none: ['--model', '--thinking'] },
    { kind: 'agy', args: ['--conversation', 'sess-1'], none: ['--model', '--effort'] },
  ]
  for (const o of OPEN) {
    test(`${o.kind}: model and effort at default: the session resumes, no model flag and no effort flag`, async () => {
      const s = spies()
      const c = CASES.find((x) => x.kind === o.kind)
      if (!c) throw new Error('a case of every CLI')
      try {
        chat(c)
        const a = new Agents()
        try {
          await a.refresh()
          await a.restart(specOf(o.kind, {}), async () => 'carry on')
          expect(started).toHaveLength(1)
          expect(carries(started[0].args, o.args)).toBe(true)
          for (const flag of o.none) expect(started[0].args).not.toContain(flag)
          // codex: the effort is a config override, and none is given either
          if (o.kind === 'codex') expect(started[0].args.some((x) => x.startsWith('model_reasoning_effort'))).toBe(false)
        } finally {
          a.stop()
        }
      } finally {
        for (const spy of Object.values(s)) spy.mockRestore()
      }
    })
  }

  test('opencode: no model, so nothing is switched in its session', async () => {
    const s = spies()
    const c = CASES[3]
    try {
      chat(c)
      const a = new Agents()
      try {
        await a.refresh()
        await a.restart(specOf('opencode', {}), async () => 'carry on')
        expect(switches()).toEqual([])
        expect(started[0].args).toContain('sess-1')
      } finally {
        a.stop()
      }
    } finally {
      for (const spy of Object.values(s)) spy.mockRestore()
    }
  })
})
