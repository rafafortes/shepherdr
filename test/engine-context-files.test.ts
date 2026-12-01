// tasks.contextFiles and tasks.hostRules in a task's launch: the spec its agent starts with says which instruction
// files it reads, and with `worktree` or `project` its instructions carry the host rules file's text. Their per-model
// texts (tasks.contextFilesByModel, tasks.hostRulesByModel) are read for the model this launch starts on. Agents are
// stubbed (engine-world.ts); what each CLI does with the spec is test/agent-context-files.test.ts.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { repo, started, until, world } from './engine-world.ts'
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

describe('the project level', () => {
  test('the spec says project and the instructions end with the host rules file’s text, as under worktree', async () => {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.contextFiles', 'project', { space: 'ctx-project' })
    w.settings.set('tasks.hostRules', rules, { space: 'ctx-project' })
    const { t } = await started(w, repo(), 'ctx-project')
    const s = launched(w, `${t.id}/Agent`)
    expect(s.contextFiles).toBe('project')
    expect(s.system).toContain('Private instructions for task')
    expect(s.system).toEndWith('Keep replies short. HOST-RULES-MARKER')
  })

  test('Claude Code and pi get the digest at project, the other CLIs do not, and each keeps the level', async () => {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.contextFiles', 'project', { space: 'ctx-project-kinds' })
    w.settings.set('tasks.hostRules', rules, { space: 'ctx-project-kinds' })
    const { t } = await started(w, repo(), 'ctx-project-kinds')
    for (const kind of ['codex', 'pi', 'claude', 'opencode', 'agy']) {
      await w.engine.restart(t.id, { kind })
      const s = lastLaunch(w)
      expect(s.kind).toBe(kind)
      expect(s.contextFiles).toBe('project')
      if (kind === 'claude' || kind === 'pi') expect(s.system).toContain('HOST-RULES-MARKER')
      else expect(s.system).not.toContain('HOST-RULES-MARKER')
    }
  })
})

describe('by model: the agent starts with the entries of the model it starts on', () => {
  const dir = tmp('engine-ctx-bymodel')
  const base = join(dir, 'base.md')
  const spark = join(dir, 'spark.md')
  const claude = join(dir, 'claude.md')
  writeFileSync(base, 'BASE-RULES-MARKER\n')
  writeFileSync(spark, 'SPARK-RULES-MARKER\n')
  writeFileSync(claude, 'CLAUDE-RULES-MARKER\n')
  const INKLING = 'spark/inkling-2-mini-tf-v3'
  const QWEN = 'spark/qwen3.8-flash-next-mlx4-mtp-tensorfold'

  /** a world with a space that reads the plain settings and the two per-model texts below */
  function fresh(space: string, byFiles: string, byRules: string, plainFiles = 'worktree') {
    const w = world()
    w.engine.installed = () => true
    w.settings.set('tasks.contextFiles', plainFiles, { space })
    w.settings.set('tasks.hostRules', base, { space })
    w.settings.set('tasks.contextFilesByModel', byFiles, { space })
    w.settings.set('tasks.hostRulesByModel', byRules, { space })
    return w
  }

  test('a restart on another model reads that model’s entries: the model beats its provider, and a model with no entry reads the plain settings', async () => {
    const w = fresh('ctx-bym', 'pi.spark/inkling-2-mini-tf-v3=project, pi.spark=all, claude/claude-sonnet-5-5=all', `pi.spark/inkling-2-mini-tf-v3=${spark}, claude=none`)
    const { t } = await started(w, repo(), 'ctx-bym')
    // Claude Code's own default model: no entry for it in the levels (the plain worktree holds), and its provider's file entry is none
    const first = launched(w, `${t.id}/Agent`)
    expect(first.kind).toBe('claude')
    expect(first.contextFiles).toBe('worktree')
    expect(first.system).not.toContain('RULES-MARKER')
    expect(first.system).not.toContain('Host rules')

    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const inkling = lastLaunch(w)
    expect(inkling.contextFiles).toBe('project')
    expect(inkling.system).toContain('SPARK-RULES-MARKER')
    expect(inkling.system).not.toContain('BASE-RULES-MARKER')

    // the same provider, another model: the provider's level (all), so no file is read at all
    await w.engine.restart(t.id, { kind: 'pi', model: QWEN })
    const qwen = lastLaunch(w)
    expect(qwen.contextFiles).toBe('all')
    expect(qwen.system).not.toContain('RULES-MARKER')

    // a model with an entry of its own for the levels (all, wider than the plain worktree): nothing is taken out, so no digest
    await w.engine.restart(t.id, { kind: 'claude', model: 'claude-sonnet-5-5' })
    const sonnet = lastLaunch(w)
    expect(sonnet.contextFiles).toBe('all')
    expect(sonnet.system).not.toContain('RULES-MARKER')

    // a provider no entry covers: the plain settings, the plain file
    await w.engine.restart(t.id, { kind: 'pi', model: 'radeon/qwen3.8-flash-next-gyro-m-strata-nvme' })
    const radeon = lastLaunch(w)
    expect(radeon.contextFiles).toBe('worktree')
    expect(radeon.system).toContain('BASE-RULES-MARKER')
    expect(radeon.system).not.toContain('SPARK-RULES-MARKER')
  })

  test('none for a model is no file for it, even where the plain setting names one; the level still applies', async () => {
    const w = fresh('ctx-bym-none', 'pi.spark=worktree', 'pi.spark=none')
    const { t } = await started(w, repo(), 'ctx-bym-none')
    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const s = lastLaunch(w)
    expect(s.contextFiles).toBe('worktree')
    expect(s.system).toContain('Private instructions for task')
    expect(s.system).not.toContain('BASE-RULES-MARKER')
    expect(s.system).not.toContain('Host rules')
  })

  test('an entry that widens: all for a model while the plain setting says project reads no file and keeps every instruction file', async () => {
    const w = fresh('ctx-bym-wide', 'pi.spark/inkling-2-mini-tf-v3=all', `pi.spark/inkling-2-mini-tf-v3=${spark}`, 'project')
    const { t } = await started(w, repo(), 'ctx-bym-wide')
    expect(launched(w, `${t.id}/Agent`).contextFiles).toBe('project')
    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const s = lastLaunch(w)
    expect(s.contextFiles).toBe('all')
    expect(s.system).not.toContain('RULES-MARKER')
  })

  test('the CLIs that are not kept to anything above their worktree get the level, and never the digest, by model too', async () => {
    const w = fresh('ctx-bym-kinds', 'codex=project, opencode.opencode-go=project, agy=worktree', `codex=${claude}, opencode.opencode-go=${claude}, agy=${claude}`)
    const { t } = await started(w, repo(), 'ctx-bym-kinds')
    for (const [kind, model, level] of [
      ['codex', 'gpt-6-sol', 'project'],
      ['opencode', 'opencode-go/glm-5.3-flash', 'project'],
      ['agy', 'gemini-4-hydrogen', 'worktree'],
    ] as const) {
      await w.engine.restart(t.id, { kind, model })
      const s = lastLaunch(w)
      expect(s.kind).toBe(kind)
      expect(s.contextFiles).toBe(level)
      expect(s.system).not.toContain('RULES-MARKER')
    }
  })

  test('a start on a backup lands on the backup’s model and gets that model’s entries, not its primary’s', async () => {
    const w = fresh('ctx-bym-backup', 'pi.spark=project, claude/claude-sonnet-5-5=worktree', `pi.spark=${spark}, claude/claude-sonnet-5-5=${claude}`)
    for (const k of ['machine.maxTasks', 'machine.startLoad', 'machine.startMemory', 'machine.startEvery', 'machine.startPressure']) w.settings.set(k, null)
    w.settings.set('machine.startEvery', '0')
    w.settings.set('machine.maxTasks', '10')
    // one task at once on pi's spark provider, and Claude Code on its Sonnet model as the first backup
    expect(w.settings.set('models.maxAtOnce', 'pi.spark=1', 'all').ok).toBe(true)
    expect(w.settings.set('task.fallback', 'Claude Code', 'machine').ok).toBe(true)
    expect(w.settings.set('backup.model', 'claude-sonnet-5-5', 'machine').ok).toBe(true)
    const p = await w.places.add(repo(), 'ctx-bym-backup')
    const add = (title: string) => w.engine.add({ project: p.name, title, desc: `Add ${title}.txt.`, by: 'test', agent: { kind: 'pi', model: INKLING } })
    const primary = add('Primary')
    await until(() => w.started.some((s) => s.key === `${primary.id}/Agent`))
    const onPrimary = launched(w, `${primary.id}/Agent`)
    expect(onPrimary.kind).toBe('pi')
    expect(onPrimary.contextFiles).toBe('project')
    expect(onPrimary.system).toContain('SPARK-RULES-MARKER')
    w.records[`${primary.id}/Agent`] = { ...w.records[`${primary.id}/Agent`], model: INKLING } as never
    // the second finds its primary's provider full and starts on the backup
    const backup = add('Backup')
    await until(() => w.started.some((s) => s.key === `${backup.id}/Agent`))
    const onBackup = launched(w, `${backup.id}/Agent`)
    expect(backup.onBackup?.step).toBe(1)
    expect(onBackup.kind).toBe('claude')
    expect(onBackup.contextFiles).toBe('worktree')
    expect(onBackup.system).toContain('CLAUDE-RULES-MARKER')
    expect(onBackup.system).not.toContain('SPARK-RULES-MARKER')
  })

  test('a changed setting is read at the next restart, and an agent already running is left as it was', async () => {
    const w = fresh('ctx-bym-change', 'pi.spark=project', `pi.spark=${spark}`)
    const { t } = await started(w, repo(), 'ctx-bym-change')
    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const before = lastLaunch(w)
    expect(before.contextFiles).toBe('project')
    expect(before.system).toContain('SPARK-RULES-MARKER')
    const starts = w.started.length
    // the settings change: nothing starts by itself, what ran keeps what it started with
    w.settings.set('tasks.contextFilesByModel', 'pi.spark/inkling-2-mini-tf-v3=all', { space: 'ctx-bym-change' })
    w.settings.set('tasks.hostRulesByModel', `pi.spark/inkling-2-mini-tf-v3=${claude}`, { space: 'ctx-bym-change' })
    expect(w.started).toHaveLength(starts)
    expect(before.contextFiles).toBe('project')
    // a restart on the very same model reads them now
    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const after = lastLaunch(w)
    expect(after.contextFiles).toBe('all')
    // all reads no digest, whatever file the model names
    expect(after.system).not.toContain('RULES-MARKER')
    w.settings.set('tasks.contextFilesByModel', 'pi.spark/inkling-2-mini-tf-v3=project', { space: 'ctx-bym-change' })
    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const third = lastLaunch(w)
    expect(third.contextFiles).toBe('project')
    expect(third.system).toContain('CLAUDE-RULES-MARKER')
    expect(third.system).not.toContain('SPARK-RULES-MARKER')
  })

  test('with no entries at all, the start is what the plain settings said before the per-model texts existed', async () => {
    const w = fresh('ctx-bym-off', 'off', 'off')
    const { t } = await started(w, repo(), 'ctx-bym-off')
    await w.engine.restart(t.id, { kind: 'pi', model: INKLING })
    const s = lastLaunch(w)
    expect(s.contextFiles).toBe('worktree')
    expect(s.system).toEndWith('BASE-RULES-MARKER')
  })
})
