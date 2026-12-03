// Phase 1 tests for extra Claude Code accounts (CLI aliases via <shepherdr-home>/accounts.json).
// Covers all 5 harnesses (claude, codex, pi, opencode, agy) per AGENTS.md, using generic names only (claude-work, claude-team, claude-alt).
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { Agents, carryClaudeSession, HOOKS_DIR } from '../server/live/agents.ts'
import {
  accountEnv,
  accountIds,
  accountOf,
  accounts,
  allClaudeHomes,
  applyAccountEnv,
  baseKind,
  claudeConfigDirFor,
  claudeKindForLog,
  isClaude,
  onAccountsReload,
  reloadAccounts,
  setAccountsForTest,
  spawnAccountEnv,
} from '../server/live/cli-accounts.ts'
import { cleanFlags, cleanFlagsLine, flagKind, parseFlags } from '../server/live/flags.ts'
import { herdr } from '../server/live/herdr.ts'
import { effortFor, effortsOf, findModel, knowsModels, modelArg, modelsOf, rawOf, setModels } from '../server/live/models.ts'
import { ClaudeSessions, headless } from '../server/live/readers/background.ts'
import { ClaudeReader } from '../server/live/readers/claude.ts'
import { claudeLogPath, claudeProjectDir, claudeProjectDirs, findClaudeLog, findLog, logKind } from '../server/live/readers/find.ts'
import { CHAT_KINDS, chatKinds, chatProblem, readerFor } from '../server/live/readers/index.ts'
import { CHAT_CLIS, CLI_NAME, CLIS, defaultOf, KIND, kindOf, optionsOf, REVIEWERS, refuse, Settings, setForTask } from '../server/live/settings.ts'
import { trustWorktree } from '../server/live/trust.ts'
import { home } from '../server/store.ts'
import { repo, started, world } from './engine-world.ts'
import { tmp } from './tmp.ts'

const spies: { mockRestore: () => void }[] = []
const agentsMade: Agents[] = []

afterEach(() => {
  for (const a of agentsMade.splice(0)) a.stop()
  for (const s of spies.splice(0)) s.mockRestore()
  rmSync(join(home(), 'accounts.json'), { force: true })
  rmSync(join(home(), 'settings.json'), { force: true })
  setAccountsForTest(undefined)
  reloadAccounts()
})

function writeAccounts(data: unknown, dir = home()) {
  writeFileSync(join(dir, 'accounts.json'), typeof data === 'string' ? data : JSON.stringify(data))
}

describe('accounts.json parsing, validation, expansion and reloading', () => {
  test('missing and empty files return an empty list without warnings', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => undefined)
    spies.push(warn)
    const dir = tmp('cli-accounts-empty')
    expect(accounts(dir)).toEqual([])
    writeFileSync(join(dir, 'accounts.json'), '   \n')
    expect(accounts(dir)).toEqual([])
    expect(warn).not.toHaveBeenCalled()
  })

  test('valid claude-* ids expand ~, apply default or custom labels, and reject invalid entries cleanly', () => {
    const warned: string[] = []
    const warn = spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(' ')))
    spies.push(warn)

    const dir = tmp('cli-accounts-parse')
    const workDir = join(dir, 'work-cfg')
    const teamDir = join(dir, 'team-cfg')
    const tooLongId = `claude-${'a'.repeat(30)}`
    writeAccounts(
      {
        'claude-work': { base: 'claude', label: '  Work Account  ', configDir: workDir },
        'claude-team': { base: 'claude', configDir: teamDir },
        'claude-tilde': { base: 'claude', configDir: '~/alt-claude' },
        'claude-home': { base: 'claude', configDir: '~' },
        // Invalid IDs
        work: { base: 'claude', configDir: '/tmp/a' },
        'CLAUDE-UPPER': { base: 'claude', configDir: '/tmp/b' },
        claude: { base: 'claude', configDir: '/tmp/c' },
        'claude-code': { base: 'claude', configDir: '/tmp/d' },
        [tooLongId]: { base: 'claude', configDir: '/tmp/e' },
        // Non-object entry
        'claude-bad-entry': ['not-an-object'],
        // Unsupported bases (all other harnesses rejected cleanly)
        'claude-codex': { base: 'codex', configDir: '/tmp/codex' },
        'claude-pi': { base: 'pi', configDir: '/tmp/pi' },
        'claude-opencode': { base: 'opencode', configDir: '/tmp/opencode' },
        'claude-agy': { base: 'agy', configDir: '/tmp/agy' },
        // Missing/empty configDir
        'claude-nodir': { base: 'claude', configDir: '   ' },
        // Label collisions (built-in CLI names case-insensitive, and duplicate account labels)
        'claude-dup1': { base: 'claude', label: 'Claude Code', configDir: '/tmp/dup1' },
        'claude-dup2': { base: 'claude', label: 'codex', configDir: '/tmp/dup2' },
        'claude-dup3': { base: 'claude', label: 'Antigravity', configDir: '/tmp/dup3' },
        'claude-dup4': { base: 'claude', label: '  work account  ', configDir: '/tmp/dup4' },
      },
      dir,
    )

    const list = reloadAccounts(dir)
    expect(list).toEqual([
      { id: 'claude-work', base: 'claude', label: 'Work Account', configDir: resolve(workDir) },
      { id: 'claude-team', base: 'claude', label: 'Claude Code (team)', configDir: resolve(teamDir) },
      { id: 'claude-tilde', base: 'claude', label: 'Claude Code (tilde)', configDir: resolve(homedir(), 'alt-claude') },
      { id: 'claude-home', base: 'claude', label: 'Claude Code (home)', configDir: resolve(homedir()) },
    ])
    expect(warned.some((w) => w.includes('work'))).toBe(true)
    expect(warned.some((w) => w.includes('claude-code'))).toBe(true)
    expect(warned.some((w) => w.includes('claude-bad-entry'))).toBe(true)
    expect(warned.some((w) => w.includes('unsupported base "codex"'))).toBe(true)
    expect(warned.some((w) => w.includes('unsupported base "pi"'))).toBe(true)
    expect(warned.some((w) => w.includes('unsupported base "opencode"'))).toBe(true)
    expect(warned.some((w) => w.includes('unsupported base "agy"'))).toBe(true)
    expect(warned.some((w) => w.includes('configDir is required'))).toBe(true)
    expect(warned.some((w) => w.includes('claude-dup1') && w.includes('collides'))).toBe(true)
    expect(warned.some((w) => w.includes('claude-dup2') && w.includes('collides'))).toBe(true)
    expect(warned.some((w) => w.includes('claude-dup3') && w.includes('collides'))).toBe(true)
    expect(warned.some((w) => w.includes('claude-dup4') && w.includes('collides'))).toBe(true)
  })

  test('invalid JSON, non-object top-level JSON, and unreadable accounts.json warn without crashing', () => {
    const warned: string[] = []
    const warn = spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(' ')))
    spies.push(warn)

    const dir = tmp('cli-accounts-bad-json')
    writeFileSync(join(dir, 'accounts.json'), '{bad json')
    expect(accounts(dir)).toEqual([])
    expect(warned.at(-1)).toContain('ignoring invalid')

    writeAccounts(['not', 'an', 'object'], dir)
    expect(accounts(dir)).toEqual([])
    expect(warned.at(-1)).toContain('expected a JSON object')

    const dirReadErr = tmp('cli-accounts-isdir')
    mkdirSync(join(dirReadErr, 'accounts.json'))
    expect(accounts(dirReadErr)).toEqual([])
    expect(warned.at(-1)).toContain('could not read')
  })

  test('auto-reloads when accounts.json in active home changes after TTL, and supports reloadAccounts & onAccountsReload', () => {
    let now = 1_000_000
    const dateNow = spyOn(Date, 'now').mockImplementation(() => now)
    spies.push(dateNow)

    let calls = 0
    const off = onAccountsReload(() => calls++)
    try {
      const cfg = tmp('cli-accounts-reload-cfg')
      const cfg2 = tmp('cli-accounts-reload-cfg2')
      expect(accounts()).toEqual([])

      writeAccounts({ 'claude-work': { base: 'claude', configDir: cfg } })
      // Force distinct mtime so cache detects the write even inside the same millisecond
      const nextTime = new Date(Date.now() + 2000)
      utimesSync(join(home(), 'accounts.json'), nextTime, nextTime)

      // Within the 2s check TTL, accounts() returns cached list without statSync
      now += 500
      expect(accounts()).toEqual([])

      // Built-in kinds and non-claude-* strings short-circuit before accounts() even after TTL expires
      now += 2500
      const callsBefore = calls
      for (const k of ['claude', 'codex', 'pi', 'opencode', 'agy', '', 'other']) {
        expect(accountOf(k)).toBeUndefined()
      }
      expect(calls).toBe(callsBefore)

      // After TTL expires, accounts() detects the change and reloads
      expect(accounts()).toEqual([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: resolve(cfg) }])
      expect(calls).toBeGreaterThanOrEqual(1)

      // After TTL expires with no file change, stamp matches and checkedAt advances without notifying
      const callsUnchanged = calls
      now += 2500
      expect(accounts()).toEqual([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: resolve(cfg) }])
      expect(calls).toBe(callsUnchanged)

      // reloadAccounts() bypasses the throttle immediately
      writeAccounts({ 'claude-team': { base: 'claude', configDir: cfg2 } })
      const prev = calls
      expect(reloadAccounts(home())).toEqual([{ id: 'claude-team', base: 'claude', label: 'Claude Code (team)', configDir: resolve(cfg2) }])
      expect(calls).toBe(prev + 1)

      setAccountsForTest([{ id: 'claude-alt', base: 'claude', label: 'Alt', configDir: '/tmp/alt' }])
      expect(accountIds()).toEqual(['claude-alt'])
      setAccountsForTest(undefined)
      expect(accountIds()).toEqual(['claude-team'])
    } finally {
      off()
    }
  })
})

describe('pure helpers across all 5 harnesses', () => {
  test('baseKind, isClaude, accountEnv, applyAccountEnv, spawnAccountEnv, claudeConfigDirFor, allClaudeHomes, claudeKindForLog', () => {
    const workCfg = tmp('cfg-work')
    const teamCfg = join(workCfg, 'nested-team')
    const externalCfg = tmp('cfg-external')
    const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = externalCfg
    try {
      setAccountsForTest([
        { id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: workCfg },
        { id: 'claude-team', base: 'claude', label: 'Claude Code (team)', configDir: teamCfg },
      ])

      // baseKind and isClaude across all 5 harnesses + extra accounts
      expect(baseKind('claude-work')).toBe('claude')
      expect(baseKind('claude')).toBe('claude')
      expect(baseKind('codex')).toBe('codex')
      expect(baseKind('pi')).toBe('pi')
      expect(baseKind('opencode')).toBe('opencode')
      expect(baseKind('agy')).toBe('agy')

      expect(isClaude('claude-work')).toBe(true)
      expect(isClaude('claude')).toBe(true)
      expect(isClaude('codex')).toBe(false)
      expect(isClaude('pi')).toBe(false)
      expect(isClaude('opencode')).toBe(false)
      expect(isClaude('agy')).toBe(false)
      expect(isClaude(undefined)).toBe(false)

      expect(accountOf('CLAUDE-WORK')?.id).toBe('claude-work')
      expect(accountOf('')).toBeUndefined()
      expect(accountOf(undefined)).toBeUndefined()
      expect(baseKind('')).toBe('')
      expect(baseKind(undefined as unknown as string)).toBeUndefined()

      // accountEnv
      expect(accountEnv('claude-work')).toEqual({ CLAUDE_CONFIG_DIR: workCfg })
      for (const h of ['claude', 'codex', 'pi', 'opencode', 'agy']) {
        expect(accountEnv(h)).toEqual({})
      }

      // applyAccountEnv: sets for account, strips account dir on switch, preserves external dir
      const workEnv = applyAccountEnv({ FOO: '1' }, 'claude-work')
      expect(workEnv).toEqual({ FOO: '1', CLAUDE_CONFIG_DIR: workCfg })
      for (const target of ['claude', 'codex', 'pi', 'opencode', 'agy']) {
        expect(applyAccountEnv(workEnv, target)).toEqual({ FOO: '1' })
      }
      const preserved = applyAccountEnv({ CLAUDE_CONFIG_DIR: '/tmp/test-fixture-dir', BAR: '2' }, 'claude')
      expect(preserved).toEqual({ CLAUDE_CONFIG_DIR: '/tmp/test-fixture-dir', BAR: '2' })
      expect(applyAccountEnv(undefined, 'pi')).toEqual({})

      // spawnAccountEnv: deletes CLAUDE_SECURESTORAGE_CONFIG_DIR for accounts only
      const base = { PATH: '/bin', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/home/default/.claude' }
      const spawned = spawnAccountEnv(base, 'claude-work')
      expect(spawned).toEqual({ PATH: '/bin', CLAUDE_CONFIG_DIR: workCfg })
      expect('CLAUDE_SECURESTORAGE_CONFIG_DIR' in spawned).toBe(false)
      for (const h of ['claude', 'codex', 'pi', 'opencode', 'agy']) {
        expect(spawnAccountEnv(base, h)).toEqual(base)
      }

      // claudeConfigDirFor precedence: env > account > fallback > default
      expect(claudeConfigDirFor('claude-work', { CLAUDE_CONFIG_DIR: '/explicit' }, '/fallback')).toBe('/explicit')
      expect(claudeConfigDirFor('claude-work', {}, '/fallback')).toBe(workCfg)
      expect(claudeConfigDirFor('claude', {}, '/fallback')).toBe('/fallback')
      expect(claudeConfigDirFor('claude')).toBe(externalCfg)

      // allClaudeHomes deduplication
      expect(allClaudeHomes()).toEqual([externalCfg, workCfg, teamCfg])
      process.env.CLAUDE_CONFIG_DIR = workCfg
      expect(allClaudeHomes()).toEqual([workCfg, teamCfg])

      // claudeKindForLog: longest prefix wins, then default claude, else undefined
      process.env.CLAUDE_CONFIG_DIR = externalCfg
      expect(claudeKindForLog(join(teamCfg, 'projects', '-tmp-repo', 'a.jsonl'))).toBe('claude-team')
      expect(claudeKindForLog(join(workCfg, 'projects', '-tmp-repo', 'a.jsonl'))).toBe('claude-work')
      expect(claudeKindForLog(join(externalCfg, 'projects', '-tmp-repo', 'a.jsonl'))).toBe('claude')
      expect(claudeKindForLog('/tmp/other/a.jsonl')).toBeUndefined()
    } finally {
      if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir
    }
  })
})

describe('readers, log discovery, and background sessions', () => {
  test('ClaudeReader supports custom cli id while keeping default claude behavior', () => {
    expect(new ClaudeReader().cli).toBe('claude')
    expect(new ClaudeReader(false, 'claude-work').cli).toBe('claude-work')
  })

  test('find.ts resolves project dirs, log paths, findLog, and logKind for configured accounts', () => {
    const workCfg = tmp('find-work-cfg')
    const defaultCfg = tmp('find-default-cfg')
    const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = defaultCfg
    try {
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: workCfg }])
      const repoDir = tmp('find-repo')
      const acctProj = claudeProjectDir(repoDir, workCfg)
      expect(acctProj.startsWith(join(workCfg, 'projects'))).toBe(true)
      expect(claudeProjectDirs(repoDir, workCfg)).toEqual([acctProj])

      mkdirSync(acctProj, { recursive: true })
      const logFile = claudeLogPath(repoDir, 'sess-123', workCfg)
      expect(logFile).toBe(join(acctProj, 'sess-123.jsonl'))
      writeFileSync(logFile, '{"type":"user"}\n')

      expect(findClaudeLog(repoDir, 0, workCfg)).toBe(logFile)
      expect(findLog('claude-work', repoDir, 0)).toBe(logFile)
      expect(logKind(logFile)).toBe('claude-work')
      expect(logKind(join(defaultCfg, 'projects', 'x', 'a.jsonl'))).toBe('claude')
      expect(findLog('unknown-cli', repoDir, 0)).toBeUndefined()
    } finally {
      if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir
    }
  })

  test('readers/index.ts returns custom-cli ClaudeReader and exposes chatKinds & chatProblem', () => {
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: tmp('idx-work') }])
    expect(CHAT_KINDS).not.toContain('claude-work')
    expect(chatKinds()).toEqual([...CHAT_KINDS, 'claude-work'])
    expect(chatProblem('claude-work')).toBeUndefined()
    expect(chatProblem('codex')).toBeUndefined()
    expect(chatProblem('gemini')).toContain('claude-work')

    const workReader = readerFor('claude-work')
    expect(workReader?.cli).toBe('claude-work')
    expect(readerFor('claude')?.cli).toBe('claude')
    expect(readerFor('claude-code')?.cli).toBe('claude')
    expect(readerFor('codex')?.cli).toBe('codex')
    expect(readerFor('pi')?.cli).toBe('pi')
    expect(readerFor('opencode')?.cli).toBe('opencode')
    expect(readerFor('agy')?.cli).toBe('agy')
    expect(readerFor('claude-unknown')).toBeUndefined()
  })

  test('ClaudeSessions scans both default and account session dirs, and headless covers all 5 harnesses + accounts', () => {
    const defaultCfg = tmp('bg-default')
    const workCfg = tmp('bg-work')
    const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = defaultCfg
    try {
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: workCfg }])
      mkdirSync(join(defaultCfg, 'sessions'), { recursive: true })
      mkdirSync(join(workCfg, 'sessions'), { recursive: true })
      writeFileSync(join(workCfg, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'work-sess-1', cwd: '/tmp/work-wt', status: 'busy', updatedAt: Date.now() }))
      const sessions = new ClaudeSessions()
      expect(sessions.status('work-sess-1', '/tmp/work-wt', Date.now())).toBe('busy')

      expect(headless(['claude', '-p', 'hi'])).toBe(true)
      expect(headless(['claude-work', '-p', 'hi'])).toBe(true)
      expect(headless(['codex', 'exec', 'hi'])).toBe(true)
      expect(headless(['pi', '-p', 'hi'])).toBe(true)
      expect(headless(['opencode', 'run', 'hi'])).toBe(true)
      expect(headless(['agy', '-p', 'hi'])).toBe(true)
      expect(headless(['claude'])).toBe(false)
    } finally {
      if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir
    }
  })
})

describe('models.ts and flags.ts for configured Claude accounts', () => {
  test('modelsOf, findModel, modelArg, effortsOf, effortFor share Claude catalog for accounts while leaving others intact', () => {
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: tmp('models-work') }])
    setModels('claude-work', undefined)
    expect(rawOf('claude-work')).toEqual(rawOf('claude'))
    expect(modelsOf('claude-work')).toEqual(modelsOf('claude'))
    expect(knowsModels('claude-work')).toBe(true)
    expect(findModel('claude-work', 'opus')?.id).toBe(findModel('claude', 'opus')?.id)
    expect(modelArg('claude-work', 'sonnet')).toBe(modelArg('claude', 'sonnet'))
    expect(effortsOf('claude-work', 'opus')).toEqual(effortsOf('claude', 'opus'))
    expect(effortFor('claude-work', 'max', 'opus')).toBe('max')

    expect(findModel('codex', 'gpt-6-sol')?.id).toBe('gpt-6-sol')
    expect(modelsOf('pi')?.efforts).toContain('minimal')
    expect(modelsOf('opencode')?.models).toEqual([])
    expect(modelsOf('agy')?.models).toEqual([])
  })

  test('flagKind, parseFlags, cleanFlags, and cleanFlagsLine resolve via baseKind', () => {
    setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: tmp('flags-work') }])
    expect(flagKind('claude-work')).toBe('claude')
    expect(flagKind('codex')).toBe('codex')
    expect(flagKind('pi')).toBe('pi')
    expect(flagKind('opencode')).toBe('opencode')
    expect(flagKind('agy')).toBe('agy')
    expect(flagKind('unknown')).toBeUndefined()

    expect(parseFlags('claude-work', '--advisor opus --verbose')).toEqual(['--advisor=opus', '--verbose'])
    expect(() => parseFlags('claude-work', '--model opus')).toThrow('Shepherdr sets the model')
    expect(cleanFlagsLine('claude-work', '--advisor=opus --bad-flag')).toEqual(['--advisor=opus'])
    expect(cleanFlags('claude-work', ['--verbose', '--bad-flag'])).toEqual({ keep: ['--verbose'], dropped: ['--bad-flag'] })
  })
})

describe('settings.ts integration with Claude accounts', () => {
  test('CLIS, CHAT_CLIS, KIND, CLI_NAME, REVIEWERS stay synced and kindOf matches by id or label', () => {
    setAccountsForTest([
      { id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: tmp('set-work') },
      { id: 'claude-team', base: 'claude', label: 'Team Claude', configDir: tmp('set-team') },
    ])

    expect(CLIS.indexOf('Claude Code (work)')).toBe(CLIS.indexOf('Claude Code') + 1)
    expect(CLIS.indexOf('Team Claude')).toBe(CLIS.indexOf('Claude Code') + 2)
    expect(CHAT_CLIS.indexOf('Claude Code (work)')).toBe(CHAT_CLIS.indexOf('Claude Code') + 1)
    expect(REVIEWERS.indexOf('Claude Code (work)')).toBe(REVIEWERS.indexOf('Claude Code') + 1)
    expect(KIND['Claude Code (work)']).toBe('claude-work')
    expect(CLI_NAME['claude-work']).toBe('Claude Code (work)')

    expect(kindOf('claude-work')).toBe('claude-work')
    expect(kindOf('Claude Code (work)')).toBe('claude-work')
    expect(kindOf('team claude')).toBe('claude-team')
    expect(kindOf('codex')).toBe('codex')
    expect(kindOf('pi')).toBe('pi')
    expect(kindOf('opencode')).toBe('opencode')
    expect(kindOf('agy')).toBe('agy')
  })

  test('validates and stores agent, backup, reviewer, advisor, quota.<id>, and inherits tasks.claude_flags', () => {
    const workCfg = tmp('set-val-work')
    writeAccounts({ 'claude-work': { base: 'claude', label: 'Claude Code (work)', configDir: workCfg } })
    reloadAccounts()

    const s = new Settings()
    for (const key of [
      'task.agent',
      'coordinator.agent',
      'reviewer.agent',
      'advisor.agent',
      'task.fallback',
      'task.fallback5',
      'task.fallback10',
      'coordinator.fallback',
      'reviewer.fallback',
      'advisor.fallback',
    ]) {
      expect(s.set(key, 'claude-work', 'all')).toEqual({ ok: true })
      expect(s.get(key)).toBe('Claude Code (work)')
    }

    // Dynamic options & Quotas rows
    expect(optionsOf('task.agent')).toContain('Claude Code (work)')
    expect(optionsOf('reviewer.agent')).toContain('Claude Code (work)')
    expect(optionsOf('quota.claude-work')).toEqual(['on', 'off'])
    expect(defaultOf('quota.claude-work')).toBe('on')
    expect(s.get('quota.claude-work')).toBe('on')
    expect(s.set('quota.claude-work', 'off', 'all')).toEqual({ ok: true })
    expect(s.get('quota.claude-work')).toBe('off')
    expect(s.set('quota.claude-work', 'off', 'machine').ok).toBe(false)
    expect(refuse('quota.claude-work', 'maybe')).toContain('on · off')

    const sections = s.sections([], [], null, 'host', [], 'host')
    const quotasSec = sections.find((sec) => sec.name === 'Quotas' && sec.level === 'all')
    expect(quotasSec).toBeDefined()
    const quotaKeys = (quotasSec?.rows ?? []).map((r) => r.key)
    expect(quotaKeys.indexOf('quota.claude-work')).toBe(quotaKeys.indexOf('quota.claude') + 1)

    // Reloading Settings and adopt() preserve quota.claude-work
    const s2 = new Settings()
    expect(s2.get('quota.claude-work')).toBe('off')
    expect(s2.adopt({ 'quota.claude-work': 'on' })).toBe(true)
    expect(s2.get('quota.claude-work')).toBe('on')

    // tasks.claude_flags inheritance
    expect(s.set('tasks.claude_flags', '--advisor opus', 'all')).toEqual({ ok: true })
    expect(s.flags('claude-work')).toEqual(['--advisor=opus'])
    expect(s.harness('task')).toMatchObject({ kind: 'claude-work', flags: ['--advisor=opus'] })

    // setForTask accepts account id
    expect(setForTask('task.fallback=claude-work')).toEqual({ key: 'task.fallback', value: 'claude-work' })
  })
})

describe('trust.ts writes to account configDir without touching default', () => {
  test('writes .claude.json inside account configDir only, and leaves other harnesses alone', () => {
    const defaultCfg = tmp('trust-default')
    const workCfg = tmp('trust-work')
    const wt = tmp('trust-wt')
    const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = defaultCfg
    try {
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: workCfg }])
      writeFileSync(join(defaultCfg, '.claude.json'), '{"projects":{}}\n')

      trustWorktree(wt, 'claude-work')
      const workJson = JSON.parse(readFileSync(join(workCfg, '.claude.json'), 'utf8'))
      const defaultJson = JSON.parse(readFileSync(join(defaultCfg, '.claude.json'), 'utf8'))
      expect(workJson.projects[resolve(wt)]).toEqual({ hasTrustDialogAccepted: true })
      expect(defaultJson.projects).toEqual({})

      // pi, opencode, agy do not write .claude.json
      for (const h of ['pi', 'opencode', 'agy']) {
        trustWorktree(wt, h)
      }
      expect(readFileSync(join(defaultCfg, '.claude.json'), 'utf8')).toBe('{"projects":{}}\n')
    } finally {
      if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir
    }
  })
})

describe('agents.ts and engine.ts with Claude accounts across all 5 harnesses', () => {
  test('Agents.launch passes baseKind "claude" to herdr.start, sets CLAUDE_CONFIG_DIR, and strips it on switch back', async () => {
    const workCfg = tmp('agents-work-cfg')
    const defaultCfg = tmp('agents-default-cfg')
    const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = defaultCfg
    try {
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: workCfg }])
      const start = spyOn(herdr, 'start').mockResolvedValue(undefined as never)
      const processInfo = spyOn(herdr, 'processInfo').mockResolvedValue({ foreground_processes: [{ pid: 99999, argv: ['claude'] }] } as never)
      const timer = spyOn(globalThis, 'setTimeout').mockImplementation((() => 0) as never)
      spies.push(start, processInfo, timer)

      const a = new Agents()
      agentsMade.push(a)
      Object.assign(a, { refresh: async () => undefined, bindRoute: async () => undefined, queue: () => undefined })

      const cwd = tmp('agents-cwd')
      await a.ensure({
        key: 'ACC-1/Agent',
        name: 'shep-acc-1',
        kind: 'claude-work',
        cwd,
        workspace: 'w',
        access: 'full',
        contextFiles: 'project',
        env: { FOO: '1' },
        pane: async () => 'pane-1',
      })

      expect(start.mock.calls[0]?.[1]).toBe('claude')
      const rec = a.record('ACC-1/Agent')
      expect(rec).toBeDefined()
      if (!rec) return
      expect(rec.kind).toBe('claude-work')
      expect(rec.env).toEqual({ FOO: '1', CLAUDE_CONFIG_DIR: workCfg })
      expect(a.filesOf(rec)['--settings']).toBe(join(HOOKS_DIR, `${rec.name}.settings.json`))
      const settingsJson = JSON.parse(readFileSync(join(HOOKS_DIR, `${rec.name}.settings.json`), 'utf8'))
      expect(settingsJson.claudeMdExcludes).toContain(`${workCfg}/CLAUDE.md`)

      // Log discovery uses account configDir
      const projDir = claudeProjectDir(cwd, workCfg)
      mkdirSync(projDir, { recursive: true })
      const sessFile = join(projDir, `${rec.sessionId ?? ''}.jsonl`)
      writeFileSync(sessFile, '{"type":"user"}\n')
      a.discoverLog('ACC-1/Agent')
      expect(a.record('ACC-1/Agent')?.logs).toContain(sessFile)

      // carryClaudeSession copies into account configDir
      const newCwd = tmp('agents-cwd-new')
      const carried = carryClaudeSession(rec.sessionId ?? '', newCwd, workCfg)
      expect(carried).toBe(claudeLogPath(newCwd, rec.sessionId ?? '', workCfg))

      // Switching back to default claude or pi strips account CLAUDE_CONFIG_DIR
      await a.ensure({
        key: 'ACC-1/Agent',
        name: 'shep-acc-1',
        kind: 'claude',
        cwd,
        workspace: 'w',
        access: 'full',
        pane: async () => 'pane-2',
      })
      expect(start.mock.calls[1]?.[1]).toBe('claude')
      expect(a.record('ACC-1/Agent')?.env).toEqual({ FOO: '1' })

      await a.ensure({
        key: 'ACC-1/Agent',
        name: 'shep-acc-1',
        kind: 'pi',
        cwd,
        workspace: 'w',
        access: 'full',
        env: { FOO: '1', CLAUDE_CONFIG_DIR: workCfg },
        pane: async () => 'pane-3',
      })
      expect(start.mock.calls[2]?.[1]).toBe('pi')
      expect(a.record('ACC-1/Agent')?.env).toEqual({ FOO: '1' })
    } finally {
      if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir
    }
  })

  test('Engine.installed delegates via baseKind, and task launch sets account CLAUDE_CONFIG_DIR and hostRules across harnesses', async () => {
    const workCfg = tmp('eng-work-cfg')
    const binDir = tmp('eng-bin')
    const fakeClaude = join(binDir, 'claude')
    writeFileSync(fakeClaude, '#!/bin/sh\nexit 0\n')
    chmodSync(fakeClaude, 0o755)
    const prevPath = process.env.PATH
    process.env.PATH = `${binDir}:${prevPath ?? ''}`
    try {
      setAccountsForTest([{ id: 'claude-work', base: 'claude', label: 'Claude Code (work)', configDir: workCfg }])

      const rulesFile = join(tmp('eng-rules'), 'host-rules.md')
      writeFileSync(rulesFile, 'HOST-RULES-ACCOUNT-MARKER\n')

      const w = world()
      // Verify Engine.installed uses baseKind before overriding
      expect(w.engine.installed('claude-work')).toBe(true)
      expect(w.engine.installed('claude-nonexistent-binary-xyz')).toBe(false)

      w.engine.installed = () => true
      w.settings.set('task.agent', 'claude-work', { space: 'acc-space' })
      w.settings.set('tasks.contextFiles', 'worktree', { space: 'acc-space' })
      w.settings.set('tasks.hostRules', rulesFile, { space: 'acc-space' })

      const { t } = await started(w, repo(), 'acc-space')
      const launch = w.started.find((x) => x.key === `${t.id}/Agent`) as { kind: string; env?: Record<string, string>; system?: string }
      expect(launch.kind).toBe('claude-work')
      expect(launch.env?.CLAUDE_CONFIG_DIR).toBe(workCfg)
      expect(launch.system).toContain('HOST-RULES-ACCOUNT-MARKER')

      // Check all 5 harnesses via restart
      for (const kind of ['claude', 'codex', 'pi', 'opencode', 'agy']) {
        await w.engine.restart(t.id, { kind })
        const s = w.started.at(-1) as { kind: string; env?: Record<string, string>; system?: string }
        expect(s.kind).toBe(kind)
        expect(s.env?.CLAUDE_CONFIG_DIR).toBeUndefined()
        if (kind === 'claude' || kind === 'pi') expect(s.system).toContain('HOST-RULES-ACCOUNT-MARKER')
        else expect(s.system).not.toContain('HOST-RULES-ACCOUNT-MARKER')
      }
    } finally {
      process.env.PATH = prevPath
    }
  })
})
