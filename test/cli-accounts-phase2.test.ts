// Phase 2 tests for extra Claude Code accounts across shared helpers, quotas, plan-limits, usage, summary,
// return probes, advisor, reviews, activity, live-switch, chats, streaming, steps, CLI commands, and LiveSource.
// Covers all 5 harnesses (claude, codex, pi, opencode, agy) using generic names only (claude-work, claude-team).
import { afterAll, afterEach, describe, expect, spyOn, test } from 'bun:test'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { headlessJob, JobLogs } from '../server/live/activity.ts'
import { adviceArgs, canAdvise, runAdvisor } from '../server/live/advisor.ts'
import { Agents } from '../server/live/agents.ts'
import { Chats } from '../server/live/chats.ts'
import { reloadAccounts, setAccountsForTest } from '../server/live/cli-accounts.ts'
import { EvalLedger } from '../server/live/eval-ledger.ts'
import { CLAUDE_SETTINGS, liveOK, type SwitchIO, switchLive } from '../server/live/live-switch.ts'
import { harnessName, modelsSummary, providerName, providerWords } from '../server/live/models-summary.ts'
import { placeId } from '../server/live/places.ts'
import { type Host, readClaude } from '../server/live/plan-limits.ts'
import { reviewerPaneArgs, reviewerWords, reviewRunLine, settingsLines } from '../server/live/prompts.ts'
import { Quotas } from '../server/live/quotas.ts'
import { claudeProjectDir } from '../server/live/readers/find.ts'
import { commandSay } from '../server/live/readers/steps.ts'
import { canProbe, oneShot, probeHarness } from '../server/live/return.ts'
import { type PaneHerdr, readFindings, runReviewInPane } from '../server/live/review-pane.ts'
import { fitCaps, Settings } from '../server/live/settings.ts'
import { LiveSource } from '../server/live/source.ts'
import { replyOnScreen } from '../server/live/streaming.ts'
import { UsageFeed } from '../server/live/usage-feed.ts'
import { HOUR, harnessOf, modelKey, providerPart, rekey, UsageLedger } from '../server/live/usage-ledger.ts'
import { home } from '../server/store.ts'
import { harnessGroups, isSingleAccount } from '../shared/harness.ts'
import { isHarnessPattern, toHarnessPatterns } from '../shared/model-caps.ts'
import { tmp } from './tmp.ts'

const spies: { mockRestore: () => void }[] = []
const sources: LiveSource[] = []

afterEach(() => {
  for (const s of spies.splice(0)) s.mockRestore()
  rmSync(join(home(), 'accounts.json'), { force: true })
  rmSync(join(home(), 'settings.json'), { force: true })
  setAccountsForTest(undefined)
  reloadAccounts()
})

afterAll(() => {
  for (const src of sources) src.stop()
})

const WORK_DIR = tmp('phase2-work-cfg')
const TEAM_DIR = tmp('phase2-team-cfg')
const WORK_ACC = { id: 'claude-work', base: 'claude' as const, label: 'Claude Code (work)', configDir: WORK_DIR }
const TEAM_ACC = { id: 'claude-team', base: 'claude' as const, label: 'Claude Code (team)', configDir: TEAM_DIR }

describe('shared/harness.ts and shared/model-caps.ts', () => {
  test('isSingleAccount and harnessGroups order claude-* right after claude before codex', () => {
    expect(isSingleAccount('claude')).toBe(true)
    expect(isSingleAccount('claude-work')).toBe(true)
    expect(isSingleAccount('codex')).toBe(true)
    expect(isSingleAccount('agy')).toBe(true)
    expect(isSingleAccount('pi')).toBe(false)
    expect(isSingleAccount('opencode')).toBe(false)

    const groups = harnessGroups([
      { harness: 'agy', harnessName: 'Antigravity', id: 'agy' },
      { harness: 'claude-work', harnessName: 'Claude Code (work)', id: 'claude-work' },
      { harness: 'pi', harnessName: 'pi', id: 'pi.spark' },
      { harness: 'codex', harnessName: 'Codex', id: 'codex' },
      { harness: 'claude-alpha', harnessName: 'Claude Code (alpha)', id: 'claude-alpha' },
      { harness: 'opencode', harnessName: 'OpenCode', id: 'opencode.opencode' },
      { harness: 'claude', harnessName: 'Claude Code', id: 'claude' },
      { harness: 'custom', harnessName: 'Custom', id: 'custom' },
    ])
    expect(groups.map((g) => g.harness)).toEqual(['claude', 'claude-alpha', 'claude-work', 'codex', 'pi', 'opencode', 'agy', 'custom'])
    expect(groups.find((g) => g.harness === 'claude-work')?.single).toBe(true)
    expect(groups.find((g) => g.harness === 'claude-alpha')?.single).toBe(true)
    expect(groups.find((g) => g.harness === 'pi')?.single).toBe(false)
    expect(groups.find((g) => g.harness === 'opencode')?.single).toBe(false)
  })

  test('isHarnessPattern keeps claude-* provider and model caps out of pi.*', () => {
    expect(isHarnessPattern('claude-work')).toBe(true)
    expect(isHarnessPattern('claude-work/claude-opus-5-5')).toBe(true)
    expect(isHarnessPattern('claude')).toBe(true)
    expect(isHarnessPattern('codex')).toBe(true)
    expect(isHarnessPattern('pi.spark')).toBe(true)
    expect(isHarnessPattern('agy')).toBe(true)
    expect(isHarnessPattern('spark')).toBe(false)

    const converted = toHarnessPatterns([
      { pattern: 'claude-work', max: 2 },
      { pattern: 'claude-work/claude-opus-5-5', max: 1 },
      { pattern: 'spark', max: 4 },
    ])
    expect(converted).toEqual([
      { pattern: 'claude-work', max: 2 },
      { pattern: 'claude-work/claude-opus-5-5', max: 1 },
      { pattern: 'pi.spark', max: 4 },
    ])
    expect(fitCaps('claude-work=2, claude-work/claude-opus-5-5=3').text).toBe('claude-work=2, claude-work/claude-opus-5-5=2')
  })
})

describe('usage-ledger.ts and usage-feed.ts', () => {
  test('rekey, modelKey, harnessOf, providerPart, and UsageFeed attribute claude-work logs to claude-work/<model>', () => {
    const defaultCfg = tmp('feed-default-cfg')
    const prevClaudeDir = process.env.CLAUDE_CONFIG_DIR
    process.env.CLAUDE_CONFIG_DIR = defaultCfg
    try {
      setAccountsForTest([WORK_ACC])

      expect(modelKey('claude-work', 'claude-opus-5-5')).toBe('claude-work/claude-opus-5-5')
      expect(rekey('claude-work/claude-opus-5-5', 'claude-work')).toBe('claude-work/claude-opus-5-5')
      expect(harnessOf('claude-work')).toBe('claude-work')
      expect(providerPart('claude-work')).toBe('claude-work')

      const cwd = tmp('feed-repo')
      const workProj = claudeProjectDir(cwd, WORK_DIR)
      const defProj = claudeProjectDir(cwd, defaultCfg)
      mkdirSync(workProj, { recursive: true })
      mkdirSync(defProj, { recursive: true })
      const workLog = join(workProj, 'sess-work.jsonl')
      const defLog = join(defProj, 'sess-def.jsonl')
      const ts = new Date().toISOString()
      const line = (id: string, model: string, tokens: number) =>
        JSON.stringify({
          type: 'assistant',
          uuid: `u-${id}`,
          timestamp: ts,
          message: { id, role: 'assistant', model, content: [{ type: 'text', text: 'Done.' }], usage: { input_tokens: tokens, output_tokens: 10 } },
        })
      writeFileSync(workLog, `${line('msg-w1', 'claude-opus-5-5', 100)}\n`)
      writeFileSync(defLog, `${line('msg-d1', 'claude-opus-5-5', 200)}\n`)

      const ledger = new UsageLedger(tmp('feed-ledger'), true)
      const evalLedger = new EvalLedger(tmp('feed-eval'), true)
      const records = {
        'ACC-1/Agent': { name: 'a1', kind: 'claude-work', cwd, workspace: 'w', logs: [workLog], started: Date.now() - 1000, status: 'idle' },
        'ACC-2/Agent': { name: 'a2', kind: 'claude', cwd, workspace: 'w', logs: [defLog], started: Date.now() - 1000, status: 'idle' },
      }
      const feed = new UsageFeed(ledger, () => records as never, evalLedger)
      expect(feed.pass(Date.now())).toBe(false)

      const byKey = ledger.byKey(Date.now() - HOUR)
      expect(byKey.get('claude-work/claude-opus-5-5')).toEqual({ tokens: 110, calls: 1 })
      expect(byKey.get('claude/claude-opus-5-5')).toEqual({ tokens: 210, calls: 1 })

      // Run-out on claude-work does not mark default claude out
      ledger.runOut({ at: Date.now(), key: 'claude-work/claude-opus-5-5', chat: 'ACC-1/Agent', role: 'task', reason: 'Out of allowance', words: 'hit limit' })
      expect(ledger.outOf('claude-work', Date.now()).out).toBe(true)
      expect(ledger.outOf('claude', Date.now()).out).toBe(false)
    } finally {
      if (prevClaudeDir === undefined) delete process.env.CLAUDE_CONFIG_DIR
      else process.env.CLAUDE_CONFIG_DIR = prevClaudeDir
    }
  })
})

describe('plan-limits.ts and quotas.ts', () => {
  const NOW = Date.UTC(2026, 11, 2, 12, 0, 0)

  test('readClaude uses opts.configDir and opts.label, and clears CLAUDE_SECURESTORAGE_CONFIG_DIR', async () => {
    const seenEnv: Record<string, string | undefined>[] = []
    const host: Host = {
      home: '/home/default-user',
      env: { CLAUDE_CONFIG_DIR: '/home/default-user/.claude', CLAUDE_SECURESTORAGE_CONFIG_DIR: '/home/default-user/.claude' },
      which: (name) => `/usr/bin/${name}`,
      exists: (path) => path === WORK_DIR,
      read: () => JSON.stringify({ claudeAiOauth: { expiresAt: NOW + 5 * HOUR } }),
      async run(_argv, options) {
        seenEnv.push(options.env)
        return {
          stdout: JSON.stringify({ result: 'Current session: 25% used · resets 3pm (UTC)\nCurrent week (all models): 10% used · resets Dec 5, 10:00am (UTC)' }),
          timedOut: false,
        }
      },
    }

    const res = await readClaude(() => NOW, host, { configDir: WORK_DIR, label: 'Claude Code (work)' })
    expect('figure' in res).toBe(true)
    if ('figure' in res) {
      expect(res.figure.source).toBe("from Claude Code (work)'s /usage")
      expect(res.figure.windows[0]?.usedPct).toBe(25)
    }
    expect(seenEnv[0]?.CLAUDE_CONFIG_DIR).toBe(WORK_DIR)
    expect(seenEnv[0]?.CLAUDE_SECURESTORAGE_CONFIG_DIR).toBeUndefined()

    // Missing dir, timed out, and signed out use custom label
    const missing = await readClaude(() => NOW, { ...host, exists: () => false }, { configDir: WORK_DIR, label: 'Claude Code (work)' })
    expect(missing).toEqual({ hint: 'Not signed in to Claude Code (work) on this machine.' })
    const timedOut = await readClaude(() => NOW, { ...host, run: async () => ({ stdout: '', timedOut: true }) }, { configDir: WORK_DIR, label: 'Claude Code (work)' })
    expect(timedOut).toEqual({ reason: 'Claude Code (work) took longer than a minute to answer.' })
    const signedOut = await readClaude(
      () => NOW,
      { ...host, run: async () => ({ stdout: JSON.stringify({ result: 'Not logged in' }), timedOut: false }) },
      { configDir: WORK_DIR, label: 'Claude Code (work)' },
    )
    expect(signedOut).toEqual({ reason: 'Claude Code (work) is not signed in.' })
  })

  test('Quotas runs dynamic Claude account readers in tick, refresh, status, summary, and alerts', async () => {
    setAccountsForTest([WORK_ACC])
    const usage = new UsageLedger(tmp('quotas-p2'), true)
    const switches: Record<string, boolean> = { 'quota.claude': true, 'quota.claude-work': true, 'quota.commandcode': false, 'quota.opencodeGo': false }
    const alerted: { provider: string; title: string; body: string }[] = []
    let emits = 0
    const q = new Quotas({
      usage,
      readers: {
        claude: async () => ({ figure: { windows: [{ name: '5 h', usedPct: 30 }], source: "from Claude Code's /usage", at: NOW } }),
        'pi.commandcode': async () => ({ hint: 'no key' }),
      },
      extraReaders: () => ({
        'claude-work': {
          switchKey: 'quota.claude-work',
          read: async () => ({ figure: { windows: [{ name: '5 h', usedPct: 85, resetAt: NOW + 2 * HOUR }], source: "from Claude Code (work)'s /usage", at: NOW } }),
        },
      }),
      on: (k) => switches[k] !== false,
      alertAt: () => 80,
      alert: (provider, _w, title, body) => void alerted.push({ provider, title, body }),
      emit: () => void emits++,
      main: true,
    })

    await q.tick(NOW)
    expect(usage.quota('claude')?.windows[0]?.usedPct).toBe(30)
    expect(usage.quota('claude-work')?.windows[0]?.usedPct).toBe(85)
    expect(q.status('claude-work')).toMatchObject({ on: true, tried: NOW })
    expect(q.summary(NOW).reads['claude-work']).toMatchObject({ on: true, tried: NOW })
    expect(alerted).toEqual([
      {
        provider: 'claude-work',
        title: 'Claude Code (work) is at 85%',
        body: expect.stringContaining('5 h window: 15% left'),
      },
    ])
    expect(emits).toBeGreaterThanOrEqual(2)

    expect(q.refresh(NOW + 30_000).ok).toBe(false)
    const ref = q.refresh(NOW + 61_000)
    expect(ref).toEqual({ ok: true, started: ['claude', 'claude-work'] })
    await q.settled()
  })
})

describe('models-summary.ts', () => {
  test('harnessName, providerName, providerWords, and modelsSummary include claude-work alongside all 5 harnesses', () => {
    setAccountsForTest([WORK_ACC])
    expect(harnessName('claude-work')).toBe('Claude Code (work)')
    expect(providerName('claude-work')).toBe('Claude Code (work)')
    expect(providerWords('claude-work')).toBe('Claude Code (work)')
    expect(harnessName('claude')).toBe('Claude Code')
    expect(harnessName('codex')).toBe('Codex')
    expect(harnessName('pi')).toBe('pi')
    expect(harnessName('opencode')).toBe('OpenCode')
    expect(harnessName('agy')).toBe('Antigravity')

    const s = new Settings()
    s.set('task.agent', 'claude-work', { space: 'sp' })
    const summary = modelsSummary({
      now: Date.now(),
      settings: s,
      host: 'h',
      spaces: [{ key: 'sp', name: 'sp' }],
      rows: [],
      usage: new UsageLedger(tmp('sum-usage'), true),
      agents: [],
      tasks: [],
      watch: [],
    })
    const workRow = summary.providers.find((p) => p.provider === 'claude-work')
    expect(workRow).toBeDefined()
    expect(workRow?.name).toBe('Claude Code (work)')
    expect(workRow?.harness).toBe('claude-work')
    expect(workRow?.harnessName).toBe('Claude Code (work)')
    expect(workRow?.configured.primary).toBeGreaterThanOrEqual(1)
    expect(workRow?.models.some((m) => m.key.startsWith('claude-work/'))).toBe(true)
  })
})

describe('return.ts and advisor.ts across all 5 harnesses + claude-*', () => {
  test('oneShot/canProbe and adviceArgs/canAdvise support claude-work and all 5 harnesses', () => {
    setAccountsForTest([WORK_ACC])
    for (const k of ['claude', 'claude-work', 'codex', 'pi', 'opencode', 'agy']) {
      expect(canProbe(k)).toBe(true)
      expect(canAdvise(k)).toBe(true)
      expect(oneShot({ kind: k })?.[0]).toBe(k === 'claude-work' ? 'claude' : k)
      expect(adviceArgs({ kind: k }, 'question?')?.cmd[0]).toBe(k === 'claude-work' ? 'claude' : k)
    }
    expect(canProbe('unknown-cli')).toBe(false)
    expect(canAdvise('unknown-cli')).toBe(false)
  })

  test('probeHarness and runAdvisor spawn claude with CLAUDE_CONFIG_DIR and without CLAUDE_SECURESTORAGE_CONFIG_DIR', async () => {
    const binDir = tmp('spawn-bin')
    const outFile = join(tmp('spawn-out'), 'env.txt')
    const fakeClaude = join(binDir, 'claude')
    writeFileSync(
      fakeClaude,
      `#!/bin/sh\necho "DIR=\${CLAUDE_CONFIG_DIR:-UNSET} SEC=\${CLAUDE_SECURESTORAGE_CONFIG_DIR:-UNSET}" >> ${JSON.stringify(outFile)}\necho '{"decide":"advisor","reply":"ok","why":"ok","sure":true}'\n`,
    )
    chmodSync(fakeClaude, 0o755)
    const prevPath = process.env.PATH
    const prevSec = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR
    process.env.PATH = `${binDir}:${prevPath ?? ''}`
    process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = '/tmp/parent-secure-dir'
    try {
      setAccountsForTest([WORK_ACC])
      const probe = await probeHarness({ kind: 'claude-work' }, 5000)
      expect(probe.ok).toBe(true)
      const adv = await runAdvisor({ kind: 'claude-work' }, 'Choose?', binDir, 5000)
      expect(adv.ok).toBe(true)

      const lines = readFileSync(outFile, 'utf8').trim().split('\n')
      expect(lines).toEqual([`DIR=${WORK_DIR} SEC=UNSET`, `DIR=${WORK_DIR} SEC=UNSET`])
    } finally {
      process.env.PATH = prevPath
      if (prevSec === undefined) delete process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR
      else process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR = prevSec
    }
  })
})

describe('prompts.ts, review-pane.ts, and activity.ts', () => {
  test('reviewRunLine, reviewerPaneArgs, reviewerWords, and settingsLines handle claude-work + all 5 harnesses', () => {
    setAccountsForTest([WORK_ACC])
    const lineWork = reviewRunLine({ kind: 'claude-work', model: 'claude-opus-5-5', effort: 'high' })
    expect(lineWork).toStartWith(`env -u CLAUDE_SECURESTORAGE_CONFIG_DIR CLAUDE_CONFIG_DIR='${WORK_DIR}' timeout 900 claude -p `)
    expect(lineWork).toContain('--model claude-opus-5-5 --effort high')

    const lineDef = reviewRunLine({ kind: 'claude' })
    expect(lineDef).toStartWith('timeout 900 claude -p ')

    for (const k of ['codex', 'pi', 'opencode', 'agy']) {
      expect(reviewRunLine({ kind: k })).toContain(k)
      expect(reviewerPaneArgs({ kind: k })).toBeDefined()
    }
    expect(reviewerPaneArgs({ kind: 'claude-work', model: 'opus', effort: 'high' }, { sessionId: 's1', readDir: '/tmp/r' })).toEqual([
      '--session-id',
      's1',
      '--add-dir',
      '/tmp/r',
      '--permission-mode',
      'plan',
      '--model',
      'opus',
      '--effort',
      'high',
      '--disallowedTools',
      'Edit,Write,NotebookEdit',
    ])
    expect(reviewerWords({ kind: 'claude-work' })).toContain('Claude Code (work)')
    const sLines = settingsLines('T-1', {
      ways: { review: true, mustFix: 'major', rounds: 2, merge: 'on its own', waitChecks: false },
      reviewer: { kind: 'claude-work' },
      agent: { kind: 'claude-work' },
    })
    expect(sLines.find((l) => l.said === 'agent')?.text).toContain('Claude Code (work)')
  })

  test('review-pane.ts finds claude-work logs, sets accountEnv for createTab/trust, and passes baseKind claude to start', async () => {
    setAccountsForTest([WORK_ACC])
    const cwd = tmp('rev-pane-cwd')
    const proj = claudeProjectDir(cwd, WORK_DIR)
    mkdirSync(proj, { recursive: true })
    const log = join(proj, 'rev-sess-1.jsonl')
    writeFileSync(
      log,
      `${[
        JSON.stringify({ type: 'user', uuid: 'u1', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Review' } }),
        JSON.stringify({
          type: 'assistant',
          uuid: 'a1',
          timestamp: new Date().toISOString(),
          message: { id: 'm1', role: 'assistant', content: [{ type: 'text', text: 'No findings.' }], stop_reason: 'end_turn' },
        }),
      ].join('\n')}\n`,
    )

    const findings = await readFindings('claude-work', cwd, 0, 'rev-sess-1')
    expect(findings).toMatchObject({ file: log, text: 'No findings.', done: true })

    const createdEnvs: Record<string, string>[] = []
    const trustedEnvs: Record<string, string>[] = []
    const startedKinds: string[] = []
    const fakeHerdr: PaneHerdr = {
      workspaces: async () => [{ workspace_id: 'ws-1', label: 'T-1 Title' }],
      createTab: async (_ws, _label, _cwd, env) => {
        createdEnvs.push(env ?? {})
        return { root_pane: { pane_id: 'pane-rev' } }
      },
      agent: async () => ({}),
      start: async (_name, kind) => {
        startedKinds.push(kind)
      },
      prompt: async () => ({}),
      visible: async () => '❯ ',
      paneKeys: async () => ({}),
      closePane: async () => ({}),
    }
    const res = await runReviewInPane({
      id: 'T-1',
      round: 1,
      reviewer: { kind: 'claude-work' },
      cwd,
      workspace: 'T-1 Title',
      prompt: 'Review',
      env: { FOO: '1' },
      h: fakeHerdr,
      sleep: async () => undefined,
      poll: 1,
      timeout: 1000,
      trust: (_cwd, _kind, env) => void trustedEnvs.push(env),
      prepare: async () => ({ sessionId: 'rev-sess-1' }),
    })
    expect(res.findings).toBe('No findings.')
    expect(createdEnvs[0]).toEqual({ FOO: '1', CLAUDE_CONFIG_DIR: WORK_DIR })
    expect(trustedEnvs[0]).toEqual({ FOO: '1', CLAUDE_CONFIG_DIR: WORK_DIR })
    expect(startedKinds[0]).toBe('claude')
  })

  test('activity.ts JobLogs and headlessJob resolve claude-work logs under account configDir', () => {
    setAccountsForTest([WORK_ACC])
    const cwd = tmp('act-cwd')
    const proj = claudeProjectDir(cwd, WORK_DIR)
    mkdirSync(proj, { recursive: true })
    const log = join(proj, 'headless-1.jsonl')
    writeFileSync(
      log,
      `${JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        timestamp: new Date().toISOString(),
        message: { id: 'm1', role: 'assistant', content: [{ type: 'tool_use', id: 'tu1', name: 'Read', input: { file_path: 'a.ts' } }] },
      })}\n`,
    )

    const jobLogs = new JobLogs()
    expect(jobLogs.steps(log).steps[0]?.title).toContain('Read a.ts')

    // Fake /proc/<pid> with cwd symlink pointing to cwd (empty fd dir so it falls back to allClaudeHomes scan)
    const procRoot = tmp('act-proc')
    mkdirSync(join(procRoot, '4242', 'fd'), { recursive: true })
    const cwdLink = join(procRoot, '4242', 'cwd')
    Bun.spawnSync(['ln', '-s', cwd, cwdLink])
    const job = headlessJob({ pid: 4242, argv: ['claude', '-p', 'Review this change in the repo'], at: Date.now() - 1000 } as never, [], procRoot)
    expect(job.log).toBe(log)
  })
})

describe('live-switch.ts, chats.ts, streaming.ts, readers/steps.ts', () => {
  test('liveOK and switchLive handle claude-work and all 5 harnesses', async () => {
    setAccountsForTest([WORK_ACC])
    expect(liveOK('claude')).toBe(true)
    expect(liveOK('claude-work')).toBe(true)
    expect(liveOK('codex')).toBe(true)
    expect(liveOK('pi')).toBe(true)
    expect(liveOK('opencode')).toBe(false)
    expect(liveOK('agy')).toBe(false)

    let saved: string | undefined
    const state = { model: 'claude-sonnet-5-5', effort: 'medium' }
    const io: SwitchIO = {
      send: async (text) => {
        if (text.startsWith('/model ')) state.model = text.slice('/model '.length)
        if (text.startsWith('/effort ')) state.effort = text.slice('/effort '.length)
      },
      keys: async () => undefined,
      screen: async () => '',
      chat: async () => ({ ...state }),
      sleep: async () => undefined,
      readFile: async (rel) => {
        expect(rel).toBe(CLAUDE_SETTINGS)
        return saved ?? '{"model":"claude-sonnet-5-5"}'
      },
      writeFile: async (_rel, text) => {
        saved = text
      },
    }
    const ch = await switchLive(io, 'claude-work', { kind: 'claude-work', model: 'claude-sonnet-5-5', effort: 'medium' }, { kind: 'claude-work', model: 'claude-opus-5-5', effort: 'high' })
    expect(ch).toEqual({ model: 'claude-opus-5-5', effort: 'high' })
  })

  test('Chats.controls, Chats.chat, replyOnScreen, and commandSay work for claude-work', () => {
    setAccountsForTest([WORK_ACC])
    const agents = new Agents()
    agents.records['ACC-1/Agent'] = {
      key: 'ACC-1/Agent',
      name: 'a1',
      kind: 'claude-work',
      model: 'claude-opus-5-5',
      effort: 'high',
      cwd: tmp('chat-cwd'),
      workspace: 'w',
      logs: [],
      started: Date.now(),
    }
    const chats = new Chats(
      agents,
      () => 'ACC-1',
      () => 'You',
    )
    const c = chats.chat('ACC-1/Agent')
    expect(c.cli).toBe('Claude Code (work)')
    expect(c.controls?.models.length).toBeGreaterThan(0)
    expect(c.controls?.efforts).toContain('high')
    agents.stop()

    expect(replyOnScreen('claude-work', '● Hello\n❯ ')).toBe('Hello')
    expect(replyOnScreen('codex', '• Hi\n› ')).toBe('Hi')
    expect(replyOnScreen('pi', '● Hello\n❯ ')).toBeUndefined()
    expect(replyOnScreen('opencode', '● Hello\n❯ ')).toBeUndefined()
    expect(replyOnScreen('agy', '● Hello\n❯ ')).toBeUndefined()

    expect(commandSay('claude-work -p hi').step).toBe('agent')
    expect(commandSay('claude -p hi').step).toBe('agent')
  })
})

describe('LiveSource and cli-commands integration for claude-work', () => {
  test('LiveSource wires quotas, coordinator account env, live-switch agentPath, restart-info, and shepherdr models', async () => {
    const binDir = tmp('src-bin')
    writeFileSync(join(binDir, 'claude'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(binDir, 'claude'), 0o755)
    const prevPath = process.env.PATH
    process.env.PATH = `${binDir}:${prevPath ?? ''}`
    try {
      setAccountsForTest([WORK_ACC, TEAM_ACC])
      const src = new LiveSource()
      sources.push(src)

      // 1. claudeRead passes opts to readClaude
      const missing = await src.claudeRead(Date.now, { configDir: join(tmp('missing-cfg'), 'nope'), label: 'Claude Code (work)' })
      expect(missing).toEqual({ hint: 'Not signed in to Claude Code (work) on this machine.' })

      // 2. quotas includes dynamic account readers and quota.<id> switch
      const readOpts: { configDir?: string; label?: string }[] = []
      src.claudeRead = async (now, opts) => {
        readOpts.push(opts ?? {})
        return { figure: { windows: [{ name: '5 h', usedPct: opts?.label ? 55 : 15 }], source: `from ${opts?.label ?? 'Claude Code'}'s /usage`, at: now() } }
      }
      const ref = src.quotas.refresh(Date.now())
      expect(ref.ok).toBe(true)
      expect(ref.started).toContain('claude-work')
      expect(ref.started).toContain('claude-team')
      await src.quotas.settled()
      expect(readOpts.some((o) => o.configDir === WORK_DIR && o.label === 'Claude Code (work)')).toBe(true)
      expect(src.usage.quota('claude-work')?.windows[0]?.usedPct).toBe(55)

      // 3. agentPath resolves claudeConfigDirFor(kind, env) and coordinator launch uses applyAccountEnv
      const privateFn = src as unknown as {
        agentPath: (rel: string, kind: string, env?: Record<string, string>) => string
        coordinator: (id: string, o?: { as?: { kind: string } }) => Promise<void>
      }
      expect(privateFn.agentPath(CLAUDE_SETTINGS, 'claude-work')).toBe(join(WORK_DIR, 'settings.json'))
      expect(privateFn.agentPath(CLAUDE_SETTINGS, 'claude-work', { CLAUDE_CONFIG_DIR: TEAM_DIR })).toBe(join(TEAM_DIR, 'settings.json'))

      // 4. coordinator launch uses applyAccountEnv
      const homeChat = placeId.home()
      const ensureSpy = spyOn(src.agents, 'ensure').mockResolvedValue(undefined as never)
      spies.push(ensureSpy)
      src.settings.set('coordinator.agent', 'claude-work', 'all')
      await privateFn.coordinator(homeChat)
      const coordSpec = ensureSpy.mock.calls[0]?.[0] as { kind: string; env?: Record<string, string> }
      expect(coordSpec.kind).toBe('claude-work')
      expect(coordSpec.env?.CLAUDE_CONFIG_DIR).toBe(WORK_DIR)

      // Switching coordinator back to pi strips account CLAUDE_CONFIG_DIR
      src.settings.set('coordinator.agent', 'pi', 'all')
      await privateFn.coordinator(homeChat, { as: { kind: 'pi' } })
      const piSpec = ensureSpy.mock.calls[1]?.[0] as { kind: string; env?: Record<string, string> }
      expect(piSpec.kind).toBe('pi')
      expect(piSpec.env?.CLAUDE_CONFIG_DIR).toBeUndefined()

      // 5. restart-info includes claude-work and claude-team
      const info = (await src.act({ type: 'restart-info', chat: homeChat })) as { ok: boolean; info: { clis: { kind: string; name: string }[] } }
      expect(info.ok).toBe(true)
      expect(info.info.clis.map((c) => c.kind)).toContain('claude-work')
      expect(info.info.clis.find((c) => c.kind === 'claude-work')?.name).toBe('Claude Code (work)')

      // 6. shepherdr models lists claude, claude-work, claude-team, codex, pi, opencode, agy
      const modelsOut = await src.cli(['models', '--json'], {})
      const parsed = JSON.parse(modelsOut.out) as { agent: string; cli: string }[]
      expect(parsed.map((x) => x.agent)).toEqual(['claude', 'claude-work', 'claude-team', 'codex', 'pi', 'opencode', 'agy'])
      const singleOut = await src.cli(['models', 'claude-work'], {})
      expect(singleOut.out).toContain('Claude Code (work) (--agent claude-work)')
    } finally {
      process.env.PATH = prevPath
    }
  })
})
