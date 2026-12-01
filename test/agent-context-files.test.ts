// tasks.contextFiles = worktree keeps a task agent to its worktree's instruction files and its CLI's user-level ones, and
// project to its worktree's alone, on every CLI that can be kept to them: Claude Code gets claudeMdExcludes in the
// settings file Shepherdr passes (its user memory in the list only with project), pi gets --no-context-files and the
// files it keeps in its appended prompt (its agent directory's file only with worktree). Codex, Antigravity and OpenCode
// start exactly as they did at either level (Codex and Antigravity never read above a worktree, OpenCode has nothing to
// switch it off). herdr.start is spied: no CLI or pane is started here.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmp } from './tmp.ts'

process.env.SHEPHERDR_HOME = tmp('agent-context')
process.env.HERDR_SOCKET_PATH = join(process.env.SHEPHERDR_HOME, 'no-herdr.sock')

const { Agents } = await import('../server/live/agents.ts')
type AgentRecord = import('../server/live/agents.ts').AgentRecord
type Spec = import('../server/live/agents.ts').Spec
const { herdr } = await import('../server/live/herdr.ts')

const KINDS = ['claude', 'codex', 'pi', 'opencode', 'agy'] as const
const worktree = tmp('agent-context-wt')
const agentDir = tmp('agent-context-pi')
const cfgDir = tmp('agent-context-claude')
mkdirSync(worktree, { recursive: true })
writeFileSync(join(worktree, 'AGENTS.md'), 'Repository rule.\n')
writeFileSync(join(agentDir, 'AGENTS.md'), 'User-level pi rule.\n')

const made: InstanceType<typeof Agents>[] = []
const spies: { mockRestore: () => void }[] = []
afterEach(() => {
  for (const a of made.splice(0)) a.stop()
  for (const s of spies.splice(0)) s.mockRestore()
})

function agents() {
  const a = new Agents()
  made.push(a)
  Object.assign(a, { refresh: async () => undefined, bindRoute: async () => undefined, queue: () => undefined })
  return a
}

const SYSTEM = 'Task instructions from Shepherdr.'
const record = (kind: string, over: Partial<AgentRecord> = {}): AgentRecord => ({
  key: 'CTX-1/Agent',
  name: `shep-ctx-${kind}`,
  kind,
  cwd: worktree,
  workspace: 'w',
  access: 'full',
  system: SYSTEM,
  env: { PI_CODING_AGENT_DIR: agentDir, CLAUDE_CONFIG_DIR: cfgDir },
  logs: [],
  started: Date.now(),
  ...over,
})

const after = (args: string[], flag: string) => args[args.indexOf(flag) + 1]
const claudeSettings = (args: string[]) => JSON.parse(readFileSync(after(args, '--settings'), 'utf8')) as { hooks: object; claudeMdExcludes?: string[] }

describe('Claude Code kept to its worktree', () => {
  test('its settings file lists every instruction file above the worktree, and its instructions stay what they were', () => {
    const a = agents()
    const args = a.args(record('claude', { contextFiles: 'worktree' }), false)
    const settings = claudeSettings(args)
    const dirs = worktree.split('/').slice(0, -1)
    expect(settings.claudeMdExcludes).toContain(`${dirs.join('/')}/CLAUDE.md`)
    expect(settings.claudeMdExcludes).toContain(`${dirs.join('/')}/AGENTS.md`)
    expect(settings.claudeMdExcludes).toContain('/CLAUDE.md')
    // nothing of the worktree's own, and its hooks are still there
    expect((settings.claudeMdExcludes ?? []).some((p) => p.startsWith(`${worktree}/`))).toBe(false)
    expect(Object.keys(settings.hooks).length).toBeGreaterThan(0)
    expect(readFileSync(after(args, '--append-system-prompt-file'), 'utf8')).toBe(SYSTEM)
  })

  test('its own config folder, where its user memory lives, is never excluded, even when it is a folder’s .claude', () => {
    const a = agents()
    // the config folder as a .claude of a folder above the worktree
    const home = tmp('agent-context-home')
    const wt = join(home, 'wt', 'task')
    mkdirSync(wt, { recursive: true })
    const settings = claudeSettings(a.args(record('claude', { contextFiles: 'worktree', cwd: wt, env: { CLAUDE_CONFIG_DIR: join(home, '.claude') } }), false))
    expect(settings.claudeMdExcludes).not.toContain(`${home}/.claude/CLAUDE.md`)
    expect(settings.claudeMdExcludes).not.toContain(`${home}/.claude/rules/**`)
    expect(settings.claudeMdExcludes).toContain(`${home}/CLAUDE.md`)
  })

  test('by default, and with all, the settings file has no claudeMdExcludes', () => {
    const a = agents()
    for (const contextFiles of [undefined, 'all'] as const) expect(claudeSettings(a.args(record('claude', { contextFiles }), false)).claudeMdExcludes).toBeUndefined()
  })

  test('a resume gets the same list', () => {
    const a = agents()
    const r = record('claude', { contextFiles: 'worktree', sessionId: 'old' })
    expect(claudeSettings(a.args(r, true)).claudeMdExcludes).toEqual(claudeSettings(a.args(r, false)).claudeMdExcludes)
  })
})

describe('Claude Code kept to its project (no user-level instructions either)', () => {
  test('its settings file lists the folders above the worktree and its own user memory and rules, and its instructions stay what they were', () => {
    const a = agents()
    const args = a.args(record('claude', { contextFiles: 'project' }), false)
    const settings = claudeSettings(args)
    const dirs = worktree.split('/').slice(0, -1)
    expect(settings.claudeMdExcludes).toContain(`${dirs.join('/')}/CLAUDE.md`)
    expect(settings.claudeMdExcludes).toContain(`${cfgDir}/CLAUDE.md`)
    expect(settings.claudeMdExcludes).toContain(`${cfgDir}/rules/**`)
    expect((settings.claudeMdExcludes ?? []).some((p) => p.startsWith(`${worktree}/`))).toBe(false)
    expect(Object.keys(settings.hooks).length).toBeGreaterThan(0)
    expect(readFileSync(after(args, '--append-system-prompt-file'), 'utf8')).toBe(SYSTEM)
  })

  test('worktree lists everything project does except the user memory and its rules', () => {
    const a = agents()
    const wt = claudeSettings(a.args(record('claude', { contextFiles: 'worktree' }), false)).claudeMdExcludes ?? []
    const project = claudeSettings(a.args(record('claude', { contextFiles: 'project' }), false)).claudeMdExcludes ?? []
    expect(project.filter((p) => !wt.includes(p)).sort()).toEqual([`${cfgDir}/CLAUDE.md`, `${cfgDir}/rules/**`])
    expect(wt.every((p) => project.includes(p))).toBe(true)
  })

  test('the config folder as a folder’s .claude: its memory is listed too, where worktree skips it', () => {
    const a = agents()
    const home = tmp('agent-context-home-project')
    const wt = join(home, 'wt', 'task')
    mkdirSync(wt, { recursive: true })
    const env = { CLAUDE_CONFIG_DIR: join(home, '.claude') }
    const project = claudeSettings(a.args(record('claude', { contextFiles: 'project', cwd: wt, env }), false))
    expect(project.claudeMdExcludes).toContain(`${home}/.claude/CLAUDE.md`)
    expect(project.claudeMdExcludes).toContain(`${home}/.claude/rules/**`)
    expect(project.claudeMdExcludes).toContain(`${home}/CLAUDE.md`)
    const worktreeLevel = claudeSettings(a.args(record('claude', { contextFiles: 'worktree', cwd: wt, env }), false))
    expect(worktreeLevel.claudeMdExcludes).not.toContain(`${home}/.claude/CLAUDE.md`)
  })

  test('without CLAUDE_CONFIG_DIR it is .claude in the home folder that is listed', () => {
    const a = agents()
    const saved = process.env.CLAUDE_CONFIG_DIR
    delete process.env.CLAUDE_CONFIG_DIR
    try {
      const settings = claudeSettings(a.args(record('claude', { contextFiles: 'project', env: {} }), false))
      expect((settings.claudeMdExcludes ?? []).some((p) => p.endsWith('/.claude/CLAUDE.md'))).toBe(true)
      expect((settings.claudeMdExcludes ?? []).some((p) => p.endsWith('/.claude/rules/**'))).toBe(true)
    } finally {
      if (saved !== undefined) process.env.CLAUDE_CONFIG_DIR = saved
    }
  })

  test('a resume gets the same list', () => {
    const a = agents()
    const r = record('claude', { contextFiles: 'project', sessionId: 'old' })
    expect(claudeSettings(a.args(r, true)).claudeMdExcludes).toEqual(claudeSettings(a.args(r, false)).claudeMdExcludes)
  })
})

describe('pi kept to its worktree', () => {
  test('--no-context-files, and the files it keeps after Shepherdr’s instructions in its appended prompt', () => {
    const a = agents()
    const args = a.args(record('pi', { contextFiles: 'worktree' }), false)
    expect(args).toContain('--no-context-files')
    const prompt = readFileSync(after(args, '--append-system-prompt'), 'utf8')
    expect(prompt).toStartWith(`${SYSTEM}\n\n# Project context`)
    expect(prompt).toContain(`## ${join(agentDir, 'AGENTS.md')}\n\nUser-level pi rule.`)
    expect(prompt).toContain(`## ${join(worktree, 'AGENTS.md')}\n\nRepository rule.`)
    // the agent directory's file comes first, as pi lists it
    expect(prompt.indexOf('User-level pi rule.')).toBeLessThan(prompt.indexOf('Repository rule.'))
  })

  test('with no instruction file in either place, nothing is added to its instructions', () => {
    const a = agents()
    const bare = tmp('agent-context-bare')
    const args = a.args(record('pi', { contextFiles: 'worktree', cwd: bare, env: { PI_CODING_AGENT_DIR: bare } }), false)
    expect(args).toContain('--no-context-files')
    expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toBe(SYSTEM)
  })

  test('by default, and with all, pi starts as it did: no flag, its instructions alone', () => {
    const a = agents()
    for (const contextFiles of [undefined, 'all'] as const) {
      const args = a.args(record('pi', { contextFiles }), false)
      expect(args).not.toContain('--no-context-files')
      expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toBe(SYSTEM)
    }
  })

  test('the human’s own --no-context-files is not passed twice, and nothing is put back after it', () => {
    const a = agents()
    for (const flag of ['--no-context-files', '-nc']) {
      const args = a.args(record('pi', { contextFiles: 'worktree', flags: [flag] }), false)
      expect(args.filter((x) => x === '--no-context-files' || x === '-nc')).toHaveLength(1)
      expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toBe(SYSTEM)
    }
  })

  test('a resume gets the same flag and files', () => {
    const a = agents()
    const r = record('pi', { contextFiles: 'worktree', sessionId: 'old' })
    const resumed = a.args(r, true)
    expect(resumed).toContain('--no-context-files')
    expect(readFileSync(after(resumed, '--append-system-prompt'), 'utf8')).toContain('Repository rule.')
  })

  test('a pi that has no instructions of Shepherdr’s still gets the files it keeps, and a run on others’ files is told apart', () => {
    const a = agents()
    const r = record('pi', { contextFiles: 'worktree', system: undefined })
    const args = a.args(r, false)
    expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toStartWith('# Project context')
    // wrong() compares what runs with the files Shepherdr starts it with now: the prompt file is one of them
    expect(a.filesOf(r)).toEqual({ '--append-system-prompt': after(args, '--append-system-prompt') })
    expect(a.filesOf(record('pi', { system: undefined }))).toEqual({})
  })
})

describe('pi kept to its project (no user-level instructions either)', () => {
  test('--no-context-files, and only the worktree’s own file in its appended prompt: pi’s agent-directory file is left out', () => {
    const a = agents()
    const args = a.args(record('pi', { contextFiles: 'project' }), false)
    expect(args).toContain('--no-context-files')
    const prompt = readFileSync(after(args, '--append-system-prompt'), 'utf8')
    expect(prompt).toStartWith(`${SYSTEM}\n\n# Project context`)
    expect(prompt).toContain(`## ${join(worktree, 'AGENTS.md')}\n\nRepository rule.`)
    expect(prompt).not.toContain('User-level pi rule.')
    expect(prompt).not.toContain(agentDir)
    expect(prompt).toContain("pi's own user-level one are left out on purpose")
    // worktree, on the same record otherwise, still carries it
    expect(readFileSync(after(a.args(record('pi', { contextFiles: 'worktree' }), false), '--append-system-prompt'), 'utf8')).toContain('User-level pi rule.')
  })

  test('with no instruction file in the worktree, nothing is added to its instructions, even where the agent directory has one', () => {
    const a = agents()
    const bare = tmp('agent-context-bare-project')
    const args = a.args(record('pi', { contextFiles: 'project', cwd: bare }), false)
    expect(args).toContain('--no-context-files')
    expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toBe(SYSTEM)
  })

  test('the human’s own --no-context-files is not passed twice, and a resume gets the same flag and file', () => {
    const a = agents()
    for (const flag of ['--no-context-files', '-nc']) {
      const args = a.args(record('pi', { contextFiles: 'project', flags: [flag] }), false)
      expect(args.filter((x) => x === '--no-context-files' || x === '-nc')).toHaveLength(1)
      expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toBe(SYSTEM)
    }
    const resumed = a.args(record('pi', { contextFiles: 'project', sessionId: 'old' }), true)
    expect(resumed).toContain('--no-context-files')
    expect(readFileSync(after(resumed, '--append-system-prompt'), 'utf8')).toContain('Repository rule.')
  })

  test('a pi with no instructions of Shepherdr’s still gets its worktree’s file, and a run on others’ files is told apart', () => {
    const a = agents()
    const r = record('pi', { contextFiles: 'project', system: undefined })
    const args = a.args(r, false)
    expect(readFileSync(after(args, '--append-system-prompt'), 'utf8')).toStartWith('# Project context')
    expect(a.filesOf(r)).toEqual({ '--append-system-prompt': after(args, '--append-system-prompt') })
  })
})

describe('the CLIs that read nothing above a worktree, or cannot be told not to, start as they did', () => {
  test('Codex, Antigravity and OpenCode: the same argv under worktree and project as under all', () => {
    const a = agents()
    for (const kind of ['codex', 'agy', 'opencode'] as const) {
      const all = a.args(record(kind, { contextFiles: 'all', sessionId: 's' }), true)
      for (const level of ['worktree', 'project'] as const) {
        const narrower = a.args(record(kind, { contextFiles: level, sessionId: 's' }), true)
        expect(narrower).toEqual(all)
        expect(narrower.some((x) => x === '--no-context-files' || x.includes('claudeMdExcludes'))).toBe(false)
      }
    }
  })

  test('their files by flag are none either', () => {
    const a = agents()
    for (const kind of ['codex', 'agy', 'opencode'] as const) for (const level of ['worktree', 'project'] as const) expect(a.filesOf(record(kind, { contextFiles: level }))).toEqual({})
  })
})

describe('only a task’s agent is kept to its worktree', () => {
  test('a coordinator (a chat key with no slash) is unaffected, on every CLI', () => {
    const a = agents()
    for (const kind of KINDS) {
      const plain = record(kind, { key: 'p:host:space', name: `shep-coord-${kind}`, sessionId: 's' })
      for (const level of ['worktree', 'project'] as const) {
        const coordinator = record(kind, { key: 'p:host:space', name: `shep-coord-${kind}`, contextFiles: level, sessionId: 's' })
        expect(a.args(coordinator, true)).toEqual(a.args(plain, true))
        if (kind === 'claude') expect(claudeSettings(a.args(coordinator, true)).claudeMdExcludes).toBeUndefined()
        if (kind === 'pi') expect(readFileSync(after(a.args(coordinator, true), '--append-system-prompt'), 'utf8')).toBe(SYSTEM)
      }
    }
  })
})

describe('the setting reaches the record, and stays through a relaunch', () => {
  test('a launch keeps contextFiles on the record, a relaunch without one keeps it, and one that says all replaces it', async () => {
    const start = spyOn(herdr, 'start').mockResolvedValue(undefined as never)
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation((() => 0) as never)
    spies.push(start, timer)
    const a = agents()
    const spec = (over: Partial<Spec> = {}): Spec => ({ ...record('pi'), first: 'go', pane: async () => 'pane', ...over }) as Spec
    await a.ensure(spec({ contextFiles: 'worktree' }))
    expect(a.record('CTX-1/Agent')?.contextFiles).toBe('worktree')
    expect(start.mock.calls.at(-1)?.join(' ')).toContain('--no-context-files')
    await a.finish('CTX-1/Agent')
    const { contextFiles: _gone, ...bare } = spec()
    await a.ensure(bare as Spec)
    expect(a.record('CTX-1/Agent')?.contextFiles).toBe('worktree')
    await a.finish('CTX-1/Agent')
    await a.ensure(spec({ contextFiles: 'all' }))
    expect(a.record('CTX-1/Agent')?.contextFiles).toBe('all')
    expect(start.mock.calls.at(-1)?.join(' ')).not.toContain('--no-context-files')
  })

  test('a launch at the project level keeps it on the record and starts pi with the flag; a restart that says worktree replaces it', async () => {
    const start = spyOn(herdr, 'start').mockResolvedValue(undefined as never)
    const timer = spyOn(globalThis, 'setTimeout').mockImplementation((() => 0) as never)
    spies.push(start, timer)
    const a = agents()
    const spec = (over: Partial<Spec> = {}): Spec => ({ ...record('pi'), first: 'go', pane: async () => 'pane', ...over }) as Spec
    await a.ensure(spec({ contextFiles: 'project' }))
    expect(a.record('CTX-1/Agent')?.contextFiles).toBe('project')
    expect(start.mock.calls.at(-1)?.join(' ')).toContain('--no-context-files')
    await a.finish('CTX-1/Agent')
    // a relaunch that does not say keeps what the record has
    const { contextFiles: _gone, ...bare } = spec()
    await a.ensure(bare as Spec)
    expect(a.record('CTX-1/Agent')?.contextFiles).toBe('project')
    await a.finish('CTX-1/Agent')
    await a.ensure(spec({ contextFiles: 'worktree' }))
    expect(a.record('CTX-1/Agent')?.contextFiles).toBe('worktree')
  })
})
