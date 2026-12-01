// tasks.contextFiles and tasks.hostRules in a task's launch: the spec its agent starts with says which instruction
// files it reads, and with `worktree` its instructions carry the host rules file's text. Agents are stubbed
// (engine-world.ts); what each CLI does with the spec is test/agent-context-files.test.ts.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repo, started, world } from './engine-world.ts'
import { tmp } from './tmp.ts'

const rules = join(tmp('engine-ctx-rules'), 'host-rules.md')
writeFileSync(rules, '## Host rules\nKeep replies short. HOST-RULES-MARKER\n')

/** what a task's agent was started with, by its key: fail with a name rather than tell TypeScript to trust a missing one */
type Launch = { kind: string; contextFiles?: string; system?: string }
function launched(w: ReturnType<typeof world>, key: string): Launch {
  const s = w.started.find((x) => x.key === key)
  if (!s) throw new Error(`${key} was not started`)
  return s as Launch
}
const lastLaunch = (w: ReturnType<typeof world>): Launch => {
  const s = w.started.at(-1)
  if (!s) throw new Error('nothing was started')
  return s as Launch
}

const logged: string[] = []
const spies: { mockRestore: () => void }[] = []
afterEach(() => {
  for (const s of spies.splice(0)) s.mockRestore()
  logged.splice(0)
})
const watchLog = () => spies.push(spyOn(console, 'error').mockImplementation(((m: string) => void logged.push(String(m))) as never))

describe('a task’s agent starts with the instruction files setting of its space', () => {
  test('by default it reads every file its CLI finds, and the host rules file, set or not, is not added', async () => {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.hostRules', rules, { space: 'ctx-default' })
    const { t } = await started(w, repo(), 'ctx-default')
    const s = launched(w, `${t.id}/Agent`)
    expect(s.contextFiles).toBe('all')
    expect(s.system).not.toContain('HOST-RULES-MARKER')
    expect(s.system).not.toContain('Host rules')
  })

  test('worktree: the spec says so and its instructions end with the host rules file’s text', async () => {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.contextFiles', 'worktree', { space: 'ctx-worktree' })
    w.settings.set('tasks.hostRules', rules, { space: 'ctx-worktree' })
    const { t } = await started(w, repo(), 'ctx-worktree')
    const s = launched(w, `${t.id}/Agent`)
    expect(s.contextFiles).toBe('worktree')
    const system = s.system ?? ''
    expect(system).toContain('Private instructions for task')
    expect(system).toContain('Host rules (a short digest')
    expect(system.indexOf('Private instructions for task')).toBeLessThan(system.indexOf('HOST-RULES-MARKER'))
    expect(system).toEndWith('Keep replies short. HOST-RULES-MARKER')
  })

  test('worktree with no host rules file: only the setting reaches the launch', async () => {
    const w = world()
    w.engine.installed = () => true
    watchLog()
    w.settings.set('tasks.contextFiles', 'worktree', { space: 'ctx-nofile' })
    const { t } = await started(w, repo(), 'ctx-nofile')
    const s = launched(w, `${t.id}/Agent`)
    expect(s.contextFiles).toBe('worktree')
    expect(s.system).not.toContain('Host rules')
    expect(logged).toEqual([])
  })

  test('worktree with a host rules file that is missing: one line in the log, and the agent starts without it', async () => {
    const w = world()
    w.engine.installed = () => true
    watchLog()
    w.settings.set('tasks.contextFiles', 'worktree', { space: 'ctx-missing' })
    w.settings.set('tasks.hostRules', join(tmp('engine-ctx-missing'), 'gone.md'), { space: 'ctx-missing' })
    const { t } = await started(w, repo(), 'ctx-missing')
    const s = launched(w, `${t.id}/Agent`)
    expect(s.contextFiles).toBe('worktree')
    expect(s.system).toContain('Private instructions for task')
    expect(s.system).not.toContain('Host rules')
    expect(logged.filter((l) => l.includes('host rules file'))).toHaveLength(1)
  })

  test('Claude Code’s and pi’s instructions carry the host rules, the other CLIs’ do not; a restart on another CLI keeps the setting', async () => {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.contextFiles', 'worktree', { space: 'ctx-restart' })
    w.settings.set('tasks.hostRules', rules, { space: 'ctx-restart' })
    const { t } = await started(w, repo(), 'ctx-restart')
    for (const kind of ['codex', 'pi', 'claude', 'opencode', 'agy']) {
      await w.engine.restart(t.id, { kind })
      const s = lastLaunch(w)
      expect(s.kind).toBe(kind)
      expect(s.contextFiles).toBe('worktree')
      // the digest stands in only where folders above were taken out: Claude Code and pi
      if (kind === 'claude' || kind === 'pi') expect(s.system).toContain('HOST-RULES-MARKER')
      else expect(s.system).not.toContain('HOST-RULES-MARKER')
    }
  })

  test('a space that says all keeps today’s start while Everywhere says worktree', async () => {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.contextFiles', 'worktree')
    w.settings.set('tasks.hostRules', rules)
    w.settings.set('tasks.contextFiles', 'all', { space: 'ctx-own' })
    try {
      const own = await started(w, repo(), 'ctx-own')
      const other = await started(w, repo(), 'ctx-other')
      const a = launched(w, own.key)
      const b = launched(w, other.key)
      expect(a.contextFiles).toBe('all')
      expect(a.system).not.toContain('HOST-RULES-MARKER')
      expect(b.contextFiles).toBe('worktree')
      expect(b.system).toContain('HOST-RULES-MARKER')
    } finally {
      w.settings.set('tasks.contextFiles', null)
      w.settings.set('tasks.hostRules', null)
    }
  })
})
